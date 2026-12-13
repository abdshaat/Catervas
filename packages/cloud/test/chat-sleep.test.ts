import { env, runInDurableObject } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { STAND_IN_HEADER } from "../../daemon/src/sockets.js";
import { AgentSaves } from "../src/agent-files.js";
import { conversationContainerId } from "../src/conversation-box.js";
import { StandInBox } from "./stand-in-box.js";
import { agentSettings, conversationBoxSettings } from "./worker.js";

/*
 * A computer for each conversation, card 1, pull request 2 of its build plan: each conversation's own container is
 * looked at by its own object, and the agent's object applies the rules of its look to that conversation alone. An
 * idle container sleeps and gives its place back, a busy one stays awake, and a move up a size touches only its own.
 */
type Answer = { status: number; body: any };
type Event = { seq: number; sessionId: string | null; event: { type: string; role?: string; text?: string; message?: string; reason?: string; payload?: { kind?: string } } };
const worker = (exports as unknown as { default: Fetcher }).default;

async function call(who: string, method: string, path: string, body?: unknown): Promise<Answer> {
  const response = await worker.fetch(`https://catervas.test${path}`, {
    method,
    headers: { [STAND_IN_HEADER]: who, ...(body !== undefined && { "content-type": "application/json" }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return { status: response.status, body: text === "" ? undefined : JSON.parse(text) };
}

async function until<T>(check: () => Promise<T> | T, ms = 10_000): Promise<NonNullable<T>> {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value as NonNullable<T>;
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let made = 0;
async function agentWithConversations(count: number) {
  const group = await call("ada", "POST", "/api/groups", { name: `Chat sleep ${++made}` });
  const groupId = group.body.id as string;
  const id = (await call("ada", "POST", "/api/agents", { name: "Max", harness: { id: "goose" }, groupId })).body.id as string;
  const sessions: string[] = [];
  for (let at = 0; at < count; at++) sessions.push((await call("ada", "POST", `/api/agents/${id}/sessions`)).body.id as string);
  const workspace = env.WORKSPACES.get(env.WORKSPACES.idFromName(groupId));
  return { id, sessions, workspace };
}

const boxKey = (agentId: string, sessionId: string) => env.CONVERSATION_BOXES.idFromName(conversationContainerId(agentId, sessionId)).toString();
// Read from the stand-in's list, never through `StandInBox.for`, which drops the object's wait for the container's end.
const boxOf = (agentId: string, sessionId: string) => StandInBox.all.get(boxKey(agentId, sessionId)) ?? ({ running: false, starts: [] } as unknown as StandInBox);
const ownBox = (agentId: string) => StandInBox.all.get(env.AGENTS.idFromName(agentId).toString()) ?? ({ starts: [] } as unknown as StandInBox);
/** Let a "slow manual" reply go, from inside the conversation's object, which holds its stand-in runner. */
const release = (agentId: string, sessionId: string) =>
  runInDurableObject(env.CONVERSATION_BOXES.get(env.CONVERSATION_BOXES.idFromName(conversationContainerId(agentId, sessionId))), () => boxOf(agentId, sessionId).runner?.release?.());

const send = (id: string, sessionId: string, text: string) => call("ada", "POST", `/api/agents/${id}/sessions/${sessionId}/prompt`, { text });
const events = async (id: string, sessionId: string) => (await call("ada", "GET", `/api/agents/${id}/events?limit=2000&session=${sessionId}`)).body as Event[];
const said = async (id: string, sessionId: string) =>
  (await events(id, sessionId))
    .filter((each) => each.event.type === "message.delta" && each.event.role === "assistant")
    .map((each) => each.event.text ?? "")
    .join("");
const slept = async (id: string, sessionId: string) => (await events(id, sessionId)).filter((each) => each.event.type === "raw" && each.event.payload?.kind === "slept");

beforeEach(() => {
  agentSettings.chatContainers = true;
});

afterEach(() => {
  agentSettings.chatContainers = false;
  agentSettings.idleMs = 1_000;
  agentSettings.longestAwakeMs = undefined;
  conversationBoxSettings.projectSaveMs = 60_000;
});

describe("a conversation's own container sleeps when idle", () => {
  it("puts an idle conversation's container to sleep and gives its place back, while a busy one stays awake", async () => {
    const { id, sessions, workspace } = await agentWithConversations(2);
    const [idle, busy] = sessions as [string, string];
    await send(id, busy, "slow manual");
    await send(id, idle, "remember tulip");
    await until(async () => (await said(id, idle)).includes("I will remember tulip."));
    await until(() => boxOf(id, busy).runner?.release);
    // The idle time of the tests is one second.
    await until(() => !boxOf(id, idle).running);
    expect(await workspace.containersRunning()).not.toContain(conversationContainerId(id, idle));
    expect((await slept(id, idle)).length).toBe(1);
    // The busy conversation's container stays awake, and holds its place.
    await wait(1_500);
    expect(boxOf(id, busy).running).toBe(true);
    expect(await workspace.containersRunning()).toContain(conversationContainerId(id, busy));
    expect(await slept(id, busy)).toEqual([]);
    expect(ownBox(id).starts).toHaveLength(0);
    // Once its reply ends, it sleeps too.
    await release(id, busy);
    await until(async () => (await said(id, busy)).includes("done slowly"));
    await until(() => !boxOf(id, busy).running);
    expect(await workspace.containersRunning()).not.toContain(conversationContainerId(id, busy));
    // The next message wakes the idle one from its own saves, and it remembers.
    await send(id, idle, "what did I ask you to remember?");
    await until(async () => (await said(id, idle)).includes("You asked me to remember tulip."));
    expect(boxOf(id, idle).starts).toHaveLength(2);
    await call("ada", "POST", `/api/agents/${id}/stop`);
  });

  it("keeps a conversation's container awake while a command runs in it", async () => {
    const { id, sessions } = await agentWithConversations(1);
    const [session] = sessions as [string];
    await send(id, session, "background 2500");
    await until(async () => (await said(id, session)).includes("started it in the background"));
    await wait(1_800);
    expect(boxOf(id, session).running).toBe(true);
    await until(() => !boxOf(id, session).running);
  });

  it("puts a conversation's container to sleep after the longest awake time since its own last message, however busy", async () => {
    agentSettings.longestAwakeMs = 2_000;
    const { id, sessions } = await agentWithConversations(2);
    const [early, late] = sessions as [string, string];
    await send(id, early, "slow manual");
    await until(() => boxOf(id, early).runner?.release);
    await wait(1_200);
    await send(id, late, "slow manual");
    await until(() => boxOf(id, late).runner?.release);
    await until(() => !boxOf(id, early).running);
    // The later conversation was given its message later, so its container is still awake.
    expect(boxOf(id, late).running).toBe(true);
    const lines = await events(id, early);
    expect(lines.some((each) => each.event.type === "error" && /nobody gave it a message for/.test(each.event.message ?? ""))).toBe(true);
    // Its reply ended with its container, so the conversation takes messages again.
    expect(lines.filter((each) => each.event.type === "turn.end").at(-1)?.event.reason).toBe("cancelled");
    expect((await events(id, late)).some((each) => each.event.type === "error")).toBe(false);
    await until(() => !boxOf(id, late).running);
  });

  it("moves only that conversation's container up a size when its memory stays full", async () => {
    agentSettings.idleMs = 60_000;
    const { id, sessions } = await agentWithConversations(2);
    const [full, other] = sessions as [string, string];
    await send(id, other, "hello other");
    await until(async () => (await said(id, other)).includes("echo: hello other"));
    await send(id, full, "slow manual");
    await until(() => boxOf(id, full).runner?.release);
    // The programs hold nine tenths of the memory, and the reply never ends by itself.
    boxOf(id, full).programsBytes = 0.9 * 4 * 2 ** 30;
    await until(() => boxOf(id, full).running && boxOf(id, full).size === "standard-2", 15_000);
    await until(async () => (await said(id, full)).includes("echo: Your container's memory stayed full"));
    // The other conversation's container never stopped, and keeps the agent's size, as the agent does.
    expect(boxOf(id, other).starts).toHaveLength(1);
    expect(boxOf(id, other).size).toBe("standard-1");
    expect(boxOf(id, other).running).toBe(true);
    expect((await call("ada", "GET", `/api/agents/${id}`)).body.size).toBe("standard-1");
    // A new conversation starts at the agent's size too.
    await send(id, other, "hello again");
    await until(async () => (await said(id, other)).includes("echo: hello again"));
    expect(boxOf(id, other).size).toBe("standard-1");
    await call("ada", "POST", `/api/agents/${id}/stop`);
    expect(boxOf(id, full).running).toBe(false);
    expect(boxOf(id, other).running).toBe(false);
  }, 30_000);

  it("saves a conversation's project on a timer and its home folder after each reply, under that conversation", async () => {
    agentSettings.idleMs = 60_000;
    conversationBoxSettings.projectSaveMs = 300;
    const { id, sessions } = await agentWithConversations(1);
    const [session] = sessions as [string];
    await send(id, session, "write notes.txt kept by the timed save");
    await until(async () => (await said(id, session)).includes("wrote notes.txt"));
    const own = new AgentSaves(env.FILES, id, session);
    await until(async () => (await own.list()).some((save) => save.kind === "home"));
    const light = await until(async () => (await own.list()).find((save) => save.kind === "project-light"));
    // What the timed save holds is the conversation's project folder.
    expect(own.key(light.name).startsWith(`agents/${id}/chats/${session}/saves/`)).toBe(true);
    const kept = JSON.parse(await (await env.FILES.get(own.key(light.name)))!.text()) as [string, string][];
    expect(kept).toContainEqual(["notes.txt", "kept by the timed save"]);
    // The agent's own saves get nothing.
    expect(await new AgentSaves(env.FILES, id).list()).toEqual([]);
    await call("ada", "POST", `/api/agents/${id}/stop`);
  });
});

// Card kcard_20487e4db8: a container whose files cannot be saved stops anyway, rather than stay awake and full.
describe("a conversation's own container keeps room to save", () => {
  it("pauses its commands, and stops even when its files cannot be saved, with a line that says so", async () => {
    const { id, sessions } = await agentWithConversations(1);
    const [only] = sessions as [string];
    agentSettings.idleMs = 60_000;
    await send(id, only, "remember tulip");
    await until(async () => (await said(id, only)).includes("I will remember tulip."));
    const box = boxOf(id, only);
    box.saveFails = 10;
    expect((await call("ada", "POST", `/api/agents/${id}/stop`)).status).toBe(200);
    await until(() => !box.running);
    expect(box.workCalls.slice(0, 1)).toEqual(["pause"]);
    expect(box.workCalls.at(-1)).toBe("end");
    await until(async () => (await events(id, only)).some((each) => each.event.type === "error" && /stopped the container anyway/.test(each.event.message ?? "")));
  });
});
