import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { Workflow, type BoardDoc } from "@catervas/core";
import { Store } from "../src/store.js";
import { tempHome } from "./helpers.js";

let home: string | null = null;

afterEach(() => {
  if (home) fs.rmSync(home, { recursive: true, force: true });
  home = null;
});

/** A board with a note and a small workflow on it, so a save writes to both tables. */
const doc: BoardDoc = {
  items: [{ id: "n1", kind: "note", x: 0, y: 0, width: 200, height: 120, text: "Plan", tone: "plain" }],
  arrows: [],
  workflows: [
    Workflow.parse({
      id: "w1",
      name: "Morning check",
      x: 600,
      y: 0,
      width: 400,
      height: 300,
      runnerId: null,
      steps: [
        { id: "w1-wake", kind: "wake", x: 20, y: 20, width: 160, height: 60, title: "", instructions: "", allowChanges: false, agentId: null, schedule: { days: [1], time: "07:00" } },
        { id: "w1-end", kind: "end", x: 20, y: 120, width: 160, height: 60, title: "", instructions: "", allowChanges: false, agentId: null },
      ],
      links: [{ id: "w1-l1", from: "w1-wake", to: "w1-end", exit: "next" }],
    }),
  ],
};

/**
 * The database of someone who ran the workspace documents change while it was
 * on main: its step 7 made a documents table, then the whiteboards change
 * reused step 7, so the whiteboards table was never made.
 */
function brokenDatabase(file: string): void {
  const fresh = new Store(file);
  fresh.close();
  const db = new Database(file);
  db.exec(`DROP TABLE workflows; DROP TABLE boards;`);
  // Made by a step after these, which such a database had not had yet.
  db.exec(`ALTER TABLE agents DROP COLUMN mode_chosen_at;`);
  db.exec(`ALTER TABLE groups DROP COLUMN position;`);
  db.exec(`ALTER TABLE agents DROP COLUMN seq_floor;`);
  db.exec(`ALTER TABLE sessions DROP COLUMN remote;`);
  // The documents table as that step 7 made it. Documents came back later as a
  // step of their own, which must leave this table and its index alone.
  db.exec(`DROP TABLE workspace_items;`);
  db.exec(`CREATE TABLE workspace_items (
     id TEXT PRIMARY KEY, owner_id TEXT NOT NULL,
     group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
     kind TEXT NOT NULL, name TEXT NOT NULL, content TEXT NOT NULL, revision INTEGER NOT NULL,
     updated_by TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
   );
   CREATE INDEX workspace_items_group ON workspace_items(group_id, name);`);
  db.exec(`CREATE TABLE workflows (
     board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
     id TEXT NOT NULL,
     owner_id TEXT NOT NULL,
     position INTEGER NOT NULL,
     spec TEXT NOT NULL,
     updated_at INTEGER NOT NULL,
     PRIMARY KEY (board_id, id)
   );`);
  db.prepare(`INSERT INTO groups (id, owner_id, name, spec, created_at) VALUES (?, ?, ?, ?, ?)`).run(
    "grp_1", "owner", "Abwabi", "{}", Date.now(),
  );
  db.pragma("user_version = 8");
  db.close();
}

