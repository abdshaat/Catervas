import { env, runInDurableObject } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { STAND_IN_HEADER } from "../../daemon/src/sockets.js";
import type { SqlDatabase } from "../../daemon/src/sql.js";
import { DESIGNS_LEFT_STEP, Store } from "../../daemon/src/store.js";

/*
 * Slides and creatives left Catervas (owner, 13 December 2026: "Remove them completely"). In the cloud, the same step
 * of the database's layout as on a computer deletes every design a workspace's object keeps, with what belongs only
 * to it, and makes no file of it. Pages stay, and so do the rows of spreadsheets kept from before.
 */

const worker = (exports as unknown as { default: Fetcher }).default;
const stubOf = (groupId: string) => env.WORKSPACES.get(env.WORKSPACES.idFromName(groupId));

async function call(method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> {
  const response = await worker.fetch(`https://catervas.test${path}`, {
    method,
    headers: { [STAND_IN_HEADER]: "ada", ...(body !== undefined && { "content-type": "application/json" }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return { status: response.status, body: text === "" ? undefined : JSON.parse(text) };
}

type Inside = { workspace: { store: unknown } };
const dbOf = (instance: unknown) => ((instance as Inside).workspace.store as { db: SqlDatabase }).db;
const count = (db: SqlDatabase, sql: string) => (db.prepare(sql).get() as { n: number }).n;

describe("designs in the cloud, after slides and creatives left", () => {
  it("are deleted by the step of the database's layout, no file is made, and pages and old spreadsheet rows stay", async () => {
    const groupId = (await call("POST", "/api/groups", { name: "Old slides" })).body.id as string;
    const page = (await call("POST", `/api/groups/${groupId}/items`, { kind: "page", name: "Plan" })).body as { id: string };
    const sheet = { id: "sht_costs" };
    expect(page.id).toBeTruthy();
    await runInDurableObject(stubOf(groupId), async (instance) => {
      const db = dbOf(instance);
      // A spreadsheet as Catervas kept them before spreadsheets left it.
      db.prepare(
        `INSERT INTO workspace_items (id, owner_id, group_id, folder_id, kind, name, content, revision, updated_by, created_at, updated_at)
         VALUES (?, 'owner', ?, NULL, 'spreadsheet', 'Costs', '{"kind":"tables","tables":[]}', 1, NULL, 1, 1)`,
      ).run(sheet.id, groupId);
      const itemsBefore = count(db, `SELECT COUNT(*) AS n FROM workspace_items`);
      const asBefore = () => {
        const keep = db.prepare(
          `INSERT INTO workspace_items (id, owner_id, group_id, folder_id, kind, name, content, revision, updated_by, created_at, updated_at)
           VALUES (?, 'owner', ?, NULL, 'design', ?, '{}', 1, NULL, 1, 1)`,
        );
        keep.run("dsn_launch", groupId, "Launch deck");
        keep.run("dsn_summer", groupId, "Summer post");
        db.prepare(`INSERT INTO item_people (item_id, person_id, name) VALUES ('dsn_launch', 'p_ada', 'Ada')`).run();
        db.prepare(`INSERT INTO page_links (page_id, target_id, position) VALUES (?, 'dsn_launch', 0)`).run(page.id);
        db.setLayoutVersion(DESIGNS_LEFT_STEP);
      };
      asBefore();
      new Store(db);
      expect(count(db, `SELECT COUNT(*) AS n FROM workspace_items WHERE kind = 'design'`)).toBe(0);
      expect(count(db, `SELECT COUNT(*) AS n FROM item_people WHERE item_id LIKE 'dsn_%'`)).toBe(0);
      expect(count(db, `SELECT COUNT(*) AS n FROM page_links WHERE target_id LIKE 'dsn_%'`)).toBe(0);
      expect(count(db, `SELECT COUNT(*) AS n FROM workspace_files`)).toBe(0);
      expect(count(db, `SELECT COUNT(*) AS n FROM workspace_items`)).toBe(itemsBefore);
      // The step is safe to run again.
      asBefore();
      new Store(db);
      expect(count(db, `SELECT COUNT(*) AS n FROM workspace_items WHERE kind = 'design'`)).toBe(0);
      expect(count(db, `SELECT COUNT(*) AS n FROM workspace_items`)).toBe(itemsBefore);
    });
    expect((await call("GET", `/api/items/${page.id}`)).status).toBe(200);
    // The spreadsheet's row stays in the database, and Catervas no longer gives it.
    expect((await call("GET", `/api/items/${sheet.id}`)).status).toBe(404);
    await runInDurableObject(stubOf(groupId), async (instance) => {
      expect(count(dbOf(instance), `SELECT COUNT(*) AS n FROM workspace_items WHERE id = '${sheet.id}'`)).toBe(1);
    });
  });
});
