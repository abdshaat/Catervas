import { describe, expect, it } from "vitest";
import type { GroupView } from "@catervas/daemon";
import { itemsOf, recentItems, type WorkspaceItemSummary } from "../src/workspaceItems";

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
