import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { agentPaths, readAttachmentNote, withoutWorkspaceNote } from "@catervas/core";
import { samples } from "../../core/test/samples.js";
import { CatervasError } from "../src/errors.js";
import type { AgentView, GroupView } from "../src/index.js";
import { Store } from "../src/store.js";
import type { SqlDatabase } from "../src/sql.js";
import { WaitingMessages, type WaitingHost, type WaitingRow } from "../src/waiting-messages.js";
import { Client, boot, send, sleep, tempHome } from "./helpers.js";

/*
 * A message that a person writes while the agent works waits at the service, with its files, and goes out when the
 * agent is free. Until December 2026 only the open page kept it, so a closed browser never sent it.
 */

interface Waiting {
  id: string;
  sessionId: string;
  text: string;
  files: { id: string; name: string; bytes: number; group: string }[];
  problem: string | null;
}

let home: string;
let client: Client;

beforeAll(async () => {
  home = tempHome();
  client = await boot(home);
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

let made = 0;
const newId = () => `message-${(made += 1)}`;

/** A call that gives its status, so that a test says itself what it expects. */
async function call(method: string, route: string, body?: unknown): Promise<{ status: number; body: any }> {
  const text = body === undefined ? undefined : JSON.stringify(body);
  const answer = await send(client.daemon.url + route, method, { authorization: `Bearer ${client.daemon.token}`, ...(text !== undefined && { "content-type": "application/json" }) }, text);
  return { status: answer.status, body: answer.text === "" ? null : JSON.parse(answer.text) };
}

const place = (thread: Thread) => `/api/agents/${thread.agentId}/sessions/${thread.sessionId}`;
const waitWith = (thread: Thread, body: { id: string; text: string; uploads?: string[]; choices?: { option: string; value: string }[] }) => call("POST", `${place(thread)}/waiting`, body);
const listed = async (thread: Thread): Promise<Waiting[]> => ((await client.agent(thread.agentId)) as AgentView & { waitingMessages?: Waiting[] }).waitingMessages ?? [];

interface Thread {
  agentId: string;
  sessionId: string;
}

async function newThread(input: Record<string, unknown> = {}): Promise<Thread> {
  const agent = await client.createAgent(input);
  return { agentId: agent.id, sessionId: (await client.newSession(agent.id)).id };
}

/** Whether the agent works in the thread now. */
async function works(thread: Thread): Promise<boolean> {
  const own = (await client.events(thread.agentId)).filter((stored) => stored.sessionId === thread.sessionId);
  return own.filter((stored) => stored.event.type === "turn.start").length > own.filter((stored) => stored.event.type === "turn.end").length;
}

/** Keep the agent at work in the thread until `cancel`. */
async function occupy(thread: Thread): Promise<void> {
  await client.prompt(thread.agentId, thread.sessionId, "tool-until-stopped");
  await client.waitForEvents(thread.agentId, (all) => all.some((stored) => stored.sessionId === thread.sessionId && stored.event.type === "tool.call"));
}
const free = (thread: Thread) => client.call("POST", `${place(thread)}/cancel`);

/** What the person said in the thread, as the history has it, without the notes of Catervas. */
async function said(thread: Thread): Promise<string[]> {
  return (await client.events(thread.agentId)).flatMap(({ sessionId, event }) =>
    sessionId === thread.sessionId && event.type === "message.delta" && event.role === "user" ? [readAttachmentNote(withoutWorkspaceNote(event.text).body).body.trim()] : [],
  );
}
async function untilSaid(thread: Thread, words: string[]): Promise<void> {
  for (let tries = 0; tries < 400; tries++) {
    if ((await said(thread)).length >= words.length && !(await works(thread))) break;
    await sleep(25);
  }
  expect(await said(thread)).toEqual(words);
}

async function upload(agentId: string, name: string, bytes: Uint8Array): Promise<string> {
  const response = await fetch(`${client.daemon.url}/api/agents/${agentId}/uploads?name=${encodeURIComponent(name)}`, {
    method: "POST",
    headers: { authorization: `Bearer ${client.daemon.token}`, "content-type": "application/octet-stream" },
    body: bytes,
  });
  expect(response.status).toBe(201);
  return ((await response.json()) as { id: string }).id;
}
const kept = (id: string) => fs.existsSync(path.join(home, "uploads", id));

/** The rows of the service, for what a test cannot reach from outside, such as a crash in the middle of a delivery. */
const rows = () => (client.daemon.manager as unknown as { store: { db: { prepare(sql: string): { run(...values: unknown[]): { changes: number }; get(...values: unknown[]): unknown } } } }).store.db;

describe("a message for an agent that works", () => {
  it("waits at the service with its file and goes out when the reply ends, with no page open", async () => {
    const thread = await newThread();
    await occupy(thread);
    const file = await upload(thread.agentId, "Notes.md", samples.text("the notes"));
    const id = newId();
    expect((await waitWith(thread, { id, text: "read this next", uploads: [file] })).status).toBe(202);
    expect(await listed(thread)).toMatchObject([{ id, sessionId: thread.sessionId, text: "read this next", files: [{ id: file, name: "Notes.md", bytes: 9, group: "text" }], problem: null }]);
    expect(await said(thread)).toEqual(["tool-until-stopped"]);

    await free(thread);
    await untilSaid(thread, ["tool-until-stopped", "read this next"]);
    expect(await listed(thread)).toEqual([]);
    const folder = path.join(agentPaths(thread.agentId, home).workspace, "attachments");
    const saved = fs.readdirSync(folder).map((each) => path.join(folder, each, "Notes.md"));
    expect(saved.map((each) => fs.readFileSync(each, "utf8"))).toEqual(["the notes"]);
    expect(kept(file)).toBe(false);
  });

  it("goes one time when the page sends it twice, also after it went out", async () => {
    const thread = await newThread();
    await occupy(thread);
    const message = { id: newId(), text: "only once" };
    const both = await Promise.all([waitWith(thread, message), waitWith(thread, message)]);
    expect(both.map((each) => each.status)).toEqual([202, 202]);
    expect(await listed(thread)).toHaveLength(1);
    await free(thread);
    await untilSaid(thread, ["tool-until-stopped", "only once"]);
    // The answer to the first call was lost, so the page tries again.
    expect((await waitWith(thread, message)).status).toBe(202);
    await sleep(300);
    expect(await said(thread)).toEqual(["tool-until-stopped", "only once"]);
  });

  it("keeps the messages of two windows apart and in order, each with a reply of its own", async () => {
    const thread = await newThread();
    await occupy(thread);
    expect((await waitWith(thread, { id: newId(), text: "from the first window" })).status).toBe(202);
    expect((await waitWith(thread, { id: newId(), text: "from the second window" })).status).toBe(202);
    await free(thread);
    await untilSaid(thread, ["tool-until-stopped", "from the first window", "from the second window"]);
    const ends = (await client.events(thread.agentId)).filter((stored) => stored.event.type === "turn.end");
    expect(ends).toHaveLength(3);
  });

  it("goes at once when the agent became free on the way", async () => {
    const thread = await newThread();
    expect((await waitWith(thread, { id: newId(), text: "you are free" })).status).toBe(202);
    await untilSaid(thread, ["you are free"]);
  });

  it("can be taken back with its words and its file, and then never goes", async () => {
    const thread = await newThread();
    await occupy(thread);
    const file = await upload(thread.agentId, "Plan.md", samples.text("plan"));
    const message = { id: newId(), text: "not yet", uploads: [file] };
    await waitWith(thread, message);
    const back = await call("POST", `${place(thread)}/waiting/${message.id}/take-back`);
    expect(back).toMatchObject({ status: 200, body: { text: "not yet", files: [{ id: file, name: "Plan.md" }] } });
    expect(await listed(thread)).toEqual([]);
    // The words changed. The page also repeats the first call, whose answer it never had.
    await waitWith(thread, message);
    expect(await listed(thread)).toEqual([]);
    expect((await waitWith(thread, { id: newId(), text: "changed words", uploads: [file] })).status).toBe(202);
    await free(thread);
    await untilSaid(thread, ["tool-until-stopped", "changed words"]);
  });

  it("does not come back when the take-back arrives before the message", async () => {
    const thread = await newThread();
    await occupy(thread);
    const id = newId();
    expect((await call("POST", `${place(thread)}/waiting/${id}/take-back`))).toMatchObject({ status: 404, body: { error: expect.stringMatching(/does not wait/) } });
    expect((await waitWith(thread, { id, text: "late" })).status).toBe(202);
    expect(await listed(thread)).toEqual([]);
    await free(thread);
  });

  it("carries the choice of a model that the person made meanwhile", async () => {
    const thread = await newThread();
    await occupy(thread);
    expect((await call("PUT", `${place(thread)}/waiting/choices`, { option: "model", value: "large" })).status).toBe(409);
    await waitWith(thread, { id: newId(), text: "model" });
    expect((await call("PUT", `${place(thread)}/waiting/choices`, { option: "model", value: "large" })).status).toBe(200);
    await free(thread);
    await untilSaid(thread, ["tool-until-stopped", "model"]);
    const words = (await client.events(thread.agentId)).flatMap(({ event }) => (event.type === "message.delta" && event.role === "assistant" ? [event.text] : []));
    expect(words.at(-1)).toBe("large");
  });

  it("goes all the same when the chosen model is not on offer, and says so", async () => {
    const thread = await newThread();
    await occupy(thread);
    expect((await waitWith(thread, { id: newId(), text: "model", choices: [{ option: "model", value: "enormous" }] })).status).toBe(202);
    await free(thread);
    await untilSaid(thread, ["tool-until-stopped", "model"]);
    expect((await client.events(thread.agentId)).some(({ event }) => event.type === "error" && /not a mode, a model or an effort/.test(event.message))).toBe(true);
  });

  it("is refused without words and files, with an unknown file, and for an agent that only runs jobs", async () => {
    const thread = await newThread();
    expect((await waitWith(thread, { id: newId(), text: " " })).status).toBe(400);
    expect((await waitWith(thread, { id: newId(), text: "hi", uploads: ["0".repeat(24)] })).body.error).toMatch(/no longer waiting to be sent/);
    expect((await waitWith({ ...thread, sessionId: "ses_unknown" }, { id: newId(), text: "hi" })).body.error).toMatch(/no conversation/);
    await client.call("PATCH", `/api/agents/${thread.agentId}`, { jobsOnly: true });
    expect((await waitWith(thread, { id: newId(), text: "hi" })).body.error).toMatch(/jobs/);
  });
});

describe("a waiting message sent now", () => {
  it("reaches the work that goes on, with its file", async () => {
    const thread = await newThread();
    await client.prompt(thread.agentId, thread.sessionId, "steerable 8 300");
    await client.waitForEvents(thread.agentId, (all) => all.some((stored) => stored.event.type === "tool.update"));
    const file = await upload(thread.agentId, "Table.csv", samples.text("a,b"));
    const id = newId();
    await waitWith(thread, { id, text: "use this table", uploads: [file] });
    expect(await call("POST", `${place(thread)}/waiting/${id}/now`)).toMatchObject({ status: 202, body: { outcome: "steered" } });
    expect(await listed(thread)).toEqual([]);
    await untilSaid(thread, ["steerable 8 300", "use this table"]);
    expect((await client.events(thread.agentId)).filter((stored) => stored.event.type === "turn.start")).toHaveLength(1);
  });

  it("waits on when the program reads nothing in the middle of its work", async () => {
    const agent = await client.createAgent();
    const fake = path.join(agentPaths(agent.id, home).home, ".fake");
    fs.mkdirSync(fake, { recursive: true });
    fs.writeFileSync(path.join(fake, "no-steer"), "");
    await client.call("POST", `/api/agents/${agent.id}/restart`);
    const thread = { agentId: agent.id, sessionId: (await client.newSession(agent.id)).id };
    await occupy(thread);
    const id = newId();
    await waitWith(thread, { id, text: "later then" });
    const refused = await call("POST", `${place(thread)}/waiting/${id}/now`);
    expect(refused.body.error).toMatch(/waits until it has finished/);
    expect(await listed(thread)).toMatchObject([{ id }]);
    await free(thread);
    await untilSaid(thread, ["tool-until-stopped", "later then"]);
  });
});

describe("a waiting message and an agent that does not go on", () => {
  it("stays while the agent is stopped, and goes when it starts", async () => {
    const thread = await newThread();
    await occupy(thread);
    await waitWith(thread, { id: newId(), text: "after the start" });
    await client.call("POST", `/api/agents/${thread.agentId}/stop`);
    expect(await listed(thread)).toMatchObject([{ text: "after the start" }]);
    await client.call("POST", `/api/agents/${thread.agentId}/start`);
    await untilSaid(thread, ["tool-until-stopped", "after the start"]);
    expect(await listed(thread)).toEqual([]);
  });

  it("goes once when the program broke down in the middle of its reply", async () => {
    const thread = await newThread();
    await client.ask(thread.agentId, thread.sessionId, "hello");
    await occupy(thread);
    await waitWith(thread, { id: newId(), text: "are you back" });
    // The runner goes away without a word, as in a crash.
    (client.daemon.manager as unknown as { live: Map<string, { client: { close(): void } }> }).live.get(thread.agentId)!.client.close();
    await client.waitForAgent(thread.agentId, (agent) => agent.state === "error");
    expect(await listed(thread)).toMatchObject([{ text: "are you back" }]);
    await client.call("POST", `/api/agents/${thread.agentId}/start`);
    await untilSaid(thread, ["hello", "tool-until-stopped", "are you back"]);
  });

  it("holds at a usage limit and says so, until the person sends it", async () => {
    const thread = await newThread();
    await client.ask(thread.agentId, thread.sessionId, "limit-then-fail");
    await occupyAtLimit(thread);
    const waiting = await listed(thread);
    expect(waiting).toHaveLength(1);
    expect(waiting[0]!.problem).toMatch(/usage limit/i);
    await client.daemon.manager.tickLimitResumes();
    await sleep(200);
    expect(await said(thread)).toEqual(["limit-then-fail", "limit-hit"]);
    expect((await call("POST", `${place(thread)}/waiting/${waiting[0]!.id}/now`)).status).toBe(202);
    await untilSaid(thread, ["limit-then-fail", "limit-hit", "after the limit"]);
  });

  /** The reply ends at the limit while a message waits. */
  async function occupyAtLimit(thread: Thread): Promise<void> {
    await client.prompt(thread.agentId, thread.sessionId, "limit-hit");
    await waitWith(thread, { id: newId(), text: "after the limit" });
    await client.waitForEvents(thread.agentId, (all) => all.filter((stored) => stored.sessionId === thread.sessionId && stored.event.type === "turn.end").length >= 2);
    for (let tries = 0; tries < 100 && !(await listed(thread))[0]?.problem; tries++) await sleep(25);
  }

  it("goes after the continuation when the limit of a key ends", async () => {
    const { id: groupId } = await client.call<GroupView>("POST", "/api/groups", { name: "Limits" });
    const { id: agentId } = await client.createAgent({ groupId, start: false });
    const { manager } = client.daemon;
    const key = manager.modelCenter.addKey(agentId, { key: "sk-ant-api03-waiting-main" });
    manager.modelCenter.setAtLimit(agentId, "stop");
    await client.call("POST", `/api/agents/${agentId}/start`);
    const thread = { agentId, sessionId: (await client.newSession(agentId)).id };
    await client.prompt(agentId, thread.sessionId, "limited-after 600 FAKE_ANTHROPIC_KEY");
    expect((await waitWith(thread, { id: newId(), text: "then this" })).status).toBe(202);
    await client.waitForEvents(agentId, (all) => all.some((stored) => stored.event.type === "turn.end"));
    await sleep(300);
    expect(await said(thread)).toHaveLength(1);
    manager.modelCenter.clearLimit(agentId, key.id);
    await manager.tickLimitResumes();
    for (let tries = 0; tries < 200 && (await said(thread)).length < 3; tries++) await sleep(25);
    const words = await said(thread);
    expect(words).toHaveLength(3);
    expect(words[1]).toMatch(/The usage limit that stopped you has ended/);
    expect(words[2]).toBe("then this");
  });
});

describe("a waiting message and a thread that ends", () => {
  it("is deleted with its thread and its file", async () => {
    const thread = await newThread();
    await occupy(thread);
    const file = await upload(thread.agentId, "Gone.md", samples.text("gone"));
    expect((await waitWith(thread, { id: newId(), text: "never", uploads: [file] })).status).toBe(202);
    await client.call("DELETE", place(thread));
    expect(await listed(thread)).toEqual([]);
    expect(kept(file)).toBe(false);
    expect((await client.agent(thread.agentId)).state).toBe("running");
  });

  it("is deleted with its agent", async () => {
    const thread = await newThread();
    await occupy(thread);
    const file = await upload(thread.agentId, "Gone too.md", samples.text("gone"));
    expect((await waitWith(thread, { id: newId(), text: "never", uploads: [file] })).status).toBe(202);
    await client.call("DELETE", `/api/agents/${thread.agentId}`);
    expect(kept(file)).toBe(false);
  });

  it("keeps the thread from being settled, because it would open again by itself", async () => {
    const thread = await newThread();
    await occupy(thread);
    const id = newId();
    await waitWith(thread, { id, text: "still to do" });
    await client.call("POST", `/api/agents/${thread.agentId}/stop`);
    const refused = await call("POST", `${place(thread)}/settle`);
    expect(refused).toMatchObject({ status: 409, body: { error: expect.stringMatching(/message still waits/i) } });
    await call("POST", `${place(thread)}/waiting/${id}/take-back`);
    expect((await call("POST", `${place(thread)}/settle`)).status).toBe(200);
  });
});

describe("a waiting message and a restart of Catervas", () => {
  /** Close Catervas, let `between` happen, and start it again on the same data. */
  async function again(between: () => Promise<void> = async () => {}): Promise<void> {
    await client.daemon.close();
    await between();
    client = await boot(home);
  }

  it("goes out after the reply that went on meanwhile", async () => {
    const thread = await newThread();
    await occupy(thread);
    const file = await upload(thread.agentId, "Later.md", samples.text("later"));
    await waitWith(thread, { id: newId(), text: "after the restart", uploads: [file] });
    await again();
    await client.waitForAgent(thread.agentId, (agent) => agent.state === "running");
    expect(await listed(thread)).toMatchObject([{ text: "after the restart", files: [{ id: file }] }]);
    await free(thread);
    await untilSaid(thread, ["tool-until-stopped", "after the restart"]);
  });

  it("goes out when the reply ended while Catervas was away", async () => {
    const thread = await newThread();
    await client.prompt(thread.agentId, thread.sessionId, "steerable 3 300");
    await waitWith(thread, { id: newId(), text: "you had finished" });
    await again(() => sleep(1_500));
    await untilSaid(thread, ["steerable 3 300", "you had finished"]);
  });

  it("does not go a second time when Catervas went down after the agent had it", async () => {
    const thread = await newThread();
    await client.ask(thread.agentId, thread.sessionId, "hello there");
    await occupy(thread);
    const id = newId();
    expect((await waitWith(thread, { id, text: "hello there" })).status).toBe(202);
    await free(thread);
    await untilSaid(thread, ["hello there", "tool-until-stopped", "hello there"]);
    // As the row stands when Catervas goes down between the delivery and the note of it.
    const before = (await client.events(thread.agentId)).filter((stored) => stored.event.type === "turn.end")[1]!.seq;
    expect(rows().prepare("UPDATE waiting_messages SET state = 'sending', text = 'hello there', claimed_seq = ? WHERE id = ?").run(before, id).changes).toBe(1);
    await again();
    await client.waitForAgent(thread.agentId, (agent) => agent.state === "running");
    await sleep(500);
    expect(await said(thread)).toHaveLength(3);
    expect(await listed(thread)).toEqual([]);
  });

  it("goes after all when Catervas went down before the agent had it", async () => {
    const thread = await newThread();
    await client.ask(thread.agentId, thread.sessionId, "same words");
    await occupy(thread);
    const id = newId();
    expect((await waitWith(thread, { id, text: "same words" })).status).toBe(202);
    // Taken up at this place in the history, and no such message came after it. The earlier one is another message.
    const at = (await client.events(thread.agentId)).at(-1)!.seq;
    expect(rows().prepare("UPDATE waiting_messages SET state = 'sending', claimed_seq = ? WHERE id = ?").run(at, id).changes).toBe(1);
    await free(thread);
    await sleep(200);
    await again();
    await untilSaid(thread, ["same words", "tool-until-stopped", "same words"]);
  });
});

describe("files that wait with a message", () => {
  it("are not cleared away with the uploads that nobody used", async () => {
    const thread = await newThread();
    await occupy(thread);
    const waits = await upload(thread.agentId, "Waits.md", samples.text("waits"));
    const unused = await upload(thread.agentId, "Unused.md", samples.text("unused"));
    expect((await waitWith(thread, { id: newId(), text: "keep my file", uploads: [waits] })).status).toBe(202);
    for (const id of [waits, unused]) {
      const note = path.join(home, "uploads", `${id}.json`);
      fs.writeFileSync(note, JSON.stringify({ ...JSON.parse(fs.readFileSync(note, "utf8")), createdAt: Date.now() - 3 * 24 * 60 * 60 * 1000 }));
    }
    client.daemon.manager.uploads.sweep();
    expect([kept(waits), kept(unused)]).toEqual([true, false]);
    await free(thread);
    await untilSaid(thread, ["tool-until-stopped", "keep my file"]);
  });
});

describe("a waiting message and the words beside a no", () => {
  /** An agent that asks before a step, with a message that waits. */
  async function asks(): Promise<Thread & { no: () => Promise<unknown> }> {
    const thread = await newThread();
    await client.prompt(thread.agentId, thread.sessionId, "tool");
    const view = await client.waitForAgent(thread.agentId, (agent) => agent.pendingPermissions.length > 0);
    const asked = view.pendingPermissions[0]!;
    await waitWith(thread, { id: newId(), text: "the message" });
    return { ...thread, no: () => client.call("POST", `/api/agents/${thread.agentId}/permissions/${asked.id}`, { optionId: asked.options.find((option) => option.kind === "reject_once")!.id, note: "do this instead" }) };
  }
  interface Inside {
    whenMemory(send: () => Promise<void>, still: () => boolean): Promise<void>;
    steer(...given: unknown[]): Promise<"steered" | "sent">;
  }
  const inside = () => client.daemon.manager as unknown as Inside;

  it("goes after the words, also when they wait for memory", async () => {
    const thread = await asks();
    const { whenMemory, steer } = inside();
    inside().steer = async () => { throw new CatervasError(409, "It reads nothing now."); };
    inside().whenMemory = async (send, still) => { await sleep(300); return whenMemory.call(client.daemon.manager, send, still); };
    try {
      await thread.no();
      await untilSaid(thread, ["tool", "do this instead", "the message"]);
    } finally {
      Object.assign(inside(), { whenMemory, steer });
    }
  });

  it("does not give the words a second time when only the answer of the program was lost", async () => {
    const thread = await asks();
    const { steer } = inside();
    inside().steer = async (...given) => { await steer.apply(client.daemon.manager, given); throw new Error("No answer came."); };
    try {
      await thread.no();
      await untilSaid(thread, ["tool", "do this instead", "the message"]);
      await sleep(200);
      expect(await said(thread)).toEqual(["tool", "do this instead", "the message"]);
    } finally {
      inside().steer = steer;
    }
  });
});

describe("a waiting message and the mode of its thread", () => {
  const mode = (thread: Thread, value: string) => call("PUT", `${place(thread)}/options/mode`, { value });

  it("stays and says why when the program stays in a freer mode, and goes once after the person chooses a mode", async () => {
    const thread = await newThread({ settings: { mode: "auto" } });
    await client.ask(thread.agentId, thread.sessionId, "write .fake/stuck-mode yes");
    await occupy(thread);
    expect((await mode(thread, "ask")).status).toBe(409);
    await waitWith(thread, { id: newId(), text: "in the mode that asks" });
    await free(thread);
    for (let tries = 0; tries < 200 && !(await listed(thread))[0]?.problem; tries++) await sleep(25);
    expect(await listed(thread)).toMatchObject([{ text: "in the mode that asks", problem: expect.stringMatching(/the mode of this thread is .*Choose a mode/i) }]);
    expect(await said(thread)).toEqual(["write .fake/stuck-mode yes", "tool-until-stopped"]);

    expect((await mode(thread, "auto")).status).toBe(200);
    await untilSaid(thread, ["write .fake/stuck-mode yes", "tool-until-stopped", "in the mode that asks"]);
    expect(await listed(thread)).toEqual([]);
  });

  it("goes after a change of the mode that is on its way", async () => {
    const thread = await newThread({ settings: { mode: "auto" } });
    await occupy(thread);
    await waitWith(thread, { id: newId(), text: "mode" });
    const inside = client.daemon.manager as unknown as { giveMode(...given: unknown[]): Promise<string | undefined> };
    const { giveMode } = inside;
    let slow = true;
    inside.giveMode = async (...given) => {
      if (slow) await sleep(400);
      slow = false;
      return giveMode.apply(client.daemon.manager, given);
    };
    try {
      const changed = mode(thread, "plan");
      await sleep(50);
      await free(thread);
      expect((await changed).status).toBe(200);
      await untilSaid(thread, ["tool-until-stopped", "mode"]);
      const replies = (await client.events(thread.agentId)).flatMap(({ event }) => (event.type === "message.delta" && event.role === "assistant" ? [event.text] : []));
      expect(replies.at(-1)).toBe("plan");
    } finally {
      inside.giveMode = giveMode;
    }
  });
});

describe("a waiting message and a restart that Catervas does by itself", () => {
  const restartFor = (agentId: string) => (client.daemon.manager as unknown as { restartToConnect(id: string, what: string[]): Promise<void> }).restartToConnect(agentId, ["Gmail"]);
  const live = async (thread: Thread) => (await client.call<{ id: string; live: boolean }[]>("GET", `/api/agents/${thread.agentId}/sessions`)).find((each) => each.id === thread.sessionId)!.live;
  const starts = async (thread: Thread) => (client.daemon.manager as unknown as { store: Store }).store.getAgent(thread.agentId)!.epoch;

  it("goes once, although the agent starts again at the end of the reply", async () => {
    const thread = await newThread();
    await occupy(thread);
    const before = await starts(thread);
    await restartFor(thread.agentId);
    await waitWith(thread, { id: newId(), text: "after the start" });
    await free(thread);
    await untilSaid(thread, ["tool-until-stopped", "after the start"]);
    for (let tries = 0; tries < 200 && (await starts(thread)) === before; tries++) await sleep(25);
    expect(await starts(thread)).toBe(before + 1);
    await sleep(300);
    expect(await said(thread)).toEqual(["tool-until-stopped", "after the start"]);
    expect(await listed(thread)).toEqual([]);
  });

  it("goes before the restart where the program cannot pick the thread up again after it", async () => {
    const setup = await newThread();
    await client.ask(setup.agentId, setup.sessionId, "write .fake/no-resume yes");
    await client.call("POST", `/api/agents/${setup.agentId}/restart`);
    const thread = { agentId: setup.agentId, sessionId: (await client.newSession(setup.agentId)).id };
    await occupy(thread);
    await waitWith(thread, { id: newId(), text: "still in this thread" });
    await restartFor(thread.agentId);
    await free(thread);
    await untilSaid(thread, ["tool-until-stopped", "still in this thread"]);
    // The restart comes after it all the same.
    for (let tries = 0; tries < 200 && (await live(thread)); tries++) await sleep(25);
    expect(await live(thread)).toBe(false);
  });
});

it("is never sent again by itself when it possibly arrived, and holds up no other message", async () => {
  const store = new Store(":memory:");
  (store as unknown as { db: SqlDatabase }).db.exec("PRAGMA foreign_keys = OFF");
  const went: string[] = [];
  const host: WaitingHost = {
    held: () => null, busy: () => false, caughtUp: () => true, lost: () => false, start: async () => {}, steer: async () => "sent", choose: async () => {},
    claimFiles: () => [], renewFiles() {}, forgetFiles() {}, changed() {}, problem() {}, name: () => "Alex",
    prompt: async (row: WaitingRow) => {
      went.push(row.text);
      if (went.length === 1) throw new Error("No answer came.");
    },
  };
  const waiting = new WaitingMessages(store, host);
  try {
    waiting.add("a", "s", { id: "m1", text: "first", uploads: [], choices: [] });
    await sleep(50);
    expect(waiting.list("a")).toMatchObject([{ id: "m1", problem: expect.stringMatching(/does not know whether the message arrived/) }]);
    waiting.add("a", "s", { id: "m2", text: "second", uploads: [], choices: [] });
    waiting.retry("a");
    await sleep(50);
    expect(went).toEqual(["first", "second"]);
    expect(waiting.list("a")).toMatchObject([{ id: "m1" }]);
    expect(await waiting.sendNow("a", "s", "m1")).toBe("sent");
    expect(went).toEqual(["first", "second", "first"]);
  } finally {
    store.close();
  }
});
