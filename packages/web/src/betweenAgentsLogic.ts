import type { ConversationOverview } from "@catervas/core";
import type { AgentView, WorkspaceThread } from "@catervas/daemon";

/*
 * The pure choices about work between the agents of a workspace, and about what a reply left out, for the chat and its
 * panel (user test, 29 December 2026).
 */

/** The other agents of an agent's workspace that a person can talk to. */
export function otherAgentsOf(agents: readonly AgentView[], agent: AgentView): AgentView[] {
  if (!agent.group) return [];
  return agents.filter((each) => each.id !== agent.id && each.group?.id === agent.group!.id && !each.jobsOnly && each.retired === undefined);
}

/** The most threads that the menu "Use in another thread" names. */
const MOST_THREADS = 8;

/** The threads of other agents that a person can take an answer to: those that go on, newest first. */
export function threadsFor(threads: readonly WorkspaceThread[], others: readonly AgentView[]): WorkspaceThread[] {
  const ids = new Set(others.map((agent) => agent.id));
  return threads.filter((thread) => ids.has(thread.agentId) && !thread.state.settled && thread.title !== null).sort((a, b) => b.lastActiveAt - a.lastActiveAt).slice(0, MOST_THREADS);
}

/** An agent's answer as the message box of another thread gets it. claims.ts reads the first line back. */
export function answerFor(agentName: string, title: string, answer: string): string {
  return `${agentName} wrote in the thread “${title}”:\n\n${answer.trim()}\n\n`;
}

/** A message with more points than this holds pasted text, not a list of wishes. */
const MOST_POINTS = 12;

/** The points of a message that the person wrote as a list, or none for any other message. */
export function pointsOf(message: string): string[] {
  const text = message.replace(/```[^]*?(?:```|$)/g, "");
  const lines = [...text.matchAll(/^[ \t]*(?:[-*•]|\d{1,2}[.)])[ \t]+(\S.*)$/gm)].map((match) => match[1]!.trim());
  const points = lines.length > 1 ? lines : inLine(text);
  return points.length > 1 && points.length <= MOST_POINTS ? points : [];
}

/** The points of "1) the heading 2) the button", whose numbers follow each other from 1. */
function inLine(text: string): string[] {
  const marks = [...text.matchAll(/(?:^|\s)(\d{1,2})[.)]\s+(?=\S)/g)];
  if (marks.some((mark, at) => Number(mark[1]) !== at + 1)) return [];
  return marks.map((mark, at) => text.slice(mark.index + mark[0].length, marks[at + 1]?.index).split("\n")[0]!.trim().replace(/[,;]$/, ""));
}

export interface WorkStep {
  words: string;
  /** "failed" only for tests: Catervas saw them run, and they did not succeed. */
  state: "seen" | "not-seen" | "failed";
}

/**
 * The steps of the workflow "Build a feature" that Catervas can see by itself, or null for a thread without code work.
 * It never takes them from the words of a reply.
 */
export function workSteps(thread: WorkspaceThread, work: ConversationOverview["work"]): WorkStep[] | null {
  const pulls = [...thread.requests.flatMap((request) => request.pullRequests), ...thread.otherPullRequests];
  if (!work && pulls.length === 0 && !thread.requests.some((request) => request.code)) return null;
  const seen = (words: string, is: boolean): WorkStep => ({ words, state: is ? "seen" : "not-seen" });
  return [
    seen("A recorded request", thread.requests.length > 0),
    seen("A branch of its own", work?.branch === true || pulls.length > 0),
    work?.tests === "failed" ? { words: "The last run of the tests did not succeed", state: "failed" } : seen("A run of the tests", work?.tests === "ran"),
    seen("A pull request", pulls.length > 0),
    seen("The merge", pulls.length > 0 && pulls.every((pull) => pull.state === "merged")),
  ];
}
