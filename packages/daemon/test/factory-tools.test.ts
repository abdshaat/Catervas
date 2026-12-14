import { describe, expect, it } from "vitest";
import { approveRun, FactoryError, moveRun, moveStep, newRun, type Approval, type FactoryRun } from "@catervas/core";
import { FACTORY_TOOLS, FactoryTools, type RunStore } from "../src/factory/tools.js";
import { workspaceInstructions, workspaceTools } from "../src/workspace-mcp.js";

const approval: Approval = {
  approvedBy: "p1", approvedAt: 1, specPage: "page_spec", specRevision: 4, repository: "acme/expenses", branch: "main",
  tests: ["pnpm test"], repairLimit: 3, budgetCents: null, operations: ["write-branch", "open-pull-request"],
};

function setup() {
  let run: FactoryRun = approveRun(newRun({ id: "run1", workspaceId: "g1", applicationId: "app1", now: 1, requirements: [{ id: "R1", text: "Sign in" }, { id: "R2", text: "Save expenses" }] }), approval, 2);
  run = { ...run, steps: [
    { id: "s1", runId: "run1", title: "Sign in", cardId: "kcard_1", after: [], covers: ["R1"], state: "waiting", attempt: 0, handover: null },
    { id: "s2", runId: "run1", title: "Expenses", cardId: "kcard_2", after: ["s1"], covers: ["R2"], state: "waiting", attempt: 0, handover: null },
  ] };
  run = moveRun(moveRun(run, "planning", 3), "executing", 4);
  const store: RunStore = {
    factoryRun: (g, id) => (g === run.workspaceId && id === run.id ? run : null),
    unfinishedFactoryRuns: (g) => (g === run.workspaceId ? [run] : []),
    changeFactoryRun: (g, id, change) => {
      if (g !== run.workspaceId || id !== run.id) throw new FactoryError("There is no such run.");
      run = change(run);
      return run;
    },
  };
  return { tools: new FactoryTools(store, () => 10), store, get run() { return run; }, start: (id: string) => (run = moveStep(run, id, "running", 5)) };
}
const evidence = { step: "s1", requirement: "R1", kind: "journey", result: "passed", summary: "Signed in and out in a clean install.", commit: "abc1234", spec_revision: 4 };

describe("the software factory's run tools", () => {
  it("an agent reads the approved scope and its own step", () => {
    const s = setup();
    const before = s.tools.context("g1", {}) as any;
    expect(before.approved).toEqual({ specPage: "page_spec", specRevision: 4 });
    expect(before).toMatchObject({ repository: "acme/expenses", branch: "main", tests: ["pnpm test"], repairLimit: 3 });
    expect(before.yourStep.map((step: any) => step.id)).toEqual(["s1"]);
    s.start("s1");
    expect((s.tools.context("g1", { run: "run1" }) as any).yourStep).toMatchObject([{ id: "s1", state: "running" }]);
    expect(JSON.stringify(before).length).toBeLessThan(2500);
  });

  it("saves evidence for the step it is on, once, and reports it in the status", () => {
    const s = setup();
    s.start("s1");
    expect(s.tools.record("g1", evidence)).toMatchObject({ message: "Evidence saved." });
    expect(s.tools.record("g1", evidence)).toMatchObject({ message: "That result was already recorded." });
    expect(s.run.evidence).toHaveLength(1);
    expect(s.run.evidence[0]).toMatchObject({ runId: "run1", specRevision: 4, requirementId: "R1", stepId: "s1", attempt: 1, commit: "abc1234" });
    expect(s.tools.status("g1", {})).toMatchObject({ evidence: { passed: 1, failed: 0 }, uncoveredRequirements: ["R2"], steps: { running: 1, waiting: 1 } });
  });

  it("refuses evidence for the wrong revision, a step that is not running, an unknown requirement or a key", () => {
    const s = setup();
    expect(() => s.tools.record("g1", evidence)).toThrow(/not running/);
    s.start("s1");
    expect(() => s.tools.record("g1", { ...evidence, spec_revision: 3 })).toThrow(/another revision/);
    expect(() => s.tools.record("g1", { ...evidence, requirement: "R9" })).toThrow(/no requirement/);
    expect(() => s.tools.record("g1", { ...evidence, step: "s2" })).toThrow(/not running/);
    expect(() => s.tools.record("g1", { ...evidence, commit: "not-a-commit" })).toThrow(/not complete/);
    expect(() => s.tools.record("g1", { ...evidence, summary: "used key sk-ant-api03-abcdefghijk" })).toThrow(/key/);
    expect(s.run.evidence).toHaveLength(0);
  });

  it("another workspace sees no run", () => {
    const s = setup();
    expect(() => s.tools.context("g2", {})).toThrow(/no run going/);
    expect(() => s.tools.status("g2", { run: "run1" })).toThrow(/no such run/);
  });

  it("keeps the connector's text within the limits, tool by tool", () => {
    const offers = { goal: true, mail: true, domainMail: true, designSystem: true, factory: true };
    expect(workspaceInstructions(offers).length).toBeLessThanOrEqual(4096);
    for (const tool of workspaceTools(offers)) expect(tool.description.length, tool.name).toBeLessThanOrEqual(2048);
    expect(workspaceTools({ goal: true }).some((tool) => tool.name === "get_run_context")).toBe(false);
    expect(FACTORY_TOOLS.map((tool) => tool.name)).toEqual(["get_run_context", "get_run_status", "record_evidence"]);
  });
});
