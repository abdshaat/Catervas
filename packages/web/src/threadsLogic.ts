import { cannotSeeMerge, closedWords, type LinkedPullRequestState, type ThreadReason, type ThreadRequest, type ThreadState } from "@catervas/core";
import type { AgentView, GroupView, SessionView, WorkspaceNotice, WorkspaceThread } from "@catervas/daemon";
import { agentsOn, LOOSE_SPACE } from "./space";

/**
 * Threads in the dashboard (owner, 19 December 2026; design "Threads: settled and unsettled work"). Every conversation
 * of an agent is a thread. The agent records each request of the person, and Catervas works out whether the thread is
 * settled. These are the pure choices that Waiting on you, Settled, the panel beside the chat and the sidebar's count
 * make from the threads that `GET /api/groups/:id/threads` gives.
 */

/** The words for a thread that has no title yet. */
export const NEW_THREAD = "New thread";

/** A thread's title, or "New thread" while it has none. */
export function threadTitle(thread: Pick<WorkspaceThread, "title">): string {
  const title = thread.title?.trim() ?? "";
  return title === "" ? NEW_THREAD : title;
}

/** The groups of Waiting on you, top to bottom. The last one is the quiet group. */
export const REASON_ORDER: readonly ThreadReason[] = ["needs-you", "working", "merge", "idle"];

/** The heading of each group, and the word for the reason beside a chat. */
export const REASON_WORDS: Record<ThreadReason, string> = {
  "needs-you": "Needs you",
  working: "Working",
  merge: "Waiting for merge",
  idle: "Not settled yet",
};

/** The threads of one reason, under its heading. */
export interface ReasonGroup {
  reason: ThreadReason;
  title: string;
  threads: WorkspaceThread[];
}

/** Names a thread among all agents. */
export function threadKey(thread: Pick<WorkspaceThread, "agentId" | "sessionId">): string {
  return `${thread.agentId} ${thread.sessionId}`;
}

/** The failed replies that the person looked at: by thread, its last change at that time. */
export type Looked = Readonly<Record<string, number>>;

/**
 * A thread that needs the person although no approval or question of it waits: a restart stopped its work, its pull
 * request was closed without a merge, or its last reply ended with a problem that the person did not look at.
 */
export function needsLook(thread: WorkspaceThread, looked: Looked = {}): boolean {
  if (thread.state.settled) return false;
  // Without words of its own, "needs-you" is an approval or a question, which is counted by itself.
  if (thread.state.reason === "needs-you") return thread.state.goOn === true || thread.state.detail !== null;
  return thread.state.reason === "idle" && thread.state.failed === true && (looked[threadKey(thread)] ?? 0) < thread.lastActiveAt;
}

/**
 * What needs the person in one place. Every count of the dashboard comes from here, so that they never disagree: the
 * approvals and questions of the agents there, the threads of `needsLook`, and the notices from Catervas. Threads are
 * left out until they are read, and for the agents in no workspace, which have none.
 */
export function needsPerson(
  agents: readonly Pick<AgentView, "pendingPermissions" | "chatQuestions">[],
  threads: readonly WorkspaceThread[] | undefined,
  notices: number,
  looked: Looked = {},
): { count: number; threads: WorkspaceThread[] } {
  const asks = agents.reduce((total, agent) => total + agent.pendingPermissions.length + (agent.chatQuestions?.length ?? 0), 0);
  const own = (threads ?? []).filter((thread) => needsLook(thread, looked)).sort((a, b) => b.lastActiveAt - a.lastActiveAt);
  return { count: asks + own.length + notices, threads: own };
}

/**
 * The first line of Waiting on you. The number holds no thread that waits for a merge (owner), so the line names those
 * too: "Nothing is waiting for you" stood over a pull request that only the person can merge.
 */
export function waitingLine(count: number, merges: number): string {
  const waits = merges === 0 ? "" : ` ${merges} ${merges === 1 ? "thread waits" : "threads wait"} for a merge.`;
  if (count === 0) return waits === "" ? "Nothing is waiting for you." : `No question is waiting for you.${waits}`;
  return `${count} ${count === 1 ? "thing is" : "things are"} waiting for you.${waits}`;
}

/** What the lists of the dashboard hold that `needsPerson` reads. */
export interface NeedsState {
  agents: AgentView[];
  groups: GroupView[];
  threads: Readonly<Record<string, WorkspaceThread[] | undefined>>;
  notices: Readonly<Record<string, WorkspaceNotice[] | undefined>>;
}

/** What needs the person in a workspace, or among the agents in no workspace. */
export function needsIn(state: NeedsState, space: string | null, looked: Looked) {
  const group = space === null || space === LOOSE_SPACE ? null : space;
  return needsPerson(agentsOn(space, state.agents, state.groups), group === null ? undefined : state.threads[group], group === null ? 0 : (state.notices[group]?.length ?? 0), looked);
}

