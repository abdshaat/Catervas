import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { agentPaths, catervasOpening, daemonPaths, type StoredEvent } from "@catervas/core";
import {
  JOBS_CONNECTOR,
  type JobSummary,
  startDaemon,
  WORKSPACE_CONNECTOR,
  type AgentView,
  type GroupView,
  type JobRunView,
  type JobStatus,
  type SessionView,
} from "../src/index.js";
import { Client, sleep, tempHome } from "./helpers.js";
import { modelRefusal } from "../src/job-runs.js";

/**
 * Running jobs: the scheduler waking a job up, the run taking its agent
 * through the steps, and everything that can happen on the way. The stand-in
 * harness answers each step as a line "fake: ..." in the step's instructions
 * tells it to; see its own notes.
 */

/** The clock the scheduler reads. It runs on from wherever the test last put it. */
const clock = { offset: 0 };
const now = () => Date.now() + clock.offset;
const home = tempHome();
const limits = { stepsPerPass: 10, passes: 3, workMs: 60_000, busyWaitMs: 60_000, restartWaitMs: 400 };

let client: Client;

/** Every start of the daemon uses the same port, as a real one does, so that agents still reach it after a restart. */
let port = 0;
const boot = async (extra: Record<string, number> = {}) => {
  const daemon = await startDaemon({ home, port, jobs: { now, limits: { ...limits, ...extra } } });
  port = daemon.port;
  return new Client(daemon);
};

interface Made {
  id: string;
  agent: AgentView;
  /** What the job was made from, to save it changed. */
  input: Record<string, unknown>;
}

type Step = Record<string, unknown> & { key: string; kind: string };
let counter = 0;

/** Make a job of a new agent in no workspace, run by that agent. A new job starts switched off. */
async function draw(steps: Step[], options: { on?: boolean; agent?: AgentView; name?: string; create?: Record<string, unknown> } = {}): Promise<Made> {
  const agent = options.agent ?? (await client.createAgent({ approvals: "auto-all", ...options.create }));
  const input = { name: options.name ?? `Job ${++counter}`, schedule: { days: "every day", time: "12:00" }, steps };
  const made = await client.call<{ id: string }>("POST", `/api/agents/${agent.id}/jobs`, input);
  const job = { id: made.id, agent, input };
  if (options.on !== false) await switchOn(job, true);
  return job;
}

/** A job is named by its own id; whether it is drawn on a whiteboard makes no difference. */
const route = (job: Pick<Made, "id">) => `/api/jobs/${job.id}`;
const switchOn = (job: Pick<Made, "id">, on: boolean) => client.call("PUT", `${route(job)}/switch`, { on });
const runs = (job: Pick<Made, "id">) => client.call<JobRunView[]>("GET", `${route(job)}/runs`);
const runNow = (job: Pick<Made, "id">) => client.call<JobRunView>("POST", `${route(job)}/run`);
const statuses = () => client.call<JobStatus[]>("GET", "/api/jobs");
const status = async (job: Pick<Made, "id">) => (await statuses()).find((each) => each.jobId === job.id)!;
/** A job as the Schedule list reads it. */
const listed = async (job: Made) => (await client.call<JobSummary[]>("GET", `/api/agents/${job.agent.id}/jobs`)).find((each) => each.id === job.id)!;

/** Wait for the newest run of a job to satisfy a condition. */
async function waitRun(job: Pick<Made, "id">, done: (run: JobRunView) => boolean, timeoutMs = 15_000): Promise<JobRunView> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const [run] = await runs(job);
    if (run && done(run)) {
      return run;
    }
    if (Date.now() > deadline) throw new Error(`Timed out. The run: ${JSON.stringify(run)}`);
    await sleep(25);
  }
}
const ended = (run: JobRunView) => run.endedAt !== null;

/**
 * Move the clock to just before the next 12:00, let the scheduler look, then
 * move it to just after and let it look again: the wake-up time has come.
 * Every other job is switched off first, so that only these wake up.
 */
async function wakeUp(...jobs: Pick<Made, "id">[]): Promise<void> {
  for (const each of await statuses()) {
    const wanted = jobs.some((job) => job.id === each.jobId);
    if (each.enabled && !wanted) await switchOn({ id: each.jobId }, false);
  }
  const noon = nextNoon();
  clock.offset = noon - 1000 - Date.now();
  client.daemon.manager.jobs.tick();
  clock.offset = noon + 1000 - Date.now();
  client.daemon.manager.jobs.tick();
}

function nextNoon(): number {
  const at = new Date(now());
  const noon = new Date(at.getFullYear(), at.getMonth(), at.getDate(), 12, 0, 0, 0);
  if (noon.getTime() <= at.getTime() + 2000) noon.setDate(noon.getDate() + 1);
  return noon.getTime();
}

/** What Catervas wrote to the agent in a conversation, one text for each message. */
async function sent(agentId: string, sessionId: string): Promise<string[]> {
  const events = await client.events(agentId);
  return events
    .filter((stored) => stored.sessionId === sessionId && stored.event.type === "message.delta" && stored.event.role === "user")
    .map((stored) => (stored.event.type === "message.delta" ? stored.event.text : ""));
}

const task = (key: string, fake: string, more: Record<string, unknown> = {}): Step => ({ key, kind: "task", title: key, instructions: `Do ${key}.\nfake: ${fake}`, ...more });
const check = (key: string, fake: string, more: Record<string, unknown> = {}): Step => ({ key, kind: "check", title: key, instructions: `Is ${key} so?\nfake: ${fake}`, ...more });

async function answer(agent: AgentView, optionId: string, note?: string): Promise<void> {
  const waiting = await client.waitForAgent(agent.id, (view) => view.pendingPermissions.length > 0);
  await client.call("POST", `/api/agents/${agent.id}/permissions/${waiting.pendingPermissions[0]!.id}`, { optionId, note });
}

beforeAll(async () => {
  client = await boot();
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
});

