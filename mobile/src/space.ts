import { useMemo } from "react";
import type { PhoneAgent } from "@catervas/remote";
import { phone } from "./app";
import { usePart } from "./phone";
import { agentsIn, offeredAgent, shownSpace, spacesOf, waitingBySpace, type Space } from "./places";

/** The workspace on the screen, all workspaces, and what waits in each. */
export function useSpaces(): { space: Space | null; spaces: Space[]; waiting: Record<string, number> } {
  const groups = usePart(phone, (state) => state.groups);
  const agents = usePart(phone, (state) => state.agents);
  const threads = usePart(phone, (state) => state.threads);
  const remembered = usePart(phone, (state) => state.choices.space);
  return useMemo(() => {
    const spaces = spacesOf(groups, agents);
    const id = shownSpace(spaces, agents, remembered);
    return { space: spaces.find((each) => each.id === id) ?? null, spaces, waiting: waitingBySpace(agents, threads) };
  }, [groups, agents, threads, remembered]);
}

/** The agents of a workspace, and the one that the message box writes to. */
export function useAgentsOf(space: Space | null): { members: PhoneAgent[]; chosen: PhoneAgent | null } {
  const agents = usePart(phone, (state) => state.agents);
  const remembered = usePart(phone, (state) => state.choices.agents);
  return useMemo(() => {
    const members = agentsIn(agents, space?.id ?? null);
    return { members, chosen: offeredAgent(members, space && remembered[space.id]) };
  }, [agents, remembered, space]);
}
