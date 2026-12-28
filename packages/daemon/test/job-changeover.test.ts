import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import { buildWorkflow } from "@catervas/core";
import { afterEach, describe, expect, it } from "vitest";
import { Store } from "../src/store.js";
import { tempHome } from "./helpers.js";

/*
 * Jobs used to be kept on whiteboards, as workflows, with their switch and runs named by the whiteboard and the
 * workflow. When Catervas starts with such a database, each becomes a job of its own: same id, same steps and
 * schedule, same switch, same runs. The database is copied first. Whiteboards then left Catervas (owner, 18 December
 * 2026), so at the same start the whiteboard goes, and the job stays, drawn nowhere.
 */

const homes: string[] = [];
afterEach(() => {
  for (const home of homes.splice(0)) fs.rmSync(home, { recursive: true, force: true });
});

let counter = 0;
const workflow = buildWorkflow(
  {
    name: "Daily SEO check",
    schedule: { days: [1, 2, 3, 4, 5], time: "10:00" },
    steps: [
      { key: "find", kind: "task", title: "Find", instructions: "Find fallen pages." },
      { key: "any", kind: "check", title: "Any?", instructions: "Did any fall?", yes: "fix", no: "end" },
      { key: "fix", kind: "task", title: "Fix", instructions: "Fix them." },
    ],
  },
  { id: "wf_daily", runnerId: "ag_runner" },
  (prefix) => `${prefix}_${++counter}`,
);

/** A database as Catervas left it before jobs were kept on their own: one workflow on a whiteboard, switched on, with one run. */
function oldDatabase(): string {
  const home = tempHome();
  homes.push(home);
  const file = path.join(home, "catervas.db");
  const store = new Store(file);
  store.saveGroup({ id: "grp_ops", ownerId: "local", name: "Ops", connectors: [], skills: [], github: null } as never);
  const db = (store as unknown as { db: Database.Database }).db;
  db.prepare(
    `INSERT INTO boards (id, owner_id, group_id, agent_id, doc, version, updated_at, name, created_at)
     VALUES ('brd_ops', 'local', 'grp_ops', NULL, '{"items":[],"arrows":[]}', 0, 1000, 'Operations', 1000)`,
  ).run();
  db.prepare(`INSERT INTO workflows (board_id, id, owner_id, position, spec, updated_at) VALUES (?, ?, ?, ?, ?, ?)`).run(
    "brd_ops",
    "wf_daily",
    "local",
    0,
    JSON.stringify(workflow),
    1_000,
  );
  db.prepare(`INSERT INTO job_switches (board_id, workflow_id, owner_id, enabled, checked_at) VALUES (?, ?, ?, 1, ?)`).run(
    "brd_ops",
    "wf_daily",
    "local",
    2_000,
  );
  db.prepare(
    `INSERT INTO job_runs (id, owner_id, board_id, workflow_id, agent_id, name, state, reason, trigger, due_at, created_at, started_at, ended_at, workflow, progress)
     VALUES ('run_1', 'local', 'brd_ops', 'wf_daily', NULL, 'Daily SEO check', 'done', NULL, 'schedule', 1500, 1500, 1500, 1600, ?, ?)`,
  ).run(
    JSON.stringify(workflow),
    JSON.stringify({ stepId: null, sessionId: null, sessionIds: [], pass: 1, steps: 0, reports: [], questionId: null, code: null, result: null }),
  );
  store.close();
  return file;
}

describe("jobs kept on whiteboards, when Catervas starts", () => {
  it("become jobs of their own, keeping their id, steps, schedule, switch and runs, and their whiteboard goes", () => {
    const file = oldDatabase();
    const store = new Store(file);
    const job = store.getJob("wf_daily");
    expect(job).toMatchObject({ id: "wf_daily", groupId: "grp_ops", enabled: true, checkedAt: 2_000, effort: "low" });
    expect(job!.workflow.name).toBe("Daily SEO check");
    expect(job!.workflow.runnerId).toBe("ag_runner");
    expect(job!.workflow.steps.find((step) => step.kind === "wake")?.schedule).toEqual({ days: [1, 2, 3, 4, 5], time: "10:00" });
    expect(job!.workflow.steps.map((step) => step.id)).toEqual(workflow.steps.map((step) => step.id));
    // The workflow became a job first, so its whiteboard could go with no job lost.
    expect((store as unknown as { db: Database.Database }).db.prepare(`SELECT COUNT(*) AS n FROM boards`).get()).toEqual({ n: 0 });
    expect(store.runsOfJob("wf_daily", 10).map((run) => run.id)).toEqual(["run_1"]);
    store.close();
    // The database as it was is kept beside it, before each change.
    expect(fs.existsSync(`${file}.before-own-jobs`)).toBe(true);
    expect(fs.existsSync(`${file}.before-sheets-left`)).toBe(true);
  });

  it("happens once", () => {
    const file = oldDatabase();
    new Store(file).close();
    const again = new Store(file);
    expect(again.listJobs().map((job) => job.id)).toEqual(["wf_daily"]);
    expect(again.runsOfJob("wf_daily", 10)).toHaveLength(1);
    again.close();
  });
});
