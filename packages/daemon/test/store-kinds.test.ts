import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { Store, TABLE_KINDS, type TableKind } from "../src/store.js";
import { openSqliteFile } from "../src/sql.js";
import { tempHome } from "./helpers.js";

const src = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src");

let home: string | null = null;

afterEach(() => {
  if (home) fs.rmSync(home, { recursive: true, force: true });
  home = null;
});

/** Each file that holds the store's statements, and the one kind of data it may touch. */
const FILES: [string, TableKind][] = [
  ["store-account.ts", "account"],
  ["store-workspace.ts", "workspace"],
  ["store-agent.ts", "agent"],
  ["page-store.ts", "workspace"],
  ["context/context-data.ts", "workspace"],
];

/** The statements written in a file: its template strings that read or write a table. The changes to the layout are left out. */
function statements(file: string): string[] {
  let text = fs.readFileSync(path.join(src, file), "utf8");
  const migrations = text.indexOf("const MIGRATIONS");
  if (migrations >= 0) text = text.slice(0, text.indexOf("const SCHEMA")) + text.slice(text.indexOf("\n];", migrations));
  return (text.match(/`(?:[^`\\]|\\.)*`/g) ?? []).filter((each) => tablesIn(each).length > 0);
}

function tablesIn(sql: string): string[] {
  const found = new Set<string>();
  // SQLite's own list of tables, sqlite_master, holds no data of any kind: the board's archive (board-left.ts) reads it.
  for (const match of sql.matchAll(/\b(?:FROM|JOIN|INTO|UPDATE(?: OR \w+)?)\s+([a-z_]+)\b/g)) if (!match[1]!.startsWith("sqlite_")) found.add(match[1]!);
  // A name a statement gives its own query with WITH, such as "up" in WITH RECURSIVE up(id, n) AS (...), is no table.
  for (const match of sql.matchAll(/\b(?:WITH(?: RECURSIVE)?|,)\s*([a-z_]+)\s*(?:\([^)]*\))?\s+AS\s*\(/g)) found.delete(match[1]!);
  return [...found];
}

describe("the store's three kinds of data", () => {
  it("names a kind for every table the database has, and no table it lacks", () => {
    home = tempHome();
    const file = path.join(home, "catervas.db");
    new Store(file).close();
    const db = openSqliteFile(file);
    const tables = (db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`).all() as { name: string }[]).map(
      (row) => row.name,
    );
    db.close();
    expect(tables.sort()).toEqual(Object.keys(TABLE_KINDS).sort());
  });

  it.each(FILES)("never reads or writes two kinds in one statement, in %s", (file, kind) => {
    const found = statements(file);
    expect(found.length).toBeGreaterThan(0);
    for (const sql of found) {
      const tables = tablesIn(sql);
      for (const table of tables) expect(TABLE_KINDS[table], `${table} in ${sql}`).toBeDefined();
      const kinds = new Set(tables.map((table) => TABLE_KINDS[table]));
      expect(kinds.size, sql).toBe(1);
      expect([...kinds][0], sql).toBe(kind);
    }
  });

  it("leaves every statement to the parts, apart from the changes to the layout", () => {
    expect(statements("store.ts")).toEqual([]);
  });

  it("answers each part's methods itself, as before", () => {
    home = tempHome();
    const store = new Store(path.join(home, "catervas.db"));
    store.saveGroup({ id: "grp_ops", ownerId: "local", name: "Ops", connectors: [], skills: [], github: null } as never);
    expect(store.listGroups()).toEqual(store.account.listGroups());
    expect(store.ownerIdOf({ groupId: "grp_ops" })).toBe("local");
    expect(() => store.ownerIdOf({ agentId: "ag_gone" })).toThrow("It has been deleted.");
    expect(store.listBoards("grp_ops")).toEqual(store.workspaces.listBoards("grp_ops"));
    expect(store.listAgents()).toEqual([]);
    store.close();
  });
});

it("retains the result of a browser action across restarts without repeating unfinished work", () => {
  home = tempHome();
  const file = path.join(home, "catervas.db");
  const store = new Store(file);
  try {
    expect(store.account.claimBrowserAction("device", "send", "identity")).toBe(true);
    expect(store.account.claimBrowserAction("device", "send", "different")).toBe(false);
    expect(store.account.claimBrowserAction("device", "second", "another")).toBe(true);
    store.account.finishBrowserAction("device", "send", 200, "thread");
  } finally { store.close(); }
  const again = new Store(file);
  try {
    expect(again.account.browserReceipt("device", "send")).toMatchObject({status:200, thread:"thread"});
    expect(again.account.browserReceipt("other", "send")).toBeUndefined();
    expect(again.account.claimBrowserAction("device", "second", "another")).toBe(false);
    expect(again.account.browserReceipt("device", "second")?.status).toBeNull();
  } finally { again.close(); }
});

it("commits browser work and the receipt together and permits one dispatch", () => {
  home = tempHome();
  const file = path.join(home, "catervas.db");
  const store = new Store(file);
  const work = JSON.stringify(["POST", "/api/agents/a/sessions/s/prompt", { text: "Hello" }]);
  try {
    expect(store.account.claimBrowserAction("one", "action", "first", work)).toBe(true);
    expect(store.account.claimBrowserAction("one", "action", "second", "different")).toBe(false);
  } finally {
    store.close();
  }
  const again = new Store(file);
  try {
    expect(again.account.browserReceipt("one", "action")).toMatchObject({ queued: 1, status: null, fingerprint: "first" });
    expect(again.account.takeBrowserAction("two", "action")).toBeNull();
    expect(again.account.takeBrowserAction("one", "action")).toBe(work);
    expect(again.account.takeBrowserAction("one", "action")).toBeNull();
    expect(again.account.browserReceipt("one", "action")).toMatchObject({ queued: 0, status: null });
  } finally {
    again.close();
  }
});
