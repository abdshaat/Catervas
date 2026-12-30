import {
  cannotSeeMerge,
  CLOSED_BY_AGENT,
  closedByAgent,
  mergedResult,
  pullRequestNames,
  requestIsOpen,
  stateAfterPullRequests,
  threadState,
  type LinkedPullRequest,
  type ThreadFacts,
  type ThreadRequest,
  type ThreadState,
} from "@catervas/core";
import { CatervasError, TooLittleMemory } from "./errors.js";
import { newId } from "./names.js";
import type { Store } from "./store.js";
import { MOST_KEPT, pullRequestIn, samePull, type PullRequestMark } from "./remote.js";

/**
 * Threads (owner, 19 December 2026; design "Threads: settled and unsettled work (design)"). Each conversation keeps
 * the person's requests. The agent records each one with add_request and settles it with settle_request; a request
 * that changes code settles only when its pull requests are merged, and never by a tool. Catervas works out whether a
 * thread is settled from the requests and from what goes on in the conversation. Since 20 December 2026 (owner) the
 * person can also settle a thread by hand from Waiting on you, with `settleByPerson`.
 */

/** What goes on in a conversation now, which only the agent's live state knows. */
export type ThreadLiveFacts = Omit<ThreadFacts, "requests" | "unhandledMessage" | "stalled" | "beforeThreads" | "settledByPerson" | "waitingPullRequests" | "pushedBranch">;

/** The most "Continue" messages Catervas sends in a row while nothing moves in the thread. */
export const MAX_NUDGES = 3;

export interface ThreadsHost {
  /** What goes on in a conversation now. */
  liveFacts(agentId: string, sessionId: string): ThreadLiveFacts;
  /** The pull request a conversation opened, as Catervas read it from the agent's commands, or null. */
  sessionPullRequest(agentId: string, sessionId: string): { url: string; repo: string; number: number; state: LinkedPullRequest["state"] } | null;
  /** Every pull request that a conversation opened, oldest first. Left out where Catervas does not know them. */
  sessionPullRequests?(agentId: string, sessionId: string): PullRequestMark[];
  /** Whether Catervas can read a pull request on GitHub. Left out where Catervas does not ask GitHub, and then it can. */
  canSee?(agentId: string, repo: string, number: number): boolean;
  /** Whether a thread waits for the person to settle it while Catervas cannot see its pull request. Left out, it does not. */
  waitForUnseen?(): boolean;
  /** The branch that a conversation pushed last, while it has no pull request, or null. */
  pushedBranch?(agentId: string, sessionId: string): string | null;
  /** A thread's requests or marks changed. */
  changed(agentId: string, sessionId: string): void;
  /** Send the agent a message in the thread, as Catervas. Left out where Catervas cannot, and then it never continues a thread. */
  canContinue?(agentId: string): boolean;
  prompt?(agentId: string, sessionId: string, text: string): Promise<void>;
  /** Whether a conversation is a run of a job or a loop, whose steps Catervas sends itself. */
  isRun?(agentId: string, sessionId: string): boolean;
  /**
   * A sign that the work of a thread went wrong, for the count of repeated faults that context-learn reads (gap 2 of
   * "Threads: plan for the four gaps before the merge"). The key is the same for the same fault in any thread.
   */
  fault?(agentId: string, sessionId: string, key: string, text: string): void;
}

/** A thread as the dashboard and the agent read it. */
export interface ThreadView {
  agentId: string;
  sessionId: string;
  state: ThreadState;
  requests: ThreadRequest[];
  /** The pull requests that the thread opened and that none of its requests holds, oldest first. */
  otherPullRequests: OtherPullRequest[];
}

/** A pull request of a thread that belongs to none of its requests. */
export type OtherPullRequest = Pick<PullRequestMark, "url" | "repo" | "number" | "state"> & Pick<LinkedPullRequest, "unseen">;

/** The longest words of a request, and of its result. */
const MAX_WORDS = 300;
const MAX_RESULT = 2000;

