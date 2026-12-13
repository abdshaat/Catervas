import { displayValue, type Field, type Table } from "@catervas/core";

/** How much of a spreadsheet a card shows: the top left five by five, the field names being the first row. */
export const PREVIEW_COLUMNS = 5;
export const PREVIEW_ROWS = 4;

/**
 * What a card on the Sheets screen shows of a file from outside (the owner's wish of 25 November): the top left of a
 * spreadsheet's first table. "none" when the file cannot be read or holds something the dashboard cannot show.
 */
export type FilePreview =
  | { kind: "sheet"; columns: string[]; rows: string[][] }
  | { kind: "none" };

/** A cell as a card shows it: as the table shows it, with a tick for a checked box. */
function cellWords(field: Field, value: Table["records"][number]["cells"][string] | undefined): string {
  if (field.type === "checkbox") return value === true ? "✓" : "";
  return displayValue(field, value);
}

/** The preview of a spreadsheet's content, as the daemon sends it. */
export function previewOf(content: unknown): FilePreview {
  if (typeof content !== "object" || content === null) return { kind: "none" };
  const book = content as { kind?: unknown; tables?: unknown };
  if (book.kind === "tables" && Array.isArray(book.tables) && book.tables.length > 0) {
    const table = book.tables[0] as Table;
    const hidden = new Set(table.view?.hidden ?? []);
    const fields = table.fields.filter((field) => !hidden.has(field.id)).slice(0, PREVIEW_COLUMNS);
    const rows = table.records.slice(0, PREVIEW_ROWS).map((record) => fields.map((field) => cellWords(field, record.cells[field.id])));
    // Empty rows below the records, so that a new spreadsheet still looks like one.
    while (rows.length < PREVIEW_ROWS) rows.push(fields.map(() => ""));
    return { kind: "sheet", columns: fields.map((field) => field.name), rows };
  }
  return { kind: "none" };
}
