/** What a ready-made set of skills tells the agent it is given to. */
export interface ReadyMadeSetLines {
  /** What the agent is for, which holds whatever skills the person ticked. */
  instructions: string;
  /** The skills of the set to open for a kind of work, each with the words that follow its name. */
  uses: { skill: string; when: string }[];
}

/**
 * The lines a ready-made set adds to an agent's instructions. They name a skill only when the agent has it: an order
 * to open a skill that the person did not tick sends the agent after something that is not there. The dashboard shows
 * these lines before the set is added, and the daemon writes them.
 */
export function readyMadeSetLines(set: ReadyMadeSetLines, has: readonly string[]): string {
  const uses = set.uses.filter(({ skill }) => has.includes(skill));
  if (uses.length === 0) return set.instructions;
  const named = uses.map(({ skill, when }) => `${skill} ${when}`).join(", ");
  return `${set.instructions}\nOpen the skill that matches the work with your Skill tool and follow it: ${named}.`;
}
