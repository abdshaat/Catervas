import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { AgentView, SessionView } from "@catervas/daemon";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

// A message written to a stopped agent wakes it up (owner, 21 December 2026): the person no longer presses Start
// before writing. The message waits in its thread, the agent starts, the thread list is read again, and only then
// does the message go, so that it reaches the same thread and not a new one.

// No browser chooses the panel width on the server.
vi.mock("../src/chatPanelChoice", () => ({ usePanelChoice: () => ({ open: false, available: false, working: 0 }) }));

let store: typeof import("../src/store").store;
const stoppedAgent = { id: "a", name: "Alex", state: "stopped", group: { id: "g" } };
const runningAgent = { ...stoppedAgent, state: "running" };
// While the agent is stopped, the service says that no thread can be carried on.
const oldStopped = { id: "old", live: false, resumable: false, createdAt: 1 };
// Once it runs, the same thread can be carried on.
const oldRunning = { ...oldStopped, resumable: true };
const list = "/api/agents/a/sessions";
let calls: string[];
let running: boolean;
let startAnswer: () => Response;
let beforeStartAnswer: () => void;

function receive(message: unknown): void {
  (store as unknown as { receive(message: unknown): void }).receive(message);
}

let seq = 0;
function event(sessionId: string, type: "turn.start" | "turn.end"): void {
  seq += 1;
  const body = type === "turn.end" ? { type, reason: "end_turn" } : { type };
  receive({ type: "event", agentId: "a", seq, sessionId, ts: 0, event: body });
}

beforeEach(async () => {
  vi.resetModules();
  vi.stubGlobal("localStorage", { getItem: () => null, setItem() {}, removeItem() {} });
  store = (await import("../src/store")).store;
  Object.assign(store.snapshot(), {
    agents: [stoppedAgent],
    sessions: { a: [oldStopped] },
    selectedSession: { a: "old" },
    groups: [{ id: "g", name: "West", items: [] }],
  });
  calls = [];
  running = false;
  seq = 0;
  startAnswer = () => {
    running = true;
    return Response.json(runningAgent);
  };
  beforeStartAnswer = () => {};
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    calls.push(init.method + " " + url);
    if (url === "/api/agents/a/start") {
      beforeStartAnswer();
      return startAnswer();
    }
    if (init.method === "GET" && url === list) return Response.json([running ? oldRunning : oldStopped]);
    if (init.method === "POST" && url === list) return Response.json({ id: "fresh", live: true, resumable: false, createdAt: 2 });
    if (url.endsWith("/prompt")) return Response.json({});
    return Response.json({});
  });
});
afterEach(() => vi.unstubAllGlobals());

const prompts = () => calls.filter((each) => each.endsWith("/prompt"));
/** The messages that went to the service, whether it sends them now or keeps them until the agent is free. */
const went = () => calls.filter((each) => /\/(prompt|waiting)$/.test(each));

it("wakes the agent and sends the message into the same thread, not a new one", async () => {
  expect(await store.wakeAndSend("a", "old", "hello")).toBe(true);
  expect(calls.indexOf("POST /api/agents/a/start")).toBeLessThan(calls.lastIndexOf("GET " + list));
  expect(prompts()).toEqual(["POST " + list + "/old/prompt"]);
  expect(calls).not.toContain("POST " + list);
  expect(store.snapshot().waiting["a old"]).toBeUndefined();
});

it("does not send early when the live connection says the agent runs before the thread list is read again", async () => {
  // The service's own news of the start can arrive before the start's answer.
  beforeStartAnswer = () => receive({ type: "agent", agent: runningAgent });
  expect(await store.wakeAndSend("a", "old", "hello")).toBe(true);
  expect(prompts()).toEqual(["POST " + list + "/old/prompt"]);
  expect(calls).not.toContain("POST " + list);
});

it("waits for a fresh thread list when another reading of the list overtakes its own", async () => {
  // The live connection's news of the start asks for the list again a moment later, which made the wake's own reading
  // count for nothing: the message then went with the old list, which offers no thread to carry on.
  let overtaken = false;
  let slow = false;
  const plain = globalThis.fetch;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (running && init.method === "GET" && url === list) {
      if (!overtaken) {
        overtaken = true;
        slow = true;
        // The overtaking reading answers later than the wake's own.
        void (store as unknown as { loadSessions(id: string): Promise<unknown> }).loadSessions("a");
      } else if (slow) {
        slow = false;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    }
    return plain(url, init);
  });
  expect(await store.wakeAndSend("a", "old", "hello")).toBe(true);
  expect(overtaken).toBe(true);
  expect(prompts()).toEqual(["POST " + list + "/old/prompt"]);
  expect(calls).not.toContain("POST " + list);
});

