import { env, runInDurableObject } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { STAND_IN_HEADER } from "../../daemon/src/sockets.js";
import { conversationContainerId } from "../src/conversation-box.js";
import type { ProxyProps } from "../src/proxy.js";
import { StandInBox, StandInRunner } from "./stand-in-box.js";
import { agentSettings, workspaceCaps } from "./worker.js";

/*
 * A computer for each conversation, card 1, pull request 4 of its build plan: with the switch on, a message or a job's
 * step refused because a cap is full waits for its conversation's container, and the agent shows as running, so that
 * Catervas's notices reach it.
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

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Which workspace each agent is in, so that its stand-in harness reaches Catervas's tools as its container would. */
const workspaceOf = new Map<string, string>();

let made = 0;
async function agentWithConversations(count: number) {
  const group = await call("ada", "POST", "/api/groups", { name: `Chat waits ${++made}` });
  const groupId = group.body.id as string;
  const id = (await call("ada", "POST", "/api/agents", { name: "Max", harness: { id: "goose" }, groupId })).body.id as string;
  workspaceOf.set(id, groupId);
  const sessions: string[] = [];
  for (let at = 0; at < count; at++) {
    const opened = await call("ada", "POST", `/api/agents/${id}/sessions`);
    expect(opened.status).toBe(201);
    sessions.push(opened.body.id as string);
  }
  return { id, groupId, sessions, agent: env.AGENTS.get(env.AGENTS.idFromName(id)), workspace: env.WORKSPACES.get(env.WORKSPACES.idFromName(groupId)) };
}

const boxKey = (agentId: string, sessionId: string) => env.CONVERSATION_BOXES.idFromName(conversationContainerId(agentId, sessionId)).toString();
// Read from the stand-in's list, never through `StandInBox.for`, which drops the object's wait for the container's end.
const boxOf = (agentId: string, sessionId: string) => StandInBox.all.get(boxKey(agentId, sessionId)) ?? ({ running: false, starts: [], prompted: [], launches: [], optionsSet: [] } as unknown as StandInBox);
const ownBox = (agentId: string) => StandInBox.all.get(env.AGENTS.idFromName(agentId).toString()) ?? ({ starts: [] } as unknown as StandInBox);

const send = (id: string, sessionId: string, text: string) => call("ada", "POST", `/api/agents/${id}/sessions/${sessionId}/prompt`, { text });
const events = async (id: string, sessionId?: string) => (await call("ada", "GET", `/api/agents/${id}/events?limit=2000${sessionId ? `&session=${sessionId}` : ""}`)).body as Event[];
const said = async (id: string, sessionId: string) =>
  (await events(id, sessionId))
    .filter((each) => each.event.type === "message.delta" && each.event.role === "assistant")
    .map((each) => each.event.text ?? "")
    .join("");
const errors = async (id: string, sessionId: string) => (await events(id, sessionId)).filter((each) => each.event.type === "error").map((each) => each.event.message ?? "");
const viewOf = async (id: string) => (await call("ada", "GET", `/api/agents/${id}`)).body as { state: string; asleep: boolean; error: string | null };

/** Two conversations of an agent in a workspace with room for one container, the first of them awake. */
async function crowded() {
  workspaceCaps.workspace = 1;
  const made_ = await agentWithConversations(2);
  const [first, second] = made_.sessions as [string, string];
  expect((await send(made_.id, first, "hello one")).status).toBe(202);
  await until(async () => (await said(made_.id, first)).includes("echo: hello one"));
  return { ...made_, first, second, chatId: conversationContainerId(made_.id, second) };
}

beforeEach(() => {
  agentSettings.chatContainers = true;
  // Long enough that no container sleeps by itself in a test, unless the test asks for it.
  agentSettings.idleMs = 60_000;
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
  agentSettings.idleMs = 1_000;
  agentSettings.waitRetryMs = 60_000;
  agentSettings.waitLimitMs = 3_600_000;
  delete workspaceCaps.workspace;
  StandInRunner.callTool = null;
});

