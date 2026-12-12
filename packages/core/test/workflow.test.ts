import { describe, expect, it } from "vitest";
import {
  BoardDoc,
  JobInput,
  Workflow,
  buildWorkflow,
  canLink,
  checkWorkflow,
  describeWorkflow,
  isCodeOnly,
  type LinkExit,
  type StepKind,
  type WorkflowProblem,
} from "../src/index.js";

/** A workflow written briefly: steps as [id, kind, words], arrows as [from, to, exit, repeat?]. */
function build(
  steps: [string, StepKind, string?][],
  links: [string, string, LinkExit, boolean?][],
  extra: Partial<Workflow> = {},
): Workflow {
  return Workflow.parse({
    id: "w",
    name: "Example",
    x: 0,
    y: 0,
    width: 800,
    height: 600,
    steps: steps.map(([id, kind, words], index) => ({
      id,
      kind,
      x: 20,
      y: index * 80,
      width: 160,
      height: 60,
      title: id,
      instructions: words ?? (["task", "check", "ask"].includes(kind) ? `Do ${id}.` : ""),
      allowChanges: kind === "ask",
      ...(kind === "wake" && { schedule: { days: [1, 2, 3, 4, 5], time: "07:00" } }),
    })),
    links: links.map(([from, to, exit, repeat], index) => ({ id: `l${index}`, from, to, exit, repeat: repeat ?? false })),
    ...extra,
  });
}

const agentBoard = { members: null };
const messages = (problems: WorkflowProblem[]) => problems.map((problem) => problem.message);

/** The ticket fixer, as drawn in the spec's section 2. Its first Ask a person has no "Ask for changes". */
const tickets = () => {
  const flow = build(
    [
      ["wake", "wake"],
      ["find", "task"],
      ["any", "check"],
      ["none", "end"],
      ["needs", "check"],
      ["may", "ask"],
      ["resolve", "task"],
      ["review", "ask"],
      ["merge", "task"],
    ],
    [
      ["wake", "find", "next"],
      ["find", "any", "next"],
      ["any", "none", "no"],
      ["any", "needs", "yes"],
      ["needs", "may", "yes"],
      ["needs", "resolve", "no"],
      ["may", "resolve", "approve"],
      ["may", "find", "reject", true],
      ["resolve", "review", "next"],
      ["review", "resolve", "changes"],
      ["review", "find", "reject", true],
      ["review", "merge", "approve"],
      ["merge", "find", "next", true],
    ],
  );
  flow.steps.find((step) => step.id === "may")!.allowChanges = false;
  return flow;
};

/** The blog writer from the spec's section 5. */
const blog = () =>
  build(
    [
      ["wake", "wake"],
      ["write", "task"],
      ["checklist", "task"],
      ["review", "ask"],
      ["publish", "task"],
      ["done", "end"],
    ],
    [
      ["wake", "write", "next"],
      ["write", "checklist", "next"],
      ["checklist", "review", "next"],
      ["review", "write", "changes"],
      ["review", "publish", "approve"],
      ["publish", "done", "next"],
    ],
  );

/** The social media poster from the spec's section 5. */
const social = () =>
  build(
    [
      ["wake", "wake"],
      ["read", "task"],
      ["design", "task"],
      ["review", "ask"],
      ["schedule", "task"],
      ["done", "end"],
    ],
    [
      ["wake", "read", "next"],
      ["read", "design", "next"],
      ["design", "review", "next"],
      ["review", "design", "changes"],
      ["review", "schedule", "approve"],
      ["schedule", "done", "next"],
    ],
  );

describe("the spec's three workflows", () => {
  it("are ready to run as drawn", () => {
    expect(checkWorkflow(tickets(), agentBoard)).toEqual([]);
    expect(checkWorkflow(blog(), agentBoard)).toEqual([]);
    expect(checkWorkflow(social(), agentBoard)).toEqual([]);
  });

  it("fit on a board, which keeps them", () => {
    const doc = BoardDoc.parse({ workflows: [tickets()] });
    expect(doc.workflows[0]!.links).toHaveLength(13);
  });
});

