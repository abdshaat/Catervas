import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { afterAll, describe, expect, it } from "vitest";
import { DB_NAME } from "@catervas/core";
import type { GroupView } from "../src/index.js";
import type { WorkspaceItem } from "../src/items.js";
import { DESIGNS_LEFT_STEP } from "../src/store.js";
import { Client, boot, tempHome, oldSpreadsheet, restoreBoardTables } from "./helpers.js";

/*
 * Slides and creatives left Catervas (owner, 13 December 2026: "Remove them completely"). A step of the database's
 * layout deletes every design, with what belongs only to it, and makes no file of it. Pages and spreadsheets stay.
 */

const homes: string[] = [];
afterAll(() => {
  for (const home of homes) fs.rmSync(home, { recursive: true, force: true });
});

/** Put a home back to just before the step that deleted the designs, with two designs in this workspace. */
function asBeforeDesignsLeft(home: string, groupId: string, pageId: string): void {
  const db = new Database(path.join(home, DB_NAME));
  const keep = db.prepare(
    `INSERT INTO workspace_items (id, owner_id, group_id, folder_id, kind, name, content, revision, updated_by, created_at, updated_at)
     VALUES (?, 'owner', ?, NULL, 'design', ?, '{"size":{"w":1920,"h":1080},"pages":[]}', 1, NULL, 1, 1)`,
  );
  keep.run("dsn_launch", groupId, "Launch deck");
  keep.run("dsn_summer", groupId, "Summer post");
  db.prepare(`INSERT INTO item_people (item_id, person_id, name) VALUES ('dsn_launch', 'p_ada', 'Ada')`).run();
  db.prepare(`INSERT INTO page_links (page_id, target_id, position) VALUES (?, 'dsn_launch', 0)`).run(pageId);
  db.prepare(
    `INSERT INTO workspace_activity (group_id, agent_id, agent_name, at, kind, what, service, account, item_id, link, session_id)
     VALUES (?, 'ag_old', 'Old agent', 1, 'design', 'Made the slides "Launch deck"', NULL, NULL, 'dsn_launch', NULL, NULL)`,
  ).run(groupId);
  // The daemon dropped the board's tables at its start; the old steps replayed here need them.
  restoreBoardTables(db);
  db.pragma(`user_version = ${DESIGNS_LEFT_STEP}`);
  db.close();
}

function count(home: string, sql: string): number {
  const db = new Database(path.join(home, DB_NAME), { readonly: true });
  const row = db.prepare(sql).get() as { n: number };
  db.close();
  return row.n;
}

describe("designs, after slides and creatives left", () => {
  it("are deleted with what belongs only to them, no file is made, and pages stay", async () => {
    const home = tempHome();
    homes.push(home);
    let client: Client = await boot(home);
    const group = await client.call<GroupView>("POST", "/api/groups", { name: "Old slides" });
    const page = await client.call<WorkspaceItem>("POST", `/api/groups/${group.id}/items`, { kind: "page", name: "Plan" });
    await client.call("PUT", `/api/items/${page.id}/content`, { content: { markdown: "First words.", blocks: null }, revision: page.revision });
    const sheet = oldSpreadsheet(client.daemon, group.id, "Costs");
    const versionsBefore = count(home, `SELECT COUNT(*) AS n FROM page_versions`);
    await client.daemon.close();

    asBeforeDesignsLeft(home, group.id, page.id);
    client = await boot(home);
    try {
      expect(count(home, `SELECT COUNT(*) AS n FROM workspace_items WHERE kind = 'design'`)).toBe(0);
      expect(count(home, `SELECT COUNT(*) AS n FROM item_people WHERE item_id LIKE 'dsn_%'`)).toBe(0);
      expect(count(home, `SELECT COUNT(*) AS n FROM page_links WHERE target_id LIKE 'dsn_%'`)).toBe(0);
      expect(count(home, `SELECT COUNT(*) AS n FROM workspace_activity WHERE item_id LIKE 'dsn_%'`)).toBe(0);
      // No PowerPoint file, or any other file, was made of them.
      expect(count(home, `SELECT COUNT(*) AS n FROM workspace_files`)).toBe(0);
      // The page and its versions are as they were. Spreadsheets left Catervas later (owner, 18 December 2026), so
      // the same start deletes the spreadsheet too.
      expect(count(home, `SELECT COUNT(*) AS n FROM workspace_items`)).toBe(1);
      expect(JSON.stringify(await client.call<WorkspaceItem>("GET", `/api/items/${page.id}`))).toContain("First words.");
      expect(count(home, `SELECT COUNT(*) AS n FROM workspace_items WHERE id = '${sheet.id}'`)).toBe(0);
      expect(count(home, `SELECT COUNT(*) AS n FROM page_versions`)).toBe(versionsBefore);
    } finally {
      await client.daemon.close();
    }

    // The step is safe to run again.
    asBeforeDesignsLeft(home, group.id, page.id);
    client = await boot(home);
    try {
      expect(count(home, `SELECT COUNT(*) AS n FROM workspace_items WHERE kind = 'design'`)).toBe(0);
      expect(count(home, `SELECT COUNT(*) AS n FROM workspace_items`)).toBe(1);
    } finally {
      await client.daemon.close();
    }
  });
});
