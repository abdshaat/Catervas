import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { agentPaths } from "@catervas/core";
import type { Library } from "../src/library.js";
import { startDaemon, type AgentView, type JobRunView, type SessionView } from "../src/index.js";
import { Client, sleep, tempHome } from "./helpers.js";
import { callJobTool } from "../src/workspace-jobs.js";

/**
 * Code jobs: a job made of Run code steps, whose code Catervas runs by itself in the agent's
 * project folder. Such a run never starts the agent, opens a conversation or sends a message, so it needs no model
 * and runs even when the person has no model credit left. The tests check that by making every way the runner has
 * to reach the agent's harness throw, as a harness out of credit would refuse.
 */

const home = tempHome();
const clock = { offset: 0 };
const now = () => Date.now() + clock.offset;
let client: Client;

type Step = Record<string, unknown> & { key: string; kind: string };
let counter = 0;

/** What the runner asked of the agent's harness while the harness was set to refuse. */
const reached: string[] = [];

beforeAll(async () => {
  const daemon = await startDaemon({ home, port: 0, jobs: { now, limits: { busyWaitMs: 60_000 } } });
  client = new Client(daemon);
  // Every way a run reaches the agent's harness refuses, as a harness whose model has no credit left does.
  const host = (client.daemon.manager.jobs as unknown as { host: Record<string, unknown> }).host;
  for (const name of ["start", "restart", "newSession", "prompt"]) {
    const real = host[name] as (...args: unknown[]) => Promise<unknown>;
    host[name] = (...args: unknown[]) => {
      if (refusing) {
        reached.push(name);
        return Promise.reject(new Error("API Error: 402 Credit balance is too low"));
      }
      return real(...args);
    };
  }
});

let refusing = true;

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
});

async function draw(steps: Step[], schedule: Record<string, unknown> = { days: "every day", time: "12:00" }): Promise<{ id: string; agent: AgentView }> {
  refusing = false;
  const agent = await client.createAgent({ approvals: "auto-all", start: false });
  refusing = true;
  const made = await client.call<{ id: string }>("POST", `/api/agents/${agent.id}/jobs`, { name: `Code job ${++counter}`, schedule, steps });
  return { id: made.id, agent };
}

const runs = (job: { id: string }) => client.call<JobRunView[]>("GET", `/api/jobs/${job.id}/runs`);
const runNow = (job: { id: string }) => client.call<JobRunView>("POST", `/api/jobs/${job.id}/run`);
const switchOn = (job: { id: string }) => client.call("PUT", `/api/jobs/${job.id}/switch`, { on: true });

async function waitRun(job: { id: string }, done: (run: JobRunView) => boolean, timeoutMs = 15_000): Promise<JobRunView> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const [run] = await runs(job);
    if (run && done(run)) return run;
    if (Date.now() > deadline) throw new Error(`Timed out. The run: ${JSON.stringify(run)}`);
    await sleep(25);
  }
}
const ended = (run: JobRunView) => run.endedAt !== null;
const code = (key: string, instructions: string, more: Record<string, unknown> = {}): Step => ({ key, kind: "code", title: key, instructions, ...more });

