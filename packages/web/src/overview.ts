import { nextWake } from "@catervas/core";
import type { AgentView, JobStatus, SessionView, WorkspaceItemSummary } from "@catervas/daemon";
import { usedSessions } from "./conversationMenu";

/*
 * The plain logic behind the Home and workspace dashboards: which jobs exist,
 * when each would next wake up, how many agents are in each state, and which
 * conversations are the most recent. Kept apart from the screens so that it
 * can be tested without a browser.
 */

/** The states an agent can be in, in the order the dashboards show them. */
export const STATE_ORDER = ["wait", "fail", "work", "run", "idle"] as const;
export type StateKey = (typeof STATE_ORDER)[number];

export const STATE_WORDS: Record<StateKey, string> = {
  wait: "Waiting for you",
  fail: "Stopped with a problem",
  work: "Working",
  run: "Ready",
  idle: "Stopped",
};

/** Which state an agent is in. Starting and stopping count as working. */
export function stateKey(agent: Pick<AgentView, "state" | "activity">): StateKey {
  if (agent.state === "error") return "fail";
  if (agent.state === "starting" || agent.state === "provisioning" || agent.state === "stopping") return "work";
  if (agent.state === "stopped") return "idle";
  if (agent.activity === "awaiting-approval") return "wait";
  if (agent.activity === "busy") return "work";
  return "run";
}

/** How many agents are in each state. */
export function countStates(agents: Pick<AgentView, "state" | "activity">[]): Record<StateKey, number> {
  const counts: Record<StateKey, number> = { wait: 0, fail: 0, work: 0, run: 0, idle: 0 };
  for (const agent of agents) counts[stateKey(agent)] += 1;
  return counts;
}

/**
 * How many agents are running: started and not stopped, whether they are idle,
 * busy or waiting for an answer. Every dashboard counts "running" this way.
 */
export function runningCount(agents: Pick<AgentView, "state">[]): number {
  return agents.filter((agent) => agent.state === "running").length;
}

export { nextWake };

/** "Today 07:00", "Tomorrow 07:00" or "Mon 07:00", for a moment within the coming week. */
export function wakeWords(when: Date, now: Date = new Date()): string {
  const time = `${String(when.getHours()).padStart(2, "0")}:${String(when.getMinutes()).padStart(2, "0")}`;
  const dayStart = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const days = Math.round((dayStart(when) - dayStart(now)) / 86_400_000);
  if (days === 0) return `Today ${time}`;
  if (days === 1) return `Tomorrow ${time}`;
  return `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][when.getDay()]} ${time}`;
}

/** A conversation with the agent it belongs to. */
export interface RecentConversation {
  agent: Pick<AgentView, "id" | "name">;
  session: SessionView;
}

/** The most recent conversations across these agents, newest first, without those in which nobody wrote. */
export function recentConversations(
  agents: Pick<AgentView, "id" | "name">[],
  sessions: Record<string, SessionView[]>,
  limit: number,
): RecentConversation[] {
  return agents
    .flatMap((agent) => usedSessions(sessions[agent.id] ?? [], () => false).map((session) => ({ agent: { id: agent.id, name: agent.name }, session })))
    .sort((a, b) => b.session.createdAt - a.session.createdAt)
    .slice(0, limit);
}

/** One line of Home's Recent list: a page that changed, or a conversation that was written in. */
export type RecentEntry =
  | { kind: "item"; item: WorkspaceItemSummary; at: number }
  | { kind: "chat"; agent: Pick<AgentView, "id" | "name">; session: SessionView; at: number };

/**
 * What changed lately in a workspace, newest first, as Home's Recent list shows it (redesign of 16 December 2026):
 * its pages by their last change, and its conversations by when they were last written in.
 */
export function recentActivity(items: WorkspaceItemSummary[], conversations: RecentConversation[], limit: number): RecentEntry[] {
  const entries: RecentEntry[] = [
    ...items.map((item) => ({ kind: "item" as const, item, at: item.updatedAt ?? item.createdAt })),
    ...conversations.map(({ agent, session }) => ({ kind: "chat" as const, agent, session, at: session.lastActiveAt ?? session.createdAt })),
  ];
  return entries.sort((a, b) => b.at - a.at).slice(0, limit);
}

/** "Just now", "5 min ago", "3 h ago", "Yesterday" or "12 Nov", for a time in the past. */
export function ago(time: number, now: number = Date.now()): string {
  const minutes = Math.floor((now - time) / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  const today = new Date(now);
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  if (time >= startOfToday) return `${hours} h ago`;
  if (time >= startOfToday - 86_400_000) return "Yesterday";
  return new Date(time).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

/** How many jobs a workspace has, from what the dashboard knows of every job. */
export function groupJobCount(statuses: Pick<JobStatus, "groupId">[], groupId: string): number {
  return statuses.filter((status) => status.groupId === groupId).length;
}

/**
 * The time zone the jobs' wake-up times are in, as Catervas says with each job, or undefined when it has said nothing
 * yet, as when there are no jobs. Until December 2026 it came with each whiteboard, which left Catervas.
 */
export function jobsTimeZone(statuses: Partial<Pick<JobStatus, "timeZone">>[]): string | undefined {
  return statuses.find((status) => typeof status.timeZone === "string" && status.timeZone !== "")?.timeZone;
}
