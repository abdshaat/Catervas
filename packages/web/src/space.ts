import type { AgentView, GroupView } from "@catervas/daemon";

/** The switcher's choice for the agents that belong to no workspace. */
export const LOOSE_SPACE = "loose";

/**
 * The places of the sidebar. Sheets ("files") and Whiteboards left in December 2026, with spreadsheets, whiteboards and
 * folders. Since 19 December 2026 (plan "Artifacts") one place, Artifacts, holds the pages and the design systems,
 * which had the places Pages and Design System. Settled, the threads of a workspace that are finished, came under
 * Waiting on you, and the Board left, on the same day (threads).
 */
export type Place = "home" | "waiting" | "settled" | "agents" | "artifacts" | "jobs" | "library" | "voice" | "settings";

const PLACES: readonly string[] = ["home", "waiting", "settled", "agents", "artifacts", "jobs", "library", "voice", "settings"];

/**
 * A place kept in this browser, as one of today's places, or null when it names none. A place kept before December
 * 2026 can name Sheets ("files"), Pages or Design System, which count as Artifacts now, or Whiteboards, which counts
 * as Home.
 */
export function keptPlace(saved: unknown): Place | null {
  if (saved === "files" || saved === "pages" || saved === "design-system") return "artifacts";
  if (saved === "whiteboards") return "home";
  // The board left Catervas with threads (19 December 2026): its place opens Waiting on you, where unfinished work is now.
  if (saved === "board") return "waiting";
  return typeof saved === "string" && PLACES.includes(saved) ? (saved as Place) : null;
}

/** What these choices read of the dashboard's state. */
interface SpaceState {
  space: string | null;
  groups: GroupView[];
  agents: AgentView[];
}

interface PageState {
  page: string;
  workspaceTab: string;
  /** The workspaces. */
  groups?: GroupView[];
  /**
   * The place the person was in when the open page or Deleted list was opened, which it stays in.
   * Null when nothing was remembered, such as for an address opened in a new tab.
   */
  itemPlace?: Place | null;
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

/** The place a page or the Deleted list opens in: the place the person is in (owner, 10 December 2026). */
export function itemPlaceFor(state: PageState): Place | null {
  return placeOf(state);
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
      // A page or the Deleted list opened from a list beside an agent, from a chat or from a card stays in the
      // place it was opened from, so that the agents stay in the sidebar (owner, 9 December 2026). One opened with
      // nothing remembered, such as from a bookmark or in a new tab, counts as the workspace's Home, whose sidebar
      // also lists the agents (owner, 10 December 2026).
      return state.itemPlace ?? "home";
    case "library":
      return "library";
    case "voice":
      return "voice";
    case "settings":
    case "discord":
      return "settings";
    case "groups":
      return state.workspaceTab === "jobs"
          ? "jobs"
          : // The Artifacts place, and a design system open from it. "pages" and "items" are tabs of before December 2026.
            ["artifacts", "design-system", "pages", "items"].includes(state.workspaceTab)
            ? "artifacts"
            : state.workspaceTab === "settled"
              ? "settled"
              : "home";
    default:
      return null;
  }
}

