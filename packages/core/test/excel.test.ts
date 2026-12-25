import { describe, expect, it } from "vitest";
import { excelDate, excelParts, sheetNames } from "../src/excel.js";
import type { Table } from "../src/table.js";

describe("Excel exports", () => {
  it("keeps names valid and unique after shortening them to 31 characters", () => {
    const prefix = "a".repeat(30);
    expect(sheetNames([prefix + "'s", prefix, "History", "[]", "table 4"])).toEqual([
      prefix, "a".repeat(27) + " (2)", "History table", "Table 4", "table 4 (2)",
    ]);
  });

  it("keeps two distinct sheet names when a character spans the length limit", () => {
    const prefix = "a".repeat(30);
    expect(sheetNames([prefix + "📄", prefix])).toEqual([prefix, "a".repeat(27) + " (2)"]);
  });

  it("uses the first supported date and rejects impossible dates", () => {
    expect(excelDate("1900-03-01")).toBe(61);
    for (const day of ["1899-12-31", "1900-02-29", "2024-13-01", "2025-02-29", "2024-2-9"]) {
      expect(excelDate(day)).toBeNull();
    }
  });

  it("exports filtered rows and hidden fields without turning text into formulas", () => {
    const table: Table = {
      id: "a", name: "Costs",
      fields: [
        { id: "note", name: "Notes", type: "longText" },
        { id: "cost", name: "Cost", type: "number", precision: 2 },
        { id: "paid", name: "Paid", type: "checkbox" },
        { id: "date", name: "Date", type: "date" },
      ],
      records: [
        { id: "later", cells: { note: "", cost: 12, paid: true } },
        { id: "first", cells: { note: "=A1&B2", cost: 0, paid: false, date: "1899-01-01" } },
      ],
      view: {
        hidden: ["note"], widths: {},
        filters: [{ id: "p", fieldId: "paid", op: "is", value: "true" }],
        sorts: [{ fieldId: "cost", direction: "asc" }],
      },
    };
    const parts = excelParts({ kind: "tables", tables: [table, { ...table, id: "b" }] }, "b");
    const xml = new TextDecoder().decode(parts["xl/worksheets/sheet1.xml"]);
    expect(xml).toContain("=A1&amp;B2");
    expect(xml).not.toContain("<f>");
    expect(xml).toContain('<c r="B2" s="6"><v>0</v>');
    expect(xml).toContain('<c r="C2" t="b"><v>0</v>');
    expect(xml).toContain("1899-01-01");
    expect(xml).toContain('<c r="B3" s="6"><v>12</v>');
    expect(new TextDecoder().decode(parts["xl/workbook.xml"])).toContain('activeTab="1"');
  });
});
