import { env, runInDurableObject } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { afterEach, describe, expect, it } from "vitest";
import { STAND_IN_HEADER } from "../../daemon/src/sockets.js";
import { AgentSaves } from "../src/agent-files.js";
import { AGENTS_PER_WORKSPACE } from "../src/worker.js";
import { StandInBox } from "./stand-in-box.js";
import { agentSettings, services, workspaceCaps } from "./worker.js";

type Answer = { status: number; body: any };
const worker = (exports as unknown as { default: Fetcher }).default;

async function call(who: string, method: string, path: string, body?: unknown): Promise<Answer> {
  const response = await worker.fetch(`https://catervas.test${path}`, {
    method,
    headers: { [STAND_IN_HEADER]: who, ...(body !== undefined && { "content-type": "application/json" }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return { status: response.status, body: text === "" ? undefined : JSON.parse(text) };
}

async function until<T>(check: () => Promise<T> | T, ms = 8_000): Promise<NonNullable<T>> {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value as NonNullable<T>;
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

/** The agents a workspace lists. */
async function membersOf(groupId: string): Promise<string[]> {
  return ((await call("ada", "GET", "/api/groups")).body as { id: string; members: string[] }[]).find((each) => each.id === groupId)!.members;
}

const boxOf = (agentId: string) => StandInBox.all.get(env.AGENTS.idFromName(agentId).toString())!;

let made = 0;
/** A workspace of Ada's with one agent in it and one conversation open. */
async function agent() {
  const group = await call("ada", "POST", "/api/groups", { name: `Agents ${++made}` });
  expect(group.status).toBe(201);
  const created = await call("ada", "POST", "/api/agents", { name: "Ann", harness: { id: "claude-code" }, groupId: group.body.id });
  expect(created.status).toBe(201);
  const id = created.body.id as string;
  expect(created.body).toMatchObject({ name: "Ann", asleep: true, size: "standard-1", state: "stopped" });
  const session = await call("ada", "POST", `/api/agents/${id}/sessions`);
  expect(session.status).toBe(201);
  return { id, groupId: group.body.id as string, sessionId: session.body.id as string, box: boxOf(id) };
}

/** What the agent said in a conversation, in order. */
async function said(id: string, sessionId: string): Promise<string[]> {
  const events = (await call("ada", "GET", `/api/agents/${id}/events?session=${sessionId}&limit=2000`)).body as { event: { type: string; role?: string; text?: string } }[];
  return events.filter((each) => each.event.type === "message.delta" && each.event.role === "assistant").map((each) => each.event.text!);
}

async function send(id: string, sessionId: string, text: string): Promise<void> {
  expect((await call("ada", "POST", `/api/agents/${id}/sessions/${sessionId}/prompt`, { text })).status).toBe(202);
}

async function asleep(id: string): Promise<void> {
  await until(async () => (await call("ada", "GET", `/api/agents/${id}`)).body.asleep === true);
}

afterEach(() => {
  agentSettings.imageVersion = "v1";
  agentSettings.idleMs = 1_000;
  agentSettings.waitRetryMs = 60_000;
  agentSettings.waitLimitMs = 3_600_000;
  delete workspaceCaps.workspace;
});

describe("an agent's object", () => {
  it("makes an agent in a workspace, wakes it for a conversation, and gives a person's message a reply", async () => {
    const { id, groupId, sessionId, box } = await agent();
    expect(box.running).toBe(true);
    await send(id, sessionId, "hello");
    expect(await until(async () => (await said(id, sessionId)).includes("echo: hello"))).toBe(true);
    // The message keeps who wrote it, and every event is numbered for the agent as a whole.
    const events = (await call("ada", "GET", `/api/agents/${id}/events`)).body as { seq: number; event: { type: string; name?: string } }[];
    expect(events.find((each) => each.event.type === "message.author")?.event.name).toBe("Ada");
    expect(events.map((each) => each.seq)).toEqual(events.map((_each, at) => at + 1));
    // The workspace lists it, and the account database knows where it is.
    expect(await membersOf(groupId)).toContain(id);
    expect((await call("ada", "GET", "/api/agents")).body.map((each: { id: string }) => each.id)).toContain(id);
    // Bo is in no workspace of Ada's, so the agent is not his to reach.
    expect((await call("bo", "GET", `/api/agents/${id}`)).status).toBe(403);
  });

  it("deletes a conversation and everything said in it, new or used", async () => {
    // Before 12 December 2026 the cloud had no route for this, and Delete said "There is nothing at this address."
    const { id, sessionId } = await agent();
    await send(id, sessionId, "hello");
    await until(async () => (await said(id, sessionId)).includes("echo: hello"));
    const fresh = (await call("ada", "POST", `/api/agents/${id}/sessions`)).body.id as string;
    expect((await call("ada", "DELETE", `/api/agents/${id}/sessions/${fresh}`)).status).toBe(204);
    expect((await call("ada", "DELETE", `/api/agents/${id}/sessions/${sessionId}`)).status).toBe(204);
    expect((await call("ada", "GET", `/api/agents/${id}/sessions`)).body).toEqual([]);
    expect((await call("ada", "GET", `/api/agents/${id}/events?session=${sessionId}`)).body).toEqual([]);
    expect((await call("ada", "DELETE", `/api/agents/${id}/sessions/${sessionId}`)).status).toBe(404);
    // Bo is in no workspace of Ada's, so he cannot delete her conversations.
    expect((await call("bo", "DELETE", `/api/agents/${id}/sessions/${fresh}`)).status).toBe(403);
    // A new conversation still opens and gets a reply.
    const next = (await call("ada", "POST", `/api/agents/${id}/sessions`)).body.id as string;
    await send(id, next, "again");
    await until(async () => (await said(id, next)).includes("echo: again"));
  });

  it("shows on a card given to it what it does with the card, from the conversation Catervas opened for it", async () => {
    // Card kcard_0ca36d0a96: the workspace's object answers the marks and the opened card from what this object tells it.
    const { id, groupId } = await agent();
    agentSettings.idleMs = 60_000;
    const made = await call("ada", "POST", `/api/groups/${groupId}/kanban/cards`, { title: "Write the guide", assignee: id });
    expect(made.status).toBe(201);
    const cardId = made.body.id as string;
    // The card opens a conversation of its own, the agent answers in it, and the reply ends.
    const work = await until(async () => {
      const found = (await call("ada", "GET", `/api/groups/${groupId}/kanban/cards/${cardId}`)).body.work;
      return found?.sessionId && found.state === "idle" ? found : null;
    });
    expect(work).toMatchObject({ agent: { id, name: "Ann" }, steps: [], pullRequest: null });
    expect(work.lastActive).toBeGreaterThan(0);
    expect((await said(id, work.sessionId)).length).toBeGreaterThan(0);
    expect((await call("ada", "GET", `/api/groups/${groupId}/kanban/work`)).body.cards).toEqual({ [cardId]: "idle" });
    // The dashboard is told the cloud offers the marks.
    expect((await call("ada", "GET", "/api/host")).body.cardWorkMarks).toBe(true);
  });

  it("keeps a message sent while the agent is still answering, and gives it once that reply has ended", async () => {
    const { id, sessionId } = await agent();
    agentSettings.idleMs = 60_000;
    await send(id, sessionId, "slow 1500");
    await until(async () => (await call("ada", "GET", `/api/agents/${id}`)).body.activity === "busy");
    // Someone else, or another browser, writes while the reply is going on; the harness takes one message at a time.
    await send(id, sessionId, "second");
    await send(id, sessionId, "third");
    await until(async () => (await said(id, sessionId)).includes("echo: third"));
    expect(await said(id, sessionId)).toEqual(["done slowly", "echo: second", "echo: third"]);
    const events = (await call("ada", "GET", `/api/agents/${id}/events?session=${sessionId}&limit=2000`)).body as { event: { type: string; message?: string } }[];
    expect(events.filter((each) => each.event.type === "error")).toEqual([]);
  });

  it("sends a message into the reply that is going, which the agent reads at its next pause, without a second turn", async () => {
    const { id, sessionId } = await agent();
    agentSettings.idleMs = 60_000;
    await send(id, sessionId, "slow 1500");
    await until(async () => (await call("ada", "GET", `/api/agents/${id}`)).body.activity === "busy");
    expect((await call("ada", "GET", `/api/agents/${id}`)).body.canSteer).toBe(true);
    const steered = await call("ada", "POST", `/api/agents/${id}/sessions/${sessionId}/steer`, { text: "keep it short" });
    expect(steered).toMatchObject({ status: 202, body: { ok: true, outcome: "steered" } });
    await until(async () => (await said(id, sessionId)).includes("done slowly"));
    expect(await said(id, sessionId)).toEqual(["steered: keep it short. ", "done slowly"]);
    const events = (await call("ada", "GET", `/api/agents/${id}/events?session=${sessionId}&limit=2000`)).body as { event: { type: string; role?: string; text?: string; steer?: boolean } }[];
    expect(events.filter((each) => each.event.type === "message.delta" && each.event.role === "user").map((each) => [each.event.text, each.event.steer ?? false])).toEqual([
      ["slow 1500", false],
      ["keep it short", true],
    ]);
    expect(events.filter((each) => each.event.type === "turn.start")).toHaveLength(1);
  });

  it("sends a message as an ordinary one when no reply is going, and refuses it while a program that cannot steer works", async () => {
    // The harness says at its start whether it can steer, and the first conversation starts it, so the box is told first.
    const group = await call("ada", "POST", "/api/groups", { name: `Agents ${++made}` });
    const id = (await call("ada", "POST", "/api/agents", { name: "Ann", harness: { id: "claude-code" }, groupId: group.body.id })).body.id as string;
    StandInBox.for(env.AGENTS.idFromName(id).toString(), env.FILES).canSteer = false;
    const sessionId = (await call("ada", "POST", `/api/agents/${id}/sessions`)).body.id as string;
    agentSettings.idleMs = 60_000;
    const idle = await call("ada", "POST", `/api/agents/${id}/sessions/${sessionId}/steer`, { text: "hello" });
    expect(idle).toMatchObject({ status: 202, body: { outcome: "sent" } });
    await until(async () => (await said(id, sessionId)).includes("echo: hello"));
    const fresh = sessionId;
    await send(id, fresh, "slow 800");
    await until(async () => (await call("ada", "GET", `/api/agents/${id}`)).body.activity === "busy");
    expect((await call("ada", "GET", `/api/agents/${id}`)).body.canSteer).toBe(false);
    const refused = await call("ada", "POST", `/api/agents/${id}/sessions/${fresh}/steer`, { text: "stop that" });
    expect(refused.status).toBe(409);
    expect(refused.body.error).toContain("cannot read a message in the middle of its work");
    expect((await call("ada", "POST", `/api/agents/${id}/sessions/${fresh}/steer`, { text: " " })).status).toBe(400);
  });

  it("answers with every field the dashboard reads of an agent and its conversations, and lists the agent programs offered", async () => {
    const { id, groupId, sessionId } = await agent();
    const view = (await call("ada", "GET", `/api/agents/${id}`)).body;
    expect(view).toMatchObject({
      group: { id: groupId, name: expect.stringMatching(/^Agents /) },
      runtime: { type: "docker" },
      autostart: false,
      jobsOnly: false,
      connectors: [],
      skills: [],
      inheritedSkills: [],
      github: null,
      workspacePath: "/workspace",
      options: expect.arrayContaining([expect.objectContaining({ id: "model" })]),
      commands: expect.any(Array),
      account: { methods: [], acceptsKey: false, hasKey: false, saved: null },
    });
    const sessions = (await call("ada", "GET", `/api/agents/${id}/sessions`)).body;
    expect(sessions).toEqual([expect.objectContaining({ id: sessionId, live: true, status: null, pushed: false, pullRequest: null, job: null, fromCatervas: false })]);
    // What the dashboard reads at start, so that nothing reads as failed: every agent runs in a container.
    expect((await call("ada", "GET", "/api/runtimes")).body).toEqual(["docker"]);
    expect((await call("ada", "GET", "/api/toolchains")).body).toEqual([]);
    expect((await call("ada", "GET", "/api/harness-accounts")).body).toEqual([]);
    expect((await call("ada", "GET", `/api/agents/${id}/previews`)).body).toEqual([]);
    const harnesses = await call("ada", "GET", "/api/harnesses");
    expect(harnesses.status).toBe(200);
    expect(harnesses.body).toEqual([
      expect.objectContaining({ id: "goose", installed: true, supported: true, container: true, install: null }),
      expect.objectContaining({ id: "claude-code", installed: true, supported: true, container: true, install: null }),
    ]);
  });

  it("offers the commands its harness listed, keeps them while it sleeps, and hands a command to the harness as typed", async () => {
    const { id, sessionId, box } = await agent();
    // Until 2026-12-09 the view always said there were none, so "/" offered nothing in the cloud.
    const names = async () => ((await call("ada", "GET", `/api/agents/${id}`)).body.commands as { name: string }[]).map((each) => each.name);
    expect(await until(async () => ((await names()).length > 0 ? names() : null))).toEqual(["compact", "model"]);
    await send(id, sessionId, "hello");
    await until(async () => (await said(id, sessionId)).includes("echo: hello"));
    await asleep(id);
    expect(await names()).toEqual(["compact", "model"]);
    // A command is the first message of a new conversation here, so no workspace note is added after it.
    const fresh = (await call("ada", "POST", `/api/agents/${id}/sessions`)).body.id as string;
    await send(id, fresh, "/model haiku");
    await until(() => box.prompted.includes("/model haiku"));
  });

  it("gives the number of its newest event in its view, so that a dashboard with no live connection knows when to read more", async () => {
    const { id, sessionId } = await agent();
    const before = (await call("ada", "GET", `/api/agents/${id}`)).body.lastEvent as number;
    await send(id, sessionId, "hi");
    await until(async () => (await call("ada", "GET", `/api/agents/${id}`)).body.lastEvent > before);
    const newer = (await call("ada", "GET", `/api/agents/${id}/events?after=${before}`)).body as { seq: number }[];
    expect(newer.length).toBeGreaterThan(0);
    expect(newer.every((each) => each.seq > before)).toBe(true);
  });

  it("marks a sleeping agent's latest conversation as one its next message carries on, not as ended", async () => {
    const { id, sessionId } = await agent();
    await send(id, sessionId, "hello");
    await until(async () => (await said(id, sessionId)).includes("echo: hello"));
    await asleep(id);
    // Until 2026-11-21 it was neither open nor to be carried on, so the dashboard said it had ended.
    expect((await call("ada", "GET", `/api/agents/${id}/sessions`)).body).toMatchObject([{ id: sessionId, live: false, resumable: true }]);
  });

  it("sleeps after its idle time, read through the limits socket, saving its files, and wakes on the next message remembering the conversation", async () => {
    const { id, sessionId, box } = await agent();
    await send(id, sessionId, "remember PLUM-42");
    await until(async () => (await said(id, sessionId)).includes("I will remember PLUM-42."));
    await send(id, sessionId, "write notes.txt kept across sleep");
    await until(async () => (await said(id, sessionId)).includes("wrote notes.txt"));
    await asleep(id);
    expect(box.running).toBe(false);
    const saves = await new AgentSaves(env.FILES, id).list();
    expect(saves.map((save) => save.kind)).toEqual(expect.arrayContaining(["home", "project-full"]));

    // A message to a sleeping agent is saved first, and the agent is woken for it.
    await send(id, sessionId, "what did I ask you to remember?");
    expect(await until(async () => (await said(id, sessionId)).includes("You asked me to remember PLUM-42."))).toBe(true);
    expect(box.disk.project.get("notes.txt")).toBe("kept across sleep");
    const kinds = ((await call("ada", "GET", `/api/agents/${id}/events`)).body as { event: { type: string; payload?: { kind: string } } }[])
      .filter((each) => each.event.type === "raw")
      .map((each) => each.event.payload!.kind);
    expect(kinds).toEqual(expect.arrayContaining(["woke", "slept"]));
    // Only the last saves of each kind are kept.
    const kept = await new AgentSaves(env.FILES, id).list();
    for (const kind of ["home", "project-full", "project-light"]) expect(kept.filter((save) => save.kind === kind).length).toBeLessThanOrEqual(2);
  });

  it("answers in a conversation that was opened and left empty before it slept, which the harness kept no record of", async () => {
    const { id, sessionId } = await agent();
    // Nothing is written in the new conversation before the agent sleeps.
    await call("ada", "POST", `/api/agents/${id}/stop`);
    await asleep(id);
    await send(id, sessionId, "hello after sleep");
    await until(async () => (await said(id, sessionId)).join("").includes("echo: hello after sleep"));
  });

  it("is not put to sleep while a command it started is still running", async () => {
    const { id, sessionId, box } = await agent();
    await send(id, sessionId, "background 2500");
    await until(async () => (await said(id, sessionId)).includes("started it in the background"));
    await new Promise((resolve) => setTimeout(resolve, 1_800));
    expect(box.running).toBe(true);
    await asleep(id);
  });

  it("loses no more than the timed save's interval when its container is killed with no warning", async () => {
    const { id, sessionId, box } = await agent();
    agentSettings.idleMs = 60_000;
    await send(id, sessionId, "remember FIG-7");
    await until(async () => (await said(id, sessionId)).includes("I will remember FIG-7."));
    await send(id, sessionId, "write early.txt before the timed save");
    await until(async () => (await said(id, sessionId)).includes("wrote early.txt"));
    await until(() => box.saved.some((name) => name.startsWith("project-light-")));
    await env.AGENTS.get(env.AGENTS.idFromName(id)).kill();
    await until(async () => (await call("ada", "GET", `/api/agents/${id}`)).body.state === "stopped");
    // The chat record is whole: it is kept by the object as the runner sends it.
    expect(await said(id, sessionId)).toEqual(["I will remember FIG-7.", "wrote early.txt"]);
    const errors = ((await call("ada", "GET", `/api/agents/${id}/events`)).body as { event: { type: string; message?: string } }[]).filter((each) => each.event.type === "error");
    expect(errors.at(-1)?.event.message).toMatch(/stopped without warning/);

    await send(id, sessionId, "what did I ask you to remember?");
    await until(async () => (await said(id, sessionId)).includes("You asked me to remember FIG-7."));
    expect(box.disk.project.get("early.txt")).toBe("before the timed save");
  });

  it("sleeps while it waits for approval, and gives the person's answer once, to exactly the same request", async () => {
    const { id, sessionId, box } = await agent();
    await send(id, sessionId, "ask report.md");
    const asked = await until(async () => (await call("ada", "GET", `/api/agents/${id}`)).body.pendingPermissions[0]);
    expect(asked.tool).toBe("Write report.md");
    // Waiting for a person counts as idle, so the container sleeps with the request still open.
    await asleep(id);
    expect((await call("ada", "GET", `/api/agents/${id}`)).body.pendingPermissions).toHaveLength(1);

    expect((await call("ada", "POST", `/api/agents/${id}/permissions/${asked.id}`, { optionId: "allow" })).status).toBe(200);
    // The agent is woken, told to carry on, asks again for exactly the same thing, and is given the answer.
    await until(async () => (await said(id, sessionId)).includes("wrote report.md"));
    expect(box.disk.project.get("report.md")).toBe("written after asking");
    const view = (await call("ada", "GET", `/api/agents/${id}`)).body;
    expect(view.pendingPermissions).toEqual([]);
    const requests = ((await call("ada", "GET", `/api/agents/${id}/events`)).body as { event: { type: string } }[]).filter((each) => each.event.type === "permission.request");
    // Asked twice by the harness, but the person only once.
    expect(requests).toHaveLength(2);
    const answers = ((await call("ada", "GET", `/api/agents/${id}/events`)).body as { event: { type: string } }[]).filter((each) => each.event.type === "permission.answered");
    expect(answers).toHaveLength(1);
  });

  it("asks the person afresh when the agent, woken, asks for something else", async () => {
    const { id, sessionId } = await agent();
    await send(id, sessionId, "ask first.md then other.md");
    const asked = await until(async () => (await call("ada", "GET", `/api/agents/${id}`)).body.pendingPermissions[0]);
    await asleep(id);
    await call("ada", "POST", `/api/agents/${id}/permissions/${asked.id}`, { optionId: "allow" });
    const again = await until(async () => {
      const open = (await call("ada", "GET", `/api/agents/${id}`)).body.pendingPermissions;
      return open.find((each: { tool: string }) => each.tool === "Write other.md");
    });
    expect(again.tool).not.toBe(asked.tool);
    expect(await said(id, sessionId)).not.toContain("wrote other.md");
  });

  it("moves up a size after a program inside runs out of memory, and tells the agent to carry on", async () => {
    const { id, sessionId, box } = await agent();
    agentSettings.idleMs = 60_000;
    await send(id, sessionId, "oom");
    // A new agent starts at standard-1, with 4 GiB, and moves up to standard-2, with 8 GiB.
    await until(async () => (await call("ada", "GET", `/api/agents/${id}`)).body.size === "standard-2");
    await until(() => box.running && box.size === "standard-2");
    await until(async () => (await said(id, sessionId)).some((each) => /^echo: A command you ran was stopped/.test(each)));
  });

  it("moves up a size, as after running out of memory, even when Cloudflare's stop of the old container never answers", async () => {
    const { id, sessionId, box } = await agent();
    agentSettings.idleMs = 60_000;
    box.destroyWay = "hangs";
    await send(id, sessionId, "oom");
    await until(() => box.running && box.size === "standard-2");
    box.destroyWay = "normal";
    await until(async () => (await said(id, sessionId)).some((each) => /^echo: A command you ran was stopped/.test(each)));
    expect((await call("ada", "GET", `/api/agents/${id}`)).body).toMatchObject({ state: "running", size: "standard-2" });
  });

  it("goes to sleep when the stop of its container fails or never answers but the container ended", async () => {
    for (const way of ["hangs", "fails"] as const) {
      const { id, sessionId, box } = await agent();
      await send(id, sessionId, "hello");
      await until(async () => (await said(id, sessionId)).includes("echo: hello"));
      box.destroyWay = way;
      const stopped = await call("ada", "POST", `/api/agents/${id}/stop`);
      expect(stopped.status).toBe(200);
      expect((await call("ada", "GET", `/api/agents/${id}`)).body).toMatchObject({ state: "stopped", asleep: true });
      box.destroyWay = "normal";
      await send(id, sessionId, "again");
      await until(async () => (await said(id, sessionId)).includes("echo: again"));
    }
  });

  it("stays awake and says so when its container cannot be stopped, and sleeps once it can", async () => {
    const { id, sessionId, box } = await agent();
    await send(id, sessionId, "hello");
    await until(async () => (await said(id, sessionId)).includes("echo: hello"));
    box.destroyWay = "stuck";
    const refused = await call("ada", "POST", `/api/agents/${id}/stop`);
    expect(refused.status).toBeGreaterThanOrEqual(500);
    expect(box.running).toBe(true);
    expect((await call("ada", "GET", `/api/agents/${id}`)).body.state).toBe("running");
    box.destroyWay = "normal";
    // The idle time of one second puts it to sleep on a later look.
    await asleep(id);
    expect(box.running).toBe(false);
  });

  it("corrects a \"stopping\" left behind by an object that was put away part way, once it is started afresh", async () => {
    const { id, sessionId } = await agent();
    await send(id, sessionId, "hello");
    await until(async () => (await said(id, sessionId)).includes("echo: hello"));
    await asleep(id);
    const object = env.AGENTS.get(env.AGENTS.idFromName(id));
    await runInDurableObject(object, (instance) => (instance as unknown as { store: { setState(id: string, state: string): void } }).store.setState(id, "stopping"));
    expect((await call("ada", "GET", `/api/agents/${id}`)).body.state).toBe("stopping");
    await runInDurableObject(object, (_instance, state) => state.abort("Put away, as on a release.")).catch(() => undefined);
    await until(async () => (await call("ada", "GET", `/api/agents/${id}`)).body.state === "stopped");
  });

  it("wakes from a snapshot between releases of the image, only right after the sleep it was taken at, and from its saves otherwise", async () => {
    const { id, sessionId, box } = await agent();
    await send(id, sessionId, "write a.txt one");
    await until(async () => (await said(id, sessionId)).includes("wrote a.txt"));
    await asleep(id);
    await send(id, sessionId, "hello again");
    await until(async () => (await said(id, sessionId)).includes("echo: hello again"));
    expect(box.starts.at(-1)!.snapshot).not.toBeNull();
    expect(box.disk.project.get("a.txt")).toBe("one");
    await asleep(id);
    // A death with no warning: the snapshot of the last sleep is older than the timed save, so it is not used.
    await send(id, sessionId, "write b.txt two");
    await until(async () => (await said(id, sessionId)).includes("wrote b.txt"));
    // A timed save named after b.txt was written holds it. Until 2026-12-06 any save of the last 2 seconds was
    // taken, which could be one made just before the write, and the test failed now and then on GitHub.
    const written = Date.now();
    await until(() => box.saved.some((name) => name.startsWith("project-light-") && Number(name.split("-").pop()) > written));
    await env.AGENTS.get(env.AGENTS.idFromName(id)).kill();
    await until(async () => (await call("ada", "GET", `/api/agents/${id}`)).body.state === "stopped");
    await send(id, sessionId, "after the death");
    await until(async () => (await said(id, sessionId)).includes("echo: after the death"));
    expect(box.starts.at(-1)!.snapshot ?? null).toBeNull();
    expect(box.disk.project.get("b.txt")).toBe("two");
    await asleep(id);
    // A new image is released: the old snapshot would bring back the old image, so the agent wakes from its saves.
    agentSettings.imageVersion = "v2";
    box.image = "v2";
    await send(id, sessionId, "after the release");
    await until(async () => (await said(id, sessionId)).includes("echo: after the release"));
    expect(box.starts.at(-1)!.snapshot ?? null).toBeNull();
    expect(box.disk.project.get("a.txt")).toBe("one");
  });

  it("connects to its container again after the object is started afresh, and takes the events it missed", async () => {
    const { id, sessionId, box } = await agent();
    agentSettings.idleMs = 60_000;
    await send(id, sessionId, "slow manual");
    await until(async () => (await call("ada", "GET", `/api/agents/${id}`)).body.activity === "busy");
    // The object is put away while its container goes on working, as on a release of the Worker.
    await runInDurableObject(env.AGENTS.get(env.AGENTS.idFromName(id)), (_instance, state) => state.abort("Put away, as on a release.")).catch(() => undefined);
    await until(() => box.runner?.release);
    box.runner!.release!();
    expect(box.running).toBe(true);
    expect(await until(async () => (await said(id, sessionId)).includes("done slowly"))).toBe(true);
    const seqs = ((await call("ada", "GET", `/api/agents/${id}/events`)).body as { seq: number }[]).map((each) => each.seq);
    expect(seqs).toEqual(seqs.map((_each, at) => at + 1));
    // Until 2026-11-23 the put-away object still waited for the container's end, and when the container stopped
    // it read its own storage from inside the new object, which the runtime refused as I/O "on behalf of a
    // different Durable Object". It went unhandled, failing the run now and then in a later test, after the agent
    // slept by itself. Put to sleep here, the agent's container stops while this test still runs.
    expect((await call("ada", "POST", `/api/agents/${id}/stop`)).body.asleep).toBe(true);
    expect(box.running).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 500));
  });

  it("ends a reply left going by a container that stopped where nobody saw it, so Sleep, Stop and Send now work again", async () => {
    const events = async (id: string, sessionId: string) =>
      ((await call("ada", "GET", `/api/agents/${id}/events?session=${sessionId}&limit=2000`)).body as { event: { type: string; message?: string } }[]).map((each) => each.event);
    // Sleep: until 9 December 2026 it answered at once and the conversation stayed "working" for good.
    {
      const { id, sessionId, box } = await agent();
      agentSettings.idleMs = 60_000;
      // A first reply that ended saved the harness's record of the conversation, so it can be picked up after a wake.
      await send(id, sessionId, "hello");
      await until(async () => (await said(id, sessionId)).includes("echo: hello"));
      await send(id, sessionId, "slow manual");
      await until(async () => (await call("ada", "GET", `/api/agents/${id}`)).body.activity === "busy");
      box.vanish();
      expect((await call("ada", "POST", `/api/agents/${id}/stop`)).status).toBe(200);
      expect((await call("ada", "GET", `/api/agents/${id}`)).body).toMatchObject({ state: "stopped", asleep: true });
      expect((await call("ada", "GET", `/api/agents/${id}`)).body.activity).not.toBe("busy");
      expect((await events(id, sessionId)).filter((each) => each.type === "error").at(-1)?.message).toMatch(/container stopped while it was working/);
      await send(id, sessionId, "after sleep");
      await until(async () => (await said(id, sessionId)).includes("echo: after sleep"));
    }
    // Send now: the message was kept and waited for the end of a reply that never came.
    {
      const { id, sessionId, box } = await agent();
      agentSettings.idleMs = 60_000;
      // A first reply that ended saved the harness's record of the conversation, so it can be picked up after a wake.
      await send(id, sessionId, "hello");
      await until(async () => (await said(id, sessionId)).includes("echo: hello"));
      await send(id, sessionId, "slow manual");
      await until(async () => (await call("ada", "GET", `/api/agents/${id}`)).body.activity === "busy");
      box.vanish();
      const steered = await call("ada", "POST", `/api/agents/${id}/sessions/${sessionId}/steer`, { text: "are you there" });
      expect(steered.body.outcome).toBe("sent");
      await until(async () => (await said(id, sessionId)).includes("echo: are you there"));
    }
    // Stop: with no container, there was nothing to stop the reply, so it stayed going.
    {
      const { id, sessionId, box } = await agent();
      agentSettings.idleMs = 60_000;
      // A first reply that ended saved the harness's record of the conversation, so it can be picked up after a wake.
      await send(id, sessionId, "hello");
      await until(async () => (await said(id, sessionId)).includes("echo: hello"));
      await send(id, sessionId, "slow manual");
      await until(async () => (await call("ada", "GET", `/api/agents/${id}`)).body.activity === "busy");
      box.vanish();
      expect((await call("ada", "POST", `/api/agents/${id}/sessions/${sessionId}/cancel`)).status).toBe(200);
      await until(async () => (await call("ada", "GET", `/api/agents/${id}`)).body.activity !== "busy");
      expect((await events(id, sessionId)).at(-1)).toMatchObject({ type: "turn.end", reason: "cancelled" });
    }
    // Wake up, or a terminal: the new container ran, and the old reply still showed as going.
    {
      const { id, sessionId, box } = await agent();
      agentSettings.idleMs = 60_000;
      await send(id, sessionId, "slow manual");
      await until(async () => (await call("ada", "GET", `/api/agents/${id}`)).body.activity === "busy");
      box.vanish();
      expect((await call("ada", "POST", `/api/agents/${id}/start`)).status).toBe(200);
      expect(box.running).toBe(true);
      expect((await call("ada", "GET", `/api/agents/${id}`)).body.activity).not.toBe("busy");
      expect((await call("ada", "POST", `/api/agents/${id}/stop`)).body.asleep).toBe(true);
    }
  });

  it("ends such a reply by itself when its object is started again and finds the container gone", async () => {
    const { id, sessionId, box } = await agent();
    agentSettings.idleMs = 60_000;
    await send(id, sessionId, "hello");
    await until(async () => (await said(id, sessionId)).includes("echo: hello"));
    await send(id, sessionId, "slow manual");
    await until(async () => (await call("ada", "GET", `/api/agents/${id}`)).body.activity === "busy");
    box.vanish();
    await runInDurableObject(env.AGENTS.get(env.AGENTS.idFromName(id)), (_instance, state) => state.abort("Reset, as Cloudflare did.")).catch(() => undefined);
    await until(async () => (await call("ada", "GET", `/api/agents/${id}`)).body.activity !== "busy");
    expect((await call("ada", "GET", `/api/agents/${id}`)).body.state).toBe("stopped");
  });

  it("puts to sleep a container that stops answering, instead of waiting on it for good", async () => {
    const { id, sessionId, box } = await agent();
    await send(id, sessionId, "hello");
    await until(async () => (await said(id, sessionId)).includes("echo: hello"));
    box.hangCalls = true;
    // Its looks give up on each call after a second, and its saves too, so the sleep ends the container after three tries.
    await until(async () => (await call("ada", "GET", `/api/agents/${id}`)).body.asleep === true, 30_000);
    expect(box.running).toBe(false);
    box.hangCalls = false;
    await send(id, sessionId, "after it stopped answering");
    await until(async () => (await said(id, sessionId)).includes("echo: after it stopped answering"));
  }, 45_000);

  it("runs an agent kept at \"small\" at the starting size, standard-1, from its next wake", async () => {
    const { id, sessionId, box } = await agent();
    await asleep(id);
    // An agent made before 9 December 2026 started at "small", with 1 GiB.
    await runInDurableObject(env.AGENTS.get(env.AGENTS.idFromName(id)), (_instance, state) => state.storage.kv.put("agent.size", "small"));
    expect((await call("ada", "GET", `/api/agents/${id}`)).body.size).toBe("standard-1");
    await send(id, sessionId, "hello");
    await until(async () => (await said(id, sessionId)).includes("echo: hello"));
    expect(box.size).toBe("standard-1");
  });

  it("moves up a size when its memory stays full, though no program was killed, and tells the agent in the reply that was going", async () => {
    const { id, sessionId, box } = await agent();
    agentSettings.idleMs = 60_000;
    await send(id, sessionId, "hello");
    await until(async () => (await said(id, sessionId)).includes("echo: hello"));
    await send(id, sessionId, "slow manual");
    await until(async () => (await call("ada", "GET", `/api/agents/${id}`)).body.activity === "busy");
    // The programs hold nine tenths of the memory, and the reply never ends by itself.
    box.programsBytes = 0.9 * 4 * 2 ** 30;
    await until(() => box.running && box.size === "standard-2", 15_000);
    await until(async () => (await said(id, sessionId)).some((each) => /^echo: Your container's memory stayed full/.test(each)));
    expect((await call("ada", "GET", `/api/agents/${id}`)).body).toMatchObject({ state: "running", size: "standard-2" });
  }, 30_000);

  it("moves up a size when its memory was full and it then stopped answering", async () => {
    const { id, sessionId, box } = await agent();
    agentSettings.idleMs = 60_000;
    await send(id, sessionId, "hello");
    await until(async () => (await said(id, sessionId)).includes("echo: hello"));
    // Full, but for less than the memory time, then silent: as the production agent of 9 December 2026.
    box.programsBytes = 0.9 * 4 * 2 ** 30;
    await new Promise((resolve) => setTimeout(resolve, 300));
    box.hangCalls = true;
    await until(() => box.running && box.size === "standard-2", 30_000);
    // Its files could not be saved from a container that did not answer, so a new conversation carries on.
    const fresh = await call("ada", "POST", `/api/agents/${id}/sessions`);
    expect(fresh.status).toBe(201);
    await send(id, fresh.body.id, "after the move");
    await until(async () => (await said(id, fresh.body.id)).includes("echo: after the move"));
    expect(sessionId).not.toBe(fresh.body.id);
  }, 45_000);

  it("is deleted with its saves, and leaves the workspace's lists", async () => {
    const { id, groupId, sessionId } = await agent();
    await send(id, sessionId, "hello");
    await until(async () => (await said(id, sessionId)).includes("echo: hello"));
    expect((await call("ada", "DELETE", `/api/agents/${id}`)).status).toBe(204);
    expect((await call("ada", "GET", `/api/agents/${id}`)).status).toBe(404);
    expect(await new AgentSaves(env.FILES, id).list()).toEqual([]);
    expect(await membersOf(groupId)).not.toContain(id);
  });

  it("counts every awake container of the deployment in one place, and refuses one past the ceiling", async () => {
    const count = env.CONTAINER_COUNT.get(env.CONTAINER_COUNT.idFromName("ceiling-test"));
    // Agents whose containers run: when the count is full it asks each counted agent, and keeps those that run.
    for (const each of ["ag_a", "ag_b", "ag_c"]) StandInBox.for(env.AGENTS.idFromName(each).toString(), env.FILES).running = true;
    expect(await count.take("ag_a", 2)).toEqual({ allowed: true, running: 1 });
    expect(await count.take("ag_a", 2)).toEqual({ allowed: true, running: 1 });
    expect(await count.take("ag_b", 2)).toEqual({ allowed: true, running: 2 });
    expect(await count.take("ag_c", 2)).toEqual({ allowed: false, running: 2 });
    await count.give("ag_a");
    expect(await count.take("ag_c", 2)).toEqual({ allowed: true, running: 2 });
    // The deployment's own count holds every agent awake in these tests, and each that slept has left it.
    const { id } = await agent();
    const all = env.CONTAINER_COUNT.get(env.CONTAINER_COUNT.idFromName("all"));
    expect(await all.awake()).toContain(id);
    await env.AGENTS.get(env.AGENTS.idFromName(id)).sleepNow();
    expect(await all.awake()).not.toContain(id);
  });

  it("gives back its place in the counts when it finds that its container stopped while nobody watched", async () => {
    const { id, groupId, box } = await agent();
    const all = env.CONTAINER_COUNT.get(env.CONTAINER_COUNT.idFromName("all"));
    const workspace = env.WORKSPACES.get(env.WORKSPACES.idFromName(groupId));
    const object = env.AGENTS.get(env.AGENTS.idFromName(id));
    expect(await all.awake()).toContain(id);
    // A running container keeps its place.
    await object.giveBackPlace();
    expect(await all.awake()).toContain(id);
    // The container stopped while the agent's object was gone, as during a release, so nobody gave its place back.
    // An object started again calls this when it finds its container stopped (evicting the object here hangs the
    // test runtime, which keeps the stand-in container's link open, so the call is made directly).
    box.running = false;
    await object.giveBackPlace();
    expect(await all.awake()).not.toContain(id);
    expect(await workspace.containersRunning()).not.toContain(id);
  });

  it("offers the harness's model, effort and mode, keeps an Owner's choice across sleep, and refuses a Member", async () => {
    const { id, groupId, sessionId } = await agent();
    // Until 2026-11-21 a cloud agent listed no options, so the dashboard offered no model, effort or mode.
    const options = (await call("ada", "GET", `/api/agents/${id}`)).body.options as { id: string; value: string; choices: { value: string }[] }[];
    expect(options.map((each) => each.id)).toEqual(["mode", "model", "effort"]);
    expect(options.find((each) => each.id === "model")!.value).toBe("claude-sonnet-5-5");

    const chosen = await call("ada", "PUT", `/api/agents/${id}/options/model`, { value: "claude-opus-5-5" });
    expect(chosen.status).toBe(200);
    expect(chosen.body.options.find((each: { id: string }) => each.id === "model").value).toBe("claude-opus-5-5");
    expect((await call("ada", "PUT", `/api/agents/${id}/options/model`, { value: "no-such-model" })).status).toBe(400);

    // A sleeping agent is not woken for a choice; it is kept, and every conversation opened afterwards uses both.
    expect((await call("ada", "POST", `/api/agents/${id}/stop`)).body.asleep).toBe(true);
    expect((await call("ada", "PUT", `/api/agents/${id}/options/effort`, { value: "high" })).body.asleep).toBe(true);
    expect((await call("ada", "POST", `/api/agents/${id}/sessions`)).status).toBe(201);
    const after = (await call("ada", "GET", `/api/agents/${id}`)).body.options as { id: string; value: string }[];
    expect(Object.fromEntries(after.map((each) => [each.id, each.value]))).toMatchObject({ model: "claude-opus-5-5", effort: "high" });

    // Only an Owner changes an agent; a Member is told so.
    await call("ada", "POST", `/api/groups/${groupId}/invitations`, { email: "bo@example.com", role: "member" });
    await call("bo", "GET", "/api/me");
    const refused = await call("bo", "PUT", `/api/agents/${id}/options/effort`, { value: "high" });
    expect(refused.status).toBe(403);
    expect(refused.body.error).toMatch(/Only an Owner/);
  });
  it("sends its chat over the workspace's connection to a dashboard that follows it, in order, and to no other", async () => {
    agentSettings.idleMs = 60_000;
    const { id, groupId, sessionId } = await agent();
    const open = async () => {
      const opened = await worker.fetch(`https://catervas.test/api/groups/${groupId}/stream`, { headers: { [STAND_IN_HEADER]: "ada", upgrade: "websocket" } });
      const socket = opened.webSocket!;
      socket.accept();
      const heard: { type: string; agentId?: string; seq?: number; from?: number; event?: { type: string; role?: string; text?: string } }[] = [];
      socket.addEventListener("message", (message) => {
        if (message.data !== "pong") heard.push(JSON.parse(message.data as string));
      });
      return { socket, heard };
    };
    const follower = await open();
    const other = await open();
    follower.socket.send(JSON.stringify({ type: "subscribe", agentId: id }));
    const subscribed = await until(() => follower.heard.find((each) => each.type === "subscribed"));
    // The number of the last event kept: what came before it is the dashboard's to read once.
    const kept = (await call("ada", "GET", `/api/agents/${id}/events?limit=2000`)).body as { seq: number }[];
    expect(subscribed.from).toBe(kept.at(-1)?.seq ?? 0);

    await send(id, sessionId, "hello");
    const live = () => follower.heard.filter((each) => each.type === "event" && each.agentId === id);
    await until(() => live().some((each) => each.event?.role === "assistant" && each.event.text === "echo: hello"));
    await until(() => live().some((each) => each.event?.type === "turn.end"));
    // Every event after the number given came over the connection, once each and in order.
    const all = (await call("ada", "GET", `/api/agents/${id}/events?after=${subscribed.from}&limit=2000`)).body as { seq: number }[];
    expect(live().map((each) => each.seq)).toEqual(all.map((each) => each.seq));
    // The dashboard that does not follow the agent hears that it changed, but none of its chat.
    expect(other.heard.some((each) => each.type === "agent")).toBe(true);
    expect(other.heard.some((each) => each.type === "event")).toBe(false);

    // Nothing is left on its way when the test ends: wait until nothing more comes, then close both.
    let count = -1;
    await until(async () => {
      const now = follower.heard.length + other.heard.length;
      const quiet = now === count;
      count = now;
      await new Promise((resolve) => setTimeout(resolve, 300));
      return quiet && follower.heard.length + other.heard.length === now;
    });
    for (const { socket } of [follower, other]) {
      const closed = new Promise((resolve) => socket.addEventListener("close", resolve));
      socket.close(1000, "Done.");
      await closed;
    }
    const workspaceStub = env.WORKSPACES.get(env.WORKSPACES.idFromName(groupId));
    await until(() => runInDurableObject(workspaceStub, (_instance, state) => state.getWebSockets().length === 0));
    // With nobody following, the agent's next events go nowhere, and the agent stops sending them.
    await send(id, sessionId, "after");
    await until(async () => (await said(id, sessionId)).includes("echo: after"));
    await until(() => runInDurableObject(env.AGENTS.get(env.AGENTS.idFromName(id)), (_instance, state) => state.storage.kv.get("agent.watched") === undefined));
  });

  it("tells open dashboards the model, effort and mode as soon as a conversation opens, and at once when an Owner changes one", async () => {
    // The agent sleeps only when the test puts it to sleep, not by itself between two calls.
    agentSettings.idleMs = 60_000;
    const group = await call("ada", "POST", "/api/groups", { name: `Agents ${++made}` });
    const id = (await call("ada", "POST", "/api/agents", { name: "Ann", harness: { id: "claude-code" }, groupId: group.body.id })).body.id as string;
    // Before its first conversation, a sleeping agent's program has listed nothing, so there is nothing to show.
    expect((await call("ada", "GET", `/api/agents/${id}`)).body.options).toEqual([]);
    // Ada's dashboard is open on the workspace, as in the browser.
    const opened = await worker.fetch(`https://catervas.test/api/groups/${group.body.id}/stream`, { headers: { [STAND_IN_HEADER]: "ada", upgrade: "websocket" } });
    const socket = opened.webSocket!;
    socket.accept();
    const heard: { type: string; agent?: { id: string; options: { id: string; value: string }[] } }[] = [];
    socket.addEventListener("message", (message) => heard.push(JSON.parse(message.data as string)));
    const shown = (option: string) => {
      const last = heard.filter((each) => each.type === "agent" && each.agent?.id === id).at(-1);
      return last?.agent?.options.find((each) => each.id === option)?.value;
    };

    // Until 2026-11-21 the dashboard heard of the choices only once a reply began, so none showed under the box.
    expect((await call("ada", "POST", `/api/agents/${id}/sessions`)).status).toBe(201);
    expect(await until(() => shown("model"))).toBe("claude-sonnet-5-5");

    // And a choice snapped back to the old one on the screen, because the dashboard was not told of it.
    expect((await call("ada", "PUT", `/api/agents/${id}/options/model`, { value: "claude-opus-5-5" })).status).toBe(200);
    expect(await until(() => shown("model") === "claude-opus-5-5")).toBe(true);
    // The choice reached the agent program in the open conversation, which is what is shown.
    expect(boxOf(id).optionsSet).toContainEqual({ configId: "model", value: "claude-opus-5-5" });
    expect((await call("ada", "PUT", `/api/agents/${id}/options/effort`, { value: "high" })).status).toBe(200);
    expect(await until(() => shown("effort") === "high")).toBe(true);
    expect((await call("ada", "PUT", `/api/agents/${id}/options/mode`, { value: "plan" })).status).toBe(200);
    expect(await until(() => shown("mode") === "plan")).toBe(true);

    // Asleep, the choice is shown at once and kept; on waking, the program opens with all three, and says so.
    expect((await call("ada", "POST", `/api/agents/${id}/stop`)).body.asleep).toBe(true);
    expect((await call("ada", "PUT", `/api/agents/${id}/options/effort`, { value: "low" })).status).toBe(200);
    expect(await until(() => shown("effort") === "low")).toBe(true);
    expect((await call("ada", "POST", `/api/agents/${id}/sessions`)).status).toBe(201);
    expect(boxOf(id).openedWith.at(-1)).toMatchObject({ model: "claude-opus-5-5", effort: "low", mode: "plan" });
    const after = (await call("ada", "GET", `/api/agents/${id}`)).body.options as { id: string; value: string }[];
    expect(Object.fromEntries(after.map((each) => [each.id, each.value]))).toEqual({ mode: "plan", model: "claude-opus-5-5", effort: "low" });
    // Nothing is left on its way when the test ends: the agent sleeps, the dashboard hears it, and then it closes.
    const asleepHeard = () => heard.filter((each) => each.type === "agent" && each.agent?.id === id).at(-1) as { agent?: { asleep?: boolean } } | undefined;
    expect((await call("ada", "POST", `/api/agents/${id}/stop`)).body.asleep).toBe(true);
    await until(() => asleepHeard()?.agent?.asleep === true);
    // The agent's object still tells the workspace of its sleep after the call has answered, and the workspace
    // passes that on to this socket. A message that reached the socket after the test had ended was handled
    // outside the test's own context, which the Workers runtime refused as I/O "on behalf of a different Durable
    // Object" (seen now and then in full runs, 22 November). So the test waits until nothing more comes, closes,
    // and waits until the workspace's object has let the socket go.
    let count = -1;
    await until(async () => {
      const now = heard.length;
      const quiet = now === count;
      count = now;
      await new Promise((resolve) => setTimeout(resolve, 300));
      return quiet && heard.length === now;
    });
    const closed = new Promise((resolve) => socket.addEventListener("close", resolve));
    socket.close(1000, "Done.");
    await closed;
    const workspaceStub = env.WORKSPACES.get(env.WORKSPACES.idFromName(group.body.id));
    await until(() => runInDurableObject(workspaceStub, (_instance, state) => state.getWebSockets().length === 0));
  });

  it("offers a new agent the choices another agent of its workspace learnt, and opens its first conversation with the one picked", async () => {
    agentSettings.idleMs = 60_000;
    const group = await call("ada", "POST", "/api/groups", { name: `Agents ${++made}` });
    const make = async (name: string) => (await call("ada", "POST", "/api/agents", { name, harness: { id: "claude-code" }, groupId: group.body.id })).body.id as string;
    const first = await make("First");
    // While no agent of the workspace has woken, nothing is known to choose from, and a pick says what to do.
    const early = await call("ada", "PUT", `/api/agents/${first}/options/model`, { value: "claude-opus-5-5" });
    expect(early.status).toBe(409);
    expect(early.body.error).toMatch(/Send First a message/);

    expect((await call("ada", "POST", `/api/agents/${first}/sessions`)).status).toBe(201);
    // A workspace holds one agent to talk to, so First is set to only run jobs before the new agent is made.
    expect((await call("ada", "PATCH", `/api/agents/${first}`, { jobsOnly: true })).status).toBe(200);
    const fresh = await make("Fresh");
    // Until 2026-11-21 an agent that had never woken refused every pick ("That choice is not one this agent's
    // program offers"), so its first reply always used the program's own model.
    const before = (await call("ada", "GET", `/api/agents/${fresh}`)).body;
    expect(before.asleep).toBe(true);
    const values = (options: { id: string; value: string }[]) => Object.fromEntries(options.map((each) => [each.id, each.value]));
    // The program's own model; the effort the tests' deployment starts every agent at (AGENT_EFFORT=low), which is
    // shown as in force since 2026-11-22; and the asking mode ("ask" in the stand-in), which Catervas opens every
    // agent that asks first with.
    expect(values(before.options)).toEqual({ mode: "ask", model: "claude-sonnet-5-5", effort: "low" });

    const picked = await call("ada", "PUT", `/api/agents/${fresh}/options/model`, { value: "claude-opus-5-5" });
    expect(picked.status).toBe(200);
    expect(picked.body.asleep).toBe(true);
    expect((await call("ada", "PUT", `/api/agents/${fresh}/options/effort`, { value: "low" })).body.asleep).toBe(true);
    expect(values((await call("ada", "GET", `/api/agents/${fresh}`)).body.options)).toMatchObject({ model: "claude-opus-5-5", effort: "low" });
    expect((await call("ada", "PUT", `/api/agents/${fresh}/options/model`, { value: "no-such-model" })).status).toBe(400);

    expect((await call("ada", "POST", `/api/agents/${fresh}/sessions`)).status).toBe(201);
    expect(boxOf(fresh).openedWith.at(-1)).toMatchObject({ model: "claude-opus-5-5", effort: "low" });
    // The first agent's own choices are its own: the new agent's picks did not change them. Its effort is the
    // deployment's, which it really runs at.
    expect(values((await call("ada", "GET", `/api/agents/${first}`)).body.options)).toMatchObject({ model: "claude-sonnet-5-5", effort: "low" });
  });

  it("offers only the models the workspace's model key can use, and offers them all when the provider cannot be asked", async () => {
    // The agent sleeps only when the test puts it to sleep, not by itself between two calls.
    agentSettings.idleMs = 60_000;
    const group = await call("ada", "POST", "/api/groups", { name: `Agents ${++made}` });
    const key = `sk-ant-api03-a-key-that-can-use-sonnet-only-${made}-0000000000`;
    expect((await call("ada", "PUT", `/api/groups/${group.body.id}/model-key`, { key })).status).toBe(200);
    services.models[key] = ["claude-sonnet-5-5", "claude-haiku-5-5"];
    const id = (await call("ada", "POST", "/api/agents", { name: "Ann", harness: { id: "claude-code" }, groupId: group.body.id })).body.id as string;
    expect((await call("ada", "POST", `/api/agents/${id}/sessions`)).status).toBe(201);
    const model = () => call("ada", "GET", `/api/agents/${id}`).then((got) => (got.body.options as { id: string; choices: { value: string }[] }[]).find((each) => each.id === "model")!);
    expect((await model()).choices.map((each) => each.value)).toEqual(["claude-sonnet-5-5"]);
    // The provider was asked with the workspace's own key, from outside the container.
    expect(services.modelKeysAsked).toContain(key);
    // A model the key cannot use cannot be chosen either.
    expect((await call("ada", "PUT", `/api/agents/${id}/options/model`, { value: "claude-opus-5-5" })).status).toBe(400);

    // With a key the provider does not answer for, nothing is taken away.
    const other = await call("ada", "POST", "/api/groups", { name: `Agents ${++made}` });
    await call("ada", "PUT", `/api/groups/${other.body.id}/model-key`, { key: `sk-ant-api03-a-key-the-provider-refuses-${made}-000000000` });
    const second = (await call("ada", "POST", "/api/agents", { name: "Bea", harness: { id: "claude-code" }, groupId: other.body.id })).body.id as string;
    expect((await call("ada", "POST", `/api/agents/${second}/sessions`)).status).toBe(201);
    const all = (await call("ada", "GET", `/api/agents/${second}`)).body.options.find((each: { id: string }) => each.id === "model");
    expect(all.choices.map((each: { value: string }) => each.value)).toEqual(["claude-sonnet-5-5", "claude-opus-5-5"]);
  });

  it("lists the agents from the views their workspace keeps, in one call to the workspace, and reads an agent it lacks once", async () => {
    const { id, groupId } = await agent();
    const workspace = env.WORKSPACES.get(env.WORKSPACES.idFromName(groupId));
    // The agent told its workspace how it stands, and the list is that view, as the agent's own object gives it.
    const own = (await call("ada", "GET", `/api/agents/${id}`)).body;
    const listed = (await call("ada", "GET", "/api/agents")).body.find((each: { id: string }) => each.id === id);
    expect(listed).toMatchObject({ id, name: own.name, state: own.state, asleep: own.asleep });
    expect((await workspace.agentViews())!.map((view) => view.id)).toContain(id);
    // An agent whose view the workspace does not hold, as one made before the views were kept, is read itself,
    // and its workspace keeps the view from then on.
    await runInDurableObject(workspace, async (_instance, state) => state.storage.kv.delete(`catervas.agent-view:${id}`));
    expect((await workspace.agentViews())!.map((view) => view.id)).not.toContain(id);
    expect((await call("ada", "GET", "/api/agents")).body.map((each: { id: string }) => each.id)).toContain(id);
    expect((await workspace.agentViews())!.map((view) => view.id)).toContain(id);
  });

  it("saves an Owner's changes to the agent's settings, refuses a name taken in the workspace and what the cloud decides, and refuses a Member", async () => {
    const { id, groupId } = await agent();
    // Until 2026-11-21 the cloud had no way to save an agent's settings: every save answered "There is nothing at this address".
    const saved = await call("ada", "PATCH", `/api/agents/${id}`, { name: "Annie", approvals: "auto-all" });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ name: "Annie", approvals: "auto-all" });
    expect((await call("ada", "GET", "/api/agents")).body.find((each: { id: string }) => each.id === id)).toMatchObject({ name: "Annie" });
    // Since 2026-11-22 the agent's instructions file is listed, so its Details show it (test/ecosystems.test.ts).
    expect((await call("ada", "GET", `/api/agents/${id}/files`)).body).toEqual([expect.objectContaining({ id: "instructions" })]);

    // A second agent in the same workspace, here one that only runs jobs.
    const other = await call("ada", "POST", "/api/agents", { name: "Ben", harness: { id: "claude-code" }, groupId, jobsOnly: true });
    expect(other.status).toBe(201);
    const clash = await call("ada", "PATCH", `/api/agents/${other.body.id}`, { name: "Annie" });
    expect(clash.status).toBe(409);
    expect(clash.body.error).toMatch(/already in this workspace/);
    const cloudDecides = await call("ada", "PATCH", `/api/agents/${id}`, { limits: { memory: "8g" } });
    expect(cloudDecides.status).toBe(400);
    expect(cloudDecides.body.error).toMatch(/sizes an agent's computer by itself/);

    await call("ada", "POST", `/api/groups/${groupId}/invitations`, { email: "bo@example.com", role: "member" });
    await call("bo", "GET", "/api/me");
    const member = await call("bo", "PATCH", `/api/agents/${id}`, { name: "Bob's now" });
    expect(member.status).toBe(403);
    expect(member.body.error).toMatch(/Only an Owner/);
  });

  it("opens an agent's conversations in the harness's asking mode when it is set to ask, and not when it acts by itself", async () => {
    const group = await call("ada", "POST", "/api/groups", { name: `Modes ${++made}` });
    const free = await call("ada", "POST", "/api/agents", { name: "Free", harness: { id: "claude-code" }, groupId: group.body.id, approvals: "auto-all" });
    const session = await call("ada", "POST", `/api/agents/${free.body.id}/sessions`);
    await send(free.body.id, session.body.id, "ask free.md");
    await until(async () => (await said(free.body.id, session.body.id)).includes("wrote free.md"));
    expect((await call("ada", "GET", `/api/agents/${free.body.id}`)).body.pendingPermissions).toEqual([]);
    expect(boxOf(free.body.id).disk.project.get("free.md")).toBe("written without asking");
  });

});

/*
 * Card kcard_63d1d7a386: a waking refused for a cap showed a refusal in the chat and dropped the message, so the
 * person had to send it again. Now the message waits, the chat says so once, and the agent wakes by itself when a
 * place frees: told by the count that refused it, or at its own next try when a place freed with nobody told.
 */
describe("an agent that a cap keeps asleep", () => {
  /** An asleep agent alone in its workspace, whose one place is taken by another agent's running container. */
  async function crowded() {
    const made = await agent();
    const object = env.AGENTS.get(env.AGENTS.idFromName(made.id));
    await object.sleepNow();
    await asleep(made.id);
    const workspace = env.WORKSPACES.get(env.WORKSPACES.idFromName(made.groupId));
    workspaceCaps.workspace = 1;
    const filler = `filler-${made.id}`;
    StandInBox.for(env.AGENTS.idFromName(filler).toString(), env.FILES).running = true;
    expect(await workspace.mayWake(filler)).toEqual({ allowed: true });
    return { ...made, object, workspace, filler };
  }

  /** The error lines of a conversation, in order. */
  async function errors(id: string, sessionId: string): Promise<string[]> {
    const events = (await call("ada", "GET", `/api/agents/${id}/events?session=${sessionId}&limit=2000`)).body as { event: { type: string; message?: string } }[];
    return events.filter((each) => each.event.type === "error").map((each) => each.event.message!);
  }

  it("keeps the messages, says once that it waits, and answers them when a place frees", async () => {
    const { id, sessionId, workspace, filler } = await crowded();
    await send(id, sessionId, "hello");
    await until(async () => (await errors(id, sessionId)).length > 0);
    await send(id, sessionId, "again");
    await new Promise((resolve) => setTimeout(resolve, 300));
    const lines = await errors(id, sessionId);
    expect(lines).toEqual(["This workspace already has 1 agents awake, which is as many as it may have at once. Your message waits, and the agent wakes by itself to answer it when a place frees."]);
    expect((await call("ada", "GET", `/api/agents/${id}`)).body.asleep).toBe(true);
    expect(await workspace.containersWaiting()).toEqual([id]);
    // The other agent goes to sleep: its place is free, and the waiting agent is told and answers both messages.
    await workspace.containerSlept(filler);
    await until(async () => {
      const replies = await said(id, sessionId);
      return replies.includes("echo: hello") && replies.includes("echo: again");
    });
    expect(await errors(id, sessionId)).toHaveLength(1);
    expect(await workspace.containersWaiting()).toEqual([]);
    expect(await workspace.containersRunning()).toEqual([id]);
  });

  it("tries again by itself when a place frees with nobody told, as when a container stopped unseen", async () => {
    agentSettings.waitRetryMs = 300;
    const { id, sessionId, workspace, filler } = await crowded();
    await send(id, sessionId, "hello");
    await until(async () => (await errors(id, sessionId)).length > 0);
    // The other agent's container stops without telling the workspace, so its place is freed only when counted again.
    StandInBox.for(env.AGENTS.idFromName(filler).toString(), env.FILES).running = false;
    await until(async () => (await said(id, sessionId)).includes("echo: hello"));
    expect(await workspace.containersWaiting()).toEqual([]);
  });

  it("stops waiting when its message is taken back, and stays asleep when a place frees", async () => {
    const { id, sessionId, workspace, filler } = await crowded();
    await send(id, sessionId, "hello");
    await until(async () => (await errors(id, sessionId)).length > 0);
    expect((await call("ada", "POST", `/api/agents/${id}/sessions/${sessionId}/cancel`)).status).toBeLessThan(300);
    await until(async () => (await workspace.containersWaiting()).length === 0);
    await workspace.containerSlept(filler);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect((await call("ada", "GET", `/api/agents/${id}`)).body.asleep).toBe(true);
    expect(await said(id, sessionId)).not.toContain("echo: hello");
  });

  it("stops waiting for a message taken back after its own tries, which do not count as Catervas wanting it awake", async () => {
    agentSettings.waitRetryMs = 150;
    const { id, sessionId, workspace, filler } = await crowded();
    await send(id, sessionId, "hello");
    await until(async () => (await errors(id, sessionId)).length > 0);
    // Let it try again by itself a few times while the place is still taken.
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect((await call("ada", "POST", `/api/agents/${id}/sessions/${sessionId}/cancel`)).status).toBeLessThan(300);
    await until(async () => (await workspace.containersWaiting()).length === 0);
    await workspace.containerSlept(filler);
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect((await call("ada", "GET", `/api/agents/${id}`)).body.asleep).toBe(true);
  });

  it("waits for a place in the whole cloud, and wakes when the count of the cloud frees one", async () => {
    const { id, sessionId } = await agent();
    await env.AGENTS.get(env.AGENTS.idFromName(id)).sleepNow();
    await asleep(id);
    const all = env.CONTAINER_COUNT.get(env.CONTAINER_COUNT.idFromName("all"));
    // The cloud is full: its ceiling in the tests is 50, taken by agents whose containers run.
    const fillers = Array.from({ length: 50 }, (_, at) => `cloud_fill_${id}_${at}`);
    for (const each of fillers) {
      StandInBox.for(env.AGENTS.idFromName(each).toString(), env.FILES).running = true;
      await all.take(each, 1_000);
    }
    try {
      await send(id, sessionId, "hello");
      await until(async () => (await errors(id, sessionId)).length > 0);
      expect((await errors(id, sessionId))[0]).toContain("Catervas in the cloud has as many agents awake as it may have at once just now.");
      expect(await all.waiting()).toContain(id);
      // One agent of the cloud goes to sleep: the count tells the waiting agent, which wakes and answers.
      await all.give(fillers[0]!);
      await until(async () => (await said(id, sessionId)).includes("echo: hello"));
      expect(await all.waiting()).not.toContain(id);
    } finally {
      for (const each of fillers) await all.give(each, true);
    }
  });

  it("gives up after waiting as long as it may, and says that the message was not given", async () => {
    agentSettings.waitRetryMs = 200;
    agentSettings.waitLimitMs = 600;
    const { id, sessionId, workspace, filler } = await crowded();
    await send(id, sessionId, "hello");
    await until(async () => (await errors(id, sessionId)).length === 2);
    expect((await errors(id, sessionId))[1]).toContain("Send it again.");
    expect(await workspace.containersWaiting()).toEqual([]);
    // A place that frees afterwards does not wake it: nothing waits for it any more.
    await workspace.containerSlept(filler);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect((await call("ada", "GET", `/api/agents/${id}`)).body.asleep).toBe(true);
  });

  it("refuses a pressed Wake up at once, and does not wake later by itself", async () => {
    const { id, workspace, filler } = await crowded();
    const pressed = await call("ada", "POST", `/api/agents/${id}/start`);
    expect(pressed.status).toBe(403);
    expect(pressed.body.error).toContain("Try again in a few minutes.");
    // Nothing waits for it, so it holds no place in the list of those waiting.
    await until(async () => (await workspace.containersWaiting()).length === 0);
    await workspace.containerSlept(filler);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect((await call("ada", "GET", `/api/agents/${id}`)).body.asleep).toBe(true);
  });
});

// Gap 11 of the cloud audit: an Owner could make agents in one workspace without end.
describe("the number of agents in one workspace", () => {
  it("stops at the deployment's most, says so in plain words, and lets one more in after a delete", async () => {
    const group = await call("ada", "POST", "/api/groups", { name: `Many agents ${++made}` });
    // One agent to talk to, and the rest agents that only run jobs, of which a workspace may otherwise have any number.
    const make = (name: string) => call("ada", "POST", "/api/agents", { name, harness: { id: "claude-code" }, groupId: group.body.id, jobsOnly: name !== "Agent 0" });
    const ids: string[] = [];
    for (let n = 0; n < AGENTS_PER_WORKSPACE; n += 1) {
      const made_ = await make(`Agent ${n}`);
      expect(made_.status).toBe(201);
      ids.push(made_.body.id as string);
    }
    const refused = await make("One too many");
    expect(refused.status).toBe(409);
    expect(refused.body.error).toBe(`This workspace has ${AGENTS_PER_WORKSPACE} agents, and one workspace in the cloud can have at most ${AGENTS_PER_WORKSPACE}. Delete an agent to make another.`);
    expect((await call("ada", "DELETE", `/api/agents/${ids[0]}`)).status).toBeLessThan(300);
    expect((await make("After a delete")).status).toBe(201);
  });
});
