import { env, runInDurableObject } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { STAND_IN_HEADER } from "../../daemon/src/sockets.js";
import { conversationContainerId } from "../src/conversation-box.js";
import type { ProxyProps } from "../src/proxy.js";
import { StandInBox, StandInRunner } from "./stand-in-box.js";
import { agentSettings } from "./worker.js";

/*
 * A computer for each conversation, card 1, pull request 1 of its build plan: with the switch on, each conversation's
 * messages, and a job's steps, go to the conversation's own container, and the agent's own container never starts.
 */
type Answer = { status: number; body: any };
type Event = { seq: number; sessionId: string | null; event: { type: string; role?: string; text?: string; message?: string } };
const worker = (exports as unknown as { default: Fetcher }).default;
const proxyFor = (props: ProxyProps) => (exports as unknown as { TestAgentProxy: (options: { props: ProxyProps }) => Fetcher }).TestAgentProxy({ props });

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

/** Which workspace each agent is in, so that its stand-in harness reaches Catervas's tools as its container would. */
const workspaceOf = new Map<string, string>();

let made = 0;
async function agentWithConversations(count: number) {
  const group = await call("ada", "POST", "/api/groups", { name: `Chat route ${++made}` });
  const groupId = group.body.id as string;
  const id = (await call("ada", "POST", "/api/agents", { name: "Max", harness: { id: "claude-code" }, groupId })).body.id as string;
  workspaceOf.set(id, groupId);
  const sessions: string[] = [];
  for (let at = 0; at < count; at++) {
    const opened = await call("ada", "POST", `/api/agents/${id}/sessions`);
    expect(opened.status).toBe(201);
    sessions.push(opened.body.id as string);
  }
  return { id, groupId, sessions, agent: env.AGENTS.get(env.AGENTS.idFromName(id)) };
}

const boxKey = (agentId: string, sessionId: string) => env.CONVERSATION_BOXES.idFromName(conversationContainerId(agentId, sessionId)).toString();
// Read from the stand-in's list, never through `StandInBox.for`, which drops the object's wait for the container's end.
const boxOf = (agentId: string, sessionId: string) => StandInBox.all.get(boxKey(agentId, sessionId)) ?? ({ running: false, starts: [], prompted: [], launches: [] } as unknown as StandInBox);
/** The agent's own container, which must never start while each conversation has its own. */
const ownBox = (agentId: string) => StandInBox.all.get(env.AGENTS.idFromName(agentId).toString()) ?? ({ starts: [] } as unknown as StandInBox);

const send = (id: string, sessionId: string, text: string) => call("ada", "POST", `/api/agents/${id}/sessions/${sessionId}/prompt`, { text });
const events = async (id: string, sessionId?: string) => (await call("ada", "GET", `/api/agents/${id}/events?limit=2000${sessionId ? `&session=${sessionId}` : ""}`)).body as Event[];
const said = async (id: string, sessionId: string) =>
  (await events(id, sessionId))
    .filter((each) => each.event.type === "message.delta" && each.event.role === "assistant")
    .map((each) => each.event.text ?? "")
    .join("");

beforeEach(() => {
  agentSettings.chatContainers = true;
  StandInRunner.callTool = async (agentId, connector, tool, args, headers = {}) => {
    const answer = await proxyFor({ agentId, groupId: workspaceOf.get(agentId) ?? null, to: "tools" }).fetch(`http://catervas.internal/${connector}`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: tool, arguments: args } }),
    });
    const read = (await answer.json()) as { result?: { content: { text: string }[] }; error?: { message: string } };
    return read.result?.content[0]?.text ?? read.error?.message ?? `status ${answer.status}`;
  };
});

afterEach(() => {
  agentSettings.chatContainers = false;
  StandInRunner.callTool = null;
});

