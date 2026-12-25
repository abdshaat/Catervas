import { describe, expect, it } from "vitest";
import { buildWorkflow, describeWorkflow, JobInput, wakeOf } from "../src/job.js";

const basic = { name: "Review", steps: [{ key: "read", kind: "task", instructions: "Read the report" }] };

function build(steps: JobInput["steps"], wake: Partial<JobInput> = { schedule: { days: [1], time: "09:00" } }) {
  let n = 0;
  return buildWorkflow(JobInput.parse({ name: "Review", steps, ...wake }), { id: "job", x: 0, y: 0, runnerId: null }, (prefix) => prefix + ++n);
}

describe("job schedules", () => {
  it("normalizes duplicate days and accepts Sunday at midnight", () => {
    for (const [days, expected] of [[["Sat", "sun", 0], [0, 6]], [" weekends ", [0, 6]], ["SUN", [0]]]) {
      expect(wakeOf(JobInput.parse({ ...basic, schedule: { days, time: "00:00" } }))).toEqual({ schedule: { days: expected, time: "00:00" } });
    }
  });

  it.each(["constructor", "__proto__", "unknown", "mo", null, [7], [null]].map((days) => ({ days })))("rejects invalid days in case %#", ({ days }) => {
    expect(JobInput.safeParse({ ...basic, schedule: { days, time: "23:59" } }).success).toBe(false);
  });

  it("rejects missing and conflicting wake conditions", () => {
    expect(() => wakeOf(JobInput.parse(basic))).toThrow(/when/);
    expect(() => wakeOf(JobInput.parse({ ...basic, card: { column: "Ready" } }))).toThrow(/board/);
    expect(() => wakeOf(JobInput.parse({ ...basic, schedule: { days: "daily", time: "00:00" }, pullRequestComment: {} }))).toThrow(/one way/);
  });

  it("preserves indentation and time limits when a scheduled job is read back", () => {
    const job = build([{ key: "run", kind: "code", instructions: "\n  echo ready\n", timeoutMinutes: 240 }],
      { schedule: { days: [1], everyMinutes: 720 } });
    const saved = describeWorkflow(job);
    expect(saved.schedule).toEqual({ days: [1], everyMinutes: 720 });
    expect(saved.steps[0]).toMatchObject({ kind: "code", instructions: "  echo ready", timeoutMinutes: 240, next: saved.steps[1]!.key });
    expect(saved.steps[1]?.kind).toBe("end");
  });
});

describe("job links", () => {
  it("retains repeat and change paths but never runs a note", () => {
    const job = build([
      { key: "note", kind: "note", instructions: "For reference" },
      { key: "draft", kind: "task", title: " Draft " },
      { key: "review", kind: "ask", allowChanges: true, changes: "draft", approve: "end", reject: "draft", repeat: ["reject"] },
    ], { pullRequestComment: { perHour: 1 } });
    const saved = describeWorkflow(job);
    expect(saved.pullRequestComment).toEqual({ perHour: 1 });
    expect(saved.steps[0]).toMatchObject({ title: "Draft", kind: "task" });
    expect(saved.steps.find((s) => s.kind === "ask")).toMatchObject({
      changes: saved.steps[0]!.key, reject: saved.steps[0]!.key, repeat: ["reject"], allowChanges: true,
    });
  });

  it("refuses ambiguous or missing targets and impossible exits", () => {
    const task = { key: "a", kind: "task" } as const;
    expect(() => build([task, task])).toThrow(/Two steps/);
    expect(() => build([{ ...task, next: "unknown" }])).toThrow(/no step/);
    expect(() => build([{ ...task, yes: "end" }])).toThrow(/no way out/);
    expect(() => build([{ key: "last", kind: "end", next: "end" }])).toThrow(/finishes/);
    expect(() => build([{ key: "note", kind: "note" }])).toThrow(/not a note/);
    expect(() => build([{ key: "ask", kind: "ask", changes: "end" }])).toThrow(/allowChanges/);
  });
});
