import { listMark } from "@catervas/core";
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
/** While set, each answer comes after so many milliseconds. */
let delay: (() => number) | null;
/** What the page listens for, by the name of the event. */
let listeners: Map<string, () => void>;
let sockets: { onopen(): void; onclose(): void; onmessage(message: { data: string }): void }[];

const titles = () => store.snapshot().threads.g.map((row: Row) => row.title);
const names = () => store.snapshot().sessions.a.map((row: { title: string }) => row.title);
const wholeReads = (route: string) => reads.filter((each) => each === route).length;
const pass = (ms = 400) => vi.advanceTimersByTimeAsync(ms);
const news = (at: number, sessionId: string, row: Row | null, view?: unknown) =>
  sockets.at(-1)!.onmessage({ data: JSON.stringify({ type: "threads", groupId: "g", agentId: "a", sessionId, at, thread: row, session: view ?? null }) });
const checkText = (at: number, threads: Row[], sessions: unknown[]) => JSON.stringify({ type: "threadsCheck", groupId: "g", agentId: "a", at, threads: listMark(threads), sessions: listMark(sessions as object[]) });
const check = (at: number) => sockets.at(-1)!.onmessage({ data: checkText(at, service.threads, service.sessions) });
const oldNews = (sessionId: string) => sockets.at(-1)!.onmessage({ data: JSON.stringify({ type: "threads", groupId: "g", agentId: "a", sessionId }) });

beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.stubGlobal("localStorage", { getItem: () => null, setItem() {}, removeItem() {} });
  vi.stubGlobal("window", { location: { protocol: "http:", host: "localhost", pathname: "/", search: "" }, addEventListener: (name: string, listener: () => void) => listeners.set(name, listener) });
  sockets = [];
  vi.stubGlobal("WebSocket", class {
    static OPEN = 1;
    readyState = 1;
    constructor() { sockets.push(this as never); }
    send() {}
  });
  reads = [];
  held = null;
  delay = null;
  listeners = new Map();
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
    if (delay && (url === THREADS || url === SESSIONS)) await new Promise<void>((resolve) => setTimeout(resolve, delay!()));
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

  it("refreshes both lists after a rename and only the threads when group members change", async () => {
    sockets[0]!.onmessage({ data: JSON.stringify({ type: "agent", agent: { ...agent, name: "Alma" } }) });
    await pass();
    expect([wholeReads(THREADS), wholeReads(SESSIONS)]).toEqual([1, 1]);
    sockets[0]!.onmessage({ data: JSON.stringify({ type: "groups", groups: [{ id: "g", name: "West", members: ["a", "b"], items: [] }] }) });
    await pass();
    expect([wholeReads(THREADS), wholeReads(SESSIONS)]).toEqual([2, 1]);
    sockets[0]!.onmessage({ data: JSON.stringify({ type: "groups", groups: [{ id: "g", name: "West", members: ["a", "b"], items: [] }] }) });
    await pass();
    expect([wholeReads(THREADS), wholeReads(SESSIONS)]).toEqual([2, 1]);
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

describe("the regular check of the lists", () => {
  it("reads nothing when both lists are the same as those of Catervas", async () => {
    news(11, "s1", thread("s1", "One!", 300), session("s1", "One!", 1));
    service.threads = [thread("s1", "One!", 300), thread("s2", "Two", 200)];
    service.sessions = [session("s2", "Two", 2), session("s1", "One!", 1)];
    check(12);
    await pass();
    expect(reads).toEqual([]);
  });

  it("finds a change that gave no news, and reads only the list that differs", async () => {
    service.threads = [thread("s2", "Two, changed without news", 200), thread("s1", "One", 100)];
    check(11);
    await pass();
    expect(titles()).toEqual(["Two, changed without news", "One"]);
    expect([wholeReads(THREADS), wholeReads(SESSIONS)]).toEqual([1, 0]);
    service.sessions = [session("s2", "Two, changed without news", 2), session("s1", "One", 1)];
    check(12);
    await pass();
    expect(names()).toEqual(["Two, changed without news", "One"]);
    expect([wholeReads(THREADS), wholeReads(SESSIONS)]).toEqual([1, 1]);
  });

  it("compares only the threads of the agent that the check is about", async () => {
    news(11, "s9", { ...thread("s9", "Of another agent", 900), agentId: "b" });
    await pass();
    reads.length = 0;
    check(12);
    await pass();
    expect(wholeReads(THREADS)).toBe(0);
  });

  it("leaves out a check that is older than the list", async () => {
    const before = checkText(9, [thread("s1", "One, long ago", 1)], []);
    sockets[0]!.onmessage({ data: before });
    await pass();
    expect(reads).toEqual([]);
  });

  it("tries again when the read of a list that differs failed", async () => {
    service.threads = [thread("s2", "Two, changed without news", 200)];
    service.fails = true;
    check(11);
    await pass();
    expect(titles()).toEqual(["Two", "One"]);
    service.fails = false;
    check(12);
    await pass();
    expect(titles()).toEqual(["Two, changed without news"]);
  });
});

describe("a page that shows again", () => {
  const away = async (ms: number) => {
    vi.stubGlobal("document", { visibilityState: "hidden" });
    listeners.get("visibilitychange")!();
    await pass(ms);
    vi.stubGlobal("document", { visibilityState: "visible" });
    listeners.get("visibilitychange")!();
    await pass();
  };

  it("reads its lists whole after a long time, and not after a short one", async () => {
    await away(60_000);
    expect(reads).toEqual([]);
    service.threads = [thread("s2", "Two, changed meanwhile", 200)];
    await away(6 * 60_000);
    expect([wholeReads(THREADS), wholeReads(SESSIONS)]).toEqual([1, 1]);
    expect(titles()).toEqual(["Two, changed meanwhile"]);
  });
});

/**
 * Many random changes, one in four without news, while reads take a random time, the news is late and the connection is
 * lost now and then. After each round one check goes out. The lists must then be those that Catervas gives.
 */
describe("the lists after random changes", () => {
  for (const seed of [1, 2, 3, 4]) {
    it(`are those of Catervas after each check (${seed})`, { timeout: 60_000 }, async () => {
      let state = seed * 7919;
      const random = (below: number) => {
        state = (Math.imul(state, 1103515245) + 12345) >>> 0;
        return Math.floor((state / 2 ** 32) * below);
      };
      delay = () => random(900);
      let clock = 1000;
      let made = 3;
      let on = 0;
      let last = 0;
      let drifted = 0;
      // One connection keeps the order of what it carries, however late. What a lost one still carried never arrives.
      const send = (data: string) => {
        const socket = sockets.at(-1)!;
        const connection = on;
        last = Math.max(last, Date.now() + random(200));
        setTimeout(() => connection === on && socket.onmessage({ data }), last - Date.now());
      };
      const tell = (id: string) =>
        send(JSON.stringify({ type: "threads", groupId: "g", agentId: "a", sessionId: id, at: ++service.at!, thread: service.threads.find((row) => row.sessionId === id) ?? null, session: service.sessions.find((row) => row.id === id) ?? null }));
      const sendCheck = () => send(checkText(++service.at!, service.threads, service.sessions));
      const change = () => {
        const kind = random(10);
        const old = service.sessions[random(service.sessions.length)];
        const id = kind < 2 || !old ? `s${made++}` : old.id;
        const threads = service.threads.filter((row) => row.sessionId !== id);
        const time = ++clock;
        if (kind === 2) service.sessions = service.sessions.filter((row) => row.id !== id);
        else {
          threads.unshift(thread(id, `Title ${time}`, time));
          service.sessions = old?.id === id ? service.sessions.map((row) => (row.id === id ? { ...row, title: `Title ${time}` } : row)) : [session(id, `Title ${time}`, time), ...service.sessions];
        }
        service.threads = threads;
        if (random(4) > 0) tell(id);
      };
      const loseConnection = async () => {
        on += 1;
        sockets.at(-1)!.onclose();
        change();
        // Catervas possibly started again. Its numbers then start again too.
        if (random(2) === 0) service.at = 0;
        await pass(5000);
        sockets.at(-1)!.onopen();
      };
      for (let round = 0; round < 60; round++) {
        for (let step = random(8); step >= 0; step--) {
          const what = random(20);
          if (what === 0) await loseConnection();
          else if (what === 1) sendCheck();
          else if (what === 2) void store.loadThreads("g", true);
          else change();
          await pass(random(500));
        }
        await pass(3000);
        const wanted = [service.threads, service.sessions];
        const held = () => [store.snapshot().threads.g, store.snapshot().sessions.a];
        if (JSON.stringify(held()) !== JSON.stringify(wanted)) drifted += 1;
        sendCheck();
        await pass(3000);
        expect(held()).toEqual(wanted);
      }
      // The rounds are of use only when the lists did differ before the check.
      expect(drifted).toBeGreaterThan(10);
    });
  }
});
