import { createContext, useContext, useMemo } from "react";
import type { PhoneAgent } from "@catervas/remote";
import { agentsIn, offeredAgent, shownSpace, spacesOf, waitingBySpace, type Space } from "../phonePlaces";
import { awayWords } from "./say";
import { useDesk, type Desk } from "./desk";
import type { BrowserAccess, Session } from "./browser";

/** What all screens share: the store, the session of this browser, and the sidebar. */
export interface Shared {
  desk: Desk;
  session: Session;
  access: BrowserAccess;
  /** Why the account service does not answer now, or an empty text. */
  problem: string;
  /** The name of the main computer. */
  computer: string;
}
export const SharedContext = createContext<Shared | null>(null);
export function useShared(): Shared {
  const shared = useContext(SharedContext);
  if (!shared) throw new Error("A screen of the dashboard stands outside of it.");
  return shared;
}
export const useDeskOf = (): Desk => useShared().desk;

/** The workspaces, the one on the screen, and what waits in each. */
export function useSpaces(): { space: Space | null; spaces: Space[]; waiting: Record<string, number> } {
  const desk = useDeskOf();
  const groups = useDesk(desk, (state) => state.groups);
  const agents = useDesk(desk, (state) => state.agents);
  const threads = useDesk(desk, (state) => state.threads);
  const chosen = useDesk(desk, (state) => state.choices.space);
  return useMemo(() => {
    const spaces = spacesOf(groups, agents);
    const id = shownSpace(spaces, agents, chosen);
    return { space: spaces.find((each) => each.id === id) ?? null, spaces, waiting: waitingBySpace(agents, threads) };
  }, [groups, agents, threads, chosen]);
}

/** The agents of a workspace that a person can write to, and the one that the first screen writes to. */
export function useAgentsOf(space: Space | null): { members: PhoneAgent[]; chosen: PhoneAgent | null } {
  const desk = useDeskOf();
  const agents = useDesk(desk, (state) => state.agents);
  const remembered = useDesk(desk, (state) => state.choices.agents[space?.id ?? ""]);
  return useMemo(() => {
    const members = agentsIn(agents, space?.id ?? null);
    return { members, chosen: offeredAgent(members, remembered) };
  }, [agents, space?.id, remembered]);
}

/** Why the main computer cannot be used now, or null. */
export function useAway(): ReturnType<typeof awayWords> {
  const { desk, computer, access, session, problem } = useShared();
  const link = useDesk(desk, (state) => state.link);
  return awayWords(link, computer, access.code, session.main?.seen ?? null, problem);
}
