import type { AgentView, GroupView } from "@catervas/daemon";
import { queryRank } from "./itemSearch";
import { LOOSE_SPACE, spaceOn } from "./space";

/**
 * What the command bar acts in, and the name it gives a new card or page (card kcard_39c9d2e84a). Kept apart from the
 * bar so that the rules are tested on their own.
 */

/**
 * What the command bar searches (owner, 20 December 2026): only the workspace on screen, with its agents, artifacts,
 * cards and pages, so that a search inside a workspace never shows another workspace's agents or pages. For the agents
 * in no workspace it searches those agents only. Only when there is no workspace and no agent at all does it search
 * everything. Until that day the bar knew the workspace only on its Home, Board and pages, and on an agent's screen
 * it listed the agents and pages of every workspace.
 */
export type CommandScope = { kind: "workspace"; groupId: string } | { kind: "loose" } | { kind: "all" };

export function commandScope(state: {
  page: string;
  selectedGroupId: string | null;
  selectedItem: { groupId: string } | null;
  space: string | null;
  groups: GroupView[];
  agents: AgentView[];
}): CommandScope {
  const known = (id: string | null | undefined): id is string => typeof id === "string" && state.groups.some((group) => group.id === id);
  if (state.page === "groups" && known(state.selectedGroupId)) return { kind: "workspace", groupId: state.selectedGroupId };
  if (state.page === "item" && known(state.selectedItem?.groupId)) return { kind: "workspace", groupId: state.selectedItem.groupId };
  const space = spaceOn(state);
  if (space === LOOSE_SPACE) return { kind: "loose" };
  return space === null ? { kind: "all" } : { kind: "workspace", groupId: space };
}

/** The workspace the command bar acts in, for its cards, its page text and its New card and New page, or null. */
export function commandWorkspace(state: Parameters<typeof commandScope>[0]): string | null {
  const scope = commandScope(state);
  return scope.kind === "workspace" ? scope.groupId : null;
}

/** The name a new card or page gets from what was typed: the words, tidied, or null when too little was typed. */
export function newThingTitle(typed: string): string | null {
  const words = typed.replace(/\s+/g, " ").trim().replace(/^(new|make|add)\s+(card|page)\s*:?\s*/i, "");
  return words.length >= 2 ? words.slice(0, 200) : null;
}

/** The fewest letters typed before the command bar searches the text of the pages: each search reads every page. */
export const PAGE_TEXT_MIN_LETTERS = 3;

/**
 * The pages to list in the command bar as found by the words inside them (card kcard_c288074ce2): those Catervas
 * found by a line of their text, leaving out the pages the bar already lists because their name matches. Each comes
 * with the line to show beside its name.
 */
export function pagesFoundInside(
  hits: { id: string; name: string; line: { text: string } | null }[],
  listedByName: (pageId: string) => boolean,
): { id: string; name: string; line: string }[] {
  return hits.filter((hit) => hit.line !== null && !listedByName(hit.id)).map((hit) => ({ id: hit.id, name: hit.name, line: hit.line!.text }));
}

/**
 * How well a command bar entry matches what was typed, lowest first. "New card" and "New page" hold the words typed
 * in their names, so by name alone they come before a page found only by a line of its text. They come after
 * everything found instead, so that Enter opens what was found and never makes something by mistake.
 */
export function commandRank(entry: { label: string; makesNew?: boolean }, query: string): number {
  return entry.makesNew ? 5 : queryRank(entry, query);
}
