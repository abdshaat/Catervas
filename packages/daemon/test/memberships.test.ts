import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { afterAll, describe, expect, it } from "vitest";
import { GroupSpec } from "@catervas/core";
import { PEOPLE_STEP, Store } from "../src/store.js";
import { tempHome } from "./helpers.js";

/*
 * Catervas is for one person. An earlier release showed a workspace only to its members, and an update can go back to
 * that release, so each workspace still gets the row that makes the one owner its Owner.
 */

const homes: string[] = [];
afterAll(() => {
  for (const home of homes) fs.rmSync(home, { recursive: true, force: true });
});
const database = () => {
  const home = tempHome();
  homes.push(home);
  return path.join(home, "catervas.db");
};

const group = (id: string, name: string) => GroupSpec.parse({ id, ownerId: "owner", name, connectors: [], skills: [], github: null });

/** The members of every workspace, as the database holds them. */
function memberships(file: string): unknown[] {
  const db = new Database(file, { readonly: true });
  const rows = db.prepare(`SELECT group_id, person_id, role FROM memberships ORDER BY group_id`).all();
  db.close();
  return rows;
}

describe("the owner's place in each workspace", () => {
  it("is written for every workspace in a home made by the build before people", () => {
    const file = database();
    // A database as that build left it: no people tables, and two workspaces.
    new Store(file).close();
    const db = new Database(file);
    const version = db.pragma("user_version", { simple: true }) as number;
    // Every step after the one that made the people tables makes tables only if they are missing, so they may stay.
    db.exec(`DROP TABLE invitations; DROP TABLE memberships; DROP TABLE people;`);
    expect(PEOPLE_STEP).toBeGreaterThan(0);
    expect(version).toBeGreaterThan(PEOPLE_STEP);
    db.pragma(`user_version = ${PEOPLE_STEP}`);
    const insert = db.prepare(`INSERT INTO groups (id, owner_id, name, spec, created_at) VALUES (?, ?, ?, ?, ?)`);
    insert.run("grp_a", "owner", "Alpha", JSON.stringify(group("grp_a", "Alpha")), 10);
    // Early builds wrote the one owner as "local".
    insert.run("grp_b", "local", "Beta", JSON.stringify({ ...group("grp_b", "Beta"), ownerId: "local" }), 20);
    db.close();

    const store = new Store(file);
    // A workspace made later by an owner written the early way is the one owner's too.
    store.account.saveGroup({ ...group("grp_c", "Gamma"), ownerId: "local" });
    // The workspaces themselves are as they were.
    expect(store.account.listGroups().map((each) => each.spec.name)).toEqual(["Alpha", "Beta", "Gamma"]);
    store.close();
    expect(memberships(file)).toEqual(["grp_a", "grp_b", "grp_c"].map((group_id) => ({ group_id, person_id: "owner", role: "owner" })));
  });

  it("is written once for a new workspace, and goes with the workspace", () => {
    const file = database();
    const store = new Store(file);
    store.account.saveGroup(group("grp_new", "New"));
    // Saving it again, changed, adds nobody.
    store.account.saveGroup(group("grp_new", "Renamed"));
    expect(memberships(file)).toEqual([{ group_id: "grp_new", person_id: "owner", role: "owner" }]);
    store.account.deleteGroup("grp_new");
    expect(memberships(file)).toEqual([]);
    store.close();
  });
});
