import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openSqliteFile, type SqlDatabase } from "../src/sql.js";
import { Store } from "../src/store.js";
import { tempHome } from "./helpers.js";

let home: string | null = null;

afterEach(() => {
  if (home) fs.rmSync(home, { recursive: true, force: true });
  home = null;
});

/** A database that passes everything to a SQLite file and writes down each statement it is given. */
function recording(file: string): { db: SqlDatabase; seen: string[] } {
  const inner = openSqliteFile(file);
  const seen: string[] = [];
  const db: SqlDatabase = {
    prepare: (sql) => {
      seen.push(sql);
      return inner.prepare(sql);
    },
    exec: (sql) => {
      seen.push(sql);
      inner.exec(sql);
    },
    transaction: (work) => inner.transaction(work),
    layoutVersion: () => inner.layoutVersion(),
    setLayoutVersion: (version) => inner.setLayoutVersion(version),
    close: () => inner.close(),
  };
  return { db, seen };
}

describe("the database behind the store", () => {
  it("leaves no word of a deleted row in the file once its journal is empty", () => {
    home = tempHome();
    const file = path.join(home, "deleted.db");
    const db = openSqliteFile(file);
    db.exec("CREATE TABLE notes (id INTEGER PRIMARY KEY, words TEXT)");
    for (let id = 1; id <= 200; id++) db.prepare("INSERT INTO notes (id, words) VALUES (?, ?)").run(id, `secret-words ${"x".repeat(300)}`);
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    expect(fs.readFileSync(file).includes("secret-words")).toBe(true);
    db.prepare("DELETE FROM notes").run();
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    expect(fs.readFileSync(file).includes("secret-words")).toBe(false);
    db.close();
  });

  it("does all of a transaction or none of it, and undoes only the inner part when that part fails", () => {
    home = tempHome();
    const db = openSqliteFile(path.join(home, "t.db"));
    db.exec(`CREATE TABLE notes (text TEXT NOT NULL)`);
    const add = db.prepare(`INSERT INTO notes (text) VALUES (?)`);
    expect(() =>
      db.transaction(() => {
        add.run("first");
        throw new Error("stop");
      }),
    ).toThrow("stop");
    db.transaction(() => {
      add.run("kept");
      try {
        db.transaction(() => {
          add.run("undone");
          throw new Error("inner");
        });
      } catch {
        // The outer change carries on without the inner one.
      }
    });
    expect(db.prepare(`SELECT text FROM notes`).all()).toEqual([{ text: "kept" }]);
    expect(db.transaction(() => 7)).toBe(7);
    db.close();
  });

  it("remembers how far the layout has been changed", () => {
    home = tempHome();
    const file = path.join(home, "t.db");
    const db = openSqliteFile(file);
    expect(db.layoutVersion()).toBe(0);
    db.setLayoutVersion(3);
    db.close();
    const again = openSqliteFile(file);
    expect(again.layoutVersion()).toBe(3);
    expect(() => again.setLayoutVersion(1.5)).toThrow();
    again.close();
  });

  it("lets the store work on a database given to it, through that database alone", () => {
    home = tempHome();
    const { db, seen } = recording(path.join(home, "given.db"));
    const store = new Store(db);
    store.saveGroup({ id: "grp_ops", ownerId: "local", name: "Ops", connectors: [], skills: [], github: null } as never);
    expect(store.listGroups().map((group) => group.spec.name)).toEqual(["Ops"]);
    expect(seen.some((sql) => sql.includes("INSERT") && sql.includes("groups"))).toBe(true);
    store.close();
    // What it saved is in the file, where a store opened by its path finds it.
    const reopened = new Store(path.join(home, "given.db"));
    expect(reopened.listGroups().map((group) => group.spec.name)).toEqual(["Ops"]);
    reopened.close();
  });
});
