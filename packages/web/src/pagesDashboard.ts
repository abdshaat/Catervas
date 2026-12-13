import type { WorkspaceItemSummary } from "@catervas/daemon";
import type { Pin } from "./pins";
import { RECENT_DAYS, type PagesList } from "./placeLists";

/** A page as the Pages dashboard lists it: the page, and who changed it last in words. */
export interface DashboardPage {
  page: WorkspaceItemSummary;
  /** "You", an agent's name, a person's name, or "Someone" when it is not known. */
  changedBy: string;
  /** Whether an agent changed it last, so that the list can be narrowed to agents' work. */
  byAgent: boolean;
  /** For a spreadsheet: the path of the folder it is in, such as "Finance/2027". */
  folder?: string;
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

/** Whether a page matches what the person typed: its name, the pages it sits inside, or who changed it last. */
export function matchesQuery(entry: DashboardPage, query: string): boolean {
  const words = query.trim().toLowerCase();
  if (words === "") return true;
  return `${entry.page.path ?? entry.page.name} ${entry.page.name} ${entry.folder ?? ""} ${entry.changedBy}`.toLowerCase().includes(words);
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
  return { page: item, changedBy: changedByWords(item, agentNames, myPersonId), byAgent: item.updatedBy !== null && item.updatedBy !== undefined };
}

/**
 * What the Pages dashboard shows for a workspace: the pinned pages in the order they were pinned, the pages
 * changed most recently, and every page, newest change first. Spreadsheets are left out:
 * they have a dashboard of their own, Sheets.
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
  const entries = items.filter((item) => item.kind === "page").map((page) => entryOf(page, options.agentNames, options.myPersonId));
  return dashboardOf(entries, {
    ...options,
    narrowed: (entry) => options.changedBy === "anyone" || (options.changedBy === "agents") === entry.byAgent,
    filtering: options.changedBy !== "anyone",
  });
}

/**
 * What the Sheets dashboard shows, laid out as the Pages dashboard is: the pinned spreadsheets, the ones changed most
 * recently, and all of them, newest change first. Pages are left out.
 */
export function filesDashboard(
  items: WorkspaceItemSummary[],
  options: {
    pins: Pin[];
    agentNames: Map<string, string>;
    myPersonId: string | null;
    /** The path of each folder by its id, so that a file can say where it is and be found by it. */
    folderPaths: Map<string, string>;
    query: string;
    /** The list chosen in the Sheets column; every one when left out. */
    list?: PagesList;
    now?: number;
  },
): DashboardView {
  const entries = items
    .filter((item) => item.kind !== "page")
    .map((item) => {
      const folder = item.folderId === null ? undefined : options.folderPaths.get(item.folderId);
      return { ...entryOf(item, options.agentNames, options.myPersonId), ...(folder !== undefined && { folder }) };
    });
  return dashboardOf(entries, { ...options, narrowed: () => true, filtering: false });
}
