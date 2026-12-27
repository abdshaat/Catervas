import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ArrivedEvents, MOST_AWAY, OPEN_WAIT_MS, OTHER_WAIT_MS, threadEvents, type ArrivedEvent } from "../src/arrivedEvents";

const event = (seq: number, sessionId = "s", agentId = "a"): ArrivedEvent => ({ agentId, stored: { seq, sessionId, ts: 0, event: { type: "message.delta", role: "assistant", messageId: "m", text: String(seq) } } as never });

describe("the events of the live stream", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const setup = () => {
    const shown: number[][] = [];
    const arrived = new ArrivedEvents((events) => shown.push(events.map((each) => each.stored.seq)), (_agent, session) => session === "open");
    return { shown, arrived };
  };

  it("are shown as one change when they arrive close together", () => {
    const { shown, arrived } = setup();
    for (let seq = 1; seq <= 5; seq++) arrived.add(event(seq, "open"));
    expect(shown).toEqual([]);
    vi.advanceTimersByTime(OPEN_WAIT_MS);
    expect(shown).toEqual([[1, 2, 3, 4, 5]]);
  });

  it("wait longer for a thread that is not on the screen, but not behind the open one", () => {
    const { shown, arrived } = setup();
    arrived.add(event(1, "other"));
    vi.advanceTimersByTime(OPEN_WAIT_MS);
    expect(shown).toEqual([]);
    arrived.add(event(2, "open"));
    vi.advanceTimersByTime(OPEN_WAIT_MS);
    expect(shown).toEqual([[1, 2]]);
    arrived.add(event(3, "other"));
    vi.advanceTimersByTime(OTHER_WAIT_MS);
    expect(shown).toEqual([[1, 2], [3]]);
  });

  it("are shown at once when something has to decide by them", () => {
    const { shown, arrived } = setup();
    arrived.add(event(1, "other"));
    arrived.flush();
    arrived.flush();
    expect(shown).toEqual([[1]]);
    vi.advanceTimersByTime(OTHER_WAIT_MS * 2);
    expect(shown).toEqual([[1]]);
  });
});

describe("the events of one thread", () => {
  it("stay the same list while only other threads have news", () => {
    const [one, two, three] = [event(1).stored, event(2, "other").stored, event(3).stored];
    const first = threadEvents([one, two], "s", []);
    expect(first).toEqual([one]);
    expect(threadEvents([one, two, event(4, "other").stored], "s", first)).toBe(first);
    expect(threadEvents([one, two, three], "s", first)).toEqual([one, three]);
  });
});

