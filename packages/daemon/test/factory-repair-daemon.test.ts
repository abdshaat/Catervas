import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Approval, FactoryRun } from "@catervas/core";
import { startDaemon, WORKSPACE_CONNECTOR, type AgentView, type GroupView, type JobRunView, type KanbanBoard, type MaintainedApplication } from "../src/index.js";
import { Client, sleep, tempHome } from "./helpers.js";

/**
 * A deployed regression through the real daemon (card kcard_488bb74605): a health check run by the jobs finds the
 * expense list failing, Catervas gives the repair card to the agent of the run that built the application once,
 * also when the check fails again, and the agent's tools on the workspace connector take the repair as far as this
 * computer allows. It has no GitHub sign-in, so the release is refused and nothing is written.
 */

const home = tempHome();
const RELEASE = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678";
const FIX = "f1f2f3f4f5f60718293a4b5c6d7e8f9012345678";
const approval: Approval = {
  approvedBy: "p1", approvedAt: 1, specPage: "page_1", specRevision: 2, repository: "acme/expenses", branch: "main",
  tests: ["pnpm test"], repairLimit: 3, budgetCents: null, operations: ["open-pull-request"],
};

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
  server = http.createServer((request, response) => {
    if (request.url === "/health") response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ release: RELEASE.slice(0, 7) }));
    else response.writeHead(503).end("busy");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  client = new Client(await startDaemon({ home, port: 0, jobs: { limits: { tickMs: 40 } } }));
  group = await client.call<GroupView>("POST", "/api/groups", { name: "Repairs" });
  agent = await client.createAgent({ name: "Cato", groupId: group.id });
  const card = await client.call<{ id?: string; card?: { id: string } }>("POST", `/api/groups/${group.id}/kanban/cards`, { title: "Expense app" });
  appId = (card.card?.id ?? card.id)!;
  const store = client.daemon.manager.store;
  store.insertKanbanEpic(appId, null, null);
  store.setKanbanEpicState(appId, "done", agent.id);
  const run: FactoryRun = {
    version: 1, id: "run_1", workspaceId: group.id, applicationId: appId, state: "delivered", approval, requirements: [], steps: [], evidence: [],
    operations: [`deliver:3:${RELEASE}`], spentAtStartUsd: null, createdAt: 1, updatedAt: 1,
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

describe("a deployed regression through the daemon", () => {
  it("gives the repair card once, and takes the repair through the agent's tools up to the release", async () => {
    await client.call("PUT", `/api/groups/${group.id}/factory/maintenance`, {
      applicationId: appId,
      environment: "test",
      releaseId: RELEASE,
      healthUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/health`,
      schedule: { days: [0, 1, 2, 3, 4, 5, 6], everyMinutes: 5 },
      journeys: ["GET /expenses", "a manager approves an expense"],
      allowedFixes: ["Expense list errors"],
    });
    const jobId = (await maintenance()).health!.jobId!;
    expect((await runNow(jobId)).state).toBe("failed");
    expect((await runNow(jobId)).state).toBe("failed");
    const [incident] = (await maintenance()).health!.incidents;
    expect(incident).toMatchObject({ symptom: "journey-status-5xx: get /expenses", count: 2, state: "open" });

    // One card for the incident, given to the run's agent, though the check failed twice.
    const board = await client.call<KanbanBoard>("GET", `/api/groups/${group.id}/kanban`);
    const cards = JSON.stringify(board).match(/Repair \\"Expense app\\": journey-status-5xx: get \/expenses/g) ?? [];
    expect(cards).toHaveLength(1);

    const started = await tool("start_repair", { incident: incident!.id, fix: "Expense list errors" });
    expect(started).toMatchObject({ state: "reproducing", reproduceAt: RELEASE, checks: ["pnpm test", "GET /expenses", "a manager approves an expense"] });
    const repair = started.repair as string;
    expect((await tool("finish_repair", { repair, pull_request: 7 })).error).toMatch(/not reproduced/);
    const record = (args: Record<string, unknown>) => tool("record_repair_evidence", { repair, summary: "ran it", ...args });
    await record({ kind: "reproduction", test: "GET /expenses", result: "failed", commit: RELEASE });
    await record({ kind: "regression", test: "pnpm vitest run test/list.test.ts", file: "test/list.test.ts", result: "failed", commit: RELEASE });
    await record({ kind: "regression", test: "pnpm vitest run test/list.test.ts", result: "passed", commit: FIX });
    for (const test of ["pnpm test", "GET /expenses", "a manager approves an expense"]) await record({ kind: "check", test, result: "passed", commit: FIX });
    // Proven, but this computer has no GitHub sign-in, so Catervas cannot check the pull request and releases nothing.
    expect((await tool("finish_repair", { repair, pull_request: 7 })).error).toMatch(/no GitHub sign-in/);
    expect((await maintenance()).health!.repairs).toMatchObject([{ id: repair, state: "repairing", pullRequest: null }]);
  });
});
