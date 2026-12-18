import { checkWorkflow, nextWake, stepLabel, type BoardScope, type StepKind, type Workflow, type WorkflowProblem } from "@catervas/core";
import type { AgentView, BoardView, GroupView, JobRunView, JobStatus, SessionView, WorkspaceItemSummary } from "@catervas/daemon";
import { scheduleWords } from "./board";

/*
 * The plain logic behind the Home and workspace dashboards: which jobs exist,
 * when each would next wake up, how many agents are in each state, and which
 * conversations are the most recent. Kept apart from the screens so that it
 * can be tested without a browser.
 */

/**
 * The states an agent can be in, in the order the dashboards show them. "Asleep" is only for agents that sleep when
 * idle, as in the cloud; a computer's own Catervas never has one there, so it shows the same five as before.
 */
export const STATE_ORDER = ["wait", "fail", "work", "run", "asleep", "idle"] as const;
export type StateKey = (typeof STATE_ORDER)[number];

export const STATE_WORDS: Record<StateKey, string> = {
  wait: "Waiting for you",
  fail: "Stopped with a problem",
  work: "Working",
  run: "Ready",
  asleep: "Asleep",
  idle: "Stopped",
};

/**
 * Which state an agent is in. Starting and stopping count as working. Where agents sleep, a stopped agent is asleep,
 * and one with a message waiting is already waking, which counts as working.
 */
export function stateKey(agent: Pick<AgentView, "state" | "activity"> & Partial<Pick<AgentView, "asleep" | "waiting">>): StateKey {
  if (agent.state === "error") return "fail";
  if (agent.state === "starting" || agent.state === "provisioning" || agent.state === "stopping") return "work";
  if (agent.state === "stopped" && agent.asleep !== undefined) return (agent.waiting ?? 0) > 0 ? "work" : "asleep";
  if (agent.state === "stopped") return "idle";
  if (agent.activity === "awaiting-approval") return "wait";
  if (agent.activity === "busy") return "work";
  return "run";
}

