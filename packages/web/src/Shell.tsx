import { store } from "./store";
import { LOOSE_SPACE } from "./space";
import { agentsOn, type Place } from "./space";
export { agentsOn, looseAgents, placeOf, spaceOn, type Place } from "./space";

/*
 * Since the redesign of 16 December 2026 the dark rail of places, the top bar and the places grid of a phone are gone:
 * the one sidebar (Sidebar.tsx) lists the places. What stays here is how a place opens.
 */

/** Open a place of the sidebar in the workspace on screen. */
export function openPlace(place: Place, space: string | null): void {
  const { agents, groups } = store.snapshot();
  const group = space && space !== LOOSE_SPACE ? groups.find((each) => each.id === space) : undefined;
  switch (place) {
    case "home":
      if (group) store.showGroup(group.id, "overview");
      else store.showPage("home");
      return;
    case "waiting":
      store.showPage("waiting");
      return;
    case "settled":
      // The threads of the workspace that are finished, newest first, by day (threads, 19 December 2026).
      if (group) store.showGroup(group.id, "settled");
      return;
    case "agents": {
      // The list of the workspace's agents, each with its ecosystems; an agent opens from there or the sidebar.
      if (agentsOn(space, agents, groups).length > 0) store.showAgentsList();
      else if (group) store.showGroup(group.id, "overview");
      else store.showPage("home");
      return;
    }
    case "pages":
      // The Pages dashboard of the workspace: every page, with the pinned and recent ones first.
      if (group) store.showGroup(group.id, "pages");
      return;
    case "board":
      if (group) store.showGroup(group.id, "board");
      return;
    case "jobs":
      if (group) store.showGroup(group.id, "jobs");
      return;
    case "design-system":
      // The Design System: the look and the voice of the workspace's project.
      if (group) store.showGroup(group.id, "design-system");
      return;
    case "library":
    case "voice":
    case "settings":
      store.showPage(place);
      return;
  }
}

