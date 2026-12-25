import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { startDaemon, type AgentView, type ChatKeyView, type Daemon, type OutsideChatView } from "../src/index.js";
import { Client, sleep, tempHome } from "./helpers.js";

/**
 * A program on this computer, such as a person's own dashboard, that writes to one agent with a key for that agent
 * alone. The program makes the key, and Catervas is given only its fingerprint, by the agent.
 */

let home: string;
let daemon: Daemon;
let client: Client;
let agent: AgentView;
let other: AgentView;
let secret: string;

const makeKey = () => randomBytes(32).toString("hex");
const fingerprint = (key: string) => createHash("sha256").update(key).digest("hex");

/** A call as another program makes it: with its own key and nothing of the person's. */
async function outside<T>(method: string, route: string, key: string | null, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; data: T & { error?: string } }> {
  const response = await fetch(daemon.url + route, {
    method,
    headers: { ...(key !== null && { authorization: `Bearer ${key}` }), ...(body !== undefined && { "content-type": "application/json" }), ...headers },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return { status: response.status, data: text === "" ? undefined : JSON.parse(text) };
}

const ask = (key: string, name = "Admin dashboard", of = agent, by = secret) =>
  outside<{ state: string }>("POST", `/agent/${of.id}/chat-keys`, by, { name, fingerprint: fingerprint(key) });

async function answer(of: AgentView, choice: "allow" | "reject"): Promise<string> {
  const asked = (await client.waitForAgent(of.id, (view) => view.pendingPermissions.length > 0)).pendingPermissions[0]!;
  await client.call("POST", `/api/agents/${of.id}/permissions/${asked.id}`, { optionId: choice });
  return asked.tool;
}

/** A key that the person allowed. */
async function allowed(name?: string): Promise<string> {
  const key = makeKey();
  await ask(key, name);
  await answer(agent, "allow");
  return key;
}

const say = (key: string, text: string, thread?: string, id = randomBytes(8).toString("hex")) =>
  outside<{ thread: string; delivery: string }>("POST", `/agent/${agent.id}/chat`, key, { id, text, ...(thread && { thread }) });
const read = (key: string, thread: string, after?: number) =>
  outside<OutsideChatView>("GET", `/agent/${agent.id}/chat/${thread}${after === undefined ? "" : `?after=${after}`}`, key);

async function until(key: string, thread: string, done: (view: OutsideChatView) => boolean): Promise<OutsideChatView> {
  const deadline = Date.now() + 10_000;
  for (;;) {
    const { data } = await read(key, thread);
    if (done(data)) return data;
    if (Date.now() > deadline) throw new Error(`Timed out: ${JSON.stringify(data)}`);
    await sleep(25);
  }
}
const quiet = (view: OutsideChatView) => !view.busy && view.messages!.length > 1;

beforeAll(async () => {
  home = tempHome();
  daemon = await startDaemon({ home, port: 0, loadTimeoutMs: 3000 });
  client = new Client(daemon);
  agent = await client.createAgent();
  other = await client.createAgent();
  secret = await client.secretOf(agent.id);
});

// An agent has five keys at most, and the tests share one agent.
afterEach(async () => {
  for (const { id } of await client.call<ChatKeyView[]>("GET", `/api/agents/${agent.id}/chat-keys`)) await client.call("DELETE", `/api/agents/${agent.id}/chat-keys/${id}`);
});

afterAll(async () => {
  await client.destroyAll();
  await daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("a key for the chat of one agent", () => {
  it("works only after the person says yes in Catervas", async () => {
    const key = makeKey();
    expect((await ask(key)).data.state).toBe("waiting");
    expect((await ask(key)).data.state).toBe("waiting");
    expect((await say(key, "/echo too early")).status).toBe(401);
    expect(await answer(agent, "allow")).toContain("Admin dashboard");
    expect((await ask(key)).data.state).toBe("open");
    expect((await say(key, "/echo now")).status).toBe(202);
  });

  it("stays closed after a no, and says so one time", async () => {
    const key = makeKey();
    await ask(key);
    await answer(agent, "reject");
    expect((await ask(key)).data.state).toBe("refused");
    expect((await say(key, "/echo no")).status).toBe(401);
    expect((await ask(key)).data.state).toBe("waiting");
    await answer(agent, "reject");
    await ask(key);
  });

  it("is asked for by the agent itself and by nobody else", async () => {
    expect((await ask(makeKey(), "Thief", agent, "0".repeat(48))).status).toBe(401);
    expect((await ask(makeKey(), "Thief", other, secret)).status).toBe(401);
    expect((await outside("POST", `/agent/${agent.id}/chat-keys`, secret, { name: "", fingerprint: "x" })).status).toBe(400);
  });

  it("opens no other agent, no other route and no thread that it did not start", async () => {
    const key = await allowed();
    const own = await client.newSession(agent.id);
    expect((await outside("POST", `/agent/${other.id}/chat`, key, { id: "a1", text: "hi" })).status).toBe(401);
    expect((await outside("GET", "/api/agents", key)).status).toBe(401);
    expect((await outside("GET", `/agent/${agent.id}/git-credential?host=github.com`, key)).status).toBe(401);
    expect((await read(key, own.id)).status).toBe(404);
    expect((await say(key, "hi", own.id)).status).toBe(404);
    // The agent's own secret and Catervas's are not such a key.
    expect((await say(secret, "hi")).status).toBe(401);
    expect((await say(daemon.token, "hi")).status).toBe(401);
  });

  it("tells a program if its key works, before it writes anything", async () => {
    const key = makeKey();
    const look = () => outside<{ agent: { name: string; state: string } }>("GET", `/agent/${agent.id}/chat`, key);
    expect((await look()).status).toBe(401);
    await ask(key);
    expect((await look()).status).toBe(401);
    await answer(agent, "allow");
    expect(await look()).toEqual({ status: 200, data: { agent: { name: agent.name, state: "running" } } });
  });

  it("goes to five programs at most", async () => {
    for (let n = 0; n < 5; n++) await allowed(`Program ${n}`);
    const { status, data } = await ask(makeKey(), "One too many");
    expect(status).toBe(409);
    expect(data.error).toContain("Remove one");
  });

  it("refuses a web page of another site", async () => {
    const key = await allowed();
    expect((await outside("POST", `/agent/${agent.id}/chat`, key, { id: "a2", text: "hi" }, { origin: "https://example.com" })).status).toBe(403);
  });
});

describe("the conversation", () => {
  it("carries a message there and the answer back, and shows the same thread in Catervas", async () => {
    const key = await allowed("Sales desk");
    const sent = (await say(key, "/echo Good morning")).data;
    const view = await until(key, sent.thread, quiet);
    expect(view.agent.name).toBe(agent.name);
    expect(view.messages!.map(({ from, text }) => ({ from, text }))).toEqual([
      { from: "person", text: "/echo Good morning" },
      { from: "agent", text: "Good morning" },
    ]);
    const sessions = await client.call<{ id: string; title: string }[]>("GET", `/api/agents/${agent.id}/sessions`);
    expect(sessions.map((each) => each.id)).toContain(sent.thread);
    // A second message stays in the thread.
    expect((await say(key, "/echo Again", sent.thread)).data.thread).toBe(sent.thread);
    await until(key, sent.thread, (now) => !now.busy && now.messages!.length === 4);
  });

  it("sends nothing again when nothing is new", async () => {
    const key = await allowed();
    const { thread } = (await say(key, "/echo one")).data;
    const view = await until(key, thread, quiet);
    const { data } = await read(key, thread, view.last);
    expect(data.messages).toBeUndefined();
    expect(data.last).toBe(view.last);
  });

  it("takes a message with the same number one time only", async () => {
    const key = await allowed();
    const first = (await say(key, "/echo once", undefined, "same-1")).data;
    const second = (await say(key, "/echo once", undefined, "same-1")).data;
    expect(second.thread).toBe(first.thread);
    const view = await until(key, first.thread, quiet);
    expect(view.messages!.filter((each) => each.from === "person")).toHaveLength(1);
  });

  it("keeps a message for later while the agent works, and sends it when the reply ends", async () => {
    const key = await allowed();
    const { thread } = (await say(key, 'steps [{"title":"read notes","kind":"read","output":"x","wait":600}]')).data;
    const next = (await say(key, "/echo after", thread)).data;
    expect(["waits", "steered"]).toContain(next.delivery);
    await until(key, thread, (view) => !view.busy && JSON.stringify(view.messages).includes("after"));
  });

  it("stops the work, and tells that an approval waits", async () => {
    const key = await allowed();
    const { thread } = (await say(key, "tool execute")).data;
    const view = await until(key, thread, (now) => now.waits !== null);
    expect(view.waits).toContain("run ls");
    expect((await outside("POST", `/agent/${agent.id}/chat/${thread}/stop`, key)).status).toBe(200);
    await until(key, thread, (now) => !now.busy);
  });

  it("starts a stopped agent", async () => {
    const key = await allowed();
    await client.call("POST", `/api/agents/${agent.id}/stop`);
    await client.waitForAgent(agent.id, (view) => view.state === "stopped");
    const { thread } = (await say(key, "/echo awake")).data;
    await until(key, thread, quiet);
  });
});

describe("the person's control", () => {
  it("lists the keys without their values, and removes one", async () => {
    const key = await allowed("To remove");
    const { thread } = (await say(key, "/echo hi")).data;
    const kept = await client.call<ChatKeyView[]>("GET", `/api/agents/${agent.id}/chat-keys`);
    const mine = kept.find((each) => each.name === "To remove")!;
    expect(JSON.stringify(kept)).not.toContain(fingerprint(key));
    await client.call("DELETE", `/api/agents/${agent.id}/chat-keys/${mine.id}`);
    expect((await say(key, "/echo gone", thread)).status).toBe(401);
    expect((await read(key, thread)).status).toBe(401);
  });

  it("lets the program give its own key back", async () => {
    const key = await allowed("Given back");
    expect((await outside("DELETE", `/agent/${agent.id}/chat`, key)).status).toBe(204);
    expect((await say(key, "hi")).status).toBe(401);
  });
});

describe("after a restart", () => {
  it("still knows the key, its threads and the messages that it took", async () => {
    const key = await allowed("Kept");
    const { thread } = (await say(key, "/echo before", undefined, "kept-1")).data;
    await until(key, thread, quiet);
    await daemon.close();
    daemon = await startDaemon({ home, port: 0, loadTimeoutMs: 3000 });
    client = new Client(daemon);
    expect((await say(key, "/echo before", undefined, "kept-1")).data.thread).toBe(thread);
    const view = await until(key, thread, quiet);
    expect(view.messages!.filter((each) => each.from === "person")).toHaveLength(1);
    await say(key, "/echo later", thread);
    await until(key, thread, (now) => !now.busy && JSON.stringify(now.messages).includes("later"));
  });
});
