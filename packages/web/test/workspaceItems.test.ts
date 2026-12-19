import { describe, expect, it } from "vitest";
import type { GroupView } from "@catervas/daemon";
import { artifactsOf, itemsOf, recentItems, type WorkspaceItemSummary } from "../src/workspaceItems";

const item = (id: string): WorkspaceItemSummary => ({
  id,
  kind: "page",
  name: id,
  createdAt: 0,
  updatedAt: 0,
  updatedBy: null,
});

describe("a workspace's items", () => {
  it("lists only pages, leaving out a spreadsheet an older Catervas still sends", () => {
    const sheet = { ...item("sht_1"), kind: "spreadsheet" } as unknown as WorkspaceItemSummary;
    const group = { items: [item("page_a"), sheet, item("page_b")] } as unknown as GroupView;
    expect(itemsOf(group)?.map((each) => each.id)).toEqual(["page_a", "page_b"]);
  });

  it("says when this Catervas keeps no items at all", () => {
    expect(itemsOf({} as GroupView)).toBeNull();
    expect(artifactsOf({} as GroupView)).toEqual([]);
  });

  it("leaves design systems out of the pages, and lists them among the artifacts for search", () => {
    // A design system's id says nothing of its kind: the first one of a workspace has "dsy_" and the workspace's id.
    const system = { ...item("dsy_grp_a"), kind: "design_system", parentId: "doc_a", position: 1 } as WorkspaceItemSummary;
    const sheet = { ...item("sht_1"), kind: "spreadsheet" } as unknown as WorkspaceItemSummary;
    const group = { items: [item("doc_a"), system, sheet] } as unknown as GroupView;
    expect(itemsOf(group)?.map((each) => each.id)).toEqual(["doc_a"]);
    expect(artifactsOf(group).map((each) => [each.id, each.kind])).toEqual([
      ["doc_a", "page"],
      ["dsy_grp_a", "design_system"],
    ]);
  });
});

describe("a workspace's newest items", () => {
  it("lists those made most recently first, however recently the others changed, and no more than asked", () => {
    const items = ["a", "b", "c", "d", "e", "f", "g"].map((id, at) => ({ ...item(id), createdAt: at, updatedAt: 100 - at }));
    expect(recentItems(items, 5).map((i) => i.id)).toEqual(["g", "f", "e", "d", "c"]);
    expect(recentItems(items.slice(0, 2), 5).map((i) => i.id)).toEqual(["b", "a"]);
    expect(items.map((i) => i.id)).toEqual(["a", "b", "c", "d", "e", "f", "g"]);
  });
});