describe("a job waking up on its schedule", () => {
  it("is left alone while it is switched off, and runs once it is on", async () => {
    const job = await draw([task("one", "done first thing"), check("two", "yes it is", { yes: "three", no: "end" }), task("three", "done last thing")], { on: false });
    expect(await status(job)).toMatchObject({ enabled: false, ready: true, run: null, last: null });
    await wakeUp();
    await sleep(150);
    expect(await runs(job)).toEqual([]);

    await switchOn(job, true);
    await wakeUp(job);
    const run = await waitRun(job, ended);
    expect(run).toMatchObject({ state: "done", trigger: "schedule", reason: null, pass: 1 });
    expect(run.reports.map((report) => [report.label, report.result, report.summary])).toEqual([
      ["one", "done", "first thing"],
      ["two", "yes", "it is"],
      ["three", "done", "last thing"],
    ]);
    // One conversation for the pass, named after the job, the date and the time, and marked as the job's.
    expect(run.sessionIds).toHaveLength(1);
    const sessions = await client.call<SessionView[]>("GET", `/api/agents/${job.agent.id}/sessions`);
    const session = sessions.find((each) => each.id === run.sessionIds[0])!;
    expect(session.title).toMatch(/^Job \d+ · \d+ [A-Z][a-z]{2}, \d\d:\d\d$/);
    expect(session.job).toMatchObject({ runId: run.id });
    // Every step was sent in it, the first with what the conversation is.
    const messages = await sent(job.agent.id, session.id);
    expect(messages).toHaveLength(3);
    expect(messages[0]).toContain("This conversation is a run of the job");
    expect(messages[0]).toContain("on its schedule");
    expect(messages[0]).toContain("Do one.");
    expect(messages[1]).toContain("Answer this yes-or-no question");
    expect(messages[1]).not.toContain("This conversation is a run");
    // The scheduler looking again in the same minute starts nothing more.
    client.daemon.manager.jobs.tick();
    await sleep(100);
    expect(await runs(job)).toHaveLength(1);
    expect(await status(job)).toMatchObject({ enabled: true, run: null, last: { id: run.id, state: "done" } });
  });

  // User test of 29 December 2026 (F109): the conversation of a run began with a large box of words for the agent.
  it("sends messages that the chat can show as the step's own words", async () => {
    const job = await draw([
      task("write", "once blog forget"),
      { key: "ask", kind: "ask", instructions: "Is it good?", allowChanges: true, approve: "end", changes: "write", reject: "end" },
    ], { name: "Blog" });
    await runNow(job);
    await answer(job.agent, "changes", "Shorter, please");
    await answer(job.agent, "approve");
    const run = await waitRun(job, ended);
    const read = (await sent(job.agent.id, run.sessionIds[0]!)).map((text) => catervasOpening(text));
    expect(read.map((each) => each?.label)).toEqual(["Job “Blog”: write", "Reminder from Catervas", "Job “Blog”: write"]);
    expect(read[0]!.body).toMatch(/^Do write\.\nfake: [^\n]+$/);
    expect(read[2]!.body).toMatch(/^You asked for changes: “Shorter, please”\n\nDo write\./);
  });

  // User test of 29 December 2026 (F120): a step left a file in the project folder, and the run's page did not name it.
  it("names the files that its steps changed", async () => {
    const job = await draw([task("write", "file notes/sentence.md"), task("again", "file notes/sentence.md"), task("read", "done")]);
    await runNow(job);
    const run = await waitRun(job, ended);
    const file = path.join(agentPaths(job.agent.id, home).workspace, "notes/sentence.md");
    expect(fs.existsSync(file)).toBe(true);
    expect((run as JobRunView & { files?: string[] }).files).toEqual([file]);
    const quiet = await draw([task("read", "done")]);
    await runNow(quiet);
    expect(await waitRun(quiet, ended)).not.toHaveProperty("files");
  });

  it("runs at low effort where the harness offers it, and leaves the agent's own conversations as they were", async () => {
    const effortShown = async (agentId: string) =>
      (await client.agent(agentId)).options.find((option) => option.id === "effort")?.value;
    // An agent that has had a conversation, so Catervas already knows its harness's options.
    const known = await client.createAgent({ approvals: "auto-all" });
    expect(await client.ask(known.id, (await client.newSession(known.id)).id, "effort")).toBe("medium");
    // And a new agent, whose first conversation is the run's.
    const fresh = await client.createAgent({ approvals: "auto-all" });
    for (const agent of [known, fresh]) {
      const job = await draw([task("one", "done it")], { agent });
      const run = await (async () => {
        await runNow(job);
        return waitRun(job, ended);
      })();
      expect(run.state).toBe("done");
      expect(await client.ask(agent.id, run.sessionIds[0]!, "effort")).toBe("low");
      // A conversation the person opens has the agent's own effort, and the agent is not shown as set to low.
      expect(await client.ask(agent.id, (await client.newSession(agent.id)).id, "effort")).toBe("medium");
      expect(await effortShown(agent.id)).toBe("medium");
    }
  });

  it("follows the No of a check to the End", async () => {
    const job = await draw([check("any", "no nothing there", { yes: "work", no: "end" }), task("work", "done")]);
    await wakeUp(job);
    const run = await waitRun(job, ended);
    expect(run.state).toBe("done");
    expect(run.reports.map((report) => report.result)).toEqual(["no"]);
  });

  it("notes a wake-up of a job that is not ready, and runs nothing", async () => {
    const job = await draw([task("one", "done")]);
    // The job tools refuse a job that is not ready, so the stored job loses its step's words directly, as when a
    // job's way to wake left Catervas.
    const db = new Database(daemonPaths(home).db);
    const row = db.prepare(`SELECT spec FROM jobs WHERE id = ?`).get(job.id) as { spec: string };
    const spec = JSON.parse(row.spec) as { steps: { kind: string; instructions?: string }[] };
    spec.steps = spec.steps.map((step) => (step.kind === "task" ? { ...step, instructions: "" } : step));
    db.prepare(`UPDATE jobs SET spec = ? WHERE id = ?`).run(JSON.stringify(spec), job.id);
    db.close();
    // The job stays switched on.
    expect(await status(job)).toMatchObject({ enabled: true, ready: false });
    await wakeUp(job);
    const run = await waitRun(job, ended);
    expect(run.state).toBe("skipped");
    expect(run.reason).toContain("not ready to run");
    await expect(runNow(job)).rejects.toMatchObject({ status: 409 });
  });

  it("tells open dashboards how the jobs stand as a run goes", async () => {
    const job = await draw([task("one", "slow 200")]);
    const socket = new WebSocket(`${client.daemon.url.replace("http", "ws")}/api/stream`, { headers: { authorization: `Bearer ${client.daemon.token}` } });
    const seen: string[] = [];
    socket.on("message", (data) => {
      const message = JSON.parse(String(data));
      if (message.type !== "jobs") return;
      const mine = (message.jobs as JobStatus[]).find((each) => each.workflowId === job.id);
      seen.push(mine?.run?.state ?? `last:${mine?.last?.state}`);
    });
    await new Promise((resolve) => socket.once("open", resolve));
    await wakeUp(job);
    await waitRun(job, ended);
    await sleep(50);
    socket.close();
    expect(seen).toContain("running");
    expect(seen.at(-1)).toBe("last:done");
  });
});

