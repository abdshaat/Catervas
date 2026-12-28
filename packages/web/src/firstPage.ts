/**
 * The page the dashboard opens on. With agents, the Home of the workspace on screen, as the rail's Home opens it, or
 * Home itself for agents in no workspace. Else the first-run page, where the first agent is made.
 *
 * Until 2026-12-03 a dashboard with agents opened on Home itself, the old list of every agent, even when a workspace
 * was on screen; the owner reported that each fresh session showed the old Home rather than the workspace's.
 */
export function firstPage(agentCount: number, workspaceId: string | null): { page: "home" | "groups" | "agents"; groupId?: string } {
  if (agentCount === 0) return { page: "agents" };
  return workspaceId !== null ? { page: "groups", groupId: workspaceId } : { page: "home" };
}
