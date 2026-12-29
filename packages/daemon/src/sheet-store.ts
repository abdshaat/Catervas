import { changeWhiteboard, type Whiteboard, changeSheet, makeSheet, type SheetData } from "@catervas/core";
import { CatervasError } from "./errors.js";
import type { SqlDatabase } from "./sql.js";
import type { ItemRecord } from "./store.js";

export type SheetItem = Snapshot<SheetData>;
export type WhiteboardItem = Snapshot<Whiteboard>;

export interface Snapshot<T> {
  id: string;
  name: string;
  revision: number;
  version: number;
  content: T;
}

export interface SheetVersion {
  number: number;
  madeAt: number;
  madeBy: string | null;
}

/** The shared rules reject bad user input before we write a version. */
export function sheetContent(data: unknown, previous?: SheetData): SheetData {
  try {
    return previous ? changeSheet(previous, data) : makeSheet(data);
  } catch (error) {
    throw new CatervasError(400, error instanceof Error ? error.message : "Check the sheet data.");
  }
}

/** One version in so many stays whole, so that an old version is quick to open. */
const WHOLE_EVERY = 50;
/** Texts are compared in parts of this length first, because that is much quicker than letter by letter. */
const PART = 4096;

/** An earlier version as what is different in the one after it: `add` in the place of the letters there from `at` to `end`. */
interface Step {
  at: number;
  end: number;
  add: string;
}
/**
 * How a stored step starts. A whole sheet starts with "{". An earlier Catervas cannot read this as a sheet, so it refuses
 * to open or restore that version. It never takes a step for a sheet.
 */
const STEP = "~";

/** How to get `before` from `after`: the common start and end are left out, and the middle is given. */
function stepBack(before: string, after: string): Step {
  const most = Math.min(before.length, after.length);
  let start = 0;
  while (start + PART <= most && before.slice(start, start + PART) === after.slice(start, start + PART)) start += PART;
  while (start < most && before[start] === after[start]) start++;
  const left = most - start;
  const [a, b] = [before.length, after.length];
  let same = 0;
  while (same + PART <= left && before.slice(a - same - PART, a - same) === after.slice(b - same - PART, b - same)) same += PART;
  while (same < left && before[a - same - 1] === after[b - same - 1]) same++;
  return { at: start, end: b - same, add: before.slice(start, a - same) };
}

/**
 * Keep the cells out of workspace lists. The artifact revision points to its current snapshot.
 *
 * The current version is always whole. When a new one comes, the one before it becomes what is different in the new one,
 * so a changed cell does not store the whole sheet again for good. An earlier Catervas can read the current version too,
 * and the versions that it stores, all whole, fit in here. Both writes are in the one transaction of the caller.
 */
export class SnapshotStore<T> {
  private readonly table: string;
  constructor(private readonly db: SqlDatabase, readonly kind: "sheet" | "whiteboard", readonly parse: (input: unknown, previous?: T) => T) {
    this.table = kind + "_versions";
  }

  save(record: ItemRecord, content: T): Snapshot<T> {
    const text = JSON.stringify(content);
    if (Buffer.byteLength(text) > 8 * 1024 * 1024) throw new CatervasError(413, `A ${this.kind} can hold up to 8 MB.`);
    const { id, revision, name, updatedAt, updatedBy } = record;
    const before = revision - 1;
    const earlier = before % WHOLE_EVERY === 0 ? undefined : this.row(id, before)?.content;
    if (earlier !== undefined && !earlier.startsWith(STEP)) {
      const step = STEP + JSON.stringify(stepBack(earlier, text));
      // Where nearly everything changed, a step would save nothing.
      if (step.length * 2 < earlier.length) this.db.prepare(`UPDATE ${this.table} SET content = ? WHERE item_id = ? AND number = ?`).run(step, id, before);
    }
    this.db
      .prepare(`INSERT INTO ${this.table} (item_id, number, name, content, made_at, made_by) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(id, revision, name, text, updatedAt, updatedBy);
    return { id, revision, version: revision, name, content };
  }

  read({ id, revision }: ItemRecord, version = revision): Snapshot<T> {
    if (!Number.isSafeInteger(version) || version < 1) throw new CatervasError(400, "Give a positive version number.");
    const row = this.row(id, version);
    if (!row) throw new CatervasError(404, `This ${this.kind} has no version ${version}.`);
    return { id, revision, version, name: row.name, content: JSON.parse(this.whole(id, version, row.content)) as T };
  }

  private row(id: string, version: number): { name: string; content: string } | undefined {
    return this.db.prepare(`SELECT name, content FROM ${this.table} WHERE item_id = ? AND number = ?`).get(id, version) as
      { name: string; content: string } | undefined;
  }

  /** The text of a version from what is stored of it: the next whole version, with each step back from there. */
  private whole(id: string, version: number, stored: string): string {
    if (!stored.startsWith(STEP)) return stored;
    const { at, end, add } = JSON.parse(stored.slice(STEP.length)) as Step;
    const next = this.whole(id, version + 1, this.row(id, version + 1)!.content);
    return next.slice(0, at) + add + next.slice(end);
  }

  versions(id: string): SheetVersion[] {
    return this.db
      .prepare(`SELECT number, made_at AS madeAt, made_by AS madeBy FROM ${this.table} WHERE item_id = ? ORDER BY number DESC`)
      .all(id) as SheetVersion[];
  }
}

export function sheetSearchText({ columns, rows }: SheetData): string {
  return [columns.map((column) => column.name).join(" | "), ...rows.map((row) => Object.values(row.cells).join(" | "))].join("\n");
}

export class SheetStore extends SnapshotStore<SheetData> {
  constructor(db: SqlDatabase) { super(db, "sheet", sheetContent); }
}

export class WhiteboardStore extends SnapshotStore<Whiteboard> {
  constructor(db: SqlDatabase) {
    super(db, "whiteboard", (input, previous) => {
      try {
        return changeWhiteboard(input, previous);
      } catch (error) {
        throw new CatervasError(400, error instanceof Error ? error.message : "Check the drawing.");
      }
    });
  }
}
