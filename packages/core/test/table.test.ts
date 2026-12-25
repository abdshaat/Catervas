import { describe, expect, it } from "vitest";
import {
  visibleRecords,
  type Field,
  type Table,
} from "../src/table.js";

const text: Field = { id: "f1", name: "Name", type: "text" };
const cost: Field = { id: "f2", name: "Cost", type: "number" };
const done: Field = { id: "f3", name: "Done", type: "checkbox" };
const kind: Field = { id: "f4", name: "Kind", type: "singleSelect", choices: [{ id: "c1", name: "Office" }, { id: "c2", name: "Travel" }] };
const tags: Field = { id: "f5", name: "Tags", type: "multiSelect", choices: [{ id: "t1", name: "red" }] };

function table(records: Table["records"], view: Partial<Table["view"]> = {}): Table {
  return {
    id: "tbl",
    name: "T",
    fields: [text, cost, done, kind, tags],
    records,
    view: { sorts: [], filters: [], hidden: [], widths: {}, ...view },
  };
}

describe("what the owner sees", () => {
  const records: Table["records"] = [
    { id: "r1", cells: { f1: "Paper", f2: 12, f4: "c1" } },
    { id: "r2", cells: { f1: "Train", f2: 30, f3: true, f4: "c2" } },
    { id: "r3", cells: { f1: "Hotel" } },
    { id: "r4", cells: { f1: "Ink", f2: 5, f4: "c1" } },
  ];

  it("sorts with empty cells last in both directions", () => {
    const up = visibleRecords(table(records, { sorts: [{ fieldId: "f2", direction: "asc" }] }));
    expect(up.map((record) => record.id)).toEqual(["r4", "r1", "r2", "r3"]);
    const down = visibleRecords(table(records, { sorts: [{ fieldId: "f2", direction: "desc" }] }));
    expect(down.map((record) => record.id)).toEqual(["r2", "r1", "r4", "r3"]);
  });

  it("filters, with every condition having to hold, and searches what is shown", () => {
    const office = visibleRecords(
      table(records, {
        filters: [
          { id: "a", fieldId: "f4", op: "is", value: "Office" },
          { id: "b", fieldId: "f2", op: "gt", value: "6" },
        ],
      }),
    );
    expect(office.map((record) => record.id)).toEqual(["r1"]);
    expect(visibleRecords(table(records, { filters: [{ id: "a", fieldId: "f2", op: "isEmpty", value: "" }] })).map((r) => r.id)).toEqual(["r3"]);
    expect(visibleRecords(table(records, { filters: [{ id: "a", fieldId: "f3", op: "is", value: "true" }] })).map((r) => r.id)).toEqual(["r2"]);
    expect(visibleRecords(table(records), "trav").map((record) => record.id)).toEqual(["r2"]);
    // A hidden field is not searched.
    expect(visibleRecords(table(records, { hidden: ["f4"] }), "trav")).toEqual([]);
  });
});
