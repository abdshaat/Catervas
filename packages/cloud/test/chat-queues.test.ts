import { env, runInDurableObject } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { STAND_IN_HEADER } from "../../daemon/src/sockets.js";
import { conversationContainerId } from "../src/conversation-box.js";
import { StandInBox } from "./stand-in-box.js";
import { agentSettings, conversationBoxSettings } from "./worker.js";

/*
 * A computer for each conversation, card 1, pull request 5 of its build plan: each conversation's wake, launch and
 * delivery run in a queue of that conversation, so a slow start in one conversation does not hold up another, and
 * one conversation's own steps still keep their order.
 */
type Answer = { status: number; body: any };
type Event = { seq: number; sessionId: string | null; event: { type: string; role?: string; text?: string; message?: string; reason?: string } };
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
  const group = await call("ada", "POST", "/api/groups", { name: `Chat queues ${++made}` });
  const groupId = group.body.id as string;
  const id = (await call("ada", "POST", "/api/agents", { name: "Max", harness: { id: "goose" }, groupId })).body.id as string;
  const sessions: string[] = [];
  for (let at = 0; at < count; at++) sessions.push((await call("ada", "POST", `/api/agents/${id}/sessions`)).body.id as string);
  return { id, sessions, agent: env.AGENTS.get(env.AGENTS.idFromName(id)) };
}

const boxKey = (agentId: string, sessionId: string) => env.CONVERSATION_BOXES.idFromName(conversationContainerId(agentId, sessionId)).toString();
// Read from the stand-in's list, never through `StandInBox.for`, which drops the object's wait for the container's end.
const boxOf = (agentId: string, sessionId: string) => StandInBox.all.get(boxKey(agentId, sessionId)) ?? ({ running: false, starts: [], prompted: [] } as unknown as StandInBox);
/** A conversation's stand-in container made before its object is, so that a test can make its start slow. */
const slowBox = (agentId: string, sessionId: string, ms: number) => {
  const box = StandInBox.for(boxKey(agentId, sessionId), env.FILES);
  box.bootDelayMs = ms;
  return box;
};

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
const errors = async (id: string, sessionId: string) => (await events(id, sessionId)).filter((each) => each.event.type === "error").map((each) => each.event.message);

beforeEach(() => {
  agentSettings.chatContainers = true;
});

afterEach(() => {
  agentSettings.chatContainers = false;
  conversationBoxSettings.lookMs = 150;
  for (const box of StandInBox.all.values()) {
    box.bootDelayMs = 0;
    box.saveDelayMs = 0;
  }
});

