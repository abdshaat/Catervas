import type { AgentView, SessionView } from "@catervas/daemon";

export { waitingWords } from "./phoneWords";

/** What a change that waits for a restart says, and what a restart in the middle of work stops. */

export interface RestartQuestion {
  title: string;
  words: string;
}

const list = (parts: string[]): string => (parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)!}`);

/**
 * What the person has to know before they restart an agent that works, or null when nothing goes on in it. `threads`
 * are the threads as far as the dashboard has read them.
 */
export function restartQuestion(agent: AgentView, threads: readonly SessionView[] | undefined): RestartQuestion | null {
  if (agent.state !== "running" || agent.activity === "idle") return null;
  const busy = (threads ?? []).filter(({ status }) => status === "working" || status === "waiting");
  const names = busy.flatMap(({ title }) => (title?.trim() ? [`“${title.trim()}”`] : []));
  // A long list would hide what happens after it.
  const shown = names.length > 3 ? [...names.slice(0, 2), `${names.length - 2} more`] : names;
  const where = busy.length === 0 ? "" : ` in ${busy.length === 1 ? "1 thread" : `${busy.length} threads`}${shown.length > 0 ? `: ${list(shown)}` : ""}`;
  return {
    title: `Restart ${agent.name} in the middle of its work?`,
    words: `This stops its work${where}. Programs and commands that it started stop too. After the restart, Catervas tells ${agent.name} to go on with the work.`,
  };
}
