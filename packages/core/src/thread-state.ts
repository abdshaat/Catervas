/**
 * Threads: every conversation keeps a short list of the person's requests, and is settled when each one is finished
 * (owner, 19 December 2026; design "Threads: settled and unsettled work (design)"). Nobody stores a "settled" mark:
 * Catervas works it out each time from the requests and from what goes on in the conversation. The one exception: since
 * 20 December 2026 (owner) the person can settle a thread by hand from Waiting on you, and Catervas keeps the moment
 * they did, until their next message.
 */

/**
 * - "open": the agent works on it, or has not finished it.
 * - "merge": a request that changes code, finished by the agent, whose pull request is not merged yet.
 * - "settled": finished, with a result. A request that changes code is settled only by the merge of its pull requests.
 * - "closed": nobody wants it any more. The person closed it, or the agent did, which must only follow the person's words
 *   (`closedByAgent`).
 */
export type RequestState = "open" | "merge" | "settled" | "closed";

export type LinkedPullRequestState = "draft" | "open" | "merged" | "closed";

/** A pull request linked to a request, as GitHub last said it was. */
export interface LinkedPullRequest {
  url: string;
  /** "owner/name", as GitHub writes it. */
  repo: string;
  number: number;
  state: LinkedPullRequestState;
  /** Its title on GitHub, once Catervas asked for it. */
  title: string | null;
  /** When GitHub was last asked about it, in milliseconds; zero when it never was. */
  checkedAt: number;
  /** The failed checks already counted as faults, each as "<commit>:<check name>", so that each counts once. */
  failedChecks?: string[];
  /**
   * Catervas cannot read it on GitHub, so `state` is only what was last known, and nobody learns of its merge or its
   * close. Worked out each time somebody looks, and never kept.
   */
  unseen?: true;
}

export interface ThreadRequest {
  id: string;
  agentId: string;
  sessionId: string;
  /** A short line in the person's own terms. */
  words: string;
  /** It changes code: a feature, a bug fix or another change to a codebase. It settles only when its pull requests merge. */
  code: boolean;
  state: RequestState;
  /** What came of it, once settled: one or two sentences with the links. */
  result: string | null;
  pullRequests: LinkedPullRequest[];
  createdAt: number;
  /** When it was settled or closed, or null. */
  endedAt: number | null;
}

/** Why a thread is not settled, in the order they are checked. */
export type ThreadReason = "needs-you" | "working" | "merge" | "idle";

export type ThreadState =
  | { settled: true }
  /**
   * `goOn`: a restart cut the thread's work short, and the person can press Go on to let the agent continue.
   * `failed`: nothing goes on, and the last reply ended with a problem, so the person has to look at it.
   */
  | { settled: false; reason: ThreadReason; detail: string | null; goOn?: true; failed?: true };

/** What the state of a thread is made from. */
export interface ThreadFacts {
  requests: readonly ThreadRequest[];
  /** The person sent a message that the agent has not yet answered with a request tool or with no_new_request. */
  unhandledMessage: boolean;
  /** An approval, a chat question or a question of ask_the_person waits for the person in this thread. */
  asking: boolean;
  /** A reply goes on in the thread. */
  busy: boolean;
  /** Work of the thread broke off when Catervas was closed, and nothing took it up again since. */
  stoppedByRestart?: boolean;
  /** The reply ended but waits on something it started, such as a command or a helper in the background. */
  waitsOnStarted: boolean;
  /** A helper agent (a sub-thread) of this thread still works. */
  helpersWorking: boolean;
  /** How the last reply ended, or null when none ended yet. */
  lastEnd: "done" | "cancelled" | "error" | "limit" | null;
  /** The agent's program stopped with a problem. */
  agentFailed: boolean;
  /** Catervas sent "Continue" the most times in a row it may, and nothing moved. */
  stalled?: boolean;
  /** The conversation was there before threads, which counts it as settled while it has no request (design). */
  beforeThreads?: boolean;
  /** The person settled the thread by hand from Waiting on you, and sent no message after it. */
  settledByPerson?: boolean;
  /** Pull requests that the thread opened, that no request holds, and that GitHub says are not merged or closed yet. */
  waitingPullRequests?: readonly { number: number; unseen?: true }[];
  /** The person wants to settle a thread by hand while Catervas cannot see its pull request (QuestionSettings). */
  waitForUnseen?: boolean;
  /** The branch that the agent pushed last, while it has no pull request. */
  pushedBranch?: string | null;
}

