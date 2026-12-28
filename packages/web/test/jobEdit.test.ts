import { describe, expect, it } from "vitest";
import {
  addStep,
  dayChoice,
  jobLine,
  draftOf,
  duplicateStep,
  moveStep,
  placesFor,
  previewOf,
  routeSummary,
  problemsOf,
  pullRequestCommentWords,
  removeStep,
  sameDraft,
  setExit,
  stepsToSave,
  targetOf,
  valueOf,
  wakeToSave,
  type DraftSource,
} from "../src/jobEdit";

/** A job as the daemon gives it: find, check, fix and repeat, with an End the daemon added. */
const source: DraftSource = {
  name: "Fix pages",
  schedule: { days: [1, 2, 3, 4, 5], time: "10:00" },
  agent: { id: "ag_1" },
  effort: "low",
  steps: [
    { key: "find", kind: "task", title: "Find", instructions: "Find a fallen page.", next: "any" },
    { key: "any", kind: "check", title: "Any?", instructions: "Is there one?", yes: "fix", no: "s_end" },
    { key: "fix", kind: "task", title: "Fix", instructions: "Fix it.", next: "find", repeat: ["next"] },
    { key: "s_end", kind: "end" },
  ],
};

/** The words that the step's drop-down shows for the place chosen for an answer. */
const chosenPlace = (draft: ReturnType<typeof draftOf>, key: string, exit: Parameters<typeof placesFor>[2]) => {
  const chosen = valueOf(draft.steps.find((step) => step.key === key)!.exits[exit]);
  return placesFor(draft, key, exit).find((place) => place.value === chosen)?.label;
};

describe("a job as a list of steps", () => {
  it("reads the daemon's form: the next step, the end and a repeat, with the End left out of the list", () => {
    const draft = draftOf(source);
    expect(draft.steps.map((step) => step.key)).toEqual(["find", "any", "fix"]);
    expect(draft.steps[0]!.exits.next).toEqual({ kind: "next" });
    expect(draft.steps[1]!.exits).toEqual({ yes: { kind: "step", key: "fix", repeat: false }, no: { kind: "end" } });
    expect(draft.steps[2]!.exits.next).toEqual({ kind: "step", key: "find", repeat: true });
    expect(problemsOf(draft, ["ag_1"]).count).toBe(0);
  });

  it("saves the same job it read", () => {
    const steps = stepsToSave(draftOf(source));
    expect(steps).toEqual([
      { key: "find", kind: "task", title: "Find", instructions: "Find a fallen page." },
      { key: "any", kind: "check", title: "Any?", instructions: "Is there one?", yes: "fix", no: "end" },
      { key: "fix", kind: "task", title: "Fix", instructions: "Fix it.", next: "find", repeat: ["next"] },
    ]);
  });

  it("offers the next step, the others, the end and then the steps to go back to", () => {
    const draft = draftOf(source);
    expect(placesFor(draft, "any", "no").map((place) => place.label)).toEqual([
      "Go on to step 3 (the next step)",
      "Go to step 1: Find",
      "End the run",
      "Go back to step 1 and repeat",
      "Go back to step 2 and repeat",
    ]);
    expect(chosenPlace(draft, "fix", "next")).toBe("Go back to step 1 and repeat");
  });

  it("keeps answers pointing at the same step when steps move, and a task's next step follows the order", () => {
    let draft = draftOf(source);
    draft = setExit(draft, "any", "no", targetOf("go:find"));
    draft = moveStep(draft, 0, 2);
    expect(draft.steps.map((step) => step.key)).toEqual(["any", "fix", "find"]);
    expect(chosenPlace(draft, "any", "no")).toBe("Go to step 3: Find");
    expect(chosenPlace(draft, "any", "yes")).toBe("Go on to step 2 (the next step)");
    // Moving "Fix" above the check: yes still leads to "Fix", now step 1, and the task "Fix" goes on to whatever follows it.
    draft = moveStep(draft, 1, 0);
    expect(chosenPlace(draft, "any", "yes")).toBe("Go to step 1: Fix");
  });

  it("says a problem on the step it concerns", () => {
    let draft = draftOf(source);
    draft = setExit(draft, "fix", "next", targetOf("go:find"));
    const problems = problemsOf(draft, ["ag_1"]);
    // The circle is said on step 3, whose answer points back, not on step 1.
    expect(problems.steps.get("fix")).toEqual([
      'Then, this goes back to step 1, so the run goes round in a circle. Choose "Go back to step 1 and repeat", or another place.',
    ]);
    expect(problems.steps.has("find")).toBe(false);
    draft = setExit(draft, "fix", "next", targetOf("repeat:find"));
    draft = addStep(draft, 3, "check");
    // A new check with no question is told so without being named by its kind.
    expect(problemsOf(draft, ["ag_1"]).steps.get(draft.steps[3]!.key)).toContain("Write the yes-or-no question the agent answers.");
  });

  it("sends answers to the next step when the step they led to is deleted", () => {
    const draft = removeStep(draftOf(source), "fix");
    expect(draft.steps[1]!.exits.yes).toEqual({ kind: "end" });
    expect(stepsToSave(draft)[1]).toMatchObject({ yes: "end", no: "end" });
  });

  it("copies a step with its answers, under a key of its own", () => {
    const draft = duplicateStep(draftOf(source), "find");
    expect(draft.steps).toHaveLength(4);
    expect(draft.steps[1]!.key).not.toBe("find");
    expect(draft.steps[1]!.title).toBe("Find");
  });

  it("knows when nothing has changed", () => {
    const draft = draftOf(source);
    expect(sameDraft(draft, draftOf(source))).toBe(true);
    expect(sameDraft(draft, { ...draft, time: "11:00" })).toBe(false);
  });

  it("names the usual sets of days", () => {
    expect(dayChoice([5, 1, 2, 3, 4])).toBe("weekdays");
    expect(dayChoice([1])).toBe("d1");
    expect(dayChoice([1, 3])).toBe("chosen");
  });
});

