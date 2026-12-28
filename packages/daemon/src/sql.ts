import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

/**
 * The database the store keeps its rows in, as the few things the store asks of it: run a statement, read
 * rows, and do several changes as one. Everything here is synchronous, so that the store's methods keep their
 * shape whichever database is behind it.
 *
 * On a person's own machine it is a SQLite file opened with `better-sqlite3` ({@link openSqliteFile}). The
 * cloud host of the hosting plan gives the store a Durable Object's own SQLite through the same interface.
 * Nothing outside this file names `better-sqlite3` for the store's sake.
 */
export interface SqlDatabase {
  /** Ready a statement to be run, once or many times. */
  prepare(sql: string): SqlStatement;
  /** Run one or more statements that take no values and give back no rows, such as a change to the layout. */
  exec(sql: string): void;
  /**
   * Do `work` as one change: all of it, or, when it throws, none of it. A transaction begun inside another
   * becomes part of it, and only the part inside is undone when that part throws and the error is caught.
   */
  transaction<T>(work: () => T): T;
  /** The number of the last change to the database's layout that this database has had, 0 when none. */
  layoutVersion(): number;
  /** Record that the database has had the change to its layout numbered `version`. */
  setLayoutVersion(version: number): void;
  close(): void;
}

/** A value a statement can be given, or give back in a row. */
export type SqlValue = string | number | bigint | Uint8Array | null;

export interface SqlRunResult {
  /** How many rows the statement inserted, changed or deleted. */
  changes: number;
  /** The row id of the last row inserted. */
  lastInsertRowid: number | bigint;
}

export interface SqlStatement {
  /** Run it for what it changes. */
  run(...values: SqlValue[]): SqlRunResult;
  /** Its first row, or `undefined` when there is none. */
  get(...values: SqlValue[]): unknown;
  /** All its rows. */
  all(...values: SqlValue[]): unknown[];
}

/** The size of the journal at which SQLite writes it into the database: 32 MB. */
const JOURNAL_PAGES = 8000;

/** How many prepared statements a database keeps for use again. */
const STATEMENTS = 2000;

/** Free room in a database from before 22 December 2026 that makes it worth writing it anew. */
const COMPACT_FROM = 50_000_000;
/** Above this size of what is left, writing it anew would hold up the start of Catervas for too long. */
const COMPACT_TO = 6_000_000_000;

/** How much room the next start gives back to the disk by writing the database anew, or 0 when it will not. */
function compacts(db: Database.Database, file: string): number {
  if (db.pragma("auto_vacuum", { simple: true }) !== 0) return 0;
  const page = db.pragma("page_size", { simple: true }) as number;
  const free = (db.pragma("freelist_count", { simple: true }) as number) * page;
  const left = (db.pragma("page_count", { simple: true }) as number) * page - free;
  const disk = fs.statfsSync(path.dirname(file));
  // SQLite writes the new one beside the old one, and then over it by way of its journal.
  return free < COMPACT_FROM || left > COMPACT_TO || disk.bavail * disk.bsize < left * 2 + 1_000_000_000 ? 0 : free;
}

/** The same for a database that Catervas uses now. */
export function compactsAtStart(file: string): number {
  const db = new Database(file, { readonly: true });
  try {
    return compacts(db, file);
  } finally {
    db.close();
  }
}

/**
 * Give the free room of a database back to the disk, by writing it anew without that room. SQLite keeps the room of
 * deleted rows for later ones, so without this the file never gets smaller. Nobody can use the database meanwhile, so
 * it runs only before Catervas opens it, and only one time: after that the room goes back in small steps.
 */
export function compactDatabase(file: string): void {
  if (!fs.existsSync(file) || fs.statSync(file).size < COMPACT_FROM) return;
  const db = new Database(file);
  try {
    const free = compacts(db, file);
    if (free === 0) return;
    console.log(`Catervas gives ${Math.round(free / 1_000_000)} MB of its database back to the disk. This start takes a little longer.`);
    db.pragma("auto_vacuum = INCREMENTAL");
    db.exec("VACUUM");
    db.pragma("wal_checkpoint(TRUNCATE)");
  } catch (error) {
    // The database is as it was. The next start tries again.
    console.error(`The database could not be made smaller: ${(error as Error).message}`);
  } finally {
    db.close();
  }
}

/** A SQLite file on this machine, with its journal kept beside it and foreign keys checked. */
export function openSqliteFile(file: string): SqlDatabase {
  const db = new Database(file);
  // A new database can give the room of deleted rows back to the disk in small steps (giveBackRoom). An older one
  // learns it when it is written anew (compactDatabase). This has to come before the first table.
  if ((db.pragma("page_count", { simple: true }) as number) === 0) db.pragma("auto_vacuum = INCREMENTAL");
  db.pragma("journal_mode = WAL");
  // SQLite writes the journal into the database, and waits for the disk, each time the journal has this many pages.
  // At its own 1000 pages that took most of the time of saving events, because each event changes pages in four places.
  db.pragma(`wal_autocheckpoint = ${JOURNAL_PAGES}`);
  db.pragma("foreign_keys = ON");
  // The words of a deleted thread go from the file at once. Without this they stay in its free pages until something
  // else needs the room. Measured on 60,000 rows (27 December 2026): the deletion takes no longer.
  db.pragma("secure_delete = ON");
  // Each statement is prepared once and kept (scaling step 5, 4 December 2026). Preparing one parses and plans its
  // SQL, and the same few hundred statements run for every event sent to every open dashboard. A statement is shared
  // safely, because this interface only runs it at once (run, get, all) and never changes how it answers. The
  // oldest is let go past STATEMENTS, for SQL built with a varying number of values.
  const kept = new Map<string, Database.Statement>();
  const prepare = (sql: string): Database.Statement => {
    const found = kept.get(sql);
    if (found) return found;
    const made = db.prepare(sql);
    if (kept.size >= STATEMENTS) kept.delete(kept.keys().next().value!);
    kept.set(sql, made);
    return made;
  };
  return {
    prepare,
    exec: (sql) => {
      db.exec(sql);
    },
    transaction: (work) => db.transaction(work)(),
    layoutVersion: () => db.pragma("user_version", { simple: true }) as number,
    setLayoutVersion: (version) => {
      if (!Number.isInteger(version) || version < 0) throw new Error(`A layout version is a whole number, not ${version}.`);
      db.pragma(`user_version = ${version}`);
    },
    close: () => {
      db.close();
    },
  };
}