describe("messages reach their conversation's container", () => {
  it("gives each conversation's messages to its own container, and never starts the agent's own", async () => {
    const { id, sessions } = await agentWithConversations(2);
    const [first, second] = sessions as [string, string];
    expect((await send(id, first, "hello one")).status).toBe(202);
    expect((await send(id, second, "hello two")).status).toBe(202);
    await until(async () => (await said(id, first)).includes("echo: hello one"));
    await until(async () => (await said(id, second)).includes("echo: hello two"));
    // Each container was given only its own conversation's message, and each runner numbered its events from nought.
    expect(boxOf(id, first).prompted.some((text) => text.startsWith("hello one"))).toBe(true);
    expect(boxOf(id, first).prompted.some((text) => text.startsWith("hello two"))).toBe(false);
    expect(boxOf(id, second).prompted.some((text) => text.startsWith("hello two"))).toBe(true);
    expect(boxOf(id, first).launches.map((each) => each.launch.startSeq)).toEqual([0]);
    expect(boxOf(id, second).launches.map((each) => each.launch.startSeq)).toEqual([0]);
    expect(ownBox(id).starts).toHaveLength(0);
    // A second message in the same conversation goes to the container that is awake, with no new start.
    await send(id, first, "hello again");
    await until(async () => (await said(id, first)).includes("echo: hello again"));
    expect(boxOf(id, first).starts).toHaveLength(1);
    // The agent's Sleep puts each conversation's container to sleep.
    expect((await call("ada", "POST", `/api/agents/${id}/stop`)).status).toBe(200);
    expect(boxOf(id, first).running).toBe(false);
    expect(boxOf(id, second).running).toBe(false);
    expect(ownBox(id).starts).toHaveLength(0);
  });

  it("deletes a conversation: its own container stops, and the other conversation goes on", async () => {
    // Before 12 December 2026 the cloud had no route for this, and Delete said "There is nothing at this address."
    const { id, sessions } = await agentWithConversations(2);
    const [first, second] = sessions as [string, string];
    expect((await send(id, first, "hello one")).status).toBe(202);
    expect((await send(id, second, "hello two")).status).toBe(202);
    await until(async () => (await said(id, first)).includes("echo: hello one"));
    await until(async () => (await said(id, second)).includes("echo: hello two"));
    expect((await call("ada", "DELETE", `/api/agents/${id}/sessions/${first}`)).status).toBe(204);
    expect(boxOf(id, first).running).toBe(false);
    expect(((await call("ada", "GET", `/api/agents/${id}/sessions`)).body as { id: string }[]).map((each) => each.id)).toEqual([second]);
    expect(await events(id, first)).toEqual([]);
    expect((await call("ada", "DELETE", `/api/agents/${id}/sessions/${first}`)).status).toBe(404);
    await send(id, second, "still here");
    await until(async () => (await said(id, second)).includes("echo: still here"));
  });

  it("opens a conversation without starting any container", async () => {
    const { id, sessions, agent } = await agentWithConversations(1);
    const [session] = sessions as [string];
    expect(ownBox(id).starts).toHaveLength(0);
    expect(boxOf(id, session).starts).toHaveLength(0);
    expect(await agent.conversationBoxes()).toEqual([]);
    // Wake up starts nothing either: each conversation wakes for its own message.
    expect((await call("ada", "POST", `/api/agents/${id}/start`)).status).toBe(200);
    expect(ownBox(id).starts).toHaveLength(0);
    const listed = (await call("ada", "GET", `/api/agents/${id}/sessions`)).body as { id: string; live: boolean; resumable: boolean }[];
    expect(listed.find((each) => each.id === session)).toMatchObject({ live: false, resumable: true });
  });

  it("keeps the agent's numbers unique and rising while two containers reply at once", async () => {
    const { id, sessions } = await agentWithConversations(2);
    const [first, second] = sessions as [string, string];
    await send(id, first, "slow manual");
    await send(id, second, "slow manual");
    await until(() => boxOf(id, first).runner?.release && boxOf(id, second).runner?.release);
    // Let go from inside each conversation's object, which holds its stand-in runner, at the same moment.
    const release = (session: string) => runInDurableObject(env.CONVERSATION_BOXES.get(env.CONVERSATION_BOXES.idFromName(conversationContainerId(id, session))), () => boxOf(id, session).runner!.release!());
    await Promise.all([release(first), release(second)]);
    for (const session of [first, second]) await until(async () => (await events(id, session)).some((each) => each.event.type === "turn.end"));
    const all = await events(id);
    const numbers = all.map((each) => each.seq);
    expect(new Set(numbers).size).toBe(numbers.length);
    expect([...numbers].sort((a, b) => a - b)).toEqual(numbers);
    // Both runners started at nought, so their own numbers overlap; none of either conversation's events was lost.
    expect(boxOf(id, first).launches[0]!.launch.startSeq).toBe(0);
    expect(boxOf(id, second).launches[0]!.launch.startSeq).toBe(0);
    for (const session of [first, second]) {
      const mine = all.filter((each) => each.sessionId === session);
      expect(mine.filter((each) => each.event.type === "turn.start")).toHaveLength(1);
      expect(mine.filter((each) => each.event.type === "turn.end")).toHaveLength(1);
      expect(mine.filter((each) => each.event.type === "commands.update")).toHaveLength(1);
      expect(mine.some((each) => each.event.type === "message.delta" && each.event.role === "user" && each.event.text?.startsWith("slow manual"))).toBe(true);
      expect(mine.some((each) => each.event.type === "message.delta" && each.event.text === "done slowly")).toBe(true);
    }
    await call("ada", "POST", `/api/agents/${id}/stop`);
  });

  it("picks a conversation up again with session.load after its container slept", async () => {
    const { id, sessions, agent } = await agentWithConversations(1);
    const [session] = sessions as [string];
    await send(id, session, "remember tulip");
    await until(async () => (await said(id, session)).includes("I will remember tulip."));
    expect(await agent.sleepConversation(session)).toEqual({ slept: true });
    expect(boxOf(id, session).running).toBe(false);
    // The new container starts from the conversation's saves, and its runner numbers from nought again.
    await send(id, session, "what did I ask you to remember?");
    await until(async () => (await said(id, session)).includes("You asked me to remember tulip."));
    expect(boxOf(id, session).starts).toHaveLength(2);
    expect(boxOf(id, session).launches.map((each) => each.launch.startSeq)).toEqual([0, 0]);
    const mine = await events(id, session);
    expect(mine.filter((each) => each.event.type === "turn.end")).toHaveLength(2);
    expect(mine.filter((each) => each.event.type === "error")).toEqual([]);
    expect(ownBox(id).starts).toHaveLength(0);
    await call("ada", "POST", `/api/agents/${id}/stop`);
  });

  it("gives a job's step to its run's own container", async () => {
    const { id, groupId, agent } = await agentWithConversations(0);
    const job = await call("ada", "POST", `/api/groups/${groupId}/jobs`, {
      name: "Morning notes",
      schedule: { days: "every day", time: "07:00" },
      runner: id,
      steps: [{ key: "first", kind: "task", title: "First", instructions: "Do the first part." }],
    });
    expect(job.status, JSON.stringify(job.body)).toBe(201);
    expect((await call("ada", "POST", `/api/jobs/${job.body.id}/run`)).status).toBe(202);
    // The agent asks before acting, and Catervas allows the report of the step itself, through the run's own runner.
    const runs = await until(async () => {
      const all = (await call("ada", "GET", `/api/jobs/${job.body.id}/runs`)).body as { state: string; reports: { result: string }[] }[];
      return all[0]?.state === "done" ? all : null;
    });
    expect(runs[0]!.reports.map((report) => report.result)).toEqual(["done"]);
    const boxes = await agent.conversationBoxes();
    expect(boxes).toHaveLength(1);
    expect(boxOf(id, boxes[0]!.sessionId).prompted.some((text) => text.includes("Do the first part."))).toBe(true);
    expect(ownBox(id).starts).toHaveLength(0);
    expect(((await call("ada", "GET", `/api/agents/${id}`)).body.pendingPermissions as unknown[]).length).toBe(0);
    await call("ada", "POST", `/api/agents/${id}/stop`);
  });

  it("shows a failed wake only in that conversation", async () => {
    const { id, sessions } = await agentWithConversations(2);
    const [broken, fine] = sessions as [string, string];
    // Made before the conversation's object is, which takes the same stand-in by its id.
    const box = StandInBox.for(boxKey(id, broken), env.FILES);
    box.startFails = "There is no room for a container now.";
    try {
      await send(id, broken, "hello broken");
      await send(id, fine, "hello fine");
      const failed = await until(async () => (await events(id, broken)).find((each) => each.event.type === "error"));
      expect(failed.event.message).toMatch(/could not be woken: There is no room for a container now\./);
      await until(async () => (await said(id, fine)).includes("echo: hello fine"));
      expect((await events(id, fine)).filter((each) => each.event.type === "error")).toEqual([]);
      // The agent itself did not fail, so its other conversations go on.
      const agent = (await call("ada", "GET", `/api/agents/${id}`)).body as { state: string; error: string | null };
      expect(agent.state).not.toBe("error");
      expect(agent.error).toBeNull();
      expect(box.running).toBe(false);
      // Once the container can start, the conversation works again.
      box.startFails = null;
      await send(id, broken, "hello again");
      await until(async () => (await said(id, broken)).includes("echo: hello again"));
    } finally {
      box.startFails = null;
      await call("ada", "POST", `/api/agents/${id}/stop`);
    }
  });
});