describe("a conversation that a cap keeps asleep", () => {
  it("keeps the message, says once that it waits, and gives it when the first container sleeps", async () => {
    const { id, first, second, chatId, agent, workspace } = await crowded();
    expect((await send(id, second, "hello two")).status).toBe(202);
    await until(async () => (await errors(id, second)).length > 0);
    expect((await send(id, second, "again two")).status).toBe(202);
    await pause(300);
    expect(await errors(id, second)).toEqual([
      "This workspace already has 1 agents awake, which is as many as it may have at once. Your message waits, and the agent wakes by itself to answer it when a place frees.",
    ]);
    expect(boxOf(id, second).starts).toHaveLength(0);
    expect(await workspace.containersWaiting()).toEqual([chatId]);
    // The first conversation is not held up: its messages still go to its own container.
    expect((await send(id, first, "more one")).status).toBe(202);
    await until(async () => (await said(id, first)).includes("echo: more one"));
    // The first container sleeps: its place is free, and the waiting conversation is told and given both messages.
    expect(await agent.sleepConversation(first)).toEqual({ slept: true });
    await until(async () => {
      const replies = await said(id, second);
      return replies.includes("echo: hello two") && replies.includes("echo: again two");
    });
    expect(await errors(id, second)).toHaveLength(1);
    expect(await workspace.containersWaiting()).toEqual([]);
    expect(await workspace.containersRunning()).toEqual([chatId]);
    expect(ownBox(id).starts).toHaveLength(0);
    await call("ada", "POST", `/api/agents/${id}/stop`);
  });

  it("tries again by itself, and gives up after the wait limit with a line that the message was not given", async () => {
    agentSettings.waitRetryMs = 150;
    agentSettings.waitLimitMs = 600;
    const { id, first, second, agent, workspace } = await crowded();
    expect((await send(id, second, "hello two")).status).toBe(202);
    await until(async () => (await errors(id, second)).length === 2);
    expect((await errors(id, second))[1]).toContain("Send it again.");
    expect(await workspace.containersWaiting()).toEqual([]);
    // A place that frees afterwards wakes nothing: nothing waits for the conversation any more.
    expect(await agent.sleepConversation(first)).toEqual({ slept: true });
    await pause(300);
    expect(boxOf(id, second).starts).toHaveLength(0);
    expect(await said(id, second)).not.toContain("echo: hello two");
  });

  it("leaves the list of those waiting when the message is taken back, and stays asleep when a place frees", async () => {
    const { id, first, second, chatId, agent, workspace } = await crowded();
    expect((await send(id, second, "hello two")).status).toBe(202);
    await until(async () => (await errors(id, second)).length > 0);
    expect(await workspace.containersWaiting()).toEqual([chatId]);
    expect((await call("ada", "POST", `/api/agents/${id}/sessions/${second}/cancel`)).status).toBeLessThan(300);
    await until(async () => (await workspace.containersWaiting()).length === 0);
    expect(await agent.sleepConversation(first)).toEqual({ slept: true });
    await pause(300);
    expect(boxOf(id, second).starts).toHaveLength(0);
    expect(await said(id, second)).not.toContain("echo: hello two");
  });

  it("holds a job's step while its run's conversation waits, and gives it when a place frees", async () => {
    const { id, groupId, first, agent, workspace } = await crowded();
    const job = await call("ada", "POST", `/api/groups/${groupId}/jobs`, {
      name: "Evening notes",
      schedule: { days: "every day", time: "19:00" },
      runner: id,
      steps: [{ key: "first", kind: "task", title: "First", instructions: "Do the waiting part." }],
    });
    expect(job.status, JSON.stringify(job.body)).toBe(201);
    expect((await call("ada", "POST", `/api/jobs/${job.body.id}/run`)).status).toBe(202);
    type Run = { state: string; reason: string | null; reports: { result: string }[] };
    const runs = async () => (await call("ada", "GET", `/api/jobs/${job.body.id}/runs`)).body as Run[];
    // The run's new conversation cannot wake, so the run waits for its place and does not fail.
    await until(async () => (await runs())[0]?.reason?.includes("waits for a place to wake"));
    expect((await runs())[0]!.state).toBe("running");
    expect((await workspace.containersWaiting()).length).toBe(1);
    expect(await agent.sleepConversation(first)).toEqual({ slept: true });
    const done = await until(async () => ((await runs())[0]?.state === "done" ? await runs() : null));
    expect(done[0]!.reports.map((report) => report.result)).toEqual(["done"]);
    const boxes = (await agent.conversationBoxes()).filter((each) => each.sessionId !== first);
    expect(boxes).toHaveLength(1);
    // The step reached the run's conversation once, with the run's opening words, as a step in a new conversation does.
    const given = boxOf(id, boxes[0]!.sessionId).prompted.filter((text) => text.includes("Do the waiting part."));
    expect(given).toHaveLength(1);
    expect(given[0]).toContain('This conversation is a run of the job "Evening notes"');
    expect(given[0]).not.toContain("cut short");
    expect(await workspace.containersWaiting()).toEqual([]);
    await call("ada", "POST", `/api/agents/${id}/stop`);
  });

  it("keeps one conversation for a card's notice while it waits, and gives the notice there when a place frees", async () => {
    const { id, groupId, first, agent, workspace } = await crowded();
    const sessionCount = async () => ((await call("ada", "GET", `/api/agents/${id}/sessions`)).body as unknown[]).length;
    expect(await sessionCount()).toBe(2);
    const card = await call("ada", "POST", `/api/groups/${groupId}/kanban/cards`, { title: "Plan the winter sale", assignee: id });
    expect(card.status, JSON.stringify(card.body)).toBeLessThan(300);
    await until(async () => (await workspace.containersWaiting()).length === 1);
    // Each reply that ends in the first conversation makes the notices try again, while the place is still taken.
    for (const text of ["once more", "and again"]) {
      expect((await send(id, first, text)).status).toBe(202);
      await until(async () => (await said(id, first)).includes(`echo: ${text}`));
    }
    await pause(300);
    expect(await sessionCount()).toBe(3);
    expect((await workspace.containersWaiting()).length).toBe(1);
    expect(await agent.sleepConversation(first)).toEqual({ slept: true });
    const opened = await until(async () => {
      const all = await agent.conversationBoxes();
      return all.find((each) => each.sessionId !== first && boxOf(id, each.sessionId).prompted.some((text) => text.includes("Plan the winter sale")));
    });
    expect(boxOf(id, opened.sessionId).starts).toHaveLength(1);
    expect(await sessionCount()).toBe(3);
    expect(await workspace.containersWaiting()).toEqual([]);
    await call("ada", "POST", `/api/agents/${id}/stop`);
  });
});

