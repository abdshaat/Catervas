import { describe, expect, it } from "vitest";
import type { JobRunBrief, JobSummary } from "@catervas/daemon";
import { barsOf, failuresInARow, groupJobs, inWords, needOf, questionOf, runStats, todayOf, wakesBetween } from "../src/scheduleLogic.js";

/** A day to test with: Friday 19 December 2026, at 13:20 in the computer's own time. */
const NOW = new Date(2026, 11, 19, 13, 20).getTime();
const at = (hours: number, minutes = 0, day = 19) => new Date(2026, 11, day, hours, minutes).getTime();
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];

let counter = 0;
function run(state: JobRunBrief["state"], when: number, more: Partial<JobRunBrief> = {}): JobRunBrief {
  const result = state === "done" ? "done" : state === "asking" ? "waiting-for-you" : state === "running" || state === "waiting" ? "running" : "failed";
  return { runId: `run_${++counter}`, result, state, at: when, durationMs: 60_000, atStep: null, reason: null, agentId: "a1", sessionId: null, chatDeleted: false, ...more };
}

function job(more: Partial<JobSummary> = {}): JobSummary {
  const recentRuns = more.recentRuns ?? [];
  const newest = recentRuns.at(-1);
  return {
    id: `w_${++counter}`,
    groupId: "g1",
    agentId: null,
    name: `Job ${counter}`,
    on: true,
    agent: { id: "a1", name: "Catervas-agent" },
    schedule: { days: EVERY_DAY, time: "14:00" },
    card: null,
    pullRequestComment: null,
    scheduleWords: "every day at 14:00",
    nextWake: at(14),
    lastRun: newest ? { result: newest.result, words: "", at: newest.at, runId: newest.runId } : { result: "not-run", words: "", at: null, runId: null },
    questionId: null,
    stepCount: 3,
    effort: "low",
    model: null,
    skills: [],
    ready: true,
    version: 1,
    ...more,
    recentRuns,
  };
}

describe("the groups of the Schedule list", () => {
  it("puts a question, a failed run and a job that cannot run under Needs you, and only those", () => {
    const asking = job({ name: "Stock", questionId: "catervas-job-1", recentRuns: [run("asking", at(9, 30))] });
    const failed = job({ name: "Invoices", recentRuns: [run("done", at(8, 0, 18)), run("failed", at(8))] });
    const broken = job({ name: "Prices", ready: false, nextWake: null });
    const missed = job({ name: "Missed", recentRuns: [run("missed", at(6))] });
    const stopped = job({ name: "Stopped", recentRuns: [run("stopped", at(7))] });
    expect(needOf(asking)).toBe("question");
    expect(needOf(failed)).toBe("failed");
    expect(needOf(broken)).toBe("broken");
    // A missed wake-up or a run the person stopped reads as failed to the daemon, but needs nothing.
    expect(needOf(missed)).toBeNull();
    expect(needOf(stopped)).toBeNull();
    // Catervas ended this run because the agent did not say how the step went: nobody else tells the person.
    const silent = job({ name: "Report", recentRuns: [run("stopped", at(7), { noReport: true })] });
    expect(needOf(silent)).toBe("no-report");
    // A switched-off job that cannot run waits under Switched off.
    expect(needOf(job({ on: false, ready: false }))).toBeNull();
  });

  // F134: a run whose agent waits for a Yes showed as Running now.
  it("puts a run that waits for the person's Yes under Needs you, with the colour of Asks you", () => {
    const waits = job({ name: "Pull requests", questionId: "perm-1", recentRuns: [run("running", at(13), { result: "waiting-for-you" })] });
    const groups = groupJobs([waits]);
    expect(groups.needs.map(({ job: each, need }) => [each.name, need])).toEqual([["Pull requests", "question"]]);
    expect(groups.running).toEqual([]);
    expect(barsOf(waits).at(-1)).toBe("asks");
  });

  // Each agent's program counts its questions from 1, so two agents can ask with the same number at the same time. The
  // job of one agent then showed the question of the other, and the person's Yes went to that other agent.
  it("shows the question of the agent that runs the job, and never one of another agent with the same number", () => {
    const asks = (id: string, tool: string) => ({ id, name: id, pendingPermissions: [{ id: "perm-1", sessionId: null, tool, toolKind: "execute", options: [] }] });
    const agents = [asks("baker", "gh pr list"), asks("miller", "npm test")];
    const waits = job({ agent: { id: "miller", name: "Miller" }, questionId: "perm-1", recentRuns: [run("running", at(13), { result: "waiting-for-you", agentId: "miller" })] });
    expect(questionOf(waits, agents)).toMatchObject({ agent: { id: "miller" }, question: { tool: "npm test" } });
    // A run keeps its agent when the job is given to another one.
    expect(questionOf({ ...waits, agent: { id: "baker", name: "Baker" } }, agents)).toMatchObject({ agent: { id: "miller" } });
    expect(questionOf(waits, agents.slice(0, 1))).toBeNull();
  });

  it("orders Scheduled by the next wake-up, with jobs woken by a comment last", () => {
    const comment = job({ name: "Comments", schedule: null, pullRequestComment: { repository: "catervas/shop", perHour: 20 }, nextWake: null });
    const late = job({ name: "Late", nextWake: at(18) });
    const soon = job({ name: "Soon", nextWake: at(13, 30) });
    const running = job({ name: "Running", recentRuns: [run("running", at(13))] });
    const off = job({ name: "Off", on: false, nextWake: null });
    const groups = groupJobs([comment, late, off, running, soon]);
    expect(groups.scheduled.map((each) => each.name)).toEqual(["Soon", "Late", "Comments"]);
    expect(groups.running.map((each) => each.name)).toEqual(["Running"]);
    expect(groups.off.map((each) => each.name)).toEqual(["Off"]);
    expect(groups.needs).toEqual([]);
  });
});