/** How many things need the person in all places together, for the tab's title and a screen reader. */
export function needsEverywhere(state: NeedsState, looked: Looked): number {
  return [...state.groups.map((group) => group.id), LOOSE_SPACE].reduce((total, space) => total + needsIn(state, space, looked).count, 0);
}

/** A thread where nobody wrote anything yet: it has no title and no request. Waiting on you does not list it. */
function nobodyWrote(thread: WorkspaceThread): boolean {
  return !thread.state.settled && thread.state.reason === "idle" && !thread.state.failed && thread.title === null && thread.requests.length === 0;
}

/**
 * Every unsettled thread, grouped by why it is not settled: "Needs you", "Working", "Waiting for merge", and the quiet
 * "Not settled yet". A group with no thread is left out. Quiet threads come oldest change first, so that the thread
 * left longest is at the top; the other groups come newest change first.
 */
export function unsettledGroups(threads: readonly WorkspaceThread[], looked: Looked = {}): ReasonGroup[] {
  const listed = threads.filter((thread) => !thread.state.settled && !nobodyWrote(thread));
  return REASON_ORDER.map((reason) => {
    const own = listed.filter((thread) => !thread.state.settled && (needsLook(thread, looked) ? "needs-you" : thread.state.reason) === reason);
    const sorted = [...own].sort((a, b) => (reason === "idle" ? a.lastActiveAt - b.lastActiveAt : b.lastActiveAt - a.lastActiveAt));
    return { reason, title: REASON_WORDS[reason], threads: sorted };
  }).filter((group) => group.threads.length > 0);
}

/**
 * The threads whose work a restart cut short and that wait for Go on, newest change first. The service decides which
 * (`threadState` in core); Home and Waiting on you both read the mark `goOn` through this one function.
 */
export function stoppedThreads(threads: readonly WorkspaceThread[]): WorkspaceThread[] {
  return threads.filter((thread) => !thread.state.settled && thread.state.goOn === true).sort((a, b) => b.lastActiveAt - a.lastActiveAt);
}

/**
 * When a settled thread was settled: when the person settled it by hand or its last request ended, whichever is later,
 * or its last change when neither says.
 */
export function settledAt(thread: Pick<WorkspaceThread, "requests" | "lastActiveAt" | "settledByPersonAt">): number {
  const ends = thread.requests.map((request) => request.endedAt ?? 0);
  return Math.max(0, thread.settledByPersonAt ?? 0, ...ends) || thread.lastActiveAt;
}

/** The settled threads of one day, under its heading. */
export interface SettledDay {
  /** "Today", "Yesterday" or the date, such as "17 December" or "17 December 2025" in another year. */
  label: string;
  threads: WorkspaceThread[];
}

/** The start of the local calendar day that holds a moment. */
function dayStart(at: number): number {
  const day = new Date(at);
  return new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime();
}

/** The heading of the day that holds `at`, seen on the day that holds `now`. Days are calendar days where the browser is. */
export function dayLabel(at: number, now: number): string {
  const day = dayStart(at);
  const today = dayStart(now);
  if (day === today) return "Today";
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  if (day === yesterday.getTime()) return "Yesterday";
  const sameYear = new Date(at).getFullYear() === new Date(now).getFullYear();
  return new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "long", ...(sameYear ? {} : { year: "numeric" }) });
}

/** The settled threads, newest settled first, grouped by the day they were settled. */
export function settledByDay(threads: readonly WorkspaceThread[], now: number): SettledDay[] {
  const settled = threads.filter((thread) => thread.state.settled).sort((a, b) => settledAt(b) - settledAt(a));
  const days: SettledDay[] = [];
  let day: number | null = null;
  for (const thread of settled) {
    const at = settledAt(thread);
    // The words of a date take the browser long to write, so they are written once for each day.
    if (dayStart(at) === day) days[days.length - 1]!.threads.push(thread);
    else days.push({ label: dayLabel(at, now), threads: [thread] });
    day = dayStart(at);
  }
  return days;
}

/** The thread of one conversation, when the threads of its workspace were read. */
export function threadOf(threads: readonly WorkspaceThread[] | undefined, agentId: string, sessionId: string | null): WorkspaceThread | null {
  if (!threads || sessionId === null) return null;
  return threads.find((thread) => thread.agentId === agentId && thread.sessionId === sessionId) ?? null;
}

/** The mark of a request and its words for a screen reader. */
export interface RequestMark {
  symbol: string;
  label: string;
}

/** A request's mark: open ○, waiting for merge ◐, settled ✓, closed ✕. */
export function requestMark(request: Pick<ThreadRequest, "state" | "result"> & Partial<Pick<ThreadRequest, "pullRequests">>): RequestMark {
  switch (request.state) {
    case "open":
      return { symbol: "○", label: "Open" };
    case "merge":
      return { symbol: "◐", label: cannotSeeMerge(request) ? "Catervas cannot see its pull request" : "Waiting for merge" };
    case "settled":
      return { symbol: "✓", label: "Settled" };
    case "closed":
      return { symbol: "✕", label: closedWords(request) };
  }
}

