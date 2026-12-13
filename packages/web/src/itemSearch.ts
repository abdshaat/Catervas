import { pageTrail } from "./pageTree";
import type { FolderSummary, WorkspaceItemSummary } from "./workspaceItems";

/*
 * What the search box (the command bar) offers of a workspace's pages and spreadsheets. A page
 * is found by its name, and also by the names of the pages it sits inside; a spreadsheet by
 * its name and its folder's path.
 */

export type ItemSection = "Pages" | "Spreadsheets";

export interface ItemHit {
  itemId: string;
  label: string;
  /** Words that find it besides its label. */
  also: string;
  /** Where it is, shown quietly after the label, such as "Catervas › Board". */
  where: string;
  section: ItemSection;
}

export function itemHits(workspace: string, items: WorkspaceItemSummary[], folders: FolderSummary[]): ItemHit[] {
  const folderPaths = new Map(folders.map((folder) => [folder.id, folder.path]));
  return items.map((item) => {
    if (item.kind === "page") {
      const parents = pageTrail(items, item.id).map((page) => page.name);
      return {
        itemId: item.id,
        label: item.name,
        also: [workspace, ...parents].join(" "),
        where: [workspace, ...parents].join(" › "),
        section: "Pages",
      };
    }
    const path = item.folderId ? folderPaths.get(item.folderId) : undefined;
    return {
      itemId: item.id,
      label: item.name,
      also: path ? `${workspace} ${path}` : workspace,
      where: path ? `${workspace} › ${path.split("/").join(" › ")}` : workspace,
      section: "Spreadsheets",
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
