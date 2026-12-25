import type { SheetData } from "@catervas/core";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CellEditor, SheetGrid } from "../src/SheetGrid";
import { changeColumn, columnNameError, copyCells, pasteCells, valueFor, visibleRows } from "../src/sheetCells";

const sheet: SheetData = {
  columns: [
    { id: "a", type: "text", name: "Task" },
    { id: "b", type: "number", name: "Cost" },
    { id: "c", type: "checkbox", name: "Done" },
    { id: "d", type: "choice", name: "Team", options: ["North", "South"] },
  ],
  rows: [
    { id: "one", cells: { a: 'Call "A"\nthen\tB', b: 4.5, c: false, d: "North" } },
    { id: "two", cells: { a: "Call C", b: 10, c: true, d: "South" } },
    { id: "three", cells: {} },
  ],
};

describe("sheet grid", () => {
  it("opens multiline text in an editor that keeps line breaks on Enter", () => {
    const html = renderToStaticMarkup(createElement(CellEditor, {
      column: sheet.columns[0]!,
      initial: "First line\nSecond line",
      onFinish: () => true,
    }));
    expect(html).toMatch(/<textarea[^>]*>First line\nSecond line<\/textarea>/);
  });

  it("renders a small window of rows and no edit actions in a version preview", () => {
    const rows = Array.from({ length: 10000 }, (_, i) => ({ id: String(i), cells: { a: `Entry ${i}` } }));
    const render = (readOnly: boolean) =>
      renderToStaticMarkup(
        createElement(SheetGrid, {
          data: { ...sheet, rows },
          readOnly,
          onChange: () => {
            throw new Error("Unexpected change");
          },
        }),
      );
    const html = render(true);
    expect(html).toContain('aria-rowcount="10001"');
    expect(html.match(/role="row"/g)?.length).toBeLessThan(30);
    expect(html).toContain("Entry 0");
    expect(html).not.toContain("Entry 9999");
    expect(html).not.toContain("Edit Task");
    expect(html).not.toContain("Remove selected rows");
    expect(render(false)).toContain("Edit Task");
  });

  it("sorts numbers in the view and writes through the visible row IDs", () => {
    const rows = visibleRows(sheet, " CALL ", { id: "b", descending: true });
    expect(rows.map((r) => r.id)).toEqual(["two", "one"]);
    expect(pasteCells(rows, sheet.columns, { r: 0, c: 1 }, "0\tno\r\n-3.5\tyes\r\n")).toEqual({
      rows: [
        { id: "two", cells: { b: 0, c: false } },
        { id: "one", cells: { b: -3.5, c: true } },
      ],
    });
    expect(sheet.rows[0]?.cells.b).toBe(4.5);
    expect(visibleRows(sheet, "", { id: "b", descending: true }).at(-1)?.id).toBe("three");
  });

  it("round trips a reverse selection, quotes, tabs, line breaks and a blank last row", () => {
    const text = copyCells(sheet.rows, sheet.columns, { start: { r: 2, c: 3 }, end: { r: 0, c: 0 } });
    const changes = pasteCells([], sheet.columns, { r: 0, c: 0 }, text);
    expect(changes.rows?.map((row) => row.cells)).toEqual([sheet.rows[0]?.cells, sheet.rows[1]?.cells, { a: null, b: null, c: null, d: null }]);
    expect(new Set(changes.rows?.map((row) => row.id)).size).toBe(3);
  });

  it("extends a sheet for new text columns without replacing the original columns", () => {
    const changes = pasteCells(sheet.rows, sheet.columns, { r: 2, c: 3 }, "South\ta\nNorth\tb");
    expect(changes.columns).toHaveLength(1);
    const id = changes.columns![0]!.id;
    expect(changes.rows).toEqual([
      { id: "three", cells: { d: "South", [id]: "a" } },
      { id: expect.any(String), cells: { d: "North", [id]: "b" } },
    ]);
    expect(sheet.columns).toHaveLength(4);
  });

  it("does not append hidden rows when a paste exceeds the filtered results", () => {
    const none = visibleRows(sheet, "missing");
    const one = visibleRows(sheet, "Call C");
    const start = { r: 0, c: 0 };
    expect(() => pasteCells(none, sheet.columns, start, "Hidden", true)).toThrow(/filter/);
    expect(() => pasteCells(one, sheet.columns, start, "First\nHidden", true)).toThrow(/filter/);
    expect(pasteCells(one, sheet.columns, start, "First", true).rows).toEqual([{ id: "two", cells: { a: "First" } }]);
  });

  it("rejects partial pastes and impossible dates", () => {
    expect(() => pasteCells(sheet.rows, sheet.columns, { r: 0, c: 1 }, "1\tyes\n2\tno\tEast")).toThrow("Team");
    expect(() => valueFor(sheet.columns[1]!, "1e400")).toThrow("Cost");
    const date = { id: "date", name: "Due", type: "date" } as const;
    expect(() => valueFor(date, "2025-02-29")).toThrow("Due");
    expect(valueFor(date, "2024-02-29")).toBe("2024-02-29");
  });

  it("explains the column name limit and accepts the exact boundary", () => {
    expect(columnNameError("x".repeat(121))).toMatch(/column name.*120 characters/i);
    expect(columnNameError("x".repeat(120))).toBe("");
    expect(columnNameError("  ")).toMatch(/enter a column name/i);
  });

  it("converts only the affected cells and refuses to discard choices in use", () => {
    expect(changeColumn(sheet, { ...sheet.columns[2]!, type: "text" }).rows).toEqual([
      { id: "one", cells: { c: "false" } },
      { id: "two", cells: { c: "true" } },
    ]);
    expect(() => changeColumn(sheet, { ...sheet.columns[3]!, options: ["South"] })).toThrow("Team");
  });
});

it("starts with a 25 by 25 grid without saving placeholders", () => {
  const data = { columns: [], rows: [] };
  const html = renderToStaticMarkup(createElement(SheetGrid, { data, readOnly: false, onChange: () => {} }));
  expect(html).toContain('aria-rowcount="26"');
  expect(html).toContain('aria-colcount="26"');
  expect(html).toContain(">Y<");
  expect(data).toEqual({ columns: [], rows: [] });
});

it("saves only the required grid prefix and extends a paste past Y25", async () => {
  const { sheetGrid, changeSheet } = await import("@catervas/core");
  const { gridChanges } = await import("../src/sheetCells");
  const empty = { columns: [], rows: [] };
  const grid = sheetGrid(empty);
  const save = (r: number, c: number, text: string) =>
    changeSheet(empty, gridChanges(empty, grid, pasteCells(grid.rows, grid.columns, { r, c }, text)));
  const first = save(0, 0, "one");
  expect(first.rows).toHaveLength(1);
  expect(first.columns).toHaveLength(1);
  const last = save(24, 24, "top\tx\ny\tbottom");
  expect(last.columns).toHaveLength(26);
  expect(last.rows).toHaveLength(26);
  expect(last.rows[25]!.cells[last.columns[25]!.id]).toBe("bottom");
});
