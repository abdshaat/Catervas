import { describe, expect, it } from "vitest";
import type { Workflow } from "@catervas/core";
import type { JobRunView, JobStatus } from "@catervas/daemon";
import {
  ago,
  byNextWake,
  countStates,
  frequencyWords,
  jobOutline,
  jobScopes,
  jobState,
  jobsOnBoard,
  nextWake,
  recentConversations,
  runningCount,
  runWords,
  stateKey,
  triggerWords,
  wakeWords,
} from "../src/overview.js";

// Thursday 12 November 2026, 09:30 in the computer's own time.
const now = new Date(2026, 10, 12, 9, 30);

function workflow(overrides: Partial<Workflow> = {}): Workflow {
  return {
    id: "w1",
    name: "Ticket triage",
    x: 0,
    y: 0,
    width: 600,
    height: 400,
    runnerId: "a1",
    needs: [],
    steps: [
      { id: "s1", kind: "wake", x: 0, y: 0, width: 160, height: 60, title: "", instructions: "", allowChanges: false, agentId: null, schedule: { days: [1, 2, 3, 4, 5], time: "07:00" } },
      { id: "s2", kind: "task", x: 0, y: 100, width: 160, height: 60, title: "Read tickets", instructions: "Read the new tickets.", allowChanges: false, agentId: null },
      { id: "s3", kind: "note", x: 0, y: 200, width: 160, height: 60, title: "", instructions: "", allowChanges: false, agentId: null },
      { id: "s4", kind: "end", x: 0, y: 300, width: 160, height: 60, title: "", instructions: "", allowChanges: false, agentId: null },
    ],
    links: [
      { id: "l1", from: "s1", to: "s2", exit: "next", repeat: false },
      { id: "l2", from: "s2", to: "s4", exit: "next", repeat: false },
    ],
    ...overrides,
  };
}

describe("what a job's card says", () => {
  it("lists the steps that do something in the order a run reaches them, not the order they were made", () => {
    const base = workflow();
    const step = (id: string, kind: "task" | "check" | "ask", title: string, instructions: string) => ({
      ...base.steps[1]!,
      id,
      kind,
      title,
      instructions,
    });
    const outline = jobOutline({
      steps: [
        step("loose", "task", "", "Never reached."),
        step("ask", "ask", "Approve the replies", "May I send these?"),
        base.steps[0]!,
        step("check", "check", "", " Are there new tickets? "),
        base.steps[2]!,
        base.steps[3]!,
      ],
      links: [
        { id: "l1", from: "s1", to: "check", exit: "next", repeat: false },
        { id: "l2", from: "check", to: "ask", exit: "yes", repeat: false },
        { id: "l3", from: "check", to: "s4", exit: "no", repeat: false },
        { id: "l4", from: "ask", to: "check", exit: "approve", repeat: true },
      ],
    });
    expect(outline).toEqual([
      { id: "check", kind: "check", label: "Check", instructions: "Are there new tickets?" },
      { id: "ask", kind: "ask", label: "Approve the replies", instructions: "May I send these?" },
      { id: "loose", kind: "task", label: "Task", instructions: "Never reached." },
    ]);
  });
  it("says how often a schedule wakes up", () => {
    expect(frequencyWords({ days: [0, 1, 2, 3, 4, 5, 6] })).toBe("Once a day");
    expect(frequencyWords({ days: [1, 2, 3, 4, 5] })).toBe("Five times a week");
    expect(frequencyWords({ days: [0, 6] })).toBe("Twice a week");
    expect(frequencyWords({ days: [3, 3] })).toBe("Once a week");
    expect(frequencyWords({ days: [] })).toBe("Never, because no days are chosen");
    expect(frequencyWords(undefined)).toBe("Not set");
  });
});

describe("the state an agent is counted under", () => {
  it("counts a question waiting before anything else about a running agent", () => {
    expect(stateKey({ state: "running", activity: "awaiting-approval" })).toBe("wait");
    expect(stateKey({ state: "running", activity: "busy" })).toBe("work");
    expect(stateKey({ state: "running", activity: "idle" })).toBe("run");
  });
  it("counts starting and stopping as working, and an error as a problem", () => {
    expect(stateKey({ state: "starting", activity: "idle" })).toBe("work");
    expect(stateKey({ state: "stopping", activity: "idle" })).toBe("work");
    expect(stateKey({ state: "error", activity: "idle" })).toBe("fail");
    expect(stateKey({ state: "stopped", activity: "idle" })).toBe("idle");
  });
  it("counts an agent waiting for an answer as running, as every screen must", () => {
    expect(
      runningCount([
        { state: "running" },
        { state: "running" },
        { state: "stopped" },
        { state: "starting" },
      ]),
    ).toBe(2);
  });
  it("adds them up", () => {
    expect(
      countStates([
        { state: "running", activity: "idle" },
        { state: "running", activity: "idle" },
        { state: "stopped", activity: "idle" },
      ]),
    ).toEqual({ wait: 0, fail: 0, work: 0, run: 2, idle: 1 });
  });
});

