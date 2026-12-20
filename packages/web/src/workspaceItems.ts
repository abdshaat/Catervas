import type { GroupView, WorkspaceItemSummary } from "@catervas/daemon";

/** A page kept in a workspace, as the daemon lists it. */
export type { WorkspaceItemSummary };

export type WorkspaceItemKind = WorkspaceItemSummary["kind"];

/**
 * A workspace's pages, or null when this Catervas does not keep any yet. Spreadsheets, whiteboards and folders left
 * Catervas in December 2026; an entry of another kind, from an older Catervas, is left out. The daemon also lists the
 * workspace's design systems among its artifacts (kind "design_system"); they are left out here too, so that every
 * page screen and count of pages sees pages only. The Artifacts place, its tree and the path above a page read both
 * with `artifactsOf`.
 */
export function itemsOf(group: GroupView): WorkspaceItemSummary[] | null {
  const items = (group as GroupView & { items?: unknown }).items;
  return Array.isArray(items) ? (items as WorkspaceItemSummary[]).filter((item) => (item.kind as string) === "page") : null;
}

/** A workspace's artifacts, its pages and its design systems, as the daemon lists them, for the Artifacts place, its tree and search. */
export function artifactsOf(group: GroupView): WorkspaceItemSummary[] {
  const items = (group as GroupView & { items?: unknown }).items;
  // A guide of the Context center is a page for agents, not an artifact (owner, 20 December 2026).
  return Array.isArray(items)
    ? (items as WorkspaceItemSummary[]).filter((item) => ((item.kind as string) === "page" || (item.kind as string) === "design_system") && !(item as { guide?: boolean }).guide)
    : [];
}

/** A workspace's guides of the Context center, the pages for agents, in the order the daemon lists them. */
export function guidesOf(group: GroupView): WorkspaceItemSummary[] {
  const items = (group as GroupView & { items?: unknown }).items;
  return Array.isArray(items) ? (items as WorkspaceItemSummary[]).filter((item) => (item as { guide?: boolean }).guide === true) : [];
}

/**
 * What can be made in a workspace: a page. Slides and creatives left Catervas on 13 December 2026, and spreadsheets
 * in December 2026.
 */
export type Makeable = "page";

/** What an item is, in the owner's words. */
export function itemWord(_item: Pick<WorkspaceItemSummary, "kind">): Makeable {
  return "page";
}

/** What an item is, as a label that begins with a capital: "Page", or "Design system" for a design system. */
export function itemLabel(item: Pick<WorkspaceItemSummary, "kind">): string {
  return item.kind === "design_system" ? "Design system" : "Page";
}

/** The words the form that makes a page uses. */
export const MAKE_PLACEHOLDER: Record<Makeable, string> = {
  page: "Release notes, Plan…",
};

/** The pages made most recently, newest first, at most `limit` of them. */
export function recentItems(items: WorkspaceItemSummary[], limit: number): WorkspaceItemSummary[] {
  return [...items].sort((a, b) => b.createdAt - a.createdAt).slice(0, limit);
}