export class Threads {
  constructor(
    private readonly store: Store,
    private readonly host: ThreadsHost,
    private readonly now: () => number = Date.now,
    /** How long after a reply ends Catervas looks whether to continue the thread, so that late news arrives first. */
    private readonly continueAfterMs = 3000,
  ) {}

  private readonly continuing = new Map<string, NodeJS.Timeout>();

  /** The thread's state and requests. */
  view(agentId: string, sessionId: string): ThreadView {
    const requests = this.seen(agentId, this.store.threadRequests(agentId, sessionId));
    const pulls = this.host.sessionPullRequests?.(agentId, sessionId) ?? [];
    return { agentId, sessionId, requests, state: this.stateOf(agentId, sessionId, requests, undefined, undefined, pulls), otherPullRequests: this.otherPullRequests(agentId, requests, pulls) };
  }

  /** The requests as a person reads them: a pull request that Catervas cannot read any more is not simply "open". */
  seen(agentId: string, requests: readonly ThreadRequest[]): ThreadRequest[] {
    return requests.map((request) => ({ ...request, pullRequests: request.pullRequests.map((pull) => this.seenPull(agentId, pull)) }));
  }

  /** A pull request with the mark `unseen` when Catervas cannot learn what became of it. */
  seenPull<T extends Pick<LinkedPullRequest, "url" | "state">>(agentId: string, pull: T): T & Pick<LinkedPullRequest, "unseen"> {
    const named = pull.state === "open" || pull.state === "draft" ? pullRequestIn(pull.url) : null;
    return named && this.host.canSee?.(agentId, named.repo, named.number) === false ? { ...pull, unseen: true } : pull;
  }

  /** The thread's pull requests that no request holds, as the dashboard and the agent read them. */
  otherPullRequests(agentId: string, requests: readonly ThreadRequest[], pulls: readonly PullRequestMark[]): OtherPullRequest[] {
    return unlinked(requests, pulls).map(({ url, repo, number, state }) => this.seenPull(agentId, { url, repo, number, state }));
  }

  /** The state of a thread, from its requests as `seen` gives them. */
  stateOf(
    agentId: string,
    sessionId: string,
    requests: readonly ThreadRequest[] = this.seen(agentId, this.store.threadRequests(agentId, sessionId)),
    facts = this.host.liveFacts(agentId, sessionId),
    marks = this.store.threadMarks(agentId, sessionId),
    pulls: readonly PullRequestMark[] = this.host.sessionPullRequests?.(agentId, sessionId) ?? [],
  ): ThreadState {
    return threadState({
      ...facts,
      requests,
      unhandledMessage: marks.personAt > marks.handledAt,
      stalled: marks.nudges >= MAX_NUDGES,
      beforeThreads: marks.beforeThreads,
      settledByPerson: marks.personSettledAt > 0,
      // Only what GitHub itself said: an address that a command printed can belong to anybody.
      waitingPullRequests: unlinked(requests, pulls)
        .filter((pull) => pull.confirmed && (pull.state === "open" || pull.state === "draft"))
        .map((pull) => this.seenPull(agentId, pull)),
      waitForUnseen: this.host.waitForUnseen?.() ?? false,
      pushedBranch: this.host.pushedBranch?.(agentId, sessionId) ?? null,
    });
  }

  /**
   * A reply ended in the thread. When work is left and nothing waits for the person, Catervas sends the agent
   * "Continue", at most three times in a row with no progress (design: "A thread runs until the work is finished").
   */
  onTurnEnd(agentId: string, sessionId: string): void {
    if (!this.host.prompt) return;
    const key = `${agentId} ${sessionId}`;
    clearTimeout(this.continuing.get(key));
    const timer = setTimeout(() => {
      this.continuing.delete(key);
      void this.continueIfNeeded(agentId, sessionId).catch((error: Error) => console.warn(`catervas: could not continue thread ${sessionId}: ${error.message}`));
    }, this.continueAfterMs);
    timer.unref?.();
    this.continuing.set(key, timer);
  }

  /** The agent reported new steps: that is progress, so the count of "Continue" messages starts again. */
  onProgress(agentId: string, sessionId: string): void {
    if (this.store.threadMarks(agentId, sessionId).nudges > 0) this.store.setThreadMarks(agentId, sessionId, { nudges: 0 });
  }

