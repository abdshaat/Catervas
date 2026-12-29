import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Attached } from "../src/attach";

/*
 * A message written while the agent works goes to the service at once and waits there, so that it is sent without an
 * open page (user test, December 2026). The page keeps it only until the service has it.
 */

let store: typeof import("../src/store").store;
const list = "/api/agents/a/sessions";
const thread = { id: "s", live: true, resumable: false, createdAt: 1 };
const agent = { id: "a", name: "Alex", state: "running", group: { id: "g" }, options: [], commands: [], waitingMessages: [] as unknown[] };
const waiting = (id: string, more: object = {}) => ({ id, sessionId: "s", text: "next", files: [], at: 1, problem: null, choices: [], ...more });
let calls: { route: string; body: any }[];
let answer: (route: string, body: any) => Response | Promise<Response>;
let seq = 0;

const receive = (message: unknown) => (store as unknown as { receive(message: unknown): void }).receive(message);
const event = (body: Record<string, unknown>) => receive({ type: "event", agentId: "a", seq: (seq += 1), sessionId: "s", ts: 0, event: body });
const shows = (messages: unknown[]) => receive({ type: "agent", agent: { ...agent, waitingMessages: messages } });
const routes = (end: string) => calls.filter((each) => each.route.endsWith(end));
const tick = () => new Promise((resolve) => setTimeout(resolve, 20));
/** What the store offers now, so that a test fails at what it expects and not at a name that is missing. */
const can = () => store as unknown as Record<string, ((...given: any[]) => any) | undefined>;

