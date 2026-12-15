import { describe, expect, it } from "vitest";
import type { FactoryRun } from "@catervas/core";
import { proofCounts, runStateWords } from "../src/FactoryRunPanel";

// The words of a software factory run on its epic's card (card kcard_71575f749a): an unfinished run never shows
// success, and a delivered one never claims a deployment.

const base = {
  version: 1, id: "r", workspaceId: "g", applicationId: "kcard_e",
  approval: { approvedBy: "p", approvedAt: 1, specPage: "page_s", specRevision: 2, repository: "acme/x", branch: "main", tests: ["pnpm test"], repairLimit: 3, budgetCents: null, operations: [] },
  requirements: [{ id: "R1", text: "Sign in" }, { id: "R2", text: "Approve" }],
  steps: [{ id: "s1", runId: "r", title: "Sign in", cardId: "s1", after: [], covers: ["R1"], state: "failed", attempt: 4, handover: null }],
  evidence: [{ id: "e1", workspaceId: "g", applicationId: "kcard_e", runId: "r", specRevision: 2, requirementId: "R1", stepId: "s1", attempt: 1, commit: "abc1234", kind: "unit", result: "passed", summary: "ok", at: 1 }],
  operations: [], spentAtStartUsd: null, createdAt: 0, updatedAt: 0,
} as unknown as FactoryRun;

describe("the words of a run", () => {
  it("shows success only for a delivered run, and even then claims no deployment", () => {
    for (const state of ["approved", "planning", "executing", "verifying", "paused", "blocked", "failed", "cancelled"] as const) {
      const words = runStateWords({ ...base, state });
      expect(words.tone, state).not.toBe("pass");
      expect(words.words, state).not.toMatch(/deliver|success|done/i);
    }
    const delivered = runStateWords({ ...base, state: "delivered", operations: ["deliver:7:abc1234"] });
    expect(delivered.tone).toBe("pass");
    expect(delivered.words).toContain("pull request 7");
    expect(delivered.words).toContain("not deployed unless the report says so");
  });

  it("names the task that failed at the limit, and counts only requirements with passed evidence", () => {
    expect(runStateWords({ ...base, state: "failed" }).words).toContain('"Sign in" failed 4 times');
    expect(proofCounts(base)).toEqual({ covered: ["R1"], total: 2 });
  });
});
