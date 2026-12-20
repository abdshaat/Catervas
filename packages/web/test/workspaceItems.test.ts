import { describe, expect, it } from "vitest";
import type { GroupView } from "@catervas/daemon";
import { artifactsOf, itemsOf, recentItems, recentWord, type WorkspaceItemSummary } from "../src/workspaceItems";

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

describe("a workspace's recently changed items", () => {
  it("lists those changed most recently first, however long ago they were made, and no more than asked", () => {
    const items = ["a", "b", "c", "d", "e", "f", "g"].map((id, at) => ({ ...item(id), createdAt: at, updatedAt: 100 - at }));
    expect(recentItems(items, 5).map((i) => i.id)).toEqual(["a", "b", "c", "d", "e"]);
    expect(recentItems(items.slice(5), 5).map((i) => i.id)).toEqual(["f", "g"]);
    expect(items.map((i) => i.id)).toEqual(["a", "b", "c", "d", "e", "f", "g"]);
  });

  it("puts an old artifact an agent just edited above one made a moment before", () => {
    const made = { ...item("page_new"), createdAt: 500, updatedAt: 500 };
    const edited = { ...item("page_old"), createdAt: 1, updatedAt: 600, updatedBy: "agt_1" };
    const untouched = { ...item("page_older"), createdAt: 2, updatedAt: 2 };
    expect(recentItems([untouched, made, edited], 5).map((i) => i.id)).toEqual(["page_old", "page_new", "page_older"]);
  });

  it("keeps the newer of two artifacts that changed at the same moment first", () => {
    const first = { ...item("page_a"), createdAt: 1, updatedAt: 9 };
    const second = { ...item("page_b"), createdAt: 2, updatedAt: 9 };
    expect(recentItems([first, second], 5).map((i) => i.id)).toEqual(["page_b", "page_a"]);
  });
});

describe("what the Home card says about an artifact's last change", () => {
  it("says Made for one that nobody changed after it was made, and Changed for one that was edited", () => {
    expect(recentWord({ ...item("page_a"), createdAt: 10, updatedAt: 10 })).toBe("Made");
    expect(recentWord({ ...item("page_a"), createdAt: 10, updatedAt: 10 + 5 * 60_000 })).toBe("Changed");
  });
});
