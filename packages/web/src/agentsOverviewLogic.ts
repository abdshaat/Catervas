import type { AgentView } from "@catervas/daemon";

/** An ecosystem's name by its id, as the person reads it on a label. Falls back to the id while the list is loading. */
export function ecosystemLabels(ids: string[] | undefined, offers: { id: string; title: string }[]): string[] {
  return (ids ?? []).map((id) => offers.find((offer) => offer.id === id)?.title ?? id);
}

/** How many connectors an agent can use, its own and its workspace's. */
export function connectorCount(agent: Pick<AgentView, "connectors">): number {
  return agent.connectors.length;
}

/** How many skills an agent can use, its own and its workspace's. */
export function skillCount(agent: Pick<AgentView, "skills" | "inheritedSkills">): number {
  return agent.skills.length + agent.inheritedSkills.length;
}

/** The short line under an agent's name: its connectors and skills, counted in words. */
export function toolsLine(agent: Pick<AgentView, "connectors" | "skills" | "inheritedSkills">): string {
  const plural = (count: number, one: string) => `${count === 0 ? "No" : count} ${one}${count === 1 ? "" : "s"}`;
  return `${plural(connectorCount(agent), "connector")} · ${plural(skillCount(agent), "skill")}`;
}