  stop(): void {
    for (const timer of this.continuing.values()) clearTimeout(timer);
    this.continuing.clear();
  }

  /** Send "Continue" if the thread still needs it, and say what was sent, or null. */
  async continueIfNeeded(agentId: string, sessionId: string): Promise<string | null> {
    if (!this.host.prompt || this.host.isRun?.(agentId, sessionId) || this.host.canContinue?.(agentId) === false) return null;
    const facts = this.host.liveFacts(agentId, sessionId);
    // A question, a reply that goes on, something it started, an error, a usage limit or the person's stop: no message.
    if (facts.asking || facts.busy || facts.waitsOnStarted || facts.helpersWorking || facts.agentFailed || facts.lastEnd !== "done") return null;
    const marks = this.store.threadMarks(agentId, sessionId);
    const requests = this.store.threadRequests(agentId, sessionId);
    const open = requests.filter((request) => request.state === "open");
    if (marks.nudges >= MAX_NUDGES) {
      // The agent stopped three times without progress: counted once as a fault, then the thread waits as Idle.
      if (marks.nudges === MAX_NUDGES && open.length > 0) {
        this.store.setThreadMarks(agentId, sessionId, { nudges: MAX_NUDGES + 1 });
        this.host.fault?.(agentId, sessionId, "stalled", `The agent stopped three times without progress, with these requests open: ${open.map((request) => request.words).join("; ")}`);
      }
      return null;
    }
    // Only open requests: a message with no request yet shows on Waiting on you as Idle, and Catervas does not guess at it.
    if (open.length === 0) return null;
    const text = `Continue with the open requests of this thread:\n${open.map((request) => `- ${request.words} (${request.id})`).join("\n")}\nSettle each one with settle_request when it is finished. If you need the person, ask them with ask_in_chat or ask_the_person.`;
    this.store.setThreadMarks(agentId, sessionId, { nudges: marks.nudges + 1 });
    this.host.changed(agentId, sessionId);
    try {
      await this.host.prompt(agentId, sessionId, text);
    } catch (error) {
      if (!(error instanceof TooLittleMemory)) throw error;
      // The thread could not open for the message, so the agent made no try. It is sent later.
      this.store.setThreadMarks(agentId, sessionId, { nudges: marks.nudges });
      this.host.changed(agentId, sessionId);
      this.onTurnEnd(agentId, sessionId);
      return null;
    }
    return text;
  }

  /** Restore a missing request from the pull requests that the thread opened. A later message still needs an answer. */
  recoverBranch(agentId: string, sessionId: string, pulls: LinkedPullRequest[], openedAt: number): void {
    if (!pulls.length || this.store.threadRequests(agentId, sessionId).length) return;
    const facts = this.host.liveFacts(agentId, sessionId);
    if (facts.busy || facts.helpersWorking || facts.waitsOnStarted || this.host.isRun?.(agentId, sessionId)) return;
    const marks = this.store.threadMarks(agentId, sessionId);
    if (!marks.personAt || marks.handledAt >= marks.personAt) return;
    const id = newId("req");
    this.store.insertThreadRequest({
      id, agentId, sessionId, words: (pulls[0]?.title || "Work on the thread's branch").slice(0, MAX_WORDS),
      code: true, state: "merge", result: null, pullRequests: pulls, createdAt: openedAt, endedAt: null,
    });
    if (marks.personAt <= openedAt) this.handled(agentId, sessionId);
    if (this.applyPullRequests(agentId, id, pulls)?.state === "merge") this.host.changed(agentId, sessionId);
  }

  /** The person sent a message in the thread: it is unsettled until the agent answers it with a request tool. */
  personMessage(agentId: string, sessionId: string): void {
    // A new message ends a settle by hand: the thread waits for the agent's answer again.
    this.store.setThreadMarks(agentId, sessionId, { personAt: this.now(), nudges: 0, personSettledAt: 0 });
    this.host.changed(agentId, sessionId);
  }

