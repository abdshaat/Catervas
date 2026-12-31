import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withoutWorkspaceNote, type ThreadState } from "@catervas/core";
import { startDaemon, type AgentView, type GroupView, type SessionView } from "../src/index.js";
import { ThreadPullRequests } from "../src/thread-pull-requests.js";
import type { Store } from "../src/store.js";
import { workspaceInstructions, workspaceTools } from "../src/workspace-mcp.js";
import { isThreadToolName } from "../src/thread-tools.js";
import { ownerOf } from "./tool-inventory.js";
import { Client, tempHome } from "./helpers.js";

/**
 * Threads (design "Threads: settled and unsettled work"): the agent records each request of the person and settles
 * it; a request that changes code waits for the merge of its pull request; the thread is settled only when every
 * request is finished and every message of the person has an answer.
 */

let home: string;
let client: Client;
let launch: GroupView;
let agent: AgentView;

interface ThreadRow {
  agentId: string;
  sessionId: string;
  state: ThreadState;
  requests: { id: string; words: string; state: string; code: boolean; result: string | null; pullRequests: { url: string; state: string }[] }[];
}

const tool = (sessionId: string, name: string, args: unknown = {}) => client.ask(agent.id, sessionId, `workspace-tool ${name} ${JSON.stringify(args)}`);

async function thread(sessionId: string): Promise<ThreadRow> {
  const { threads } = await client.call<{ threads: ThreadRow[] }>("GET", `/api/groups/${launch.id}/threads`);
  const found = threads.find((each) => each.sessionId === sessionId);
  if (!found) throw new Error(`no thread ${sessionId}`);
  return found;
}

const idOf = (reply: string) => /req_[a-z0-9]+/.exec(reply)?.[0] ?? "";

