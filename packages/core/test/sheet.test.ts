import { describe, expect, it } from "vitest";
import { makeSheet, changeSheet, sheetExcel } from "../src/sheet.js";

const sheet = makeSheet({
  columns: [
    { id: "name", name: "Name", type: "text" },
    { id: "cost", name: "Cost", type: "number" },
    { id: "paid", name: "Paid", type: "checkbox" },
    { id: "due", name: "Due", type: "date" },
    { id: "status", name: "Status", type: "choice", options: ["New", "Done"] },
  ],
  rows: [
    { id: "first", cells: { name: "0012", cost: 0, paid: false, due: "2024-02-29", status: "New" } },
    { id: "second", cells: { name: "=1+1" } },
  ],
});

describe("shared sheet rules", () => {
  it("keeps the stored order and untouched values and clears a cell with null", () => {
    const next = changeSheet(sheet, {
      rows: [
        { id: "second", cells: { cost: 5 } },
        { id: "first", cells: { status: null } },
      ],
      removeColumns: ["due"],
    });
    expect(next.rows).toEqual([
      { id: "first", cells: { name: "0012", cost: 0, paid: false } },
      { id: "second", cells: { name: "=1+1", cost: 5 } },
    ]);
    expect(sheet.rows[0]!.cells.status).toBe("New");
  });
  it.each([{ due: "2026-02-29" }, { paid: "false" }, { cost: "5" }, { status: "Invalid" }, { missing: 2 }])(
    "rejects the entire batch on an invalid cell: %o",
    (cells) => {
      expect(() =>
        changeSheet(sheet, {
          rows: [
            { id: "first", cells: { cost: 100 } },
            { id: "second", cells },
          ],
        }),
      ).toThrow(/second/);
      expect(sheet.rows[0]!.cells.cost).toBe(0);
    },
  );
  it("refuses ambiguous changes and incompatible columns", () => {
    expect(() => changeSheet(sheet, { columns: [{ id: "extra", name: " COST ", type: "text" }] })).toThrow();
    expect(() => changeSheet(sheet, { removeRows: ["first"], rows: [{ id: "first", cells: {} }] })).toThrow();
    expect(() => changeSheet(sheet, { columns: [{ id: "status", name: "Status", type: "choice", options: ["Done"] }] })).toThrow(/first/);
  });
  it("exports literal text and native types, and keeps unknown distinct from false", () => {
    const xml = new TextDecoder().decode(sheetExcel(sheet));
    expect(xml).toContain('state="frozen"');
    expect(xml).toContain(">0012<");
    expect(xml).toContain(">=1+1<");
    expect(xml).not.toContain("<f>");
    expect(xml).toContain('<c r="C2" t="b"><v>0</v>');
    expect(xml).not.toContain('<c r="C3"');
    expect(xml).toContain('<c r="D2" s="2"><v>45351</v>');
  });
});

it("writes and clears addressed cells without replacing neighbours", () => {
  const data = makeSheet({
    range: "Y25:Z26",
    values: [
      ["yes", "no"],
      ["a", "b"],
    ],
  });
  expect(data.columns).toHaveLength(26);
  expect(data.rows).toHaveLength(26);
  const cleared = changeSheet(data, { range: "Y25:Y26", clear: true });
  expect(cleared.rows[24]!.cells).toEqual({ [data.columns[25]!.id]: "no" });
  expect(() => changeSheet(data, { range: "Y25", values: [[1]] })).toThrow();
  expect(() => changeSheet(data, { range: "Y25:Z26", values: [["short"]] })).toThrow();
  expect(() => changeSheet(data, { range: "CW1", values: [["bad"]] })).toThrow();
  expect(() => changeSheet(data, { rowOrder: [] })).toThrow();
  expect(data.rows[24]!.cells[data.columns[24]!.id]).toBe("yes");
});

it("reorders a batch before the next range edit and keeps zero and false", () => {
  const reordered = changeSheet(sheet, {
    rowOrder: ["second", "first"],
    columnOrder: ["cost", "paid", "name", "status", "due"],
  });
  const changed = changeSheet(reordered, { range: "a1:b1", values: [[0, false]] });
  expect(changed.rows[0]).toEqual({ id: "second", cells: { cost: 0, paid: false, name: "=1+1" } });
  expect(changeSheet(changed, { range: "A1:B1", clear: true })).toEqual(reordered);
});

it("handles the last column and avoids collisions with generated IDs and names", () => {
  const initial = makeSheet({
    columns: [{ id: "COL_1", name: "b", type: "text" }],
    rows: [{ id: "ROW_1", cells: { COL_1: "keep" } }],
  });
  const result = changeSheet(initial, { range: "CV2", values: [["end"]] });
  expect(result.columns[1]).toMatchObject({ id: "col_1_2", name: "B_2" });
  expect(result.rows[1]).toEqual({ id: "row_1_2", cells: { col_99: "end" } });
  expect(changeSheet(result, { range: "B3:CV4", clear: true })).toEqual(result);
  expect(() => changeSheet(result, { columns: [{ id: "extra", name: "Extra", type: "text" }] })).toThrow(/100 columns/);
});

it.each([
  null, undefined, { range: "A0", clear: true }, { range: "A50001", clear: true },
  { range: "A1:B2:C3", clear: true }, { range: "B2:A2", clear: true }, { range: "A2:A1", clear: true },
  { values: [[null]] }, { clear: true }, { range: "A1", clear: true, values: [[null]] },
  { range: "A1", clear: true, removeRows: ["first"] }, { rowOrder: ["first", "absent"] },
  { removeRows: ["absent"] }, { columns: [{ id: "cost", name: "Cost", type: "choice" }] },
  { columns: [{ id: "cost", name: "Cost", type: "number", options: ["A"] }] },
])("rejects invalid edits without changing the stored rows in case %#", (edit) => {
  const before = structuredClone(sheet);
  expect(() => changeSheet(sheet, edit)).toThrow();
  expect(sheet).toEqual(before);
});
