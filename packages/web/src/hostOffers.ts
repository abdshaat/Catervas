import { EVERYTHING_OFFERED, type HostOffers } from "@catervas/core";

/** Older services have no personal mail routes, even if they serve a newer dashboard. */
export function hostOffers(host?: Partial<HostOffers>): HostOffers {
  return { ...EVERYTHING_OFFERED, ...host, personalMail: host?.personalMail === true };
}

/** Whether this Catervas shows the page "Connectors and skills": for its own shelf, or for the Ecosystems section alone. */
export function offersLibrary(offers: Pick<HostOffers, "shelf" | "ecosystems">): boolean {
  return offers.shelf || offers.ecosystems;
}

/** The addresses the dashboard reads when it starts, and whether this Catervas offers each one. */
export function startReads(offers: HostOffers): Record<string, boolean> {
  return {
    "/api/agents": offers.agents,
    "/api/harnesses": offers.agents,
    "/api/groups": true,
    "/api/toolchains": offers.agents,
    "/api/connectors": offers.shelf,
    "/api/skills": offers.shelf,
    "/api/catalog": offersLibrary(offers),
    "/api/skill-catalog": offersLibrary(offers),
    "/api/github": offers.github,
    "/api/runtimes": offers.agents,
    "/api/discord": offers.discord,
    "/api/voice": offers.voice,
    "/api/jobs": offers.jobs,
    "/api/goals": true,
    "/api/first-use": offers.firstUse,
  };
}

/**
 * The page the dashboard opens on. With agents, the Home of the workspace on screen, as the rail's Home opens it, or
 * Home itself for agents in no workspace. Where agents are not offered, the workspace on screen. Else the first-run
 * page, where the first agent is made.
 *
 * Until 2026-12-03 a dashboard with agents opened on Home itself, the old list of every agent, even when a workspace
 * was on screen; the owner reported that each fresh session showed the old Home rather than the workspace's.
 */
export function firstPage(agentCount: number, offers: HostOffers, workspaceId: string | null): { page: "home" | "groups" | "agents"; groupId?: string } {
  if (workspaceId !== null && (agentCount > 0 || !offers.agents)) return { page: "groups", groupId: workspaceId };
  if (agentCount > 0) return { page: "home" };
  return { page: "agents" };
}