  /** Whether the person's newest message has no answer yet: no request tool and no no_new_request came after it. */
  unanswered(agentId: string, sessionId: string): boolean {
    const marks = this.store.threadMarks(agentId, sessionId);
    return marks.personAt > marks.handledAt;
  }

  /**
   * The line that goes, hidden from the person, with a later message of theirs. Without it the agent often merged after
   * "you may merge" and recorded nothing, and the finished thread stayed idle (27 December 2026). A reminder after the
   * reply would show in the chat as one more message and one more reply.
   */
  answerNote(agentId: string, sessionId: string): string {
    if (!this.unanswered(agentId, sessionId)) return "";
    return "Before you end your reply, record this message: call add_request for each new thing it asks for, reopen_request if it says that a finished request is wrong, or no_new_request if it asks for nothing new, such as \"go on\", \"you may merge\" or \"thanks\". Without one of these the thread stays unsettled. Do not mention this to the person.";
  }

  /** The agent answered the person's newest message. */
  private handled(agentId: string, sessionId: string): void {
    const marks = this.store.threadMarks(agentId, sessionId);
    this.store.setThreadMarks(agentId, sessionId, { handledAt: Math.max(this.now(), marks.personAt), nudges: 0 });
  }

  /**
   * The agent records a request of the person. The same words again are the same request while it is open: an agent
   * recorded one request three times, and the thread then waited for "PR 1, PR 1, PR 1".
   */
  record(agentId: string, sessionId: string, words: string, code: boolean): { request: ThreadRequest; again: boolean } {
    const plain = (text: string) => text.trim().replace(/\s+/g, " ").toLowerCase();
    const before = this.store.threadRequests(agentId, sessionId).find((request) => requestIsOpen(request) && plain(request.words) === plain(words));
    if (!before) return { request: this.add(agentId, sessionId, words, code), again: false };
    const request = { ...before, code: before.code || code };
    if (request.code !== before.code) this.store.updateThreadRequest(request);
    this.handled(agentId, sessionId);
    this.host.changed(agentId, sessionId);
    return { request, again: true };
  }

  add(agentId: string, sessionId: string, words: string, code: boolean): ThreadRequest {
    const trimmed = words.trim();
    if (trimmed === "") throw new CatervasError(400, "Give the request's words: a short line in the person's own terms.");
    if (trimmed.length > MAX_WORDS) throw new CatervasError(400, `Keep the request's words to ${MAX_WORDS} characters: a short line, not the whole message.`);
    const request: ThreadRequest = {
      id: newId("req"),
      agentId,
      sessionId,
      words: trimmed,
      code,
      state: "open",
      result: null,
      pullRequests: [],
      createdAt: this.now(),
      endedAt: null,
    };
    this.store.insertThreadRequest(request);
    this.handled(agentId, sessionId);
    this.host.changed(agentId, sessionId);
    return request;
  }

  /** A request of this thread, or a refusal that says why there is none. */
  private own(agentId: string, sessionId: string, id: string): ThreadRequest {
    const request = this.store.threadRequest(agentId, id);
    if (!request || request.sessionId !== sessionId) {
      throw new CatervasError(404, `This thread has no request "${id}". read_requests lists the requests of this thread.`);
    }
    return request;
  }

  reviewStatus(request: ThreadRequest): string | undefined {
    return this.store.requestReview(request.agentId, request.id) ??
      (request.state === "settled" || request.state === "merge" ? "pending" : undefined);
  }

  review(agentId: string, sessionId: string, id: string, outcome: string): void {
    const request = this.own(agentId, sessionId, id);
    if (request.state === "closed") throw new CatervasError(409, "This request was cancelled.");
    this.store.setRequestReview(agentId, id, outcome);
  }

