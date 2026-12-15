import { describe, expect, it } from "vitest";
import type { Evidence, FactoryRun, FactoryStep } from "@catervas/core";
import { finishProblem, runnableRevision } from "../src/factory/verify.js";
import type { FactoryPlan } from "../src/factory/plan.js";

// What a task of a software factory run must prove before it finishes (card kcard_12eec4c01d).

const plan: FactoryPlan = { version: 1, requirements: [{ id: "R1", text: "Sign in" }, { id: "R2", text: "Approve" }], covers: { c1: ["R1"] }, refusals: { c1: ["a wrong password"] } };
const step = (id: string, covers: string[], attempt = 1): FactoryStep => ({ id, runId: "r", title: id === "final" ? "Check the whole product" : id, cardId: id === "final" ? "cf" : "c1", after: [], covers, state: "running", attempt, handover: null });
let clock = 0;
const ev = (stepId: string, requirementId: string, kind: Evidence["kind"], result: Evidence["result"], commit = "aaaaaaa", attempt = 1): Evidence => ({
  id: `e${++clock}`, workspaceId: "g", applicationId: "app", runId: "r", specRevision: 1, requirementId, stepId, attempt, commit, kind, result, summary: "ran", at: clock,
});
const run = (steps: FactoryStep[], evidence: Evidence[]): FactoryRun =>
  ({ version: 1, id: "r", workspaceId: "g", applicationId: "app", state: "executing", approval: null, requirements: plan.requirements, steps, evidence, operations: [], spentAtStartUsd: null, createdAt: 0, updatedAt: 0 }) as FactoryRun;

/** Complete proof of the whole product at one commit. */
const full = (commit: string) => [
  ev("final", "R1", "install", "passed", commit),
  ev("final", "R1", "unit", "passed", commit),
  ev("final", "R1", "integration", "passed", commit),
  ...["R1", "R2"].flatMap((id) => [ev("final", id, "journey", "passed", commit), ev("final", id, "negative", "passed", commit)]),
];

describe("the proof a task needs before it finishes", () => {
  it("a task needs a passed check of each requirement it covers, and a passed negative check, from this attempt", () => {
    const s = step("t", ["R1"], 2);
    expect(finishProblem(run([s], []), "t", plan, false)).toMatch(/a passed check of R1/);
    // Proof from an earlier attempt does not count.
    expect(finishProblem(run([s], [ev("t", "R1", "unit", "passed", "aaaaaaa", 1), ev("t", "R1", "negative", "passed", "aaaaaaa", 1)]), "t", plan, false)).toMatch(/a passed check of R1/);
    expect(finishProblem(run([s], [ev("t", "R1", "unit", "passed", "aaaaaaa", 2)]), "t", plan, false)).toMatch(/negative check/);
    expect(finishProblem(run([s], [ev("t", "R1", "unit", "passed", "aaaaaaa", 2), ev("t", "R1", "negative", "passed", "aaaaaaa", 2)]), "t", plan, false)).toBeNull();
    // A later failure of the same check replaces its pass.
    const broken = [ev("t", "R1", "unit", "passed", "aaaaaaa", 2), ev("t", "R1", "negative", "passed", "aaaaaaa", 2), ev("t", "R1", "unit", "failed", "aaaaaaa", 2)];
    expect(finishProblem(run([s], broken), "t", plan, false)).toMatch(/failed unit check of R1/);
  });

  it("the whole product needs a clean install, tests, and a journey and negative check of each requirement at one revision", () => {
    const f = step("final", ["R1", "R2"]);
    expect(finishProblem(run([f], []), "final", plan, true)).toMatch(/Install it from a clean copy/);
    expect(finishProblem(run([f], full("bbbbbbb")), "final", plan, true)).toBeNull();
    expect(runnableRevision(run([f], full("bbbbbbb")), f)).toBe("bbbbbbb");
  });

  it("a broken journey stops completion even when the unit tests pass", () => {
    const f = step("final", ["R1", "R2"]);
    const evidence = [...full("bbbbbbb"), ev("final", "R2", "journey", "failed", "bbbbbbb")];
    expect(finishProblem(run([f], evidence), "final", plan, true)).toMatch(/failed journey check of R2/);
  });

  it("a result from another commit is stale and does not count", () => {
    const f = step("final", ["R1", "R2"]);
    // Every check passed at an older commit; the newest clean install is of a new commit with only its tests run.
    const evidence = [...full("aaaaaaa"), ev("final", "R1", "install", "passed", "ccccccc"), ev("final", "R1", "unit", "passed", "ccccccc")];
    const problem = finishProblem(run([f], evidence), "final", plan, true);
    expect(problem).toMatch(/runnable revision ccccccc/);
    expect(problem).toMatch(/journey check of R1/);
  });

  it("a failed install or integration test at the revision stops completion too", () => {
    const f = step("final", ["R1", "R2"]);
    const evidence = [...full("bbbbbbb"), ev("final", "R1", "integration", "failed", "bbbbbbb")];
    expect(finishProblem(run([f], evidence), "final", plan, true)).toMatch(/failed integration check/);
  });
});