describe("what stops a workflow from being ready", () => {
  it("a missing name", () => {
    expect(messages(checkWorkflow({ ...blog(), name: " " }, agentBoard))).toEqual(["Give the job a name."]);
  });

  it("no Wake up, or two", () => {
    const none = blog();
    none.steps = none.steps.filter((step) => step.id !== "wake");
    none.links = none.links.filter((link) => link.from !== "wake");
    expect(messages(checkWorkflow(none, agentBoard))).toContain("Add a Wake up step: it is where every run starts.");
    const two = blog();
    two.steps.push({ ...two.steps[0]!, id: "wake2" });
    two.links.push({ id: "x", from: "wake2", to: "write", exit: "next", repeat: false });
    const problems = checkWorkflow(two, agentBoard);
    expect(problems).toContainEqual({ at: "wake2", message: "A job has only one Wake up step. Delete this one." });
  });

  it("a schedule with no days", () => {
    const flow = blog();
    flow.steps[0]!.schedule = { days: [], time: "07:00" };
    expect(checkWorkflow(flow, agentBoard)).toEqual([{ at: "wake", message: "Choose at least one day to wake up on." }]);
  });

  it("a Task, Check or Ask a person with no words", () => {
    const flow = tickets();
    for (const id of ["find", "any", "may"]) flow.steps.find((step) => step.id === id)!.instructions = "  ";
    expect(messages(checkWorkflow(flow, agentBoard))).toEqual([
      'Write what the agent should do in "find".',
      'Write the yes-or-no question for "any".',
      'Write what the person is asked in "may".',
    ]);
  });

  it("a way out with no arrow, except Reject, which ends the run", () => {
    const flow = tickets();
    flow.links = flow.links.filter((link) => !(link.from === "any" && link.exit === "no"));
    expect(checkWorkflow(flow, agentBoard)).toContainEqual({ at: "any", message: '"any" needs its "no" arrow.' });
    const rejectEnds = blog();
    expect(rejectEnds.links.some((link) => link.exit === "reject")).toBe(false);
    expect(checkWorkflow(rejectEnds, agentBoard)).toEqual([]);
  });

  it("a step that cannot be reached from Wake up", () => {
    const flow = blog();
    flow.steps.push({ ...flow.steps[1]!, id: "stray", title: "stray" });
    flow.links.push({ id: "y", from: "stray", to: "done", exit: "next", repeat: false });
    expect(checkWorkflow(flow, agentBoard)).toContainEqual({ at: "stray", message: '"stray" cannot be reached from Wake up.' });
  });

  it("arrows that go round in a circle without a Repeat", () => {
    const flow = tickets();
    flow.links.find((link) => link.from === "merge")!.repeat = false;
    expect(messages(checkWorkflow(flow, agentBoard)).join(" ")).toContain("go round in a circle");
  });

  it("a Repeat arrow whose loop has no Check on the way round", () => {
    const flow = build(
      [
        ["wake", "wake"],
        ["a", "task"],
        ["b", "task"],
      ],
      [
        ["wake", "a", "next"],
        ["a", "b", "next"],
        ["b", "a", "next", true],
      ],
    );
    expect(checkWorkflow(flow, agentBoard)).toContainEqual({
      at: "l2",
      message: "This Repeat arrow could repeat for ever: there is no yes-or-no Check on the way round.",
    });
  });

  it("a workflow with no End at all, even when each loop has a Check", () => {
    // Each loop's Check can only leave into the other loop, so nothing ever finishes.
    const flow = build(
      [
        ["wake", "wake"],
        ["c", "check"],
        ["a", "task"],
        ["b", "task"],
      ],
      [
        ["wake", "c", "next"],
        ["c", "a", "yes"],
        ["c", "b", "no"],
        ["a", "c", "next", true],
        ["b", "c", "next", true],
      ],
    );
    expect(messages(checkWorkflow(flow, agentBoard))).toContain("Add an End: without one, the run can never finish.");
  });

  it("a step from which nothing leads on to an End", () => {
    // "no" leads into a loop that never comes back to the Check, so it can never finish.
    const flow = build(
      [
        ["wake", "wake"],
        ["c", "check"],
        ["done", "end"],
        ["x", "task"],
        ["y", "task"],
      ],
      [
        ["wake", "c", "next"],
        ["c", "done", "yes"],
        ["c", "x", "no"],
        ["x", "y", "next"],
        ["y", "x", "next", true],
      ],
    );
    const problems = checkWorkflow(flow, agentBoard);
    expect(problems).toContainEqual({ at: "x", message: 'From "x" the run can never finish: no way leads on to an End.' });
    expect(problems).toContainEqual({ at: "y", message: 'From "y" the run can never finish: no way leads on to an End.' });
    expect(problems.some((problem) => problem.at === "c")).toBe(false);
  });

  it("passes a ticket loop where two Checks share the way back", () => {
    // Urgent tickets and ordinary ones both go to Resolve; only "any? no" leaves the loop.
    const flow = build(
      [
        ["wake", "wake"],
        ["find", "task"],
        ["urgent", "check"],
        ["any", "check"],
        ["resolve", "task"],
        ["merge", "task"],
        ["done", "end"],
      ],
      [
        ["wake", "find", "next"],
        ["find", "urgent", "next"],
        ["urgent", "resolve", "yes"],
        ["urgent", "any", "no"],
        ["any", "resolve", "yes"],
        ["any", "done", "no"],
        ["resolve", "merge", "next"],
        ["merge", "find", "next", true],
      ],
    );
    expect(checkWorkflow(flow, agentBoard)).toEqual([]);
  });

  it("a Wake up with no schedule", () => {
    const flow = blog();
    delete flow.steps[0]!.schedule;
    expect(checkWorkflow(flow, agentBoard)).toEqual([{ at: "wake", message: "Choose when the job wakes up." }]);
  });

  it("Ask for changes pointing forward", () => {
    const flow = blog();
    flow.links.find((link) => link.exit === "changes")!.to = "publish";
    expect(messages(checkWorkflow(flow, agentBoard))).toContain(
      '"Ask for changes" must point back to a step that comes before "review".',
    );
  });

  it("an Ask for changes arrow on a person who cannot be asked for changes", () => {
    const flow = blog();
    flow.steps.find((step) => step.id === "review")!.allowChanges = false;
    expect(messages(checkWorkflow(flow, agentBoard))).toContain('"review" has no way out called "Ask for changes".');
  });

  it("a workspace's workflow with no agent to run it, or one that has left", () => {
    expect(messages(checkWorkflow(blog(), { members: ["agent-1"] }))).toEqual([
      "Choose which agent of the workspace runs this job.",
    ]);
    expect(messages(checkWorkflow({ ...blog(), runnerId: "gone" }, { members: ["agent-1"] }))).toEqual([
      "The agent chosen to run this job is no longer in the workspace. Choose another.",
    ]);
    expect(checkWorkflow({ ...blog(), runnerId: "agent-1" }, { members: ["agent-1"] })).toEqual([]);
  });
});

