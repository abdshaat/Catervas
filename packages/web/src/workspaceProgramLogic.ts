import type { AgentView, HarnessView } from "@catervas/daemon";

/** The agent programs a new agent can use here: those installed and supported, in Catervas's order. */
export function workspacePrograms(harnesses: HarnessView[]): HarnessView[] {
  return harnesses.filter((harness) => harness.installed && harness.supported);
}

/**
 * The program offered first for a new workspace's agent: that of the person's most recent agent they talk to, or else
 * the first program that can be used, which is Claude Code where it is installed. Null when none can be used here.
 */
export function defaultWorkspaceProgram(agents: Pick<AgentView, "harness" | "jobsOnly" | "createdAt">[], harnesses: HarnessView[]): string | null {
  const usable = workspacePrograms(harnesses);
  const ids = new Set(usable.map((harness) => harness.id));
  const latest = agents
    .filter((agent) => !agent.jobsOnly && ids.has(agent.harness.id))
    .reduce<Pick<AgentView, "harness" | "createdAt"> | null>((last, agent) => (last === null || agent.createdAt >= last.createdAt ? agent : last), null);
  return latest?.harness.id ?? usable[0]?.id ?? null;
}

/** What the program choice holds: a program's id, or "none" for a workspace made without an agent for now. */
export const NO_AGENT = "none";

/** Manual setup can only create an agent with an installed program. Never silently switch plans. */
export function firstProjectProgram(chosen: string, harnesses: HarnessView[], fallback: string): string {
  if (!chosen) return fallback;
  return workspacePrograms(harnesses).some((program) => program.id === chosen) ? chosen : NO_AGENT;
}
