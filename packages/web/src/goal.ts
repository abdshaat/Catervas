import type { GoalState } from "@catervas/core";
import type { AgentView } from "@catervas/daemon";

/*
 * The plain logic behind a workspace's goal: how the goal stands in a few
 * words, and which agents of a workspace the person talks to. Kept apart from
 * the screen so that it can be tested without a browser.
 */

/** How the goal stands, in a word or two, with the state colour that goes with it. */
export function goalWords(state: GoalState): { words: string; tone: "run" | "work" | "wait" | "fail" | "idle" } {
  switch (state) {
    case "working":
      return { words: "Being worked on", tone: "work" };
    case "done":
      return { words: "Reached", tone: "run" };
    case "blocked":
      return { words: "Needs you", tone: "wait" };
    default:
      return { words: "Not started", tone: "idle" };
  }
}

type Agent = Pick<AgentView, "id" | "name" | "jobsOnly" | "group" | "retired">;

/**
 * The agents of a workspace that the person talks to: those in it that do not only run jobs and whose
 * program Catervas still runs, oldest first. A
 * workspace may hold several (owner, 7 December 2026); the oldest is the one the goal goes to.
 */
export function chatAgentsIn<T extends Agent>(groupId: string, agents: T[]): T[] {
  return agents.filter((agent) => agent.group?.id === groupId && !agent.jobsOnly && agent.retired === undefined);
}
