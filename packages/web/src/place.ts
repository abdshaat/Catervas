import type { AgentView, GroupView } from "@catervas/daemon";
import type { HostOffers } from "@catervas/core";
import { artifactsOf, itemsOf } from "./workspaceItems";
import type { ArtifactKindChoice } from "./placeLists";
import { offersLibrary } from "./hostOffers";
import { agentTabsFor, type AgentTab } from "./agentTabs";
import type { GlobalSection } from "./globalSettingsLogic";
import { SECTIONS, type DesignSection } from "./designSystemApi";
import { keptPlace, type Place as RailPlace } from "./space";

/**
 * Where the person is in the dashboard. It is kept in the browser's own storage for this tab, so that a reload opens
 * the same place instead of Home (decided 21 November 2026, for every host), and since 25 November 2026 it is also the
 * address in the browser's address bar (`address.ts`), so that Back and Forward move between screens and a link opens
 * the screen it names. The address, with the ids in it, reaches the host when the page is loaded from it.
 */
export type Place =
  | { page: "agents"; agentId: string; sessionId: string | null; tab?: AgentTab }
  | { page: "agent-list" }
  /**
   * `designSystem` is the design system open on the tab "design-system", which shows one design system of the
   * Artifacts place. That tab without one is the Design System's library of before 19 December 2026. `designSection`
   * is the section it shows, left out for its overview, and `designItem` the item open in that section.
   */
  | { page: "groups"; groupId: string; tab: string; designSystem?: string; designSection?: DesignSection; designItem?: string }
  /**
   * `from` is the place on the rail the item was opened from, such as an agent's list, so that a reload keeps the
   * same sidebar. It is kept for this tab only and is not part of the address.
   */
  | { page: "item"; groupId: string; itemId: string; from?: RailPlace }
  /** `from` is kept as an item's is, so that the Deleted list opened beside an agent keeps that sidebar on a reload. */
  | { page: "deleted"; groupId?: string; from?: RailPlace }
  | { page: "settings"; section?: GlobalSection }
  /** The first-use question: the first project's name, then its kind. */
  | { page: "start" }
  | { page: "home" | "waiting" | "library" | "discord" | "voice" };

/** The section of a design system that a word of an address names, or undefined. */
export const designSectionNamed = (word: string | undefined): DesignSection | undefined => SECTIONS.find((section) => section.id === word)?.id;

/** The parts of the dashboard's state that say where the person is. */
export interface Whereabouts {
  page: string;
  selectedAgentId: string | null;
  selectedSession: Record<string, string | null>;
  selectedGroupId: string | null;
  workspaceTab: string;
  openDesignSystem?: string | null;
  designSection?: DesignSection;
  designItem?: string | null;
  selectedItem: { groupId: string; itemId: string } | null;
  /** The place on the rail the open item was opened from, as `space.ts` reads it. */
  itemPlace?: RailPlace | null;
  agentTab?: AgentTab;
  globalSection?: GlobalSection;
  /** What decides whether the first-use question covers the page, as `App.tsx` decides it. */
  firstUse?: { asked: boolean } | null;
  askingFirstUse?: boolean;
  /** The start page waits for a sign-in, over the chat of the agent that it made. */
  agentUnderStart?: boolean;
  agents?: unknown[];
  groups?: unknown[];
}

/** Every tab a workspace's page can have, as `WorkspaceTab` in `store.ts` lists them. */
const WORKSPACE_TABS = ["overview", "goal", "jobs", "activity", "artifacts", "design-system", "context", "access", "members", "settings", "settled"];

const PAGES_ALONE = new Set(["home", "waiting", "library", "discord", "voice"]);

/** Whether the first-use question covers the page: before anything exists and it was never answered, or when asked for again. */
export function questionShown(state: Pick<Whereabouts, "firstUse" | "askingFirstUse" | "agents" | "groups">): boolean {
  if (!state.firstUse) return false;
  if (state.askingFirstUse) return true;
  return !state.firstUse.asked && (state.agents?.length ?? 0) === 0 && (state.groups?.length ?? 0) === 0;
}