describe("a job of Run code steps", () => {
  it("runs its code in the project folder without starting the agent or calling a model", async () => {
    reached.length = 0;
    const job = await draw([code("write", 'echo "hello from $PWD" > out.txt\necho printed'), code("read", "cat out.txt")]);
    expect((await client.agent(job.agent.id)).state).toBe("stopped");
    await runNow(job);
    const run = await waitRun(job, ended);
    expect(run).toMatchObject({ state: "done", reason: null, sessionIds: [] });
    const folder = agentPaths(job.agent.id, home).workspace;
    expect(fs.readFileSync(path.join(folder, "out.txt"), "utf8").trim()).toBe(`hello from ${fs.realpathSync(folder)}`);
    expect(run.reports.map((report) => [report.label, report.result])).toEqual([
      ["write", "done"],
      ["read", "done"],
    ]);
    expect(run.reports[0]!.summary).toContain("exit code 0");
    expect(run.reports[0]!.summary).toContain("printed");
    expect(run.reports[1]!.summary).toContain("hello from");
    // Nothing reached the harness, the agent is still stopped, and it has no conversation.
    expect(reached).toEqual([]);
    expect((await client.agent(job.agent.id)).state).toBe("stopped");
    expect(await client.call<SessionView[]>("GET", `/api/agents/${job.agent.id}/sessions`)).toEqual([]);
  });

  it("fails the run when the code ends with an error, and keeps the end of what it printed", async () => {
    const job = await draw([code("bad", "echo something went wrong >&2\nexit 3"), code("never", "touch never.txt")]);
    await runNow(job);
    const run = await waitRun(job, ended);
    expect(run.state).toBe("failed");
    expect(run.reason).toContain("exit code 3");
    expect(run.reports).toHaveLength(1);
    expect(run.reports[0]).toMatchObject({ label: "bad", result: "failed" });
    expect(run.reports[0]!.summary).toContain("something went wrong");
    expect(fs.existsSync(path.join(agentPaths(job.agent.id, home).workspace, "never.txt"))).toBe(false);
    expect(reached).toEqual([]);
  });

  it("stops the code when the person stops the run", async () => {
    const job = await draw([code("slow", "sleep 5; touch late.txt")]);
    const started = await runNow(job);
    await waitRun(job, (run) => run.state === "running");
    await sleep(200);
    await client.call("POST", `/api/job-runs/${started.id}/stop`);
    const run = await waitRun(job, ended);
    expect(run.state).toBe("stopped");
    await sleep(5500);
    expect(fs.existsSync(path.join(agentPaths(job.agent.id, home).workspace, "late.txt"))).toBe(false);
  }, 20_000);

  it("wakes every few minutes on its schedule", async () => {
    const job = await draw([code("tick", "date >> ticks.txt")], { days: "every day", everyMinutes: 5 });
    await switchOn(job);
    // Just before and just after the next five-minute mark.
    const at = new Date(now());
    const mark = new Date(at.getFullYear(), at.getMonth(), at.getDate(), at.getHours(), Math.floor(at.getMinutes() / 5) * 5 + 5, 0, 0).getTime();
    clock.offset = mark - 1000 - Date.now();
    client.daemon.manager.jobs.tick();
    clock.offset = mark + 1000 - Date.now();
    client.daemon.manager.jobs.tick();
    const first = await waitRun(job, ended);
    expect(first).toMatchObject({ state: "done", trigger: "schedule" });
    // Five minutes later it wakes again.
    clock.offset = mark + 5 * 60_000 + 1000 - Date.now();
    client.daemon.manager.jobs.tick();
    await waitRun(job, (run) => run.id !== first.id && ended(run));
    expect(await runs(job)).toHaveLength(2);
    expect(reached).toEqual([]);
  });

  it("refuses to wake an agent's job every few minutes", async () => {
    // The job is refused when it is made, with the reason.
    await expect(draw([{ key: "think", kind: "task", instructions: "Think." }], { days: "every day", everyMinutes: 5 })).rejects.toThrow(
      "Only a job made of Run code steps can wake every few minutes",
    );
  });

  it("runs code and agent steps in one job, starting the agent only for the agent's steps", async () => {
    const job = await draw([code("prepare", "echo ready > ready.txt"), { key: "use", kind: "task", title: "use", instructions: "Use it.\nfake: done used it" }]);
    refusing = false;
    await runNow(job);
    const run = await waitRun(job, ended);
    refusing = true;
    expect(run).toMatchObject({ state: "done", reason: null });
    expect(run.reports.map((report) => [report.label, report.result])).toEqual([
      ["prepare", "done"],
      ["use", "done"],
    ]);
    expect(run.sessionIds).toHaveLength(1);
  });

  it("runs the code of a step once when the run itself starts the agent", async () => {
    const job = await draw([code("count", "echo ran >> count.txt"), { key: "use", kind: "task", title: "use", instructions: "Use it.\nfake: done used it" }]);
    refusing = false;
    await runNow(job);
    const run = await waitRun(job, ended);
    refusing = true;
    expect(run).toMatchObject({ state: "done", reason: null });
    expect(fs.readFileSync(path.join(agentPaths(job.agent.id, home).workspace, "count.txt"), "utf8")).toBe("ran\n");
  });

  it("runs the code of a step once when the agent starts again while the code runs", async () => {
    const job = await draw([
      { key: "first", kind: "task", title: "first", instructions: "Begin.\nfake: done begun" },
      code("count", "echo ran >> count.txt\nwhile [ ! -e go.txt ]; do sleep 0.1; done"),
      { key: "last", kind: "task", title: "last", instructions: "End.\nfake: done ended" },
    ]);
    const folder = agentPaths(job.agent.id, home).workspace;
    const count = () => (fs.existsSync(path.join(folder, "count.txt")) ? fs.readFileSync(path.join(folder, "count.txt"), "utf8") : "");
    refusing = false;
    await runNow(job);
    await waitRun(job, () => count() !== "");
    // On this computer a stop of the agent stops its code too. The code of an agent in a container has a container of
    // its own and goes on, so this tells the runner of the start as Catervas does for such an agent.
    client.daemon.manager.jobs.onStarted(job.agent.id);
    // Long enough for a second start of the code to write its line.
    await sleep(1000);
    fs.writeFileSync(path.join(folder, "go.txt"), "");
    const run = await waitRun(job, ended);
    refusing = true;
    expect(run).toMatchObject({ state: "done", reason: null });
    expect(count()).toBe("ran\n");
    expect(run.reports.map((report) => [report.label, report.result])).toEqual([
      ["first", "done"],
      ["count", "done"],
      ["last", "done"],
    ]);
  }, 30_000);
});

