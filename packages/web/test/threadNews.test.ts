import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The news of a changed thread carries the thread. The dashboard joins it into the lists that it holds, and reads a list
 * whole only when it cannot be sure that the list is current: after a lost connection, or with an older Catervas.
 */

type Row = { agentId: string; sessionId: string; title: string; lastActiveAt: number; state: { settled: boolean }; requests: never[] };
const thread = (sessionId: string, title: string, lastActiveAt: number): Row => ({ agentId: "a", sessionId, title, lastActiveAt, state: { settled: false }, requests: [] });
const session = (id: string, title: string, createdAt: number) => ({ id, title, live: true, createdAt });
const agent = { id: "a", name: "Alex", state: "running", group: { id: "g" } };

const THREADS = "/api/groups/g/threads";
const SESSIONS = "/api/agents/a/sessions";

let store: any;
let reads: string[];
/** What the service would answer now. `at` null is a Catervas from before the news carried threads. */
let service: { at: number | null; threads: Row[]; sessions: ReturnType<typeof session>[]; fails: boolean };
/** While set, each answer waits. It holds what the service knew when it was asked. */
let held: (() => void)[] | null;
let sockets: { onopen(): void; onclose(): void; onmessage(message: { data: string }): void }[];

const titles = () => store.snapshot().threads.g.map((row: Row) => row.title);
const names = () => store.snapshot().sessions.a.map((row: { title: string }) => row.title);
const wholeReads = (route: string) => reads.filter((each) => each === route).length;
const pass = (ms = 400) => vi.advanceTimersByTimeAsync(ms);
const news = (at: number, sessionId: string, row: Row | null, view?: unknown) =>
  sockets.at(-1)!.onmessage({ data: JSON.stringify({ type: "threads", groupId: "g", agentId: "a", sessionId, at, thread: row, session: view ?? null }) });
const oldNews = (sessionId: string) => sockets.at(-1)!.onmessage({ data: JSON.stringify({ type: "threads", groupId: "g", agentId: "a", sessionId }) });

beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.stubGlobal("localStorage", { getItem: () => null, setItem() {}, removeItem() {} });
  vi.stubGlobal("window", { location: { protocol: "http:", host: "localhost", pathname: "/", search: "" }, addEventListener() {} });
  sockets = [];
  vi.stubGlobal("WebSocket", class {
    static OPEN = 1;
    readyState = 1;
    constructor() { sockets.push(this as never); }
    send() {}
  });
  reads = [];
  held = null;
  service = { at: 10, threads: [thread("s2", "Two", 200), thread("s1", "One", 100)], sessions: [session("s2", "Two", 2), session("s1", "One", 1)], fails: false };
  vi.stubGlobal("fetch", async (url: string) => {
    reads.push(url);
    if (service.fails) return Response.json({ error: "no" }, { status: 500 });
    const headers: Record<string, string> = service.at === null ? {} : { "catervas-news": String(service.at) };
    const answer =
      url === THREADS ? Response.json({ threads: service.threads }, { headers }) :
      url === SESSIONS ? Response.json(service.sessions, { headers }) :
      url === "/api/agents" ? Response.json([agent]) :
      url === "/api/groups" ? Response.json([{ id: "g", name: "West", members: ["a"], items: [] }]) :
      Response.json(url.endsWith("/notices") ? { notices: [] } : []);
    if (held && (url === THREADS || url === SESSIONS)) await new Promise<void>((resolve) => held!.push(resolve));
    return answer;
  });
  store = (await import("../src/store")).store;
  Object.assign(store.snapshot(), { agents: [agent], groups: [{ id: "g", name: "West", members: ["a"], items: [] }] });
  store.connect();
  sockets[0]!.onopen();
  await store.loadThreads("g", true);
  await store.loadSessions("a", true);
  reads.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("news of a thread that is joined into the list", () => {
  it("shows a changed, a new and a deleted thread without reading any list", async () => {
    news(11, "s1", thread("s1", "One, renamed", 300), session("s1", "One, renamed", 1));
    news(12, "s3", thread("s3", "Three", 250), undefined);
    news(13, "s2", null);
    expect(titles()).toEqual(["One, renamed", "Three"]);
    expect(names()).toEqual(["Two", "One, renamed"]);
    await pass();
    expect(wholeReads(THREADS)).toBe(0);
  });

  it("does not read the threads of an agent again when the news of the changed one follows", async () => {
    sockets[0]!.onmessage({ data: JSON.stringify({ type: "agent", agent, newsFollows: true }) });
    news(11, "s1", thread("s1", "One", 300), session("s1", "One!", 1));
    await pass();
    expect(wholeReads(SESSIONS)).toBe(0);
    expect(names()).toEqual(["Two", "One!"]);
    // A change to the agent itself can change every one of its threads.
    sockets[0]!.onmessage({ data: JSON.stringify({ type: "agent", agent }) });
    await pass();
    expect(wholeReads(SESSIONS)).toBe(1);
  });

  it("reads an agent's list whole when a thread that it does not know came or went", async () => {
    service.sessions = [session("s3", "Three", 3), session("s1", "One", 1)];
    news(11, "s3", thread("s3", "Three", 300), session("s3", "Three", 3));
    news(12, "s2", null);
    await pass();
    expect(wholeReads(SESSIONS)).toBe(1);
    expect(names()).toEqual(["Three", "One"]);
  });

  it("leaves out news that is older than the list", async () => {
    news(9, "s1", thread("s1", "One, long ago", 1), session("s1", "One, long ago", 1));
    expect(titles()).toEqual(["Two", "One"]);
    expect(names()).toEqual(["Two", "One"]);
    await pass();
    expect(wholeReads(THREADS)).toBe(0);
  });

  it("keeps news that arrives while the whole list is on its way, unless the list is newer", async () => {
    held = [];
    const reading = [store.loadThreads("g", true), store.loadSessions("a", true)];
    await pass(0);
    news(10, "s2", thread("s2", "Two, in the list already", 200), session("s2", "Two, in the list already", 2));
    news(11, "s1", thread("s1", "One, after the list", 300), session("s1", "One, after the list", 1));
    held.splice(0).forEach((go) => go());
    await Promise.all(reading);
    expect(titles()).toEqual(["One, after the list", "Two"]);
    expect(names()).toEqual(["Two", "One, after the list"]);
  });

  it("reads both lists again after a rename, a restart or a move of an agent", async () => {
    sockets[0]!.onmessage({ data: JSON.stringify({ type: "agent", agent: { ...agent, name: "Alma" } }) });
    await pass();
    expect(wholeReads(THREADS)).toBe(1);
    sockets[0]!.onmessage({ data: JSON.stringify({ type: "groups", groups: [{ id: "g", name: "West", members: ["a", "b"], items: [] }] }) });
    await pass();
    expect(wholeReads(THREADS)).toBe(2);
    sockets[0]!.onmessage({ data: JSON.stringify({ type: "groups", groups: [{ id: "g", name: "West", members: ["a", "b"], items: [] }] }) });
    await pass();
    expect(wholeReads(THREADS)).toBe(2);
  });
});

