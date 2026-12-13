import { env, runInDurableObject } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { STAND_IN_HEADER } from "../../daemon/src/sockets.js";
import { conversationContainerId } from "../src/conversation-box.js";
import type { ProxyProps } from "../src/proxy.js";
import { StandInBox, StandInRunner } from "./stand-in-box.js";
import { agentSettings } from "./worker.js";

/*
 * A computer for each conversation, card 1, pull request 3 of its build plan: with the switch on, steering, cancelling,
 * approvals, a question in the chat, attachments and the terminal reach the conversation's own container. Two
 * containers number their approval requests apart, so Catervas makes each id its own.
 */
type Answer = { status: number; body: any };
type Event = { seq: number; sessionId: string | null; event: { type: string; id?: string; name?: string; role?: string; text?: string; steer?: boolean; reason?: string; payload?: { kind?: string } } };
type Pending = { id: string; tool: string; sessionId: string | null; options: { id: string }[] };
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

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Which workspace each agent is in, so that its stand-in harness reaches Catervas's tools as its container would. */
const workspaceOf = new Map<string, string>();

let made = 0;
async function agentWithConversations(count: number) {
  const group = await call("ada", "POST", "/api/groups", { name: `Chat route rest ${++made}` });
  const groupId = group.body.id as string;
  const id = (await call("ada", "POST", "/api/agents", { name: "Max", harness: { id: "goose" }, groupId })).body.id as string;
  workspaceOf.set(id, groupId);
  const sessions: string[] = [];
  for (let at = 0; at < count; at++) sessions.push((await call("ada", "POST", `/api/agents/${id}/sessions`)).body.id as string);
  return { id, sessions, agent: env.AGENTS.get(env.AGENTS.idFromName(id)) };
}

const boxKey = (agentId: string, sessionId: string) => env.CONVERSATION_BOXES.idFromName(conversationContainerId(agentId, sessionId)).toString();
// Read from the stand-in's list, never through `StandInBox.for`, which drops the object's wait for the container's end.
const boxOf = (agentId: string, sessionId: string) => StandInBox.all.get(boxKey(agentId, sessionId)) ?? ({ running: false, starts: [], prompted: [], terminalsOpen: 0 } as unknown as StandInBox);
const ownBox = (agentId: string) => StandInBox.all.get(env.AGENTS.idFromName(agentId).toString()) ?? ({ starts: [] } as unknown as StandInBox);
/** Let a "slow manual" reply go, from inside the conversation's object, which holds its stand-in runner. */
const release = (agentId: string, sessionId: string) =>
  runInDurableObject(env.CONVERSATION_BOXES.get(env.CONVERSATION_BOXES.idFromName(conversationContainerId(agentId, sessionId))), () => boxOf(agentId, sessionId).runner?.release?.());

const send = (id: string, sessionId: string, text: string) => call("ada", "POST", `/api/agents/${id}/sessions/${sessionId}/prompt`, { text });
const events = async (id: string, sessionId?: string) => (await call("ada", "GET", `/api/agents/${id}/events?limit=2000${sessionId ? `&session=${sessionId}` : ""}`)).body as Event[];
const said = async (id: string, sessionId: string) =>
  (await events(id, sessionId))
    .filter((each) => each.event.type === "message.delta" && each.event.role === "assistant")
    .map((each) => each.event.text ?? "")
    .join("");
const pending = async (id: string) => (await call("ada", "GET", `/api/agents/${id}`)).body.pendingPermissions as Pending[];
/** The request waiting in a conversation, once there is one. */
const askedIn = (id: string, sessionId: string, tool?: string) => until(async () => (await pending(id)).find((each) => each.sessionId === sessionId && (!tool || each.tool === tool)));
const answer = (id: string, requestId: string, optionId: string) => call("ada", "POST", `/api/agents/${id}/permissions/${requestId}`, { optionId });

beforeEach(() => {
  agentSettings.chatContainers = true;
  StandInRunner.callTool = async (agentId, connector, tool, args, headers = {}) => {
    const answered = await proxyFor({ agentId, groupId: workspaceOf.get(agentId) ?? null, to: "tools" }).fetch(`http://catervas.internal/${connector}`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: tool, arguments: args } }),
    });
    const read = (await answered.json()) as { result?: { content: { text: string }[] }; error?: { message: string } };
    return read.result?.content[0]?.text ?? read.error?.message ?? `status ${answered.status}`;
  };
});

afterEach(() => {
  agentSettings.chatContainers = false;
  agentSettings.idleMs = 1_000;
  StandInRunner.callTool = null;
});

