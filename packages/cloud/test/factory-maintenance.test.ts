import { env, runInDurableObject } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { approveRun, moveRun, newRun, type Approval } from "@catervas/core";
import { STAND_IN_HEADER } from "../../daemon/src/sockets.js";
import type { Store } from "../../daemon/src/store.js";
import { checkMaintenanceWrite } from "../../daemon/src/factory/maintenance.js";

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
  });
});
