import { describe, expect, it } from "vitest";
import { previewOf } from "../src/filePreview";

// Since 2026-11-25 a card on the Sheets screen shows what the file looks like from outside.
describe("what a file looks like from outside", () => {
  const fields = ["Name", "Email", "Status", "Paid", "Seats", "Notes", "Hidden"].map((name, index) => ({
    id: `f${index}`,
    name,
    type: name === "Paid" ? "checkbox" : name === "Status" ? "singleSelect" : name === "Seats" ? "number" : "text",
    ...(name === "Status" && { choices: [{ id: "c1", name: "Active" }] }),
  }));
  const book = (records: { id: string; cells: Record<string, unknown> }[], hidden: string[] = []) => ({
    kind: "tables",
    tables: [{ id: "t1", name: "Table 1", fields, records, view: { sorts: [], filters: [], hidden, widths: {} } }],
  });

  it("shows the top left five by five of a spreadsheet: the field names, then the first four records", () => {
    const records = Array.from({ length: 6 }, (_, index) => ({ id: `r${index}`, cells: { f0: `Row ${index}`, f2: "c1", f3: true, f4: 3 } }));
    const preview = previewOf(book(records));
    expect(preview).toEqual({
      kind: "sheet",
      columns: ["Name", "Email", "Status", "Paid", "Seats"],
      rows: [0, 1, 2, 3].map((index) => [`Row ${index}`, "", "Active", "✓", "3"]),
    });
  });

  it("leaves out hidden fields and fills a new spreadsheet with empty rows", () => {
    const preview = previewOf(book([], ["f1"]));
    expect(preview.kind === "sheet" && preview.columns).toEqual(["Name", "Status", "Paid", "Seats", "Notes"]);
    expect(preview.kind === "sheet" && preview.rows).toEqual(Array.from({ length: 4 }, () => ["", "", "", "", ""]));
  });

  it("shows nothing for what it cannot read, such as the slides that left Catervas on 13 December 2026", () => {
    const page = { id: "p1", background: "#FFFFFF", pieces: [] };
    expect(previewOf({ as: "slides", size: { w: 1920, h: 1080 }, colours: [], pages: [page] })).toEqual({ kind: "none" });
    expect(previewOf(null)).toEqual({ kind: "none" });
    expect(previewOf({ cells: {} })).toEqual({ kind: "none" });
  });
});
