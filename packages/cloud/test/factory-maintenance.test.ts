import { env, runInDurableObject } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { approveRun, moveRun, newRun, type Approval } from "@catervas/core";
import { STAND_IN_HEADER } from "../../daemon/src/sockets.js";
import type { Store } from "../../daemon/src/store.js";
import { checkMaintenanceWrite } from "../../daemon/src/factory/maintenance.js";
import { runHealthCheck } from "../../daemon/src/factory/health.js";

// The maintenance policy of a delivered application on the Cloud host (card kcard_39a2f74f2d): the same rules as on
// a person's own computer, kept in the workspace object's database.

const worker = (exports as unknown as { default: Fetcher }).default;
const COMMIT = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678";

async function call(person: string, method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> {
  const response = await worker.fetch(`https://catervas.test${path}`, {
    method,
    headers: { [STAND_IN_HEADER]: person, ...(body !== undefined && { "content-type": "application/json" }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return { status: response.status, body: text === "" ? undefined : JSON.parse(text) };
}

const inside = <T>(groupId: string, work: (store: Store) => T | Promise<T>): Promise<T> =>
  runInDurableObject(env.WORKSPACES.get(env.WORKSPACES.idFromName(groupId)), async (instance: unknown) =>
    work((instance as unknown as { workspace: { store: Store } }).workspace.store),
  );

const approval: Approval = {
  approvedBy: "ada", approvedAt: 1, specPage: "page_1", specRevision: 2, repository: "acme/expenses", branch: "main",
  tests: ["pnpm test"], repairLimit: 3, budgetCents: 500, operations: ["write-branch", "open-pull-request", "deploy-test"],
};

describe("maintenance policies on the Cloud host", () => {
  it("approve a policy for a delivered application, keep it, and stop writes outside it", async () => {
    const groupId = (await call("ada", "POST", "/api/groups", { name: "Maintained in the cloud" })).body.id as string;
    expect((await call("ada", "GET", `/api/groups/${groupId}/factory/maintenance`)).body).toEqual([]);
    expect((await call("ada", "POST", "/api/agents", { name: "Cato", harness: { id: "goose" }, groupId })).status).toBe(201);
    const card = (await call("ada", "POST", `/api/groups/${groupId}/kanban/cards`, { title: "Expense app" })).body;
    const cardId = (card.card?.id ?? card.id) as string;
    const body = {
      applicationId: cardId,
      environment: "test",
      releaseId: COMMIT,
      healthUrl: "https://test.expenses.example/health",
      schedule: { days: [0, 1, 2, 3, 4, 5, 6], time: "07:00" },
      allowedFixes: ["failed sign-in"],
    };

    const early = await call("ada", "PUT", `/api/groups/${groupId}/factory/maintenance`, body);
    expect(early.status).toBe(409);
    expect(early.body.error).toMatch(/no delivered run yet/);

    await inside(groupId, (store) => {
      const run = moveRun(moveRun(moveRun(approveRun(newRun({ id: "run_1", workspaceId: groupId, applicationId: cardId, now: 1 }), approval, 2), "planning", 3), "executing", 4), "verifying", 5);
      store.saveFactoryRun(groupId, { ...run, state: "delivered", operations: [`deliver:7:${COMMIT}`] });
    });

    const approved = await call("ada", "PUT", `/api/groups/${groupId}/factory/maintenance`, body);
    expect(approved.status).toBe(200);
    expect(approved.body).toMatchObject({ applicationId: cardId, revision: 1, releaseRights: "deploy-test", budgetCents: 500, journeys: ["pnpm test"], approvedBy: expect.any(String) });
    expect((await call("ada", "GET", `/api/groups/${groupId}/factory/maintenance`)).body).toMatchObject([{ applicationId: cardId, releases: [COMMIT], policy: { revision: 1 } }]);
    expect((await call("ada", "PUT", `/api/groups/${groupId}/factory/maintenance`, { ...body, releaseId: "0000000" })).body.error).toMatch(/knows no release/);
    expect((await call("ada", "PUT", `/api/groups/${groupId}/factory/maintenance`, { ...body, environment: "live" })).status).toBe(400);

    await inside(groupId, (store) => {
      const write = { applicationId: cardId, environment: "test", releaseId: COMMIT, policyRevision: 1, change: { kind: "fix" as const, scope: "failed sign-in" }, operation: "deploy-test" as const };
      expect(checkMaintenanceWrite(store, groupId, write).revision).toBe(1);
      expect(() => checkMaintenanceWrite(store, groupId, { ...write, change: { kind: "enhancement", scope: "dark mode" } })).toThrow(/proposal/);
      expect(() => checkMaintenanceWrite(store, groupId, { ...write, releaseId: "fffffff" })).toThrow(/unknown/);
    });

    // The health checks (card kcard_1fe3900834): the same job, observations, incidents and Stop as on the daemon.
    const health = (await call("ada", "GET", `/api/groups/${groupId}/factory/maintenance`)).body[0].health;
    expect(health).toMatchObject({ stoppedAt: null, lastSuccessAt: null, incidents: [] });
    const jobId = health.jobId as string;
    expect(jobId).toEqual(expect.any(String));
    {
      expect(health.jobOn).toBe(true);
      await inside(groupId, async (store) => {
        const failing = async () => new Response("busy", { status: 503 });
        for (const minute of [0, 1]) await runHealthCheck(store, jobId, { fetch: failing, now: () => Date.UTC(2026, 11, 16, 7, minute), dueAt: null });
        expect(store.incidents(groupId, cardId)).toMatchObject([{ symptom: "health-status-5xx", count: 2, state: "open" }]);
      });
    }
    // Run now goes through the cloud's own JobRunner. The test's health address does not exist, so the check fails
    // as unreachable and opens an incident, with no model and no agent.
    expect((await call("ada", "POST", `/api/jobs/${jobId}/run`)).status).toBe(202);
    let last: any = null;
    for (let tries = 0; tries < 300 && !last?.endedAt; tries++) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      last = (await call("ada", "GET", `/api/jobs/${jobId}/runs`)).body[0];
    }
    expect(last).toMatchObject({ state: "failed", sessionIds: [], reports: [{ label: "Check health", result: "failed" }] });
    expect((await call("ada", "GET", `/api/groups/${groupId}/factory/maintenance`)).body[0].health.incidents).toEqual(
      expect.arrayContaining([expect.objectContaining({ symptom: "unreachable", state: "open" })]),
    );
    expect((await call("ada", "POST", `/api/groups/${groupId}/factory/maintenance/stop`, { applicationId: cardId, stopped: true })).status).toBe(200);
    const stopped = (await call("ada", "GET", `/api/groups/${groupId}/factory/maintenance`)).body[0].health;
    expect(stopped).toMatchObject({ jobOn: false, stoppedAt: expect.any(Number) });
    {
      await inside(groupId, async (store) => {
        const result = await runHealthCheck(store, jobId, { fetch: async () => new Response("{}"), now: () => Date.now(), dueAt: null });
        expect(result).toMatchObject({ ran: false, reason: expect.stringContaining("stopped") });
      });
    }
    expect((await call("ada", "POST", `/api/groups/${groupId}/factory/maintenance/stop`, { applicationId: cardId })).status).toBe(400);
  });
});
