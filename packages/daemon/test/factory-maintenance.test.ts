import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { approveRun, maintenanceWriteProblem, moveRun, newRun, type FactoryRun, type MaintenancePolicy, type MaintenanceWrite } from "@catervas/core";
import { startDaemon, type GroupView } from "../src/index.js";
import { approveMaintenancePolicy, checkMaintenanceWrite, knownReleases, maintenanceView, type PolicyStore } from "../src/factory/maintenance.js";
import { Client, tempHome } from "./helpers.js";

// The maintenance policy of a delivered application (MVP epic, card kcard_39a2f74f2d).

const COMMIT = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678";

/** A run of the epic kcard_e that was delivered at COMMIT, in workspace g1. */
function delivered(state: FactoryRun["state"] = "delivered"): FactoryRun {
  const approval = {
    approvedBy: "person_ada", approvedAt: 1, specPage: "page_s", specRevision: 3, repository: "acme/expenses", branch: "main",
    tests: ["pnpm test", "pnpm e2e"], repairLimit: 3, budgetCents: 2000, operations: ["write-branch", "open-pull-request"] as const,
  };
  const run = moveRun(moveRun(approveRun(newRun({ id: "run_e_1", workspaceId: "g1", applicationId: "kcard_e", now: 1 }), { ...approval, operations: [...approval.operations] }, 2), "planning", 3), "executing", 4);
  const verifying = moveRun(run, "verifying", 5);
  const done = state === "delivered" ? { ...verifying, state: "delivered" as const } : moveRun(verifying, state, 6);
  return { ...done, operations: [`deliver:12:${COMMIT}`, "report:page_r"] };
}

function fakes(runs: FactoryRun[] = [delivered()]) {
  const policies = new Map<string, MaintenancePolicy>();
  const store: PolicyStore = {
    factoryRuns: (g, app) => runs.filter((run) => run.workspaceId === g && (app === undefined || run.applicationId === app)),
    saveMaintenancePolicy: (_g, policy) => void policies.set(policy.applicationId, policy),
    maintenancePolicy: (_g, app) => policies.get(app) ?? null,
    maintenancePolicies: () => [...policies.values()].map((policy) => ({ policy, lastCheckAt: null })),
    getKanbanCard: (id) => (id === "kcard_e" ? { groupId: "g1", title: "Expense app" } : undefined),
  };
  return { store, policies, runs };
}

const body = {
  applicationId: "kcard_e",
  environment: "test",
  releaseId: COMMIT.slice(0, 7),
  healthUrl: "https://test.expenses.example/health",
  schedule: { days: [1, 2, 3, 4, 5], everyMinutes: 15 },
  allowedFixes: ["failed sign-in"],
  allowedEnhancements: ["fewer list requests"],
  targets: [{ id: "list-requests", metric: "List requests for 50 expenses", baseline: 50, goal: 2, direction: "down" }],
  stopConditions: ["a deployment check fails"],
};

const write = (policy: MaintenancePolicy, part: Partial<MaintenanceWrite> = {}): MaintenanceWrite => ({
  applicationId: "kcard_e", environment: "test", releaseId: COMMIT, policyRevision: policy.revision, change: { kind: "fix", scope: "failed sign-in" }, operation: "pull-request", ...part,
});

describe("approving a maintenance policy", () => {
  it("binds one delivered application, its test environment and a known release, and reuses the run's approval", () => {
    const f = fakes();
    const policy = approveMaintenancePolicy(f.store, "g1", body, "person_ada", 100);
    expect(policy).toMatchObject({
      applicationId: "kcard_e", runId: "run_e_1", revision: 1, environment: "test", releaseId: COMMIT, approvedBy: "person_ada", approvedAt: 100,
      // Left out of the body, so taken from the run's own approval.
      journeys: ["pnpm test", "pnpm e2e"], budgetCents: 2000, releaseRights: "pull-request",
    });
    expect(maintenanceView(f.store, "g1")).toMatchObject([{ applicationId: "kcard_e", title: "Expense app", releases: [COMMIT], policy: { revision: 1 } }]);
  });

  it("keeps the revision when the same policy comes again, and counts a change as a new revision", () => {
    const f = fakes();
    approveMaintenancePolicy(f.store, "g1", body, "person_ada", 100);
    expect(approveMaintenancePolicy(f.store, "g1", body, "person_bo", 200)).toMatchObject({ revision: 1, approvedBy: "person_ada" });
    expect(approveMaintenancePolicy(f.store, "g1", { ...body, allowedFixes: ["failed sign-in", "slow list"] }, "person_bo", 300)).toMatchObject({ revision: 2, approvedBy: "person_bo" });
  });

  it("refuses an agent, production, an unknown release, an application with no delivered run and a bad schedule", () => {
    expect(() => approveMaintenancePolicy(fakes().store, "g1", body, null)).toThrow(/Only a person approves/);
    expect(() => approveMaintenancePolicy(fakes().store, "g1", { ...body, environment: "Production" }, "p")).toThrow(/sounds like production/);
    expect(() => approveMaintenancePolicy(fakes().store, "g1", { ...body, releaseId: "ffffffff" }, "p")).toThrow(/knows no release ffffffff/);
    expect(() => approveMaintenancePolicy(fakes().store, "g1", { ...body, applicationId: "kcard_other" }, "p")).toThrow(/no such application/);
    expect(() => approveMaintenancePolicy(fakes().store, "g2", body, "p")).toThrow(/no such application/);
    expect(() => approveMaintenancePolicy(fakes([delivered("cancelled")]).store, "g1", body, "p")).toThrow(/no delivered run yet/);
    expect(() => approveMaintenancePolicy(fakes().store, "g1", { ...body, schedule: { days: [1], time: "07:00", everyMinutes: 5 } }, "p")).toThrow(/not both/);
    expect(() => approveMaintenancePolicy(fakes().store, "g1", { ...body, healthUrl: "ftp://x.example" }, "p")).toThrow(/http/);
    expect(fakes().policies.size).toBe(0);
  });

  it("knows the delivered revision and each passed deployment as releases", () => {
    const run = delivered();
    const deploy = { id: "e1", workspaceId: "g1", applicationId: "kcard_e", runId: run.id, specRevision: 3, requirementId: "R1", stepId: "s", attempt: 1, commit: "abcdef1", kind: "deploy" as const, result: "passed" as const, summary: "ok", at: 1 };
    expect(knownReleases({ ...run, evidence: [deploy, { ...deploy, id: "e2", commit: "1234567", result: "failed" }] })).toEqual([COMMIT, "abcdef1"]);
  });
});

