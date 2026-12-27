import fs from "node:fs";
import { listMark } from "@catervas/core";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import { startDaemon, type AgentView, type GroupView, type SessionView } from "../src/index.js";
import type { WorkspaceThread } from "../src/manager.js";
import { phoneLive } from "../src/phones/phone-views.js";
import { StandInPeople, STAND_IN_HEADER } from "../src/sockets.js";
import type { Store } from "../src/store.js";
import { ThreadNews } from "../src/thread-news.js";
import { Client, sleep, tempHome } from "./helpers.js";

/**
 * A changed thread goes to the open dashboards with the news, so that they do not read every thread of the workspace
 * again for each turn. A list that a dashboard joined from the news must be the list that Catervas would give it now.
 */

let home: string;
let daemon: Awaited<ReturnType<typeof startDaemon>>;
let owner: Client;
let workspace: GroupView;
let agent: AgentView;

interface News {
  type: string;
  groupId?: string;
  agentId: string;
  sessionId: string;
  at?: number;
  thread?: WorkspaceThread | null;
  session?: SessionView | null;
  newsFollows?: boolean;
  agent?: AgentView;
}

async function listen(person?: string): Promise<{ heard: News[]; close(): void }> {
  const headers: Record<string, string> = person ? { [STAND_IN_HEADER]: person, origin: daemon.url } : { authorization: `Bearer ${daemon.token}` };
  const socket = new WebSocket(`${daemon.url.replace("http", "ws")}/api/stream`, { headers });
  const heard: News[] = [];
  socket.on("message", (data) => heard.push(JSON.parse(String(data))));
  await new Promise((resolve, reject) => { socket.once("open", resolve); socket.once("error", reject); });
  return { heard, close: () => socket.close() };
}

/** A list, with the number of the newest news that it holds already. */
async function read<T>(route: string): Promise<{ body: T; at: number }> {
  const answer = await fetch(daemon.url + route, { headers: { authorization: `Bearer ${daemon.token}` } });
  return { body: (await answer.json()) as T, at: Number(answer.headers.get("catervas-news") ?? NaN) };
}
const readThreads = () => read<{ threads: WorkspaceThread[] }>(`/api/groups/${workspace.id}/threads`);
const readSessions = (id = agent.id) => read<SessionView[]>(`/api/agents/${id}/sessions`);

const threadNews = (heard: News[], sessionId?: string) => heard.filter((each) => each.type === "threads" && (sessionId === undefined || each.sessionId === sessionId));
const quiet = () => sleep(700);
const byId = <T>(rows: T[], id: (row: T) => string) => [...rows].sort((a, b) => id(a).localeCompare(id(b)));

beforeAll(async () => {
  home = tempHome();
  daemon = await startDaemon({
    home,
    port: 0,
    keyStore: null,
    threadContinueMs: 600_000,
    sockets: { identity: new StandInPeople({ nadia: { email: "nadia@example.com", name: "Nadia" } }) },
  });
  owner = new Client(daemon);
  workspace = await owner.call<GroupView>("POST", "/api/groups", { name: "Night shift" });
  agent = await owner.createAgent({ name: "alice", groupId: workspace.id, approvals: "auto-all" });
});

