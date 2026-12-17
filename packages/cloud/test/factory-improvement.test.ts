import { env, runInDurableObject } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { approveRun, moveRun, newRun, type Approval } from "@catervas/core";
import { STAND_IN_HEADER } from "../../daemon/src/sockets.js";
import type { Store } from "../../daemon/src/store.js";
import type { ProxyProps } from "../src/proxy.js";
import { services } from "./worker.js";

// Improving a healthy application on the Cloud host (card kcard_9871f621fb): approving a policy with a measurable
// target gives the run's agent one card, and the agent's tools release the improvement only as a tested pull request,
// checked with the workspace's GitHub sign-in, when the requests for 50 rows fall from 51 to 2 with the same results.
// The workloads themselves run in the daemon's tests (factory-improvement*.test.ts), which have git and a server.

const worker = (exports as unknown as { default: Fetcher }).default;
const proxyFor = (props: ProxyProps) => (exports as unknown as { TestAgentProxy: (options: { props: ProxyProps }) => Fetcher }).TestAgentProxy({ props });
const RELEASE = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678";
const FASTER = "c1c2c3c4c5f60718293a4b5c6d7e8f9012345678";
const ROUNDS = "d1d2d3d4d5f60718293a4b5c6d7e8f9012345678";
const ROWS = "sha256:5e1f0c3a9b7d4e2f8a6c1b0d9e7f3a2c4b6d8e0f1a3c5e7b9d2f4a6c8e0b1d3f";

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

describe("improvements on the Cloud host", () => {
  it("an approved target gives the run's agent one card, and 51 to 2 requests leaves only as a tested pull request", async () => {
    const groupId = (await call("POST", "/api/groups", { name: "Improvements in the cloud" })).body.id as string;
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
    const body = {
      applicationId: appId,
      environment: "test",
      releaseId: RELEASE,
      healthUrl: "https://test.expenses.example/health",
      schedule: { days: [0, 1, 2, 3, 4, 5, 6], time: "07:00" },
      journeys: ["GET /expenses", "a manager approves an expense"],
      allowedEnhancements: ["Fewer requests for lists"],
      targets: [{ id: "list-requests", metric: "requests to list 50 expenses", baseline: 51, goal: 2, direction: "down" }],
    };
    expect((await call("PUT", `/api/groups/${groupId}/factory/maintenance`, body)).status).toBe(200);
    expect((await call("PUT", `/api/groups/${groupId}/factory/maintenance`, body)).status).toBe(200);
    const board = await inside(groupId, (object) => object.workspace.kanban.boardPage(groupId));
    expect(JSON.stringify(board).match(/Improve \\"Expense app\\": requests to list 50 expenses/g)).toHaveLength(1);
    const improvementId = (await call("GET", `/api/groups/${groupId}/factory/maintenance`)).body[0].health.improvements[0].id as string;

    expect(await tool(agentId, groupId, "start_improvement", { improvement: improvementId, enhancement: "Cache everything" })).toMatch(/Keep it as a proposal/);
    const started = JSON.parse(await tool(agentId, groupId, "start_improvement", { improvement: improvementId, enhancement: "Fewer requests for lists" }));
    expect(started).toMatchObject({ state: "measuring", baselineAt: RELEASE, checks: ["pnpm test", "GET /expenses", "a manager approves an expense"] });
    const record = (args: Record<string, unknown>) => tool(agentId, groupId, "record_improvement_evidence", { improvement: improvementId, summary: "ran it", ...args });
    const workload = { kind: "measurement", workload: "list 50 expenses as a manager", rows: 50 };
    expect(JSON.parse(await record({ ...workload, value: 51, results: ROWS, commit: RELEASE }))).toMatchObject({ state: "improving" });
    // Other rows at the same speed are a regression: the attempt ends and that commit is never released.
    expect(await record({ ...workload, value: 2, results: "sha256:0000000000000000", commit: ROUNDS })).toMatch(/ended attempt 1/);
    services.pulls.set("acme/expenses#11", { head: ROUNDS, base: "main", checks: "success", files: [{ filename: "src/list.ts", status: "modified" }] });
    expect(await tool(agentId, groupId, "finish_improvement", { improvement: improvementId, pull_request: 11 })).toMatch(/in attempt 2/);

    await record({ ...workload, value: 2, results: ROWS, commit: FASTER });
    for (const test of ["pnpm test", "GET /expenses", "a manager approves an expense"]) await record({ kind: "check", test, result: "passed", commit: FASTER });
    services.pulls.set("acme/expenses#12", { head: FASTER, base: "main", checks: "success", files: [{ filename: "src/list.ts", status: "modified" }] });
    const done = JSON.parse(await tool(agentId, groupId, "finish_improvement", { improvement: improvementId, pull_request: "https://github.com/acme/expenses/pull/12" }));
    expect(done).toMatchObject({ state: "delivered", pullRequest: 12 });
    await inside(groupId, (object, store) => {
      expect(store.improvement(groupId, improvementId)).toMatchObject({ state: "delivered", commit: FASTER });
      expect(object.workspace.items.summaries(groupId).filter((item: { name: string }) => item.name.startsWith("Improvement report: Expense app"))).toHaveLength(1);
    });
    const maintained = (await call("GET", `/api/groups/${groupId}/factory/maintenance`)).body[0];
    expect(maintained.health.improvements).toMatchObject([{ id: improvementId, state: "delivered", baseline: 51, outcome: 2, pullRequest: 12 }]);
  });
});