describe("the database layout", () => {
  it("makes the whiteboards table on a database that skipped it", () => {
    home = tempHome();
    const file = path.join(home, "catervas.db");
    brokenDatabase(file);

    const store = new Store(file);
    // The steps make the table and give the workspace the board it had. Whiteboards then left Catervas (owner,
    // 18 December 2026), so the same start deletes it, and the table stays, empty.
    const db = (store as unknown as { db: Database.Database }).db;
    expect(db.prepare(`SELECT COUNT(*) AS n FROM boards`).get()).toEqual({ n: 0 });
    expect(store.listBoards("grp_1")).toEqual([]);
    store.close();
  });

  it("gives each workspace of an older database the whiteboard it had, and only that", () => {
    home = tempHome();
    const file = path.join(home, "catervas.db");
    const fresh = new Store(file);
    fresh.close();
    // Turn it back into a database from before workspaces could have several
    // whiteboards: the boards table without names, with nine steps done.
    const db = new Database(file);
    db.exec(`DROP TABLE workflows; DROP TABLE boards;`);
    db.exec(`ALTER TABLE agents DROP COLUMN mode_chosen_at;`);
    db.exec(`ALTER TABLE groups DROP COLUMN position;`);
    db.exec(`ALTER TABLE agents DROP COLUMN seq_floor;`);
    db.exec(`ALTER TABLE sessions DROP COLUMN remote;`);
    // Folders came in a later step too.
    db.exec(`ALTER TABLE workspace_items DROP COLUMN folder_id; DROP TABLE workspace_folders;`);
    db.exec(`CREATE TABLE boards (
       id TEXT PRIMARY KEY, owner_id TEXT NOT NULL,
       group_id TEXT REFERENCES groups(id) ON DELETE CASCADE,
       agent_id TEXT REFERENCES agents(id) ON DELETE CASCADE,
       doc TEXT NOT NULL, version INTEGER NOT NULL, updated_at INTEGER NOT NULL,
       CHECK ((group_id IS NULL) <> (agent_id IS NULL)));`);
    db.exec(`CREATE TABLE workflows (
       board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
       id TEXT NOT NULL, owner_id TEXT NOT NULL, position INTEGER NOT NULL,
       spec TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (board_id, id));`);
    const group = db.prepare(`INSERT INTO groups (id, owner_id, name, spec, created_at) VALUES (?, 'owner', ?, ?, 1)`);
    group.run("grp_plain", "Never drawn on", "{}");
    group.run("grp_drawn", "Drawn on", JSON.stringify({ whiteboard: true }));
    group.run("grp_off", "Switched off", JSON.stringify({ whiteboard: false }));
    group.run("grp_off_drawn", "Switched off with a drawing", JSON.stringify({ whiteboard: false }));
    const board = db.prepare(
      `INSERT INTO boards (id, owner_id, group_id, agent_id, doc, version, updated_at) VALUES (?, 'owner', ?, NULL, ?, 3, 5)`,
    );
    const drawing = JSON.stringify({ items: doc.items, arrows: [] });
    board.run("workspace:grp_drawn", "grp_drawn", drawing);
    board.run("workspace:grp_off_drawn", "grp_off_drawn", drawing);
    db.prepare(`INSERT INTO workflows VALUES ('workspace:grp_drawn', 'w1', 'owner', 0, ?, 5)`).run(JSON.stringify(doc.workflows[0]));
    db.pragma("user_version = 9");
    db.close();

    const store = new Store(file);
    // The steps still run on such a database. Whiteboards then left Catervas (owner, 18 December 2026): the
    // workflow on a board becomes a job of its own first, and then every board goes, so no job is lost.
    for (const groupId of ["grp_plain", "grp_drawn", "grp_off", "grp_off_drawn"]) expect(store.listBoards(groupId)).toEqual([]);
    expect(store.getJob("w1")).toMatchObject({ id: "w1", groupId: "grp_drawn", drawing: null });
    store.close();

    // Nothing comes back when Catervas starts again.
    const reopened = new Store(file);
    expect(reopened.listBoards("grp_plain")).toEqual([]);
    expect(reopened.getJob("w1")).not.toBeNull();
    reopened.close();
  });

  it("still opens a new database and keeps boards on it", () => {
    home = tempHome();
    const file = path.join(home, "catervas.db");
    const store = new Store(file);
    expect(store.getBoard({ kind: "agent", id: "nobody" })).toBeNull();
    store.close();
    const db = new Database(file, { readonly: true });
    const tables = db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all() as { name: string }[];
    expect(tables.map((t) => t.name)).toEqual(expect.arrayContaining(["boards", "workflows"]));
    db.close();
  });
});
