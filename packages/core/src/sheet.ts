import { z } from "zod";
import { excelDate, excelParts, EXCEL_CELL_LIMIT } from "./excel.js";
import { zipFiles } from "./zip.js";
import { TABLE_LIMITS, type Table } from "./table.js";

const id = z
  .string()
  .regex(/^[a-zA-Z0-9_-]{1,64}$/)
  .refine((key) => !(key in Object.prototype));
const text = z
  .string()
  .max(EXCEL_CELL_LIMIT)
  .regex(/^[^\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]*$/u);
const label = text.trim().min(1).max(TABLE_LIMITS.name);
const column = z.strictObject({
  id,
  name: label,
  type: z.enum(["text", "number", "date", "choice", "checkbox"]),
  options: z.array(label).min(1).max(TABLE_LIMITS.choices).optional(),
  width: z.number().int().min(60).max(1200).optional(),
});
const cell = z.union([text, z.number(), z.boolean(), z.null()]);
const row = z.strictObject({ id, cells: z.record(id, cell) });
const patch = z.strictObject({
  columns: z.array(column).max(TABLE_LIMITS.fields).optional(),
  rows: z.array(row).max(TABLE_LIMITS.records).optional(),
  range: z.string().max(15).optional(),
  values: z.array(z.array(cell).max(TABLE_LIMITS.fields)).max(TABLE_LIMITS.records).optional(),
  clear: z.literal(true).optional(),
  rowOrder: z.array(id).max(TABLE_LIMITS.records).optional(),
  columnOrder: z.array(id).max(TABLE_LIMITS.fields).optional(),
  removeColumns: z.array(id).max(TABLE_LIMITS.fields).optional(),
  removeRows: z.array(id).max(TABLE_LIMITS.records).optional(),
});
export type SheetColumn = z.infer<typeof column>;
export type SheetChanges = z.infer<typeof patch>;
export interface SheetData {
  columns: SheetColumn[];
  rows: z.infer<typeof row>[];
}

function unique(values: string[], what: string) {
  if (new Set(values).size !== values.length) throw new Error(`Give each ${what} a different value.`);
}

/** Keep insertion order. Reject contradictory operations instead of guessing which wins. */
function index<T extends { id: string }>(before: T[], edits: T[], removed: string[], what: string) {
  const map = new Map(before.map((entry) => [entry.id, entry]));
  unique([...edits.map((entry) => entry.id), ...removed], `${what} ID`);
  for (const key of removed) if (!map.delete(key)) throw new Error(`No ${what} has ID ${key}.`);
  return map;
}

export function columnLetter(index: number): string {
  return (index >= 26 ? columnLetter(Math.floor(index / 26) - 1) : "") + String.fromCharCode(65 + (index % 26));
}

function available(base: string, used: Set<string>) {
  let key = base;
  for (let n = 2; used.has(key.toLowerCase()); n++) key = base + "_" + n;
  used.add(key.toLowerCase());
  return key;
}

/** Build a view without mutating the saved snapshot. Only used prefixes need to be saved. */
export function sheetGrid(data: SheetData, height = 25, width = 25): SheetData {
  const { columns, rows } = data;
  const extraColumns: SheetColumn[] = [];
  if (columns.length < width) {
    const ids = new Set(columns.map((c) => c.id.toLowerCase()));
    const names = new Set(columns.map((c) => c.name.toLowerCase()));
    for (let i = columns.length; i < width; i++) {
      extraColumns.push({ id: available("col_" + i, ids), name: available(columnLetter(i), names), type: "text" });
    }
  }
  const extraRows: SheetData["rows"] = [];
  if (rows.length < height) {
    const ids = new Set(rows.map((r) => r.id.toLowerCase()));
    for (let i = rows.length; i < height; i++) extraRows.push({ id: available("row_" + i, ids), cells: {} });
  }
  return { columns: extraColumns.length ? columns.concat(extraColumns) : columns, rows: extraRows.length ? rows.concat(extraRows) : rows };
}

function address(cell: string) {
  const match = /^([A-Z]{1,2})([1-9]\d{0,4})$/.exec(cell.toUpperCase());
  if (!match) throw new Error("Use a cell address such as B2.");
  const c = [...match[1]!].reduce((n, letter) => n * 26 + letter.charCodeAt(0) - 64, 0);
  const r = Number(match[2]);
  if (c > TABLE_LIMITS.fields || r > TABLE_LIMITS.records) throw new Error("The range exceeds the sheet limits.");
  return { r, c };
}