describe("the bars of a job row", () => {
  it("are always ten, oldest first, with empty places while the job has run fewer times", () => {
    const bars = barsOf(job({ recentRuns: [run("done", at(1)), run("missed", at(2)), run("failed", at(3))] }));
    expect(bars).toHaveLength(10);
    expect(bars.slice(0, 7).every((bar) => bar === "none")).toBe(true);
    expect(bars.slice(7)).toEqual(["done", "missed", "failed"]);
  });

  it("counts the failures in a row at the newest end", () => {
    expect(failuresInARow(job({ recentRuns: [run("failed", at(1)), run("done", at(2)), run("failed", at(3)), run("failed", at(4))] }))).toBe(2);
    expect(failuresInARow(job({ recentRuns: [run("done", at(1))] }))).toBe(0);
  });
});

describe("today's wake-ups", () => {
  it("marks each wake-up of a job at a time, coloured by the run that began from it", () => {
    const morning = job({ name: "Morning", schedule: { days: EVERY_DAY, time: "08:00" }, nextWake: at(8, 0, 20), recentRuns: [run("done", at(8, 0, 18)), run("failed", at(8, 1))] });
    const later = job({ name: "Later", schedule: { days: EVERY_DAY, time: "18:00" }, nextWake: at(18) });
    const forgotten = job({ name: "Forgotten", schedule: { days: EVERY_DAY, time: "07:00" }, nextWake: at(7, 0, 20) });
    const today = todayOf([morning, later, forgotten], NOW);
    expect(today.marks.map((mark) => [mark.name, mark.bar])).toEqual([
      ["Forgotten", "missed"],
      ["Morning", "failed"],
      ["Later", "later"],
    ]);
    expect(today.next).toEqual({ name: "Later", at: at(18) });
  });

  it("leaves out jobs that are off, that cannot run, that wake on a comment or that do not wake today", () => {
    const weekdays = job({ schedule: { days: [1, 2, 3, 4, 5], time: "10:00" } });
    const sunday = job({ schedule: { days: [0], time: "10:00" } });
    const off = job({ on: false });
    const broken = job({ ready: false });
    const comment = job({ schedule: null, pullRequestComment: { repository: null, perHour: 20 }, nextWake: null });
    const today = todayOf([weekdays, sunday, off, broken, comment], NOW);
    // 19 December 2026 is a Saturday.
    expect(today.marks).toEqual([]);
  });

  it("draws a job that wakes every few minutes as ticks, not marks", () => {
    const frequent = job({ name: "Check the shop", schedule: { days: EVERY_DAY, time: "00:00", everyMinutes: 30 }, recentRuns: [run("done", at(13, 0))] });
    const today = todayOf([frequent], NOW);
    expect(today.marks).toEqual([]);
    expect(today.frequent).toEqual(["Check the shop"]);
    expect(today.ticks).toHaveLength(48);
    expect(today.ticks.find((tick) => tick.at === at(13, 0))?.bar).toBe("done");
    expect(today.ticks.find((tick) => tick.at === at(14, 0))?.bar).toBe("later");
  });

  it("stops at a day's worth of wake-ups even for a job that wakes every minute", () => {
    const wakes = wakesBetween({ days: EVERY_DAY, time: "00:00", everyMinutes: 1 }, at(0), at(0, 0, 20));
    expect(wakes).toHaveLength(1440);
  });
});

describe("words of the list", () => {
  it("says how long until a wake-up", () => {
    expect(inWords(at(14), NOW)).toBe("in 40 min");
    expect(inWords(at(18), NOW)).toBe("in 4 h 40 min");
    expect(inWords(at(6, 0, 20), NOW)).toBe("in 16 h 40 min");
    expect(inWords(at(18, 0, 20), NOW)).toBe("in 28 h");
    expect(inWords(at(6, 0, 22), NOW)).toBe("in 3 days");
  });

  it("counts the runs that ended well and finds the usual length, leaving out missed wake-ups", () => {
    const stats = runStats([
      { result: "done", state: "done", durationMs: 120_000 },
      { result: "done", state: "done", durationMs: 180_000 },
      { result: "done", state: "done", durationMs: 600_000 },
      { result: "failed", state: "failed", durationMs: 30_000 },
      { result: "failed", state: "missed", durationMs: null },
      { result: "running", state: "running", durationMs: null },
    ]);
    expect(stats).toEqual({ done: 3, counted: 4, usualMs: 180_000 });
  });
});
