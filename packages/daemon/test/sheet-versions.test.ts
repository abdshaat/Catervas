import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SheetData } from "@catervas/core";
import { WorkspaceItems } from "../src/items.js";
import { Store } from "../src/store.js";
import { tempHome } from "./helpers.js";

/** Of an earlier version of a sheet only what is different in the next one is kept, and every version still reads as it was. */

let home: string;
let file: string;
let store: Store;
let items: WorkspaceItems;

const open = () => {
  store = new Store(file);
  items = new WorkspaceItems(store);
};
beforeEach(() => {
  home = tempHome();
  file = path.join(home, "store.db");
  open();
  store.saveGroup({ id: "alpha", ownerId: "local", name: "alpha", connectors: [], skills: [], github: null } as never);
});
afterEach(() => {
  store.close();
  fs.rmSync(home, { recursive: true, force: true });
});

const rowsOf = (count: number) => Array.from({ length: count }, (_, index) => ({ id: `r${index}`, cells: { who: `Person ${index} 😀`, cost: index } }));
const table = (count: number) => ({
  columns: [
    { id: "who", name: "Who", type: "text" },
    { id: "cost", name: "Cost", type: "number" },
  ],
  rows: rowsOf(count),
});
/** What the database holds of each version. */
const stored = (id: string): { number: number; content: string }[] => {
  const db = new Database(file, { readonly: true });
  try {
    return db.prepare(`SELECT number, content FROM sheet_versions WHERE item_id = ? ORDER BY number`).all(id) as { number: number; content: string }[];
  } finally {
    db.close();
  }
};
const sizeOf = (id: string) => stored(id).reduce((sum, each) => sum + each.content.length, 0);

describe("the versions of a sheet", () => {
  it("take the room of what changed, not of the whole sheet each time", () => {
    const sheet = items.createSheet("alpha", "Costs", table(300), null);
    const whole = sizeOf(sheet.id);
    for (let edit = 1; edit <= 120; edit++) items.editSheet(sheet.id, edit, { rows: [{ id: `r${edit}`, cells: { cost: edit * 1000 } }] }, null);
    // Two whole ones on the way (50 and 100), the one of now, and 118 small changes. Without this it was 121 whole ones.
    expect(sizeOf(sheet.id)).toBeLessThan(whole * 5);
  });

  it("all read as they were, whatever changed, also after a restart", () => {
    const sheet = items.createSheet("alpha", "Costs", table(40), null);
    const was: { name: string; content: SheetData }[] = [{ name: "Costs", content: sheet.content }];
    const steps: ((revision: number) => { name: string; content: SheetData })[] = [
      (at) => items.editSheet(sheet.id, at, { rows: [{ id: "r3", cells: { who: "😁" } }] }, null),
      (at) => items.editSheet(sheet.id, at, { rows: [{ id: "r3", cells: { who: "😂" } }] }, null),
      (at) => items.editSheet(sheet.id, at, { rows: [{ id: "r3", cells: { who: `{"at":1} "\\ \n` } }] }, null),
      (at) => items.editSheet(sheet.id, at, { removeRows: ["r0", "r39"] }, null),
      (at) => items.editSheet(sheet.id, at, { rows: [{ id: "new", cells: { who: "Last" } }], columns: [{ id: "ok", name: "Ok", type: "checkbox" }] }, null),
      () => items.renameSheet(sheet.id, `Totals ${was.length}`),
      (at) => items.editSheet(sheet.id, at, { columnOrder: ["ok", "cost", "who"] }, null),
      (at) => items.editSheet(sheet.id, at, { rowOrder: items.readSheet(sheet.id).content.rows.map((row) => row.id).reverse() }, null),
      (at) => items.restoreSheet(sheet.id, 2, at, null),
      (at) => items.editSheet(sheet.id, at, { removeColumns: ["cost"] }, null),
      (at) => items.restoreSheet(sheet.id, 1, at, null),
    ];
    for (let round = 0; was.length < 125; round++) {
      const after = steps[round % steps.length]!(was.length);
      was.push({ name: after.name, content: after.content });
    }
    const check = () => was.forEach(({ name, content }, index) => expect(items.readSheet(sheet.id, "alpha", index + 1), `version ${index + 1}`).toMatchObject({ name, content }));
    check();
    store.close();
    open();
    check();
    expect(items.sheetVersions(sheet.id)).toHaveLength(125);
  });

  it("keep the one of now whole, so an earlier Catervas opens the sheet too, and goes on from there", () => {
    const sheet = items.createSheet("alpha", "Costs", table(50), null);
    const second = items.editSheet(sheet.id, 1, { rows: [{ id: "r1", cells: { cost: 7 } }] }, null);
    const third = items.editSheet(sheet.id, 2, { rows: [{ id: "r2", cells: { cost: 8 } }] }, null);
    expect(JSON.parse(stored(sheet.id).at(-1)!.content)).toEqual(third.content);
    // It reads a version with JSON.parse. That must refuse, or a restore there stores something that is no sheet.
    expect(() => JSON.parse(stored(sheet.id)[0]!.content)).toThrow();
    // The earlier Catervas stores its versions whole and touches none before.
    store.close();
    const db = new Database(file);
    db.prepare(`INSERT INTO sheet_versions SELECT item_id, 4, name, replace(content, 'Person 4 ', 'Someone '), made_at, made_by FROM sheet_versions WHERE number = 3`).run();
    db.prepare(`UPDATE workspace_items SET revision = 4 WHERE id = ?`).run(sheet.id);
    db.close();
    open();
    const fifth = items.editSheet(sheet.id, 4, { rows: [{ id: "r5", cells: { cost: 9 } }] }, null);
    expect(fifth.content.rows[4]!.cells.who).toBe("Someone 😀");
    expect([1, 2, 3, 5].map((version) => items.readSheet(sheet.id, "alpha", version).content)).toEqual([sheet.content, second.content, third.content, fifth.content]);
    expect(items.readSheet(sheet.id, "alpha", 4).content.rows[5]!.cells.cost).toBe(5);
  });

  it("keep a version whole when little of it is the same in the next one", () => {
    const sheet = items.createSheet("alpha", "Costs", table(50), null);
    items.editSheet(sheet.id, 1, { rows: rowsOf(50).map(({ id }) => ({ id, cells: { who: "x", cost: 1 } })) }, null);
    expect(JSON.parse(stored(sheet.id)[0]!.content)).toEqual(sheet.content);
  });
});
