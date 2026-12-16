import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Approval, FactoryRun } from "@catervas/core";
import { startDaemon, WORKSPACE_CONNECTOR, type AgentView, type GroupView, type JobRunView, type KanbanBoard, type MaintainedApplication } from "../src/index.js";
import { Client, sleep, tempHome } from "./helpers.js";
import { listRepository, measure, WORKLOAD, type ListVersion } from "./list-workload.js";

/**
 * An improvement of a healthy application through the real daemon (card kcard_9871f621fb). The person approves a
 * policy with a measurable target, the health check passes, and Catervas still gives the target's card to the agent
 * of the run that built the application, once. The agent's tools on the workspace connector take the improvement as
 * far as this computer allows, with measurements of a real list workload at real commits: 51 requests for 50 rows at
 * the release, 2 after the change, with the same rows. This computer has no GitHub sign-in, so the release is refused.
 */

const home = tempHome();
let commits: Record<ListVersion, string>;
let repo: string;
const approval = (): Approval => ({
  approvedBy: "p1", approvedAt: 1, specPage: "page_1", specRevision: 2, repository: "acme/expenses", branch: "main",
  tests: ["pnpm test"], repairLimit: 3, budgetCents: null, operations: ["open-pull-request"],
});

let client: Client;
let server: http.Server;
let group: GroupView;
let agent: AgentView;
let appId: string;

async function tool(name: string, args: Record<string, unknown>): Promise<any> {
  const servers: { name: string; url: string; headers: { name: string; value: string }[] }[] = await client.connectors(agent.id);
  const found = servers.find((each) => each.name === WORKSPACE_CONNECTOR)!;
  const response = await fetch(found.url, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: found.headers.find((h) => h.name === "Authorization")!.value },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const result = (await response.json()).result;
  const text = result.content[0].text as string;
  return result.isError ? { error: text } : JSON.parse(text);
}

beforeAll(async () => {
  repo = path.join(home, "expenses");
  commits = listRepository(repo);
  server = http.createServer((request, response) => {
    if (request.url === "/health") response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ release: commits.perRow.slice(0, 7) }));
    else response.writeHead(200, { "content-type": "application/json" }).end("[]");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  client = new Client(await startDaemon({ home, port: 0, jobs: { limits: { tickMs: 40 } } }));
  group = await client.call<GroupView>("POST", "/api/groups", { name: "Improvements" });
  agent = await client.createAgent({ name: "Cato", groupId: group.id });
  const card = await client.call<{ id?: string; card?: { id: string } }>("POST", `/api/groups/${group.id}/kanban/cards`, { title: "Expense app" });
  appId = (card.card?.id ?? card.id)!;
  const store = client.daemon.manager.store;
  store.insertKanbanEpic(appId, null, null);
  store.setKanbanEpicState(appId, "done", agent.id);
  const run: FactoryRun = {
    version: 1, id: "run_1", workspaceId: group.id, applicationId: appId, state: "delivered", approval: approval(), requirements: [], steps: [], evidence: [],
    operations: [`deliver:3:${commits.perRow}`], spentAtStartUsd: null, createdAt: 1, updatedAt: 1,
  };
  store.saveFactoryRun(group.id, run);
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  server.close();
  fs.rmSync(home, { recursive: true, force: true });
});

const maintenance = async () => (await client.call<MaintainedApplication[]>("GET", `/api/groups/${group.id}/factory/maintenance`))[0]!;

async function runNow(jobId: string): Promise<JobRunView> {
  const before = (await client.call<JobRunView[]>("GET", `/api/jobs/${jobId}/runs`)).length;
  await client.call("POST", `/api/jobs/${jobId}/run`);
  const deadline = Date.now() + 10_000;
  for (;;) {
    const list = await client.call<JobRunView[]>("GET", `/api/jobs/${jobId}/runs`);
    if (list.length > before && list[0]!.endedAt !== null) return list[0]!;
    if (Date.now() > deadline) throw new Error(`No run ended: ${JSON.stringify(list.slice(0, 2))}`);
    await sleep(25);
  }
}

const improveCards = async (metric = "requests to list 50 expenses") => {
  const board = await client.call<KanbanBoard>("GET", `/api/groups/${group.id}/kanban`);
  return JSON.stringify(board).match(new RegExp(`Improve \\\\"Expense app\\\\": ${metric}`, "g")) ?? [];
};

