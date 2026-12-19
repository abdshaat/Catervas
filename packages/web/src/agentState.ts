import type { AgentView } from "@catervas/daemon";

/** Whether a message can be written to the agent now: it is running. */
export function canWrite(agent: Pick<AgentView, "state">): boolean {
  return agent.state === "running";
}

/** Whether the agent is between states, so that the buttons that start or stop it wait. */
export function isChanging(agent: Pick<AgentView, "state">): boolean {
  return ["starting", "stopping", "provisioning"].includes(agent.state);
}
