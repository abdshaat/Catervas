import type { WorkspaceItemSummary } from "./workspaceItems";

/*
 * A workspace's pages as a tree (connected pages, stage 2b): pages sit inside pages, to any depth. Everything here works on the summaries the daemon lists, so the sidebar, the path above a page's
 * title, the "Move to…" dialog and dragging in the sidebar all agree on one tree.
 */

export type PageSummary = WorkspaceItemSummary & { kind: "page" };

/** One page of the tree, with the pages inside it in their order. */
export interface PageNode {
  page: PageSummary;
  children: PageNode[];
  /** How many pages it sits inside: 0 at the top level. */
  depth: number;
}

/** Each level of the tree sits this much further in, as folders do. */
export const PAGE_STEP = 14;
/** Below this level the rows stop moving in, so that deep trees still fit the sidebar. */
export const DEEPEST_INDENT = 6;

/** How far in a row of this depth sits, in points, beyond where the top level sits. */
export function indentFor(depth: number): number {
  return Math.min(Math.max(depth, 0), DEEPEST_INDENT) * PAGE_STEP;
}

export function pagesOf(items: WorkspaceItemSummary[]): PageSummary[] {
  return items.filter((item): item is PageSummary => item.kind === "page");
}

/** The page a page sits inside, as far as this list knows: one it cannot find is taken as the top level. */
function parentIn(byId: Map<string, PageSummary>, page: PageSummary): string | null {
  const parent = page.parentId ?? null;
  return parent !== null && byId.has(parent) && parent !== page.id ? parent : null;
}

/** Pages beside each other: by the place the daemon gives them, then by name. */
function bySiblingOrder(a: PageSummary, b: PageSummary): number {
  return (a.position ?? Number.MAX_SAFE_INTEGER) - (b.position ?? Number.MAX_SAFE_INTEGER) || a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
}

/**
 * The tree of a workspace's pages. A page whose parent is missing from the list sits at the top level, and a
 * chain that goes round (which the daemon refuses, but a list caught halfway through a change might hold) is cut
 * where it would repeat, so every page shows exactly once.
 */
export function buildPageTree(items: WorkspaceItemSummary[]): PageNode[] {
  const pages = pagesOf(items);
  const byId = new Map(pages.map((page) => [page.id, page]));
  const inside = new Map<string | null, PageSummary[]>();
  for (const page of pages) {
    const parent = parentIn(byId, page);
    inside.set(parent, [...(inside.get(parent) ?? []), page]);
  }
  const placed = new Set<string>();
  const build = (parent: string | null, depth: number): PageNode[] =>
    [...(inside.get(parent) ?? [])].sort(bySiblingOrder).flatMap((page) => {
      if (placed.has(page.id)) return [];
      placed.add(page.id);
      return [{ page, depth, children: build(page.id, depth + 1) }];
    });
  const tree = build(null, 0);
  // Pages caught in a chain that goes round are reached from no top-level page; they are shown at the top level.
  for (const page of [...pages].sort(bySiblingOrder)) {
    if (!placed.has(page.id)) {
      placed.add(page.id);
      tree.push({ page, depth: 0, children: build(page.id, 1) });
    }
  }
  return tree;
}

/** The tree as one list, from the top down, with only the pages whose parents are all open. */
export function visibleRows(tree: PageNode[], isOpen: (id: string) => boolean): PageNode[] {
  const out: PageNode[] = [];
  const walk = (nodes: PageNode[]) => {
    for (const node of nodes) {
      out.push(node);
      if (node.children.length > 0 && isOpen(node.page.id)) walk(node.children);
    }
  };
  walk(tree);
  return out;
}

/** The pages a page sits inside, from the top down, not including itself. An unknown page gives an empty list. */
export function pageTrail(items: WorkspaceItemSummary[], pageId: string): PageSummary[] {
  const byId = new Map(pagesOf(items).map((page) => [page.id, page]));
  const trail: PageSummary[] = [];
  const seen = new Set([pageId]);
  let at = byId.get(pageId);
  while (at) {
    const parent = parentIn(byId, at);
    if (parent === null || seen.has(parent)) break;
    seen.add(parent);
    at = byId.get(parent)!;
    trail.unshift(at);
  }
  return trail;
}

/** A page and every page inside it, to any depth: the places it cannot be moved into. */
export function cannotMoveInto(items: WorkspaceItemSummary[], pageId: string): Set<string> {
  const pages = pagesOf(items);
  const out = new Set([pageId]);
  // Each round takes in the pages whose parent is already in; a page is taken in once, so this always ends.
  let grew = true;
  while (grew) {
    grew = false;
    for (const page of pages) {
      if (!out.has(page.id) && page.parentId != null && out.has(page.parentId)) {
        out.add(page.id);
        grew = true;
      }
    }
  }
  return out;
}

