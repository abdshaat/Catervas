import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { GroupSpec, type Approval, type FactoryRun, type MaintenancePolicy } from "@catervas/core";
import { Store } from "../src/store.js";
import { runHealthCheck, setHealthStopped, syncHealthJob } from "../src/factory/health.js";
import { repairCardFor, RepairTools, requiredChecks } from "../src/factory/repair.js";
import { FactoryTools } from "../src/factory/tools.js";
import type { GitHubGet } from "../src/factory/deliver.js";
import { tempHome } from "./helpers.js";

// Repairing a deployed regression (card kcard_488bb74605): one incident gives one repair, proven by commit, released
// only as a tested pull request under the policy. An unreproduced fault or a forbidden change never releases anything.

let home: string | null = null;
afterEach(() => {
  if (home) fs.rmSync(home, { recursive: true, force: true });
  home = null;
});

const RELEASE = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678";
const FIX = "f1f2f3f4f5f60718293a4b5c6d7e8f9012345678";
const FIX2 = "e1e2e3e4e5f60718293a4b5c6d7e8f9012345678";
const approval: Approval = {
  approvedBy: "p1", approvedAt: 1, specPage: "page_1", specRevision: 2, repository: "acme/expenses", branch: "main",
  tests: ["pnpm test"], repairLimit: 3, budgetCents: null, operations: ["open-pull-request"],
};
const run: FactoryRun = {
  version: 1, id: "run_1", workspaceId: "grp_a", applicationId: "app_1", state: "delivered", approval, requirements: [], steps: [], evidence: [],
  operations: [`deliver:3:${RELEASE}`], spentAtStartUsd: null, createdAt: 1, updatedAt: 1,
};
const basePolicy: MaintenancePolicy = {
  version: 1, workspaceId: "grp_a", applicationId: "app_1", runId: "run_1", revision: 1, environment: "test", releaseId: RELEASE,
  healthUrl: "https://t.example/health", schedule: { days: [0, 1, 2, 3, 4, 5, 6], everyMinutes: 5 },
  journeys: ["GET /expenses", "a manager approves an expense"], allowedFixes: ["Expense list errors"], allowedEnhancements: [], targets: [], budgetCents: null,
  releaseRights: "pull-request", stopConditions: [], approvedBy: "p1", approvedAt: 1,
};
const at = (minute: number) => new Date(2026, 11, 16, 10, minute).getTime();

/** A workspace whose deployed application now answers its expense list with 503, after one health check. */
async function broken(policy: Partial<MaintenancePolicy> = {}, options: { spent?: () => number } = {}) {
  home = tempHome();
  const store = new Store(path.join(home, "catervas.db"));
  store.account.saveGroup(GroupSpec.parse({ id: "grp_a", ownerId: "owner", name: "A", connectors: [], skills: [], github: null }));
  store.saveFactoryRun("grp_a", run);
  store.saveMaintenancePolicy("grp_a", { ...basePolicy, ...policy });
  const jobId = syncHealthJob(store, "grp_a", "app_1", ["agent_1"], at(0))!;
  const fetch = async (url: string) =>
    url.endsWith("/health") ? new Response(JSON.stringify({ release: RELEASE.slice(0, 7) }), { status: 200 }) : new Response("down", { status: 503 });
  const check = await runHealthCheck(store, jobId, { fetch: fetch as never, now: () => at(5), dueAt: at(5) });
  if (!check.ran) throw new Error(check.reason);
  const incident = check.incidents[0]!.incident;
  // The board's parts that the tests do not build: the application's epic card and its agent.
  const board = Object.assign(Object.create(store) as Store, {
    listKanbanEpics: () => new Map([["app_1", { cardId: "app_1", specPage: null, specName: null, state: "running", agentId: "agent_1", createdAt: 0 }]]),
    getKanbanCard: (id: string) => (id === "app_1" ? { groupId: "grp_a", title: "Expense app" } : undefined),
  }) as Store;
  const pages = new Map<string, string>();
  let clock = at(10);
  const pulls = new Map<number, { head: string; files: { filename: string; status: string }[]; checks?: string; base?: string }>();
  const github: GitHubGet = async (route) => {
    const match = route.match(/^\/repos\/acme\/expenses\/pulls\/(\d+)(\/files)?/);
    const pull = match ? pulls.get(Number(match[1])) : undefined;
    if (match && pull && match[2]) {
      const page = Number(new URL(route, "https://x").searchParams.get("page") ?? "1");
      return { status: 200, body: pull.files.slice((page - 1) * 100, page * 100) };
    }
    if (match && pull) return { status: 200, body: { head: { sha: pull.head }, base: { ref: pull.base ?? "main" }, html_url: `https://github.com/acme/expenses/pull/${match[1]}`, state: "open", merged: false } };
    if (route.includes("/check-runs")) {
      const head = route.split("/commits/")[1]!.split("/")[0];
      const conclusion = [...pulls.values()].find((each) => each.head === head)?.checks ?? "success";
      return { status: 200, body: { check_runs: [{ status: conclusion === "running" ? "in_progress" : "completed", conclusion }] } };
    }
    if (route.endsWith("/status")) return { status: 200, body: { statuses: [] } };
    return { status: 404, body: null };
  };
  const tools = new RepairTools(board, {
    now: () => (clock += 1000),
    spent: options.spent ? () => options.spent!() : undefined,
    github: () => github,
    writeReport: (_caller, name, markdown) => {
      pages.set(name, markdown);
      return `page_${[...pages.keys()].indexOf(name)}`;
    },
  });
  const me = { groupId: "grp_a", agentId: "agent_1" };
  const call = (name: string, args: Record<string, unknown>) => tools.call(me, name, args) as any;
  return { store, board, incident, tools, me, call, pages, pulls };
}

