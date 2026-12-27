import { afterEach, describe, expect, it } from "vitest";
import { buildWorkflow, type Workflow } from "@catervas/core";
import { JobRunner, type JobHost, type JobStatus } from "../src/job-runs.js";
import { Store, type JobRunRecord, type JobRunState } from "../src/store.js";

/**
 * Each change of a run tells open dashboards how every job stands. What is told is the same as what `/api/jobs`
 * answers, without the reports, which no screen reads there, and it is read without the long parts of the runs.
 */

const open: { close(): void }[] = [];
afterEach(() => {
  for (const each of open.splice(0).reverse()) each.close();
});

const REPORT = "what the step said ".repeat(20);

function workflow(id: string): Workflow {
  let made = 0;
  return buildWorkflow(
    { name: `Job ${id}`, schedule: { days: [1], time: "07:00" }, steps: [{ key: "a", kind: "code", title: "Check", instructions: "true" }] } as never,
    { id, x: 0, y: 0, runnerId: null },
    (prefix: string) => `${prefix}_${++made}`,
  );
}

function setUp() {
  const store = new Store(":memory:");
  (store as unknown as { db: { exec(sql: string): void } }).db.exec("PRAGMA foreign_keys = OFF");
  const sessions = new Set<string>();
  store.getSession = ((_agentId: string, id: string) => (sessions.has(id) ? { id } : null)) as unknown as Store["getSession"];
  const host = {
    agent: () => ({ state: "stopped", spec: { name: "A", harness: { id: "fake" } } }),
    members: () => [],
    efforts: () => null,
    busy: () => [],
    asking: () => true,
    unsettled: () => true,
    settled: () => new Promise(() => undefined),
    runCode: () => new Promise(() => undefined),
  } as unknown as JobHost;
  const runner = new JobRunner(store, host);
  open.push(store, runner);
  const add = (id: string, enabled = true) =>
    store.insertJob({ id, ownerId: "owner", owner: { agentId: `ag_${id}` }, workflow: workflow(id), effort: "low", enabled, now: 1 });
  return { store, runner, sessions, add };
}

function run(jobId: string, id: string, state: JobRunState, more: Partial<JobRunRecord> & { sessionIds?: string[]; pass?: number } = {}): JobRunRecord {
  const { sessionIds = [], pass = 1, ...rest } = more;
  const steps = workflow(jobId);
  return {
    id,
    ownerId: "owner",
    jobId,
    agentId: `ag_${jobId}`,
    name: `Job ${jobId}`,
    state,
    reason: null,
    trigger: "schedule",
    dueAt: 5,
    createdAt: 10,
    startedAt: 11,
    endedAt: 12,
    workflow: steps,
    progress: {
      pass,
      stepId: steps.steps.find((step) => step.kind === "code")!.id,
      code: null,
      message: null,
      stepsInPass: 1,
      result: null,
      reminded: false,
      carriedOn: 0,
      changes: {},
      reports: [{ stepId: "x", label: "Check", pass, result: "done", summary: REPORT, at: 12 }] as never,
      sessionId: sessionIds.at(-1) ?? null,
      sessionIds,
      questionId: null,
      startedAgent: false,
      ownerChatted: false,
      workMs: 0,
      waitingSince: null,
      effort: null,
      model: null,
      skills: [],
    } as never,
    ...rest,
  };
}

/** What `/api/jobs` answers, without the reports. */
const lean = (all: JobStatus[]) => all.map((each) => ({ ...each, run: each.run && { ...each.run, reports: [] }, last: each.last && { ...each.last, reports: [] } }));

function told(runner: JobRunner): JobStatus[] {
  let heard: JobStatus[] | null = null;
  const listen = (jobs: JobStatus[]) => void (heard = jobs);
  runner.on("jobs", listen);
  runner.refresh();
  runner.off("jobs", listen);
  return heard!;
}

