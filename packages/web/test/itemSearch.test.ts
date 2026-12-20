import { readFileSync } from "node:fs";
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
  it("lists pages under Artifacts, with the pages they sit inside as where they are", () => {
    expect(hits.find((hit) => hit.itemId === "p3")).toEqual({
      itemId: "p3",
      label: "Colours",
      also: "Catervas Board Design",
      where: "Catervas › Board › Design",
      section: "Artifacts",
    });
    expect(hits.map((hit) => hit.section)).toEqual(["Artifacts", "Artifacts", "Artifacts"]);
  });

  it("lists both kinds in the one section Artifacts: a design system says it is one, and shows its path both ways", () => {
    // A design system inside a page, and a page inside the design system.
    const system: WorkspaceItemSummary = { ...base, id: "dsy_1", kind: "design_system", name: "Brand", parentId: "p1", path: "Board/Brand", emoji: null, position: 1 };
    const inside: WorkspaceItemSummary = { ...base, id: "p4", kind: "page", name: "Logo rules", parentId: "dsy_1", path: "Board/Brand/Logo rules", emoji: null, position: 0 };
    const all = itemHits("Catervas", [...items, system, inside]);
    expect(new Set(all.map((hit) => hit.section))).toEqual(new Set(["Artifacts"]));
    expect(all.filter((hit) => matchesQuery(hit, "brand")).map((hit) => hit.itemId)).toEqual(["dsy_1", "p4"]);
    expect(all.find((hit) => hit.itemId === "dsy_1")).toEqual({
      itemId: "dsy_1",
      label: "Brand",
      also: "Catervas Board design system",
      where: "Catervas › Board · Design system",
      section: "Artifacts",
    });
    expect(all.find((hit) => hit.itemId === "p4")!.where).toBe("Catervas › Board › Brand");
    expect(all.filter((hit) => matchesQuery(hit, "design system")).map((hit) => hit.itemId)).toEqual(["dsy_1"]);
  });

  it("finds a page by its name, in any case, and by the pages it sits inside", () => {
    expect(find("colo")).toEqual(["Colours"]);
    expect(find("DESIGN")).toEqual(["Design", "Colours"]);
    expect(find("design colours")).toEqual(["Colours"]);
    expect(find("nothing like it")).toEqual([]);
  });
});

describe("the command bar's sections", () => {
  it("has one section Artifacts for pages and design systems, where it had Pages and Design systems", () => {
    const bar = readFileSync(new URL("../src/CommandBar.tsx", import.meta.url), "utf8");
    const sections = /const SECTIONS: Entry\["section"\]\[\] = \[([^\]]*)\]/.exec(bar)![1]!;
    expect(sections).toBe('"Agents", "Go to", "Workspaces", "Artifacts", "Threads", "Actions"');
    // Every artifact the bar finds, by its name or by its text, goes in that section.
    expect(bar).not.toMatch(/section: (system \? )?"(Pages|Design systems)"/);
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
