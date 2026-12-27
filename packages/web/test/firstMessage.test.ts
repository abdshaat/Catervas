import type { AgentView } from "@catervas/daemon";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { needsModel } from "../src/connectModelLogic";

// The message a person pressed to send before the agent had a model (27 December 2026). It goes by itself when the
// model is connected, one time only. A draft that the person only typed never goes.

type Store = typeof import("../src/store").store;

const agent = { id: "a", name: "Alex", state: "running", jobsOnly: false, group: { id: "g", name: "West" } };
const WAITING = "catervas.first-message";
let kept: Map<string, string>;
let calls: string[];
let texts: string[];
let sourceId: string | null;
let sources: { id: string; kind: string }[];
let account: { email: string } | null;

const center = () => ({ sources, order: [], atLimit: "fallback", signingIn: null, agent: { id: "a", name: "Alex", program: "Claude Code", kinds: ["anthropic", "claude"], claudeSignIn: true, sourceId, why: null } });
const waits = (text = "hello") => kept.set(WAITING, JSON.stringify({ a: { text, at: Date.now() } }));
const prompts = () => calls.filter((each) => each.endsWith("/prompt"));
const settle = () => new Promise((done) => setTimeout(done, 20));
const receive = (store: Store, message: unknown) => (store as unknown as { receive(message: unknown): void }).receive(message);

/** One open tab of the dashboard. Each tab has a store of its own and shares the browser's storage. */
async function tab(): Promise<Store> {
  vi.resetModules();
  const store = (await import("../src/store")).store;
  Object.assign(store.snapshot(), { phase: "ready", agents: [agent as unknown as AgentView], sessions: { a: [] }, selectedSession: {}, groups: [{ id: "g", name: "West", items: [] }] });
  return store;
}

/** Catervas says that something changed, as after a key is saved. */
async function news(...stores: Store[]) {
  for (const store of stores) receive(store, { type: "agent", agent });
  await settle();
  for (const store of stores) receive(store, { type: "modelCenter", agentId: "a" });
  await settle();
}

function connect() {
  sources = [{ id: "src_1", kind: "anthropic" }];
  sourceId = "src_1";
}

beforeEach(() => {
  kept = new Map();
  calls = [];
  texts = [];
  sourceId = null;
  sources = [];
  account = null;
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
  });
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    calls.push(init.method + " " + url);
    if (url.endsWith("/model-center")) return Response.json(center());
    if (url.endsWith("/claude-connectors")) return Response.json({ account, signingIn: null, connectors: [] });
    if (init.method === "POST" && url === "/api/agents/a/sessions") return Response.json({ id: "fresh", live: true, resumable: false, createdAt: 2 });
    if (url.endsWith("/prompt")) texts.push((JSON.parse(init.body as string) as { text: string }).text);
    if (url.endsWith("/start") || url.endsWith("/restart")) return Response.json(agent);
    return Response.json([]);
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("the message that waits for a model", () => {
  it("goes by itself when a key arrives, one time only", async () => {
    waits();
    const store = await tab();
    await news(store);
    expect(prompts()).toEqual([]);
    connect();
    await news(store);
    await news(store);
    expect(texts).toEqual(["hello"]);
    // The message box watches it, and takes it back when the agent's program refuses it.
    expect(store.firstSent.get("a")).toBe("hello");
  });

  it("goes one time with two tabs open", async () => {
    waits();
    const stores = [await tab(), await tab()];
    await news(...stores);
    connect();
    await news(...stores);
    expect(texts).toEqual(["hello"]);
  });

  it("goes after a Claude sign-in", async () => {
    waits();
    account = { email: "person@example.com" };
    await news(await tab());
    expect(texts).toEqual(["hello"]);
  });

  it("goes after the person says that they signed in another way", async () => {
    waits();
    kept.set("catervas.connect-closed.a", "1");
    await news(await tab());
    expect(texts).toEqual(["hello"]);
  });

  it("starts a running agent again first, when it started without the key", async () => {
    waits();
    sources = [{ id: "src_1", kind: "anthropic" }];
    await news(await tab());
    expect(texts).toEqual(["hello"]);
    expect(calls.indexOf("POST /api/agents/a/restart")).toBeGreaterThanOrEqual(0);
    expect(calls.indexOf("POST /api/agents/a/restart")).toBeLessThan(calls.indexOf("POST /api/agents/a/sessions"));
  });

  it("never sends a draft that the person only typed", async () => {
    kept.set("catervas.chat-drafts", JSON.stringify({ "a new": { text: "typed", at: Date.now() } }));
    connect();
    await news(await tab());
    expect(prompts()).toEqual([]);
  });

  it("goes to no other agent", async () => {
    kept.set(WAITING, JSON.stringify({ b: { text: "for Blake", at: Date.now() } }));
    connect();
    await news(await tab());
    expect(prompts()).toEqual([]);
  });
});

it("needs no panel for a running agent whose next message takes a saved key, or with a Claude account", () => {
  const view = (saved: { id: string; kind: string }[]) => ({ ...center(), sources: saved }) as never;
  expect(needsModel(agent as never, view([{ id: "src_1", kind: "anthropic" }]))).toBe(false);
  expect(needsModel(agent as never, view([{ id: "src_2", kind: "chatgpt" }]))).toBe(true);
  expect(needsModel(agent as never, view([]), true)).toBe(false);
});
