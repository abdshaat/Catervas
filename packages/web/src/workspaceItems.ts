import type { GroupView, WorkspaceItemSummary } from "@catervas/daemon";

/** A page kept in a workspace, as the daemon lists it. */
export type { WorkspaceItemSummary };

export type WorkspaceItemKind = WorkspaceItemSummary["kind"];

/**
 * A workspace's pages, or null when this Catervas does not keep any yet. Spreadsheets, whiteboards and folders left
 * Catervas in December 2026; an entry of another kind, from an older Catervas, is left out.
 */
export function itemsOf(group: GroupView): WorkspaceItemSummary[] | null {
  const items = (group as GroupView & { items?: unknown }).items;
  return Array.isArray(items) ? (items as WorkspaceItemSummary[]).filter((item) => (item.kind as string) === "page") : null;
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

/** The same, as a label that begins with a capital. */
export function itemLabel(_item: Pick<WorkspaceItemSummary, "kind">): string {
  return "Page";
}

/** The words the form that makes a page uses. */
export const MAKE_PLACEHOLDER: Record<Makeable, string> = {
  page: "Release notes, Plan…",
};

/** The pages made most recently, newest first, at most `limit` of them. */
export function recentItems(items: WorkspaceItemSummary[], limit: number): WorkspaceItemSummary[] {
  return [...items].sort((a, b) => b.createdAt - a.createdAt).slice(0, limit);
}