describe("waking the agent that runs a job", () => {
  it("starts an agent that is stopped, runs the job, and stops it again afterwards", async () => {
    const job = await draw([task("one", "done woke up fine"), task("two", "done")]);
    await client.call("POST", `/api/agents/${job.agent.id}/stop`);
    expect((await client.agent(job.agent.id)).state).toBe("stopped");
    await wakeUp(job);
    const run = await waitRun(job, ended);
    expect(run.state).toBe("done");
    expect(run.reports.map((report) => report.summary)).toEqual(["woke up fine", "summary of done"]);
    // It is left as it was found.
    const after = await client.waitForAgent(job.agent.id, (view) => view.state === "stopped");
    expect(after.state).toBe("stopped");
  });

  it("starts an agent that had stopped with a problem", async () => {
    const job = await draw([task("one", "done")]);
    const session = await client.newSession(job.agent.id);
    await client.prompt(job.agent.id, session.id, "crash");
    await client.waitForAgent(job.agent.id, (view) => view.state === "error");
    await wakeUp(job);
    expect((await waitRun(job, ended)).state).toBe("done");
    await client.waitForAgent(job.agent.id, (view) => view.state === "stopped");
  });

  it("leaves an agent it found running as it was", async () => {
    const job = await draw([task("one", "done")]);
    await wakeUp(job);
    await waitRun(job, ended);
    await sleep(150);
    expect((await client.agent(job.agent.id)).state).toBe("running");
  });

  it("leaves an agent it started running when the person has used it meanwhile", async () => {
    const job = await draw([task("one", "slow 500")]);
    await client.call("POST", `/api/agents/${job.agent.id}/stop`);
    await wakeUp(job);
    await waitRun(job, (run) => run.state === "running" && run.sessionIds.length === 1);
    const own = await client.newSession(job.agent.id);
    await client.ask(job.agent.id, own.id, "hello");
    expect((await waitRun(job, ended)).state).toBe("done");
    await sleep(200);
    expect((await client.agent(job.agent.id)).state).toBe("running");
  });

  it("starts an agent again that was started before it could be given the tool to report with", async () => {
    const job = await draw([task("one", "done")]);
    // As after an update of Catervas: the agent kept running from before the tool existed.
    const db = new Database(daemonPaths(home).db);
    db.prepare(`UPDATE agent_counters SET jobs_epoch = NULL WHERE agent_id = ?`).run(job.agent.id);
    db.close();
    const before = await client.events(job.agent.id);
    await wakeUp(job);
    expect((await waitRun(job, ended)).state).toBe("done");
    // It was running, so it is left running.
    expect((await client.agent(job.agent.id)).state).toBe("running");
    expect((await client.events(job.agent.id)).length).toBeGreaterThan(before.length);
  });

  it("fails the run, with the reason, when the agent's harness is not signed in", async () => {
    const job = await draw([task("one", "done")]);
    const session = await client.newSession(job.agent.id);
    await client.ask(job.agent.id, session.id, "write .fake/signed-out yes");
    await wakeUp(job);
    const run = await waitRun(job, ended);
    expect(run.state).toBe("failed");
    expect(run.reason).toContain("is not signed in");
  });

  it("waits for an agent that is in the middle of a reply, then begins", async () => {
    const job = await draw([task("one", "done")]);
    const own = await client.newSession(job.agent.id);
    await client.prompt(job.agent.id, own.id, "stream 30 20");
    await client.waitForAgent(job.agent.id, (view) => view.activity === "busy");
    await wakeUp(job);
    const waiting = await waitRun(job, (run) => run.reason !== null);
    expect(waiting.state).toBe("waiting");
    expect(waiting.reason).toContain("in the middle of something else");
    const run = await waitRun(job, ended);
    expect(run.state).toBe("done");
    // The run began only after the person's own reply had ended.
    const events = await client.events(job.agent.id);
    const ownEnd = events.find((stored) => stored.sessionId === own.id && stored.event.type === "turn.end")!;
    const firstOfRun = events.find((stored) => stored.sessionId === run.sessionIds[0])!;
    expect(firstOfRun.seq).toBeGreaterThan(ownEnd.seq);
  });

  it("does not begin while Catervas is restarting the agent, and lets the person's own task carry on first", async () => {
    const job = await draw([task("one", "done")]);
    const own = await client.newSession(job.agent.id);
    await client.prompt(job.agent.id, own.id, "stream 200 20");
    await client.waitForAgent(job.agent.id, (view) => view.activity === "busy");
    await wakeUp(job);
    await waitRun(job, (run) => run.reason !== null);
    // The restart ends the person's reply, which frees the agent for a moment before it goes down.
    await client.call("POST", `/api/agents/${job.agent.id}/restart`);
    const run = await waitRun(job, ended);
    expect(run.state).toBe("done");
    // The step was sent once, to an agent that stayed up: it was never cut short and sent again.
    const messages = await sent(job.agent.id, run.sessionIds[0]!);
    expect(messages).toHaveLength(1);
    // And it was sent only after the message that carries the person's own task on.
    const events = await client.events(job.agent.id);
    const carried = events.filter((stored) => stored.sessionId === own.id && stored.event.type === "message.delta" && stored.event.role === "user");
    expect(carried.length).toBeGreaterThanOrEqual(2);
    expect(events.find((stored) => stored.sessionId === run.sessionIds[0])!.seq).toBeGreaterThan(carried[1]!.seq);
  });

  it("starts an agent the person stopped while the run was waiting for it, and stops it again afterwards", async () => {
    const job = await draw([task("one", "done")]);
    const own = await client.newSession(job.agent.id);
    await client.prompt(job.agent.id, own.id, "stream 200 20");
    await client.waitForAgent(job.agent.id, (view) => view.activity === "busy");
    await wakeUp(job);
    await waitRun(job, (run) => run.reason !== null);
    await client.call("POST", `/api/agents/${job.agent.id}/stop`);
    expect((await waitRun(job, ended)).state).toBe("done");
    await client.waitForAgent(job.agent.id, (view) => view.state === "stopped");
    await sleep(300);
    expect((await client.agent(job.agent.id)).state).toBe("stopped");
  });

  it("does not run a wake-up twice when the clock is set back a little", async () => {
    const job = await draw([task("one", "done")]);
    await wakeUp(job);
    await waitRun(job, ended);
    // The clock is corrected to two minutes earlier, and comes to the same time again.
    const noon = now() - 1000;
    clock.offset = noon - 120_000 - Date.now();
    client.daemon.manager.jobs.tick();
    clock.offset = noon + 1000 - Date.now();
    client.daemon.manager.jobs.tick();
    await sleep(200);
    expect(await runs(job)).toHaveLength(1);
  });

  it("runs two jobs of one agent one after the other", async () => {
    const first = await draw([task("one", "slow 300")]);
    const second = await draw([task("two", "done")], { agent: first.agent });
    await wakeUp(first, second);
    const a = await waitRun(first, ended);
    const b = await waitRun(second, ended);
    expect([a.state, b.state]).toEqual(["done", "done"]);
    expect(b.startedAt!).toBeGreaterThanOrEqual(a.endedAt!);
  });
});