describe("everything else reaches the conversation's container", () => {
  it("steers a message into the reply of the right conversation's container", async () => {
    const { id, sessions } = await agentWithConversations(2);
    const [first, second] = sessions as [string, string];
    agentSettings.idleMs = 60_000;
    await send(id, first, "slow manual");
    await send(id, second, "hello two");
    await until(() => boxOf(id, first).runner?.release);
    await until(async () => (await said(id, second)).includes("echo: hello two"));
    const steered = await call("ada", "POST", `/api/agents/${id}/sessions/${first}/steer`, { text: "keep it short" });
    expect(steered).toMatchObject({ status: 202, body: { ok: true, outcome: "steered" } });
    await release(id, first);
    await until(async () => (await said(id, first)).includes("done slowly"));
    expect(await said(id, first)).toBe("steered: keep it short. done slowly");
    // The steered words went to the first conversation's container only, in the same turn.
    const mine = await events(id, first);
    expect(mine.filter((each) => each.event.type === "turn.start")).toHaveLength(1);
    expect(mine.some((each) => each.event.type === "message.delta" && each.event.text === "keep it short" && each.event.steer === true)).toBe(true);
    expect((await events(id, second)).some((each) => each.event.text === "keep it short")).toBe(false);
    // With no reply going, a steer is sent as an ordinary message, to that conversation's container.
    expect((await call("ada", "POST", `/api/agents/${id}/sessions/${second}/steer`, { text: "hello again" })).body.outcome).toBe("sent");
    await until(async () => (await said(id, second)).includes("echo: hello again"));
    expect(boxOf(id, first).prompted.some((text) => text.startsWith("hello again"))).toBe(false);
    expect(ownBox(id).starts).toHaveLength(0);
    await call("ada", "POST", `/api/agents/${id}/stop`);
  });

  it("cancels the reply in its own conversation's container only", async () => {
    const { id, sessions } = await agentWithConversations(2);
    const [first, second] = sessions as [string, string];
    agentSettings.idleMs = 60_000;
    await send(id, first, "ask one.md");
    await send(id, second, "ask two.md");
    await askedIn(id, first);
    await askedIn(id, second);
    expect((await call("ada", "POST", `/api/agents/${id}/sessions/${first}/cancel`)).status).toBe(200);
    await until(async () => (await events(id, first)).find((each) => each.event.type === "turn.end"));
    expect((await events(id, first)).find((each) => each.event.type === "turn.end")?.event.reason).toBe("cancelled");
    expect(await said(id, first)).toBe("stopped");
    // The other conversation still waits for its answer, and its reply still goes on.
    expect((await pending(id)).map((each) => each.sessionId)).toEqual([second]);
    expect((await events(id, second)).some((each) => each.event.type === "turn.end")).toBe(false);
    await call("ada", "POST", `/api/agents/${id}/stop`);
  });

  it("answers an approval to the asking container while it is awake", async () => {
    const { id, sessions } = await agentWithConversations(1);
    const [session] = sessions as [string];
    agentSettings.idleMs = 60_000;
    await send(id, session, "ask report.md");
    const asked = await askedIn(id, session);
    expect(asked.tool).toBe("Write report.md");
    expect(asked.id).toMatch(/^c\d+-perm-1$/);
    expect((await answer(id, asked.id, "allow")).status).toBe(200);
    await until(async () => (await said(id, session)).includes("wrote report.md"));
    expect(boxOf(id, session).disk.project.get("report.md")).toBe("written after asking");
    // The runner's own words for the end of the request close it under the same id.
    expect(await pending(id)).toEqual([]);
    expect(ownBox(id).starts).toHaveLength(0);
    await call("ada", "POST", `/api/agents/${id}/stop`);
  });

  it("keeps two conversations' approvals apart when both runners give the same id", async () => {
    const { id, sessions } = await agentWithConversations(2);
    const [first, second] = sessions as [string, string];
    agentSettings.idleMs = 60_000;
    await send(id, first, "ask one.md");
    await send(id, second, "ask two.md");
    const one = await askedIn(id, first);
    const two = await askedIn(id, second);
    // Each runner asked as "perm-1"; Catervas gave each request an id of its own.
    expect(one.id).not.toBe(two.id);
    expect(one.id.endsWith("-perm-1") && two.id.endsWith("-perm-1")).toBe(true);
    expect(one.tool).toBe("Write one.md");
    expect(two.tool).toBe("Write two.md");
    expect((await answer(id, two.id, "allow")).status).toBe(200);
    await until(async () => (await said(id, second)).includes("wrote two.md"));
    // The first conversation still waits; its answer reaches its own container.
    expect((await pending(id)).map((each) => each.id)).toEqual([one.id]);
    expect((await answer(id, one.id, "reject")).status).toBe(200);
    await until(async () => (await said(id, first)).includes("did not write one.md"));
    expect(boxOf(id, first).disk.project.has("one.md")).toBe(false);
    expect(boxOf(id, second).disk.project.get("two.md")).toBe("written after asking");
    expect(boxOf(id, first).disk.project.has("two.md")).toBe(false);
    expect(await pending(id)).toEqual([]);
    await call("ada", "POST", `/api/agents/${id}/stop`);
  });

  it("gives each conversation the answer given while its container slept, once, to exactly the same request", async () => {
    const { id, sessions, agent } = await agentWithConversations(2);
    const [first, second] = sessions as [string, string];
    agentSettings.idleMs = 60_000;
    await send(id, first, "ask one.md");
    await send(id, second, "ask two.md");
    const one = await askedIn(id, first);
    const two = await askedIn(id, second);
    // Both containers sleep with their requests open.
    expect(await agent.sleepConversation(first)).toEqual({ slept: true });
    expect(await agent.sleepConversation(second)).toEqual({ slept: true });
    expect(await pending(id)).toHaveLength(2);
    // Both answers are given one after the other, before either container is awake again.
    expect((await answer(id, one.id, "allow")).status).toBe(200);
    expect((await answer(id, two.id, "allow")).status).toBe(200);
    await until(async () => (await said(id, first)).includes("wrote one.md"));
    await until(async () => (await said(id, second)).includes("wrote two.md"));
    expect(boxOf(id, first).disk.project.get("one.md")).toBe("written after asking");
    expect(boxOf(id, second).disk.project.get("two.md")).toBe("written after asking");
    expect(await pending(id)).toEqual([]);
    const all = await events(id);
    for (const session of [first, second]) {
      const mine = all.filter((each) => each.sessionId === session);
      // Asked twice by the harness, but the person only once, and the kept answer used once.
      expect(mine.filter((each) => each.event.type === "permission.request")).toHaveLength(2);
      expect(mine.filter((each) => each.event.type === "permission.answered")).toHaveLength(1);
      expect(mine.filter((each) => each.event.type === "raw" && each.event.payload?.kind === "approval-reused")).toHaveLength(1);
    }
    expect(ownBox(id).starts).toHaveLength(0);
    await call("ada", "POST", `/api/agents/${id}/stop`);
  });

  it("keeps one request when a conversation's new runner asks again under the same id", async () => {
    const { id, sessions, agent } = await agentWithConversations(1);
    const [session] = sessions as [string];
    agentSettings.idleMs = 60_000;
    await send(id, session, "ask one.md");
    const before = await askedIn(id, session);
    expect(await agent.sleepConversation(session)).toEqual({ slept: true });
    // Not answered: a new message wakes a new runner, which asks again as "perm-1".
    await send(id, session, "ask one.md");
    const after = await until(async () => (await pending(id)).find((each) => each.id !== before.id));
    expect(after.id.endsWith("-perm-1")).toBe(true);
    expect((await pending(id)).map((each) => each.id)).toEqual([after.id]);
    await call("ada", "POST", `/api/agents/${id}/stop`);
  });

  it("reads a file the agent gives from the container of the conversation that asked", async () => {
    const { id, sessions } = await agentWithConversations(2);
    const [first, second] = sessions as [string, string];
    agentSettings.idleMs = 60_000;
    await send(id, first, "write notes.txt hello");
    await until(async () => (await said(id, first)).includes("wrote notes.txt"));
    // The second conversation's container has no such file, so it cannot give it.
    await send(id, second, "give notes.txt");
    await answer(id, (await askedIn(id, second)).id, "allow");
    await until(async () => (await events(id, second)).some((each) => each.event.type === "turn.end"));
    expect((await events(id, second)).some((each) => each.event.type === "file.given")).toBe(false);
    await send(id, first, "give notes.txt");
    await answer(id, (await askedIn(id, first)).id, "allow");
    const given = await until(async () => (await events(id, first)).find((each) => each.event.type === "file.given"));
    expect(given.event).toMatchObject({ name: "notes.txt" });
    await call("ada", "POST", `/api/agents/${id}/stop`);
  });

  it("shows a question asked in the chat, and gives the answers to that conversation's container", async () => {
    const { id, sessions } = await agentWithConversations(2);
    const [first, second] = sessions as [string, string];
    agentSettings.idleMs = 60_000;
    await send(id, second, "hello two");
    await until(async () => (await said(id, second)).includes("echo: hello two"));
    await send(id, first, "askchat Shall I write the summary?");
    // The agent asks before it uses the tool, as a default agent does.
    const asked = await askedIn(id, first);
    expect(asked.tool).toContain("ask_in_chat");
    await answer(id, asked.id, "allow");
    const card = await until(async () => (await events(id, first)).find((each) => each.event.type === "question.asked"));
    await until(async () => (await events(id, first)).some((each) => each.event.type === "turn.end"));
    const answered = await call("ada", "POST", `/api/agents/${id}/sessions/${first}/questions/${card.event.id}`, { answers: [{ picked: ["Yes"] }] });
    expect(answered.status, JSON.stringify(answered.body)).toBe(200);
    await until(() => boxOf(id, first).prompted.some((text) => /Shall I write the summary\?/.test(text) && /Yes/.test(text) && !text.startsWith("askchat")));
    expect(boxOf(id, second).prompted.some((text) => /Shall I write the summary\?/.test(text))).toBe(false);
    expect((await events(id, second)).some((each) => each.event.type === "question.asked")).toBe(false);
    await call("ada", "POST", `/api/agents/${id}/stop`);
  });

  it("writes an attached file into the conversation's own container", async () => {
    const { id, sessions } = await agentWithConversations(2);
    const [first, second] = sessions as [string, string];
    agentSettings.idleMs = 60_000;
    const PDF = Buffer.from("%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n", "latin1");
    const response = await worker.fetch(`https://catervas.test/api/agents/${id}/uploads?name=budget.pdf`, {
      method: "POST",
      headers: { [STAND_IN_HEADER]: "ada", "content-type": "application/octet-stream" },
      body: PDF,
    });
    expect(response.status).toBe(201);
    const upload = (await response.json()) as { id: string };
    expect((await call("ada", "POST", `/api/agents/${id}/sessions/${second}/prompt`, { text: "", uploads: [upload.id] })).status).toBe(202);
    const where = await until(() => [...(boxOf(id, second).disk?.project.keys() ?? [])].find((file) => /^attachments\/[0-9a-f]{8}\/budget\.pdf$/.test(file)));
    expect(Buffer.from(boxOf(id, second).disk.project.get(where)!, "latin1").equals(PDF)).toBe(true);
    await until(async () => (await events(id, second)).some((each) => each.event.type === "turn.end"));
    expect(boxOf(id, second).prompted.some((text) => text.includes(`/workspace/${where}`))).toBe(true);
    expect(boxOf(id, first).starts).toHaveLength(0);
    expect(ownBox(id).starts).toHaveLength(0);
    await call("ada", "POST", `/api/agents/${id}/stop`);
  });
});

