/**
 * Cato, the Catervas character, as it appears for each agent.
 *
 * Cato is the small square of the logo with two eyes. Two colours tell a person
 * about an agent at a glance:
 *
 * - Cato's body takes the colour of the agent program behind the agent:
 *   Catervas yellow for Cato (the program Goose), orange for Claude Code, white for Codex, stone for Hermes, deep
 *   red for OpenClaw.
 *   A program Catervas has no colour for gets a quiet grey.
 * - The tuft on Cato's head takes the colour of the agent's workspace, so a
 *   person sees at a glance which project an agent works for. An agent in no
 *   workspace takes a colour of its own instead (AGENT_COLOURS), so that two
 *   such agents on the same program still look different.
 *
 * The colours themselves are in styles.css (--color-cato-…, --color-tuft-… and --color-agent-…),
 * and the rules for using Cato are in the workspace folder "Brand kit".
 */

/** The agent programs that have a colour of their own, by the harness id Catervas knows them by. */
const PROGRAMS: Record<string, CatoProgram> = {
  goose: "goose",
  "claude-code": "claude",
  codex: "codex",
  hermes: "hermes",
  openclaw: "openclaw",
};

export type CatoProgram = "goose" | "claude" | "codex" | "hermes" | "openclaw" | "other";

/** The colours an agent in no workspace can have as its own, in the order they are handed out. */
export const AGENT_COLOURS = ["mint", "sky", "lilac", "moss", "plum"] as const;
export type AgentColour = (typeof AGENT_COLOURS)[number];

/** Which colour Cato's body takes for an agent on this harness. */
export function programOf(harnessId: string): CatoProgram {
  return PROGRAMS[harnessId] ?? "other";
}

/** A number taken from an id, the same every time for the same id. */
function hashOf(id: string): number {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return hash;
}

interface Colourable {
  id: string;
  createdAt: number;
  group: { id: string } | null;
}

/**
 * Each agent's own colour. An agent's id decides the colour it would like. The
 * agents of one workspace (and, together, the agents in no workspace) are then
 * taken in the order they were made, and an agent whose colour is already taken
 * there gets the next free one, so that agents seen side by side differ. Only
 * when a workspace has more agents than there are colours do two of them share.
 *
 * Nothing is saved, so the colour follows from the agents that exist. It stays
 * the same as agents come and go, except in one case: when an agent that took a
 * colour first is deleted, a later agent that had to move aside may get its
 * first choice back.
 */
export function agentColours(agents: readonly Colourable[]): Map<string, AgentColour> {
  const byPlace = new Map<string, Colourable[]>();
  for (const agent of agents) {
    const place = agent.group?.id ?? "";
    const list = byPlace.get(place) ?? [];
    list.push(agent);
    byPlace.set(place, list);
  }
  const colours = new Map<string, AgentColour>();
  for (const list of byPlace.values()) {
    const ordered = [...list].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
    const taken = new Set<AgentColour>();
    for (const agent of ordered) {
      const wish = hashOf(agent.id) % AGENT_COLOURS.length;
      let chosen: AgentColour = AGENT_COLOURS[wish]!;
      if (taken.size < AGENT_COLOURS.length) {
        for (let step = 0; step < AGENT_COLOURS.length; step++) {
          const candidate = AGENT_COLOURS[(wish + step) % AGENT_COLOURS.length]!;
          if (!taken.has(candidate)) {
            chosen = candidate;
            break;
          }
        }
      }
      taken.add(chosen);
      colours.set(agent.id, chosen);
    }
  }
  return colours;
}

/** The slanted piece of the logo, which sits on Cato's head as a tuft. */
export const TUFT_PATH =
  "M0 11Q0 0 11 0L83 0Q92 0 92 9L92 10Q92 14 89.17 16.83L23.24 82.76Q19 87 13 87L9 87Q0 87 0 78Z";