describe("an agent reporting its steps", () => {
  it("reminds an agent that forgot to report, once", async () => {
    const job = await draw([task("one", "forget, done after the reminder")]);
    await wakeUp(job);
    const run = await waitRun(job, ended);
    expect(run.state).toBe("done");
    expect(run.reports[0]!.summary).toBe("after the reminder");
    const messages = await sent(job.agent.id, run.sessionIds[0]!);
    expect(messages).toHaveLength(2);
    expect(messages[1]).toContain("You ended your reply without reporting");
  });

  it("stops the run when the agent forgets twice, and says so in the conversation", async () => {
    const job = await draw([task("one", "forget"), task("two", "done")]);
    await wakeUp(job);
    const run = await waitRun(job, ended);
    expect(run.state).toBe("stopped");
    expect(run.reason).toContain("ended its reply twice without reporting");
    // The Schedule asks the person to look at such a run, and tells it apart from one that the person stopped.
    expect((await listed(job)).recentRuns.at(-1)).toMatchObject({ state: "stopped", noReport: true });
    const events = await client.events(job.agent.id);
    expect(events.some((stored) => stored.sessionId === run.sessionIds[0] && stored.event.type === "error" && stored.event.message.includes("was stopped"))).toBe(true);
    // The step after it was never sent.
    expect(await sent(job.agent.id, run.sessionIds[0]!)).toHaveLength(2);
  });

  it("ignores a report with a code that is not the step's", async () => {
    const job = await draw([task("one", "old-code, done")]);
    await wakeUp(job);
    const run = await waitRun(job, ended);
    expect(run.state).toBe("done");
    const events = await client.events(job.agent.id);
    const said = events.filter((stored) => stored.event.type === "message.delta" && stored.event.role === "assistant").map((stored) => (stored.event as { text: string }).text);
    expect(said.some((text) => text.includes("belongs to an earlier step"))).toBe(true);
    expect(await sent(job.agent.id, run.sessionIds[0]!)).toHaveLength(2);
  });

  it("refuses a result the step cannot have", async () => {
    const job = await draw([task("one", "wrong-result, done")]);
    await wakeUp(job);
    const run = await waitRun(job, ended);
    expect(run.state).toBe("done");
    const events = await client.events(job.agent.id);
    const said = events.filter((stored) => stored.event.type === "message.delta" && stored.event.role === "assistant").map((stored) => (stored.event as { text: string }).text);
    expect(said.some((text) => text.includes('"result" must be "done"'))).toBe(true);
  });

  it("fails the run when a step reports that it failed", async () => {
    const job = await draw([task("one", "failed the tests would not pass"), task("two", "done")]);
    await wakeUp(job);
    const run = await waitRun(job, ended);
    expect(run.state).toBe("failed");
    expect(run.reason).toContain("the tests would not pass");
    // The Schedule list shows the failed run among its last runs, with the step and the reason (20 December 2026).
    const summary = await listed(job);
    expect(summary.stepCount).toBe(2);
    expect(summary.questionId).toBeNull();
    expect(summary.recentRuns).toHaveLength(1);
    expect(summary.recentRuns[0]).toMatchObject({ runId: run.id, result: "failed", state: "failed", atStep: { number: 1, label: "one" } });
    expect(summary.recentRuns[0]!.reason).toContain("the tests would not pass");
  });

  it("allows finish_step itself for an agent set to ask, and nothing that only shares its name", async () => {
    // At first a run asks nothing (question-settings.test.ts).
    await client.call("PUT", "/api/question-settings", { runs: "always" });
    const job = await draw([task("one", "ask-first"), task("two", "ask-other")], { create: { approvals: "ask" } });
    await wakeUp(job);
    // The first step's request is answered by Catervas, so the run reaches the second. The first one also waits for a
    // moment before that answer, so the look at what waits comes after the second was asked.
    await client.waitForEvents(job.agent.id, (all) => all.filter((stored) => stored.event.type === "permission.request").length === 2);
    const waiting = await client.waitForAgent(job.agent.id, (view) => view.pendingPermissions.length > 0);
    // Both requests show the same words. Only the tool's own name, given beside them, tells them apart.
    expect(waiting.pendingPermissions[0]!.tool).toBe("Finish step");
    const asked = (await client.events(job.agent.id)).filter((stored) => stored.event.type === "permission.request");
    expect(asked.map((stored) => (stored.event as { toolName?: string }).toolName)).toEqual(["mcp__catervas-jobs__finish_step", "mcp__other__finish_step"]);
    const [run] = await runs(job);
    expect(run!.reports.map((report) => report.label)).toEqual(["one"]);
    expect(run!.state).toBe("running");
    await answer(job.agent, "allow");
    expect((await waitRun(job, ended)).state).toBe("done");
  });

  // F121: the chat said "You allowed: finish_step", though Catervas had answered.
  it("marks its own answer to finish_step as Catervas's, not the person's", async () => {
    const job = await draw([task("one", "ask-first")], { create: { approvals: "ask" } });
    await wakeUp(job);
    expect((await waitRun(job, ended)).state).toBe("done");
    const asked = (await client.events(job.agent.id)).filter((stored) => stored.event.type === "permission.request");
    expect(asked).toHaveLength(1);
    expect(asked[0]!.event).toMatchObject({ toolName: "mcp__catervas-jobs__finish_step", auto: true });
  });

  // F134: Schedule said "Running now" while the run waited for the person's Yes.
  it("says on the Schedule list that a run waits for the person's Yes, until they answer", async () => {
    await client.call("PUT", "/api/question-settings", { runs: "always" });
    const job = await draw([task("one", "command gh pr list")], { create: { approvals: "ask" } });
    await wakeUp(job);
    const waiting = await client.waitForAgent(job.agent.id, (view) => view.pendingPermissions.length > 0);
    const id = waiting.pendingPermissions[0]!.id;
    expect(await listed(job)).toMatchObject({ questionId: id, lastRun: { result: "waiting-for-you", words: "Waiting for you" }, recentRuns: [{ state: "running", result: "waiting-for-you" }] });
    // Open dashboards read the list again when what they are told of the runs changes.
    expect((await status(job)).run).toMatchObject({ state: "running", asks: id });
    await answer(job.agent, "allow");
    expect((await waitRun(job, ended)).state).toBe("done");
    expect(await listed(job)).toMatchObject({ questionId: null, lastRun: { result: "done" } });
    await client.call("PUT", "/api/question-settings", { runs: "never" });
  });

  it("records nothing for finish_step outside a run, and keeps the connector's name for itself", async () => {
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    const list = JSON.parse(await client.ask(agent.id, session.id, "connectors"));
    const server = list.find((each: { name: string }) => each.name === JOBS_CONNECTOR);
    const response = await fetch(server.url, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: server.headers[0].value },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "finish_step", arguments: { code: "abc", result: "done", summary: "x" } } }),
    });
    const { result } = await response.json();
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("No job is waiting for a step from you");
    const wrong = await fetch(server.url, { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer nope" }, body: "{}" });
    expect(wrong.status).toBe(401);
  });
});