describe("which arrows can be drawn", () => {
  const flow = () => {
    const ticket = tickets();
    ticket.steps.push({ ...ticket.steps[1]!, id: "note", kind: "note" });
    return ticket;
  };

  it("takes a Check's ways out in order, and refuses a third arrow", () => {
    const fresh = build(
      [
        ["c", "check"],
        ["a", "task"],
        ["b", "task"],
        ["d", "task"],
      ],
      [],
    );
    expect(canLink(fresh, "c", "a")).toEqual({ ok: true, exit: "yes" });
    fresh.links.push({ id: "1", from: "c", to: "a", exit: "yes", repeat: false });
    expect(canLink(fresh, "c", "b")).toEqual({ ok: true, exit: "no" });
    fresh.links.push({ id: "2", from: "c", to: "b", exit: "no", repeat: false });
    expect(canLink(fresh, "c", "d")).toMatchObject({ ok: false });
  });

  it("refuses arrows into Wake up, out of End, to a note, to itself, or out of the workflow", () => {
    expect(canLink(flow(), "find", "wake")).toMatchObject({ ok: false });
    expect(canLink(flow(), "none", "find")).toMatchObject({ ok: false });
    expect(canLink(flow(), "find", "note")).toMatchObject({ ok: false });
    expect(canLink(flow(), "find", "find")).toMatchObject({ ok: false });
    expect(canLink(flow(), "find", "somewhere-else")).toMatchObject({ ok: false });
  });

  it("refuses, on a board, an arrow between a note and a step, and a workflow arrow that leaves its workflow", () => {
    const note = { id: "n", kind: "note", x: 0, y: 0, width: 100, height: 100 };
    expect(BoardDoc.safeParse({ items: [note], arrows: [{ id: "x", from: "n", to: "find" }], workflows: [tickets()] }).success).toBe(false);
    const other = { ...blog(), id: "w2", steps: blog().steps.map((step) => ({ ...step, id: `2${step.id}` })), links: [] };
    const leaving = tickets();
    leaving.links.push({ id: "out", from: "merge", to: "2done", exit: "next", repeat: false });
    expect(BoardDoc.safeParse({ workflows: [leaving, other] }).success).toBe(false);
    // Two workflows copied on one board must not share ids.
    expect(BoardDoc.safeParse({ workflows: [tickets(), { ...tickets(), id: "w2" }] }).success).toBe(false);
  });
});