describe("maintenance writes", () => {
  it("are allowed inside the approved policy", () => {
    const f = fakes();
    const policy = approveMaintenancePolicy(f.store, "g1", body, "p", 1);
    expect(checkMaintenanceWrite(f.store, "g1", write(policy))).toMatchObject({ revision: 1 });
    expect(checkMaintenanceWrite(f.store, "g1", write(policy, { change: { kind: "enhancement", scope: "Fewer list requests" } }))).toBeTruthy();
  });

  it("stop for an unknown release, changed scope, a changed policy or missing authorisation", () => {
    const f = fakes();
    expect(() => checkMaintenanceWrite(f.store, "g1", { ...write({ revision: 1 } as MaintenancePolicy) })).toThrow(/no approved maintenance policy/);
    const policy = approveMaintenancePolicy(f.store, "g1", body, "p", 1);
    expect(() => checkMaintenanceWrite(f.store, "g1", write(policy, { releaseId: "0000000" }))).toThrow(/Release 0000000 is unknown/);
    expect(() => checkMaintenanceWrite(f.store, "g1", write(policy, { change: { kind: "fix", scope: "rewrite the database" } }))).toThrow(/Keep it as a proposal/);
    expect(() => checkMaintenanceWrite(f.store, "g1", write(policy, { environment: "staging" }))).toThrow(/test only/);
    expect(() => checkMaintenanceWrite(f.store, "g1", write(policy, { operation: "deploy-test" }))).toThrow(/pull request only/);
    approveMaintenancePolicy(f.store, "g1", { ...body, allowedFixes: ["slow list"] }, "p", 2);
    expect(() => checkMaintenanceWrite(f.store, "g1", write(policy))).toThrow(/policy changed after this work was planned/);
    const none = approveMaintenancePolicy(f.store, "g1", { ...body, releaseRights: "none" }, "p", 3);
    expect(() => checkMaintenanceWrite(f.store, "g1", write(none))).toThrow(/no release rights/);
    // The run stops being delivered: nothing more is written for it.
    const rights = approveMaintenancePolicy(f.store, "g1", body, "p", 4);
    f.runs[0] = { ...f.runs[0]!, state: "cancelled" };
    expect(() => checkMaintenanceWrite(f.store, "g1", write(rights))).toThrow(/no longer delivered/);
  });

  it("the same rules hold in the plain check that both hosts share", () => {
    expect(maintenanceWriteProblem(null, write({ revision: 1 } as MaintenancePolicy))).toMatch(/no approved maintenance policy/);
  });
});

describe("the maintenance routes on the daemon", () => {
  let client: Client;
  beforeAll(async () => {
    client = new Client(await startDaemon({ home: tempHome(), port: 0 }));
  });
  afterAll(async () => {
    await client.daemon.close();
  });

  it("list the delivered applications, approve a policy through the store and refuse an unknown application", async () => {
    const group = await client.call<GroupView>("POST", "/api/groups", { name: "Maintained" });
    expect(await client.call("GET", `/api/groups/${group.id}/factory/maintenance`)).toEqual([]);
    await expect(client.call("PUT", `/api/groups/${group.id}/factory/maintenance`, { ...body, applicationId: "kcard_nothing" })).rejects.toMatchObject({ status: 404 });

    const card = client.daemon.manager.kanban.addCard(group.id, { title: "Expense app" }, null);
    const run = delivered();
    client.daemon.manager.store.saveFactoryRun(group.id, { ...run, workspaceId: group.id, applicationId: card.id });
    const policy = await client.call<MaintenancePolicy>("PUT", `/api/groups/${group.id}/factory/maintenance`, { ...body, applicationId: card.id });
    expect(policy).toMatchObject({ workspaceId: group.id, applicationId: card.id, revision: 1, releaseId: COMMIT, approvedBy: expect.any(String) });
    expect(await client.call("GET", `/api/groups/${group.id}/factory/maintenance`)).toMatchObject([{ applicationId: card.id, title: "Expense app", policy: { revision: 1 }, lastCheckAt: null }]);
    await expect(client.call("PUT", `/api/groups/${group.id}/factory/maintenance`, { ...body, applicationId: card.id, environment: "prod" })).rejects.toMatchObject({ status: 400 });
    // The store kept it, and a restart of the policy check reads the same policy.
    expect(client.daemon.manager.store.maintenancePolicy(group.id, card.id)).toEqual(policy);
  });
});
