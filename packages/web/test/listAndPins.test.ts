import { describe, expect, it } from "vitest";
import { parsePins, pinnableUrl, shownPins } from "../src/pins";
import { artifactsOf, itemsOf } from "../src/workspaceItems";
import type { GroupView } from "@catervas/daemon";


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
