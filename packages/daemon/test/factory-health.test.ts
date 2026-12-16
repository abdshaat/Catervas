import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { GroupSpec, httpJourney, missedWakeups, releaseFromHealth, type Approval, type FactoryRun, type MaintenancePolicy } from "@catervas/core";
import { Store } from "../src/store.js";
import { healthStatus, runHealthCheck, setHealthStopped, syncHealthJob } from "../src/factory/health.js";
import { tempHome } from "./helpers.js";

// The health checks of a maintained application (card kcard_1fe3900834): a job of the workspace per policy, checks
// kept as observations, gaps counted from the schedule, one incident for repeated failures, and Stop.

let home: string | null = null;
afterEach(() => {
  if (home) fs.rmSync(home, { recursive: true, force: true });
  home = null;
});

const COMMIT = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678";
const approval: Approval = {
  approvedBy: "p1", approvedAt: 1, specPage: "page_1", specRevision: 2, repository: "acme/x", branch: "main",
  tests: ["pnpm test"], repairLimit: 3, budgetCents: null, operations: [],
};
const run: FactoryRun = {
  version: 1, id: "run_1", workspaceId: "grp_a", applicationId: "app_1", state: "delivered", approval, requirements: [], steps: [], evidence: [],
  operations: [`deliver:3:${COMMIT}`], spentAtStartUsd: null, createdAt: 1, updatedAt: 1,
};
const policy: MaintenancePolicy = {
  version: 1, workspaceId: "grp_a", applicationId: "app_1", runId: "run_1", revision: 1, environment: "test", releaseId: COMMIT,
  healthUrl: "https://t.example/health", schedule: { days: [0, 1, 2, 3, 4, 5, 6], everyMinutes: 5 },
  journeys: ["GET /expenses", "a manager approves an expense"], allowedFixes: [], allowedEnhancements: [], targets: [], budgetCents: null,
  releaseRights: "none", stopConditions: [], approvedBy: "p1", approvedAt: 1,
};

/** A stand-in application: what each address answers, changed by the test. */
function app() {
  const answers = new Map<string, { status: number; body?: string } | "down">([
    ["https://t.example/health", { status: 200, body: JSON.stringify({ ok: true, release: COMMIT.slice(0, 7) }) }],
    ["https://t.example/expenses", { status: 200, body: "[]" }],
  ]);
  const asked: string[] = [];
  const fetch = async (url: string) => {
    asked.push(url);
    const answer = answers.get(url);
    if (!answer || answer === "down") throw new TypeError("fetch failed");
    return new Response(answer.body ?? "", { status: answer.status });
  };
  return { answers, asked, fetch };
}

function open(): { file: string; store: Store; jobId: string } {
  home = tempHome();
  const file = path.join(home, "catervas.db");
  const store = new Store(file);
  store.account.saveGroup(GroupSpec.parse({ id: "grp_a", ownerId: "owner", name: "A", connectors: [], skills: [], github: null }));
  store.saveFactoryRun("grp_a", run);
  store.saveMaintenancePolicy("grp_a", policy);
  const jobId = syncHealthJob(store, "grp_a", "app_1", ["agent_1"], new Date(2026, 11, 16, 10, 0).getTime())!;
  return { file, store, jobId };
}

const at = (hour: number, minute: number, second = 0) => new Date(2026, 11, 16, hour, minute, second).getTime();

describe("the parts of a health check", () => {
  it("reads the release from the answer, and keeps only web journeys of the same site", () => {
    expect(releaseFromHealth(JSON.stringify({ revision: "abc1234" }), () => null)).toBe("abc1234");
    expect(releaseFromHealth("ok", (name) => (name === "x-release" ? "v2" : null))).toBe("v2");
    expect(releaseFromHealth("ok", () => null)).toBeNull();
    expect(httpJourney("GET /expenses", "https://t.example/health")).toEqual({ method: "GET", url: "https://t.example/expenses" });
    expect(httpJourney("/login", "https://t.example/health")?.url).toBe("https://t.example/login");
    expect(httpJourney("https://elsewhere.example/x", "https://t.example/health")).toBeNull();
    expect(httpJourney("a manager approves an expense", "https://t.example/health")).toBeNull();
  });

  it("counts the scheduled wake-ups between two checks, on the schedule's days only", () => {
    const every5 = { days: [0, 1, 2, 3, 4, 5, 6], everyMinutes: 5 };
    expect(missedWakeups(every5, at(10, 0), at(10, 5))).toBeNull();
    expect(missedWakeups(every5, at(10, 0), at(10, 30))).toEqual({ from: at(10, 5), to: at(10, 25), count: 5 });
    const day = new Date(2026, 11, 16).getDay();
    const daily = { days: [day], time: "07:00" };
    expect(missedWakeups(daily, at(7, 0) - 7 * 86_400_000, at(7, 0))).toBeNull();
  });
});

