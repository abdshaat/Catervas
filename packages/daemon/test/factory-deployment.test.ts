import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { GroupSpec, judgeRollout, ROLLOUT_WAIT_MS, type Approval, type FactoryRun, type Improvement, type MaintenancePolicy, type Repair } from "@catervas/core";
import { Store } from "../src/store.js";
import { healthStatus, runHealthCheck, setHealthStopped, syncHealthJob } from "../src/factory/health.js";
import { approveMaintenancePolicy, checkMaintenanceWrite } from "../src/factory/maintenance.js";
import { repairCardFor, RepairTools } from "../src/factory/repair.js";
import { DeploymentTools } from "../src/factory/deployment.js";
import { FactoryTools } from "../src/factory/tools.js";
import type { GitHubGet } from "../src/factory/deliver.js";
import { tempHome } from "./helpers.js";

// Rolling a delivered change out to the test environment (card kcard_37a2fcc3ec): Catervas allows it only with the
// policy's right to deploy, verifies the exact release and a fresh journey itself, and after a failed rollout holds
// every maintenance write except a tested recovery to the release before.

let home: string | null = null;
afterEach(() => {
  if (home) fs.rmSync(home, { recursive: true, force: true });
  home = null;
});

const RELEASE = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678";
const FIX = "f1f2f3f4f5f60718293a4b5c6d7e8f9012345678";
const FASTER = "b1b2b3b4b5f60718293a4b5c6d7e8f9012345678";
const OTHER = "c1c2c3c4c5f60718293a4b5c6d7e8f9012345678";
const approval: Approval = {
  approvedBy: "p1", approvedAt: 1, specPage: "page_1", specRevision: 2, repository: "acme/expenses", branch: "main",
  tests: ["pnpm test"], repairLimit: 3, budgetCents: null, operations: ["open-pull-request", "deploy-test"],
};
const run: FactoryRun = {
  version: 1, id: "run_1", workspaceId: "grp_a", applicationId: "app_1", state: "delivered", approval, requirements: [], steps: [], evidence: [],
  operations: [`deliver:3:${RELEASE}`], spentAtStartUsd: null, createdAt: 1, updatedAt: 1,
};
const basePolicy: MaintenancePolicy = {
  version: 1, workspaceId: "grp_a", applicationId: "app_1", runId: "run_1", revision: 1, environment: "test", releaseId: RELEASE,
  healthUrl: "https://t.example/health", schedule: { days: [0, 1, 2, 3, 4, 5, 6], everyMinutes: 5 },
  journeys: ["GET /expenses", "a manager approves an expense"], allowedFixes: ["Expense list errors"], allowedEnhancements: ["Fewer requests for lists"],
  targets: [], budgetCents: null, releaseRights: "deploy-test", stopConditions: [], approvedBy: "p1", approvedAt: 1,
};
const at = (minute: number) => new Date(2026, 11, 16, 10, minute).getTime();

/**
 * A workspace whose test environment ran RELEASE well, then broke its expense list, and whose repair of that fault
 * is delivered as tested pull request 7 at FIX. `site` is the stand-in test environment: what it runs and answers.
 */