describe("the agent's state with a container for each conversation", () => {
  it("is running, asleep only while no conversation's container is awake, and never starts its own container", async () => {
    const { id, sessions } = await agentWithConversations(1);
    const [session] = sessions as [string];
    expect(await viewOf(id)).toMatchObject({ state: "running", asleep: true, error: null });
    expect((await send(id, session, "hello")).status).toBe(202);
    await until(async () => (await said(id, session)).includes("echo: hello"));
    expect(await viewOf(id)).toMatchObject({ state: "running", asleep: false });
    expect((await call("ada", "POST", `/api/agents/${id}/stop`)).body).toMatchObject({ state: "running", asleep: true });
    expect(ownBox(id).starts).toHaveLength(0);
  });

  it("puts only the idle conversations' containers to sleep when asked to sleep", async () => {
    const { id, sessions } = await agentWithConversations(2);
    const [busy, idle] = sessions as [string, string];
    expect((await send(id, idle, "hello idle")).status).toBe(202);
    await until(async () => (await said(id, idle)).includes("echo: hello idle"));
    expect((await send(id, busy, "slow manual")).status).toBe(202);
    await until(() => boxOf(id, busy).runner?.release);
    expect((await call("ada", "POST", `/api/agents/${id}/stop`)).status).toBe(200);
    expect(boxOf(id, idle).running).toBe(false);
    expect(boxOf(id, busy).running).toBe(true);
    expect((await viewOf(id)).asleep).toBe(false);
    await runInDurableObject(env.CONVERSATION_BOXES.get(env.CONVERSATION_BOXES.idFromName(conversationContainerId(id, busy))), () => boxOf(id, busy).runner!.release!());
    await until(async () => (await said(id, busy)).includes("done slowly"));
    await call("ada", "POST", `/api/agents/${id}/stop`);
    expect(boxOf(id, busy).running).toBe(false);
  });

  it("puts the conversations' containers to sleep when the agent turns to only running jobs", async () => {
    const { id, sessions } = await agentWithConversations(1);
    const [session] = sessions as [string];
    expect((await send(id, session, "hello")).status).toBe(202);
    await until(async () => (await said(id, session)).includes("echo: hello"));
    const changed = await call("ada", "PATCH", `/api/agents/${id}`, { jobsOnly: true });
    expect(changed.status, JSON.stringify(changed.body)).toBe(200);
    expect(boxOf(id, session).running).toBe(false);
    expect(changed.body).toMatchObject({ jobsOnly: true, asleep: true });
  });

  it("clears a problem kept from the agent's own container when Wake up is pressed", async () => {
    const { id, agent } = await agentWithConversations(0);
    await runInDurableObject(agent, (instance) => {
      const object = instance as unknown as { store: { setState(id: string, state: string, error?: string): void } };
      object.store.setState(id, "error", "The ChatGPT sign-in could not start.");
    });
    expect(await viewOf(id)).toMatchObject({ state: "error", error: "The ChatGPT sign-in could not start." });
    expect((await call("ada", "POST", `/api/agents/${id}/start`)).body).toMatchObject({ state: "running", error: null });
    expect(ownBox(id).starts).toHaveLength(0);
  });

  it("is given a card's notice in a conversation's own container", async () => {
    const { id, groupId, agent } = await agentWithConversations(0);
    const card = await call("ada", "POST", `/api/groups/${groupId}/kanban/cards`, { title: "Plan the spring sale", assignee: id });
    expect(card.status, JSON.stringify(card.body)).toBeLessThan(300);
    const boxes = await until(async () => {
      const all = await agent.conversationBoxes();
      return all.some((each) => boxOf(id, each.sessionId).prompted.some((text) => text.includes("Plan the spring sale"))) ? all : null;
    });
    expect(boxes.length).toBeGreaterThan(0);
    expect(ownBox(id).starts).toHaveLength(0);
    await call("ada", "POST", `/api/agents/${id}/stop`);
  });

  it("gives an option change to each awake conversation's own runner", async () => {
    const { id, sessions } = await agentWithConversations(3);
    const [one, two, asleep] = sessions as [string, string, string];
    for (const session of [one, two]) {
      expect((await send(id, session, `hello ${session}`)).status).toBe(202);
      await until(async () => (await said(id, session)).includes(`echo: hello ${session}`));
    }
    const changed = await call("ada", "PUT", `/api/agents/${id}/options/model`, { value: "claude-opus-5-5" });
    expect(changed.status, JSON.stringify(changed.body)).toBe(200);
    expect(boxOf(id, one).optionsSet).toEqual([{ configId: "model", value: "claude-opus-5-5" }]);
    expect(boxOf(id, two).optionsSet).toEqual([{ configId: "model", value: "claude-opus-5-5" }]);
    // A conversation whose container never woke has no runner to tell; it opens with the new choice.
    expect(boxOf(id, asleep).starts).toHaveLength(0);
    expect(ownBox(id).starts).toHaveLength(0);
    await call("ada", "POST", `/api/agents/${id}/stop`);
  });
});