  /**
   * Settle a request with its result. A request that changes code is never settled here: with a pull request it
   * waits for the merge, and Catervas settles it when GitHub says that every linked pull request is merged.
   */
  settle(agentId: string, sessionId: string, id: string, result: string, pullRequests: readonly string[] = []): ThreadRequest {
    const request = this.own(agentId, sessionId, id);
    // GitHub's merge can settle the request before the agent says what came of it. Its result is then still the better one.
    const byMerge = request.state === "settled" && request.pullRequests.length > 0 &&
      withPullRequests(request.pullRequests, pullRequests).every((pull) => pull.state === "merged");
    if (!requestIsOpen(request) && !byMerge) throw new CatervasError(409, `The request "${request.words}" is ${request.state} already.`);
    const words = result.trim();
    if (words === "") throw new CatervasError(400, "Give the result: one or two sentences on what came of the request, with its links.");
    if (words.length > MAX_RESULT) throw new CatervasError(400, `Keep the result to ${MAX_RESULT} characters.`);
    if (byMerge) {
      const told = { ...request, result: words };
      this.store.updateThreadRequest(told);
      // The agent says what came of it in answer to a later message, such as "you may merge".
      this.handled(agentId, sessionId);
      this.host.changed(agentId, sessionId);
      return told;
    }
    const facts = this.host.liveFacts(agentId, sessionId);
    if (facts.asking) {
      throw new CatervasError(409, "A question or an approval waits for the person in this thread. Settle the request after the person answers.");
    }
    let next: ThreadRequest = { ...request, result: words, pullRequests: withPullRequests(request.pullRequests, pullRequests) };
    // A pull request that the thread opened and that no request holds yet belongs to this one: a request with a pull
    // request changes code, whatever the agent said when it recorded it.
    const opened = this.host.sessionPullRequest(agentId, sessionId);
    if (opened && opened.state !== "closed" && this.takes(agentId, sessionId, id, opened.url)) {
      next = { ...next, pullRequests: withPullRequests(next.pullRequests, [opened.url], opened.state) };
    }
    if (next.pullRequests.length > 0) next = { ...next, code: true };
    if (next.code) {
      if (next.pullRequests.length === 0) {
        throw new CatervasError(
          409,
          `This request changes code, so it settles only when its pull request is merged. Open the pull request on the thread's branch, or link it with link_pull_request, then call settle_request again.${this.freeWords(agentId, sessionId)}`,
        );
      }
      next = { ...next, state: next.pullRequests.every((pull) => pull.state === "merged") ? "settled" : "merge" };
    } else {
      next = { ...next, state: "settled" };
    }
    if (next.state === "settled") next = { ...next, endedAt: this.now() };
    this.store.updateThreadRequest(next);
    this.handled(agentId, sessionId);
    this.host.changed(agentId, sessionId);
    return next;
  }

  /**
   * A run of a job or a loop: its conversation is a thread with one request, named after the job. The run's end
   * settles it when it ended as done, and closes it when a person stopped the run. A failed run leaves it open. A
   * round of a loop with a conversation of its own settles when the round ends, with what the agent did as its result.
   */
  runMoment(agentId: string, sessionId: string, name: string, moment: "opened" | "done" | "stopped", words: { request?: string; result?: string } = {}): void {
    if (moment === "opened") {
      if (this.store.threadRequests(agentId, sessionId).length === 0) this.add(agentId, sessionId, (words.request ?? `Run the job "${name}"`).slice(0, MAX_WORDS), false);
      return;
    }
    for (const request of this.store.threadRequests(agentId, sessionId)) {
      if (!requestIsOpen(request)) continue;
      // A pull request that the run left open settles its request when it is merged, as in every other thread.
      if (moment === "done" && request.state === "merge") continue;
      this.store.updateThreadRequest(
        moment === "done" ? { ...request, state: "settled", result: request.result ?? (words.result ?? "The run ended as done.").slice(0, MAX_RESULT), endedAt: this.now() } : { ...request, state: "closed", endedAt: this.now() },
      );
    }
    this.host.changed(agentId, sessionId);
  }

  /** The person answered the question that a request stood for: the answer is its result. */
  settleByAnswer(agentId: string, sessionId: string, id: string, answer: string): void {
    const request = this.store.threadRequest(agentId, id);
    if (!request || request.sessionId !== sessionId || !requestIsOpen(request)) return;
    this.store.updateThreadRequest({ ...request, state: "settled", result: `Answered: ${answer}`.slice(0, MAX_RESULT), endedAt: this.now() });
    this.host.changed(agentId, sessionId);
  }