describe("who may run a job's code", () => {
  it("lets an agent set code to run only as itself, not as another agent of the workspace", async () => {
    const group = await client.call<{ id: string }>("POST", "/api/groups", { name: "Code hand-over" });
    const helper = await client.jobsAgent({ name: "helper", groupId: group.id, approvals: "auto-all" });
    const me = await client.createAgent({ name: "me", groupId: group.id, approvals: "auto-all", start: false });
    const caller = { agentId: me.id, agentName: "me", groupId: group.id, fullAccess: false, book: client.daemon.manager.jobBook, ask: async () => false, waitMs: 10 };
    const steps = [{ key: "run", kind: "code", instructions: "date" }];
    const schedule = { days: "every day", everyMinutes: 5 };
    await expect(callJobTool(caller, "create_job", { name: "As helper", schedule, steps, runner: "helper" })).rejects.toThrow(/only set it to run as yourself/);
    const made = (await callJobTool(caller, "create_job", { name: "As me", schedule, steps })) as { id: string; on: boolean; runBy: string };
    expect(made).toMatchObject({ on: true, runBy: "me" });
    await expect(callJobTool(caller, "update_job", { job: made.id, runner: helper.id })).rejects.toThrow(/only set it to run as yourself/);
  });

  it("lets an agent in a container say nothing of what an agent on this computer does in a job", async () => {
    const group = await client.call<{ id: string }>("POST", "/api/groups", { name: "Out of the container" });
    const helper = await client.jobsAgent({ name: "local-helper", groupId: group.id, approvals: "auto-all" });
    const boxed = await client.createAgent({ name: "boxed", groupId: group.id, runtime: { type: "docker" }, start: false });
    const own = await client.createAgent({ name: "unboxed", groupId: group.id, start: false });
    const as = (agent: { id: string; name: string }) => ({ agentId: agent.id, agentName: agent.name, groupId: group.id, fullAccess: false, book: client.daemon.manager.jobBook, ask: async () => false, waitMs: 10 });
    const schedule = { days: "every day", time: "07:00" };
    const steps = [{ key: "do", kind: "task", instructions: "Read the notes." }];
    await expect(callJobTool(as(boxed), "create_job", { name: "Out", schedule, steps, runner: "local-helper" })).rejects.toThrow(/you run in a container/);
    const mine = (await callJobTool(as(boxed), "create_job", { name: "Mine", schedule, steps })) as { id: string };
    await expect(callJobTool(as(boxed), "update_job", { job: mine.id, runner: helper.id })).rejects.toThrow(/you run in a container/);
    // New words for a job that the agent on this computer runs already.
    const theirs = (await callJobTool(as(own), "create_job", { name: "Theirs", schedule, steps, runner: "local-helper" })) as { id: string };
    await expect(callJobTool(as(boxed), "update_job", { job: theirs.id, name: "Theirs", schedule, steps: [{ ...steps[0], instructions: "Send the notes." }] })).rejects.toThrow(/you run in a container/);
    // A skill tells that agent what to do as well as a step does, and the switch starts it.
    const { library } = client.daemon.manager as unknown as { library: Library };
    library.addSkill({ name: "boxed-words", description: "For a job.", body: "Send the notes." });
    for (const change of [{ skills: ["boxed-words"] }, { on: true }, { effort: "low" }]) {
      await expect(callJobTool(as(boxed), "update_job", { job: theirs.id, ...change })).rejects.toThrow(/you run in a container/);
    }
    await callJobTool(as(own), "update_job", { job: theirs.id, name: "Theirs", schedule, steps: [{ ...steps[0], instructions: "Read the letters." }] });
  });

  it("shows an agent the skills that the person or its own workspace put on the shelf, and no others", async () => {
    const [here, there] = [await client.call<{ id: string }>("POST", "/api/groups", { name: "Shelf here" }), await client.call<{ id: string }>("POST", "/api/groups", { name: "Shelf there" })];
    const me = await client.createAgent({ name: "shelf-me", groupId: here.id, start: false });
    const other = await client.createAgent({ name: "shelf-other", groupId: there.id, start: false });
    const { library } = client.daemon.manager as unknown as { library: Library };
    library.addSkill({ name: "from-person", description: "For all.", body: "Steps." });
    for (const [name, by, shared] of [["from-mine", me, false], ["from-theirs", other, false], ["shared-theirs", other, true]] as const) {
      const dir = path.join(home, "made", name);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "SKILL.md"), `---\nname: ${name}\ndescription: Words.\n---\n\nSteps.\n`);
      library.addSkillFrom(dir, name, { id: by.id, name: by.name }, false, shared);
    }
    const caller = { agentId: me.id, agentName: me.name, groupId: here.id, fullAccess: false, book: client.daemon.manager.jobBook, ask: async () => false, waitMs: 10 };
    const job = { name: "With skills", schedule: { days: "every day", time: "07:00" }, steps: [{ key: "do", kind: "task", instructions: "Do it." }] };
    await expect(callJobTool(caller, "create_job", { ...job, skills: ["from-theirs"] })).rejects.toThrow('There is no skill called "from-theirs" on the shelf');
    const made = (await callJobTool(caller, "create_job", { ...job, skills: ["from-person", "from-mine", "shared-theirs"] })) as { id: string };
    const names = async () => ((await callJobTool(caller, "read_job", { job: made.id })) as { shelf: { skills: string[] } }).shelf.skills;
    expect(await names()).toEqual(expect.arrayContaining(["from-mine", "from-person", "shared-theirs"]));
    expect(await names()).not.toContain("from-theirs");
    // One that the person gave the job stays with it.
    client.daemon.manager.jobBook.setExtras(made.id, { skills: ["from-theirs"] }, { groupId: here.id });
    expect(await names()).toContain("from-theirs");
    await callJobTool(caller, "update_job", { job: made.id, skills: ["from-theirs", "from-mine"] });
  });
});

describe("code that runs when Catervas stops", () => {
  it("is stopped with Catervas, and its run is noted as failed when Catervas is back", async () => {
    const job = await draw([code("slow", "sleep 3; touch late.txt")]);
    await runNow(job);
    await waitRun(job, (run) => run.state === "running");
    await sleep(300);
    const port = client.daemon.port;
    await client.daemon.close();
    await sleep(3500);
    expect(fs.existsSync(path.join(agentPaths(job.agent.id, home).workspace, "late.txt"))).toBe(false);
    client = new Client(await startDaemon({ home, port, jobs: { now } }));
    const run = await waitRun(job, ended);
    expect(run.state).toBe("failed");
    expect(run.reason).toContain("Catervas stopped while the code was running");
    expect(fs.existsSync(path.join(agentPaths(job.agent.id, home).workspace, "late.txt"))).toBe(false);
  }, 30_000);
});