describe("the news of the jobs", () => {
  it("is what /api/jobs answers, without the reports, on many random histories", () => {
    let state = 77;
    const pick = (below: number) => {
      state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
      return Math.floor((state / 2 ** 32) * below);
    };
    const ended: JobRunState[] = ["done", "failed", "stopped", "skipped", "missed"];
    for (let round = 0; round < 40; round += 1) {
      const { store, runner, sessions, add } = setUp();
      for (let j = 0; j < 4; j += 1) {
        const id = `j${j}`;
        add(id, pick(2) === 0);
        const count = pick(12);
        const going = pick(3) === 0 ? count - 1 : -1;
        for (let r = 0; r < count; r += 1) {
          const sessionIds = Array.from({ length: pick(3) }, (_, i) => `s_${j}_${r}_${i}`);
          for (const each of sessionIds) if (pick(2) === 0) sessions.add(each);
          store.insertRun(
            run(id, `run_${j}_${r}`, r === going ? (["running", "asking"] as const)[pick(2)]! : ended[pick(5)]!, {
              sessionIds,
              pass: 1 + pick(3),
              // Runs of one moment are told apart by the order they were written in.
              createdAt: 100 + pick(5),
              startedAt: pick(4) === 0 ? null : 101,
              endedAt: r === going ? null : 102 + r,
              reason: pick(2) === 0 ? null : "Why.",
              agentId: pick(5) === 0 ? null : `ag_${id}`,
              dueAt: pick(2) === 0 ? null : 99,
            }),
          );
        }
      }
      runner.boot();
      const news = told(runner);
      expect(news, `round ${round}`).toEqual(lean(runner.statuses()));
      expect(news).toHaveLength(4);
    }
  });

  it("reads no run whole, and holds nothing of what the steps said", () => {
    const { store, runner, add } = setUp();
    for (let j = 0; j < 5; j += 1) {
      add(`j${j}`);
      for (let r = 0; r < 20; r += 1) store.insertRun(run(`j${j}`, `run_${j}_${r}`, "done", { createdAt: r }));
    }
    let whole = 0;
    const read = store.runsOfJob.bind(store);
    store.runsOfJob = (jobId, limit) => {
      const runs = read(jobId, limit);
      whole += runs.length;
      return runs;
    };
    const news = told(runner);
    expect(news.map((each) => each.last?.id)).toEqual(["run_0_19", "run_1_19", "run_2_19", "run_3_19", "run_4_19"]);
    expect(whole).toBe(0);
    expect(JSON.stringify(news)).not.toContain(REPORT);
    // The answer of /api/jobs keeps the reports.
    expect(runner.statuses()[0]!.last!.reports[0]!.summary).toBe(REPORT);
  });

  it("tells the first change of a run at once, and the last of many a moment later", async () => {
    const { store, runner, add } = setUp();
    add("a");
    // Each switch counts as a change, as each step of a run does.
    const change = () => runner.setEnabled("a", true);
    const heard: JobStatus[][] = [];
    runner.on("jobs", (jobs) => heard.push(jobs));
    change();
    expect(heard).toHaveLength(1);
    for (let i = 0; i < 50; i += 1) {
      store.insertRun(run("a", `run_${i}`, "done", { createdAt: i }));
      change();
    }
    for (let tries = 0; heard.at(-1)![0]!.last?.id !== "run_49" && tries < 200; tries += 1) await new Promise((resolve) => setTimeout(resolve, 5));
    expect(heard.at(-1)![0]!.last?.id).toBe("run_49");
    expect(heard.length).toBeLessThan(10);
    // What a person changes, such as a new job, is told at once in any case.
    add("b");
    change();
    runner.refresh();
    expect(heard.at(-1)).toHaveLength(2);
    change();
    runner.close();
    const before = heard.length;
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(heard).toHaveLength(before);
  });

  it("goes on after the jobs could not be read once", async () => {
    const { store, runner, add } = setUp();
    add("a");
    let heard = 0;
    runner.on("jobs", () => (heard += 1));
    const read = store.lastRuns.bind(store);
    store.lastRuns = () => {
      throw new Error("The database is busy.");
    };
    expect(() => runner.setEnabled("a", false)).not.toThrow();
    store.lastRuns = read;
    runner.setEnabled("a", true);
    for (let tries = 0; heard === 0 && tries < 200; tries += 1) await new Promise((resolve) => setTimeout(resolve, 5));
    expect(heard).toBe(1);
  });
});
