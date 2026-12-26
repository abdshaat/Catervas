import { z } from "zod";

/**
 * A workspace's spreadsheet, kept the way Airtable keeps a base: one or more
 * tables, each with named fields of a set type (the columns) and records (the
 * rows). Every field, record and choice has an id of its own, so a change made
 * by an agent never depends on where something happens to be on the screen.
 *
 * This file holds what a table is made of and the rules for putting a value
 * into a field. The daemon and the dashboard both use it, so they always agree.
 */

export const TABLE_LIMITS = {
  tables: 20,
  fields: 100,
  records: 50_000,
  choices: 200,
  name: 120,
  text: 100_000,
} as const;

export const FieldType = z.enum([
  "text",
  "longText",
  "number",
  "checkbox",
  "singleSelect",
  "multiSelect",
  "date",
  "url",
  "email",
]);
export type FieldType = z.infer<typeof FieldType>;

const Id = z.string().min(1).max(64);
const Name = z.string().trim().min(1).max(TABLE_LIMITS.name);

export const Choice = z.object({ id: Id, name: Name });
export type Choice = z.infer<typeof Choice>;

export const Field = z.object({
  id: Id,
  name: Name,
  type: FieldType,
  /** For the two select types: the choices, in the order they are offered. */
  choices: z.array(Choice).max(TABLE_LIMITS.choices).optional(),
  /** For a number: how many places after the decimal point it shows. */
  precision: z.number().int().min(0).max(8).optional(),
});
export type Field = z.infer<typeof Field>;

/**
 * What a cell holds. Text, a URL, an email and a date are text (a date as
 * YYYY-MM-DD); a number is a number; a checkbox is true or false; a single
 * select holds its choice's id and a multiple select a list of choice ids.
 * An empty cell is left out of the record.
 */
export const CellValue = z.union([
  z.string().max(TABLE_LIMITS.text),
  z.number().finite(),
  z.boolean(),
  z.array(Id).max(TABLE_LIMITS.choices),
]);
export type CellValue = z.infer<typeof CellValue>;

export const TableRecord = z.object({
  id: Id,
  cells: z.record(Id, CellValue),
});
export type TableRecord = z.infer<typeof TableRecord>;

export const SortRule = z.object({ fieldId: Id, direction: z.enum(["asc", "desc"]) });
export type SortRule = z.infer<typeof SortRule>;

export const FilterOp = z.enum(["contains", "notContains", "is", "isNot", "isEmpty", "isNotEmpty", "gt", "lt"]);
export type FilterOp = z.infer<typeof FilterOp>;

export const FilterRule = z.object({ id: Id, fieldId: Id, op: FilterOp, value: z.string().max(1000).default("") });
export type FilterRule = z.infer<typeof FilterRule>;

/** How the owner looks at a table: sorted, filtered, which fields are hidden, how wide each is. */
export const TableView = z.object({
  sorts: z.array(SortRule).max(10).default([]),
  filters: z.array(FilterRule).max(20).default([]),
  hidden: z.array(Id).max(TABLE_LIMITS.fields).default([]),
  widths: z.record(Id, z.number().int().min(60).max(1200)).default({}),
});
export type TableView = z.infer<typeof TableView>;

export const Table = z.object({
  id: Id,
  name: Name,
  /** The first field is the primary field: it names each record and never scrolls away. */
  fields: z.array(Field).min(1).max(TABLE_LIMITS.fields),
  records: z.array(TableRecord).max(TABLE_LIMITS.records),
  view: TableView.default({ sorts: [], filters: [], hidden: [], widths: {} }),
});
export type Table = z.infer<typeof Table>;

/** A whole spreadsheet. */
export const TableBook = z.object({
  kind: z.literal("tables"),
  tables: z.array(Table).min(1).max(TABLE_LIMITS.tables),
});
export type TableBook = z.infer<typeof TableBook>;

/** A new id, unique enough for one spreadsheet. */
export function tableId(prefix: string): string {
  const random =
    typeof globalThis.crypto?.randomUUID === "function"
      ? globalThis.crypto.randomUUID().replaceAll("-", "").slice(0, 14)
      : Math.random().toString(36).slice(2, 16);
  return `${prefix}${random}`;
}

// ---- Values -----------------------------------------------------------------

/** Whether a cell counts as empty. */
export function isEmpty(value: CellValue | undefined): boolean {
  return value === undefined || value === "" || value === false || (Array.isArray(value) && value.length === 0);
}

function choiceName(field: Field, id: string): string | undefined {
  return field.choices?.find((choice) => choice.id === id)?.name;
}