/**
 * A path folded to fit: up to `most` parts are shown as they are; a longer one keeps its first and last parts and
 * folds those between into one "…", which opens a short list of them.
 */
export function foldPath<T>(parts: T[], most = 3): { shown: (T | "…")[]; folded: T[] } {
  if (parts.length <= most) return { shown: [...parts], folded: [] };
  return { shown: [parts[0]!, "…", parts[parts.length - 1]!], folded: parts.slice(1, -1) };
}

/** The pages beside a page, in their order: those inside the same page, or the top level. */
export function siblingsOf(items: WorkspaceItemSummary[], parentId: string | null): PageSummary[] {
  const pages = pagesOf(items);
  const byId = new Map(pages.map((page) => [page.id, page]));
  return pages.filter((page) => parentIn(byId, page) === parentId).sort(bySiblingOrder);
}

/** Where a page is: the page it sits inside, and the page after it there (null when it is the last), for Undo. */
export function placeOf(items: WorkspaceItemSummary[], pageId: string): { parentId: string | null; before: string | null } | null {
  const page = pagesOf(items).find((each) => each.id === pageId);
  if (!page) return null;
  const byId = new Map(pagesOf(items).map((each) => [each.id, each]));
  const parentId = parentIn(byId, page);
  const siblings = siblingsOf(items, parentId);
  const next = siblings[siblings.findIndex((each) => each.id === pageId) + 1];
  return { parentId, before: next?.id ?? null };
}

/** Where a dragged page is dropped on a row: just above it, inside it, or just below it. */
export type PageDrop = "before" | "inside" | "after";

/**
 * Which of the three a pointer at `y` points to, on a row from `top` of `height`: the middle 40% of the row is
 * "inside", and 30% at each edge is the line between rows. A quarter at each edge (stage 2b) was found hard to hit
 * in a 32-point row, so a drop meant for between rows went inside.
 */
export function dropZone(y: number, top: number, height: number): PageDrop {
  const at = (y - top) / Math.max(1, height);
  return at < 0.3 ? "before" : at > 0.7 ? "after" : "inside";
}

/**
 * What a drop would do, as the place it puts the page: the page it would sit inside, and the page it would go just
 * before (null for after the last). Null when the drop is not allowed (inside itself or its own pages) or would
 * change nothing.
 */
export function dropPlace(
  items: WorkspaceItemSummary[],
  moving: string,
  target: string,
  drop: PageDrop,
): { parentId: string | null; before: string | null } | null {
  if (cannotMoveInto(items, moving).has(target)) return null;
  const pages = pagesOf(items);
  const targetPage = pages.find((page) => page.id === target);
  if (!targetPage) return null;
  let place: { parentId: string | null; before: string | null };
  if (drop === "inside") {
    place = { parentId: target, before: null };
  } else {
    const byId = new Map(pages.map((page) => [page.id, page]));
    const parentId = parentIn(byId, targetPage);
    const siblings = siblingsOf(items, parentId).filter((page) => page.id !== moving);
    const at = siblings.findIndex((page) => page.id === target) + (drop === "after" ? 1 : 0);
    place = { parentId, before: siblings[at]?.id ?? null };
  }
  const now = placeOf(items, moving);
  if (now && now.parentId === place.parentId && now.before === place.before) return null;
  return place;
}

/** The words of the notice after a move: where the page went. */
export function movedWords(items: WorkspaceItemSummary[], pageName: string, parentId: string | null, workspace: string): string {
  const parent = parentId === null ? undefined : pagesOf(items).find((page) => page.id === parentId);
  return parent ? `Moved “${pageName}” inside “${parent.name}”.` : `Moved “${pageName}” to the top level of ${workspace}.`;
}

/**
 * The one line to move so that the inner pages shown in an editor (`shown`, in their order there) take the order
 * the workspace's list gives (`wanted`): the page, and the page to put it just before, or, when it goes last, the
 * page to put it just after. Null when the order is already the same, or when one move cannot make it so.
 */
export function lineToMove(shown: string[], wanted: string[]): { id: string; before: string | null; after: string | null } | null {
  const want = wanted.filter((id) => shown.includes(id));
  if (want.length !== shown.length || want.every((id, index) => id === shown[index])) return null;
  for (const id of shown) {
    const rest = shown.filter((each) => each !== id);
    const wantRest = want.filter((each) => each !== id);
    if (!rest.every((each, index) => each === wantRest[index])) continue;
    const at = want.indexOf(id);
    return { id, before: want[at + 1] ?? null, after: at + 1 < want.length ? null : (want[at - 1] ?? null) };
  }
  return null;
}

/** The kind of data a page dragged in the sidebar carries, so that a drop of anything else is ignored. */
export const PAGE_DRAG_TYPE = "application/x-catervas-page";
