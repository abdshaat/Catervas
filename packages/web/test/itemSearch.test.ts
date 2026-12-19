import { describe, expect, it } from "vitest";
import { itemHits, matchesQuery, queryRank } from "../src/itemSearch";
import type { WorkspaceItemSummary } from "../src/workspaceItems";

const base = { createdAt: 0, updatedAt: 0, updatedBy: null };
const items: WorkspaceItemSummary[] = [
  { ...base, id: "p1", kind: "page", name: "Board", parentId: null, path: "Board", emoji: null, position: 0 },
  { ...base, id: "p2", kind: "page", name: "Design", parentId: "p1", path: "Board/Design", emoji: "🎨", position: 0 },
  { ...base, id: "p3", kind: "page", name: "Colours", parentId: "p2", path: "Board/Design/Colours", emoji: null, position: 0 },
];
const hits = itemHits("Catervas", items);
const find = (query: string) => hits.filter((hit) => matchesQuery(hit, query)).map((hit) => hit.label);

describe("the search box finding pages", () => {
  it("lists pages under Pages, with the pages they sit inside as where they are", () => {
    expect(hits.find((hit) => hit.itemId === "p3")).toEqual({
      itemId: "p3",
      label: "Colours",
      also: "Catervas Board Design",
      where: "Catervas › Board › Design",
      section: "Pages",
    });
    expect(hits.map((hit) => hit.section)).toEqual(["Pages", "Pages", "Pages"]);
  });

  it("lists a design system under Design systems, saying it is one, and finds it by its name", () => {
    const system: WorkspaceItemSummary = { ...base, id: "dsy_1", kind: "design_system", name: "Brand", parentId: "p1", path: "Board/Brand", emoji: null, position: 1 };
    const found = itemHits("Catervas", [...items, system]).filter((hit) => matchesQuery(hit, "brand"));
    expect(found).toEqual([{ itemId: "dsy_1", label: "Brand", also: "Catervas design system", where: "Catervas · Design system", section: "Design systems" }]);
  });

  it("finds a page by its name, in any case, and by the pages it sits inside", () => {
    expect(find("colo")).toEqual(["Colours"]);
    expect(find("DESIGN")).toEqual(["Design", "Colours"]);
    expect(find("design colours")).toEqual(["Colours"]);
    expect(find("nothing like it")).toEqual([]);
  });
});

describe("queryRank", () => {
  it("puts the page whose name matches before pages that match only by where they are", () => {
    const pages = [
      { label: "Connected pages", also: "Catervas Start here Product Roadmap" },
      { label: "Jobs screen", also: "Catervas Start here Product Roadmap" },
      { label: "Roadmap", also: "Catervas Start here Product" },
    ];
    const sorted = [...pages].sort((a, b) => queryRank(a, "roadmap") - queryRank(b, "roadmap"));
    expect(sorted[0]!.label).toBe("Roadmap");
  });

  it("puts a name that starts with the words before one that only holds them", () => {
    expect(queryRank({ label: "Screen design" }, "screen")).toBeLessThan(queryRank({ label: "Jobs screen" }, "screen"));
    expect(queryRank({ label: "Colours" }, "colours")).toBe(0);
  });
});