/** An open code request whose every linked pull request was closed without a merge. */
export function closedWithoutMerge(request: ThreadRequest): LinkedPullRequest | null {
  if (!request.code || request.state !== "open" || request.pullRequests.length === 0) return null;
  if (request.pullRequests.some((pull) => pull.state !== "closed")) return null;
  return request.pullRequests[request.pullRequests.length - 1] ?? null;
}

/** The first line of the result of a request that the agent closed. The person did not press Close, so no screen says that they did. */
export const CLOSED_BY_AGENT = "Closed by the agent.";

/** Whether the agent closed the request, and not the person. */
export function closedByAgent(request: Pick<ThreadRequest, "state" | "result">): boolean {
  return request.state === "closed" && request.result?.split("\n")[0] === CLOSED_BY_AGENT;
}

/** Who closed a request, in words. */
export const closedWords = (request: Pick<ThreadRequest, "state" | "result">): string => (closedByAgent(request) ? "Closed by the agent" : "Closed by you");

/** Whether a request still counts against its thread. */
export function requestIsOpen(request: ThreadRequest): boolean {
  return request.state === "open" || request.state === "merge";
}

const isOpenPull = (pull: LinkedPullRequest): boolean => pull.state === "open" || pull.state === "draft";

/** Whether a request waits only for pull requests that Catervas cannot see, so that no news of a merge can come. */
export function cannotSeeMerge(request: Pick<ThreadRequest, "state"> & Partial<Pick<ThreadRequest, "pullRequests">>): boolean {
  const waits = request.state === "merge" ? (request.pullRequests ?? []).filter(isOpenPull) : [];
  return waits.length > 0 && waits.every((pull) => pull.unseen);
}