beforeEach(async () => {
  vi.resetModules();
  vi.stubGlobal("localStorage", { getItem: () => null, setItem() {}, removeItem() {} });
  store = (await import("../src/store")).store;
  Object.assign(store.snapshot(), { agents: [agent], sessions: { a: [thread] }, selectedSession: { a: "s" }, groups: [{ id: "g", name: "West", items: [] }] });
  calls = [];
  seq = 0;
  answer = () => Response.json({ ok: true });
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const route = `${init.method} ${url}`;
    const body = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
    if (init.method === "GET") return Response.json(url === list ? [thread] : []);
    calls.push({ route, body });
    return answer(route, body);
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("a message written while the agent works", () => {
  it("goes to the service at once with its files, and leaves the page", async () => {
    event({ type: "turn.start" });
    const file: Attached = { key: "k", name: "a.md", bytes: 3, group: "text", id: "0123456789abcdef01234567" };
    store.wait("a", "s", "next", [file]);
    await vi.waitFor(() => expect(routes("/waiting")).toHaveLength(1));
    expect(routes("/waiting")[0]).toMatchObject({ route: `POST ${list}/s/waiting`, body: { text: "next", uploads: [file.id] } });
    expect(routes("/waiting")[0]!.body.id).toMatch(/^[a-f0-9-]{36}$/);
    await vi.waitFor(() => expect(store.snapshot().waiting).toEqual({}));
    // The end of the reply is the service's to see. A page that sent it too would send it twice.
    event({ type: "turn.end", reason: "end_turn" });
    await tick();
    expect(routes("/prompt")).toEqual([]);
  });

  it("is given again under the same id when the answer was lost, and never by another way", async () => {
    let lost = true;
    answer = (route) => {
      if (route.endsWith("/waiting") && lost) throw new TypeError("fetch failed");
      return Response.json({ ok: true });
    };
    event({ type: "turn.start" });
    store.wait("a", "s", "next");
    await vi.waitFor(() => expect(routes("/waiting").length).toBeGreaterThan(0));
    await tick();
    expect(store.snapshot().waiting["a s"]).toHaveLength(1);
    lost = false;
    event({ type: "turn.end", reason: "end_turn" });
    await vi.waitFor(() => expect(store.snapshot().waiting).toEqual({}));
    expect(new Set(routes("/waiting").map((each) => each.body.id)).size).toBe(1);
    expect(routes("/prompt")).toEqual([]);
  });

  it("stays in the list with the reason when the service refuses it, and is not tried again by itself", async () => {
    answer = (route) => (route.endsWith("/waiting") ? Response.json({ error: "Too many messages wait." }, { status: 409 }) : Response.json({}));
    event({ type: "turn.start" });
    store.wait("a", "s", "next");
    await vi.waitFor(() => expect(store.snapshot().problem).toBe("Too many messages wait."));
    event({ type: "turn.end", reason: "end_turn" });
    await tick();
    expect(routes("/waiting")).toHaveLength(1);
    expect(store.waitingIn("a", "s")).toMatchObject([{ text: "next", problem: "Too many messages wait." }]);
  });

  it("takes the model with it that was chosen for the next message", async () => {
    event({ type: "turn.start" });
    await store.makeChoice("a", "s", { kind: "thread", option: "model" }, "haiku");
    store.wait("a", "s", "next");
    await vi.waitFor(() => expect(routes("/waiting")).toHaveLength(1));
    expect(routes("/waiting")[0]!.body.choices).toEqual([{ option: "model", value: "haiku" }]);
    await vi.waitFor(() => expect(store.snapshot().heldChoices).toEqual({}));
  });

  it("gets a model that the person chooses while it waits at the service", async () => {
    event({ type: "turn.start" });
    shows([waiting("m1")]);
    expect(await store.makeChoice("a", "s", { kind: "thread", option: "model" }, "haiku")).toBe("held");
    expect(calls.map((each) => each.route)).toEqual([`PUT ${list}/s/waiting/choices`]);
    expect(store.snapshot().heldChoices).toEqual({});
  });

  it("waits for a change of the mode that is on its way, and stays here when the thread did not take it", async () => {
    const mode = { kind: "thread", option: "mode", atOnce: true } as const;
    let settle = (_answer: Response) => {};
    answer = (route) => (route.endsWith("/options/mode") ? new Promise((resolve) => (settle = resolve)) : Response.json({ ok: true }));
    event({ type: "turn.start" });
    void store.makeChoice("a", "s", mode, "plan");
    store.wait("a", "s", "plan this");
    await vi.waitFor(() => expect(routes("/options/mode")).toHaveLength(1));
    await tick();
    expect(routes("/waiting")).toEqual([]);
    settle(Response.json({ error: "It stays in the mode Auto." }, { status: 409 }));
    await vi.waitFor(() => expect(store.waitingIn("a", "s")).toMatchObject([{ text: "plan this", problem: expect.stringMatching(/mode/) }]));
    expect(routes("/waiting")).toEqual([]);

    // The person chooses again, and the message goes on.
    void store.makeChoice("a", "s", mode, "plan");
    await vi.waitFor(() => expect(routes("/options/mode")).toHaveLength(2));
    settle(Response.json({ ...thread, choices: { mode: "plan" } }));
    await vi.waitFor(() => expect(routes("/waiting")).toHaveLength(1));
  });

  it("goes behind the messages that wait at the service already, also when the agent is free", async () => {
    shows([waiting("m1", { problem: "The message did not go." })]);
    store.wait("a", "s", "after that");
    await vi.waitFor(() => expect(routes("/waiting")).toHaveLength(1));
    expect(routes("/prompt")).toEqual([]);
  });

  it("goes to a free agent at once, as before", async () => {
    store.wait("a", "s", "now");
    await vi.waitFor(() => expect(routes("/prompt")).toHaveLength(1));
    expect(routes("/waiting")).toEqual([]);
  });
});

describe("a message that waits at the service", () => {
  it("shows in the thread, whichever page wrote it", () => {
    shows([waiting("m1", { text: "from my phone" }), waiting("m2", { sessionId: "other" })]);
    expect(can().waitingIn?.("a", "s")).toMatchObject([{ id: "m1", text: "from my phone" }]);
  });

  it("comes back to the box with its words and files", async () => {
    const file = { id: "0123456789abcdef01234567", name: "a.md", bytes: 3, group: "text" };
    shows([waiting("m1", { files: [file] })]);
    answer = () => Response.json({ text: "the whole of it", files: [file], choices: [] });
    const back = await can().takeBack?.("a", "s", "m1");
    expect(back).toMatchObject({ text: "the whole of it", attachments: [{ name: "a.md", id: file.id }] });
    expect(calls.map((each) => each.route)).toEqual([`POST ${list}/s/waiting/m1/take-back`]);
  });

  it("goes into the work now, with its files", async () => {
    shows([waiting("m1")]);
    store.steerWaiting("a", "s", "m1" as never);
    await vi.waitFor(() => expect(calls.map((each) => each.route)).toEqual([`POST ${list}/s/waiting/m1/now`]));
  });
});

it("never sends a message again by itself that possibly arrived, and lets the next one go", async () => {
  event({ type: "turn.start" });
  answer = (route) => {
    if (route.endsWith("/steer")) throw new TypeError("fetch failed");
    return Response.json({ ok: true });
  };
  await store.steer("a", "s", "possibly there");
  store.wait("a", "s", "the next one");
  await vi.waitFor(() => expect(routes("/waiting")).toHaveLength(1));
  await tick();
  expect(routes("/waiting").map((each) => each.body.text)).toEqual(["the next one"]);
  expect(store.waitingIn("a", "s")).toMatchObject([{ text: "possibly there", problem: expect.stringMatching(/possibly did not go/) }]);
});

it("sends a message with files into the work now", async () => {
  event({ type: "turn.start" });
  answer = () => Response.json({ ok: true, outcome: "steered" });
  const file: Attached = { key: "k", name: "a.md", bytes: 3, group: "text", id: "0123456789abcdef01234567" };
  await can().steer!("a", "s", "use this", [file]);
  expect(routes("/steer")[0]?.body).toEqual({ text: "use this", uploads: [file.id] });
});