  /** Open a finished request again, when the person says that its result is wrong. */
  reopen(agentId: string, sessionId: string, id: string): ThreadRequest {
    const request = this.own(agentId, sessionId, id);
    if (request.state === "open") throw new CatervasError(409, `The request "${request.words}" is open already.`);
    this.store.setRequestReview(agentId, id, null);
    // A merged pull request stays a part of the history, but no longer settles the request by itself.
    const next: ThreadRequest = {
      ...request,
      state: "open",
      endedAt: null,
      pullRequests: request.pullRequests.filter((pull) => pull.state !== "merged" && pull.state !== "closed"),
    };
    this.store.updateThreadRequest(next);
    this.handled(agentId, sessionId);
    // A finished request is wrong or not finished, as the agent understood the person: the clearest sign that the work went wrong.
    this.host.fault?.(agentId, sessionId, "reopened", `The request "${request.words}" was opened again. Its result was: ${request.result ?? "none"}`);
    this.host.changed(agentId, sessionId);
    return next;
  }

  /**
   * Close a request that the person no longer wants. Only the person decides this, directly or in the chat. An agent
   * can also close one that nobody spoke of, so the request says who closed it.
   */
  close(agentId: string, sessionId: string, id: string, by: "person" | "agent" = "person"): ThreadRequest {
    const request = this.own(agentId, sessionId, id);
    if (!requestIsOpen(request)) throw new CatervasError(409, `The request "${request.words}" is ${request.state} already.`);
    const result = by === "agent" ? [CLOSED_BY_AGENT, request.result].filter(Boolean).join("\n") : request.result;
    const next: ThreadRequest = { ...request, state: "closed", result, endedAt: this.now() };
    this.store.updateThreadRequest(next);
    this.handled(agentId, sessionId);
    this.host.changed(agentId, sessionId);
    return next;
  }

  /**
   * The person settles the whole thread by hand from Waiting on you (owner, 20 December 2026). Every request that is
   * still open or waits for a merge settles with the words "Settled by the person", and keeps its pull requests, and
   * the thread counts as settled until the person writes in it again. A code request then no longer waits for its
   * merge. Refused while the agent replies in the thread or a question waits for the person, because the thread would
   * at once be unsettled again.
   */
  settleByPerson(agentId: string, sessionId: string): ThreadView {
    const facts = this.host.liveFacts(agentId, sessionId);
    if (facts.busy) throw new CatervasError(409, "The agent works in this thread now. Stop its reply, or wait until it ends, then settle the thread.");
    if (facts.asking) throw new CatervasError(409, "A question or an approval waits for you in this thread. Answer it first, then settle the thread.");
    const now = this.now();
    for (const request of this.store.threadRequests(agentId, sessionId)) {
      if (!requestIsOpen(request)) continue;
      const [shown] = this.seen(agentId, [request]);
      const unseen = shown!.pullRequests.filter((pull) => pull.unseen);
      const note =
        request.state !== "merge" ? "Settled by the person."
        : cannotSeeMerge(shown!) ? `Settled by the person. Catervas could not see whether ${pullRequestNames(unseen)} ${unseen.length === 1 ? "was" : "were"} merged.`
        : "Settled by the person before the merge.";
      this.store.updateThreadRequest({ ...request, state: "settled", result: request.result ? `${request.result}\n${note}` : note, endedAt: now });
    }
    const marks = this.store.threadMarks(agentId, sessionId);
    this.store.setThreadMarks(agentId, sessionId, { personSettledAt: Math.max(now, 1), handledAt: Math.max(now, marks.personAt), nudges: 0 });
    this.host.changed(agentId, sessionId);
    return this.view(agentId, sessionId);
  }

  /** The person's newest message asks for nothing, such as "thanks". */
  noNewRequest(agentId: string, sessionId: string): void {
    this.handled(agentId, sessionId);
    this.host.changed(agentId, sessionId);
  }