describe("when the list can be out of date", () => {
  const drop = async () => {
    sockets.at(-1)!.onclose();
    await pass(5000);
    sockets.at(-1)!.onopen();
  };

  it("reads both lists whole after a lost connection, and joins the news from then on", async () => {
    // Catervas started again: its numbers start again too.
    service.at = 0;
    service.threads = [thread("s2", "Two, changed meanwhile", 200)];
    await drop();
    await pass();
    expect(wholeReads(THREADS)).toBe(1);
    expect(wholeReads(SESSIONS)).toBe(1);
    expect(titles()).toEqual(["Two, changed meanwhile"]);
    news(1, "s1", thread("s1", "One is back", 300), session("s1", "One is back", 1));
    await pass();
    expect(titles()).toEqual(["One is back", "Two, changed meanwhile"]);
    expect(wholeReads(THREADS)).toBe(1);
  });

  it("reads the list whole at the next news when the read after a lost connection failed", async () => {
    service.fails = true;
    await drop();
    await pass();
    service.fails = false;
    service.threads = [thread("s2", "Two, changed meanwhile", 200)];
    reads.length = 0;
    news(11, "s2", thread("s2", "Two, changed meanwhile", 200), session("s2", "Two", 2));
    await pass();
    expect(wholeReads(THREADS)).toBe(1);
    expect(titles()).toEqual(["Two, changed meanwhile"]);
  });

  it("does not trust a read that began before the connection was lost", async () => {
    held = [];
    const reading = store.loadThreads("g", true);
    await pass(0);
    const waiting = held;
    held = null;
    service.fails = true;
    await drop();
    waiting.forEach((go) => go());
    await reading;
    await pass();
    service.fails = false;
    reads.length = 0;
    news(11, "s1", thread("s1", "One", 300), session("s1", "One", 1));
    await pass();
    expect(wholeReads(THREADS)).toBe(1);
  });

  it("reads the lists whole at each news of a Catervas from before", async () => {
    service.at = null;
    await store.loadThreads("g", true);
    reads.length = 0;
    oldNews("s1");
    oldNews("s2");
    await pass();
    expect(wholeReads(THREADS)).toBe(1);
  });

  it("reads both lists whole when very many threads changed at once", async () => {
    oldNews("s1");
    await pass();
    expect(wholeReads(THREADS)).toBe(1);
    expect(wholeReads(SESSIONS)).toBe(1);
  });
});