beforeAll(async () => {
  home = tempHome();
  // Long enough that no "Continue" arrives during these tests; the test of "Continue" has its own daemon.
  client = new Client(await startDaemon({ home, port: 0, threadContinueMs: 600_000 }));
  launch = await client.call("POST", "/api/groups", { name: "launch" });
  agent = await client.createAgent({ name: "alice", groupId: launch.id });
  // These tests have no GitHub. Their pull requests count as ones that Catervas can see, but for the test of the others.
  Object.assign(client.daemon.manager["threadPullRequests"], { canSee: (_agent: string, _group: string | null, repo: string) => !repo.startsWith("elsewhere/") });
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("threads", () => {
  it("offers the thread tools, explains them and lets them ask nobody first", () => {
    const names = workspaceTools().map((each) => each.name);
    for (const name of ["add_request", "settle_request", "reopen_request", "close_request", "no_new_request", "read_requests", "link_pull_request"]) {
      expect(names).toContain(name);
      expect(ownerOf(name)).toBe("Threads");
      expect(isThreadToolName(`mcp__catervas-workspace__${name}`)).toBe(true);
    }
    expect(isThreadToolName("mcp__other__add_request")).toBe(false);
    expect(workspaceInstructions()).toMatch(/add_request/);
    expect(workspaceInstructions().length).toBeLessThanOrEqual(4096);
  });

  it("keeps a new thread unsettled until a request is recorded", async () => {
    const session = await client.newSession(agent.id);
    await client.ask(agent.id, session.id, "hello");
    const row = await thread(session.id);
    expect(row.state).toEqual({ settled: false, reason: "idle", detail: "No request yet." });
  });

  it("recovers a missed request from a merged branch and publishes it in the workspace thread list", async () => {
    const session = await client.newSession(agent.id);
    await client.ask(agent.id, session.id, "Fix the sidebar");
    const manager = client.daemon.manager;
    const store = (manager as unknown as { store: Store }).store;
    const watch = new ThreadPullRequests(store, manager.threads, {
      agents: () => [{ agentId: agent.id, groupId: launch.id }],
      account: () => ({ accountId: "test", repositories: ["catervas/site"] }),
      get: async (_, route) => ({ status: 200, body: route.endsWith(session.id) ? [{
        number: 356, html_url: "https://github.com/catervas/site/pull/356", state: "closed",
        created_at: new Date().toISOString(), merged_at: new Date().toISOString(),
      }] : [] }),
    });
    await watch.tick();
    expect(await thread(session.id)).toMatchObject({ state: { settled: true }, requests: [{ state: "settled", pullRequests: [{ state: "merged" }] }] });
    expect(await tool(session.id, "read_requests")).toContain("Context review: pending");
    await client.ask(agent.id, session.id, "Also fix the footer");
    await watch.tick();
    expect((await thread(session.id)).state).toMatchObject({ settled: false, reason: "idle" });
  });

  it("settles a thread when its one request is settled with a result", async () => {
    const session = await client.newSession(agent.id);
    const id = idOf(await tool(session.id, "add_request", { words: "Write the pricing page" }));
    expect(id).not.toBe("");
    expect((await thread(session.id)).state).toMatchObject({ settled: false, reason: "idle" });
    const refused = await tool(session.id, "settle_request", { request: id, review: "unchanged", result: "  " });
    expect(refused).toMatch(/Give/);
    const reply = await tool(session.id, "settle_request", { request: id, review: "unchanged", result: "Page: Pricing" });
    expect(reply).toMatch(/Settled the request/);
    const row = await thread(session.id);
    expect(row.state).toEqual({ settled: true });
    expect(row.requests).toMatchObject([{ id, words: "Write the pricing page", state: "settled", result: "Page: Pricing" }]);
  });

  it("opens a settled thread again with a new message, until the agent answers it", async () => {
    const session = await client.newSession(agent.id);
    const id = idOf(await tool(session.id, "add_request", { words: "Answer a question" }));
    await tool(session.id, "settle_request", { request: id, review: "unchanged", result: "Answered in the chat." });
    expect((await thread(session.id)).state).toEqual({ settled: true });
    await client.ask(agent.id, session.id, "thanks");
    expect((await thread(session.id)).state).toEqual({ settled: false, reason: "idle", detail: "A message has no request yet." });
    await tool(session.id, "no_new_request");
    expect((await thread(session.id)).state).toEqual({ settled: true });
  });

  it("settles after the merge when the agent settles the request again for a later message", async () => {
    const session = await client.newSession(agent.id);
    const id = idOf(await tool(session.id, "add_request", { words: "Add a dark mode", code: true }));
    const url = "https://github.com/catervas/site/pull/31";
    await tool(session.id, "settle_request", { request: id, review: "unchanged", result: "Built it.", pull_requests: [url] });
    await client.ask(agent.id, session.id, "You may merge");
    // GitHub's news of the merge comes before the agent says what came of it.
    client.daemon.manager.threads.applyPullRequests(agent.id, id, [{ url, repo: "catervas/site", number: 31, state: "merged", title: "Dark mode", checkedAt: 1 }]);
    expect((await thread(session.id)).state).toMatchObject({ settled: false, reason: "idle" });
    // The tool is called in the reply to "You may merge", not in a message of its own.
    client.daemon.manager.threads.settle(agent.id, session.id, id, "Merged it.", [url]);
    expect((await thread(session.id)).state).toEqual({ settled: true });
  });

  it("tells the agent in a hidden note that a later message still needs an answer", async () => {
    const session = await client.newSession(agent.id);
    // The first message has the whole note, which already says how to record requests.
    expect(await client.ask(agent.id, session.id, "workspace")).not.toContain("Before you end your reply");
    const id = idOf(await tool(session.id, "add_request", { words: "Write the pricing page" }));
    const note = await client.ask(agent.id, session.id, "workspace");
    expect(note).toContain("Before you end your reply");
    expect(note).toContain("no_new_request");
    // The person sees only their own words: the note sits between the marks that every chat takes off.
    const sent = (await client.events(agent.id)).filter((stored) => stored.sessionId === session.id && stored.event.type === "message.delta" && stored.event.role === "user").at(-1)?.event as { text: string };
    expect(withoutWorkspaceNote(sent.text).body).toBe("workspace");
    expect(id).not.toBe("");
  });

  it("asks for an answer also in a thread that has no request yet, where the agent recorded nothing for the first message", async () => {
    const session = await client.newSession(agent.id);
    await client.ask(agent.id, session.id, "hello");
    expect(await client.ask(agent.id, session.id, "workspace")).toContain("Before you end your reply");
  });

  it("names a message without an answer to an agent that reads its requests", async () => {
    const session = await client.newSession(agent.id);
    await tool(session.id, "add_request", { words: "Write the pricing page" });
    expect(await tool(session.id, "read_requests")).toContain("The person's newest message has no answer yet");
    expect(await tool(session.id, "no_new_request")).not.toContain("has no answer yet");
  });

  it("keeps a settled thread settled when the person only sends a command such as /compact", async () => {
    const session = await client.newSession(agent.id);
    const id = idOf(await tool(session.id, "add_request", { words: "Answer a question" }));
    await tool(session.id, "settle_request", { request: id, review: "unchanged", result: "Answered in the chat." });
    for (const command of ["/compact", "/model opus", "/usage"]) {
      await client.ask(agent.id, session.id, command);
      expect((await thread(session.id)).state).toEqual({ settled: true });
    }
    // A skill is work that the person asks for.
    await client.ask(agent.id, session.id, "/code-review high");
    expect((await thread(session.id)).state).toMatchObject({ settled: false });
  });

  it("never settles a code request by a tool: with a pull request it waits for the merge", async () => {
    const session = await client.newSession(agent.id);
    const id = idOf(await tool(session.id, "add_request", { words: "Add a dark mode", code: true }));
    const refused = await tool(session.id, "settle_request", { request: id, review: "unchanged", result: "Built it." });
    expect(refused).toMatch(/settles only when its pull request is merged/);
    const reply = await tool(session.id, "settle_request", { request: id, review: "unchanged", result: "Built it.", pull_requests: ["https://github.com/catervas/site/pull/12"] });
    expect(reply).toMatch(/waits for the merge/);
    const row = await thread(session.id);
    expect(row.state).toEqual({ settled: false, reason: "merge", detail: "Waiting for the merge of PR 12." });
    expect(row.requests[0]).toMatchObject({ state: "merge", code: true, pullRequests: [{ url: "https://github.com/catervas/site/pull/12", state: "open" }] });
  });

  it("tells the agent and the dashboard that Catervas cannot see a pull request, and does not call it open", async () => {
    const session = await client.newSession(agent.id);
    const id = idOf(await tool(session.id, "add_request", { words: "Fix the footer", code: true }));
    await tool(session.id, "settle_request", { request: id, review: "unchanged", result: "Built it.", pull_requests: ["https://github.com/elsewhere/site/pull/2"] });
    expect((await thread(session.id)).state).toEqual({ settled: true });
    // The person can choose in Settings that such a thread waits until they settle it.
    await client.call("PUT", "/api/question-settings", { unseenPullRequests: true });
    const row = await thread(session.id);
    expect(row.state).toEqual({ settled: false, reason: "idle", detail: "Catervas cannot see PR 2. Settle the thread when it is merged or closed." });
    expect(row.requests[0]?.pullRequests).toMatchObject([{ unseen: true }]);
    const told = await tool(session.id, "read_requests");
    expect(told).toContain("PR 2 not visible to Catervas");
    expect(told).not.toContain("PR 2 open");
    const views = await client.call<SessionView[]>("GET", `/api/agents/${agent.id}/sessions`);
    expect(views.some((each) => each.id === session.id)).toBe(true);
    const settled = await client.call<ThreadRow>("POST", `/api/agents/${agent.id}/sessions/${session.id}/settle`, {});
    expect(settled.requests[0]?.result).toBe("Built it.\nSettled by the person. Catervas could not see whether PR 2 was merged.");
    await client.call("PUT", "/api/question-settings", { unseenPullRequests: false });
  });

  it("records the same request one time, also when the agent records it again", async () => {
    const session = await client.newSession(agent.id);
    const first = idOf(await tool(session.id, "add_request", { words: "Add the tax for France" }));
    const again = await tool(session.id, "add_request", { words: " add the tax for  France ", code: true });
    expect(idOf(again)).toBe(first);
    expect(again).toContain("is recorded already");
    expect((await thread(session.id)).requests).toMatchObject([{ words: "Add the tax for France", code: true }]);
    await tool(session.id, "close_request", { request: first });
    expect(idOf(await tool(session.id, "add_request", { words: "Add the tax for France" }))).not.toBe(first);
  });

  it("makes a request with a linked pull request a code request", async () => {
    const session = await client.newSession(agent.id);
    const id = idOf(await tool(session.id, "add_request", { words: "Fix the footer" }));
    await tool(session.id, "link_pull_request", { request: id, pull_request: "https://github.com/catervas/site/pull/14" });
    const row = await thread(session.id);
    expect(row.requests[0]).toMatchObject({ code: true, state: "merge" });
    expect(row.state).toMatchObject({ settled: false, reason: "merge" });
  });

  it("says that the agent closed a request, when the agent did", async () => {
    const session = await client.newSession(agent.id);
    const id = idOf(await tool(session.id, "add_request", { words: "Add messages" }));
    expect(await tool(session.id, "close_request", { request: id })).toContain("The person sees that you closed it.");
    expect((await thread(session.id)).requests[0]).toMatchObject({ state: "closed", result: "Closed by the agent." });
  });

  it("lets the person close a request, and the agent open a finished one again", async () => {
    const session = await client.newSession(agent.id);
    const first = idOf(await tool(session.id, "add_request", { words: "Research rivals" }));
    const second = idOf(await tool(session.id, "add_request", { words: "Write a summary" }));
    await tool(session.id, "settle_request", { request: first, review: "unchanged", result: "Page: Rivals" });
    expect((await thread(session.id)).state).toMatchObject({ settled: false, reason: "idle" });
    await client.call("POST", `/api/agents/${agent.id}/sessions/${session.id}/requests/${second}/close`);
    expect((await thread(session.id)).state).toEqual({ settled: true });
    expect((await thread(session.id)).requests.map((each) => each.state)).toEqual(["settled", "closed"]);
    await tool(session.id, "reopen_request", { request: first });
    expect((await thread(session.id)).state).toMatchObject({ settled: false, reason: "idle" });
  });

  it("lets the person settle a whole thread by hand, until they write in it again", async () => {
    const session = await client.newSession(agent.id);
    await client.ask(agent.id, session.id, "hello");
    const id = idOf(await tool(session.id, "add_request", { words: "Fix the header" }));
    await tool(session.id, "link_pull_request", { request: id, pull_request: "https://github.com/catervas/site/pull/15" });
    expect((await thread(session.id)).state).toMatchObject({ settled: false, reason: "merge" });
    const view = await client.call<{ state: ThreadState }>("POST", `/api/agents/${agent.id}/sessions/${session.id}/settle`);
    expect(view.state).toEqual({ settled: true });
    const row = await thread(session.id);
    expect(row.state).toEqual({ settled: true });
    expect(row.requests[0]).toMatchObject({ state: "settled", result: "Settled by the person before the merge." });
    expect((row as ThreadRow & { settledByPersonAt?: number }).settledByPersonAt).toBeGreaterThan(0);
    await client.ask(agent.id, session.id, "one more thing");
    expect((await thread(session.id)).state).toMatchObject({ settled: false, reason: "idle" });
    await expect(client.call("POST", `/api/agents/${agent.id}/sessions/nope/settle`)).rejects.toMatchObject({ status: 404 });
  });

  it("settles only a quiet thread when asked for one, as Settle all does", async () => {
    const session = await client.newSession(agent.id);
    await client.ask(agent.id, session.id, "hello");
    const id = idOf(await tool(session.id, "add_request", { words: "Fix the menu" }));
    await tool(session.id, "link_pull_request", { request: id, pull_request: "https://github.com/catervas/site/pull/16" });
    const settle = () => client.call("POST", `/api/agents/${agent.id}/sessions/${session.id}/settle`, { quiet: true });
    await expect(settle()).rejects.toMatchObject({ status: 409 });
    expect((await thread(session.id)).state).toMatchObject({ settled: false, reason: "merge" });

    const quiet = await client.newSession(agent.id);
    await client.ask(agent.id, quiet.id, "hello");
    await client.call("POST", `/api/agents/${agent.id}/sessions/${quiet.id}/settle`, { quiet: true });
    expect((await thread(quiet.id)).state).toEqual({ settled: true });
  });

  it("refuses a request of another thread", async () => {
    const one = await client.newSession(agent.id);
    const two = await client.newSession(agent.id);
    const id = idOf(await tool(one.id, "add_request", { words: "Only here" }));
    expect(await tool(two.id, "settle_request", { request: id, review: "unchanged", result: "No." })).toMatch(/This thread has no request/);
  });

  it("reads the thread's requests and state", async () => {
    const session = await client.newSession(agent.id);
    await tool(session.id, "add_request", { words: "Plan the launch" });
    const reply = await tool(session.id, "read_requests");
    expect(reply).toMatch(/\[open\] Plan the launch/);
    expect(reply).toMatch(/The thread is not settled/);
  });
});

describe("a thread runs until the work is finished", () => {
  let ownHome: string;
  let own: Client;
  let group: GroupView;
  let worker: AgentView;

  beforeAll(async () => {
    ownHome = tempHome();
    own = new Client(await startDaemon({ home: ownHome, port: 0, threadContinueMs: 50 }));
    group = await own.call("POST", "/api/groups", { name: "build" });
    worker = await own.createAgent({ name: "bob", groupId: group.id });
  });

  afterAll(async () => {
    await own.destroyAll();
    await own.daemon.close();
    fs.rmSync(ownHome, { recursive: true, force: true });
  });

  const counted = (events: Awaited<ReturnType<Client["events"]>>, sessionId: string) =>
    events.filter(
      (stored) => stored.sessionId === sessionId && stored.event.type === "message.delta" && stored.event.role === "user" && stored.event.text.startsWith("Continue with the open requests"),
    ).length;
  const continues = async (sessionId: string) => counted(await own.events(worker.id), sessionId);

  it("sends Continue while a request is open, at most three times without progress, then shows why it stopped", async () => {
    const session = await own.newSession(worker.id);
    await own.ask(worker.id, session.id, `workspace-tool add_request ${JSON.stringify({ words: "Build the page" })}`);
    await own.waitForEvents(worker.id, (events) => counted(events, session.id) >= 3, 20_000);
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(await continues(session.id)).toBe(3);
    expect(await own.events(worker.id)).toContainEqual(expect.objectContaining({
      sessionId: session.id, event: expect.objectContaining({ role: "user", automatic: "openRequests" }),
    }));
    const { threads } = await own.call<{ threads: ThreadRow[] }>("GET", `/api/groups/${group.id}/threads`);
    expect(threads.find((each) => each.sessionId === session.id)?.state).toEqual({
      settled: false,
      reason: "idle",
      detail: "The agent stopped three times without progress.",
      failed: true,
    });
  });

  it("leaves open requests idle when the workspace disables reminders", async () => {
    const url = `/api/groups/${group.id}`;
    const session = await own.newSession(worker.id);
    await own.call("PATCH", url, { continueOpenRequests: false });
    try {
      await own.ask(worker.id, session.id, 'workspace-tool add_request {"words":"Review the menu"}');
      await new Promise((resolve) => setTimeout(resolve, 350));
      expect(await continues(session.id)).toBe(0);
      expect(await own.call("PATCH", url, { resumeAfterReset: false })).toMatchObject({ continueOpenRequests: false, resumeAfterReset: false });
    } finally {
      await own.call("PATCH", url, { continueOpenRequests: true, resumeAfterReset: true });
    }
  });

  it("sends nothing once every request is settled", async () => {
    const session = await own.newSession(worker.id);
    const id = idOf(await own.ask(worker.id, session.id, `workspace-tool add_request ${JSON.stringify({ words: "Say hello" })}`));
    await own.ask(worker.id, session.id, `workspace-tool settle_request ${JSON.stringify({ request: id, review: "unchanged", result: "Said hello." })}`);
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(await continues(session.id)).toBeLessThanOrEqual(1);
    const before = await continues(session.id);
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(await continues(session.id)).toBe(before);
  });
});

describe("ask_the_person in a thread", () => {
  it("puts the question in the thread, keeps the thread on Needs you, and settles the question's thread request when none was named", async () => {
    const session = await client.newSession(agent.id);
    const reply = await tool(session.id, "ask_the_person", { question: "Which colour?", kind: "choice", choices: ["Blue", "Green"], details: "The logo is blue now." });
    expect(reply).toMatch(/Waiting on you and in this chat/);
    const asked = (await client.events(agent.id)).filter((stored) => stored.sessionId === session.id && stored.event.type === "question.asked").at(-1)?.event as
      | { id: string; record?: boolean; questions: { kind: string; details?: string }[] }
      | undefined;
    expect(asked?.record).toBe(true);
    expect(asked?.questions[0]).toMatchObject({ kind: "choice", details: "The logo is blue now." });
    expect((await thread(session.id)).state).toMatchObject({ settled: false, reason: "needs-you" });
  });

  it("refuses a question with a kind it does not know", async () => {
    const session = await client.newSession(agent.id);
    expect(await tool(session.id, "ask_the_person", { question: "Hm?", kind: "maybe" })).toMatch(/"kind" is "text", "choice", "yes-no" or "action"/);
  });
});

it("records a task review, resets it on reopen and tracks automatic completion", async () => {
  const { id } = await client.newSession(agent.id);
  const request = idOf(await tool(id, "add_request", { words: "Check the total" }));
  expect(await tool(id, "settle_request", { request, result: "Checked" })).toContain("Give a context review");
  expect((await thread(id)).requests[0]?.state).toBe("open");
  await tool(id, "settle_request", { request, result: "Checked", review: "unchanged" });
  expect(await tool(id, "read_requests")).toContain("Context review: unchanged");
  await tool(id, "reopen_request", { request });
  client.daemon.manager.threads.settleByPerson(agent.id, id);
  expect(await tool(id, "read_requests")).toContain("Context review: pending");
  await tool(id, "review_request", { request, review: "updated" });
  expect(await tool(id, "read_requests")).toContain("Context review: updated");
  expect(await tool((await client.newSession(agent.id)).id, "review_request", { request, review: "unchanged" })).toContain("no request");
});

it("refreshes the current rules after a command and on a later task, without crossing workspaces", async () => {
  const group = await client.call<GroupView>("POST", "/api/groups", { name: "Review" });
  const first = await client.createAgent({ name: "first", groupId: group.id });
  const { id } = await client.newSession(first.id);
  const memory = client.daemon.manager.context.byName(group.id, "memory", "memory")!;
  const save = (text: string) => client.call("PUT", `/api/workspaces/${group.id}/context/files/${memory.id}`, { items: [{ kind: "person-rule", text }] });
  await save("Use violet labels.");
  expect(await client.ask(first.id, id, "/echo test")).toBe("test");
  expect(await client.ask(first.id, id, "workspace")).toContain("Use violet labels.");
  await save("Use orange labels.");
  const refreshed = await client.ask(first.id, id, "workspace");
  expect(refreshed).toContain("Use orange labels.");
  expect(refreshed).not.toContain("Use violet labels.");
  expect(refreshed).not.toContain("The workflows of the Context center");
  expect(await client.ask(first.id, id, "workspace-tool read_workspace_overview {}")).toContain("Use orange labels.");
  const second = await client.createAgent({ name: "second", groupId: group.id });
  expect(await client.ask(second.id, (await client.newSession(second.id)).id, "workspace")).toContain("Use orange labels.");
  expect(await tool((await client.newSession(agent.id)).id, "read_workspace_overview")).not.toContain("Use orange labels.");
});

it("requires the current guide in each thread before a workspace change", async () => {
  const { id } = await client.newSession(agent.id);
  const name = "Release rules";
  await tool(id, "create_guide", { name, markdown: "Use when: every task\n\n## Rules\n\nUse blue." });
  const write = (session: string) => tool(session, "create_page", { name: "A receipt" });
  expect(await write(id)).toContain("Read the required guide");
  await tool(id, "read_artifact", { artifact: name, section: "Rules" });
  expect(await write(id)).toContain("Read the required guide");
  await tool(id, "read_artifact", { artifact: name });
  expect(await write(id)).toContain("page_");
  // The first message of a new thread holds the text of the required guide, so that thread does not have to open it.
  const { id: fresh } = await client.newSession(agent.id);
  expect(await client.ask(agent.id, fresh, "workspace")).toMatch(/<guide id="page_\w+" name="Release rules" required="true">[^]*Use blue\./);
  expect(await write(fresh)).toContain("page_");
  // An agent that changes a guide it has read knows the new text, so it does not read it again.
  await tool(id, "edit_artifact", { artifact: name, find: "Use blue.", replace: "Use red." });
  expect(await write(id)).toContain("page_");
  await tool(id, "delete_artifact", { artifact: name });
});

it("shows a thread what changed in a required guide it read, once, with its next message", async () => {
  const [reader, writer] = [(await client.newSession(agent.id)).id, (await client.newSession(agent.id)).id];
  const name = "Paint rules";
  const long = Array.from({ length: 60 }, (_, line) => `- Rule ${line}: keep part ${line} as it is, and do not paint it before the person says so.`).join("\n");
  await tool(writer, "create_guide", { name, markdown: `Use when: every task\n\n## Rules\n\n- Use blue.\n${long}` });
  for (const session of [reader, writer]) await tool(session, "read_artifact", { artifact: name });
  const write = () => tool(reader, "create_page", { name: "A second receipt" });
  expect(await write()).toContain("page_");
  await tool(writer, "edit_artifact", { artifact: name, find: "- Use blue.", replace: "- Use red." });
  const told = await client.ask(agent.id, reader, "workspace");
  expect(told).toContain(`The required guide "Paint rules"`);
  expect(told).toContain("New or changed lines:\n- Use red.");
  expect(told).toContain("Lines that no longer hold:\n- Use blue.");
  expect(told).not.toContain("Rule 30");
  // The changes were shown, so the thread can change the workspace, and they do not come again.
  expect(await write()).toContain("page_");
  expect(await client.ask(agent.id, reader, "workspace")).not.toContain("Use red.");
  // A required guide that is new in the middle of a thread is named, and must still be read.
  await tool(writer, "create_guide", { name: "Second rules", markdown: "Use when: every task\n\n- Work slowly." });
  expect(await write()).toContain("Read the required guide");
  await tool(reader, "read_artifact", { artifact: "Second rules" });
  expect(await write()).toContain("page_");
  await tool(writer, "read_artifact", { artifact: "Second rules" });
  await tool(writer, "delete_artifact", { artifact: "Second rules" });
  // A change too long to show asks for the whole guide.
  await tool(writer, "edit_artifact", { artifact: name, append: long.replaceAll("Rule", "Extra rule") });
  expect(await write()).toContain("Read the required guide");
  expect(await write()).toContain("Read the required guide");
  await tool(reader, "read_artifact", { artifact: name });
  expect(await write()).toContain("page_");
  await tool(writer, "delete_artifact", { artifact: name });
});

it("leaves a request that waits for its merge open when the run that made it ends", async () => {
  const { id } = await client.newSession(agent.id);
  const threads = client.daemon.manager.threads;
  threads.runMoment(agent.id, id, "Fix the issues", "opened", { request: 'Round 1 of the loop "Fix the issues"' });
  const code = threads.add(agent.id, id, "Fix the order form", true);
  threads.settle(agent.id, id, code.id, "Opened the pull request.", ["https://github.com/catervas/website/pull/7"]);
  threads.runMoment(agent.id, id, "Fix the issues", "done", { result: "Opened a pull request for the order form." });
  expect(Object.fromEntries(threads.view(agent.id, id).requests.map((each) => [each.words, each.state]))).toEqual({
    'Round 1 of the loop "Fix the issues"': "settled",
    "Fix the order form": "merge",
  });
});

it("keeps a completed job pending until a review and ignores duplicate reviews", async () => {
  const { id } = await client.newSession(agent.id);
  const threads = client.daemon.manager.threads;
  threads.runMoment(agent.id, id, "Reports", "opened");
  threads.runMoment(agent.id, id, "Reports", "done");
  const request = threads.view(agent.id, id).requests[0]!;
  expect(threads.reviewStatus(request)).toBe("pending");
  for (let i = 0; i < 2; i++) threads.review(agent.id, id, request.id, "unchanged");
  expect(threads.reviewStatus(request)).toBe("unchanged");
});
