import { describe, expect, it } from "vitest";
import {
  FactoryError,
  addEvidence,
  approveRun,
  canMoveRun,
  deliverRun,
  loadRun,
  moveRun,
  moveStep,
  newRun,
  recordOperation,
  saveRun,
  stepsProblem,
  targetReached,
  uncoveredRequirements,
  type Approval,
  type Evidence,
  type FactoryRun,
} from "../src/index.js";

const approval: Approval = {
  approvedBy: "person_1",
  approvedAt: 1,
  specPage: "page_1",
  specRevision: 3,
  repository: "acme/expenses",
  branch: "main",
  tests: ["pnpm test"],
  repairLimit: 3,
  budgetCents: 5000,
  operations: ["write-branch"],
};

function run(): FactoryRun {
  const base = newRun({ id: "run_1", workspaceId: "grp_1", applicationId: "app_1", now: 1, requirements: [{ id: "R1", text: "Sign in" }, { id: "R2", text: "Approve" }] });
  return {
    ...approveRun(base, approval, 2),
    steps: [
      { id: "s1", runId: "run_1", title: "Auth", cardId: null, after: [], covers: ["R1"], state: "waiting", attempt: 0, handover: null },
      { id: "s2", runId: "run_1", title: "Approve", cardId: null, after: ["s1"], covers: ["R2"], state: "waiting", attempt: 0, handover: null },
    ],
  };
}
const proof = (over: Partial<Evidence> = {}): Evidence => ({
  id: "e1", workspaceId: "grp_1", applicationId: "app_1", runId: "run_1", specRevision: 3, requirementId: "R1", stepId: "s1", attempt: 1,
  commit: "abc1234", kind: "unit", result: "passed", summary: "ok", at: 3, ...over,
});

describe("factory records", () => {
  it("keeps a valid run through a save and reload", () => {
    const r = run();
    expect(loadRun(saveRun(r))).toEqual(r);
    expect(() => loadRun(JSON.stringify({ ...r, state: "nonsense" }))).toThrow();
  });

  it("refuses invalid state changes and states that need an approval", () => {
    expect(canMoveRun("delivered", "executing")).toBe(false);
    expect(() => moveRun(run(), "delivered", 3)).toThrow(FactoryError);
    expect(() => moveRun(newRun({ id: "r", workspaceId: "g", applicationId: "a", now: 1 }), "planning", 2)).toThrow(/cannot go|no approval/);
    expect(moveRun(run(), "planning", 3).state).toBe("planning");
  });

  it("does not let an agent approve, nor approve twice", () => {
    const draft = newRun({ id: "r", workspaceId: "g", applicationId: "a", now: 1 });
    expect(() => approveRun(draft, approval, 2, ["person_1"])).toThrow(/own spec/);
    expect(() => approveRun(run(), approval, 3)).toThrow(/draft/);
  });

  it("records an operation once", () => {
    const first = recordOperation(run(), "op1", 3);
    expect(first.first).toBe(true);
    const again = recordOperation(first.run, "op1", 4);
    expect(again.first).toBe(false);
    expect(again.run.operations).toEqual(["op1"]);
  });

  it("orders steps and stops repairs at the limit", () => {
    let r = run();
    expect(() => moveStep(r, "s2", "running", 3)).toThrow(/waits for s1/);
    r = moveStep(r, "s1", "running", 3);
    r = moveStep(r, "s1", "failed", 4);
    for (let n = 0; n < 3; n++) {
      r = moveStep(r, "s1", "running", 5);
      r = moveStep(r, "s1", "failed", 6);
    }
    expect(() => moveStep(r, "s1", "running", 7)).toThrow(/repair attempts/);
  });

  it("refuses evidence of another workspace, revision, step or requirement, and a repeat", () => {
    const r = run();
    expect(() => addEvidence(r, proof({ workspaceId: "grp_2" }), 4)).toThrow(/another workspace/);
    expect(() => addEvidence(r, proof({ specRevision: 2 }), 4)).toThrow(/revision/);
    expect(() => addEvidence(r, proof({ stepId: "zz" }), 4)).toThrow(/no step/);
    expect(() => addEvidence(r, proof({ requirementId: "R9" }), 4)).toThrow(/no requirement/);
    const once = addEvidence(r, proof(), 4);
    expect(() => addEvidence(once, proof(), 5)).toThrow(/already/);
    expect(() => addEvidence(r, proof({ commit: "not-a-commit" }), 4)).toThrow();
  });

  it("delivers only with every step verified and every requirement proved", () => {
    let r = run();
    expect(uncoveredRequirements(r)).toEqual(["R1", "R2"]);
    r = moveRun(moveRun(moveRun(r, "planning", 3), "executing", 4), "verifying", 5);
    expect(() => deliverRun(r, 6)).toThrow(/not verified/);
    r = moveStep(moveStep(r, "s1", "running", 6), "s1", "verified", 7);
    r = moveStep(moveStep(r, "s2", "running", 8), "s2", "verified", 9);
    expect(() => deliverRun(r, 10)).toThrow(/No passed evidence/);
    r = addEvidence(addEvidence(r, proof(), 10), proof({ id: "e2", requirementId: "R2", stepId: "s2" }), 11);
    expect(deliverRun(r, 12).state).toBe("delivered");
  });

  it("finds circles, missing prerequisites and uncovered requirements", () => {
    const r = run();
    expect(stepsProblem(r)).toBeNull();
    expect(stepsProblem({ ...r, steps: [{ ...r.steps[0]!, after: ["s2"] }, r.steps[1]!] })).toMatch(/circle/);
    expect(stepsProblem({ ...r, steps: [{ ...r.steps[0]!, after: ["nope"] }, r.steps[1]!] })).toMatch(/does not exist/);
    expect(stepsProblem({ ...r, steps: [r.steps[0]!] })).toMatch(/No step covers R2/);
  });

  it("tells whether a target is reached", () => {
    expect(targetReached({ id: "t", metric: "requests", baseline: 50, goal: 2, direction: "down" }, 2)).toBe(true);
    expect(targetReached({ id: "t", metric: "requests", baseline: 50, goal: 2, direction: "down" }, 3)).toBe(false);
  });
});