describe("the dashboard with many threads", () => {
  let store: typeof import("../src/store").store;
  const receive = (message: unknown) => (store as unknown as { receive(message: unknown): void }).receive(message);
  const send = (seq: number, sessionId: string, body: Record<string, unknown>) => receive({ type: "event", agentId: "a", seq, sessionId, ts: 0, event: body });
  const words = (text: string) => ({ type: "message.delta", role: "assistant", messageId: "m", text });
  const part = [2, 3, 4].map((seq) => ({ seq, sessionId: "two", ts: 0, event: seq === 2 ? { type: "turn.start" } : words(String(seq)) }));

  beforeEach(async () => {
    vi.resetModules();
    vi.stubGlobal("localStorage", { getItem: () => null, setItem() {}, removeItem() {} });
    vi.stubGlobal("fetch", async (url: string) => Response.json(url.includes("/history") ? { events: url.includes("/two/") ? part : [], more: false } : {}));
    store = (await import("../src/store")).store;
    const thread = (id: string) => ({ id, live: true, resumable: false, createdAt: 1, title: id });
    Object.assign(store.snapshot(), { agents: [{ id: "a", state: "running", options: [], commands: [] }], selectedAgentId: "a", sessions: { a: [thread("one"), thread("two")] }, selectedSession: { a: "one" } });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("draws many events as one change", async () => {
    let changes = 0;
    store.subscribe(() => void (changes += 1));
    for (let seq = 1; seq <= 50; seq++) send(seq, "one", words("x"));
    await vi.waitFor(() => expect(store.snapshot().events.a).toHaveLength(50));
    expect(changes).toBe(1);
  });

  it("keeps no words of a thread that nobody opened, and shows its turns whole once it is open", async () => {
    receive({ type: "subscribed", agentId: "a", from: 0 });
    send(1, "two", { type: "turn.start" });
    send(3, "two", words("3"));
    await vi.waitFor(() => expect(store.snapshot().events.a?.map((each) => each.seq)).toEqual([1]));
    store.selectSession("a", "two");
    await store.loadHistory("a", "two");
    // The turn before the part that was read is left out: it would show without its words.
    expect(store.snapshot().events.a?.filter((each) => each.sessionId === "two").map((each) => each.seq)).toEqual([2, 3, 4]);
    send(5, "two", words("5"));
    await vi.waitFor(() => expect(store.snapshot().events.a?.at(-1)?.seq).toBe(5));
  });

  const kinds = (sessionId: string) => store.snapshot().events.a?.filter((each) => each.sessionId === sessionId).map((each) => each.event.type);
  /** One step of an agent: a call of a tool and its long output. */
  const step = (seq: number, sessionId: string) => {
    send(seq, sessionId, { type: "tool.call", id: `t${seq}`, name: "Terminal", kind: "execute", input: {} });
    send(seq + 1, sessionId, { type: "tool.update", id: `t${seq}`, status: "ok", output: "a long output" });
  };

  it("keeps no steps of a thread that nobody opened, only what says whether it works", async () => {
    send(1, "two", { type: "turn.start" });
    step(2, "two");
    send(4, "two", { type: "error", message: "No." });
    send(5, "two", { type: "turn.end", reason: "done" });
    await vi.waitFor(() => expect(kinds("two")).toEqual(["turn.start", "error", "turn.end"]));
  });

  it("asks a new connection only for what did not arrive yet, also when it was not kept", async () => {
    receive({ type: "subscribed", agentId: "a", from: 0 });
    for (let seq = 1; seq < 21; seq += 2) step(seq, "two");
    const sent: { type: string; after?: number }[] = [];
    Object.assign(store, { socket: { readyState: WebSocket.OPEN, send: (text: string) => sent.push(JSON.parse(text)) } });
    (store as unknown as { follow(agentId: string): void }).follow("a");
    expect(sent.find((each) => each.type === "subscribe")?.after).toBe(20);
  });

  it("shows what arrives late of one thread, though the person opened another one that is further", async () => {
    receive({ type: "subscribed", agentId: "a", from: 0 });
    const stay = store.showThread("a", "one");
    await vi.waitFor(() => expect(store.snapshot().history["a one"]?.loading).toBe(false));
    send(1, "one", { type: "turn.start" });
    await vi.waitFor(() => expect(kinds("one")).toEqual(["turn.start"]));
    stay();
    // The reading of thread two brings the events 2 to 4 and 7 before the live connection brings 5 and 6 of thread one.
    part.push({ seq: 7, sessionId: "two", ts: 0, event: words("7") });
    try {
      store.showThread("a", "two");
      await vi.waitFor(() => expect(kinds("two")).toHaveLength(4));
    } finally {
      part.pop();
    }
    for (const seq of [2, 3, 4]) send(seq, "two", words("again"));
    send(5, "one", words("the end"));
    send(6, "one", { type: "turn.end", reason: "done" });
    send(7, "two", words("7"));
    send(8, "two", words("8"));
    await vi.waitFor(() => expect(store.snapshot().events.a?.map((each) => each.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]));
    expect(kinds("one")).toEqual(["turn.start", "message.delta", "turn.end"]);
    // A new connection sends again what comes after the last event of the live one, and nothing shows twice.
    send(8, "two", words("8"));
    send(9, "two", words("9"));
    await vi.waitFor(() => expect(store.snapshot().events.a).toHaveLength(9));
  });

  it("leaves out what arrives late of the turns before the part that was read", async () => {
    receive({ type: "subscribed", agentId: "a", from: 0 });
    store.showThread("a", "two");
    await vi.waitFor(() => expect(kinds("two")).toHaveLength(3));
    send(1, "two", words("the end of an earlier turn"));
    send(5, "two", words("5"));
    await vi.waitFor(() => expect(store.snapshot().events.a?.map((each) => each.seq)).toEqual([2, 3, 4, 5]));
  });

  describe("in a tab that stays open", () => {
    /** The person reads thread two, with a reply after an error, and then goes to thread one. */
    const readTwo = async () => {
      receive({ type: "subscribed", agentId: "a", from: 0 });
      const leave = store.showThread("a", "two");
      await vi.waitFor(() => expect(kinds("two")).toEqual(["turn.start", "message.delta", "message.delta"]));
      send(5, "two", { type: "turn.end", reason: "done" });
      return leave;
    };

    it("lets go of the threads that the person left, once they hold many events, and reads them again when they are opened", async () => {
      const leave = await readTwo();
      for (let seq = 7; seq < 107; seq += 2) step(seq, "two");
      leave();
      const stay = store.showThread("a", "one");
      for (let seq = 107; seq < 107 + MOST_AWAY; seq += 2) step(seq, "two");
      send(200_001, "one", words("still here"));
      await vi.waitFor(() => expect(kinds("one")).toEqual(["message.delta"]));
      expect(kinds("two")!.filter((kind) => kind.startsWith("tool."))).toEqual([]);
      expect(kinds("two")).toContain("turn.end");
      stay();
      store.showThread("a", "two");
      await vi.waitFor(() => expect(store.snapshot().events.a?.filter((each) => each.sessionId === "two").map((each) => each.seq)).toEqual([2, 3, 4, 5]));
    });

    it("keeps every event of each thread that is on the screen", async () => {
      await readTwo();
      store.showThread("a", "one");
      for (let seq = 7; seq < 7 + 2 * MOST_AWAY; seq += 2) step(seq, "two");
      await vi.waitFor(() => expect(kinds("two")).toHaveLength(4 + 2 * MOST_AWAY));
    });

    it("keeps the threads that the person left while they are short", async () => {
      const leave = await readTwo();
      leave();
      send(7, "one", words("x"));
      await vi.waitFor(() => expect(kinds("one")).toEqual(["message.delta"]));
      expect(kinds("two")).toEqual(["turn.start", "message.delta", "message.delta", "turn.end"]);
    });

    it("still knows that the agent replied after it was refused for want of a sign-in", async () => {
      const { needsSignIn } = await import("../src/chatLogic");
      receive({ type: "subscribed", agentId: "a", from: 0 });
      const leave = store.showThread("a", "two");
      await vi.waitFor(() => expect(kinds("two")).toHaveLength(3));
      send(5, "two", { type: "error", message: "Authentication required" });
      send(6, "two", words("Here I am."));
      leave();
      for (let seq = 7; seq < 7 + 2 * MOST_AWAY; seq += 2) step(seq, "two");
      send(200_001, "one", { type: "turn.start" });
      await vi.waitFor(() => expect(kinds("one")).toEqual(["turn.start"]));
      expect(kinds("two")).toEqual(["turn.start", "error", "message.delta"]);
      expect(needsSignIn(store.snapshot().events.a!)).toBe(false);
    });

    it("knows that also after the thread with the newest reply was deleted, and shows no loose words", async () => {
      const { needsSignIn, buildTranscript } = await import("../src/chatLogic");
      receive({ type: "subscribed", agentId: "a", from: 0 });
      const leave = store.showThread("a", "two");
      await vi.waitFor(() => expect(kinds("two")).toHaveLength(3));
      const stay = store.showThread("a", "one");
      await vi.waitFor(() => expect(store.snapshot().history["a one"]?.loading).toBe(false));
      send(5, "two", { type: "error", message: "Authentication required" });
      send(6, "two", words("Here I am."));
      send(7, "one", words("Me too."));
      leave();
      stay();
      for (let round = 0; round < 2; round++) {
        for (let seq = 10 + round * 10_000; seq < 10 + round * 10_000 + 2 * MOST_AWAY; seq += 2) step(seq, round ? "one" : "two");
        // The threads were let go, and the person was not in them since.
        await vi.waitFor(() => expect(kinds("two")).toEqual(["turn.start", "error", "message.delta"]));
        expect(kinds("one")?.slice(0, 1)).toEqual(["message.delta"]);
      }
      const left = store.snapshot().events.a!.filter((each) => each.sessionId === "two");
      expect(needsSignIn(left)).toBe(false);
      expect(buildTranscript(left, "two").items.filter((item) => item.kind === "assistant")).toEqual([]);
    });
  });
});