  /** Link a pull request to a request by hand, when Catervas did not find it by itself. The request then changes code. */
  linkPullRequest(agentId: string, sessionId: string, id: string, url: string): ThreadRequest {
    const request = this.own(agentId, sessionId, id);
    if (request.state === "closed") throw new CatervasError(409, `The request "${request.words}" is closed.`);
    if (!pullRequestIn(url)) throw new CatervasError(400, "Give the pull request's address on GitHub, such as https://github.com/catervas/site/pull/12.");
    const pullRequests = withPullRequests(request.pullRequests, [url]);
    const next: ThreadRequest = { ...request, code: true, pullRequests, state: "merge", endedAt: null };
    this.store.updateThreadRequest(next);
    this.handled(agentId, sessionId);
    this.host.changed(agentId, sessionId);
    return next;
  }

  /**
   * GitHub's news about a request's pull requests, found on the thread's branch or asked about again. A request whose
   * every linked pull request is merged settles here, with no step from the person or the agent.
   */
  applyPullRequests(agentId: string, id: string, pullRequests: LinkedPullRequest[]): ThreadRequest | null {
    const request = this.store.threadRequest(agentId, id);
    if (!request || !requestIsOpen(request)) return request;
    const withNews: ThreadRequest = { ...request, code: request.code || pullRequests.length > 0, pullRequests };
    const state = stateAfterPullRequests(withNews);
    let next: ThreadRequest = { ...withNews, state };
    if (state === "settled") {
      const merged = mergedResult(next);
      next = { ...next, endedAt: this.now(), result: request.result ? `${request.result}\n${merged}` : merged };
    }
    if (JSON.stringify(next) === JSON.stringify(request)) return request;
    // Only the times of the last question changed: kept, but nobody needs to read the thread again.
    const quiet = state === request.state && JSON.stringify(next.pullRequests.map(({ checkedAt: _, ...rest }) => rest)) === JSON.stringify(request.pullRequests.map(({ checkedAt: _, ...rest }) => rest));
    this.store.updateThreadRequest(next);
    // Every linked pull request closed without a merge: the work did not land.
    const allClosed = (list: readonly LinkedPullRequest[]) => list.length > 0 && list.every((pull) => pull.state === "closed");
    if (allClosed(next.pullRequests) && !allClosed(request.pullRequests)) {
      const repos = [...new Set(next.pullRequests.map((pull) => pull.repo))].join(", ");
      this.host.fault?.(agentId, request.sessionId, `pull request closed: ${repos}`, `Every pull request of the request "${request.words}" was closed without a merge: ${next.pullRequests.map((pull) => pull.url).join(", ")}`);
    }
    if (!quiet) this.host.changed(agentId, request.sessionId);
    return next;
  }

  /** A check of a linked pull request failed on GitHub, once for each check and commit. */
  checkFailed(agentId: string, sessionId: string, repo: string, check: string, url: string, words: string): void {
    this.host.fault?.(agentId, sessionId, `check failed: ${repo}: ${check}`, `The check "${check}" failed on ${url}, for the request "${words}".`);
  }

  /**
   * The open request that a new pull request of the thread belongs to: the only code request, or the only request when
   * none is marked as code. Of several code requests it is the newest, when only that one has no pull request yet. In
   * every other case Catervas does not guess: one merge settled eight requests that it had nothing to do with
   * (29 December 2026). The pull request then stays with the thread, and the agent says where it belongs.
   */
  private ownerOf(agentId: string, sessionId: string): ThreadRequest | undefined {
    const open = this.store.threadRequests(agentId, sessionId).filter(requestIsOpen);
    const code = open.filter((request) => request.code);
    if (code.length === 0) return open.length === 1 ? open[0] : undefined;
    return code.slice(0, -1).every((request) => request.pullRequests.length > 0) && (code.length === 1 || code.at(-1)!.pullRequests.length === 0) ? code.at(-1) : undefined;
  }

  /** Whether a request may take a pull request of its thread by itself: no other request holds it, and none can be meant. */
  takes(agentId: string, sessionId: string, id: string, url: string): boolean {
    return !this.linkedInThread(agentId, sessionId, url) && this.ownerOf(agentId, sessionId)?.id === id;
  }

