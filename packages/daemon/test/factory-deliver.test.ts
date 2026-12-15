import { describe, expect, it } from "vitest";
import type { Evidence, FactoryRun, FactoryStep } from "@catervas/core";
import { deliver, pullRequestFacts, pullRequestNumber, type GitHubGet } from "../src/factory/deliver.js";

// Delivering a verified software factory run (card kcard_bbc1c3f50d): one pull request, checked with GitHub, one
// report, and never a claim of a deployment that did not happen.

const REV = "abc1234def5678";
let clock = 0;
const ev = (requirementId: string, kind: Evidence["kind"]): Evidence => ({
  id: `e${++clock}`, workspaceId: "g", applicationId: "kcard_e", runId: "r", specRevision: 2, requirementId, stepId: "final", attempt: 1, commit: REV, kind, result: "passed", summary: `${kind} passed`, at: clock,
});
const steps: FactoryStep[] = [
  { id: "t1", runId: "r", title: "Sign in", cardId: "t1", after: [], covers: ["R1"], state: "verified", attempt: 1, handover: "done" },
  { id: "final", runId: "r", title: "Check the whole product", cardId: "final", after: ["t1"], covers: ["R1"], state: "verified", attempt: 1, handover: "checked" },
];

function fixture(state: FactoryRun["state"] = "verifying") {
  let run = {
    version: 1, id: "r", workspaceId: "g", applicationId: "kcard_e", state,
    approval: { approvedBy: "p", approvedAt: 1, specPage: "page_s", specRevision: 2, repository: "acme/expenses", branch: "main", tests: ["pnpm test"], repairLimit: 3, budgetCents: null, operations: ["open-pull-request"] },
    requirements: [{ id: "R1", text: "A person signs in." }], steps,
    evidence: [ev("R1", "install"), ev("R1", "unit"), ev("R1", "integration"), ev("R1", "journey"), ev("R1", "negative")],
    operations: [], spentAtStartUsd: null, createdAt: 0, updatedAt: 0,
  } as FactoryRun;
  const pages = new Map<string, string>();
  const store = { changeFactoryRun: (_g: string, _id: string, change: (run: FactoryRun) => FactoryRun) => (run = change(run)) };
  const writer = (name: string, markdown: string) => {
    pages.set(name, markdown);
    return `page_${[...pages.keys()].indexOf(name)}`;
  };
  return { store, pages, writer, get run() { return run; } };
}

/** GitHub as the test wants it: one pull request with a head commit, a base and some checks. */
const github = (head: string, options: { base?: string; merged?: boolean; closed?: boolean; checks?: string[] } = {}): GitHubGet => async (route) => {
  if (route === "/repos/acme/expenses/pulls/7") {
    return { status: 200, body: { head: { sha: head }, base: { ref: options.base ?? "main" }, html_url: "https://github.com/acme/expenses/pull/7", state: options.closed ? "closed" : "open", merged: options.merged === true } };
  }
  if (route.includes("/check-runs")) return { status: 200, body: { check_runs: (options.checks ?? ["success"]).map((each) => (each === "running" ? { status: "in_progress", conclusion: null } : { status: "completed", conclusion: each })) } };
  if (route.endsWith("/status")) return { status: 200, body: { statuses: [] } };
  return { status: 404, body: null };
};
const input = { pullRequest: "https://github.com/acme/expenses/pull/7", launch: "1. pnpm install\n2. pnpm start", limitations: "Nothing known." };

describe("delivering a verified run", () => {
  it("one verified change gives one delivered run and one report, also after a second try", async () => {
    const f = fixture();
    const first = await deliver(f.store, "g", f.run, input, github(REV), f.writer, "Expense app", 10);
    expect(first.run.state).toBe("delivered");
    expect(first.pullRequest).toMatchObject({ number: 7, state: "open", checks: "passed" });
    const again = await deliver(f.store, "g", f.run, input, github(REV), f.writer, "Expense app", 11);
    expect(again.report).toBe(first.report);
    expect(f.pages.size).toBe(1);
    expect(f.run.operations.filter((each) => each.startsWith("deliver:"))).toHaveLength(1);
    const report = [...f.pages.values()][0]!;
    expect(report).toContain("open, waiting for a merge into main");
    expect(report).toContain("It is not deployed. A merge is not a deployment.");
    expect(report).toContain("R1, A person signs in.: install");
  });

  it("refuses a changed commit, a failed or running check, another branch and a closed pull request, and claims nothing", async () => {
    const cases: [GitHubGet, RegExp][] = [
      [github("9999999aaaa"), /proven at abc1234def56/],
      [github(REV, { checks: ["success", "failure"] }), /required check .* failed/],
      [github(REV, { checks: ["running"] }), /still run/],
      [github(REV, { base: "develop" }), /goes into develop/],
      [github(REV, { closed: true }), /closed without a merge/],
    ];
    for (const [get, words] of cases) {
      const f = fixture();
      await expect(deliver(f.store, "g", f.run, input, get, f.writer, "Expense app", 10)).rejects.toThrow(words);
      expect(f.run.state).toBe("verifying");
      expect(f.pages.size).toBe(0);
    }
  });

  it("delivers only a verified run with a GitHub sign-in, launch steps and the pull request of its own repository", async () => {
    await expect(deliver(fixture("executing").store, "g", fixture("executing").run, input, github(REV), fixture().writer, "x", 1)).rejects.toThrow(/run is executing/);
    const f = fixture();
    await expect(deliver(f.store, "g", f.run, input, null, f.writer, "x", 1)).rejects.toThrow(/no GitHub sign-in/);
    await expect(deliver(f.store, "g", f.run, { ...input, launch: " " }, github(REV), f.writer, "x", 1)).rejects.toThrow(/how to launch/);
    expect(() => pullRequestNumber("https://github.com/other/repo/pull/3", "acme/expenses")).toThrow(/in other\/repo/);
    expect(pullRequestNumber("#12", "acme/expenses")).toBe(12);
  });

  it("reads a merged pull request as merged, and a commit with no checks as having none", async () => {
    expect(await pullRequestFacts(github(REV, { merged: true, checks: [] }), "acme/expenses", 7)).toMatchObject({ state: "merged", checks: "none" });
  });
});
