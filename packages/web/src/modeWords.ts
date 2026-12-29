import type { AgentView } from "@catervas/daemon";

/** What the dashboard says about the modes of an agent's program. */

export const NEVER_ASKS = "The agent never asks you first. Use it only where it can harm nothing.";

/** What the person has to know before they pick a choice, or null. */
export const choiceWarning = (choice: { neverAsks?: boolean; warning?: string }): string | null => choice.warning ?? (choice.neverAsks ? NEVER_ASKS : null);

export const modeOf = (agent: Pick<AgentView, "options">) => agent.options.find((option) => option.category === "mode");

/**
 * Beside the approvals: the mode that new threads open in, and what the two do together. Null when the program was not
 * asked for its modes yet.
 */
export function modeWords(agent: AgentView): string | null {
  const mode = modeOf(agent);
  if (!mode) return null;
  if (agent.approvals === "auto-all") return "The choice above answers yes to each question of the agent, in every mode.";
  const choice = mode.choices.find((each) => each.value === mode.value);
  const opens = `New threads open in the mode “${choice?.name ?? mode.value}”`;
  if (choice?.neverAsks) return `${opens}. The agent asks about nothing in it, so the choice above has no effect.`;
  const what = choice?.description?.trim().replace(/\.$/, "");
  return `${opens}${what ? `: ${what}` : ""}. The agent asks only about what this mode does not allow. The choice above then decides.`;
}