it("sends two messages written during the wake once each, in order", async () => {
  const first = store.wakeAndSend("a", "old", "one");
  const second = store.wakeAndSend("a", "old", "two");
  expect(store.snapshot().waiting["a old"]?.map((each) => each.text)).toEqual(["one", "two"]);
  await Promise.all([first, second]);
  expect(calls.filter((each) => each === "POST /api/agents/a/start")).toHaveLength(1);
  // The second waits at the service until the agent has answered the first.
  await vi.waitFor(() => expect(went()).toEqual(["POST " + list + "/old/prompt", "POST " + list + "/old/waiting"]));
  event("old", "turn.start");
  event("old", "turn.end");
  await vi.waitFor(() => expect(store.snapshot().waiting["a old"]).toBeUndefined());
  expect(went()).toHaveLength(2);
});

it("sends two messages written during one slow wake into the same thread, with one start", async () => {
  // Every answer of the service takes a moment, as in a browser, so that the two sends overlap.
  const plain = globalThis.fetch;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    await new Promise((resolve) => setTimeout(resolve, 20));
    return plain(url, init);
  });
  const first = store.wakeAndSend("a", "old", "one");
  await new Promise((resolve) => setTimeout(resolve, 30));
  const second = store.wakeAndSend("a", "old", "two");
  expect(await Promise.all([first, second])).toEqual([true, true]);
  expect(calls.filter((each) => each === "POST /api/agents/a/start")).toHaveLength(1);
  await vi.waitFor(() => expect(went()).toEqual(["POST " + list + "/old/prompt", "POST " + list + "/old/waiting"]));
  expect(calls).not.toContain("POST " + list);
});

it("keeps the message in the waiting list, and says why, when the agent cannot wake", async () => {
  startAnswer = () => Response.json({ error: "This workspace has reached its limit of running agents." }, { status: 403 });
  expect(await store.wakeAndSend("a", "old", "hello")).toBe(false);
  expect(prompts()).toEqual([]);
  expect(store.snapshot().waiting["a old"]?.map((each) => each.text)).toEqual(["hello"]);
  expect(JSON.stringify(store.snapshot())).toContain("limit of running agents");
});

it("opens a new thread for a message written where no thread is open yet", async () => {
  Object.assign(store.snapshot(), { selectedSession: { a: null } });
  expect(await store.wakeAndSend("a", null, "hello")).toBe(true);
  await vi.waitFor(() => expect(prompts()).toEqual(["POST " + list + "/fresh/prompt"]));
  expect(calls).toContain("POST /api/agents/a/start");
  expect(store.snapshot().selectedSession.a).toBe("fresh");
});

it("sends a message on when a second window was first, and shows no fault", async () => {
  vi.useFakeTimers();
  try {
    await store.wakeAndSend("a", "old", "hello");
    const answer = globalThis.fetch;
    let refusals = 1;
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      if (url.endsWith("/prompt") && refusals-- > 0) {
        calls.push("refused");
        return Response.json({ error: "Alex still works on the last message of this thread." }, { status: 423 });
      }
      return answer(url, init);
    });
    event("old", "turn.start");
    event("old", "turn.end");
    calls = [];
    store.wait("a", "old", "from the second window");
    await vi.advanceTimersByTimeAsync(3_000);
    expect(calls).toContain("refused");
    // The service knows when the other window's reply ends, so the message waits there.
    expect(went()).toEqual(["POST " + list + "/old/waiting"]);
    expect(store.snapshot().waiting["a old"]).toBeUndefined();
    expect(store.snapshot().problem).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

it("wakes the agent again when Catervas went away during the wake", async () => {
  startAnswer = () => {
    throw new TypeError("fetch failed");
  };
  expect(await store.wakeAndSend("a", "old", "hello")).toBe(false);
  expect(store.snapshot().waiting["a old"]).toHaveLength(1);
  startAnswer = () => {
    running = true;
    return Response.json(runningAgent);
  };
  (store as unknown as { wakeAgain(): void }).wakeAgain();
  await vi.waitFor(() => expect(prompts()).toHaveLength(1));
  expect(store.snapshot().waiting["a old"]).toBeUndefined();
});

it("does not wake an agent again by itself when its own start failed", async () => {
  startAnswer = () => Response.json({ error: "The program is not installed." }, { status: 500 });
  await store.wakeAndSend("a", "old", "hello");
  calls = [];
  (store as unknown as { wakeAgain(): void }).wakeAgain();
  await Promise.resolve();
  expect(calls).toEqual([]);
});

it("allows a message and an attachment for a stopped chat agent, and neither for an agent that only runs jobs", async () => {
  const { Chat } = await import("../src/Chat");
  const show = (jobsOnly: boolean) => renderToStaticMarkup(createElement(Chat, {
    agent: { ...stoppedAgent, harness: { id: "fake" }, jobsOnly, pendingPermissions: [], options: [], commands: [] } as unknown as AgentView,
    sessions: [oldStopped as SessionView], sessionId: "old", events: [], embedded: true,
  }));
  for (const jobsOnly of [false, true]) {
    const chat = show(jobsOnly);
    const message = chat.match(/<textarea\b[^>]*>/)?.[0];
    const attach = chat.match(/<button\b[^>]*aria-label="Attach a file"[^>]*>/)?.[0];
    expect(message?.includes(" disabled=")).toBe(jobsOnly);
    expect(attach?.includes(" disabled=")).toBe(jobsOnly);
  }
});