  /** The thread's pull requests that wait for a request, in words for the agent. */
  private freeWords(agentId: string, sessionId: string): string {
    const free = unlinked(this.store.threadRequests(agentId, sessionId), this.host.sessionPullRequests?.(agentId, sessionId) ?? []).filter((pull) => pull.state !== "closed");
    return free.length === 0 ? "" : ` In this thread, no request holds ${pullRequestNames(free)} yet: ${free.map((pull) => pull.url).join(", ")}`;
  }

  /**
   * A command in the thread opened a pull request, such as `gh pr create`. The request it belongs to then changes code.
   * Without one it waits in the conversation's marks.
   */
  linkFromSession(agentId: string, sessionId: string, url: string, state: LinkedPullRequest["state"]): void {
    if (this.linkedInThread(agentId, sessionId, url)) return;
    const target = this.ownerOf(agentId, sessionId);
    if (!target) return;
    const next: ThreadRequest = { ...target, code: true, state: "merge", pullRequests: withPullRequests(target.pullRequests, [url], state) };
    this.store.updateThreadRequest(next);
    this.host.changed(agentId, sessionId);
  }

  /**
   * GitHub shows a pull request on one of the thread's branches, or one that a command of the thread opened. A request
   * takes it only when it was opened after that request was recorded.
   */
  linkFound(agentId: string, sessionId: string, url: string, state: LinkedPullRequest["state"], openedAt: number): void {
    const target = this.ownerOf(agentId, sessionId);
    // GitHub's times have no parts of a second.
    if (!target || openedAt + 999 < target.createdAt) return;
    this.linkFromSession(agentId, sessionId, url, state);
  }

  /** Whether a pull request is linked to any request of the thread. */
  private linkedInThread(agentId: string, sessionId: string, url: string): boolean {
    return this.store.threadRequests(agentId, sessionId).some((request) => request.pullRequests.some((pull) => samePull(pull.url, url)));
  }
}

/** The thread's pull requests that no request holds. A request that the agent closed lets go of its own. */
function unlinked(requests: readonly ThreadRequest[], pulls: readonly PullRequestMark[]): PullRequestMark[] {
  return pulls.filter((pull) => !requests.some((request) => !closedByAgent(request) && request.pullRequests.some((linked) => samePull(linked.url, pull.url))));
}

/** The list with the pull requests at these addresses added, each once. Addresses that name no pull request are left out. */
export function withPullRequests(
  list: readonly LinkedPullRequest[],
  urls: readonly string[],
  state: LinkedPullRequest["state"] = "open",
): LinkedPullRequest[] {
  const next = [...list];
  for (const url of urls) {
    if (next.length >= MOST_KEPT) break;
    const named = pullRequestIn(url);
    if (!named || next.some((pull) => samePull(pull.url, named.url))) continue;
    next.push({ ...named, state, title: null, checkedAt: 0 });
  }
  return next;
}

/** What an agent reads of a pull request's state. */
export const pullStateWords = (pull: Pick<LinkedPullRequest, "state" | "unseen">): string => (pull.unseen ? "not visible to Catervas" : pull.state);

/** The words a tool answers with for one request. */
export function requestLine(request: ThreadRequest): string {
  const pulls = request.pullRequests.map((pull) => `PR ${pull.number} ${pullStateWords(pull)}`).join(", ");
  return `- ${request.id} [${request.state}${request.code ? ", code" : ""}] ${request.words}${pulls === "" ? "" : ` (${pulls})`}${request.result ? ` → ${request.result.split("\n")[0]}` : ""}`;
}

/** The words a tool answers with for a thread's state. */
export function stateLine(state: ThreadState): string {
  if (state.settled) return "The thread is settled.";
  const reason = { "needs-you": "it needs the person", working: "the work goes on", merge: "it waits for a merge", idle: "nothing happens in it" }[state.reason];
  return `The thread is not settled: ${reason}.${state.detail ? ` ${state.detail}` : ""}`;
}
