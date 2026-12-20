import { changeSheet, makeSheet, type SheetData } from "@catervas/core";
import { CatervasError } from "./errors.js";
import type { SqlDatabase } from "./sql.js";
import type { ItemRecord } from "./store.js";

export interface SheetItem {
  id: string;
  name: string;
  revision: number;
  version: number;
  content: SheetData;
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

/** Keep the cells out of workspace lists. The artifact revision points to its current snapshot. */
export class SheetStore {
  constructor(private readonly db: SqlDatabase) {}

  save(record: ItemRecord, content: SheetData): SheetItem {
    const text = JSON.stringify(content);
    if (Buffer.byteLength(text) > 8 * 1024 * 1024) throw new CatervasError(413, "A sheet can hold up to 8 MB.");
    const { id, revision, name, updatedAt, updatedBy } = record;
    this.db
      .prepare(`INSERT INTO sheet_versions (item_id, number, name, content, made_at, made_by) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(id, revision, name, text, updatedAt, updatedBy);
    return { id, revision, version: revision, name, content };
  }

  read({ id, revision }: ItemRecord, version = revision): SheetItem {
    if (!Number.isSafeInteger(version) || version < 1) throw new CatervasError(400, "Give a positive version number.");
    const row = this.db.prepare(`SELECT name, content FROM sheet_versions WHERE item_id = ? AND number = ?`).get(id, version) as
      { name: string; content: string } | undefined;
    if (!row) throw new CatervasError(404, `This sheet has no version ${version}.`);
    return { id, revision, version, name: row.name, content: JSON.parse(row.content) as SheetData };
  }

  versions(id: string): SheetVersion[] {
    return this.db
      .prepare(`SELECT number, made_at AS madeAt, made_by AS madeBy FROM sheet_versions WHERE item_id = ? ORDER BY number DESC`)
      .all(id) as SheetVersion[];
  }
}

export function sheetSearchText({ columns, rows }: SheetData): string {
  return [columns.map((column) => column.name).join(" | "), ...rows.map((row) => Object.values(row.cells).join(" | "))].join("\n");
}
