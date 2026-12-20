import { useEffect, useState } from "react";
import type { WorkspaceTab } from "./store";

/**
 * The tabs a workspace's page always shows, the owner's wish of 2026-11-27: Overview, Board and Artifacts (Settled in
 * place of Board since threads, 19 December 2026). Sheets ("files") was one of them until spreadsheets left Catervas in
 * December 2026, and Artifacts was Pages until 19 December 2026.
 * Every other tab, such as Calendar or Schedule, is added to the row from its + button.
 */
export const MAIN_TABS: WorkspaceTab[] = ["overview", "settled", "artifacts"];

/**
 * Every tab a workspace's page can have. The tab "design-system" shows one design system, opened from the Artifacts
 * place, and is never added to the row.
 */
export const ALL_TABS: WorkspaceTab[] = ["overview", "goal", "jobs", "activity", "artifacts", "design-system", "context", "access", "members", "settings", "settled"];

/** Tabs saved under names of before 19 December 2026, as the tab each is now. */
const OLD_TABS: Record<string, WorkspaceTab> = { pages: "artifacts", "design-system": "artifacts", files: "artifacts", items: "artifacts" };

export const ADDED_TABS_KEY = "catervas.workspace.tabs";

/** The tabs the person added to the row, as saved in this browser; anything that is not an extra tab is left out. */
export function addedTabsFrom(saved: string | null, known: readonly WorkspaceTab[]): WorkspaceTab[] {
  try {
    const parsed = saved === null ? [] : (JSON.parse(saved) as unknown);
    if (!Array.isArray(parsed)) return [];
    const added = parsed
      .map((each) => (typeof each === "string" && OLD_TABS[each] ? OLD_TABS[each] : each))
      .filter((each): each is WorkspaceTab => known.includes(each as WorkspaceTab) && !MAIN_TABS.includes(each as WorkspaceTab));
    return [...new Set(added)];
  } catch {
    return [];
  }
}

/**
 * Which of the offered tabs the row shows, in their usual order, and which wait behind +. The open tab is always in
 * the row, even one the person did not add, such as Schedule opened from the sidebar, so the row says where they are.
 * `visiting` is that tab when it is shown only because it is open.
 */
export function tabRow(
  offered: readonly WorkspaceTab[],
  added: readonly WorkspaceTab[],
  open: WorkspaceTab,
): { row: WorkspaceTab[]; extra: WorkspaceTab[]; visiting: WorkspaceTab | null } {
  const kept = (tab: WorkspaceTab) => MAIN_TABS.includes(tab) || added.includes(tab);
  const visiting = offered.includes(open) && !kept(open) ? open : null;
  return {
    row: offered.filter((tab) => kept(tab) || tab === visiting),
    extra: offered.filter((tab) => !kept(tab)),
    visiting,
  };
}

const listeners = new Set<(added: WorkspaceTab[]) => void>();

function readAdded(): WorkspaceTab[] {
  try {
    return addedTabsFrom(localStorage.getItem(ADDED_TABS_KEY), ALL_TABS);
  } catch {
    return [];
  }
}

function saveAdded(next: WorkspaceTab[]): void {
  try {
    localStorage.setItem(ADDED_TABS_KEY, JSON.stringify(next));
  } catch {
    // The choice still holds for this visit.
  }
  for (const listener of listeners) listener(next);
}

/** The tabs the person added to the row, remembered in this browser for every workspace, and the way to change them. */
export function useAddedTabs(): [WorkspaceTab[], (next: WorkspaceTab[]) => void] {
  const [added, setAdded] = useState<WorkspaceTab[]>(readAdded);
  useEffect(() => {
    listeners.add(setAdded);
    return () => {
      listeners.delete(setAdded);
    };
  }, []);
  return [added, saveAdded];
}
