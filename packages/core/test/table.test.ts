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
const tags: Field = { id: "f5", name: "Tags", type: "multiSelect", choices: [{ id: "t1", name: "red" }, { id: "t2", name: "Blue, Green" }] };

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

describe("table filters and sort boundaries", () => {
  const rows: Table["records"] = [
    { id: "both", cells: { f1: "Item 10", f2: 0, f3: true, f5: ["t1", "t2"] } },
    { id: "one", cells: { f1: "Item 2", f2: -1, f3: false, f5: ["t2"] } },
    { id: "none", cells: { f1: "Other", f5: [] } },
    { id: "absent", cells: {} },
  ];

  function filter(fieldId: string, op: Table["view"]["filters"][number]["op"], value: string) {
    const data = table(rows, { filters: [{ id: "filter", fieldId, op, value }] });
    return visibleRecords(data).map((r) => r.id);
  }

  it("matches whole choices, even when a label contains a comma", () => {
    expect(filter("f5", "is", " BLUE, GREEN ")).toEqual(["both", "one"]);
    expect(filter("f5", "is", "green")).toEqual([]);
  });

  it("excludes every row that contains the unwanted choice", () => {
    expect(filter("f5", "isNot", "red")).toEqual(["one", "none", "absent"]);
    expect(filter("f5", "isNot", "")).toEqual(["both", "one", "none", "absent"]);
  });

  it("distinguishes zero from a missing number and excludes the exact limit", () => {
    expect(filter("f2", "lt", "0")).toEqual(["one"]);
    expect(filter("f2", "isNotEmpty", "")).toEqual(["both", "one"]);
    expect(filter("f2", "gt", "")).toEqual(["both", "one", "none", "absent"]);
  });

  it("applies negative text and checkbox filters to blank cells", () => {
    expect(filter("f1", "notContains", "item")).toEqual(["none", "absent"]);
    expect(filter("f1", "contains", " ITEM ")).toEqual(["both", "one"]);
    expect(filter("f3", "isNot", "yes")).toEqual(["one", "none", "absent"]);
  });

  it("sorts numeric text naturally and preserves the order of tied empty cells", () => {
    const data = table(rows, { sorts: [{ fieldId: "f1", direction: "asc" }] });
    expect(visibleRecords(data).map((r) => r.id)).toEqual(["one", "both", "none", "absent"]);
    data.view.sorts = [{ fieldId: "f2", direction: "asc" }];
    expect(visibleRecords(data).map((r) => r.id)).toEqual(["one", "both", "none", "absent"]);
    expect(rows[0]!.id).toBe("both");
  });
});