/** "PR 2", "PR 2 and PR 3" or "PR 2, PR 3 and PR 5". */
export function pullRequestNames(pulls: readonly { number: number }[]): string {
  const names = pulls.map((pull) => `PR ${pull.number}`);
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** The words for work that did not end well, as an idle thread's detail says them. */
export const THREAD_TROUBLES = {
  agent: "The agent's program stopped with a problem.",
  stalled: "The agent stopped three times without progress.",
  error: "The last reply ended in an error.",
  limit: "The last reply stopped at the model's usage limit.",
} as const;

/** The state of a thread, from its facts. */
export function threadState(facts: ThreadFacts): ThreadState {
  if (facts.asking) return { settled: false, reason: "needs-you", detail: null };
  if (facts.stoppedByRestart && !facts.busy) return { settled: false, reason: "needs-you", detail: "Stopped by a restart.", goOn: true };
  for (const request of facts.requests) {
    const closed = closedWithoutMerge(request);
    if (closed) return { settled: false, reason: "needs-you", detail: `PR ${closed.number} was closed without a merge.` };
  }
  if (facts.busy) return { settled: false, reason: "working", detail: null };
  // Settled by hand: it stays settled until the person writes again or the agent records a new request. Something the
  // reply left behind, such as a helper or a command in the background, does not keep it on Waiting on you.
  if (facts.settledByPerson && !facts.requests.some(requestIsOpen)) return { settled: true };
  if (facts.waitsOnStarted || facts.helpersWorking) return { settled: false, reason: "working", detail: null };
  const trouble =
    facts.agentFailed ? THREAD_TROUBLES.agent
    : facts.stalled ? THREAD_TROUBLES.stalled
    : facts.lastEnd === "error" ? THREAD_TROUBLES.error
    : facts.lastEnd === "limit" ? THREAD_TROUBLES.limit
    : null;
  const idle = (detail: string | null): ThreadState => ({
    settled: false,
    reason: "idle",
    detail,
    ...((facts.stalled || facts.lastEnd === "error" || facts.lastEnd === "limit") && { failed: true as const }),
  });
  if (facts.requests.length === 0 && facts.beforeThreads && !facts.unhandledMessage) return { settled: true };
  // No news of the merge of an unseen pull request can come. The thread waits for it only if the person wants to settle
  // it by hand. If Catervas can read the pull request again later, the thread waits for its merge again.
  const waitsFor = (pull: { unseen?: true }): boolean => !pull.unseen || facts.waitForUnseen === true;
  // A thread can open a pull request that no request holds: after the merge of an earlier one settled its request, or
  // when the agent recorded no request at all. Requests that the person closed leave nothing to wait for. After a close
  // by the agent the thread still waits, because only GitHub says that a pull request is done with (29 December 2026).
  const later = facts.requests.length === 0 || facts.requests.some((request) => request.state !== "closed" || closedByAgent(request)) ? (facts.waitingPullRequests ?? []).filter(waitsFor) : [];
  const linked = facts.requests.flatMap((request) => (request.state === "merge" ? request.pullRequests : [])).filter((pull) => isOpenPull(pull) && waitsFor(pull));
  // Several requests can hold the same pull request, which has one merge.
  const waits = [...new Map(linked.map((pull) => [pull.url.toLowerCase(), pull])).values(), ...later];
  const names = waits.filter((pull) => !pull.unseen).map((pull) => `PR ${pull.number}`);
  // One that Catervas cannot see is not waited for: the news of its merge would never come, and only the person knows it.
  const unseen = waits.filter((pull) => pull.unseen);
  const cannotSee = unseen.length > 0 ? `Catervas cannot see ${pullRequestNames(unseen)}. Settle the thread when ${unseen.length === 1 ? "it is" : "they are"} merged or closed.` : null;
  const merges = later.length > 0 || facts.requests.some((request) => request.state === "merge" && (facts.waitForUnseen === true || !cannotSeeMerge(request)));
  const open = facts.requests.filter((request) => request.state === "open");
  const unopened = facts.pushedBranch ? `Branch ${facts.pushedBranch} has no pull request yet.` : null;
  if (open.length > 0 && !facts.unhandledMessage) {
    const pushedOnly = open.find((request) => request.code && request.pullRequests.length === 0);
    const beside = [names.length > 0 ? `${names.join(", ")} ${names.length === 1 ? "waits for its" : "wait for their"} merge.` : null, cannotSee].filter((each) => each !== null).join(" ");
    return idle(trouble ?? (beside || null) ?? (pushedOnly ? (unopened ?? "No pull request found yet.") : null));
  }
  // A message with no request yet does not hide the pull request, which waits for the person all the same.
  const unrecorded = facts.unhandledMessage ? "A message has no request yet." : null;
  if (merges && !(unrecorded && (trouble || open.length > 0))) {
    const words = [names.length > 0 ? `Waiting for the merge of ${names.join(", ")}.` : null, cannotSee, unrecorded].filter((each) => each !== null).join(" ");
    if (names.length === 0 && cannotSee) return idle(trouble ?? words);
    return { settled: false, reason: "merge", detail: words === "" ? null : words };
  }
  if (facts.requests.length === 0) return idle(trouble ?? ["No request yet.", unopened].filter(Boolean).join(" "));
  if (unrecorded) return idle(trouble ?? unrecorded);
  return { settled: true };
}

/** A request's state after GitHub's news about its pull requests. Returns the same state when nothing changes. */
export function stateAfterPullRequests(request: ThreadRequest): RequestState {
  if (!request.code || request.pullRequests.length === 0) return request.state;
  if (request.state === "closed" || request.state === "settled") return request.state;
  const live = request.pullRequests.filter((pull) => pull.state !== "closed");
  // Every linked pull request was closed without a merge: the work is not done.
  if (live.length === 0) return "open";
  if (live.every((pull) => pull.state === "merged")) return "settled";
  // The agent said it finished, or a pull request already exists: the request waits for the merge.
  return "merge";
}

/** The result of a code request that its merged pull requests settled. */
export function mergedResult(request: ThreadRequest): string {
  const merged = request.pullRequests.filter((pull) => pull.state === "merged");
  return merged.map((pull) => `${pull.title ? `${pull.title}: ` : ""}${pull.url} (merged)`).join("\n");
}