describe("a job asking a person", () => {
  const review = (more: Record<string, unknown> = {}): Step => ({ key: "review", kind: "ask", title: "Review", instructions: "May it be published?", approve: "publish", ...more });

  it("waits for the answer, shows it wherever approvals are shown, and goes on when approved", async () => {
    const job = await draw([task("write", "done wrote the post at https://example.com/post"), review(), task("publish", "done")]);
    await wakeUp(job);
    const asking = await waitRun(job, (run) => run.state === "asking");
    expect(asking.step).toMatchObject({ label: "Review" });
    const view = await client.waitForAgent(job.agent.id, (agent) => agent.pendingPermissions.length > 0);
    const [question] = view.pendingPermissions;
    expect(question!.id).toMatch(/^catervas-job-/);
    expect(question!.tool).toContain("May it be published?");
    expect(question!.tool).toContain("wrote the post at https://example.com/post");
    expect(question!.options.map((option) => option.label)).toEqual(["Approve", "Reject"]);
    expect(question!.sessionId).toBe(asking.sessionIds[0]);
    // The Schedule list names the question, so that it can be answered there (20 December 2026).
    const waitingSummary = await listed(job);
    expect(waitingSummary.questionId).toBe(question!.id);
    expect(waitingSummary.recentRuns.at(-1)).toMatchObject({ runId: asking.id, result: "waiting-for-you", reason: null });
    // Nothing is sent to the agent while the run waits.
    await sleep(200);
    expect(await sent(job.agent.id, asking.sessionIds[0]!)).toHaveLength(1);

    await answer(job.agent, "approve");
    const run = await waitRun(job, ended);
    expect(run.state).toBe("done");
    expect(run.reports.map((report) => report.result)).toEqual(["done", "approved", "done"]);
    expect((await client.agent(job.agent.id)).pendingPermissions).toEqual([]);
    expect((await listed(job)).questionId).toBeNull();
    // The same conversation was used after the answer.
    expect(run.sessionIds).toHaveLength(1);
  });

  it("ends the run when a Reject with no arrow is chosen", async () => {
    const job = await draw([task("write", "done"), review(), task("publish", "done")]);
    await wakeUp(job);
    await waitRun(job, (run) => run.state === "asking");
    await answer(job.agent, "reject");
    const run = await waitRun(job, ended);
    expect(run.state).toBe("done");
    expect(run.reason).toContain("You rejected");
    expect(run.reports.map((report) => report.label)).toEqual(["write", "Review"]);
  });

  it("sends the work back with the person's note, at most three times", async () => {
    const job = await draw([task("write", "done"), review({ allowChanges: true, changes: "write" }), task("publish", "done")]);
    await wakeUp(job);
    for (let round = 1; round <= 3; round += 1) {
      const view = await client.waitForAgent(job.agent.id, (agent) => agent.pendingPermissions.length > 0);
      expect(view.pendingPermissions[0]!.options.map((option) => option.id)).toEqual(["approve", "changes", "reject"]);
      await answer(job.agent, "changes", `shorter please ${round}`);
      await client.waitForAgent(job.agent.id, (agent) => agent.pendingPermissions.length === 0 || agent.pendingPermissions[0]!.id !== view.pendingPermissions[0]!.id);
    }
    // After three rounds the question no longer offers it.
    const last = await client.waitForAgent(job.agent.id, (agent) => agent.pendingPermissions.length > 0);
    expect(last.pendingPermissions[0]!.options.map((option) => option.id)).toEqual(["approve", "reject"]);
    const [going] = await runs(job);
    const messages = await sent(job.agent.id, going!.sessionIds[0]!);
    expect(messages).toHaveLength(4);
    expect(messages[2]).toContain('asked for changes: "shorter please 2"');
    await answer(job.agent, "approve");
    expect((await waitRun(job, ended)).state).toBe("done");
  });

  it("skips the next wake-up while a run is still waiting for an answer", async () => {
    const job = await draw([review(), task("publish", "done")]);
    await wakeUp(job);
    const first = await waitRun(job, (run) => run.state === "asking");
    await wakeUp(job);
    const skipped = await waitRun(job, (run) => run.id !== first.id);
    expect(skipped).toMatchObject({ state: "skipped", reason: "The run before it was still waiting for a person's answer." });
    await expect(runNow(job)).rejects.toMatchObject({ status: 409 });
    await answer(job.agent, "approve");
    const all = await waitFor(() => runs(job), (list) => list.every(ended));
    expect(all.map((run) => run.state).sort()).toEqual(["done", "skipped"]);
  });

  it("ends the run when its conversation is deleted, so that nothing waits for a question nobody can see", async () => {
    const job = await draw([task("write", "done"), review(), task("publish", "done")]);
    await wakeUp(job);
    const asking = await waitRun(job, (run) => run.state === "asking");
    await client.call("DELETE", `/api/agents/${job.agent.id}/sessions/${asking.sessionIds[0]}`);
    const run = await waitRun(job, ended);
    expect(run).toMatchObject({ state: "stopped", reason: "Its conversation was deleted." });
    expect((await client.agent(job.agent.id)).pendingPermissions).toEqual([]);
    // The job is free to run again.
    await wakeUp(job);
    expect((await waitRun(job, (each) => each.id !== run.id && each.state === "asking")).state).toBe("asking");
    await answer(job.agent, "reject");
  });

  it("ends the run when its conversation is deleted in the middle of a step", async () => {
    const job = await draw([task("one", "hang"), task("two", "done")]);
    await wakeUp(job);
    const going = await waitRun(job, (run) => run.state === "running" && run.sessionIds.length === 1);
    await client.waitForAgent(job.agent.id, (view) => view.activity === "busy");
    await client.call("DELETE", `/api/agents/${job.agent.id}/sessions/${going.sessionIds[0]}`);
    const run = await waitRun(job, ended);
    expect(run).toMatchObject({ state: "stopped", reason: "Its conversation was deleted." });
    await client.waitForAgent(job.agent.id, (view) => view.activity === "idle");
    // No new conversation was opened to send the step again.
    await sleep(200);
    expect((await client.call<SessionView[]>("GET", `/api/agents/${job.agent.id}/sessions`)).filter((session) => session.job !== null)).toEqual([]);
  });

  it("waits for the person's own reply in the run's conversation before it sends the next step", async () => {
    const job = await draw([task("write", "done"), review(), task("publish", "done after the chat")]);
    await wakeUp(job);
    const asking = await waitRun(job, (run) => run.state === "asking");
    // The person writes in the run's conversation, and approves while the agent is still answering.
    await client.prompt(job.agent.id, asking.sessionIds[0]!, "stream 30 20");
    await client.waitForEvents(job.agent.id, (all) => all.filter((stored) => stored.sessionId === asking.sessionIds[0] && stored.event.type === "turn.start").length === 2);
    await answer(job.agent, "approve");
    const run = await waitRun(job, ended);
    expect(run.state).toBe("done");
    expect(run.reports.at(-1)!.summary).toBe("after the chat");
    expect(run.sessionIds).toHaveLength(1);
  });

  it("keeps the question when the agent is stopped, and starts the agent when it is answered", async () => {
    const job = await draw([task("write", "done"), review(), task("publish", "done published")]);
    await wakeUp(job);
    await waitRun(job, (run) => run.state === "asking");
    await client.call("POST", `/api/agents/${job.agent.id}/stop`);
    const stopped = await client.agent(job.agent.id);
    expect(stopped.state).toBe("stopped");
    expect(stopped.pendingPermissions).toHaveLength(1);
    await answer(job.agent, "approve");
    const run = await waitRun(job, ended);
    expect(run.state).toBe("done");
    expect(run.reports.at(-1)).toMatchObject({ label: "publish", summary: "published" });
    // The stand-in can pick a conversation up again, so the pass stayed in one.
    expect(run.sessionIds).toHaveLength(1);
  });

  it("goes on in a new conversation, told what was done, when the old one cannot be picked up", async () => {
    const job = await draw([task("write", "done wrote chapter one"), review(), task("publish", "done")]);
    const own = await client.newSession(job.agent.id);
    await client.ask(job.agent.id, own.id, "write .fake/no-resume yes");
    await wakeUp(job);
    await waitRun(job, (run) => run.state === "asking");
    await client.call("POST", `/api/agents/${job.agent.id}/stop`);
    await answer(job.agent, "approve");
    const run = await waitRun(job, ended);
    expect(run.state).toBe("done");
    expect(run.sessionIds).toHaveLength(2);
    const [opening] = await sent(job.agent.id, run.sessionIds[1]!);
    expect(opening).toContain("Earlier in this run:");
    expect(opening).toContain("wrote chapter one");
    expect(opening).toContain("the person answered approved");
  });
});

async function waitFor<T>(read: () => Promise<T>, done: (value: T) => boolean, timeoutMs = 15_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (done(value)) return value;
    if (Date.now() > deadline) throw new Error(`Timed out. Last: ${JSON.stringify(value)}`);
    await sleep(25);
  }
}

