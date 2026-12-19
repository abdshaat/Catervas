import { describe, expect, it } from "vitest";
import type { KanbanCardView } from "@catervas/daemon";
import { orderCards } from "../src/KanbanList";
import { parsePins, pinnableUrl, shownPins } from "../src/pins";
import { artifactsOf, itemsOf } from "../src/workspaceItems";
import type { GroupView } from "@catervas/daemon";

const card = (id: string, position: number, extra: Partial<KanbanCardView> = {}) =>
  ({ id, title: id, position, dueDate: null, assignee: null, labels: [], columnId: "c" , ...extra }) as KanbanCardView;

describe("the List view's order", () => {
  const cards = [
    card("b", 0, { dueDate: "2026-12-02", assignee: { kind: "agent", id: "a1", name: "Writer" } }),
    card("a", 1),
    card("c", 2, { dueDate: "2026-11-28", assignee: { kind: "owner" } }),
  ];

  it("keeps the board's order unless asked otherwise", () => {
    expect(orderCards(cards, "board").map((each) => each.id)).toEqual(["b", "a", "c"]);
  });

  it("orders by title, by due day with undated cards last, and by who has it with nobody last", () => {
    expect(orderCards(cards, "title").map((each) => each.id)).toEqual(["a", "b", "c"]);
    expect(orderCards(cards, "due").map((each) => each.id)).toEqual(["c", "b", "a"]);
    expect(orderCards(cards, "given").map((each) => each.id)).toEqual(["b", "c", "a"]);
  });
});

describe("pins", () => {
  it("only pins web addresses, adding https:// when it is left out", () => {
    expect(pinnableUrl("catervas.com")).toBe("https://catervas.com/");
    expect(pinnableUrl("http://example.org/a")).toBe("http://example.org/a");
    expect(pinnableUrl("javascript:alert(1)")).toBeNull();
    expect(pinnableUrl("file:///etc/passwd")).toBeNull();
  });

  it("keeps only well-formed pins from what was saved", () => {
    expect(parsePins('[{"kind":"item","id":"page_1"},{"kind":"link","url":"javascript:x","label":"x"},{"kind":"other"}]')).toEqual([{ kind: "item", id: "page_1" }]);
    expect(parsePins("not json")).toEqual([]);
    expect(parsePins(null)).toEqual([]);
  });

  it("passes over a pinned spreadsheet, from before spreadsheets left Catervas, and a deleted page, without a word", () => {
    const group = { items: [{ id: "page_1", kind: "page", name: "Plan" }, { id: "sht_1", kind: "spreadsheet", name: "Budget" }] } as unknown as GroupView;
    const saved = parsePins('[{"kind":"item","id":"sht_1"},{"kind":"item","id":"page_1"},{"kind":"item","id":"page_gone"},{"kind":"link","url":"https://catervas.com/","label":"Site"}]');
    expect(shownPins(saved, itemsOf(group) ?? [])).toEqual([
      { kind: "item", id: "page_1" },
      { kind: "link", url: "https://catervas.com/", label: "Site" },
    ]);
  });

  it("shows a pinned design system beside pinned pages, from the artifacts of the workspace (19 December 2026)", () => {
    const group = { items: [{ id: "page_1", kind: "page", name: "Plan" }, { id: "dsy_1", kind: "design_system", name: "Brand" }, { id: "sht_1", kind: "spreadsheet", name: "Budget" }] } as unknown as GroupView;
    const saved = parsePins('[{"kind":"item","id":"dsy_1"},{"kind":"item","id":"page_1"},{"kind":"item","id":"sht_1"}]');
    expect(shownPins(saved, artifactsOf(group))).toEqual([
      { kind: "item", id: "dsy_1" },
      { kind: "item", id: "page_1" },
    ]);
  });
});
