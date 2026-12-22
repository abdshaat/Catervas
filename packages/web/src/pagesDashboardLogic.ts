import type { WorkspaceItemSummary } from "@catervas/daemon";
import type { Pin } from "./pins";
import { RECENT_DAYS, type ArtifactKindChoice, type PagesList } from "./placeLists";

/** An artifact as the Artifacts place lists it: the page or design system, and who changed it last in words. */
export interface DashboardPage {
  page: WorkspaceItemSummary;
  /**
   * "You", an agent's name or a person's name. Empty for a design system, whose list does not say who changed it
   * last.
   */
  changedBy: string;
  /** Whether an agent changed it last, so that the list can be narrowed to agents' work. */
  byAgent: boolean;
}

/** Who the dashboard may show: everyone, or only what agents or people changed last. */
export type ChangedByFilter = "anyone" | "agents" | "people";

/** How many recently changed pages the dashboard shows as cards. */
export const RECENT_COUNT = 6;

/** Who changed a page last, in words. */
export function changedByWords(page: WorkspaceItemSummary, agentNames: Map<string, string>, myPersonId: string | null): string {
  if (page.updatedBy) return agentNames.get(page.updatedBy) ?? "An agent";
  if (page.updatedByPerson) return page.updatedByPerson.id === myPersonId ? "You" : page.updatedByPerson.name;
  return "You";
}

/**
 * Whether an artifact matches what the person typed: its name, the artifacts it sits inside (its path, with or
 * without the slashes), or who changed it last.
 */
export function matchesQuery(entry: DashboardPage, query: string): boolean {
  const words = query.trim().toLowerCase();
  if (words === "") return true;
  const path = entry.page.path ?? entry.page.name;
  return `${path} ${path.split("/").join(" / ")} ${path.split("/").join(" ")} ${entry.page.name} ${entry.changedBy}`.toLowerCase().includes(words);
}

/** What a dashboard shows: the pinned items, the ones changed most recently, every match, and how many there are in all. */
export interface DashboardView {
  pinned: DashboardPage[];
  recent: DashboardPage[];
  all: DashboardPage[];
  total: number;
}

/**
 * The pinned items in the order they were pinned, the items changed most recently, and every item, newest change
 * first, narrowed to the list chosen in the column, what was typed and what else the screen asks for.
 */
function dashboardOf(
  entries: DashboardPage[],
  options: { pins: Pin[]; query: string; list?: PagesList; now?: number; narrowed: (entry: DashboardPage) => boolean; filtering: boolean },
): DashboardView {
  entries.sort((a, b) => b.page.updatedAt - a.page.updatedAt);
  const list = options.list ?? "all";
  const since = (options.now ?? Date.now()) - RECENT_DAYS * 24 * 60 * 60 * 1000;
  const inList = (entry: DashboardPage): boolean =>
    list === "all" ||
    (list === "mine" && entry.changedBy === "You") ||
    (list === "pinned" && options.pins.some((pin) => pin.kind === "item" && pin.id === entry.page.id)) ||
    (list === "recent" && entry.page.updatedAt >= since);
  const shown = entries.filter((entry) => inList(entry) && matchesQuery(entry, options.query) && options.narrowed(entry));
  const byId = new Map(shown.map((entry) => [entry.page.id, entry]));
  const pinned = options.pins.flatMap((pin) => (pin.kind === "item" && byId.has(pin.id) ? [byId.get(pin.id)!] : []));
  // Searching, or a list chosen in the column, shows every match in one list, so the cards above it would only repeat it.
  const searching = options.query.trim() !== "" || options.filtering || list !== "all";
  return { pinned: searching ? [] : pinned, recent: searching ? [] : shown.slice(0, RECENT_COUNT), all: shown, total: entries.length };
}

function entryOf(item: WorkspaceItemSummary, agentNames: Map<string, string>, myPersonId: string | null): DashboardPage {
  // The daemon does not say who changed a design system last, so the list says nothing rather than "You".
  if (item.kind === "design_system") return { page: item, changedBy: "", byAgent: false };
  return { page: item, changedBy: changedByWords(item, agentNames, myPersonId), byAgent: item.updatedBy !== null && item.updatedBy !== undefined };
}

/**
 * What the Pages dashboard shows for a workspace: the pinned pages in the order they were pinned, the pages
 * changed most recently, and every page, newest change first. An item of another kind, from before spreadsheets left
 * Catervas in December 2026, is left out.
 */
export function pagesDashboard(
  items: WorkspaceItemSummary[],
  options: {
    pins: Pin[];
    agentNames: Map<string, string>;
    myPersonId: string | null;
    query: string;
    changedBy: ChangedByFilter;
    /** The list chosen in the Pages column; every page when left out. */
    list?: PagesList;
    /** Now, for the Recent list. */
    now?: number;
  },
): DashboardView {
  const entries = items.filter((item) => (item.kind as string) === "page").map((page) => entryOf(page, options.agentNames, options.myPersonId));
  return dashboardOf(entries, {
    ...options,
    narrowed: (entry) => options.changedBy === "anyone" || (options.changedBy === "agents") === entry.byAgent,
    filtering: options.changedBy !== "anyone",
  });
}

/** What the Artifacts place shows, and how many artifacts of each kind match what was typed, for its chips. */
export interface ArtifactsView extends DashboardView {
  counts: Record<ArtifactKindChoice, number>;
}

/**
 * What the Artifacts place shows for a workspace (19 December 2026): its pages, sheets and design systems, narrowed to the
 * kind chosen with the chips and to what was typed in "Find an artifact", which matches the name and the path. The
 * pinned artifacts come in the order they were pinned, then the ones changed most recently, then every one, newest
 * change first. Typing shows every match in one list, so the cards above it would only repeat it.
 */
export function artifactsDashboard(
  items: WorkspaceItemSummary[],
  options: {
    pins: Pin[];
    agentNames: Map<string, string>;
    myPersonId: string | null;
    query: string;
    kind: ArtifactKindChoice;
    now?: number;
  },
): ArtifactsView {
  const entries = items
    .filter((item) => item.kind === "page" || item.kind === "sheet" || item.kind === "design_system")
    .map((item) => entryOf(item, options.agentNames, options.myPersonId));
  const matching = entries.filter((entry) => matchesQuery(entry, options.query));
  const counts: Record<ArtifactKindChoice, number> = {
    all: matching.length,
    page: matching.filter((entry) => entry.page.kind === "page").length,
    sheet: matching.filter((entry) => entry.page.kind === "sheet").length,
    design_system: matching.filter((entry) => entry.page.kind === "design_system").length,
  };
  const view = dashboardOf(entries, {
    pins: options.pins,
    query: options.query,
    now: options.now,
    narrowed: (entry) => options.kind === "all" || entry.page.kind === options.kind,
    filtering: false,
  });
  return { ...view, counts };
}