afterAll(async () => {
  await owner.destroyAll();
  await daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("news of a changed thread", () => {
  it("joined into the lists read before, gives the same lists as reading them again", async () => {
    const old = await owner.newSession(agent.id);
    await owner.ask(agent.id, old.id, "hello");
    const gone = await owner.newSession(agent.id);
    await owner.ask(agent.id, gone.id, "hello too");
    await quiet();
    const reader = await listen();
    const threads = await readThreads();
    const sessions = await readSessions();
    const tool = (sessionId: string, name: string, args: unknown = {}) => owner.ask(agent.id, sessionId, `workspace-tool ${name} ${JSON.stringify(args)}`);

    const fresh = await owner.newSession(agent.id);
    const request = /req_[a-z0-9]+/.exec(await tool(fresh.id, "add_request", { words: "Write the pricing page" }))![0];
    await tool(fresh.id, "settle_request", { request, review: "unchanged", result: "Page: Pricing" });
    await owner.ask(agent.id, old.id, "hello again");
    await owner.call("POST", `/api/agents/${agent.id}/sessions/${old.id}/settle`);
    await owner.call("DELETE", `/api/agents/${agent.id}/sessions/${gone.id}`);
    // Nothing else happens in it, so only its own news can tell that it is there.
    const empty = await owner.newSession(agent.id);
    await quiet();
    reader.close();

    const heldThreads = new Map(threads.body.threads.map((row) => [row.sessionId, row]));
    const heldSessions = new Map(sessions.body.map((row) => [row.id, row]));
    for (const news of threadNews(reader.heard)) {
      expect(news).toMatchObject({ groupId: workspace.id, agentId: agent.id, at: expect.any(Number) });
      if (news.at! > threads.at) news.thread ? heldThreads.set(news.sessionId, news.thread) : heldThreads.delete(news.sessionId);
      if (news.at! > sessions.at) news.session ? heldSessions.set(news.sessionId, news.session) : heldSessions.delete(news.sessionId);
    }
    expect(byId([...heldThreads.values()], (row) => row.sessionId)).toEqual(byId((await readThreads()).body.threads, (row) => row.sessionId));
    expect(byId([...heldSessions.values()], (row) => row.id)).toEqual(byId((await readSessions()).body, (row) => row.id));
    expect(heldThreads.has(gone.id)).toBe(false);
    expect(heldThreads.has(empty.id)).toBe(true);
  });

  it("goes once for a burst of changes, and the agent's news says that it follows", async () => {
    const session = await owner.newSession(agent.id);
    await owner.ask(agent.id, session.id, "hello");
    await quiet();
    const reader = await listen();
    await owner.ask(agent.id, session.id, "hello again");
    await quiet();
    reader.close();
    // The start and the end of a reply come within the same moment here.
    expect(threadNews(reader.heard, session.id).length).toBeLessThanOrEqual(2);
    const told = reader.heard.filter((each) => each.type === "agent" && each.agent!.id === agent.id);
    expect(told.length).toBeGreaterThan(0);
    expect(told.map((each) => each.newsFollows)).toEqual(told.map(() => true));

    const renamed = await listen();
    await owner.call("PATCH", `/api/agents/${agent.id}`, { name: "alma" });
    await quiet();
    renamed.close();
    expect(renamed.heard.filter((each) => each.type === "agent").map((each) => each.newsFollows)).toEqual([undefined]);
  });

  it("leaves the threads out when very many changed at once, so that the list is read whole", async () => {
    const manager = daemon.manager;
    const ids: string[] = [];
    for (let index = 0; index < 25; index++) ids.push((await owner.newSession(agent.id)).id);
    await quiet();
    const reader = await listen();
    for (const id of ids) manager.notePersonMessage(agent.id, id);
    await quiet();
    reader.close();
    const news = threadNews(reader.heard);
    expect(news).toHaveLength(1);
    expect(news[0]).toMatchObject({ groupId: workspace.id, agentId: agent.id });
    expect(news[0]).not.toHaveProperty("thread");
  });

  it("still goes, without the thread, when the thread cannot be read", async () => {
    const session = await owner.newSession(agent.id);
    await quiet();
    const store = (daemon.manager as unknown as { store: Store }).store;
    const reader = await listen();
    const told = vi.spyOn(console, "error").mockImplementation(() => {});
    const read = vi.spyOn(store, "threadRequests").mockImplementation(() => { throw new Error("The disk did not answer."); });
    try {
      (daemon.manager as unknown as { threadNews: { add(agentId: string, sessionId: string): void } }).threadNews.add(agent.id, session.id);
      await quiet();
      expect(told).toHaveBeenCalledWith(expect.stringContaining("The disk did not answer."));
    } finally {
      read.mockRestore();
      told.mockRestore();
      reader.close();
    }
    expect(threadNews(reader.heard)).toEqual([{ type: "threads", groupId: workspace.id, agentId: agent.id, sessionId: session.id }]);
  });

  it("reaches nobody outside the workspace, nor a person who was removed while it waited", async () => {
    const session = await owner.newSession(agent.id);
    await quiet();
    const nadia = await listen("nadia");
    daemon.manager.notePersonMessage(agent.id, session.id);
    await quiet();
    expect(threadNews(nadia.heard)).toEqual([]);

    await owner.call("POST", `/api/groups/${workspace.id}/invitations`, { email: "nadia@example.com", role: "member" });
    await owner.as("nadia").call("GET", "/api/me");
    daemon.manager.notePersonMessage(agent.id, session.id);
    await quiet();
    expect(threadNews(nadia.heard, session.id)).toHaveLength(1);

    daemon.manager.notePersonMessage(agent.id, session.id);
    await owner.call("DELETE", `/api/groups/${workspace.id}/members/nadia`);
    await quiet();
    expect(threadNews(nadia.heard, session.id)).toHaveLength(1);
    nadia.close();
  });

  it("is checked with a mark that only people of the workspace get", async () => {
    const nadia = await listen("nadia");
    const reader = await listen();
    const marks = (heard: News[]) => heard.filter((each) => each.type === "threadsCheck");
    await daemon.manager.checkThreads();
    await quiet();
    expect(marks(nadia.heard)).toEqual([]);
    expect(marks(reader.heard)).toEqual([
      { type: "threadsCheck", groupId: workspace.id, agentId: agent.id, at: expect.any(Number), threads: listMark((await readThreads()).body.threads), sessions: listMark((await readSessions()).body) },
    ]);
    // A phone shows no list that it joined itself.
    expect(phoneLive({ ...marks(reader.heard)[0]! })).toBeNull();
    reader.close();
    nadia.close();
  });

  it("is checked each minute, until Catervas stops", () => {
    vi.useFakeTimers();
    try {
      let checks = 0;
      const news = new ThreadNews(() => {}, () => void checks++);
      vi.advanceTimersByTime(3 * 60_000);
      expect(checks).toBe(3);
      news.close();
      vi.advanceTimersByTime(3 * 60_000);
      expect(checks).toBe(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it("is checked for the other agents too when the lists of one cannot be read", async () => {
    const other = await owner.createAgent({ name: "bob", groupId: workspace.id });
    const store = (daemon.manager as unknown as { store: Store }).store;
    const reader = await listen();
    const told = vi.spyOn(console, "error").mockImplementation(() => {});
    const real = store.threadRequests.bind(store);
    const read = vi.spyOn(store, "threadRequests").mockImplementation((agentId, ...rest) => {
      if (agentId === agent.id) throw new Error("The disk did not answer.");
      return real(agentId, ...rest);
    });
    try {
      await daemon.manager.checkThreads();
      await quiet();
      expect(told).toHaveBeenCalledWith(expect.stringContaining("The disk did not answer."));
    } finally {
      read.mockRestore();
      told.mockRestore();
      reader.close();
    }
    expect(reader.heard.filter((each) => each.type === "threadsCheck").map((each) => each.agentId)).toEqual([other.id]);
  });

  it("gives a phone the thread as its list holds it, without the words of the requests", () => {
    const thread = { agentId: "ag_1", sessionId: "ses_1", agentName: "Mia", title: "The site", lastActiveAt: 5, state: "done", settledByPersonAt: null, folder: "/home/private" };
    const requests = [{ id: "req_1", words: "private", state: "closed", result: "It is done.\nprivate", endedAt: 4 }];
    const news = { type: "threads", groupId: "grp_1", agentId: "ag_1", sessionId: "ses_1", at: 3, thread: { ...thread, requests }, session: { title: "private" } };
    const { folder: _folder, ...held } = thread;
    const told = phoneLive(news);
    expect(told).toEqual({ type: "threads", groupId: "grp_1", agentId: "ag_1", sessionId: "ses_1", thread: { ...held, requests: [{ state: "closed", result: "It is done.", endedAt: 4 }] } });
    expect(JSON.stringify(told)).not.toContain("private");
    expect(phoneLive({ ...news, thread: null })).toEqual({ type: "threads", groupId: "grp_1", agentId: "ag_1", sessionId: "ses_1", thread: null });
  });

  it("asks GitHub again about an open pull request of another thread, though nobody reads the list", async () => {
    const held = await owner.newSession(agent.id);
    const busy = await owner.newSession(agent.id);
    const store = (daemon.manager as unknown as { store: Store }).store;
    const url = "https://github.com/catervas/site/pull/4";
    store.setSessionRemote(agent.id, held.id, { pushed: true, pullRequest: { url, repo: "catervas/site", number: 4, state: "open", checkedAt: 0 } });
    const asked: string[] = [];
    const inner = daemon.manager as unknown as { pullRequestsAt: Map<string, number>; refreshPullRequest(agentId: string, sessionId: string, url: string): Promise<void> };
    // As a minute after the last look.
    inner.pullRequestsAt.clear();
    const real = inner.refreshPullRequest;
    inner.refreshPullRequest = async (_agentId, sessionId) => void asked.push(sessionId);
    try {
      const reader = await listen();
      daemon.manager.notePersonMessage(agent.id, busy.id);
      await quiet();
      daemon.manager.notePersonMessage(agent.id, busy.id);
      await quiet();
      reader.close();
    } finally {
      inner.refreshPullRequest = real;
    }
    expect(asked).toEqual([held.id]);
  });
});
