import type { AgentView, GroupView } from "@catervas/daemon";
import { itemsOf } from "./workspaceItems";

/** The switcher's choice for the agents that belong to no workspace. */
export const LOOSE_SPACE = "loose";

/** The places on the dark rail, top to bottom, as the owner settled them on 2026-11-22; Sheets and slides ("files") since 2026-11-25. */
export type Place = "home" | "waiting" | "agents" | "pages" | "files" | "board" | "email" | "jobs" | "whiteboards" | "visibility" | "design-system" | "library" | "voice" | "settings";

/** What these choices read of the dashboard's state. */
interface SpaceState {
  space: string | null;
  groups: GroupView[];
  agents: AgentView[];
}

interface PageState {
  page: string;
  workspaceTab: string;
  /** The workspaces, so that an item opened from Pages or from Sheets and slides counts by its kind. */
  groups?: GroupView[];
  /**
   * The place the person was in when the open page, spreadsheet, design or Deleted list was opened, which it stays in.
   * Null when nothing was remembered, such as for an address opened in a new tab.
   */
  itemPlace?: Place | null;
}

/** Whether an item is a spreadsheet, slides or a creative rather than a page. */
function isFile(groups: GroupView[] | undefined, open: { groupId: string; itemId: string }): boolean {
  const group = groups?.find((each) => each.id === open.groupId);
  const item = group ? itemsOf(group)?.find((each) => each.id === open.itemId) : undefined;
  return item !== undefined && item.kind !== "page";
}

/** The agents that belong to no workspace. */
export function looseAgents(agents: AgentView[], groups: GroupView[]): AgentView[] {
  return agents.filter((agent) => !groups.some((group) => group.members.includes(agent.id)));
}

/**
 * The workspace on screen. What was chosen last is kept while it still exists; otherwise the first workspace,
 * or the agents in no workspace when there is no workspace at all.
 */
export function spaceOn(state: SpaceState): string | null {
  const { space, groups, agents } = state;
  if (space === LOOSE_SPACE && looseAgents(agents, groups).length > 0) return LOOSE_SPACE;
  if (space && groups.some((group) => group.id === space)) return space;
  if (groups[0]) return groups[0].id;
  return looseAgents(agents, groups).length > 0 ? LOOSE_SPACE : null;
}

/** The workspace on screen when it is a workspace, or null for the agents in no workspace and for nothing at all. */
export function workspaceOnScreen(state: SpaceState): string | null {
  const space = spaceOn(state);
  return space === LOOSE_SPACE ? null : space;
}

/**
 * Where the dashboard goes after the agent on screen was deleted: the Home of the workspace on screen, as the rail's
 * Home button opens it. Until 12 December 2026 a delete opened the page "home", which is the older Home that only
 * the agents in no workspace still use, so the owner saw a Home that had gone. `state.agents` is the list without
 * the deleted agent.
 */
export function homeAfterDeleting(state: SpaceState): { page: "groups"; selectedGroupId: string; workspaceTab: "overview" } | { page: "home" } {
  const group = workspaceOnScreen(state);
  return group === null ? { page: "home" } : { page: "groups", selectedGroupId: group, workspaceTab: "overview" };
}

/** The agents of the workspace on screen. */
export function agentsOn(space: string | null, agents: AgentView[], groups: GroupView[]): AgentView[] {
  if (space === null) return [];
  if (space === LOOSE_SPACE) return looseAgents(agents, groups);
  const group = groups.find((each) => each.id === space);
  return group ? agents.filter((agent) => group.members.includes(agent.id)) : [];
}

/**
 * The place a page, spreadsheet, design or Deleted list opens in: the place the person is in. In the Pages or the
 * Sheets and slides place, an item counts by its kind, so that a spreadsheet opened from Pages is listed in Sheets and
 * slides, and the Deleted list counts as Pages. The place is always named, so that only these two places show their
 * own column (owner, 10 December 2026).
 */
export function itemPlaceFor(state: PageState, opening?: { groupId: string; itemId: string }): Place | null {
  const here = placeOf(state);
  if (here !== "pages" && here !== "files") return here;
  return opening && isFile(state.groups, opening) ? "files" : "pages";
}

/** Which place on the rail the open page belongs to. */
export function placeOf(state: PageState): Place | null {
  switch (state.page) {
    case "home":
      return "home";
    case "waiting":
      return "waiting";
    case "agents":
      return "agents";
    case "item":
    case "deleted":
      // A page, slides or the Deleted list opened from a list beside an agent, from a chat or from a card stays in the
      // place it was opened from, so that the agents stay in the sidebar (owner, 9 December 2026). One opened with
      // nothing remembered, such as from a bookmark or in a new tab, counts as the workspace's Home, whose sidebar
      // also lists the agents (owner, 10 December 2026). Only the Pages and the Sheets and slides places show their
      // own column.
      return state.itemPlace ?? "home";
    case "board":
      return "whiteboards";
    case "library":
      return "library";
    case "voice":
      return "voice";
    case "settings":
    case "discord":
      return "settings";
    case "groups":
      return state.workspaceTab === "board" || state.workspaceTab === "list"
        ? "board"
        : state.workspaceTab === "email"
          ? "email"
        : state.workspaceTab === "jobs"
          ? "jobs"
          : state.workspaceTab === "items" || state.workspaceTab === "pages"
            ? "pages"
            : state.workspaceTab === "files"
              ? "files"
            : state.workspaceTab === "whiteboards"
              ? "whiteboards"
              : state.workspaceTab === "visibility"
                ? "visibility"
                : state.workspaceTab === "design-system"
                  ? "design-system"
                  : "home";
    default:
      return null;
  }
}