describe("a job that repeats", () => {
  /** Finds work twice, then finds none: the check is sent three times, and says no the third time. */
  const loop = (fake: string): Step[] => [
    task("find", "done found one"),
    check("any", fake, { yes: "fix", no: "end" }),
    task("fix", "done fixed it", { next: "find", repeat: ["next"] }),
  ];

  it("starts each pass in a new conversation, told what the earlier passes did, until a check ends it", async () => {
    // Each pass has its own code for the check, so each is "sent" once: the pass number decides.
    const job = await draw([
      task("find", "done found one"),
      { key: "any", kind: "check", title: "any", instructions: "Is there one?", yes: "fix", no: "end" },
      task("fix", "done fixed it", { next: "find", repeat: ["next"] }),
    ]);
    await wakeUp(job);
    // The stand-in says yes to a question with no line for it, so the run goes on to the limit of three passes.
    const run = await waitRun(job, ended);
    expect(run.state).toBe("stopped");
    expect(run.reason).toBe("It reached the limit of 3 passes in one run.");
    expect(run.sessionIds).toHaveLength(3);
    expect(run.reports).toHaveLength(9);
    const sessions = await client.call<SessionView[]>("GET", `/api/agents/${job.agent.id}/sessions`);
    expect(run.sessionIds.map((id) => sessions.find((each) => each.id === id)!.title!.replace(/^.*, \d\d:\d\d/, ""))).toEqual(["", " · pass 2", " · pass 3"]);
    const [second] = await sent(job.agent.id, run.sessionIds[1]!);
    expect(second).toContain("This is pass 2 of the run. Earlier in this run:");
    expect(second).toContain('Pass 1, "fix": you reported done. fixed it');
    const [first] = await sent(job.agent.id, run.sessionIds[0]!);
    expect(first).not.toContain("Earlier in this run");
  });

  it("ends when the check says no", async () => {
    const job = await draw(loop("no none left"));
    await wakeUp(job);
    const run = await waitRun(job, ended);
    expect(run).toMatchObject({ state: "done", pass: 1 });
  });

  it("stops a pass that takes more steps than a pass may", async () => {
    const steps: Step[] = Array.from({ length: 11 }, (_, index) => task(`s${index}`, "done"));
    const job = await draw(steps);
    await wakeUp(job);
    const run = await waitRun(job, ended);
    expect(run.state).toBe("stopped");
    expect(run.reason).toBe("It reached the limit of 10 steps in one pass.");
    expect(run.reports).toHaveLength(10);
  });
});

describe("stopping a run", () => {
  it("stops the agent's reply and the run when the person presses Stop", async () => {
    const job = await draw([task("one", "hang"), task("two", "done")]);
    await wakeUp(job);
    const going = await waitRun(job, (run) => run.state === "running" && run.sessionIds.length === 1);
    await client.waitForAgent(job.agent.id, (view) => view.activity === "busy");
    await client.call("POST", `/api/job-runs/${going.id}/stop`);
    const run = await waitRun(job, ended);
    expect(run).toMatchObject({ state: "stopped", reason: "You stopped it." });
    expect((await listed(job)).recentRuns.at(-1)).not.toHaveProperty("noReport");
    // Catervas wrote a line of its own into the history while the agent was still replying. The
    // end of the agent's reply must still be kept: it is not given the number that line took.
    // Which of the two comes first depends on timing: when Catervas is busy at the moment of
    // Stop, the end of the reply can arrive together with the answer to the stop and be kept
    // first. Either order is right, so the test asks only that both are there, each once.
    await client.waitForAgent(job.agent.id, (view) => view.activity === "idle");
    const history = await client.events(job.agent.id);
    const lines = history.filter((stored) => stored.event.type === "error" && stored.event.message.includes("You stopped it."));
    const ends = history.filter((stored) => stored.event.type === "turn.end" && stored.event.reason === "cancelled");
    expect(lines).toHaveLength(1);
    expect(ends).toHaveLength(1);
    expect(new Set(history.map((stored) => stored.seq)).size).toBe(history.length);
    await expect(client.call("POST", `/api/job-runs/${going.id}/stop`)).rejects.toMatchObject({ status: 404 });
    // Nothing more is sent.
    await sleep(150);
    expect(await sent(job.agent.id, run.sessionIds[0]!)).toHaveLength(1);
  });

  it("ends the run when the reply is stopped in the conversation", async () => {
    const job = await draw([task("one", "hang")]);
    await wakeUp(job);
    const going = await waitRun(job, (run) => run.state === "running" && run.sessionIds.length === 1);
    await client.waitForAgent(job.agent.id, (view) => view.activity === "busy");
    await client.call("POST", `/api/agents/${job.agent.id}/sessions/${going.sessionIds[0]}/cancel`);
    const run = await waitRun(job, ended);
    expect(run).toMatchObject({ state: "stopped", reason: "Its reply was stopped in the conversation." });
    await sleep(150);
    expect(await sent(job.agent.id, run.sessionIds[0]!)).toHaveLength(1);
  });

  it("ends the run when the person stops the agent in the middle of a step", async () => {
    const job = await draw([task("one", "hang")]);
    await wakeUp(job);
    await waitRun(job, (run) => run.state === "running" && run.sessionIds.length === 1);
    await client.waitForAgent(job.agent.id, (view) => view.activity === "busy");
    await client.call("POST", `/api/agents/${job.agent.id}/stop`);
    const run = await waitRun(job, ended);
    expect(run.state).toBe("stopped");
    expect(run.reason).toContain("was stopped while the run was going");
    await sleep(200);
    expect((await client.agent(job.agent.id)).state).toBe("stopped");
  });

  it("ends the run when its agent is deleted", async () => {
    const job = await draw([task("one", "hang")]);
    const before = (await statuses()).length;
    await wakeUp(job);
    await waitRun(job, (run) => run.state === "running" && run.sessionIds.length === 1);
    await client.call("DELETE", `/api/agents/${job.agent.id}`);
    // Its board went with it, and so did the job.
    await waitFor(statuses, (list) => list.length === before - 1);
  });

  it("starts a run by hand whether or not the job is switched on, and refuses a second one", async () => {
    const job = await draw([task("one", "slow 300")], { on: false });
    const started = await runNow(job);
    expect(started).toMatchObject({ state: "waiting", trigger: "manual" });
    await expect(runNow(job)).rejects.toMatchObject({ status: 409 });
    const run = await waitRun(job, ended);
    expect(run.state).toBe("done");
    const [opening] = await sent(job.agent.id, run.sessionIds[0]!);
    expect(opening).toContain("because the person pressed Run now");
    expect(await status(job)).toMatchObject({ enabled: false });
  });

  it("finishes a run on the steps it began with when the job is deleted meanwhile", async () => {
    const job = await draw([task("one", "slow 300"), task("two", "done kept going")]);
    await wakeUp(job);
    await waitRun(job, (run) => run.state === "running" && run.sessionIds.length === 1);
    await client.call("DELETE", route(job));
    const events = await client.waitForEvents(job.agent.id, (all) =>
      all.some((stored) => stored.event.type === "message.delta" && stored.event.role === "assistant" && stored.event.text.includes("Recorded")) &&
      all.filter((stored: StoredEvent) => stored.event.type === "turn.end").length >= 2,
    );
    expect(events.filter((stored) => stored.event.type === "message.delta" && stored.event.role === "user")).toHaveLength(2);
  });
});

