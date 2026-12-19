import { describe, expect, it } from "vitest";
import {
  buildPageTree,
  cannotMoveInto,
  dropPlace,
  dropZone,
  foldPath,
  indentFor,
  movedWords,
  pageTrail,
  placeOf,
  visibleRows,
  type PageNode,
} from "../src/pageTree";
import type { WorkspaceItemSummary } from "../src/workspaceItems";

const page = (id: string, parentId: string | null, position: number, emoji: string | null = null): WorkspaceItemSummary => ({
  id,
  kind: "page",
  name: id[0]!.toUpperCase() + id.slice(1),
  folderId: null,
  parentId,
  emoji,
  position,
  createdAt: 0,
  updatedAt: 0,
  updatedBy: null,
});

// board ─ design ─ screens ─ colours
//       └ cloud
// guide
// plus a spreadsheet, which is never in the tree.
const items: WorkspaceItemSummary[] = [
  page("guide", null, 1, "📘"),
  page("board", null, 0),
  page("cloud", "board", 1),
  page("design", "board", 0, "🎨"),
  page("screens", "design", 0),
  page("colours", "screens", 0),
  { id: "sheet", kind: "spreadsheet", name: "Budget", folderId: "f1", createdAt: 0, updatedAt: 0, updatedBy: null },
];

const shape = (nodes: PageNode[]): unknown => nodes.map((node) => (node.children.length ? { [node.page.id]: shape(node.children) } : node.page.id));

describe("the tree of pages", () => {
  it("builds the tree from the summaries, in the order the daemon gives, with only pages", () => {
    expect(shape(buildPageTree(items))).toEqual([{ board: [{ design: [{ screens: ["colours"] }] }, "cloud"] }, "guide"]);
    expect(buildPageTree(items)[0]!.children[0]!.children[0]!.depth).toBe(2);
  });

  it("puts a page whose parent is missing at the top level, and shows a chain that goes round once", () => {
    const lost = [page("orphan", "gone", 0), page("a", "b", 0), page("b", "a", 0)];
    const tree = buildPageTree(lost);
    const ids = visibleRows(tree, () => true).map((node) => node.page.id);
    expect(ids.sort()).toEqual(["a", "b", "orphan"]);
  });

  it("orders pages of no known place after the others, by name", () => {
    const loose = [page("zebra", null, 0), { ...page("apple", null, 0), position: undefined }, { ...page("mango", null, 0), position: undefined }];
    expect(shape(buildPageTree(loose))).toEqual(["zebra", "apple", "mango"]);
  });

  it("lists only the rows whose parents are open", () => {
    const tree = buildPageTree(items);
    expect(visibleRows(tree, (id) => id === "board").map((node) => node.page.id)).toEqual(["board", "design", "cloud", "guide"]);
    expect(visibleRows(tree, () => false).map((node) => node.page.id)).toEqual(["board", "guide"]);
  });

  it("moves each level 14 points in, and stops below the sixth level", () => {
    expect([0, 1, 2, 6, 7, 12].map(indentFor)).toEqual([0, 14, 28, 84, 84, 84]);
  });

  it("gives the pages a page sits inside, from the top down", () => {
    expect(pageTrail(items, "colours").map((each) => each.id)).toEqual(["board", "design", "screens"]);
    expect(pageTrail(items, "board")).toEqual([]);
    expect(pageTrail(items, "nothing")).toEqual([]);
  });
});

