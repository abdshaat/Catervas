import type { WorkspaceItemSummary } from "@catervas/daemon";
import type { Pin } from "./pins";
import type { ArtifactKindChoice } from "./placeLists";

/** An artifact as the Artifacts place lists it: the page or design system, and who changed it last in words. */
export interface DashboardPage {
  page: WorkspaceItemSummary;
  /**
   * "You", an agent's name or a person's name. Empty for a design system, whose list does not say who changed it
   * last.
   */
  changedBy: string;
}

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
 * The entries as a dashboard shows them, newest change first. Typing shows every match in one list, so the pinned and
 * recent cards above it are left out: they would only repeat it.
 */
function dashboardOf(
  entries: DashboardPage[],
  options: { pins: Pin[]; query: string; narrowed: (entry: DashboardPage) => boolean },
): DashboardView {
  entries.sort((a, b) => b.page.updatedAt - a.page.updatedAt);
  const shown = entries.filter((entry) => matchesQuery(entry, options.query) && options.narrowed(entry));
  const byId = new Map(shown.map((entry) => [entry.page.id, entry]));
  const pinned = options.pins.flatMap((pin) => (pin.kind === "item" && byId.has(pin.id) ? [byId.get(pin.id)!] : []));
  const searching = options.query.trim() !== "";
  return { pinned: searching ? [] : pinned, recent: searching ? [] : shown.slice(0, RECENT_COUNT), all: shown, total: entries.length };
}

function entryOf(item: WorkspaceItemSummary, agentNames: Map<string, string>, myPersonId: string | null): DashboardPage {
  // The daemon does not say who changed a design system last, so the list says nothing rather than "You".
  if (item.kind === "design_system") return { page: item, changedBy: "" };
  return { page: item, changedBy: changedByWords(item, agentNames, myPersonId) };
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
    narrowed: (entry) => options.kind === "all" || entry.page.kind === options.kind,
  });
  return { ...view, counts };
}