describe("one queue for each conversation", () => {
  it("gives a message to one conversation while another conversation's container is slow to start", async () => {
    const { id, sessions } = await agentWithConversations(2);
    const [slow, quick] = sessions as [string, string];
    const box = slowBox(id, slow, 3_000);
    try {
      expect((await send(id, slow, "hello slow")).status).toBe(202);
      // The slow conversation's start is under way when the other conversation's message arrives.
      await wait(200);
      expect(box.running).toBe(false);
      expect((await send(id, quick, "hello quick")).status).toBe(202);
      await until(async () => (await said(id, quick)).includes("echo: hello quick"));
      // Before this change both waited in the agent's one queue, so the quick reply came only after the slow start.
      expect(box.running).toBe(false);
      expect(await said(id, slow)).toBe("");
      await until(async () => (await said(id, slow)).includes("echo: hello slow"));
      expect(await errors(id, slow)).toEqual([]);
      expect(await errors(id, quick)).toEqual([]);
    } finally {
      box.bootDelayMs = 0;
      await call("ada", "POST", `/api/agents/${id}/stop`);
    }
  });

  it("keeps two messages to the same conversation in their order, also while its container starts", async () => {
    const { id, sessions } = await agentWithConversations(1);
    const [session] = sessions as [string];
    const box = slowBox(id, session, 500);
    try {
      expect((await send(id, session, "first words")).status).toBe(202);
      expect((await send(id, session, "second words")).status).toBe(202);
      expect((await send(id, session, "third words")).status).toBe(202);
      await until(async () => (await said(id, session)).includes("echo: third words"));
      const prompted = box.prompted.map((text) => text.split(/\s/).slice(0, 2).join(" "));
      expect(prompted).toEqual(["first words", "second words", "third words"]);
      const reply = await said(id, session);
      expect(reply.indexOf("echo: first words")).toBeLessThan(reply.indexOf("echo: second words"));
      expect(reply.indexOf("echo: second words")).toBeLessThan(reply.indexOf("echo: third words"));
      // One start for all three.
      expect(box.starts).toHaveLength(1);
      expect(await errors(id, session)).toEqual([]);
    } finally {
      box.bootDelayMs = 0;
      await call("ada", "POST", `/api/agents/${id}/stop`);
    }
  });

  it("gives a message sent while the conversation's container goes to sleep, in either order", async () => {
    const { id, sessions, agent } = await agentWithConversations(1);
    const [session] = sessions as [string];
    try {
      await send(id, session, "hello");
      await until(async () => (await said(id, session)).includes("echo: hello"));
      // The sleep first: a message sent while its saves go on waits behind it in the conversation's queue, and then
      // wakes the container again. Before this change it went into the container that was about to stop, and the
      // sleep ended its reply.
      const box = boxOf(id, session);
      await until(() => box.saving === 0);
      box.saveDelayMs = 400;
      const sleeping = agent.sleepConversation(session);
      await until(() => box.saving > 0);
      expect(box.running).toBe(true);
      expect((await send(id, session, "slow manual")).status).toBe(202);
      expect(await sleeping).toEqual({ slept: true });
      box.saveDelayMs = 0;
      await until(() => box.running && box.runner?.release);
      await release(id, session);
      await until(async () => (await said(id, session)).includes("done slowly"));
      expect(box.starts).toHaveLength(2);
      // The message first, then Sleep: the sleep waits behind the message's delivery in the conversation's queue, and
      // then finds the conversation busy, so its container stays awake until the reply ends.
      await until(() => box.saving === 0);
      await agent.sleepConversation(session);
      expect(box.running).toBe(false);
      box.bootDelayMs = 300;
      expect((await send(id, session, "slow manual")).status).toBe(202);
      expect((await call("ada", "POST", `/api/agents/${id}/stop`)).status).toBe(200);
      expect(box.running).toBe(true);
      await until(() => box.runner?.release);
      await release(id, session);
      await until(async () => (await said(id, session)).split("done slowly").length === 3);
      expect(box.starts).toHaveLength(3);
      expect(await errors(id, session)).toEqual([]);
      const mine = await events(id, session);
      expect(mine.filter((each) => each.event.type === "message.delta" && each.event.role === "user" && each.event.text?.startsWith("slow manual"))).toHaveLength(2);
      expect(mine.filter((each) => each.event.type === "turn.end" && each.event.reason === "cancelled")).toEqual([]);
      // Nothing is left saved for the agent.
      await until(async () => (await call("ada", "GET", `/api/agents/${id}`)).body.waiting === 0);
    } finally {
      await call("ada", "POST", `/api/agents/${id}/stop`);
    }
  });

  it("shows the agent awake at once after its object starts again while a conversation's container runs", async () => {
    // No look comes in this test, so only the object's own start connects to the runner again.
    conversationBoxSettings.lookMs = 60_000;
    const { id, sessions, agent } = await agentWithConversations(1);
    const [session] = sessions as [string];
    try {
      await send(id, session, "hello");
      await until(async () => (await said(id, session)).includes("echo: hello"));
      expect((await call("ada", "GET", `/api/agents/${id}`)).body.asleep).toBe(false);
      // The object is put away while the conversation's container goes on, as on a release of the Worker.
      await runInDurableObject(agent, (_instance, state) => state.abort("Put away, as on a release.")).catch(() => undefined);
      expect((await call("ada", "GET", `/api/agents/${id}`)).body.asleep).toBe(false);
      // The runner is connected again, so the next message needs no new start.
      await send(id, session, "hello again");
      await until(async () => (await said(id, session)).includes("echo: hello again"));
      expect(boxOf(id, session).starts).toHaveLength(1);
      expect((await call("ada", "POST", `/api/agents/${id}/stop`)).body.asleep).toBe(true);
      // Asleep, the object started again connects to nothing and shows the agent asleep.
      await runInDurableObject(env.AGENTS.get(env.AGENTS.idFromName(id)), (_instance, state) => state.abort("Put away again.")).catch(() => undefined);
      expect((await call("ada", "GET", `/api/agents/${id}`)).body.asleep).toBe(true);
      expect(boxOf(id, session).starts).toHaveLength(1);
    } finally {
      await call("ada", "POST", `/api/agents/${id}/stop`);
    }
  });
});
