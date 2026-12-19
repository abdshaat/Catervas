import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { Store } from "../src/store.js";
import { tempHome } from "./helpers.js";

/*
 * Spreadsheets, whiteboards and folders left Catervas (owner, 18 December 2026, Artifacts phase 1), and the owner chose
 * that the ones people have are deleted with no export. When Catervas starts, they are deleted with what belongs only to
 * them. Pages and jobs stay; a job that was drawn on a whiteboard stays, drawn nowhere. The database is copied first.
 */

const homes: string[] = [];
afterEach(() => {
  for (const home of homes.splice(0)) fs.rmSync(home, { recursive: true, force: true });
});

const dbOf = (store: Store) => (store as unknown as { db: Database.Database }).db;
const count = (store: Store, table: string, where = "1") => (dbOf(store).prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).get() as { n: number }).n;

/** A database as Catervas left it before they left: a page, a spreadsheet in a folder, a whiteboard and a job drawn on it. */
function databaseWithThem(): string {
  const home = tempHome();
  homes.push(home);
  const file = path.join(home, "catervas.db");
  const store = new Store(file);
  store.saveGroup({ id: "grp_ops", ownerId: "local", name: "Ops", connectors: [], skills: [], github: null } as never);
  const db = dbOf(store);
  const item = db.prepare(
    `INSERT INTO workspace_items (id, owner_id, group_id, kind, name, content, revision, updated_by, created_at, updated_at, folder_id)
     VALUES (?, 'local', 'grp_ops', ?, ?, ?, 1, NULL, 1000, 1000, ?)`,
  );
  item.run("page_plan", "page", "Plan", "", null);
  db.prepare(`INSERT INTO pages (id, emoji, version) VALUES ('page_plan', NULL, 1)`).run();
  db.prepare(`INSERT INTO workspace_folders (id, owner_id, group_id, parent_id, name, created_at) VALUES ('fld_lists', 'local', 'grp_ops', NULL, 'Lists', 1000)`).run();
  item.run("sht_leads", "spreadsheet", "Leads", JSON.stringify({ tables: [] }), "fld_lists");
  db.prepare(`INSERT INTO item_people (item_id, person_id, name) VALUES ('sht_leads', 'local', 'Owner')`).run();
  db.prepare(`INSERT INTO page_links (page_id, target_id, position) VALUES ('page_plan', 'sht_leads', 0)`).run();
  const activity = db
    .prepare(`INSERT INTO workspace_activity (group_id, agent_id, agent_name, at, kind, what, item_id) VALUES ('grp_ops', 'ag_1', 'Cato', 1000, 'item', 'changed', 'sht_leads')`)
    .run();
  db.prepare(`INSERT INTO workspace_activity_versions (activity_id, group_id, version_before) VALUES (?, 'grp_ops', 1)`).run(activity.lastInsertRowid);
  db.prepare(`INSERT INTO boards (id, owner_id, group_id, agent_id, doc, version, updated_at) VALUES ('brd_ops', 'local', 'grp_ops', NULL, '{}', 1, 1000)`).run();
  db.prepare(
    `INSERT INTO jobs (id, owner_id, group_id, agent_id, spec, effort, enabled, checked_at, version, created_at, updated_at)
     VALUES ('job_daily', 'local', 'grp_ops', NULL, '{}', 'low', 1, NULL, 1, 1000, 1000)`,
  ).run();
  db.prepare(`INSERT INTO job_drawings (job_id, board_id, position) VALUES ('job_daily', 'brd_ops', 0)`).run();
  store.close();
  return file;
}

describe("spreadsheets, whiteboards and folders, when Catervas starts", () => {
  it("are deleted with what belongs only to them, and pages and jobs stay", () => {
    const file = databaseWithThem();
    const store = new Store(file);
    expect(count(store, "workspace_items", "kind = 'spreadsheet'")).toBe(0);
    expect(count(store, "workspace_folders")).toBe(0);
    expect(count(store, "boards")).toBe(0);
    expect(count(store, "item_people")).toBe(0);
    expect(count(store, "page_links")).toBe(0);
    expect(count(store, "workspace_activity")).toBe(0);
    expect(count(store, "workspace_activity_versions")).toBe(0);
    expect(count(store, "workspace_items", "folder_id IS NOT NULL")).toBe(0);
    // The page and the job stay; the job's drawing goes with its whiteboard.
    expect(count(store, "workspace_items", "id = 'page_plan'")).toBe(1);
    expect(count(store, "jobs", "id = 'job_daily'")).toBe(1);
    expect(count(store, "job_drawings")).toBe(0);
    store.close();
    // The database as it was is kept beside it.
    expect(fs.existsSync(`${file}.before-sheets-left`)).toBe(true);
  });

  it("happens once, and copies nothing when nothing is left", () => {
    const file = databaseWithThem();
    new Store(file).close();
    fs.rmSync(`${file}.before-sheets-left`);
    const again = new Store(file);
    expect(count(again, "workspace_items", "id = 'page_plan'")).toBe(1);
    expect(count(again, "jobs")).toBe(1);
    again.close();
    expect(fs.readdirSync(path.dirname(file)).filter((name) => name.includes("before-sheets-left"))).toEqual([]);
  });

  it("keeps a whiteboard that still holds a workflow not yet turned into a job", () => {
    const home = tempHome();
    homes.push(home);
    const store = new Store(path.join(home, "catervas.db"));
    store.saveGroup({ id: "grp_ops", ownerId: "local", name: "Ops", connectors: [], skills: [], github: null } as never);
    const db = dbOf(store);
    db.prepare(`INSERT INTO boards (id, owner_id, group_id, agent_id, doc, version, updated_at) VALUES ('brd_old', 'local', 'grp_ops', NULL, '{}', 1, 1000)`).run();
    db.prepare(`INSERT INTO boards (id, owner_id, group_id, agent_id, doc, version, updated_at) VALUES ('brd_empty', 'local', 'grp_ops', NULL, '{}', 1, 1000)`).run();
    db.prepare(`INSERT INTO workflows (board_id, id, owner_id, position, spec, updated_at) VALUES ('brd_old', 'wf_1', 'local', 0, '{}', 1000)`).run();
    expect(store.workspaces.removeSheetsWhiteboardsFolders(null)).toEqual({ spreadsheets: 0, whiteboards: 1, folders: 0, copy: null });
    expect(db.prepare(`SELECT id FROM boards`).all()).toEqual([{ id: "brd_old" }]);
    store.close();
  });
});