describe("health checks of a maintained application", () => {
  it("makes one job per policy that wakes on the policy's schedule and needs no model", () => {
    const { store, jobId } = open();
    const job = store.getJob(jobId)!;
    expect(job.enabled).toBe(true);
    expect(job.groupId).toBe("grp_a");
    expect(job.workflow.steps.map((step) => step.kind)).toEqual(["wake", "health", "end"]);
    expect(job.workflow.steps[0]!.schedule).toMatchObject({ everyMinutes: 5 });
    expect(syncHealthJob(store, "grp_a", "app_1", ["agent_1"], at(11, 0))).toBe(jobId);
    store.saveMaintenancePolicy("grp_a", { ...policy, revision: 2, schedule: { days: [1], time: "07:00" } });
    syncHealthJob(store, "grp_a", "app_1", ["agent_1"], at(11, 0));
    expect(store.getJob(jobId)!.workflow.steps[0]!.schedule).toMatchObject({ days: [1], time: "07:00" });
  });

  it("shows the release the application runs and the last success", async () => {
    const { store, jobId } = open();
    const fake = app();
    const result = await runHealthCheck(store, jobId, { fetch: fake.fetch, now: () => at(10, 0, 3), dueAt: at(10, 0) });
    expect(result).toMatchObject({ ran: true, observation: { outcome: "passed", release: COMMIT.slice(0, 7), symptoms: [] }, gap: null });
    expect(fake.asked).toEqual(["https://t.example/health", "https://t.example/expenses"]);
    const status = healthStatus(store, "grp_a", "app_1", at(10, 1))!;
    expect(status).toMatchObject({ release: COMMIT.slice(0, 7), lastSuccessAt: at(10, 0, 3), overdue: null, gaps: [] });
    expect(status.lastCheck!.summary).toContain("1 journey needs an agent");
  });

  it("keeps a gap for the checks that did not run while Catervas was off, and says it is overdue before that", async () => {
    const { file, store, jobId } = open();
    const fake = app();
    await runHealthCheck(store, jobId, { fetch: fake.fetch, now: () => at(10, 0, 2), dueAt: at(10, 0) });
    store.close();
    // Catervas is off from 10:01 to 10:31. Before the catch-up run, the status already counts the missed checks.
    const again = new Store(file);
    expect(healthStatus(again, "grp_a", "app_1", at(10, 31))!.overdue).toEqual({ from: at(10, 5), to: at(10, 30), count: 6 });
    // The jobs' scheduler runs only the newest wake-up, 10:30; the check counts the five before it as one gap.
    const result = await runHealthCheck(again, jobId, { fetch: fake.fetch, now: () => at(10, 31), dueAt: at(10, 30) });
    expect(result).toMatchObject({ ran: true, gap: { outcome: "missed", missed: { from: at(10, 5), to: at(10, 25), count: 5 } } });
    const status = healthStatus(again, "grp_a", "app_1", at(10, 32))!;
    expect(status.gaps).toHaveLength(1);
    expect(status.overdue).toBeNull();
    // A run by hand in the same wake-up counts no second gap.
    await runHealthCheck(again, jobId, { fetch: fake.fetch, now: () => at(10, 33), dueAt: null });
    expect(healthStatus(again, "grp_a", "app_1", at(10, 34))!.gaps).toHaveLength(1);
    again.close();
  });

  it("joins repeated failures of one symptom into one incident, and closes it when a check passes", async () => {
    const { store, jobId } = open();
    const fake = app();
    fake.answers.set("https://t.example/health", { status: 503, body: "busy" });
    for (const minute of [0, 5, 10]) await runHealthCheck(store, jobId, { fetch: fake.fetch, now: () => at(10, minute, 1), dueAt: at(10, minute) });
    let incidents = store.incidents("grp_a", "app_1");
    expect(incidents).toHaveLength(1);
    expect(incidents[0]).toMatchObject({ symptom: "health-status-5xx", release: "unknown", state: "open", count: 3, firstAt: at(10, 0, 1), lastAt: at(10, 10, 1) });
    // A 502 is the same symptom as a 503; a journey that fails is another one.
    fake.answers.set("https://t.example/health", { status: 502 });
    fake.answers.set("https://t.example/expenses", "down");
    await runHealthCheck(store, jobId, { fetch: fake.fetch, now: () => at(10, 15, 1), dueAt: at(10, 15) });
    incidents = store.incidents("grp_a", "app_1");
    expect(incidents.map((each) => [each.symptom, each.count]).sort()).toEqual([
      ["health-status-5xx", 4],
      ["journey-unreachable: get /expenses", 1],
    ]);
    fake.answers.set("https://t.example/health", { status: 200, body: JSON.stringify({ release: COMMIT }) });
    fake.answers.set("https://t.example/expenses", { status: 200 });
    const passed = await runHealthCheck(store, jobId, { fetch: fake.fetch, now: () => at(10, 20, 1), dueAt: at(10, 20) });
    expect(passed).toMatchObject({ ran: true, recovered: 2 });
    expect(store.incidents("grp_a", "app_1").every((each) => each.state === "recovered")).toBe(true);
  });

  it("reports a release the policy does not name", async () => {
    const { store, jobId } = open();
    const fake = app();
    fake.answers.set("https://t.example/health", { status: 200, body: JSON.stringify({ release: "fffffff" }) });
    const result = await runHealthCheck(store, jobId, { fetch: fake.fetch, now: () => at(10, 0, 1), dueAt: at(10, 0) });
    expect(result).toMatchObject({ ran: true, observation: { outcome: "failed", release: "fffffff", symptoms: ["unexpected-release"] } });
  });

  it("checks nothing once a person stops it, even when the job is switched on again", async () => {
    const { store, jobId } = open();
    const fake = app();
    expect(() => setHealthStopped(store, "grp_a", "app_1", true, null, ["agent_1"], at(10, 0))).toThrow(/Only a person/);
    setHealthStopped(store, "grp_a", "app_1", true, "p1", ["agent_1"], at(10, 0));
    expect(store.getJob(jobId)!.enabled).toBe(false);
    store.setJobEnabled(jobId, true, at(10, 1));
    const result = await runHealthCheck(store, jobId, { fetch: fake.fetch, now: () => at(10, 5, 1), dueAt: at(10, 5) });
    expect(result).toEqual({ ran: false, reason: expect.stringContaining("stopped") });
    expect(fake.asked).toEqual([]);
    expect(store.observations("grp_a", "app_1")).toEqual([]);
    expect(healthStatus(store, "grp_a", "app_1", at(11, 0))!.overdue).toBeNull();
    // Resuming counts no gap for the stopped time.
    setHealthStopped(store, "grp_a", "app_1", false, "p1", ["agent_1"], at(11, 0));
    expect(store.getJob(jobId)!.enabled).toBe(true);
    const back = await runHealthCheck(store, jobId, { fetch: fake.fetch, now: () => at(11, 5, 1), dueAt: at(11, 5) });
    expect(back).toMatchObject({ ran: true, gap: null });
  });

  it("counts no false gap when the schedule changes, and counts checks missed before the first one ran", async () => {
    const { store, jobId } = open();
    const fake = app();
    // The job was made at 10:00; nothing ran since, so the first check, at 10:30, keeps a gap for the five before it.
    const late = await runHealthCheck(store, jobId, { fetch: fake.fetch, now: () => at(10, 31), dueAt: at(10, 30) });
    expect(late).toMatchObject({ ran: true, gap: { missed: { count: 5 } } });
    // A policy that changes from every 5 minutes to once a day counts from the change, not from the old wake-ups.
    store.saveMaintenancePolicy("grp_a", { ...policy, revision: 2, schedule: { days: [0, 1, 2, 3, 4, 5, 6], everyMinutes: 1 } });
    syncHealthJob(store, "grp_a", "app_1", ["agent_1"], at(15, 0, 10));
    expect(healthStatus(store, "grp_a", "app_1", at(15, 0, 20))!.overdue).toBeNull();
    const next = await runHealthCheck(store, jobId, { fetch: fake.fetch, now: () => at(15, 1, 1), dueAt: at(15, 1) });
    expect(next).toMatchObject({ ran: true, gap: null });
  });

  it("keeps the gaps however many checks run after them", async () => {
    const { store, jobId } = open();
    const fake = app();
    await runHealthCheck(store, jobId, { fetch: fake.fetch, now: () => at(10, 0, 1), dueAt: at(10, 0) });
    await runHealthCheck(store, jobId, { fetch: fake.fetch, now: () => at(10, 30, 1), dueAt: at(10, 30) });
    for (let each = 0; each < 5; each++) store.addObservation("grp_a", { ...store.observations("grp_a", "app_1", 1, "checks")[0]!, id: `obs_more${each}`, at: at(11, each) }, 3);
    expect(store.observations("grp_a", "app_1", 50, "checks")).toHaveLength(3);
    expect(healthStatus(store, "grp_a", "app_1", at(11, 6))!.gaps).toHaveLength(1);
  });

  it("makes one incident for the short and the long form of the policy's commit, and closes only its own symptoms", async () => {
    const { store, jobId } = open();
    const fake = app();
    fake.answers.set("https://t.example/health", { status: 500, body: JSON.stringify({ release: COMMIT.slice(0, 7) }) });
    await runHealthCheck(store, jobId, { fetch: fake.fetch, now: () => at(10, 0, 1), dueAt: at(10, 0) });
    fake.answers.set("https://t.example/health", { status: 500, body: JSON.stringify({ release: COMMIT }) });
    await runHealthCheck(store, jobId, { fetch: fake.fetch, now: () => at(10, 5, 1), dueAt: at(10, 5) });
    expect(store.incidents("grp_a", "app_1")).toMatchObject([{ release: COMMIT, count: 2 }]);
    // An incident with a symptom this check does not find, as a later task may open, stays open after a pass.
    store.noteIncident("grp_a", { id: "inc_agent", applicationId: "app_1", release: COMMIT, symptom: "agent journey: approve an expense", at: at(10, 6), summary: "The agent could not approve." });
    fake.answers.set("https://t.example/health", { status: 200, body: JSON.stringify({ release: COMMIT }) });
    expect(await runHealthCheck(store, jobId, { fetch: fake.fetch, now: () => at(10, 10, 1), dueAt: at(10, 10) })).toMatchObject({ recovered: 1 });
    expect(store.incidents("grp_a", "app_1").find((each) => each.id === "inc_agent")!.state).toBe("open");
  });

  it("keeps a job off that a person switched off on the Schedule, when Catervas starts again", () => {
    const { store, jobId } = open();
    store.setJobEnabled(jobId, false, at(10, 0));
    syncHealthJob(store, "grp_a", "app_1", ["agent_1"], at(10, 1));
    expect(store.getJob(jobId)!.enabled).toBe(false);
    syncHealthJob(store, "grp_a", "app_1", ["agent_1"], at(10, 2), { switchOn: true });
    expect(store.getJob(jobId)!.enabled).toBe(true);
  });

  it("checks nothing when the run is no longer delivered", async () => {
    const { store, jobId } = open();
    store.saveFactoryRun("grp_a", { ...run, state: "cancelled" });
    syncHealthJob(store, "grp_a", "app_1", ["agent_1"], at(10, 0));
    expect(store.getJob(jobId)!.enabled).toBe(false);
    expect(await runHealthCheck(store, jobId, { fetch: app().fetch, now: () => at(10, 5), dueAt: null })).toMatchObject({ ran: false });
  });
});