/** How many agents are in each state. */
export function countStates(agents: (Pick<AgentView, "state" | "activity"> & Partial<Pick<AgentView, "asleep" | "waiting">>)[]): Record<StateKey, number> {
  const counts: Record<StateKey, number> = { wait: 0, fail: 0, work: 0, run: 0, asleep: 0, idle: 0 };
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

/** A workflow, seen as a job: what it is called, where it lives, who runs it and when it would wake. */
export interface Job {
  /** Unique across boards: the board's key and the workflow's id. */
  key: string;
  workflowId: string;
  name: string;
  scope: BoardScope;
  /** The workspace whose whiteboard it is on, or null for an agent's own board. */
  groupId: string | null;
  /** Where it is drawn: the agent's name, or the workspace's and the whiteboard's, such as "Client A · Releases". */
  ownerName: string;
  /** The schedule in words, such as "Weekdays at 07:00", or "No schedule". */
  schedule: string;
  /** The next time it would wake up, if it has a schedule with days on it. */
  next: Date | null;
  /** The agent that runs it, if one is chosen and still exists. */
  runner: Pick<AgentView, "id" | "name"> | null;
  /** How often it wakes up, in words, such as "Five times a week". */
  frequency: string;
  /** The steps that do something: tasks, checks, questions to a person. */
  steps: number;
  /** Those steps in the order a run reaches them, each with what it says to do. */
  outline: JobStep[];
  /** Connectors it needs, by name. */
  needs: string[];
  /** What must be fixed before it could run. Empty when it is ready. */
  problems: WorkflowProblem[];
  /** Whether it is switched on, so that it wakes up by itself. */
  enabled: boolean;
  /** The run that is going now, if one is. */
  run: JobRunView | null;
  /** The last run that ended, if there has been one. */
  last: JobRunView | null;
}

/** One step of a job that does something, for the card that explains the job. */
export interface JobStep {
  id: string;
  kind: Extract<StepKind, "task" | "check" | "ask">;
  /** The step's own title, or the name of its kind. */
  label: string;
  /** What the agent is told to do, the yes-or-no question, or what the person is asked. */
  instructions: string;
}

/** The key the store keeps a board under. */
export function scopeKey(scope: BoardScope): string {
  return `${scope.kind}:${scope.id}`;
}

/**
 * The boards a set of jobs comes from: every whiteboard of every workspace,
 * and each agent in no workspace (those agents have a whiteboard of their own).
 */
export function jobScopes(groups: Pick<GroupView, "boards">[], agents: Pick<AgentView, "id" | "group">[]): BoardScope[] {
  return [
    ...groups.flatMap((group) => group.boards.map((board) => ({ kind: "board" as const, id: board.id }))),
    ...agents.filter((agent) => agent.group === null).map((agent) => ({ kind: "agent" as const, id: agent.id })),
  ];
}

/** The jobs on one board, in the order they were drawn. */
export function jobsOnBoard(
  board: Pick<BoardView, "scope" | "name" | "title" | "groupId" | "doc">,
  agents: Pick<AgentView, "id" | "name">[],
  members: string[] | null,
  now: Date = new Date(),
  statuses: JobStatus[] = [],
): Job[] {
  return board.doc.workflows.map((workflow) => {
    const status = statuses.find(
      (each) => each.workflowId === workflow.id && each.scope?.kind === board.scope.kind && each.scope?.id === board.scope.id,
    );
    const wake = workflow.steps.find((step) => step.kind === "wake");
    const runnerId = board.scope.kind === "agent" ? board.scope.id : workflow.runnerId;
    const runner = agents.find((agent) => agent.id === runnerId) ?? null;
    return {
      key: `${scopeKey(board.scope)}:${workflow.id}`,
      workflowId: workflow.id,
      name: workflow.name.trim() || "Untitled workflow",
      scope: board.scope,
      groupId: board.groupId,
      ownerName: board.groupId === null ? board.name : `${board.name} · ${board.title}`,
      schedule: scheduleWords(wake?.schedule, wake?.card, wake?.pullRequestComment),
      next: wake?.schedule ? nextWake(wake.schedule, now) : null,
      frequency: wake?.card ? "Each time a card lands" : wake?.pullRequestComment ? "Each pull request comment" : frequencyWords(wake?.schedule),
      runner: runner ? { id: runner.id, name: runner.name } : null,
      steps: workflow.steps.filter((step) => step.kind === "task" || step.kind === "check" || step.kind === "ask").length,
      outline: jobOutline(workflow),
      needs: workflow.needs,
      problems: checkWorkflow(workflow as Workflow, { members }),
      enabled: status?.enabled ?? false,
      run: status?.run ?? null,
      last: status?.last ?? null,
    };
  });
}

/**
 * The steps of a workflow that do something, in the order a run reaches them:
 * from Wake up along the arrows, nearest first. Steps no arrow leads to come
 * last, in the order they were made. Notes, Wake up and End are left out.
 */
export function jobOutline(workflow: Pick<Workflow, "steps" | "links">): JobStep[] {
  const byId = new Map(workflow.steps.map((step) => [step.id, step]));
  const order: string[] = [];
  const seen = new Set<string>();
  const queue = workflow.steps.filter((step) => step.kind === "wake").map((step) => step.id);
  while (queue.length > 0) {
    const id = queue.shift()!;
    if (seen.has(id) || !byId.has(id)) continue;
    seen.add(id);
    order.push(id);
    for (const link of workflow.links) if (link.from === id) queue.push(link.to);
  }
  for (const step of workflow.steps) if (!seen.has(step.id)) order.push(step.id);
  return order.flatMap((id) => {
    const step = byId.get(id)!;
    if (step.kind !== "task" && step.kind !== "check" && step.kind !== "ask") return [];
    return [{ id: step.id, kind: step.kind, label: stepLabel(step), instructions: step.instructions.trim() }];
  });
}

/** How often a schedule wakes up, in words: "Once a day", "Five times a week", "Once a week". */
export function frequencyWords(schedule: { days: number[] } | undefined): string {
  if (!schedule) return "Not set";
  const count = new Set(schedule.days).size;
  if (count === 0) return "Never, because no days are chosen";
  if (count === 7) return "Once a day";
  return `${["Once", "Twice", "Three times", "Four times", "Five times", "Six times"][count - 1]} a week`;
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

/** How a job stands, as one or two words and the state colour that goes with them. */
export function jobState(job: Pick<Job, "problems" | "enabled" | "run">): { words: string; tone: "fail" | "wait" | "work" | "run" | "idle" } {
  if (job.run?.state === "asking") return { words: "Waiting for you", tone: "wait" };
  if (job.run?.state === "running") return { words: "Running", tone: "work" };
  if (job.run?.state === "waiting") return { words: "About to run", tone: "work" };
  if (job.problems.length > 0) return { words: job.problems.length === 1 ? "1 to fix" : `${job.problems.length} to fix`, tone: "fail" };
  return job.enabled ? { words: "On", tone: "run" } : { words: "Off", tone: "idle" };
}

/** How a run ended or stands, as a short sentence: "Finished", "Failed", "Running: Fix it". */
export function runWords(run: JobRunView): string {
  switch (run.state) {
    case "waiting":
      return "About to run";
    case "running":
      return run.step ? `Running: ${run.step.label}` : "Running";
    case "asking":
      return run.step ? `Waiting for your answer: ${run.step.label}` : "Waiting for your answer";
    case "done":
      return "Finished";
    case "failed":
      return "Failed";
    case "stopped":
      return "Stopped";
    case "skipped":
      return "Skipped";
    case "missed":
      return "Missed";
  }
}

/** What started a run, in words. */
export function triggerWords(run: Pick<JobRunView, "trigger">): string {
  return run.trigger === "manual" ? "Run by hand" : run.trigger === "catch-up" ? "Caught up after Catervas was off" : "On schedule";
}

/** Jobs with a next wake-up first, soonest first; then the rest, by name. */
export function byNextWake(jobs: Job[]): Job[] {
  return [...jobs].sort((a, b) => {
    if (a.next && b.next) return a.next.getTime() - b.next.getTime();
    if (a.next) return -1;
    if (b.next) return 1;
    return a.name.localeCompare(b.name);
  });
}

/** A conversation with the agent it belongs to. */
export interface RecentConversation {
  agent: Pick<AgentView, "id" | "name">;
  session: SessionView;
}

/** The most recent conversations across these agents, newest first. */
export function recentConversations(
  agents: Pick<AgentView, "id" | "name">[],
  sessions: Record<string, SessionView[]>,
  limit: number,
): RecentConversation[] {
  return agents
    .flatMap((agent) => (sessions[agent.id] ?? []).map((session) => ({ agent: { id: agent.id, name: agent.name }, session })))
    .sort((a, b) => b.session.createdAt - a.session.createdAt)
    .slice(0, limit);
}

/** One line of Home's Recent list: a page or spreadsheet that changed, or a conversation that was written in. */
export type RecentEntry =
  | { kind: "item"; item: WorkspaceItemSummary; at: number }
  | { kind: "chat"; agent: Pick<AgentView, "id" | "name">; session: SessionView; at: number };

/**
 * What changed lately in a workspace, newest first, as Home's Recent list shows it (redesign of 16 December 2026):
 * its pages and spreadsheets by their last change, and its conversations by when they were last written in.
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
