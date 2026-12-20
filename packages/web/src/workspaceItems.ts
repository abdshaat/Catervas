import type { GroupView, WorkspaceItemSummary } from "@catervas/daemon";

/** An artifact kept in a workspace, as the daemon lists it. */
export type { WorkspaceItemSummary };

export type WorkspaceItemKind = WorkspaceItemSummary["kind"];

/** Items that open at /items/:id. A host without an item list returns null. */
export function itemsOf(group: GroupView): WorkspaceItemSummary[] | null {
  return Array.isArray(group.items) ? group.items.filter((item) => item.kind === "page" || item.kind === "sheet") : null;
}

/** The full list for the Artifacts place, paths and search. Ignore retired kinds in old workspaces. */
export function artifactsOf(group: GroupView): WorkspaceItemSummary[] {
  // A guide of the Context center is a page for agents, not an artifact (owner, 20 December 2026).
  return Array.isArray(group.items)
    ? group.items.filter((item) => (item.kind === "page" || item.kind === "sheet" || item.kind === "design_system") && !(item as { guide?: boolean }).guide)
    : [];
}

/** A workspace's guides of the Context center, the pages for agents, in the order the daemon lists them. */
export function guidesOf(group: GroupView): WorkspaceItemSummary[] {
  return Array.isArray(group.items) ? group.items.filter((item) => (item as { guide?: boolean }).guide === true) : [];
}

export type Makeable = "page" | "sheet";

export function itemWord(item: Pick<WorkspaceItemSummary, "kind">): Makeable {
  return item.kind === "sheet" ? "sheet" : "page";
}

export function itemLabel(item: Pick<WorkspaceItemSummary, "kind">): string {
  return item.kind === "design_system" ? "Design system" : item.kind === "sheet" ? "Sheet" : "Page";
}

export const MAKE_PLACEHOLDER: Record<Makeable, string> = {
  page: "Release notes, Plan…",
  sheet: "Budget, Orders…",
};

/** The artifacts made most recently, newest first, at most `limit` of them. */
export function recentItems(items: WorkspaceItemSummary[], limit: number): WorkspaceItemSummary[] {
  return [...items].sort((a, b) => b.createdAt - a.createdAt).slice(0, limit);
}