// Since 19 December 2026 the tree under Artifacts holds the design systems too, each kind inside the other.
describe("the tree of artifacts", () => {
  const system = (id: string, parentId: string | null, position: number): WorkspaceItemSummary => ({ ...page(id, parentId, position), kind: "design_system", emoji: null });
  // plan ─ brand (design system) ─ logo rules
  //      └ notes
  // shop (design system) ─ checkout
  const artifacts: WorkspaceItemSummary[] = [
    page("notes", "plan", 1),
    system("shop", null, 1),
    page("checkout", "shop", 0),
    page("plan", null, 0),
    system("brand", "plan", 0),
    page("logo rules", "brand", 0),
  ];

  it("builds one tree from pages and design systems, nested both ways, in the order of their places", () => {
    expect(shape(buildPageTree(artifacts))).toEqual([{ plan: [{ brand: ["logo rules"] }, "notes"] }, { shop: ["checkout"] }]);
    const kinds = visibleRows(buildPageTree(artifacts), () => true).map((node) => `${node.page.id}:${node.page.kind}`);
    expect(kinds).toEqual(["plan:page", "brand:design_system", "logo rules:page", "notes:page", "shop:design_system", "checkout:page"]);
  });

  it("follows the places when they change, design systems and pages alike", () => {
    const moved = artifacts.map((each) => (each.id === "shop" ? { ...each, position: 0 } : each.id === "plan" ? { ...each, position: 1 } : each));
    expect(shape(buildPageTree(moved)).map((node) => Object.keys(node as object)[0])).toEqual(["shop", "plan"]);
  });

  it("gives the trail through both kinds, and keeps a design system from going inside what is inside it", () => {
    expect(pageTrail(artifacts, "logo rules").map((each) => each.id)).toEqual(["plan", "brand"]);
    expect([...cannotMoveInto(artifacts, "plan")].sort()).toEqual(["brand", "logo rules", "notes", "plan"]);
    expect(dropPlace(artifacts, "shop", "brand", "inside")).toEqual({ parentId: "brand", before: null });
    expect(dropPlace(artifacts, "brand", "logo rules", "inside")).toBeNull();
  });

  it("shows a page inside a design system at the top level of a list of pages only", () => {
    const pagesOnly = artifacts.filter((each) => each.kind === "page");
    expect(shape(buildPageTree(pagesOnly))).toEqual(["checkout", "logo rules", { plan: ["notes"] }]);
  });
});

describe("folding a long path", () => {
  it("keeps a short path whole", () => {
    expect(foldPath(["Catervas", "Board"])).toEqual({ shown: ["Catervas", "Board"], folded: [] });
    expect(foldPath(["Catervas", "Board", "Design"])).toEqual({ shown: ["Catervas", "Board", "Design"], folded: [] });
  });

  it("keeps the first and last parts of a long one and folds the middle into one", () => {
    expect(foldPath(["Catervas", "Board", "Design", "Screens", "Colours"])).toEqual({
      shown: ["Catervas", "…", "Colours"],
      folded: ["Board", "Design", "Screens"],
    });
  });
});

describe("moving a page", () => {
  it("cannot go inside itself or its own pages", () => {
    expect([...cannotMoveInto(items, "design")].sort()).toEqual(["colours", "design", "screens"]);
    expect([...cannotMoveInto(items, "guide")]).toEqual(["guide"]);
  });

  it("knows where a page is, for Undo", () => {
    expect(placeOf(items, "design")).toEqual({ parentId: "board", before: "cloud" });
    expect(placeOf(items, "cloud")).toEqual({ parentId: "board", before: null });
    expect(placeOf(items, "board")).toEqual({ parentId: null, before: "guide" });
  });

  it("reads the middle of a row as inside, and its edges as the line between rows", () => {
    expect(dropZone(102, 100, 32)).toBe("before");
    expect(dropZone(116, 100, 32)).toBe("inside");
    expect(dropZone(130, 100, 32)).toBe("after");
    // Nearly a third of the row at each edge, so the line between rows is easy to hit.
    expect(dropZone(109, 100, 32)).toBe("before");
    expect(dropZone(123, 100, 32)).toBe("after");
  });

  it("works out where a drop puts the page, and refuses a drop into itself or one that changes nothing", () => {
    expect(dropPlace(items, "guide", "design", "inside")).toEqual({ parentId: "design", before: null });
    expect(dropPlace(items, "guide", "design", "before")).toEqual({ parentId: "board", before: "design" });
    expect(dropPlace(items, "guide", "design", "after")).toEqual({ parentId: "board", before: "cloud" });
    expect(dropPlace(items, "cloud", "board", "before")).toEqual({ parentId: null, before: "board" });
    expect(dropPlace(items, "design", "screens", "inside")).toBeNull();
    expect(dropPlace(items, "design", "colours", "after")).toBeNull();
    expect(dropPlace(items, "design", "design", "inside")).toBeNull();
    // Already just before "cloud", and already inside "board".
    expect(dropPlace(items, "design", "cloud", "before")).toBeNull();
    expect(dropPlace(items, "screens", "design", "inside")).toBeNull();
  });

  it("says where the page went", () => {
    expect(movedWords(items, "Guide", "design", "Catervas")).toBe("Moved “Guide” inside “Design”.");
    expect(movedWords(items, "Guide", null, "Catervas")).toBe("Moved “Guide” to the top level of Catervas.");
  });
});