async function delivered(policy: Partial<MaintenancePolicy> = {}) {
  home = tempHome();
  const store = new Store(path.join(home, "catervas.db"));
  store.account.saveGroup(GroupSpec.parse({ id: "grp_a", ownerId: "owner", name: "A", connectors: [], skills: [], github: null }));
  store.saveFactoryRun("grp_a", run);
  store.saveMaintenancePolicy("grp_a", { ...basePolicy, ...policy });
  const jobId = syncHealthJob(store, "grp_a", "app_1", ["agent_1"], at(0))!;
  const site = { release: RELEASE as string | null, health: 200, list: 200, down: false };
  const asked: string[] = [];
  const fetch = async (url: string) => {
    asked.push(url);
    if (site.down) throw new Error("connection refused");
    if (url.endsWith("/health")) return new Response(JSON.stringify(site.release ? { release: site.release } : { ok: true }), { status: site.health });
    return new Response("list", { status: site.list });
  };
  let clock = at(1);
  const check = async () => {
    const result = await runHealthCheck(store, jobId, { fetch: fetch as never, now: () => clock, dueAt: null });
    if (!result.ran) throw new Error(result.reason);
    return result;
  };
  // RELEASE passed a check once, so rolling it back out is a tested recovery.
  await check();
  site.list = 503;
  clock = at(5);
  const incident = (await check()).incidents[0]!.incident;
  const repair: Repair = {
    version: 1, id: "rep_1", workspaceId: "grp_a", applicationId: "app_1", incidentId: incident.id, symptom: incident.symptom, release: RELEASE,
    policyRevision: 1, scope: "Expense list errors", agentId: "agent_1", state: "delivered", attempt: 1, attemptLimit: 3,
    regression: { test: "pnpm vitest run test/list.test.ts", file: "test/list.test.ts" }, evidence: [], spentAtStartUsd: null,
    pullRequest: 7, fixCommit: FIX, outcome: "Tested pull request 7.", report: null, createdAt: at(6), updatedAt: at(6),
  };
  store.addRepair("grp_a", repair);
  const board = Object.assign(Object.create(store) as Store, {
    listKanbanEpics: () => new Map([["app_1", { cardId: "app_1", specPage: null, specName: null, state: "running", agentId: "agent_1", createdAt: 0 }]]),
    getKanbanCard: (id: string) => (id === "app_1" ? { groupId: "grp_a", title: "Expense app" } : undefined),
  }) as Store;
  const pulls = new Map<number, { head: string; state?: string; checks?: string }>([[7, { head: FIX }]]);
  // What GitHub says of each pair of commits: whether the second holds the first.
  const compare = new Map<string, string>([[`${RELEASE}...${FIX}`, "ahead"], [`${FIX}...${FASTER}`, "ahead"], [`${RELEASE}...${FASTER}`, "ahead"]]);
  const github: GitHubGet = async (route) => {
    const pull = route.match(/^\/repos\/acme\/expenses\/pulls\/(\d+)$/);
    if (pull && pulls.has(Number(pull[1]))) {
      const each = pulls.get(Number(pull[1]))!;
      return { status: 200, body: { head: { sha: each.head }, base: { ref: "main" }, html_url: `https://github.com/acme/expenses/pull/${pull[1]}`, state: each.state ?? "open", merged: false } };
    }
    const pair = route.match(/^\/repos\/acme\/expenses\/compare\/(.+)$/);
    if (pair) return { status: 200, body: { status: compare.get(pair[1]!) ?? "diverged" } };
    if (route.includes("/check-runs")) {
      const head = route.split("/commits/")[1]!.split("/")[0];
      const conclusion = [...pulls.values()].find((each) => each.head === head)?.checks ?? "success";
      return { status: 200, body: { check_runs: [{ status: "completed", conclusion }] } };
    }
    if (route.endsWith("/status")) return { status: 200, body: { statuses: [] } };
    return { status: 404, body: null };
  };
  const pages = new Map<string, string>();
  const tools = new DeploymentTools(board, {
    now: () => clock,
    fetch: fetch as never,
    github: () => github,
    writeReport: (_caller, name, markdown) => {
      pages.set(name, markdown);
      return `page_${[...pages.keys()].indexOf(name)}`;
    },
  });
  const me = { groupId: "grp_a", agentId: "agent_1" };
  const call = (name: string, args: Record<string, unknown>) => tools.call(me, name, args) as Promise<any>;
  const tick = (minutes: number) => (clock += minutes * 60_000);
  return { store, board, site, asked, check, incident, repair, call, tick, pages, pulls, compare, me, tools, github, setClock: (value: number) => (clock = value), now: () => clock };
}

