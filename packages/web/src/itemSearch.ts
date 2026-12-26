import { pagesById, pageTrail } from "./pageTree";
import { itemLabel, type WorkspaceItemSummary } from "./workspaceItems";

/*
 * What the search box (the command bar) offers of a workspace's artifacts, its pages and design systems, in one
 * section "Artifacts" (19 December 2026; until then pages and design systems had a section each). Each is found by
 * its name, and also by the names of the artifacts it sits inside, which show as where it is. A design system also
 * says that it is one.
 */

export type ItemSection = "Artifacts";

export interface ItemHit {
  itemId: string;
  label: string;
  /** Words that find it besides its label. */
  also: string;
  /** Where it is, shown quietly after the label, such as "Catervas › Board". */
  where: string;
  section: ItemSection;
}

export function itemHits(workspace: string, items: WorkspaceItemSummary[]): ItemHit[] {
  const byId = pagesById(items);
  return items.map((item) => {
    const parents = pageTrail(items, item.id, byId).map((page) => page.name);
    const kind = item.kind === "page" ? "" : itemLabel(item);
    return {
      itemId: item.id,
      label: item.name,
      also: [workspace, ...parents, ...(kind ? [kind.toLowerCase()] : [])].join(" "),
      where: `${[workspace, ...parents].join(" › ")}${kind ? ` · ${kind}` : ""}`,
      section: "Artifacts",
    };
  });
}

/** Whether every word typed is somewhere in the entry's label or its other words, in any case. */
export function matchesQuery(entry: { label: string; also?: string }, query: string): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const text = `${entry.label} ${entry.also ?? ""}`.toLowerCase();
  return words.every((word) => text.includes(word));
}

/**
 * How well an entry matches what was typed, lowest first: its name exactly, its name starting with it, a word of
 * its name starting with it, its name holding it somewhere, and last a match only on where it is. So searching
 * "roadmap" puts the page called Roadmap before the pages inside it, which match only by their place; until
 * 2026-11-19 they came first, in the order they were made.
 */
export function queryRank(entry: { label: string }, query: string): number {
  const typed = query.trim().toLowerCase();
  const label = entry.label.toLowerCase();
  if (typed === "") return 0;
  if (label === typed) return 0;
  if (label.startsWith(typed)) return 1;
  if (label.split(/[\s:,.()/-]+/).some((word) => word.startsWith(typed))) return 2;
  if (label.includes(typed)) return 3;
  return 4;
}
