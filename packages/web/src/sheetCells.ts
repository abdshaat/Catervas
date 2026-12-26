import { sheetGrid, TABLE_LIMITS, type SheetChanges, type SheetColumn, type SheetData } from "@catervas/core";

export type Row = SheetData["rows"][number];
export type Sort = { id: string; descending: boolean };
export type Point = { r: number; c: number };
export type Range = { start: Point; end: Point };

export function bounds({ start, end }: Range) {
  return {
    top: Math.min(start.r, end.r),
    bottom: Math.max(start.r, end.r),
    left: Math.min(start.c, end.c),
    right: Math.max(start.c, end.c),
  };
}

const natural = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** The view never rearranges the stored rows. Empty cells sort last in either direction. */
export function visibleRows({ rows, columns }: SheetData, filter: string, sort?: Sort): Row[] {
  const query = filter.trim().toLowerCase();
  const matches = query
    ? rows.filter((row) =>
        columns.some((col) =>
          String(row.cells[col.id] ?? "")
            .toLowerCase()
            .includes(query),
        ),
      )
    : rows;
  if (!sort || !columns.some((col) => col.id === sort.id)) return matches;
  return [...matches].sort((a, b) => {
    const x = a.cells[sort.id],
      y = b.cells[sort.id];
    if (x == null || x === "") return y == null || y === "" ? 0 : 1;
    if (y == null || y === "") return -1;
    const order = typeof x === "number" && typeof y === "number" ? x - y : natural.compare(String(x), String(y));
    return sort.descending ? -order : order;
  });
}

export function valueFor(column: SheetColumn, input: string) {
  if (input === "") return null;
  const text = input.trim();
  switch (column.type) {
    case "text":
      return input;
    case "number":
      if (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text) && Number.isFinite(Number(text))) return Number(text);
      throw new Error(`${column.name} needs a number.`);
    case "checkbox":
      if (/^(true|yes|1)$/i.test(text)) return true;
      if (/^(false|no|0)$/i.test(text)) return false;
      throw new Error(`Use yes or no for ${column.name}.`);
    case "date": {
      const day = new Date(text);
      if (/^\d{4}-\d{2}-\d{2}$/.test(text) && Number.isFinite(day.valueOf()) && day.toISOString().startsWith(text)) return text;
      throw new Error(`Use a date such as 2026-12-31 for ${column.name}.`);
    }
    case "choice":
      if (column.options?.includes(text)) return text;
      throw new Error(`Choose one of the options for ${column.name}.`);
  }
}

export function columnNameError(name: string): string {
  const length = name.trim().length;
  if (!length) return "Enter a column name.";
  return length > TABLE_LIMITS.name ? `A column name can have at most ${TABLE_LIMITS.name} characters.` : "";
}

/** Do not lose existing values when a column changes type or loses a choice. */
export function changeColumn(data: SheetData, column: SheetColumn): SheetChanges {
  const before = data.columns.find((c) => c.id === column.id);
  const rows: Row[] = [];
  if (before && (before.type !== column.type || column.type === "choice")) {
    for (const row of data.rows) {
      const old = row.cells[column.id];
      if (old == null) continue;
      const next = valueFor(column, String(old));
      if (next !== old) rows.push({ id: row.id, cells: { [column.id]: next } });
    }
  }
  return rows.length ? { columns: [column], rows } : { columns: [column] };
}

export function copyCells(rows: Row[], columns: SheetColumn[], range: Range) {
  const { top, bottom, left, right } = bounds(range);
  const fields = columns.slice(left, right + 1);
  return (
    rows
      .slice(top, bottom + 1)
      .map((row) =>
        fields
          .map((col) => {
            const text = String(row.cells[col.id] ?? "");
            return /[\t\r\n"]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
          })
          .join("\t"),
      )
      .join("\n") + "\n"
  );
}

// A quoted field can span lines. Ignore only the final line terminator, not blank rows.
function parseTable(text: string) {
  const lines: string[][] = [];
  let line: string[] = [],
    field = "",
    quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char !== '"') field += char;
      else if (text[i + 1] === '"') {
        field += '"';
        i++;
      } else quoted = false;
    } else if (char === '"' && !field) quoted = true;
    else if (char === "\t" || char === "\r" || char === "\n") {
      line.push(field);
      field = "";
      if (char !== "\t") {
        lines.push(line);
        line = [];
        if (char === "\r" && text[i + 1] === "\n") i++;
      }
    } else field += char;
  }
  if (quoted) throw new Error("The last quoted cell needs a closing quote.");
  if (line.length || !lines.length || !/[\r\n]$/.test(text)) lines.push([...line, field]);
  return lines;
}

/** Validate the entire paste before the parent receives a single change. */
export function pasteCells(rows: Row[], columns: SheetColumn[], point: Point, text: string, filtered = false): SheetChanges {
  const lines = parseTable(text);
  if (filtered && point.r + lines.length > rows.length) {
    throw new Error("The paste needs more visible rows. Clear the filter or paste fewer rows.");
  }
  const width = lines.reduce((max, line) => Math.max(max, point.c + line.length), columns.length);
  if (width > 100) throw new Error("A sheet can hold 100 columns.");
  const fields = sheetGrid({ columns, rows: [] }, 0, width).columns;
  const edits = lines.map((line, y) => {
    const cells: Row["cells"] = {};
    line.forEach((field, x) => {
      const index = point.c + x;
      const col = fields[index]!;
      cells[col.id] = valueFor(col, field);
    });
    return { id: rows[point.r + y]?.id ?? crypto.randomUUID(), cells };
  });
  return fields.length > columns.length ? { rows: edits, columns: fields.slice(columns.length) } : { rows: edits };
}

/** Include intervening blanks so a first edit at Y25 stays at Y25 after reload. */
export function gridChanges(data: SheetData, grid: SheetData, changes: SheetChanges): SheetChanges {
  const columnEdits = new Map(changes.columns?.map((col) => [col.id, col]));
  const rowEdits = new Map(changes.rows?.map((row) => [row.id, row]));
  const touched = new Set(columnEdits.keys());
  for (const row of rowEdits.values()) for (const key of Object.keys(row.cells)) touched.add(key);
  const columns = grid.columns.slice(data.columns.length);
  const rows = grid.rows.slice(data.rows.length);
  const lastColumn = columns.findLastIndex((col) => touched.has(col.id));
  const lastRow = rows.findLastIndex((row) => rowEdits.has(row.id));
  const result = { ...changes };
  if (lastColumn >= 0) {
    result.columns = columns
      .slice(0, lastColumn + 1)
      .map((col) => {
        const edit = columnEdits.get(col.id);
        columnEdits.delete(col.id);
        return edit ?? col;
      })
      .concat([...columnEdits.values()]);
  }
  if (lastRow >= 0) {
    result.rows = rows
      .slice(0, lastRow + 1)
      .map((row) => {
        const edit = rowEdits.get(row.id);
        rowEdits.delete(row.id);
        return edit ?? row;
      })
      .concat([...rowEdits.values()]);
  }
  return result;
}