/** A cell as text, as it is shown and copied. */
export function displayValue(field: Field, value: CellValue | undefined): string {
  if (value === undefined) return "";
  switch (field.type) {
    case "checkbox":
      return value === true ? "checked" : "";
    case "number":
      return typeof value === "number"
        ? field.precision === undefined
          ? String(value)
          : value.toFixed(field.precision)
        : String(value);
    case "singleSelect":
      return typeof value === "string" ? (choiceName(field, value) ?? "") : "";
    case "multiSelect":
      return Array.isArray(value) ? value.map((id) => choiceName(field, id)).filter(Boolean).join(", ") : "";
    default:
      return Array.isArray(value) ? value.join(", ") : String(value);
  }
}

/**
 * The address a link to a URL value goes to, or null when the value is not a
 * web address. Only ordinary web addresses count: "example.com" becomes
 * "https://example.com", and anything with another kind of address, such as
 * one beginning "javascript:", "file:" or "ftp:", is not one. Until 2026-11-17
 * any text was taken and drawn as a link, so only the browser stood between a
 * click and text written to run as code.
 */
export function webAddress(text: string): string | null {
  const value = text.trim();
  if (value === "" || /\s/.test(value)) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(value) ? value : `https://${value}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  // A host with a dot, or the computer's own name.
  if (!/\./.test(url.hostname) && url.hostname !== "localhost") return null;
  return url.href;
}

// ---- What the owner sees ------------------------------------------------------

const TRUE_WORDS = new Set(["true", "yes", "y", "1", "checked", "x", "✓", "on"]);

function compare(field: Field, a: CellValue | undefined, b: CellValue | undefined): number {
  // Empty cells go last whichever way the sort runs; the caller turns this round for descending.
  if (isEmpty(a) && isEmpty(b)) return 0;
  if (field.type === "number" && typeof a === "number" && typeof b === "number") return a - b;
  if (field.type === "checkbox") return (a === true ? 1 : 0) - (b === true ? 1 : 0);
  if (field.type === "singleSelect" && field.choices) {
    const order = (value: CellValue | undefined) => field.choices!.findIndex((choice) => choice.id === value);
    return order(a) - order(b);
  }
  return displayValue(field, a).localeCompare(displayValue(field, b), undefined, { numeric: true, sensitivity: "base" });
}

function matches(field: Field, value: CellValue | undefined, rule: FilterRule): boolean {
  const shown = displayValue(field, value).toLowerCase();
  const wanted = rule.value.trim().toLowerCase();
  switch (rule.op) {
    case "isEmpty":
      return isEmpty(value);
    case "isNotEmpty":
      return !isEmpty(value);
    case "contains":
      return wanted === "" || shown.includes(wanted);
    case "notContains":
      return wanted === "" || !shown.includes(wanted);
    case "is":
    case "isNot": {
      if (field.type !== "checkbox" && wanted === "") return true;
      // A choice label can itself contain a comma, so use the saved IDs.
      const equal = field.type === "checkbox"
        ? (value === true) === TRUE_WORDS.has(wanted)
        : field.type === "multiSelect"
          ? Array.isArray(value) && value.some((id) => choiceName(field, id)?.toLowerCase() === wanted)
          : shown === wanted;
      return rule.op === "is" ? equal : !equal;
    }
    case "gt":
    case "lt": {
      if (wanted === "") return true;
      const left = field.type === "number" ? (typeof value === "number" ? value : NaN) : NaN;
      const right = Number(wanted);
      if (!Number.isNaN(left) && !Number.isNaN(right)) return rule.op === "gt" ? left > right : left < right;
      if (isEmpty(value)) return false;
      return rule.op === "gt" ? shown > wanted : shown < wanted;
    }
  }
}

/** The records the owner sees, in the order they see them: filtered, searched and sorted as the view says. */
export function visibleRecords(table: Table, search = ""): TableRecord[] {
  const fields = new Map(table.fields.map((field) => [field.id, field]));
  const filters = table.view.filters.filter((rule) => fields.has(rule.fieldId));
  const query = search.trim().toLowerCase();
  const shownFields = table.fields.filter((field) => !table.view.hidden.includes(field.id));
  let records = table.records.filter((record) =>
    filters.every((rule) => matches(fields.get(rule.fieldId)!, record.cells[rule.fieldId], rule)),
  );
  if (query !== "") {
    records = records.filter((record) =>
      shownFields.some((field) => displayValue(field, record.cells[field.id]).toLowerCase().includes(query)),
    );
  }
  const sorts = table.view.sorts.filter((rule) => fields.has(rule.fieldId));
  if (sorts.length > 0) {
    records = records
      .map((record, index) => ({ record, index }))
      .sort((a, b) => {
        for (const rule of sorts) {
          const field = fields.get(rule.fieldId)!;
          const left = a.record.cells[rule.fieldId];
          const right = b.record.cells[rule.fieldId];
          // Empty cells stay at the end in both directions.
          if (isEmpty(left) !== isEmpty(right)) return isEmpty(left) ? 1 : -1;
          const order = compare(field, left, right);
          if (order !== 0) return rule.direction === "asc" ? order : -order;
        }
        return a.index - b.index;
      })
      .map((each) => each.record);
  }
  return records;
}