describe("the terminal of a conversation's container", () => {
  async function open(agentId: string, query: string) {
    const answered = await worker.fetch(`https://catervas.test/api/agents/${agentId}/terminal?cols=100&rows=30${query}`, { headers: { [STAND_IN_HEADER]: "ada", upgrade: "websocket" } });
    expect(answered.status).toBe(101);
    const socket = answered.webSocket!;
    socket.accept();
    const heard: { type: string; data?: string; error?: string }[] = [];
    socket.addEventListener("message", (message) => heard.push(JSON.parse(message.data as string)));
    return { socket, heard };
  }

  it("opens in the conversation's own container, and keeps it awake until it is closed", async () => {
    const { id, sessions } = await agentWithConversations(2);
    const [first, second] = sessions as [string, string];
    agentSettings.idleMs = 300;
    const { socket, heard } = await open(id, `&session=${second}`);
    await until(() => heard.some((each) => each.data?.includes("stand-in terminal 100x30")));
    socket.send(JSON.stringify({ type: "input", data: "ls\r" }));
    await until(() => heard.some((each) => each.data?.includes("ran ls")));
    expect(boxOf(id, second).terminalsOpen).toBe(1);
    expect(boxOf(id, first).starts).toHaveLength(0);
    expect(ownBox(id).starts).toHaveLength(0);
    // Well past the idle time, the open terminal keeps the conversation's container awake.
    await wait(1_200);
    expect(boxOf(id, second).running).toBe(true);
    socket.send(JSON.stringify({ type: "input", data: "exit\r" }));
    await until(() => heard.some((each) => each.type === "exit"));
    // Closed, it lets the container sleep after its idle time.
    await until(() => !boxOf(id, second).running);
  });

  it("opens in the conversation used most recently when the address names none, and refuses a conversation it does not have", async () => {
    const { id, sessions } = await agentWithConversations(2);
    const [first, second] = sessions as [string, string];
    agentSettings.idleMs = 60_000;
    await send(id, first, "hello one");
    await until(async () => (await said(id, first)).includes("echo: hello one"));
    const { socket, heard } = await open(id, "");
    await until(() => heard.some((each) => each.data?.includes("stand-in terminal 100x30")));
    expect(boxOf(id, first).terminalsOpen).toBe(1);
    expect(boxOf(id, second).starts).toHaveLength(0);
    socket.close();
    const wrong = await open(id, "&session=ses_not_here");
    const refused = await until(() => wrong.heard.find((each) => each.type === "error"));
    expect(refused.error).toBe("There is no conversation with that id.");
    expect(ownBox(id).starts).toHaveLength(0);
    await call("ada", "POST", `/api/agents/${id}/stop`);
  });
});
