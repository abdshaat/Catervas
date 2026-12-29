import { describe, expect, it } from "vitest";
import { jobInWords } from "../src/asked-job.js";

/*
 * In the user test of 29 December 2026 the approval of a job showed code such as "kind": "check" and "days": [1,2,3,4,5],
 * and the approval of a change did not say that the job exists already.
 */
const job = {
  name: "Morning check",
  schedule: { days: "weekdays", time: "09:00" },
  steps: [
    { key: "look", kind: "task", title: "Look", instructions: "Read the new tickets." },
    { key: "left", kind: "check", instructions: "Are tickets left?", yes: "look", no: "end", repeat: ["yes"] },
    { key: "run", kind: "code", instructions: "python3 report.py", timeoutMinutes: 5 },
  ],
};

describe("a job that an agent asks to make", () => {
  it("is told in plain words, with all of its steps", () => {
    expect(jobInWords(job)).toBe(
      [
        "Name: Morning check",
        "When: on weekdays at 09:00",
        "Steps:",
        '1. Task "Look": Read the new tickets.',
        "2. Yes-or-no question: Are tickets left? (yes: step 1 in a new pass, no: the end)",
        "3. Run code: python3 report.py (5 minutes at most)",
      ].join("\n"),
    );
  });

  it("tells every other setting too, also one that Catervas does not know", () => {
    expect(jobInWords({ name: "Tidy", schedule: { days: [1, 4], time: "07:00" }, steps: [{ key: "a", kind: "task", instructions: "Tidy.", mood: "calm" }], on: false, runner: "bob", effort: "high", model: null, skills: ["pdf", "docx"], colour: "red" })).toBe(
      [
        "Name: Tidy",
        "When: on Monday, Thursday at 07:00",
        "Agent: bob",
        "Switched on: no",
        "Effort: high",
        "Model: the agent's own",
        "Skills: pdf, docx",
        "Steps:",
        '1. Task: Tidy. (mood: "calm")',
        'Colour: "red"',
      ].join("\n"),
    );
  });

  it("shows a value that it cannot read as the agent gave it", () => {
    expect(jobInWords({ name: 7, schedule: { days: "someday", time: "late" }, steps: "all" })).toBe('Name: 7\nWhen: {"days":"someday","time":"late"}\nSteps: "all"');
    expect(jobInWords("words")).toBeNull();
  });
});

describe("a change of a job that exists", () => {
  const now = { ...job, schedule: { days: [1, 2, 3, 4, 5], time: "09:00" }, on: true, runner: "alice", effort: "low", model: null, skills: [] };

  it("says what the job is now beside each thing that changes", () => {
    expect(jobInWords({ job: "job_1", schedule: { days: "every day", time: "08:00" }, on: true, effort: "high" }, now)).toBe(
      ["Job: Morning check", "When: every day at 08:00 (now: on weekdays at 09:00)", "Switched on: yes (no change)", "Effort: high (now: low)"].join("\n"),
    );
  });

  it("tells the steps before and after, and says when they stay", () => {
    const words = jobInWords({ job: "job_1", name: "Morning check", schedule: job.schedule, steps: [{ key: "x", kind: "task", instructions: "Delete the old tickets." }] }, now)!;
    expect(words).toBe(
      [
        "Job: Morning check",
        "When: on weekdays at 09:00 (no change)",
        "Steps after the change:",
        "1. Task: Delete the old tickets.",
        "Steps now:",
        '1. Task "Look": Read the new tickets.',
        "2. Yes-or-no question: Are tickets left? (yes: step 1 in a new pass, no: the end)",
        "3. Run code: python3 report.py (5 minutes at most)",
      ].join("\n"),
    );
    expect(jobInWords({ job: "job_1", name: "New name", steps: job.steps }, now)).toBe("Job: Morning check\nName: New name (now: Morning check)\nSteps: no change");
  });

  it("says when Catervas has no such job", () => {
    expect(jobInWords({ job: "job_9", on: false }, null)).toBe("Job: job_9 (Catervas finds no job of this name)\nSwitched on: no");
  });
});