describe("Run code steps", () => {
  const job = (steps: unknown[], schedule: Record<string, unknown> = { days: "every day", time: "09:00" }) => {
    let n = 0;
    return buildWorkflow(JobInput.parse({ name: "Code", schedule, steps }), { id: "w", x: 0, y: 0, runnerId: null }, (prefix) => `${prefix}${++n}`);
  };

  it("needs code, and keeps the code's own spacing", () => {
    const empty = job([{ key: "run", kind: "code" }]);
    expect(checkWorkflow(empty, { members: null }).map((problem) => problem.message)).toEqual(['Write the code that "Run code" runs.']);
    const made = job([{ key: "run", kind: "code", instructions: "\nfor f in *; do\n  echo $f\ndone\n\n", timeoutMinutes: 3 }]);
    const step = made.steps.find((each) => each.kind === "code")!;
    expect(step.instructions).toBe("for f in *; do\n  echo $f\ndone");
    expect(step.timeoutMinutes).toBe(3);
    expect(checkWorkflow(made, { members: null })).toEqual([]);
    expect(isCodeOnly(made)).toBe(true);
    expect(describeWorkflow(made).steps[0]).toMatchObject({ kind: "code", timeoutMinutes: 3 });
  });

  it("lets only a job made of Run code steps wake every few minutes", () => {
    const code = job([{ key: "run", kind: "code", instructions: "date" }], { days: "weekdays", everyMinutes: 5 });
    expect(checkWorkflow(code, { members: null })).toEqual([]);
    expect(code.steps[0]!.schedule).toMatchObject({ days: [1, 2, 3, 4, 5], everyMinutes: 5 });
    expect(describeWorkflow(code).schedule).toEqual({ days: [1, 2, 3, 4, 5], everyMinutes: 5 });
    const mixed = job(
      [
        { key: "run", kind: "code", instructions: "date" },
        { key: "think", kind: "task", instructions: "Think." },
      ],
      { days: "weekdays", everyMinutes: 5 },
    );
    expect(isCodeOnly(mixed)).toBe(false);
    expect(checkWorkflow(mixed, { members: null }).map((problem) => problem.message)).toContain(
      "Only a job made of Run code steps can wake every few minutes. Choose a time of day instead.",
    );
    expect(() => JobInput.parse({ name: "x", schedule: { days: "weekdays" }, steps: [{ key: "a", kind: "code", instructions: "date" }] })).toThrow(/everyMinutes/);
  });
});