/** The place the state shows, or null where there is nothing worth coming back to. */
export function shownPlace(state: Whereabouts): Place | null {
  // A reload during the first sign-in opens the agent's chat, which goes on with it.
  if (questionShown(state) && !state.agentUnderStart) return { page: "start" };
  if (state.page === "agents") {
    if (!state.selectedAgentId) {
      // With no agent at all, the Agents place is the Welcome page, which Home shows too.
      if (state.agents && state.agents.length === 0) return { page: "home" };
      return state.agents ? { page: "agent-list" } : null;
    }
    const sessionId = state.selectedSession[state.selectedAgentId] ?? null;
    const tab = state.agentTab;
    return { page: "agents", agentId: state.selectedAgentId, sessionId, ...(tab && tab !== "chat" && { tab }) };
  }
  if (state.page === "groups") {
    if (!state.selectedGroupId) return null;
    // The tab "design-system" shows one design system; without one it would be the library of before 19 December
    // 2026, which is the Artifacts place now.
    if (state.workspaceTab === "design-system") {
      const section = state.designSection && (state.designSection !== "overview" || state.designItem) ? state.designSection : null;
      return state.openDesignSystem
        ? {
            page: "groups",
            groupId: state.selectedGroupId,
            tab: "design-system",
            designSystem: state.openDesignSystem,
            ...(section && { designSection: section }),
            ...(section && state.designItem && { designItem: state.designItem }),
          }
        : { page: "groups", groupId: state.selectedGroupId, tab: "artifacts" };
    }
    return { page: "groups", groupId: state.selectedGroupId, tab: state.workspaceTab };
  }
  if (state.page === "item") {
    if (!state.selectedItem) return null;
    return { page: "item", ...state.selectedItem, ...(state.itemPlace && { from: state.itemPlace }) };
  }
  if (state.page === "deleted") {
    const from = state.itemPlace ? { from: state.itemPlace } : {};
    return state.selectedGroupId ? { page: "deleted", groupId: state.selectedGroupId, ...from } : { page: "deleted", ...from };
  }
  if (state.page === "settings") {
    const section = state.globalSection;
    return { page: "settings", ...(section && section !== "appearance" && { section }) };
  }
  if (PAGES_ALONE.has(state.page)) return { page: state.page as "home" };
  return null;
}

/** Which pages of their own a host offers; a place on one it does not offer is not returned to. */
function offered(page: string, offers: HostOffers): boolean {
  switch (page) {
    case "library":
      return offersLibrary(offers);
    case "discord":
      return offers.discord;
    case "voice":
      return offers.voice;
    default:
      return true;
  }
}

/**
 * The state that opens a saved place again, or null when it can no longer be shown: the agent, the workspace, the
 * page is gone, or the person may no longer see it. Then the dashboard opens as it always does.
 */
