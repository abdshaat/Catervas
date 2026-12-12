import type { AgentView, HarnessView } from "@catervas/daemon";

/**
 * Whether a program can be offered for a new agent here: installed and supported, or Cato, which Catervas installs
 * itself when the agent is made (Cato build 3, 12 December 2026).
 */
export function offerable(harness: HarnessView): boolean {
  if (!harness.supported) return false;
  return harness.installed || (harness.cato === true && harness.install !== null);
}

/** Cato, Catervas's own agent, when it can be offered here; null otherwise. */
export function catoProgram(harnesses: HarnessView[]): HarnessView | null {
  return harnesses.find((harness) => harness.cato === true && offerable(harness)) ?? null;
}

/** The agent programs a new workspace's agent can use here: Cato first, then the others installed and supported, in Catervas's order. */
export function workspacePrograms(harnesses: HarnessView[]): HarnessView[] {
  const cato = catoProgram(harnesses);
  const others = harnesses.filter((harness) => harness !== cato && harness.installed && harness.supported);
  return cato ? [cato, ...others] : others;
}

/**
 * The program offered first for a new workspace's agent. Cato, wherever it can be offered: every new workspace gets
 * Cato (owner, 11 December 2026), and the other programs stay as choices. Without Cato, the program of the person's
 * most recent agent they talk to, or else the first program that can be used. Null when no program can be used here.
 */
export function defaultWorkspaceProgram(agents: Pick<AgentView, "harness" | "jobsOnly" | "createdAt">[], harnesses: HarnessView[]): string | null {
  const cato = catoProgram(harnesses);
  if (cato) return cato.id;
  const usable = workspacePrograms(harnesses);
  const ids = new Set(usable.map((harness) => harness.id));
  const latest = agents
    .filter((agent) => !agent.jobsOnly)
    .reduce<Pick<AgentView, "harness" | "createdAt"> | null>((last, agent) => (last === null || agent.createdAt >= last.createdAt ? agent : last), null);
  if (latest && ids.has(latest.harness.id)) return latest.harness.id;
  // Goose, the default agent program, where a list of programs does not mark it as Cato.
  if (ids.has("goose")) return "goose";
  return usable[0]?.id ?? null;
}

/** What the program choice holds: a program's id, or "none" for a workspace made without an agent for now. */
export const NO_AGENT = "none";
