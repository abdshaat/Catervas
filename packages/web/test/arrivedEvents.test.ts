import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ArrivedEvents, OPEN_WAIT_MS, OTHER_WAIT_MS, threadEvents, type ArrivedEvent } from "../src/arrivedEvents";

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
});