describe("an improvement of a healthy application through the daemon", () => {
  it("gives the target's card once while checks pass, and takes 51 requests to 2 through the agent's tools up to the release", async () => {
    const policy = {
      applicationId: appId,
      environment: "test",
      releaseId: commits.perRow,
      healthUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/health`,
      schedule: { days: [0, 1, 2, 3, 4, 5, 6], everyMinutes: 5 },
      journeys: ["GET /expenses", "a manager approves an expense"],
      allowedEnhancements: ["Fewer requests for lists"],
      targets: [{ id: "list-requests", metric: "requests to list 50 expenses", baseline: 51, goal: 2, direction: "down" }],
    };
    await client.call("PUT", `/api/groups/${group.id}/factory/maintenance`, policy);
    // The application is healthy: the check passes and opens no incident.
    expect((await runNow((await maintenance()).health!.jobId!)).state).toBe("done");
    expect((await maintenance()).health!.incidents).toEqual([]);
    // Approving the same policy again keeps one card.
    await client.call("PUT", `/api/groups/${group.id}/factory/maintenance`, policy);
    expect(await improveCards()).toHaveLength(1);
    const [waiting] = (await maintenance()).health!.improvements;
    expect(waiting).toMatchObject({ state: "waiting", metric: "requests to list 50 expenses", goal: 2 });

    expect((await tool("start_improvement", { improvement: waiting!.id, enhancement: "Rewrite everything" })).error).toMatch(/Keep it as a proposal/);
    const started = await tool("start_improvement", { improvement: waiting!.id, enhancement: "Fewer requests for lists" });
    expect(started).toMatchObject({ state: "measuring", baselineAt: commits.perRow, checks: ["pnpm test", "GET /expenses", "a manager approves an expense"] });
    const record = (args: Record<string, unknown>) => tool("record_improvement_evidence", { improvement: waiting!.id, summary: "ran it in a clean copy", ...args });

    const before = await measure(repo, commits.perRow);
    const after = await measure(repo, commits.batched);
    expect(before).toMatchObject({ value: 51, rows: 50 });
    expect(after).toMatchObject({ value: 2, rows: 50, results: before.results });
    expect(await record({ kind: "measurement", workload: WORKLOAD, rows: before.rows, value: before.value, results: before.results, commit: commits.perRow })).toMatchObject({ state: "improving" });
    // A version that changes the rows is refused as a regression and ends attempt 1.
    const rounded = await measure(repo, commits.rounds);
    expect((await record({ kind: "measurement", workload: WORKLOAD, rows: rounded.rows, value: rounded.value, results: rounded.results, commit: commits.rounds })).message).toMatch(/ended attempt 1/);
    await record({ kind: "measurement", workload: WORKLOAD, rows: after.rows, value: after.value, results: after.results, commit: commits.batched });
    let last: any;
    for (const test of ["pnpm test", "GET /expenses", "a manager approves an expense"]) last = await record({ kind: "check", test, result: "passed", commit: commits.batched });
    expect(last.next).toMatch(/51 became 2 with the same results/);
    // Proven, but this computer has no GitHub sign-in, so Catervas cannot check the pull request and releases nothing.
    expect((await tool("finish_improvement", { improvement: waiting!.id, pull_request: 7 })).error).toMatch(/no GitHub sign-in/);
    expect((await maintenance()).health!.improvements).toMatchObject([{ id: waiting!.id, state: "improving", baseline: 51, attempt: 2, pullRequest: null }]);
  });

  it("gives the card that a stop of Catervas lost when it starts again, once, and a new revision a new card for an unmet target", async () => {
    const store = client.daemon.manager.store;
    const [first] = store.improvements(group.id, appId);
    // The agent gave up on the first target; the person then changed the schedule and added a target. Catervas stopped
    // right after it kept the new target's improvement, before it made the card.
    expect((await tool("finish_improvement", { improvement: first!.id, not_reached: "No allowed enhancement removed the last request." })).state).toBe("missed");
    const policy = store.maintenancePolicy(group.id, appId)!;
    const weight = { id: "page-weight", metric: "kilobytes of the list page", baseline: 900, goal: 300, direction: "down" as const };
    store.saveMaintenancePolicy(group.id, { ...policy, revision: 2, schedule: { days: [1, 2, 3, 4, 5], everyMinutes: 10 }, targets: [...policy.targets, weight] });
    store.addImprovement(group.id, { ...first!, id: "imp_lost_card", target: weight, policyRevision: 2, state: "waiting", scope: null, cardId: null, evidence: [], attempt: 1, outcome: null, report: null, pullRequest: null, commit: null });
    await client.daemon.close();
    client = new Client(await startDaemon({ home, port: 0, jobs: { limits: { tickMs: 40 } } }));
    expect(await improveCards("kilobytes of the list page")).toHaveLength(1);
    expect(store === client.daemon.manager.store).toBe(false);
    expect(client.daemon.manager.store.improvement(group.id, "imp_lost_card")!.cardId).toEqual(expect.any(String));
    // The missed target is tried again under the new revision: one more card for it.
    expect(await improveCards()).toHaveLength(2);
    // Another start changes nothing.
    await client.daemon.close();
    client = new Client(await startDaemon({ home, port: 0, jobs: { limits: { tickMs: 40 } } }));
    expect(await improveCards("kilobytes of the list page")).toHaveLength(1);
    expect(await improveCards()).toHaveLength(2);
  });
});