function rangeChanges(data: SheetData, changes: SheetChanges): SheetChanges {
  const { range, values, clear, ...other } = changes;
  if (!range || Object.keys(other).length || !!values === !!clear)
    throw new Error("Give a range and either values or clear, separate from other edits.");
  const parts = range.split(":");
  const start = address(parts[0]!);
  const end = address(parts[1] ?? parts[0]!);
  if (parts.length > 2 || end.r < start.r || end.c < start.c) throw new Error("Use a range from top left to bottom right.");
  if (values && (values.length !== end.r - start.r + 1 || values.some((line) => line.length !== end.c - start.c + 1)))
    throw new Error("The values must match the range dimensions.");
  const grid = clear ? data : sheetGrid(data, end.r, end.c);
  const columns = grid.columns.slice(data.columns.length);
  const rows: SheetData["rows"] = [];
  for (let i = Math.min(data.rows.length, start.r - 1); i < Math.min(end.r, grid.rows.length); i++) {
    const row = grid.rows[i]!;
    const cells: typeof row.cells = {};
    if (i >= start.r - 1) {
      for (let j = start.c - 1; j < Math.min(end.c, grid.columns.length); j++) {
        const key = grid.columns[j]!.id;
        if (!clear || key in row.cells) cells[key] = values?.[i - start.r + 1]?.[j - start.c + 1] ?? null;
      }
    }
    if (!clear || Object.keys(cells).length) rows.push({ id: row.id, cells });
  }
  return { columns, rows };
}

function ordered<T>(items: Map<string, T>, order?: string[]) {
  if (!order) return [...items.values()];
  unique(order, "ID");
  if (order.length !== items.size || order.some((key) => !items.has(key))) throw new Error("List every final ID exactly once.");
  return order.map((key) => items.get(key)!);
}

/** Both editors validate the final result before committing any part of a batch. */
export function changeSheet(data: SheetData, input: unknown): SheetData {
  const result = patch.safeParse(input);
  if (!result.success) {
    const issue = result.error.issues[0]!;
    throw new Error(`${issue.path.join(".") || "Sheet"}: ${issue.message}`);
  }
  const inputChanges = result.data;
  const {
    columns = [],
    rows = [],
    removeColumns = [],
    removeRows = [],
    rowOrder,
    columnOrder,
  } = inputChanges.range !== undefined || inputChanges.values || inputChanges.clear ? rangeChanges(data, inputChanges) : inputChanges;
  const fields = index(data.columns, columns, removeColumns, "column");
  const records = index(data.rows, rows, removeRows, "row");
  for (const col of columns) {
    if (col.type === "choice") {
      if (!col.options) throw new Error(`Give choices for ${col.name}.`);
      unique(col.options, "choice");
    } else if (col.options) throw new Error(`Only a choice column takes options: ${col.name}.`);
    fields.set(col.id, col);
  }
  unique(
    Array.from(fields.values(), (c) => c.name.toLowerCase()),
    "column name",
  );
  if (removeColumns.length)
    for (const [key, record] of records) {
      const cells = { ...record.cells };
      for (const col of removeColumns) delete cells[col];
      records.set(key, { id: key, cells });
    }
  for (const edit of rows) {
    const cells = { ...records.get(edit.id)?.cells };
    for (const [key, value] of Object.entries(edit.cells)) {
      if (!fields.has(key)) throw new Error(`Row ${edit.id}: no column has ID ${key}.`);
      if (value === null) delete cells[key];
      else cells[key] = value;
    }
    records.set(edit.id, { id: edit.id, cells });
  }
  if (fields.size > TABLE_LIMITS.fields || records.size > TABLE_LIMITS.records) throw new Error("A sheet can hold 100 columns and 50,000 rows.");
  // A changed column can invalidate existing cells. A row-only patch only needs its own rows checked.
  for (const record of columns.length ? records.values() : rows.map((edit) => records.get(edit.id)!)) {
    for (const [key, value] of Object.entries(record.cells)) {
      const col = fields.get(key)!;
      const valid =
        col.type === "number"
          ? typeof value === "number"
          : col.type === "checkbox"
            ? typeof value === "boolean"
            : typeof value === "string" &&
              (col.type === "text" || (col.type === "choice" ? col.options?.includes(value) : excelDate(value) !== null));
      if (!valid) throw new Error(`Row ${record.id}, ${col.name}: enter a valid ${col.type} value.`);
    }
  }
  return { columns: ordered(fields, columnOrder), rows: ordered(records, rowOrder) };
}

export function makeSheet(input: unknown): SheetData {
  return changeSheet({ columns: [], rows: [] }, input);
}

/** Use the existing workbook writer. Choice values already hold the displayed labels. */
export function sheetExcel(data: SheetData): Uint8Array {
  const table: Table = {
    id: "sheet",
    name: "Sheet",
    fields: data.columns.map((c) => ({ ...c, type: c.type === "choice" ? "text" : c.type })),
    records: data.rows.map((r) => ({
      id: r.id,
      cells: Object.fromEntries(Object.entries(r.cells).filter((pair): pair is [string, string | number | boolean] => pair[1] !== null)),
    })),
    view: { sorts: [], filters: [], hidden: [], widths: Object.fromEntries(data.columns.map((c) => [c.id, c.width ?? 180])) },
  };
  return zipFiles(excelParts({ kind: "tables", tables: [table] }));
}
