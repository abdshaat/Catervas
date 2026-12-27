import type { ThreadReason, ThreadRequest } from "@catervas/core";
import type { SessionView, WorkspaceThread } from "@catervas/daemon";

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

/** The groups of Waiting on you, top to bottom, as the approved mockup orders them. */
export const REASON_ORDER: readonly ThreadReason[] = ["needs-you", "idle", "merge", "working"];

/** The heading of each group, and the word for the reason beside a chat. */
export const REASON_WORDS: Record<ThreadReason, string> = {
  "needs-you": "Needs you",
  idle: "Idle",
  merge: "Waiting for merge",
  working: "Working",
};

/** The threads of one reason, under its heading. */
export interface ReasonGroup {
  reason: ThreadReason;
  title: string;
  threads: WorkspaceThread[];
}

/**
 * Every unsettled thread, grouped by why it is not settled, in the order "Needs you", "Idle", "Waiting for merge",
 * "Working". A group with no thread is left out. Idle threads come oldest change first, so that the thread left longest
 * is at the top; the other groups come newest change first.
 */
export function unsettledGroups(threads: readonly WorkspaceThread[]): ReasonGroup[] {
  return REASON_ORDER.map((reason) => {
    const own = threads.filter((thread) => !thread.state.settled && thread.state.reason === reason);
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

/** How many threads are not settled. */
export function unsettledCount(threads: readonly WorkspaceThread[]): number {
  return threads.filter((thread) => !thread.state.settled).length;
}

/**
 * The count beside "Waiting on you" in the sidebar, for the workspace on screen: its unsettled threads and the board's
 * cards that wait on the person. The approvals and the questions in a chat are inside threads now, so they are not
 * counted again. Until the workspace's threads are read, and for the agents in no workspace, which have no threads to
 * read, it stays the count of before: `before` is the approvals and the questions in a chat waiting there.
 */
export function waitingOnYouCount(threads: readonly WorkspaceThread[] | undefined, before: number, cards: number): number {
  return (threads === undefined ? before : unsettledCount(threads)) + cards;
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

/** A request's mark: open ○, waiting for merge ◐, settled ✓, closed by the person ✕. */
export function requestMark(request: Pick<ThreadRequest, "state">): RequestMark {
  switch (request.state) {
    case "open":
      return { symbol: "○", label: "Open" };
    case "merge":
      return { symbol: "◐", label: "Waiting for merge" };
    case "settled":
      return { symbol: "✓", label: "Settled" };
    case "closed":
      return { symbol: "✕", label: "Closed by you" };
  }
}

/** The pull requests a request waits on, in words: "PR 344 open", or "PR 344 open, PR 345 open". Null when none. */
export function pullRequestWords(request: Pick<ThreadRequest, "pullRequests">): string | null {
  const open = request.pullRequests.filter((pull) => pull.state === "open" || pull.state === "draft");
  return open.length === 0 ? null : open.map((pull) => `PR ${pull.number} ${pull.state === "draft" ? "draft" : "open"}`).join(", ");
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

/** What a settled request says it came to: its result's first line, "Closed by you" for one closed, or nothing. */
export function requestOutcome(request: Pick<ThreadRequest, "state" | "result">): string | null {
  if (request.state === "closed") return "Closed by you";
  return firstLine(request.result);
}

/**
 * The questions asked in a chat that a "Needs you" thread card draws, as "<agent id> <conversation id>". Waiting on
 * you leaves these out of its "Asked in a chat" section, so that a question is not shown twice. A question of an
 * agent in no workspace, or of a thread not in the list read, stays in that section.
 */
export function drawnInThreads(groups: readonly ReasonGroup[]): Set<string> {
  const drawn = new Set<string>();
  for (const group of groups) {
    if (group.reason !== "needs-you") continue;
    for (const thread of group.threads) drawn.add(`${thread.agentId} ${thread.sessionId}`);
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
const SHOWN_FIRST = ["open", "draft", "closed", "merged"] as const;

/** The one state that the symbol of a thread with several pull requests shows. */
export function shownPullState(pulls: { state: (typeof SHOWN_FIRST)[number] }[]): (typeof SHOWN_FIRST)[number] {
  return SHOWN_FIRST.find(state => pulls.some(pull => pull.state === state)) ?? "open";
}