// Found on staging, 22 November: in a workspace with no model key, a run ended "cut short 4 times", and the agent
// was told four times in two seconds that it had been restarted. Nothing was: each reply was the model's refusal.
describe("a step whose model call is refused", () => {
  it("ends the run at once, with the reason, for no key, a refused key and a limit", async () => {
    for (const [status, words] of [
      ["400", "This workspace has no model key yet so its agents cannot answer."],
      ["401", "The model provider refused this workspace's model key."],
      ["429", "This workspace has used its spending limit for the month."],
    ] as const) {
      const job = await draw([task("one", `refused ${status} ${words}`)]);
      await wakeUp(job);
      const run = await waitRun(job, ended);
      expect(run.state).toBe("failed");
      expect(run.reason).toContain("the model call was refused");
      expect(run.reason).toContain(words);
      // The step was sent once: nothing was sent again as if the agent had been restarted.
      const messages = await sent(job.agent.id, run.sessionIds[0]!);
      expect(messages.some((text) => text.includes("was cut short"))).toBe(false);
    }
  });

  it("still sends the step again when the provider is only overloaded", async () => {
    const job = await draw([task("one", "refused 529 Overloaded, done after the wait")]);
    await wakeUp(job);
    const run = await waitRun(job, ended);
    expect(run.state).toBe("done");
    expect(run.reports[0]!.summary).toBe("after the wait");
  });

  it("tells a refusal from other error lines", () => {
    expect(modelRefusal("Internal error: API Error: 400 This workspace has no model key yet.")).toBe("This workspace has no model key yet.");
    expect(modelRefusal('Internal error: API Error: 401 {"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}')).toBe("invalid x-api-key");
    expect(modelRefusal("Internal error: API Error: 529 Overloaded")).toBeNull();
    expect(modelRefusal("Internal error: API Error: 500 Something broke")).toBeNull();
    expect(modelRefusal("The agent's files could not be saved before it went to sleep: timed out")).toBeNull();
    expect(modelRefusal("Invalid API key · Fix external API key")).toBe("Invalid API key · Fix external API key");
  });
});

describe("an agent or Catervas going away in the middle of a run", () => {
  it("starts an agent that died in the middle of a step, and has it carry on", async () => {
    const job = await draw([task("one", "crash, done picked it up again"), task("two", "done")]);
    await wakeUp(job);
    const run = await waitRun(job, ended);
    expect(run.state).toBe("done");
    expect(run.reports.map((report) => report.summary)).toEqual(["picked it up again", "summary of done"]);
    const messages = await sent(job.agent.id, run.sessionIds[0]!);
    expect(messages.some((text) => text.includes("Your work on this step was cut short"))).toBe(true);
    expect((await client.agent(job.agent.id)).state).toBe("running");
  });

  it("gives up on a step after the agent has died on it too many times", async () => {
    const job = await draw([task("one", "crash")]);
    await wakeUp(job);
    const run = await waitRun(job, ended, 30_000);
    expect(run.state).toBe("stopped");
    expect(run.reason).toContain("was cut short 4 times");
  }, 40_000);

  it("carries a step on after Catervas restarts the agent", async () => {
    const job = await draw([task("one", "hang, done after the restart")]);
    await wakeUp(job);
    await waitRun(job, (run) => run.state === "running" && run.sessionIds.length === 1);
    await client.waitForAgent(job.agent.id, (view) => view.activity === "busy");
    await client.call("POST", `/api/agents/${job.agent.id}/restart`);
    const run = await waitRun(job, ended);
    expect(run.state).toBe("done");
    expect(run.reports[0]!.summary).toBe("after the restart");
    // The run sent the step again itself: the usual "carry on" message was not also written.
    const messages = await sent(job.agent.id, run.sessionIds[0]!);
    expect(messages).toHaveLength(2);
    expect(messages[1]).toContain("Your work on this step was cut short");
    // Picked up again, the run's conversation is still at low effort.
    expect(await client.ask(job.agent.id, run.sessionIds[0]!, "effort")).toBe("low");
  });

  it("goes on with a run when Catervas itself was restarted while the agent worked", async () => {
    // The agent works until the test says Catervas is back. It used to work for a fixed 1.2 seconds, and on a busy
    // computer the restart took longer: its report then found nothing listening, and the step was rightly sent again.
    const job = await draw([task("one", "until back"), task("two", "done after the daemon came back")]);
    await wakeUp(job);
    await waitRun(job, (run) => run.state === "running" && run.sessionIds.length === 1);
    await client.waitForAgent(job.agent.id, (view) => view.activity === "busy");
    await client.daemon.close();
    client = await boot();
    const fake = path.join(agentPaths(job.agent.id, home).home, ".fake");
    fs.mkdirSync(fake, { recursive: true });
    fs.writeFileSync(path.join(fake, "back"), "");
    const run = await waitRun(job, ended);
    expect(run.state).toBe("done");
    expect(run.reports.map((report) => report.summary)).toEqual(["took a while", "after the daemon came back"]);
    expect(await sent(job.agent.id, run.sessionIds[0]!)).toHaveLength(2);
  });

  it("sends a step again when the agent reported it while Catervas was away", async () => {
    const job = await draw([task("one", "slow 300, done reported the second time")]);
    await wakeUp(job);
    await waitRun(job, (run) => run.state === "running" && run.sessionIds.length === 1);
    await client.waitForAgent(job.agent.id, (view) => view.activity === "busy");
    await client.daemon.close();
    // The agent finishes and tries to report while nothing is listening.
    await sleep(900);
    client = await boot();
    const run = await waitRun(job, ended);
    expect(run.state).toBe("done");
    expect(run.reports[0]!.summary).toBe("reported the second time");
  });

  it("still holds a question after Catervas was restarted, and goes on when it is answered", async () => {
    const job = await draw([task("one", "done"), { key: "ok", kind: "ask", instructions: "Go on?", approve: "two" }, task("two", "done went on")]);
    await wakeUp(job);
    await waitRun(job, (run) => run.state === "asking");
    await client.daemon.close();
    client = await boot();
    const view = await client.waitForAgent(job.agent.id, (agent) => agent.pendingPermissions.length > 0);
    expect(view.pendingPermissions).toHaveLength(1);
    await answer(job.agent, "approve");
    const run = await waitRun(job, ended);
    expect(run.state).toBe("done");
    expect(run.reports.at(-1)!.summary).toBe("went on");
  });

  it("catches up on a wake-up that came while Catervas was off, and wakes a stopped agent for it", async () => {
    const job = await draw([task("one", "done caught up")]);
    await wakeUp();
    await switchOn(job, true);
    await client.call("POST", `/api/agents/${job.agent.id}/stop`);
    client.daemon.manager.jobs.tick();
    await client.daemon.close();
    // Three hours pass the next wake-up time while nothing is running.
    clock.offset = nextNoon() + 3 * 3_600_000 - Date.now();
    client = await boot();
    const run = await waitRun(job, ended);
    expect(run).toMatchObject({ state: "done", trigger: "catch-up" });
    const [opening] = await sent(job.agent.id, run.sessionIds[0]!);
    expect(opening).toContain("to catch up on a wake-up that came while Catervas was off");
    await client.waitForAgent(job.agent.id, (view) => view.state === "stopped");
  });

  it("notes a wake-up as missed when Catervas was off for more than twelve hours after it", async () => {
    const job = await draw([task("one", "done")]);
    await wakeUp();
    await switchOn(job, true);
    client.daemon.manager.jobs.tick();
    await client.daemon.close();
    clock.offset = nextNoon() + 13 * 3_600_000 - Date.now();
    client = await boot();
    const run = await waitRun(job, ended);
    expect(run.state).toBe("missed");
    expect(run.reason).toContain("more than twelve hours old");
    // The one after it runs as usual.
    await wakeUp(job);
    expect((await waitRun(job, (each) => each.id !== run.id && ended(each))).state).toBe("done");
  });
});