/** The pull requests a request waits on, in words: "PR 344 open", or "PR 344 open, PR 345 open". Null when none. */
export function pullRequestWords(request: Pick<ThreadRequest, "pullRequests">): string | null {
  const open = request.pullRequests.filter((pull) => pull.state === "open" || pull.state === "draft");
  return open.length === 0 ? null : open.map((pull) => `PR ${pull.number} ${PULL_WORDS[pullState(pull)]}`).join(", ");
}

/** A pull request's state as a screen shows it. "unseen": it was open when Catervas last saw it, and nobody can say what came of it. */
export type ShownPullState = LinkedPullRequestState | "unseen";

export function pullState(pull: { state: LinkedPullRequestState; unseen?: true }): ShownPullState {
  return pull.unseen && (pull.state === "open" || pull.state === "draft") ? "unseen" : pull.state;
}

export const PULL_WORDS: Record<ShownPullState, string> = { draft: "draft", open: "open", merged: "merged", closed: "closed", unseen: "not visible to Catervas" };

/** Whether the person can settle a thread by hand now: nothing goes on in it, and no question or approval waits there. */
export function canSettle(state: ThreadState): boolean {
  return !state.settled && state.reason !== "working" && (state.reason !== "needs-you" || state.detail !== null);
}

/**
 * The first line of a request's result, in plain words: a link written as [words](address) keeps its words only.
 * Null when there is no result.
 */
export function firstLine(result: string | null): string | null {
  if (!result) return null;
  const line = result.split(/\r?\n/).map((each) => each.trim()).find((each) => each !== "");
  if (!line) return null;
  return line.replace(/\[([^[\]]+)\]\((?:(?!\]\()[^)])*\)/g, "$1");
}

/** What a settled request says it came to: its result's first line, who closed it for one closed, or nothing. */
export function requestOutcome(request: Pick<ThreadRequest, "state" | "result">): string | null {
  if (request.state === "closed") return closedWords(request);
  return firstLine(request.result);
}

/**
 * The conversations that a "Needs you" thread card stands for, as "<agent id> <conversation id>". Waiting on you draws
 * their approvals and questions on the card, and leaves them out of the sections below, so that nothing shows twice.
 */
export function drawnInThreads(groups: readonly ReasonGroup[]): Set<string> {
  const drawn = new Set<string>();
  for (const group of groups) {
    if (group.reason !== "needs-you") continue;
    for (const thread of group.threads) drawn.add(threadKey(thread));
  }
  return drawn;
}

/** The questions asked in a chat that still need their own section, as no thread card draws them. */
export function questionsLeftOver<T extends { agent: { id: string }; question: { sessionId: string } }>(questions: readonly T[], drawn: Set<string>): T[] {
  return questions.filter(({ agent, question }) => !drawn.has(`${agent.id} ${question.sessionId}`));
}

/** Approvals, newest first; two asked at the same moment keep their order. */
export function approvalsNewestFirst<T extends { permission: { askedAt?: number } }>(list: T[]): T[] {
  return list
    .map((each, index) => ({ each, index }))
    .sort((a, b) => (b.each.permission.askedAt ?? 0) - (a.each.permission.askedAt ?? 0) || a.index - b.index)
    .map(({ each }) => each);
}

const ENDED = new Set<string>(["merged", "closed"]);

/**
 * Include older conversations that only recorded a command. Prefer the checked request over a stale command mark,
 * except that a merged or closed state always stays: Catervas stops asking GitHub about a request once it is closed or
 * settled, so its link can still say "open" after the conversation's own mark learned of the merge.
 */
export function conversationPulls(thread: Pick<WorkspaceThread, "requests"> | null, session: Pick<SessionView, "pullRequest" | "pullRequests">) {
  const pulls = new Map<string, NonNullable<SessionView["pullRequest"]>>();
  for (const mark of session.pullRequests ?? (session.pullRequest ? [session.pullRequest] : [])) pulls.set(mark.url.toLowerCase(), mark);
  for (const request of thread?.requests ?? []) {
    for (const pull of request.pullRequests) {
      const key = pull.url.toLowerCase();
      const kept = pulls.get(key);
      if (!kept || (pull.checkedAt > 0 && (ENDED.has(pull.state) || !ENDED.has(kept.state)))) pulls.set(key, pull);
    }
  }
  return [...pulls.values()];
}

/** The order in which a thread with several pull requests shows one symbol: the state that most needs the person first. */
const SHOWN_FIRST: readonly ShownPullState[] = ["open", "draft", "closed", "unseen", "merged"];

/** The one state that the symbol of a thread with several pull requests shows. */
export function shownPullState(pulls: { state: LinkedPullRequestState; unseen?: true }[]): ShownPullState {
  return SHOWN_FIRST.find(state => pulls.some(pull => pullState(pull) === state)) ?? "open";
}
