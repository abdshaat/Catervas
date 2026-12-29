import type { AgentView } from "@catervas/daemon";

/*
 * The warning before a loop or a job starts, for an agent that asks before some steps. Such a run stops at the first
 * question and waits, at night as well, and nothing said so before (user test of 29 December 2026).
 */

type Asking = Pick<AgentView, "name" | "approvals" | "options">;

/** The mode in which an agent asks the person before some steps, null inside when it is not known yet; null when it never asks. */
export function asksFirst(agent: Asking): { mode: string | null } | null {
  if (agent.approvals === "auto-all") return null;
  const option = agent.options.find((each) => each.category === "mode");
  const mode = option?.choices.find((choice) => choice.value === option.value);
  return mode?.neverAsks ? null : { mode: mode?.name ?? null };
}

/** What a person reads before they start a loop or a job of these agents, or null when none of them asks. */
export function asksFirstWords(agents: readonly Asking[], what: "loop" | "job"): string | null {
  const asking = agents.flatMap((agent) => {
    const asks = asksFirst(agent);
    return asks ? [{ name: agent.name, mode: asks.mode }] : [];
  });
  if (asking.length === 0) return null;
  const [first] = asking;
  const names = asking.length === 1 ? first!.name : `${asking.slice(0, -1).map((each) => each.name).join(", ")} and ${asking.at(-1)!.name}`;
  const who = asking.length > 1 ? `${names} ask you` : first!.mode === null ? `${names} asks you` : `${names} works in the mode “${first!.mode}”, so it asks you`;
  return `${who} before some steps, such as a command. The ${what} then waits until you answer, also at night.`;
}
