import { env, runInDurableObject } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { approveRun, moveRun, newRun, type Approval, type ReleaseRights } from "@catervas/core";
import { STAND_IN_HEADER } from "../../daemon/src/sockets.js";
import type { Store } from "../../daemon/src/store.js";
import type { ProxyProps } from "../src/proxy.js";
import { services } from "./worker.js";

// Rolling a delivered repair out to the test environment on the Cloud host (card kcard_37a2fcc3ec): the agent's tools
// allow it only with the policy's right to deploy, Catervas verifies the release and a journey through the workspace's
// own way to the internet, and a failed rollout holds maintenance until a tested recovery passes.

const worker = (exports as unknown as { default: Fetcher }).default;
const proxyFor = (props: ProxyProps) => (exports as unknown as { TestAgentProxy: (options: { props: ProxyProps }) => Fetcher }).TestAgentProxy({ props });
const RELEASE = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678";
const FIX = "f1f2f3f4f5f60718293a4b5c6d7e8f9012345678";

async function call(method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> {
  const response = await worker.fetch(`https://catervas.test${path}`, {
    method,
    headers: { [STAND_IN_HEADER]: "ada", ...(body !== undefined && { "content-type": "application/json" }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return { status: response.status, body: text === "" ? undefined : JSON.parse(text) };
}

async function tool(agentId: string, groupId: string, name: string, args: Record<string, unknown>): Promise<string> {
  const answer = await proxyFor({ agentId, groupId, to: "tools" }).fetch("http://catervas.internal/workspace", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const body = (await answer.json()) as any;
  return body.result?.content?.[0]?.text ?? body.error?.message ?? "";
}

const inside = <T>(groupId: string, work: (object: any, store: Store) => T | Promise<T>): Promise<T> =>
  runInDurableObject(env.WORKSPACES.get(env.WORKSPACES.idFromName(groupId)), async (instance: unknown) => work(instance, (instance as any).workspace.store));

const approval: Approval = {
  approvedBy: "ada", approvedAt: 1, specPage: "page_1", specRevision: 2, repository: "acme/expenses", branch: "main",
  tests: ["pnpm test"], repairLimit: 3, budgetCents: null, operations: ["write-branch", "open-pull-request", "deploy-test"],
};

/** A Cloud workspace with a delivered application whose repair is delivered as tested pull request 11 at FIX. */
async function maintained(name: string, releaseRights: ReleaseRights) {
  const groupId = (await call("POST", "/api/groups", { name })).body.id as string;
  const agentId = (await call("POST", "/api/agents", { name: "Cato", harness: { id: "goose" }, groupId })).body.id as string;
  const card = (await call("POST", `/api/groups/${groupId}/kanban/cards`, { title: "Expense app" })).body;
  const appId = (card.card?.id ?? card.id) as string;
  await inside(groupId, async (object, store) => {
    store.insertKanbanEpic(appId, null, null);
    store.setKanbanEpicState(appId, "done", agentId);
    const run = moveRun(moveRun(moveRun(approveRun(newRun({ id: "run_1", workspaceId: groupId, applicationId: appId, now: 1 }), approval, 2), "planning", 3), "executing", 4), "verifying", 5);
    store.saveFactoryRun(groupId, { ...run, state: "delivered", operations: [`deliver:7:${RELEASE}`] });
    await object.vault.set("github-token", "ghp_madeUpTokenForTheTests", null);
  });
  const policy = await call("PUT", `/api/groups/${groupId}/factory/maintenance`, {
    applicationId: appId,
    environment: "test",
    releaseId: RELEASE,
    healthUrl: "https://rollout.expenses.example/health",
    schedule: { days: [0, 1, 2, 3, 4, 5, 6], time: "07:00" },
    journeys: ["GET /expenses", "a manager approves an expense"],
    allowedFixes: ["Expense list errors"],
    releaseRights,
  });
  expect(policy.status).toBe(200);
  const incidentId = await inside(groupId, (_object, store) => {
    const now = Date.now();
    // RELEASE passed a check once, and later its list failed: the incident the repair fixed.
    store.addObservation(groupId, { id: `obs_${groupId}`, workspaceId: groupId, applicationId: appId, policyRevision: 1, slotAt: now - 60_000, at: now - 60_000, outcome: "passed", release: RELEASE, symptoms: [], summary: "passed", missed: null });
    const { incident } = store.noteIncident(groupId, { id: `inc_${groupId}`, applicationId: appId, release: RELEASE, symptom: "journey-status-5xx: get /expenses", at: now, summary: "503" });
    store.addRepair(groupId, {
      version: 1, id: `rep_${groupId}`, workspaceId: groupId, applicationId: appId, incidentId: incident.id, symptom: incident.symptom, release: RELEASE,
      policyRevision: 1, scope: "Expense list errors", agentId, state: "delivered", attempt: 1, attemptLimit: 3,
      regression: { test: "pnpm vitest run test/list.test.ts", file: "test/list.test.ts" }, evidence: [], spentAtStartUsd: null,
      pullRequest: 11, fixCommit: FIX, outcome: "Tested pull request 11.", report: null, createdAt: now, updatedAt: now,
    });
    return incident.id;
  });
  services.pulls.set("acme/expenses#11", { head: FIX, base: "main", checks: "success", files: [{ filename: "test/list.test.ts", status: "added" }] });
  services.compare.set(`acme/expenses ${RELEASE}...${FIX}`, "ahead");
  return { groupId, agentId, appId, incidentId, repair: `rep_${groupId}`, run: (name: string, args: Record<string, unknown>) => tool(agentId, groupId, name, args) };
}

describe("rollouts on the Cloud host", () => {
  it("verifies a permitted rollout itself, and without the right to deploy leaves only the tested pull request", async () => {
    const denied = await maintained("Rollouts denied", "pull-request");
    expect(await denied.run("start_deployment", { change: denied.repair })).toMatch(/Nothing was deployed\. The result is tested pull request 11, which is not live/);
    expect((await call("GET", `/api/groups/${denied.groupId}/factory/maintenance`)).body[0].health.deployments).toEqual([]);

    const f = await maintained("Rollouts allowed", "deploy-test");
    const started = JSON.parse(await f.run("start_deployment", { change: f.repair }));
    expect(started).toMatchObject({ state: "deploying", commit: FIX, releaseBefore: RELEASE });
    services.testSite.release = RELEASE;
    services.testSite.list = 200;
    expect(JSON.parse(await f.run("verify_deployment", { deployment: started.deployment })).message).toMatch(/^Not yet/);
    services.testSite.release = FIX;
    const done = JSON.parse(await f.run("verify_deployment", { deployment: started.deployment }));
    expect(done).toMatchObject({ state: "verified", seen: FIX });
    const health = (await call("GET", `/api/groups/${f.groupId}/factory/maintenance`)).body[0].health;
    expect(health).toMatchObject({ expectedRelease: FIX, hold: null, deployments: [{ state: "verified", commit: FIX }] });
    expect(health.incidents.find((each: { id: string }) => each.id === f.incidentId).state).toBe("recovered");
    await inside(f.groupId, (object) => {
      expect(object.workspace.items.summaries(f.groupId).filter((item: { name: string }) => item.name.startsWith("Deployment report: Expense app"))).toHaveLength(1);
    });
  });

  it("holds maintenance after a failed rollout until the recovery to the release before passes", async () => {
    const f = await maintained("Rollout fails", "deploy-test");
    const started = JSON.parse(await f.run("start_deployment", { change: f.repair }));
    services.testSite.release = FIX;
    services.testSite.list = 503;
    const failed = JSON.parse(await f.run("verify_deployment", { deployment: started.deployment }));
    expect(failed.state).toBe("failed");
    let health = (await call("GET", `/api/groups/${f.groupId}/factory/maintenance`)).body[0].health;
    expect(health.hold).toMatchObject({ id: started.deployment });
    const recovery = JSON.parse(await f.run("start_recovery", { deployment: started.deployment }));
    expect(recovery).toMatchObject({ purpose: "recovery", commit: RELEASE });
    services.testSite.release = RELEASE;
    services.testSite.list = 200;
    expect(JSON.parse(await f.run("verify_deployment", { deployment: recovery.deployment }))).toMatchObject({ state: "verified" });
    health = (await call("GET", `/api/groups/${f.groupId}/factory/maintenance`)).body[0].health;
    expect(health).toMatchObject({ hold: null, expectedRelease: RELEASE });
    expect(health.incidents.filter((each: { symptom: string; state: string }) => each.symptom === "rollout-failed" && each.state === "open")).toEqual([]);
  });
});