// The job screen of 22 November: every step was a full form, two drop-downs per answer, so a four-step job filled
// two screens. A closed step now shows its answers in one line, from these.
describe("a closed step's one line", () => {
  const draft = draftOf(source);
  it("says where each answer leads in a few words", () => {
    expect(routeSummary(draft, "find")).toEqual([{ exit: "next", label: "Then", where: "Step 2", missing: false }]);
    expect(routeSummary(draft, "any").map((each) => `${each.label}: ${each.where}`)).toEqual(["Yes: Step 3", "No: End"]);
    expect(routeSummary(draft, "fix").map((each) => each.where)).toEqual(["Back to step 1"]);
    const open = setExit(draft, "any", "no", { kind: "none" });
    expect(routeSummary(open, "any")[1]).toMatchObject({ where: "Not chosen", missing: true });
    expect(routeSummary(draft, "nothing")).toEqual([]);
  });

  it("shows the first line of the instructions, cut to fit", () => {
    expect(previewOf("\n  Find a fallen page.\nThen tell me.")).toBe("Find a fallen page.");
    expect(previewOf("x".repeat(200), 10)).toBe(`${"x".repeat(9)}…`);
    expect(previewOf("")).toBe("");
  });
});

describe("the line under a job's name", () => {
  const now = new Date(2026, 10, 23, 9, 0);
  it("says when it wakes, who runs it, how it last went and when it next wakes", () => {
    const at = now.getTime() - 2 * 60_000;
    expect(jobLine({ agent: { name: "Ada" }, lastRun: { words: "Done", at }, nextWake: new Date(2026, 10, 24, 8, 30).getTime(), on: true }, "Weekdays at 08:30", now)).toBe(
      "Weekdays at 08:30 · runs as Ada · last run done, 2 min ago · next Tomorrow 08:30",
    );
  });
  it("says when it has not run and is switched off", () => {
    expect(jobLine({ agent: null, lastRun: { words: "Not run yet", at: null }, nextWake: null, on: false }, "Daily at 07:00", now)).toBe(
      "Daily at 07:00 · not run yet · switched off, so it does not wake up",
    );
  });
});

describe("a job that wakes when someone comments on a pull request", () => {
  it("is read, checked and saved with its repository, or for every connected one", () => {
    const draft = draftOf({ ...source, schedule: null, pullRequestComment: { repository: "catervas/site", perHour: 20 } });
    expect(wakeToSave(draft)).toEqual({ pullRequestComment: { repository: "catervas/site", perHour: 20 } });
    expect(wakeToSave({ ...draft, pullRequestComment: { repository: null, perHour: 5 } })).toEqual({ pullRequestComment: { perHour: 5 } });
    expect(problemsOf({ ...draft, pullRequestComment: { repository: "no slash", perHour: 20 } }, null).count).toBeGreaterThan(0);
    expect(problemsOf(draft, null).count).toBe(0);
  });
});

describe("sameDraft and how a job wakes", () => {
  it("sees a change to the column or to the pull request repository", () => {
    const draft = draftOf(source);
    expect(sameDraft(draft, { ...draft, cardColumn: "To do" })).toBe(false);
    const onComments = { ...draft, pullRequestComment: { repository: null, perHour: 20 } };
    expect(sameDraft(draft, onComments)).toBe(false);
    expect(sameDraft(onComments, { ...onComments, pullRequestComment: { repository: "catervas/site", perHour: 20 } })).toBe(false);
    expect(sameDraft(onComments, { ...onComments })).toBe(true);
  });
});

describe("a job read from before email left Catervas (16 December 2026)", () => {
  it("leaves the old email out of its draft, so that it is saved on a schedule", () => {
    const old = { ...source, schedule: { days: [], time: "07:00" }, email: { address: "support@catervas.com", folder: "inbox", from: [], subject: [], perHour: 20 } };
    const draft = draftOf(old as never);
    expect("email" in draft).toBe(false);
    expect(wakeToSave(draft)).toEqual({ schedule: { days: [], time: "07:00" } });
  });
});

describe("how a job that wakes for pull request comments reads", () => {
  it("names the repository when the job watches one", () => {
    expect(pullRequestCommentWords({ repository: "catervas/website" })).toBe("When someone comments on a pull request in catervas/website");
    expect(pullRequestCommentWords({})).toBe("When someone comments on a pull request");
  });
});