/** A delivered improvement of the same application at FASTER, as tested pull request 9. */
function improvement(f: Awaited<ReturnType<typeof delivered>>): Improvement {
  const value: Improvement = {
    version: 1, id: "imp_1", workspaceId: "grp_a", applicationId: "app_1", target: { id: "t1", metric: "requests to list 50 expenses", baseline: 51, goal: 2, direction: "down" },
    release: RELEASE, policyRevision: 1, scope: "Fewer requests for lists", agentId: "agent_1", cardId: null, state: "delivered", attempt: 1, attemptLimit: 3,
    evidence: [], spentAtStartUsd: null, pullRequest: 9, commit: FASTER, outcome: "51 became 2.", report: null, createdAt: at(6), updatedAt: at(6),
  };
  f.store.addImprovement("grp_a", value);
  f.pulls.set(9, { head: FASTER });
  return value;
}

const write = (release: string, kind: "fix" | "enhancement" = "fix") => ({
  applicationId: "app_1", environment: "test", releaseId: release, policyRevision: 1,
  change: { kind, scope: kind === "fix" ? "Expense list errors" : "Fewer requests for lists" }, operation: "pull-request" as const,
});

describe("rolling a delivered change out to the test environment", () => {
  it("records the exact release and a fresh journey that Catervas ran itself, then closes the repaired incident", async () => {
    const f = await delivered();
    f.tick(1);
    const started = await f.call("start_deployment", { change: "rep_1" });
    expect(started).toMatchObject({ state: "deploying", commit: FIX, releaseBefore: RELEASE, environment: "test", change: { kind: "repair", id: "rep_1", pullRequest: 7 } });
    // A duplicate start, such as after a restart, gives the same rollout.
    expect((await f.call("start_deployment", { change: "rep_1" })).deployment).toBe(started.deployment);

    // The old release still answers: wait, and the journeys are not even tried, since they prove nothing new.
    f.asked.length = 0;
    const early = await f.call("verify_deployment", { deployment: started.deployment });
    expect(early.state).toBe("deploying");
    expect(early.message).toMatch(/^Not yet: .*still runs a1b2c3d4e5f6/);
    expect(f.asked).toEqual(["https://t.example/health"]);

    // A scheduled check while the rollout goes on sees the new commit without calling it unexpected.
    f.site.release = FIX;
    f.site.list = 200;
    f.tick(1);
    const during = await f.check();
    expect(during.observation.symptoms).toEqual([]);

    f.tick(1);
    const startedAt = f.store.deployment("grp_a", started.deployment)!.startedAt;
    const done = await f.call("verify_deployment", { deployment: started.deployment });
    expect(done).toMatchObject({ state: "verified", commit: FIX, seen: FIX, report: "page_0" });
    const kept = f.store.deployment("grp_a", started.deployment)!;
    expect(kept.checks.map((each) => [each.what, each.result])).toEqual([["health address", "passed"], ["GET /expenses", "passed"]]);
    // Fresh: every check of the verification ran after the rollout began.
    expect(kept.checks.every((each) => each.at > startedAt)).toBe(true);
    const report = f.pages.get(`Deployment report: Expense app (${started.deployment})`)!;
    expect(report).toContain(FIX);
    expect(report).toContain("GET /expenses passed");
    expect(report).toContain("1 journey of the policy is in plain words");
    // The repaired incident recovers, and the checks now expect the rolled-out release.
    expect(f.store.incident("grp_a", f.incident.id)!.state).toBe("recovered");
    const status = healthStatus(f.store, "grp_a", "app_1", f.now())!;
    expect(status.expectedRelease).toBe(FIX);
    expect(status.deployments[0]).toMatchObject({ state: "verified", commit: FIX });
    expect(status.hold).toBeNull();
    f.tick(5);
    expect((await f.check()).observation.symptoms).toEqual([]);
    // Maintenance goes on from the rolled-out release with no new approval: a later fault there gets its card.
    f.site.health = 500;
    f.tick(5);
    const later = (await f.check()).incidents[0]!.incident;
    expect(later.release).toBe(FIX);
    expect(repairCardFor(f.board, "grp_a", later, ["agent_1"])).toMatchObject({ agentId: "agent_1" });
    const repairs = new RepairTools(f.board, { now: f.now });
    expect(repairs.call(f.me, "start_repair", { incident: later.id, fix: "Expense list errors" })).toMatchObject({ reproduceAt: FIX });
    // A person may name the rolled-out release in a new revision of the policy.
    expect(approveMaintenancePolicy(Object.assign(Object.create(f.store), { getKanbanCard: () => ({ groupId: "grp_a", title: "Expense app" }) }), "grp_a", { ...basePolicy, releaseId: FIX.slice(0, 7) }, "p1").releaseId).toBe(FIX);
  });

  it("rolls out an improvement only on top of the release that runs, so a rollout never takes a verified fix away", async () => {
    const f = await delivered();
    improvement(f);
    const first = await f.call("start_deployment", { change: "rep_1" });
    // One rollout at a time.
    await expect(f.call("start_deployment", { change: "imp_1" })).rejects.toThrow(/One rollout at a time/);
    f.site.release = FIX;
    f.site.list = 200;
    await f.call("verify_deployment", { deployment: first.deployment });
    // FASTER was made from RELEASE and does not hold FIX: refused.
    f.compare.set(`${FIX}...${FASTER}`, "diverged");
    await expect(f.call("start_deployment", { change: "imp_1" })).rejects.toThrow(/does not hold f1f2f3f4f5f6, the release that runs now/);
    // Once it holds FIX, it rolls out, measured against the policy's own release and planned before the rollout.
    f.compare.set(`${FIX}...${FASTER}`, "ahead");
    f.tick(1);
    const second = await f.call("start_deployment", { change: "imp_1" });
    expect(second).toMatchObject({ commit: FASTER, releaseBefore: FIX, change: { kind: "improvement", pullRequest: 9 } });
    f.site.release = FASTER;
    expect(await f.call("verify_deployment", { deployment: second.deployment })).toMatchObject({ state: "verified" });
    expect(healthStatus(f.store, "grp_a", "app_1", f.now())!.expectedRelease).toBe(FASTER);
  });

  it("without the right to deploy, leaves the tested pull request and nothing that reads as live", async () => {
    const f = await delivered({ releaseRights: "pull-request" });
    await expect(f.call("start_deployment", { change: "rep_1" })).rejects.toThrow(/Nothing was deployed\. The result is tested pull request 7, which is not live/);
    expect(f.store.deployments("grp_a", "app_1")).toEqual([]);
    expect(f.store.repair("grp_a", "rep_1")!.state).toBe("delivered");
    expect(f.pages.size).toBe(0);
    const status = healthStatus(f.store, "grp_a", "app_1", f.now())!;
    expect(status.deployments).toEqual([]);
    expect(status.expectedRelease).toBe(RELEASE);
    // If the fix shows up on the test environment anyway, the check calls it a fault, never a live fix, and no person
    // can name it as a release.
    f.site.release = FIX;
    f.site.list = 200;
    f.tick(5);
    expect((await f.check()).observation.symptoms).toEqual(["unexpected-release"]);
    // The repaired fault's incident stays open: an unchecked release is not a recovery.
    expect(f.store.incident("grp_a", f.incident.id)!.state).toBe("open");
    expect(() => approveMaintenancePolicy(Object.assign(Object.create(f.store), { getKanbanCard: () => ({ groupId: "grp_a", title: "Expense app" }) }), "grp_a", { ...basePolicy, releaseId: FIX }, "p1")).toThrow(/knows no release/);
    // No rights at all: refused the same way.
    f.store.saveMaintenancePolicy("grp_a", { ...basePolicy, releaseRights: "none" });
    await expect(f.call("start_deployment", { change: "rep_1" })).rejects.toThrow(/no release rights, not to deploy\. Nothing was deployed/);
  });

  it("refuses a change that is not delivered, of another agent, closed or with a failed check, and a policy with no journey on the site", async () => {
    const f = await delivered();
    f.store.changeRepair("grp_a", "rep_1", (each) => ({ ...each, state: "repairing", fixCommit: null, pullRequest: null }));
    await expect(f.call("start_deployment", { change: "rep_1" })).rejects.toThrow(/repair is repairing\. Only a delivered repair/);
    f.store.changeRepair("grp_a", "rep_1", (each) => ({ ...each, state: "delivered", fixCommit: FIX, pullRequest: 7 }));
    await expect(f.tools.call({ groupId: "grp_a", agentId: "agent_2" }, "start_deployment", { change: "rep_1" }) as Promise<unknown>).rejects.toThrow(/another agent/);
    f.pulls.set(7, { head: FIX, state: "closed" });
    await expect(f.call("start_deployment", { change: "rep_1" })).rejects.toThrow(/closed without a merge/);
    f.pulls.set(7, { head: FIX, checks: "failure" });
    await expect(f.call("start_deployment", { change: "rep_1" })).rejects.toThrow(/check of pull request 7 failed/);
    f.pulls.set(7, { head: FIX });
    f.store.saveMaintenancePolicy("grp_a", { ...basePolicy, journeys: ["a manager approves an expense"] });
    await expect(f.call("start_deployment", { change: "rep_1" })).rejects.toThrow(/no journey that is a web address/);
    f.store.saveMaintenancePolicy("grp_a", { ...basePolicy, allowedFixes: ["Something else"] });
    await expect(f.call("start_deployment", { change: "rep_1" })).rejects.toThrow(/not one of the fixes the policy allows/);
    f.store.saveMaintenancePolicy("grp_a", basePolicy);
    setHealthStopped(f.store, "grp_a", "app_1", true, "p1", ["agent_1"], f.now());
    await expect(f.call("start_deployment", { change: "rep_1" })).rejects.toThrow(/person stopped/);
    expect(f.store.deployments("grp_a", "app_1")).toEqual([]);
  });

  it("after a failed rollout holds every write except a tested recovery, which lifts the hold once Catervas verifies it", async () => {
    const f = await delivered();
    improvement(f);
    const started = await f.call("start_deployment", { change: "rep_1" });
    // The fix answers, but its expense list still fails.
    f.site.release = FIX;
    const failed = await f.call("verify_deployment", { deployment: started.deployment });
    expect(failed.state).toBe("failed");
    expect(failed.message).toContain("journey \"GET /expenses\" answered with status 503");
    expect(failed.message).toContain(`start_recovery with rollout ${started.deployment}`);
    expect(f.pages.get(`Deployment report: Expense app (${started.deployment})`)).toContain("Maintenance of this application is held");
    const incident = f.store.incidents("grp_a", "app_1").find((each) => each.symptom === "rollout-failed")!;
    expect(incident).toMatchObject({ state: "open", release: FIX });
    expect(healthStatus(f.store, "grp_a", "app_1", f.now())!.hold).toMatchObject({ id: started.deployment, previous: RELEASE });
    // Every other write is held: a repair's or improvement's pull request, a new repair, a card, another rollout.
    expect(() => checkMaintenanceWrite(f.store, "grp_a", write(RELEASE))).toThrow(/Maintenance writes nothing until its recovery passes/);
    expect(() => checkMaintenanceWrite(f.store, "grp_a", write(RELEASE, "enhancement"))).toThrow(/Maintenance writes nothing/);
    await expect(f.call("start_deployment", { change: "imp_1" })).rejects.toThrow(/Maintenance writes nothing/);
    f.site.release = RELEASE;
    f.site.health = 500;
    f.tick(5);
    const fresh = (await f.check()).incidents[0]!.incident;
    expect(repairCardFor(f.board, "grp_a", fresh, ["agent_1"])).toBeNull();
    expect(() => new RepairTools(f.board, { now: f.now }).call(f.me, "start_repair", { incident: fresh.id, fix: "Expense list errors" })).toThrow(/Maintenance writes nothing/);
    // The recovery is the only write: a rollback to RELEASE, which passed a check before.
    f.site.release = FIX;
    f.site.health = 200;
    const recovery = await f.call("start_recovery", { deployment: started.deployment });
    expect(recovery).toMatchObject({ purpose: "recovery", state: "deploying", commit: RELEASE, releaseBefore: FIX, recovers: started.deployment });
    expect((await f.call("start_recovery", { deployment: started.deployment })).deployment).toBe(recovery.deployment);
    expect((await f.call("verify_deployment", { deployment: recovery.deployment })).message).toMatch(/^Not yet/);
    f.site.release = RELEASE;
    f.site.list = 200;
    const back = await f.call("verify_deployment", { deployment: recovery.deployment });
    expect(back).toMatchObject({ state: "verified", commit: RELEASE });
    expect(f.store.incident("grp_a", incident.id)!.state).toBe("recovered");
    expect(f.store.deployment("grp_a", started.deployment)!.recoveredBy).toBe(recovery.deployment);
    const status = healthStatus(f.store, "grp_a", "app_1", f.now())!;
    expect(status.hold).toBeNull();
    expect(status.expectedRelease).toBe(RELEASE);
    expect(checkMaintenanceWrite(f.store, "grp_a", write(RELEASE)).revision).toBe(1);
    // The failed change never rolls out again, and a recovered rollout needs no second recovery.
    expect((await f.call("start_deployment", { change: "rep_1" })).state).toBe("failed");
    expect((await f.call("start_recovery", { deployment: started.deployment })).deployment).toBe(recovery.deployment);
  });

  it("refuses a recovery after a person's Stop, to an untested release, or without the right to deploy, and a failed recovery keeps the hold", async () => {
    const f = await delivered();
    const started = await f.call("start_deployment", { change: "rep_1" });
    f.site.release = OTHER;
    // A third release answers: not the commit and not the one before, so the rollout fails at once.
    expect((await f.call("verify_deployment", { deployment: started.deployment })).message).toContain("neither the rolled-out commit");
    setHealthStopped(f.store, "grp_a", "app_1", true, "p1", ["agent_1"], f.now());
    await expect(f.call("start_recovery", { deployment: started.deployment })).rejects.toThrow(/not even a recovery/);
    // Resuming lifts the hold too, by the person's choice.
    setHealthStopped(f.store, "grp_a", "app_1", false, "p1", ["agent_1"], f.now());
    expect(healthStatus(f.store, "grp_a", "app_1", f.now())!.hold).toBeNull();
    expect(f.store.deployment("grp_a", started.deployment)!.clearedBy).toBe("p1");
    // The person took the failed rollout over, so its incident closes too.
    expect(f.store.incidents("grp_a", "app_1").filter((each) => each.symptom === "rollout-failed").map((each) => each.state)).toEqual(["recovered"]);
    await expect(f.call("start_recovery", { deployment: started.deployment })).rejects.toThrow(/no longer holds maintenance/);

    // An untested release before, and rights taken away.
    const g = await delivered();
    const second = await g.call("start_deployment", { change: "rep_1" });
    g.site.release = FIX;
    await g.call("verify_deployment", { deployment: second.deployment });
    g.store.saveMaintenancePolicy("grp_a", { ...basePolicy, releaseRights: "pull-request" });
    await expect(g.call("start_recovery", { deployment: second.deployment })).rejects.toThrow(/no longer gives the right to deploy/);
    g.store.saveMaintenancePolicy("grp_a", basePolicy);
    const observations = g.store.observations("grp_a", "app_1", 500, "checks");
    g.store.addObservation("grp_a", { ...observations[0]!, id: "obs_x", outcome: "failed", at: 1 });
    // Forget that RELEASE ever passed: only checks that failed remain.
    (g.store as unknown as { db: { prepare(sql: string): { run(...args: unknown[]): void } } }).db.prepare(`DELETE FROM factory_observations WHERE outcome = 'passed'`).run();
    await expect(g.call("start_recovery", { deployment: second.deployment })).rejects.toThrow(/No check ever passed on a1b2c3d4e5f6/);
  });

  it("keeps the hold when the recovery fails too", async () => {
    const f = await delivered();
    const started = await f.call("start_deployment", { change: "rep_1" });
    f.site.release = FIX;
    await f.call("verify_deployment", { deployment: started.deployment });
    const recovery = await f.call("start_recovery", { deployment: started.deployment });
    f.site.down = true;
    // No answer at first is a wait, and after the wait a failure.
    expect((await f.call("verify_deployment", { deployment: recovery.deployment })).message).toMatch(/^Not yet: The health address gave no answer/);
    f.tick(ROLLOUT_WAIT_MS / 60_000 + 1);
    const failed = await f.call("verify_deployment", { deployment: recovery.deployment });
    expect(failed.state).toBe("failed");
    expect(failed.message).toContain("The recovery failed too. Stop, change nothing, and tell the person");
    expect(healthStatus(f.store, "grp_a", "app_1", f.now())!.hold).toMatchObject({ id: started.deployment });
    expect(() => checkMaintenanceWrite(f.store, "grp_a", write(RELEASE))).toThrow(/Maintenance writes nothing/);
  });

  it("fails a rollout that nobody verified in time at the next scheduled check, and keeps the hold after a restart", async () => {
    const f = await delivered();
    const started = await f.call("start_deployment", { change: "rep_1" });
    f.tick(ROLLOUT_WAIT_MS / 60_000 + 1);
    await f.check();
    expect(f.store.deployment("grp_a", started.deployment)).toMatchObject({ state: "failed" });
    expect(f.store.deployment("grp_a", started.deployment)!.outcome).toContain("Nobody verified it within 15 minutes");
    const file = path.join(home!, "catervas.db");
    f.store.close();
    const again = new Store(file);
    expect(healthStatus(again, "grp_a", "app_1", f.now())!.hold).toMatchObject({ id: started.deployment });
    expect(() => checkMaintenanceWrite(again, "grp_a", write(RELEASE))).toThrow(/Maintenance writes nothing/);
    again.close();
  });

  it("waits while the release before or a starting program answers, and fails at once only on the new commit or a third release", () => {
    const rollout = { commit: FIX, previous: RELEASE, startedAt: 0 };
    const sight = (status: number, release: string | null, list = 200) => ({ health: { status, release }, journeys: [{ line: "GET /expenses", status: list, error: null }] });
    expect(judgeRollout(rollout, sight(503, RELEASE), 1000).verdict).toBe("waiting");
    expect(judgeRollout(rollout, sight(502, null), 1000).verdict).toBe("waiting");
    expect(judgeRollout(rollout, sight(200, null), 1000).verdict).toBe("waiting");
    expect(judgeRollout(rollout, { health: { error: "refused" }, journeys: [] }, 1000).verdict).toBe("waiting");
    expect(judgeRollout(rollout, sight(200, FIX), 1000).verdict).toBe("verified");
    expect(judgeRollout(rollout, sight(503, FIX), 1000).verdict).toBe("failed");
    expect(judgeRollout(rollout, sight(200, FIX, 500), 1000).verdict).toBe("failed");
    expect(judgeRollout(rollout, sight(200, OTHER), 1000).verdict).toBe("failed");
    expect(judgeRollout(rollout, { ...sight(200, FIX), journeys: [] }, 1000).verdict).toBe("failed");
    expect(judgeRollout(rollout, sight(200, null), ROLLOUT_WAIT_MS).verdict).toBe("failed");
    expect(judgeRollout(rollout, sight(200, RELEASE), ROLLOUT_WAIT_MS + 1).reasons.at(-1)).toMatch(/more than 15 minutes ago/);
  });

  it("answers the rollout tools through the factory tools, which list them", async () => {
    const f = await delivered();
    const tools = new FactoryTools(f.store, { deployments: f.tools });
    const started = (await tools.call(f.me, "start_deployment", { change: "rep_1" })) as { deployment: string };
    expect(started.deployment).toMatch(/^dep_/);
    await expect(Promise.resolve().then(() => new FactoryTools(f.store).call(f.me, "verify_deployment", { deployment: started.deployment }))).rejects.toThrow(/cannot roll an application out/);
  });
});
