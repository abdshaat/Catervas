import { env, runInDurableObject } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { approveRun, moveRun, newRun, type Approval } from "@catervas/core";
import { STAND_IN_HEADER } from "../../daemon/src/sockets.js";
import type { Store } from "../../daemon/src/store.js";
import type { ProxyProps } from "../src/proxy.js";
import { services } from "./worker.js";

// Repairing a deployed regression on the Cloud host (card kcard_488bb74605): a health check run by the cloud's own
// JobRunner opens an incident, Catervas gives the repair card to the run's agent, and the agent's tools release the
// fix only as a tested pull request, checked with the workspace's GitHub sign-in.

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
  tests: ["pnpm test"], repairLimit: 3, budgetCents: null, operations: ["write-branch", "open-pull-request"],
};

describe("repairs on the Cloud host", () => {
  it("a failed check gives the run's agent a repair card, and the fix leaves only as a tested pull request", async () => {
    const groupId = (await call("POST", "/api/groups", { name: "Repairs in the cloud" })).body.id as string;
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
      healthUrl: "https://test.expenses.example/health",
      schedule: { days: [0, 1, 2, 3, 4, 5, 6], time: "07:00" },
      journeys: ["GET /expenses", "a manager approves an expense"],
      allowedFixes: ["Expense list errors"],
    });
    expect(policy.status).toBe(200);

    // Run now: the health address does not exist in the test, so the check fails as unreachable and opens an incident.
    const jobId = (await call("GET", `/api/groups/${groupId}/factory/maintenance`)).body[0].health.jobId as string;
    expect((await call("POST", `/api/jobs/${jobId}/run`)).status).toBe(202);
    let incidentId: string | undefined;
    for (let tries = 0; tries < 300 && !incidentId; tries++) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      incidentId = (await call("GET", `/api/groups/${groupId}/factory/maintenance`)).body[0].health.incidents[0]?.id;
    }
    expect(incidentId).toEqual(expect.any(String));
    const board = await inside(groupId, (object) => object.workspace.kanban.boardPage(groupId));
    expect(JSON.stringify(board)).toContain(`Repair \\"Expense app\\": unreachable`);

    const started = JSON.parse(await tool(agentId, groupId, "start_repair", { incident: incidentId, fix: "Expense list errors" }));
    expect(started).toMatchObject({ state: "reproducing", reproduceAt: RELEASE, checks: ["pnpm test", "GET /expenses", "a manager approves an expense"] });
    const repair = started.repair as string;
    // Not reproduced yet: nothing may be released.
    services.pulls.set("acme/expenses#9", { head: FIX, base: "main", checks: "success", files: [{ filename: "src/list.ts", status: "modified" }, { filename: "test/list.test.ts", status: "added" }] });
    expect(await tool(agentId, groupId, "finish_repair", { repair, pull_request: 9 })).toMatch(/not reproduced/);

    const record = (args: Record<string, unknown>) => tool(agentId, groupId, "record_repair_evidence", { repair, summary: "ran it", ...args });
    expect(await record({ kind: "reproduction", test: "GET /expenses", result: "failed", commit: RELEASE })).toContain("Result saved.");
    await record({ kind: "regression", test: "pnpm vitest run test/list.test.ts", file: "test/list.test.ts", result: "failed", commit: RELEASE });
    await record({ kind: "regression", test: "pnpm vitest run test/list.test.ts", result: "passed", commit: FIX });
    for (const test of ["pnpm test", "GET /expenses", "a manager approves an expense"]) await record({ kind: "check", test, result: "passed", commit: FIX });

    // A pull request whose newest commit is not the proven fix is refused; the proven one is released.
    services.pulls.set("acme/expenses#8", { head: RELEASE, base: "main", checks: "success", files: [{ filename: "test/list.test.ts", status: "added" }] });
    expect(await tool(agentId, groupId, "finish_repair", { repair, pull_request: 8 })).toMatch(/proven at f1f2f3f4f5f6/);
    const done = JSON.parse(await tool(agentId, groupId, "finish_repair", { repair, pull_request: "https://github.com/acme/expenses/pull/9" }));
    expect(done).toMatchObject({ state: "delivered", pullRequest: 9 });
    await inside(groupId, (object, store) => {
      expect(store.repair(groupId, repair)).toMatchObject({ state: "delivered", fixCommit: FIX, regression: { file: "test/list.test.ts" } });
      expect(store.incident(groupId, incidentId!)!.state).toBe("open");
      expect(object.workspace.items.summaries(groupId).filter((item: { name: string }) => item.name.startsWith("Repair report: Expense app"))).toHaveLength(1);
    });
    const maintained = (await call("GET", `/api/groups/${groupId}/factory/maintenance`)).body[0];
    expect(maintained.health.repairs).toMatchObject([{ id: repair, state: "delivered", pullRequest: 9 }]);
  });
});
