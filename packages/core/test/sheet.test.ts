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