describe("when a schedule would next wake up", () => {
  it("is later today when today is one of its days and the time has not passed", () => {
    expect(nextWake({ days: [4], time: "18:00" }, now)).toEqual(new Date(2026, 10, 12, 18, 0));
  });
  it("skips to the next chosen day once today's time has passed", () => {
    // Weekdays at 07:00, asked on Thursday at 09:30: Friday at 07:00.
    expect(nextWake({ days: [1, 2, 3, 4, 5], time: "07:00" }, now)).toEqual(new Date(2026, 10, 13, 7, 0));
  });
  it("comes round to the same day next week when that is the only day", () => {
    expect(nextWake({ days: [4], time: "07:00" }, now)).toEqual(new Date(2026, 10, 19, 7, 0));
  });
  it("is nothing when no day is chosen", () => {
    expect(nextWake({ days: [], time: "07:00" }, now)).toBeNull();
  });
  it("reads as today, tomorrow or a weekday", () => {
    expect(wakeWords(new Date(2026, 10, 12, 18, 5), now)).toBe("Today 18:05");
    expect(wakeWords(new Date(2026, 10, 13, 7, 0), now)).toBe("Tomorrow 07:00");
    expect(wakeWords(new Date(2026, 10, 17, 7, 0), now)).toBe("Tue 07:00");
  });
});

