import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The service refuses another model or effort while a thread's reply is written, so that the reply is not cut. A person
// who types /model in a busy thread must not have to come back for it: the choice waits for the end of the reply, and
// goes before the next waiting message, which was written after it.

let store: typeof import("../src/store").store;
const agent = { id: "a", name: "Alex", state: "running", group: { id: "g" }, options: [], commands: [] };
const thread = { id: "s", live: true, resumable: false, createdAt: 1 };
const list = "/api/agents/a/sessions";
let calls: string[];
let refuse: boolean;
let seq = 0;

const event = (body: Record<string, unknown>): void => {
  seq += 1;
  (store as unknown as { receive(message: unknown): void }).receive({ type: "event", agentId: "a", seq, sessionId: "s", ts: 0, event: body });
};
const start = () => event({ type: "turn.start" });
const end = () => event({ type: "turn.end", reason: "end_turn" });
const model = { kind: "thread", option: "model" } as const;
const changes = () => calls.filter((each) => each.startsWith("PUT") || /\/(prompt|waiting)$/.test(each));
const mode = { kind: "thread", option: "mode", atOnce: true } as const;

beforeEach(async () => {
  vi.resetModules();
  vi.stubGlobal("localStorage", { getItem: () => null, setItem() {}, removeItem() {} });
  store = (await import("../src/store")).store;
  Object.assign(store.snapshot(), { agents: [agent], sessions: { a: [thread] }, selectedSession: { a: "s" }, groups: [{ id: "g", name: "West", items: [] }] });
  calls = [];
  refuse = false;
  seq = 0;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    calls.push(`${init.method} ${url}`);
    if (init.method === "PUT" && refuse) return Response.json({ error: "No." }, { status: 400 });
    if (init.method === "GET" && url === list) return Response.json([thread]);
    if (init.method === "PUT") return Response.json(url.includes("/sessions/") && url.includes("/options/") ? thread : agent);
    return Response.json({});
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("a model or an effort chosen in the chat", () => {
  it("shows the latest pending choice only in its thread until the reply ends", async () => {
    start();
    await store.makeChoice("a", "s", model, "haiku");
    await store.makeChoice("a", "s", model, "sonnet");
    expect(store.snapshot().heldChoices).toEqual({ "a s": [{ route: model, value: "sonnet" }] });
    expect(changes()).toEqual([]);
    end();
    await vi.waitFor(() => expect(changes()).toEqual([`PUT ${list}/s/options/model`]));
    expect(store.snapshot().heldChoices).toEqual({});
  });

  it("changes at once in a thread that is free", async () => {
    expect(await store.makeChoice("a", "s", model, "haiku")).toBe("done");
    expect(changes()).toEqual([`PUT ${list}/s/options/model`]);
  });

  it("waits in a busy thread, and goes with the message that waits after it", async () => {
    start();
    expect(await store.makeChoice("a", "s", model, "haiku")).toBe("held");
    store.wait("a", "s", "next");
    // The service has both now, and gives the model before the message (waitingAtService.test.ts).
    await vi.waitFor(() => expect(changes()).toEqual([`POST ${list}/s/waiting`]));
    await vi.waitFor(() => expect(store.snapshot().heldChoices).toEqual({}));
    end();
    expect(changes()).toHaveLength(1);
  });

  it("keeps only the last of two choices of the same thing", async () => {
    const bodies: string[] = [];
    const plain = globalThis.fetch;
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      if (init.method === "PUT") bodies.push(String(init.body));
      return plain(url, init);
    });
    start();
    await store.makeChoice("a", "s", model, "haiku");
    await store.makeChoice("a", "s", model, "opus");
    end();
    await vi.waitFor(() => expect(bodies).toEqual([JSON.stringify({ value: "opus" })]));
  });

  it("does not hold the waiting message back when the choice is refused", async () => {
    refuse = true;
    start();
    await store.makeChoice("a", "s", model, "haiku");
    end();
    await vi.waitFor(() => expect(store.snapshot().problem).toBe("No."));
    store.wait("a", "s", "next");
    await vi.waitFor(() => expect(changes()).toContain(`POST ${list}/s/prompt`));
  });

  it("changes the mode of the thread at once, also in a busy one", async () => {
    start();
    expect(await store.makeChoice("a", "s", mode, "plan")).toBe("done");
    expect(changes()).toEqual([`PUT ${list}/s/options/mode`]);
  });
});

// A mode decides what an agent does without a question, so a message never goes ahead of the mode chosen for it.
describe("a mode chosen before the thread is open", () => {
  const answers = (other: (url: string, init: RequestInit) => Response | null) => {
    const plain = globalThis.fetch;
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => other(url, init) ?? plain(url, init));
  };
  beforeEach(() => answers((url, init) => (init.method === "POST" && url === list ? (calls.push(`${init.method} ${url}`), Response.json({ ...thread, id: "new" })) : null)));

  it("goes to the next thread before its first message, and never to the agent", async () => {
    expect(await store.makeChoice("a", null, mode, "plan")).toBe("next");
    expect(store.snapshot().nextMode).toEqual({ a: "plan" });
    expect(calls).toEqual([]);
    await store.promptFromHome("a", "Look at the menu");
    await vi.waitFor(() => expect(changes().at(-1)).toBe(`POST ${list}/new/prompt`));
    expect(changes()).toEqual([`PUT ${list}/new/options/mode`, `POST ${list}/new/prompt`]);
    expect(store.snapshot().nextMode).toEqual({});
  });

  it("holds the message back when the thread did not take it", async () => {
    refuse = true;
    await store.makeChoice("a", null, mode, "plan");
    await store.promptFromHome("a", "Look at the menu");
    await vi.waitFor(() => expect(changes()).toEqual([`PUT ${list}/new/options/mode`]));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(changes().some((each) => each.endsWith("/prompt"))).toBe(false);
    expect(store.snapshot().problem).toBe("No.");
  });

  it("goes along when a message opens a new thread in the place of one that cannot be picked up", async () => {
    const bodies: string[] = [];
    answers((url, init) => (init.method === "POST" && url === list ? (bodies.push(String(init.body)), Response.json({ ...thread, id: "new" })) : null));
    Object.assign(store.snapshot(), { sessions: { a: [{ ...thread, live: false, resumable: false }] } });
    await store.send("a", "Go on", "s");
    await vi.waitFor(() => expect(changes().at(-1)).toBe(`POST ${list}/new/prompt`));
    expect(bodies).toEqual([JSON.stringify({ inPlaceOf: "s" })]);
  });
});

describe("the whole of a thread, for /export", () => {
  it("is read back to its beginning, and the chat holds no more than before", async () => {
    vi.stubGlobal("fetch", async (url: string) => {
      const before = new URL(url, "http://x").searchParams.get("before");
      const part = (at: number, more: boolean) => ({ events: [{ seq: at, sessionId: "s", ts: 0, event: { type: "turn.start" } }], more });
      return Response.json(before === null ? part(9, true) : before === "9" ? part(5, true) : part(1, false));
    });
    expect((await store.wholeThread("a", "s"))?.map((each) => each.seq)).toEqual([1, 5, 9]);
    expect(store.snapshot().events.a ?? []).toEqual([]);
  });
});