export function placeToOpen(
  place: Place | null,
  known: { agents: (Pick<AgentView, "id"> & Partial<Pick<AgentView, "group" | "claudeConnectors" | "chatgptConnectors">>)[]; groups: GroupView[]; offers: HostOffers },
): (Partial<Whereabouts> & { askingFirstUse?: boolean; artifactKind?: ArtifactKindChoice }) | null {
  if (!place) return null;
  // A whiteboard, kept for this tab before whiteboards left Catervas in December 2026, can no longer be shown.
  if ((place.page as string) === "board") return null;
  switch (place.page) {
    case "agents": {
      const agent = known.agents.find((each) => each.id === place.agentId);
      if (!agent) return null;
      // A tab the agent does not have, such as Jobs for an agent in a workspace, opens the chat instead.
      const tab = place.tab && agentTabsFor({ group: agent.group ?? null, claudeConnectors: agent.claudeConnectors, chatgptConnectors: agent.chatgptConnectors }, known.offers).includes(place.tab) ? place.tab : undefined;
      return { page: "agents", selectedAgentId: place.agentId, ...(tab && { agentTab: tab }) };
    }
    case "agent-list":
      return known.offers.agents ? { page: "agents", selectedAgentId: null } : null;
    case "groups": {
      if (!known.groups.some((group) => group.id === place.groupId)) return null;
      // A tab that is not one, as in a mistyped address, opens the workspace's overview, and so does a tab of a part
      // the host does not offer, such as the goal on a host without agents. The Calendar tab left
      // on 29 November 2026, and the Visibility tab on 13 December 2026, so an old address to either opens the overview too.
      // The goal had its place on the tab "team" until workspaces held one agent (26 November 2026); an old address opens it.
      // The Email tab left on 13 December 2026, and email left Catervas on 16 December 2026: an old address to it opens
      // the overview.
      // Spreadsheets, whiteboards and folders left Catervas in December 2026: the tabs "files" and "items" ("All files"),
      // which listed pages and spreadsheets in their folders, open the Artifacts place, and the tab "whiteboards" opens
      // the overview. Since 19 December 2026 the Artifacts place also replaces the Pages place (tab "pages") and the
      // Design System's library (tab "design-system" without a design system), which opens on its chip.
      const tab =
        place.tab === "team"
          ? "goal"
          : place.tab === "email" || place.tab === "whiteboards"
            ? "overview"
            : place.tab === "files" || place.tab === "items" || place.tab === "pages" || (place.tab === "design-system" && !place.designSystem)
              ? "artifacts"
              : place.tab;
      const offeredTab =
        WORKSPACE_TABS.includes(tab) &&
        (tab !== "activity" || known.offers.activity) &&
        (tab !== "goal" || known.offers.agents) &&
        (tab !== "design-system" || known.offers.designSystem) &&
        (tab !== "settled" || known.offers.agents);
      // A design system that was deleted since is not known here: its screen then says so and opens the Artifacts place.
      const system = offeredTab && tab === "design-system" && place.designSystem ? { openDesignSystem: place.designSystem, ...(place.designSection && { designSection: place.designSection }), ...(place.designSection && place.designItem && { designItem: place.designItem }) } : {};
      const chip = place.tab === "design-system" && !place.designSystem && known.offers.designSystem ? { artifactKind: "design_system" as const } : {};
      return { page: "groups", selectedGroupId: place.groupId, workspaceTab: offeredTab ? tab : "overview", ...system, ...chip };
    }
    case "item": {
      const group = known.groups.find((each) => each.id === place.groupId);
      // A design system is an artifact too, with its id among the workspace's items since 19 December 2026, so an
      // address of the form /items/:id opens its own screen.
      if (group && known.offers.designSystem && artifactsOf(group).some((item) => item.id === place.itemId && item.kind === "design_system")) {
        return { page: "groups", selectedGroupId: place.groupId, workspaceTab: "design-system", openDesignSystem: place.itemId };
      }
      const items = group ? itemsOf(group) : null;
      if (!items?.some((item) => item.id === place.itemId)) return null;
      // An address names no place to open the item in, so the place the person is in then stays as it was.
      return {
        page: "item",
        selectedGroupId: place.groupId,
        selectedItem: { groupId: place.groupId, itemId: place.itemId },
        ...(keptPlace(place.from) !== null && { itemPlace: keptPlace(place.from) }),
      };
    }
    case "deleted": {
      // A place kept before 25 November 2026 has no workspace, and opens on the workspace that was last on screen.
      const from = keptPlace(place.from) !== null ? { itemPlace: keptPlace(place.from) } : {};
      if (place.groupId === undefined) return { page: "deleted", ...from };
      return known.groups.some((group) => group.id === place.groupId) ? { page: "deleted", selectedGroupId: place.groupId, ...from } : null;
    }
    case "settings":
      if (!known.offers.settings) return null;
      return { page: "settings", ...(place.section && { globalSection: place.section }) };
    case "start":
      return { page: "home", askingFirstUse: true };
    default:
      return offered(place.page, known.offers) ? { page: place.page } : null;
  }
}

/**
 * The place to open when the dashboard is loaded at an address. The address wins, but when it names the item or the
 * Deleted list kept for this tab, the kept place also says which place on the rail it was opened from, which the
 * address does not.
 */
export function namedOrKept(named: Place | null, kept: Place | null): Place | null {
  if (named?.page === "item" && kept?.page === "item" && kept.groupId === named.groupId && kept.itemId === named.itemId) return kept;
  if (named?.page === "deleted" && kept?.page === "deleted" && kept.groupId === named.groupId) return kept;
  return named;
}

const KEY = "catervas.place";

/** The place saved for this tab, or null when there is none or it cannot be read. */
export function readPlace(storage: Pick<Storage, "getItem"> | undefined = globalThis.sessionStorage): Place | null {
  try {
    const saved = storage?.getItem(KEY);
    if (!saved) return null;
    const place = JSON.parse(saved) as Place;
    return place && typeof place === "object" && typeof place.page === "string" ? place : null;
  } catch {
    return null;
  }
}

/** Keep the place for this tab. A browser that refuses storage simply does not keep it. */
export function writePlace(place: Place | null, storage: Pick<Storage, "setItem" | "removeItem"> | undefined = globalThis.sessionStorage): void {
  try {
    if (place) storage?.setItem(KEY, JSON.stringify(place));
    else storage?.removeItem(KEY);
  } catch {
    // Private windows and full storage refuse; the next reload then opens Home, as before.
  }
}