describe("limits on a run", () => {
  it("stops a run that has worked for longer than a run may", async () => {
    await client.daemon.close();
    client = await boot({ workMs: 400 });
    const job = await draw([task("one", "hang")]);
    await wakeUp(job);
    const run = await waitRun(job, ended);
    // Compared as a whole, so that a run that ended some other way says how. It failed once, on 19 November
    // 2026, in under 200 ms, so before the limit could have been reached; 25 runs since have not repeated it.
    expect(run).toMatchObject({ state: "stopped", reason: expect.stringContaining("of work in one run") });
    await client.waitForAgent(job.agent.id, (view) => view.activity === "idle");
  });

  // A run that asked at night was ended after four hours, before the person could answer in the morning.
  it("keeps a run that waits for the person's Yes, for as long as they need and over a restart of Catervas", async () => {
    await client.daemon.close();
    client = await boot({ tickMs: 200 });
    // The choice of the person stays over the restart too.
    await client.call("PUT", "/api/question-settings", { runs: "always" });
    const job = await draw([task("one", "command gh pr list")], { create: { approvals: "ask" } });
    await wakeUp(job);
    await client.waitForAgent(job.agent.id, (view) => view.pendingPermissions.length > 0);
    const kept = async () => {
      clock.offset += 60 * 60_000;
      await sleep(1_000);
      expect((await status(job)).run).toMatchObject({ state: "running", asks: expect.any(String) });
    };
    await kept();
    await client.daemon.close();
    client = await boot({ tickMs: 200 });
    await client.waitForAgent(job.agent.id, (view) => view.pendingPermissions.length > 0);
    await kept();
    expect(await client.call("GET", "/api/question-settings")).toMatchObject({ runs: "always" });
    await answer(job.agent, "allow");
    expect(await waitRun(job, ended)).toMatchObject({ state: "done" });
    await client.call("PUT", "/api/question-settings", { runs: "never" });
  });

  it("skips a run whose agent stays busy for as long as the run can wait", async () => {
    await client.daemon.close();
    client = await boot({ busyWaitMs: 300 });
    const job = await draw([task("one", "done")]);
    const own = await client.newSession(job.agent.id);
    await client.prompt(job.agent.id, own.id, "stream 60 20");
    await client.waitForAgent(job.agent.id, (view) => view.activity === "busy");
    await wakeUp(job);
    const run = await waitRun(job, ended);
    expect(run.state).toBe("skipped");
    expect(run.reason).toContain("was busy with something else");
    // The person's own reply was not disturbed.
    const events = await client.waitForEvents(job.agent.id, (all) => all.some((stored) => stored.sessionId === own.id && stored.event.type === "turn.end"));
    expect(events.find((stored) => stored.sessionId === own.id && stored.event.type === "turn.end")!.event).toMatchObject({ reason: "done" });
  });
});

describe("jobs of a workspace", () => {
  let group: GroupView;
  let alice: AgentView;
  let bob: AgentView;
  const servers = new Map<string, { url: string; authorization: string }>();

  async function tool(agent: AgentView, name: string, args: Record<string, unknown> = {}): Promise<any> {
    if (!servers.has(agent.id)) {
      const session = await client.newSession(agent.id);
      const list = JSON.parse(await client.ask(agent.id, session.id, "connectors"));
      const server = list.find((each: { name: string }) => each.name === WORKSPACE_CONNECTOR);
      servers.set(agent.id, { url: server.url, authorization: server.headers[0].value });
    }
    const server = servers.get(agent.id)!;
    const response = await fetch(server.url, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: server.authorization },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    });
    const { result } = await response.json();
    return result.isError ? { error: result.content[0].text } : JSON.parse(result.content[0].text);
  }

  beforeAll(async () => {
    group = await client.call<GroupView>("POST", "/api/groups", { name: "runs" });
    alice = await client.createAgent({ name: "alice-runs", groupId: group.id, approvals: "auto-all" });
    // A workspace holds one agent that the person talks to, alice; bob only runs jobs, and is started for this test.
    bob = await client.createAgent({ name: "bob-runs", groupId: group.id, approvals: "auto-all", jobsOnly: true });
    await client.call("POST", `/api/agents/${bob.id}/start`);
  });

  const asked = { name: "Morning check", schedule: { days: "every day", time: "12:00" }, steps: [{ key: "look", kind: "task", instructions: "Look.\nfake: done looked" }] };

  it("switches on a job the person asked an agent for, and runs it with the agent chosen, woken if it is stopped", async () => {
    const made = await tool(alice, "create_job", { ...asked, runner: "bob-runs" });
    expect(made).toMatchObject({ on: true, ready: true, runBy: "bob-runs" });
    expect(made.message).toContain("switched on: it wakes up every day at 12:00");
    const job = { id: made.id as string };
    expect(await status(job)).toMatchObject({ enabled: true, ready: true });
    expect((await tool(alice, "list_jobs")).jobs).toEqual([expect.objectContaining({ name: "Morning check", on: true })]);

    await client.call("POST", `/api/agents/${bob.id}/stop`);
    await wakeUp(job);
    const run = await waitRun(job, ended);
    expect(run).toMatchObject({ state: "done", agentId: bob.id });
    expect(run.reports[0]!.summary).toBe("looked");
    await client.waitForAgent(bob.id, (view) => view.state === "stopped");
    // Alice, who only set it up, was not involved.
    expect((await client.call<SessionView[]>("GET", `/api/agents/${alice.id}/sessions`)).every((session) => session.job === null)).toBe(true);
  });

  it("lets an agent set a job up switched off, and switch it on later without changing it", async () => {
    const made = await tool(alice, "create_job", { ...asked, name: "Later", on: false });
    expect(made).toMatchObject({ on: false });
    expect(made.message).toContain("switched off");
    const read = await tool(alice, "read_job", { job: made.id });
    expect(read.on).toBe(false);
    const { id: _id, runner: _runner, on: _on, effort: _effort, effortsOffered: _offered, ...description } = read;
    expect(await tool(alice, "update_job", { job: made.id, ...description })).toMatchObject({ on: false });
    expect(await tool(alice, "update_job", { job: made.id, ...description, on: true })).toMatchObject({ on: true });
    expect((await tool(alice, "update_job", { job: made.id, ...description, on: "yes" })).error).toContain('"on" must be true or false');
  });

  it("does not run a job whose agent has left the workspace", async () => {
    const made = await tool(alice, "create_job", { ...asked, name: "Orphan", runner: "bob-runs" });
    const job = { id: made.id as string };
    await client.call("DELETE", `/api/agents/${bob.id}`);
    expect(await status(job)).toMatchObject({ enabled: true, ready: false });
    await wakeUp(job);
    const run = await waitRun(job, ended);
    expect(run.state).toBe("skipped");
    expect(run.reason).toContain("no longer in the workspace");
  });

  it("starts a copy of an agent with its jobs switched off", async () => {
    const job = await draw([task("one", "done")]);
    const copy = await client.call<AgentView>("POST", `/api/agents/${job.agent.id}/duplicate`);
    const all = await statuses();
    expect(all.find((each) => each.agentId === job.agent.id)).toMatchObject({ enabled: true });
    const copied = all.filter((each) => each.agentId === copy.id);
    expect(copied).toHaveLength(1);
    expect(copied[0]).toMatchObject({ enabled: false });
  });
});
