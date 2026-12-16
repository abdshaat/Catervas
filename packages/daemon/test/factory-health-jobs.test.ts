import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Approval, FactoryRun } from "@catervas/core";
import { startDaemon, type GroupView, type JobRunView, type MaintainedApplication } from "../src/index.js";
import { Client, sleep, tempHome } from "./helpers.js";

/**
 * The health checks of a maintained application through the real daemon (card kcard_1fe3900834): approving a
 * policy makes a job of the workspace, the jobs' own scheduler runs its Check health step on the policy's schedule
 * with no model, a restart keeps a gap for the checks that did not run, repeated failures make one incident, and a
 * person's Stop checks nothing more. The application is a small web server in the test.
 */

const home = tempHome();
const clock = { offset: 0 };
const now = () => Date.now() + clock.offset;
const COMMIT = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678";
const approval: Approval = {
  approvedBy: "p1", approvedAt: 1, specPage: "page_1", specRevision: 2, repository: "acme/x", branch: "main",
  tests: ["pnpm test"], repairLimit: 3, budgetCents: null, operations: ["open-pull-request"],
};

let client: Client;
let server: http.Server;
let healthStatus = 200;
const asked: string[] = [];
let group: GroupView;
let appId: string;
let jobId: string;

const start = async () => {
  const daemon = await startDaemon({ home, port: 0, jobs: { now, limits: { tickMs: 40 } } });
  client = new Client(daemon);
};

beforeAll(async () => {
  server = http.createServer((request, response) => {
    asked.push(request.url ?? "");
    if (request.url === "/health") {
      response.writeHead(healthStatus, { "content-type": "application/json" });
      response.end(JSON.stringify({ ok: healthStatus === 200, release: COMMIT.slice(0, 7) }));
    } else if (request.url === "/expenses") {
      response.writeHead(200).end("[]");
    } else response.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  await start();
  group = await client.call<GroupView>("POST", "/api/groups", { name: "Maintained" });
  await client.createAgent({ name: "Cato", groupId: group.id, start: false });
  const card = await client.call<{ id?: string; card?: { id: string } }>("POST", `/api/groups/${group.id}/kanban/cards`, { title: "Expense app" });
  appId = (card.card?.id ?? card.id)!;
  const run: FactoryRun = {
    version: 1, id: "run_1", workspaceId: group.id, applicationId: appId, state: "delivered", approval, requirements: [], steps: [], evidence: [],
    operations: [`deliver:3:${COMMIT}`], spentAtStartUsd: null, createdAt: 1, updatedAt: 1,
  };
  client.daemon.manager.store.saveFactoryRun(group.id, run);
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  server.close();
  fs.rmSync(home, { recursive: true, force: true });
});

const maintenance = async () => (await client.call<MaintainedApplication[]>("GET", `/api/groups/${group.id}/factory/maintenance`))[0]!;
const runs = () => client.call<JobRunView[]>("GET", `/api/jobs/${jobId}/runs`);

/** Move the clock to the next wake-up of the five-minute schedule and wait for the run it starts to end. */
async function nextWakeup(): Promise<JobRunView> {
  const before = (await runs()).length;
  clock.offset += 5 * 60_000;
  const deadline = Date.now() + 10_000;
  for (;;) {
    const list = await runs();
    if (list.length > before && list[0]!.endedAt !== null) return list[0]!;
    if (Date.now() > deadline) throw new Error(`No run ended. The runs: ${JSON.stringify(list.slice(0, 2))}`);
    await sleep(25);
  }
}

describe("health checks through the jobs", () => {
  it("makes a job when a person approves the policy, and runs it on the schedule with no model", async () => {
    await client.call("PUT", `/api/groups/${group.id}/factory/maintenance`, {
      applicationId: appId,
      environment: "test",
      releaseId: COMMIT,
      healthUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/health`,
      schedule: { days: [0, 1, 2, 3, 4, 5, 6], everyMinutes: 5 },
      journeys: ["GET /expenses", "a manager approves an expense"],
    });
    const app = await maintenance();
    expect(app.health).toMatchObject({ jobOn: true, stoppedAt: null, lastSuccessAt: null, release: null });
    jobId = app.health!.jobId!;
    const run = await nextWakeup();
    expect(run).toMatchObject({ state: "done", sessionIds: [] });
    expect(run.reports[0]).toMatchObject({ label: "Check health", result: "done" });
    expect(asked).toEqual(["/health", "/expenses"]);
    const after = (await maintenance()).health!;
    expect(after.release).toBe(COMMIT.slice(0, 7));
    expect(after.lastSuccessAt).not.toBeNull();
    expect(after.gaps).toEqual([]);
    // The job follows the policy: a person or an agent cannot change its steps on the Schedule.
    await expect(client.call("PUT", `/api/jobs/${jobId}`, { name: "Mine now", schedule: { days: "every day", time: "07:00" }, steps: [{ key: "a", kind: "task", instructions: "Do it." }] })).rejects.toThrow(
      /keeps this job from the application's maintenance policy/,
    );
  });

  it("keeps a gap for the checks that did not run while Catervas was off", async () => {
    await client.daemon.close();
    clock.offset += 30 * 60_000;
    await start();
    const deadline = Date.now() + 10_000;
    let health = (await maintenance()).health!;
    while (health.gaps.length === 0 && Date.now() < deadline) {
      await sleep(25);
      health = (await maintenance()).health!;
    }
    expect(health.gaps).toHaveLength(1);
    expect(health.gaps[0]!.missed!.count).toBeGreaterThanOrEqual(5);
    // The jobs' scheduler ran one check, for the newest wake-up; the gap holds the ones before it.
    expect((await runs())[0]!.reports[0]!.summary).toMatch(/scheduled checks did not run/);
  });

  it("makes one incident for repeated failures of the health address", async () => {
    healthStatus = 503;
    for (let each = 0; each < 3; each++) expect((await nextWakeup()).state).toBe("failed");
    const incidents = (await maintenance()).health!.incidents;
    expect(incidents).toHaveLength(1);
    expect(incidents[0]).toMatchObject({ symptom: "health-status-5xx", state: "open", count: 3, release: COMMIT.slice(0, 7) });
  });

  it("checks nothing more once a person stops it", async () => {
    await client.call("POST", `/api/groups/${group.id}/factory/maintenance/stop`, { applicationId: appId, stopped: true });
    expect((await maintenance()).health).toMatchObject({ jobOn: false, stoppedAt: expect.any(Number) });
    // Even switched on again on the Schedule, a run checks nothing.
    await client.call("PUT", `/api/jobs/${jobId}/switch`, { on: true });
    const count = asked.length;
    const run = await nextWakeup();
    expect(run.state).toBe("skipped");
    expect(run.reason).toMatch(/stopped/);
    expect(asked.length).toBe(count);
    expect((await maintenance()).health!.overdue).toBeNull();
  });
});