describe("the jobs on a whiteboard", () => {
  const agents = [
    { id: "a1", name: "Research" },
    { id: "a2", name: "Support" },
  ];
  const board = (workflows: Workflow[], kind: "board" | "agent" = "board", id = "b1") => ({
    scope: { kind, id },
    name: kind === "board" ? "Client A" : "Support",
    title: kind === "board" ? "Releases" : "Whiteboard",
    groupId: kind === "board" ? "g1" : null,
    doc: { items: [], arrows: [], workflows },
  });

  it("describes a ready workflow: its schedule, next wake-up, runner and the steps that do something", () => {
    const [job] = jobsOnBoard(board([workflow()]), agents, ["a1", "a2"], now);
    expect(job).toMatchObject({
      key: "board:b1:w1",
      name: "Ticket triage",
      groupId: "g1",
      ownerName: "Client A · Releases",
      schedule: "Weekdays at 07:00",
      runner: { id: "a1", name: "Research" },
      frequency: "Five times a week",
      steps: 1,
      outline: [{ id: "s2", kind: "task", label: "Read tickets", instructions: "Read the new tickets." }],
      problems: [],
    });
    expect(job!.next).toEqual(new Date(2026, 10, 13, 7, 0));
  });
  it("names an unnamed workflow and lists what must be fixed", () => {
    const [job] = jobsOnBoard(board([workflow({ name: "", runnerId: null })]), agents, ["a1", "a2"], now);
    expect(job!.name).toBe("Untitled workflow");
    expect(job!.runner).toBeNull();
    expect(job!.problems.map((problem) => problem.message)).toEqual(
      expect.arrayContaining(["Give the job a name.", "Choose which agent of the workspace runs this job."]),
    );
  });
  it("gives an agent's own workflow to that agent", () => {
    const [job] = jobsOnBoard(board([workflow({ runnerId: null })], "agent", "a2"), agents, null, now);
    expect(job!.runner).toEqual({ id: "a2", name: "Support" });
    expect(job!.problems).toEqual([]);
  });
  it("has no next wake-up without a Wake up step", () => {
    const steps = workflow().steps.filter((step) => step.kind !== "wake");
    const [job] = jobsOnBoard(board([workflow({ steps, links: [] })]), agents, ["a1"], now);
    expect(job!.schedule).toBe("No schedule");
    expect(job!.next).toBeNull();
  });
  it("is switched off, with no runs, until the daemon says otherwise", () => {
    const [job] = jobsOnBoard(board([workflow()]), agents, ["a1", "a2"], now);
    expect(job).toMatchObject({ enabled: false, run: null, last: null });
    expect(jobState(job!)).toEqual({ words: "Off", tone: "idle" });
  });
  it("takes whether it is switched on and its runs from the daemon, matched by whiteboard and job", () => {
    const run = (state: JobRunView["state"], more: Partial<JobRunView> = {}): JobRunView => ({
      id: `run-${state}`, state, reason: null, trigger: "schedule", dueAt: null, createdAt: 1, startedAt: 1, endedAt: null,
      agentId: "a1", pass: 1, step: { id: "s2", label: "Read tickets" }, sessionIds: ["ses1"], reports: [], ...more,
    });
    const status = (more: Partial<JobStatus>): JobStatus => ({ scope: { kind: "board", id: "b1" }, workflowId: "w1", enabled: true, ready: true, run: null, last: null, ...more });
    const read = (statuses: JobStatus[], flow = workflow()) => jobsOnBoard(board([flow]), agents, ["a1", "a2"], now, statuses)[0]!;

    expect(jobState(read([status({})]))).toEqual({ words: "On", tone: "run" });
    // Another whiteboard's job with the same id, and another job on this one, are not this job.
    expect(read([status({ scope: { kind: "board", id: "b2" } }), status({ workflowId: "w2" })]).enabled).toBe(false);
    expect(read([status({ scope: { kind: "agent", id: "b1" } })]).enabled).toBe(false);

    expect(jobState(read([status({ run: run("running") })]))).toEqual({ words: "Running", tone: "work" });
    expect(jobState(read([status({ run: run("asking") })]))).toEqual({ words: "Waiting for you", tone: "wait" });
    expect(jobState(read([status({ run: run("waiting") })]))).toEqual({ words: "About to run", tone: "work" });
    // A run that is going says more than what there is to fix; with none, what to fix comes before on or off.
    const broken = workflow({ runnerId: null });
    expect(jobState(read([status({ run: run("running") })], broken)).words).toBe("Running");
    expect(jobState(read([status({})], broken))).toEqual({ words: "1 to fix", tone: "fail" });

    const last = run("failed", { endedAt: 5, reason: "It could not." });
    expect(read([status({ last })]).last).toEqual(last);
  });
  it("says how a run stands or ended, and what started it", () => {
    const run = (state: JobRunView["state"], step: JobRunView["step"] = null): JobRunView => ({
      id: "r", state, reason: null, trigger: "schedule", dueAt: null, createdAt: 1, startedAt: 1, endedAt: null, agentId: "a1", pass: 1, step, sessionIds: [], reports: [],
    });
    expect(runWords(run("running", { id: "s2", label: "Read tickets" }))).toBe("Running: Read tickets");
    expect(runWords(run("running"))).toBe("Running");
    expect(runWords(run("asking", { id: "s5", label: "Review" }))).toBe("Waiting for your answer: Review");
    expect((["waiting", "done", "failed", "stopped", "skipped", "missed"] as const).map((state) => runWords(run(state)))).toEqual([
      "About to run", "Finished", "Failed", "Stopped", "Skipped", "Missed",
    ]);
    expect((["schedule", "catch-up", "manual"] as const).map((trigger) => triggerWords({ trigger }))).toEqual([
      "On schedule", "Caught up after Catervas was off", "Run by hand",
    ]);
  });
  it("comes from every whiteboard of every workspace and each agent in no workspace", () => {
    expect(
      jobScopes(
        [
          { boards: [{ id: "b1", name: "Whiteboard", workflows: 0 }, { id: "b2", name: "Releases", workflows: 2 }] },
          { boards: [] },
        ],
        [
          { id: "a1", group: { id: "g1", name: "Client A" } },
          { id: "a2", group: null },
        ],
      ),
    ).toEqual([
      { kind: "board", id: "b1" },
      { kind: "board", id: "b2" },
      { kind: "agent", id: "a2" },
    ]);
  });
  it("orders the soonest wake-up first and jobs without one last", () => {
    const jobs = [
      ...jobsOnBoard(board([workflow({ id: "late", name: "Late" })]), agents, ["a1"], now),
      ...jobsOnBoard(board([workflow({ id: "none", name: "None", steps: [], links: [] })]), agents, ["a1"], now),
      ...jobsOnBoard(
        board([workflow({ id: "soon", name: "Soon", steps: workflow().steps.map((step) => (step.kind === "wake" ? { ...step, schedule: { days: [4], time: "12:00" } } : step)) })]),
        agents,
        ["a1"],
        now,
      ),
    ];
    expect(byNextWake(jobs).map((job) => job.name)).toEqual(["Soon", "Late", "None"]);
  });
});

describe("recent conversations and how long ago", () => {
  const session = (id: string, createdAt: number) => ({ id, title: null, live: true, resumable: true, createdAt, job: null, status: null, pushed: false, pullRequest: null });
  it("takes the newest across every agent", () => {
    const recent = recentConversations(
      [
        { id: "a1", name: "Research" },
        { id: "a2", name: "Support" },
      ],
      { a1: [session("s1", 10), session("s2", 30)], a2: [session("s3", 20)] },
      2,
    );
    expect(recent.map((each) => each.session.id)).toEqual(["s2", "s3"]);
    expect(recent[1]!.agent.name).toBe("Support");
  });
  it("says how long ago in plain words", () => {
    const at = now.getTime();
    expect(ago(at - 20_000, at)).toBe("Just now");
    expect(ago(at - 5 * 60_000, at)).toBe("5 min ago");
    expect(ago(at - 3 * 3_600_000, at)).toBe("3 h ago");
    expect(ago(new Date(2026, 10, 11, 20).getTime(), at)).toBe("Yesterday");
  });
});