/** Prove a repair up to the fix commit: the fault reproduced, the regression test fails at the release and passes with every check at `fix`. */
function prove(call: (name: string, args: Record<string, unknown>) => any, repair: string, fix = FIX) {
  const base = { repair, summary: "ran it" };
  call("record_repair_evidence", { ...base, kind: "reproduction", test: "a manager approves an expense", result: "failed", commit: RELEASE });
  call("record_repair_evidence", { ...base, kind: "regression", test: "pnpm vitest run test/list.test.ts", file: "test/list.test.ts", result: "failed", commit: RELEASE });
  call("record_repair_evidence", { ...base, kind: "regression", test: "pnpm vitest run test/list.test.ts", result: "passed", commit: fix });
  for (const test of ["pnpm test", "GET /expenses", "a manager approves an expense"]) call("record_repair_evidence", { ...base, kind: "check", test, result: "passed", commit: fix });
}

const goodPull = { head: FIX, files: [{ filename: "src/list.ts", status: "modified" }, { filename: "test/list.test.ts", status: "added" }] };

describe("repairing a deployed regression", () => {
  it("one reproduced incident gives one card, one repair, one tested pull request and a regression test kept for later repairs", async () => {
    const f = await broken();
    expect(f.incident.symptom).toBe("journey-status-5xx: get /expenses");
    const card = repairCardFor(f.board, "grp_a", f.incident, ["agent_1"]);
    expect(card).toMatchObject({ agentId: "agent_1" });
    expect(card!.description).toContain(f.incident.id);

    const started = f.call("start_repair", { incident: f.incident.id, fix: "expense list errors" });
    expect(started).toMatchObject({ state: "reproducing", fix: "Expense list errors", reproduceAt: RELEASE, attempt: "1 of 3" });
    // Plain-word journeys and the approved tests are checks of the repair, which the scheduled check never ran.
    expect(started.checks).toEqual(["pnpm test", "GET /expenses", "a manager approves an expense"]);
    // A duplicate alert or a second start gives the same repair, and no second card.
    expect(f.call("start_repair", { incident: f.incident.id, fix: "Expense list errors" }).repair).toBe(started.repair);
    expect(repairCardFor(f.board, "grp_a", f.incident, ["agent_1"])).toBeNull();

    prove(f.call, started.repair);
    f.pulls.set(7, goodPull);
    const done = await f.call("finish_repair", { repair: started.repair, pull_request: "https://github.com/acme/expenses/pull/7" });
    expect(done).toMatchObject({ state: "delivered", pullRequest: 7 });
    expect(done.message).toContain("not merged or deployed");
    expect(f.pages.size).toBe(1);
    const report = [...f.pages.values()][0]!;
    expect(report).toContain("It is not deployed");
    expect(report).toContain("test/list.test.ts");
    // A second finish changes nothing and writes no second page.
    expect((await f.call("finish_repair", { repair: started.repair, pull_request: 7 })).state).toBe("delivered");
    expect(f.pages.size).toBe(1);
    // The incident stays open: a merge is not a deployment.
    expect(f.store.incident("grp_a", f.incident.id)!.state).toBe("open");
    // The regression test is now a check of every later repair of this application.
    expect(requiredChecks(f.board, "grp_a", f.store.maintenancePolicy("grp_a", "app_1")!, run)).toContain("pnpm vitest run test/list.test.ts");
  });

  it("gives a fault that comes and goes one repair, and the card to another agent when the builder is gone", async () => {
    const f = await broken();
    // The builder was deleted: the card goes to the workspace's first agent.
    expect(repairCardFor(f.board, "grp_a", f.incident, ["agent_2"])).toMatchObject({ agentId: "agent_2" });
    const { repair } = f.call("start_repair", { incident: f.incident.id, fix: "Expense list errors" });
    // A pass closes the incident, and the next failure opens a new one on the same release with the same symptom.
    expect(f.store.recoverIncidents("grp_a", "app_1", at(30))).toBe(1);
    const again = f.store.noteIncident("grp_a", { id: "inc_again", applicationId: "app_1", release: RELEASE, symptom: f.incident.symptom, at: at(35), summary: "503 again" });
    expect(again.opened).toBe(true);
    expect(repairCardFor(f.board, "grp_a", again.incident, ["agent_1"])).toBeNull();
    // Another symptom is another fault, with a card of its own.
    const other = f.store.noteIncident("grp_a", { id: "inc_other", applicationId: "app_1", release: RELEASE, symptom: "health-status-5xx", at: at(36), summary: "503" });
    expect(repairCardFor(f.board, "grp_a", other.incident, ["agent_1"])).toMatchObject({ agentId: "agent_1" });
    expect(f.store.repair("grp_a", repair)!.state).toBe("reproducing");
  });

  it("joins a short and a long form of the fix commit, and reads every page of a long pull request's files", async () => {
    const f = await broken();
    const { repair } = f.call("start_repair", { incident: f.incident.id, fix: "Expense list errors" });
    const base = { repair, summary: "ran it" };
    f.call("record_repair_evidence", { ...base, kind: "reproduction", test: "GET /expenses", result: "failed", commit: RELEASE });
    f.call("record_repair_evidence", { ...base, kind: "regression", test: "pnpm vitest run test/list.test.ts", file: "test/list.test.ts", result: "failed", commit: RELEASE });
    f.call("record_repair_evidence", { ...base, kind: "regression", test: "pnpm vitest run test/list.test.ts", result: "passed", commit: FIX });
    // The checks name the fix by its short form.
    for (const test of ["pnpm test", "GET /expenses", "a manager approves an expense"]) f.call("record_repair_evidence", { ...base, kind: "check", test, result: "passed", commit: FIX.slice(0, 10) });
    const many = Array.from({ length: 150 }, (_, index) => ({ filename: `src/f${index}.ts`, status: "modified" }));
    f.pulls.set(7, { head: FIX, files: [...many, { filename: "test/list.test.ts", status: "added" }] });
    expect((await f.call("finish_repair", { repair, pull_request: 7 })).state).toBe("delivered");
  });

  it("never releases an unreproduced fault, and ends it as not reproduced only after a real try", async () => {
    const f = await broken();
    const { repair } = f.call("start_repair", { incident: f.incident.id, fix: "Expense list errors" });
    f.pulls.set(7, goodPull);
    await expect(f.call("finish_repair", { repair, pull_request: 7 })).rejects.toThrow(/not reproduced/);
    // A reproduction at another commit is not a reproduction of the deployed release, and fixing comes after reproducing.
    expect(() => f.call("record_repair_evidence", { repair, kind: "reproduction", test: "GET /expenses", result: "failed", commit: FIX, summary: "x" })).toThrow(/does not count/);
    expect(() => f.call("record_repair_evidence", { repair, kind: "check", test: "pnpm test", result: "passed", commit: FIX, summary: "x" })).toThrow(/Reproduce the fault first/);
    await expect(f.call("finish_repair", { repair, not_reproduced: "It answered 200 every time." })).rejects.toThrow(/Try to reproduce/);
    f.call("record_repair_evidence", { repair, kind: "reproduction", test: "GET /expenses", result: "passed", commit: RELEASE.slice(0, 12), summary: "200 every time" });
    const ended = await f.call("finish_repair", { repair, not_reproduced: "It answered 200 every time." });
    expect(ended.state).toBe("unreproduced");
    await f.call("finish_repair", { repair, pull_request: 7 });
    expect(f.store.repair("grp_a", repair)!.state).toBe("unreproduced");
    expect(f.store.repair("grp_a", repair)!.pullRequest).toBeNull();
  });

  it("refuses a fix outside the policy, a policy without release rights, and a release the policy does not name", async () => {
    const f = await broken();
    expect(() => f.call("start_repair", { incident: f.incident.id, fix: "Rewrite the database" })).toThrow(/Keep it as a proposal/);
    expect(f.store.repairOfIncident("grp_a", f.incident.id)).toBeNull();
    const none = await broken({ releaseRights: "none" });
    expect(repairCardFor(none.board, "grp_a", none.incident, ["agent_1"])).toBeNull();
    expect(() => none.call("start_repair", { incident: none.incident.id, fix: "Expense list errors" })).toThrow(/no release rights/);
    const noFixes = await broken({ allowedFixes: [] });
    expect(repairCardFor(noFixes.board, "grp_a", noFixes.incident, ["agent_1"])).toBeNull();
  });

  it("stops a release when the policy changed, the person stopped maintenance, or the pull request is not the proven fix", async () => {
    const f = await broken();
    const { repair } = f.call("start_repair", { incident: f.incident.id, fix: "Expense list errors" });
    prove(f.call, repair);
    const refusals: [object, RegExp][] = [
      [{ ...goodPull, head: FIX2 }, /proven at f1f2f3f4f5f6/],
      [{ ...goodPull, base: "develop" }, /goes into develop/],
      [{ ...goodPull, checks: "failure" }, /failed/],
      [{ ...goodPull, checks: "running" }, /still run/],
      [{ ...goodPull, files: [...goodPull.files, { filename: "test/approve.test.ts", status: "removed" }] }, /deletes tests/],
      [{ ...goodPull, files: [{ filename: "src/list.ts", status: "modified" }] }, /does not hold the regression test file/],
    ];
    for (const [pull, words] of refusals) {
      f.pulls.set(7, pull as never);
      await expect(f.call("finish_repair", { repair, pull_request: 7 })).rejects.toThrow(words);
    }
    f.pulls.set(7, goodPull);
    setHealthStopped(f.store, "grp_a", "app_1", true, "p1", ["agent_1"], at(20));
    await expect(f.call("finish_repair", { repair, pull_request: 7 })).rejects.toThrow(/stopped the maintenance/);
    expect(() => f.call("record_repair_evidence", { repair, kind: "check", test: "pnpm test", result: "passed", commit: FIX, summary: "x" })).toThrow(/stopped the maintenance/);
    setHealthStopped(f.store, "grp_a", "app_1", false, "p1", ["agent_1"], at(21));
    f.store.saveMaintenancePolicy("grp_a", { ...f.store.maintenancePolicy("grp_a", "app_1")!, revision: 2 });
    await expect(f.call("finish_repair", { repair, pull_request: 7 })).rejects.toThrow(/policy changed after this work was planned/);
    expect(f.store.repair("grp_a", repair)).toMatchObject({ state: "repairing", pullRequest: null });
    expect(f.pages.size).toBe(0);
  });

  it("counts attempts: an earlier attempt's passes do not count, and the third failure ends the repair", async () => {
    const f = await broken();
    const { repair } = f.call("start_repair", { incident: f.incident.id, fix: "Expense list errors" });
    prove(f.call, repair);
    const fail = (commit: string) => f.call("record_repair_evidence", { repair, kind: "check", test: "a manager approves an expense", result: "failed", commit, summary: "approval broke" });
    expect(fail(FIX).message).toContain("Attempt 2 of 3");
    f.pulls.set(7, goodPull);
    await expect(f.call("finish_repair", { repair, pull_request: 7 })).rejects.toThrow(/in attempt 2/);
    expect(fail(FIX2).attempt).toBe("3 of 3");
    expect(fail("d1d2d3d4").state).toBe("failed");
    expect(() => f.call("record_repair_evidence", { repair, kind: "check", test: "pnpm test", result: "passed", commit: FIX, summary: "x" })).toThrow(/failed, so it takes no more/);
    await expect(f.call("finish_repair", { repair, pull_request: 7 })).rejects.toThrow(/failed, so nothing may be released/);
  });

  it("refuses an unknown check and a test file outside the repository, and stops when the budget is used", async () => {
    let spent = 1;
    const f = await broken({ budgetCents: 50 }, { spent: () => spent });
    const { repair } = f.call("start_repair", { incident: f.incident.id, fix: "Expense list errors" });
    f.call("record_repair_evidence", { repair, kind: "reproduction", test: "GET /expenses", result: "failed", commit: RELEASE, summary: "503" });
    expect(() => f.call("record_repair_evidence", { repair, kind: "check", test: "pnpm lint", result: "passed", commit: FIX, summary: "x" })).toThrow(/not one of the checks/);
    expect(() => f.call("record_repair_evidence", { repair, kind: "regression", test: "t", file: "../x.test.ts", result: "failed", commit: RELEASE, summary: "x" })).toThrow(/path of the regression test/);
    spent = 1.6;
    expect(() => f.call("record_repair_evidence", { repair, kind: "check", test: "pnpm test", result: "passed", commit: FIX, summary: "x" })).toThrow(/budget was used/);
    expect(f.store.repair("grp_a", repair)!.state).toBe("stopped");
  });

  it("is reached through the factory tools, and an unknown tool name saves nothing", async () => {
    const f = await broken();
    const factory = new FactoryTools(f.store, { repairs: f.tools });
    expect((factory.call(f.me, "start_repair", { incident: f.incident.id, fix: "Expense list errors" }) as any).state).toBe("reproducing");
    expect(() => factory.call(f.me, "record_everything", {})).toThrow(/no tool/);
    expect(() => new FactoryTools(f.store).call(f.me, "start_repair", {})).toThrow(/cannot repair/);
  });
});
