import { describe, expect, it } from "vitest";
import { cannotSeeMerge, CLOSED_BY_AGENT, mergedResult, stateAfterPullRequests, threadState, type LinkedPullRequest, type ThreadFacts, type ThreadRequest } from "../src/thread-state.js";

const pull = (number: number, state: LinkedPullRequest["state"]): LinkedPullRequest => ({
  url: `https://github.com/catervas/site/pull/${number}`,
  repo: "catervas/site",
  number,
  state,
  title: `Change ${number}`,
  checkedAt: 1,
});

const request = (over: Partial<ThreadRequest> = {}): ThreadRequest => ({
  id: "req_1",
  agentId: "a",
  sessionId: "s",
  words: "Do it",
  code: false,
  state: "open",
  result: null,
  pullRequests: [],
  createdAt: 1,
  endedAt: null,
  ...over,
});

const quiet: ThreadFacts = {
  requests: [],
  unhandledMessage: false,
  asking: false,
  busy: false,
  waitsOnStarted: false,
  helpersWorking: false,
  lastEnd: "done",
  agentFailed: false,
};

describe("threadState", () => {
  it("is settled only when every request is finished and nothing goes on", () => {
    expect(threadState({ ...quiet, requests: [request({ state: "settled" }), request({ state: "closed" })] })).toEqual({ settled: true });
  });

  it("needs the person when a restart cut its work short, until a reply goes on again", () => {
    const stopped = { settled: false, reason: "needs-you", detail: "Stopped by a restart.", goOn: true };
    expect(threadState({ ...quiet, stoppedByRestart: true, lastEnd: "error" })).toEqual(stopped);
    expect(threadState({ ...quiet, stoppedByRestart: true, requests: [request()], unhandledMessage: true })).toEqual(stopped);
    expect(threadState({ ...quiet, stoppedByRestart: true, busy: true })).toMatchObject({ reason: "working" });
    // An open question is answered first, and its answer lets the agent go on.
    expect(threadState({ ...quiet, stoppedByRestart: true, asking: true })).toEqual({ settled: false, reason: "needs-you", detail: null });
  });

  it("keeps a thread with no requests, or with a message no request answered, unsettled", () => {
    expect(threadState(quiet)).toEqual({ settled: false, reason: "idle", detail: "No request yet." });
    expect(threadState({ ...quiet, requests: [request({ state: "settled" })], unhandledMessage: true })).toEqual({
      settled: false,
      reason: "idle",
      detail: "A message has no request yet.",
    });
  });

  it("checks the reasons in order: needs you, working, idle, then waiting for a merge", () => {
    const requests = [request({ state: "merge", code: true, pullRequests: [pull(3, "open")] })];
    expect(threadState({ ...quiet, requests, asking: true, busy: true })).toMatchObject({ reason: "needs-you" });
    expect(threadState({ ...quiet, requests, busy: true })).toMatchObject({ reason: "working" });
    expect(threadState({ ...quiet, requests, helpersWorking: true })).toMatchObject({ reason: "working" });
    expect(threadState({ ...quiet, requests, waitsOnStarted: true })).toMatchObject({ reason: "working" });
    expect(threadState({ ...quiet, requests: [...requests, request()] })).toMatchObject({ reason: "idle" });
    expect(threadState({ ...quiet, requests })).toEqual({ settled: false, reason: "merge", detail: "Waiting for the merge of PR 3." });
  });

  it("marks a thread whose last reply ended with a problem, so that the person looks at it", () => {
    for (const problem of [{ lastEnd: "error" as const }, { lastEnd: "limit" as const }, { stalled: true }]) {
      expect(threadState({ ...quiet, requests: [request()], ...problem })).toMatchObject({ reason: "idle", failed: true });
      expect(threadState({ ...quiet, requests: [], ...problem })).toMatchObject({ reason: "idle", failed: true });
    }
    // The agent's program can fail long after a thread went quiet: that alone is no problem of this thread's reply.
    for (const fine of [{}, { lastEnd: "cancelled" as const }, { agentFailed: true }]) {
      expect(threadState({ ...quiet, requests: [request()], ...fine })).not.toHaveProperty("failed");
    }
  });

  it("says why an idle thread stopped", () => {
    expect(threadState({ ...quiet, requests: [request()], lastEnd: "error" })).toMatchObject({ detail: "The last reply ended in an error." });
    expect(threadState({ ...quiet, requests: [request()], lastEnd: "limit" })).toMatchObject({ detail: "The last reply stopped at the model's usage limit." });
    expect(threadState({ ...quiet, requests: [request({ code: true })] })).toMatchObject({ detail: "No pull request found yet." });
  });

  it("names a pushed branch that has no pull request yet", () => {
    const pushedBranch = "tax-france";
    expect(threadState({ ...quiet, pushedBranch })).toEqual({ settled: false, reason: "idle", detail: "No request yet. Branch tax-france has no pull request yet." });
    expect(threadState({ ...quiet, pushedBranch, requests: [request({ code: true })] })).toMatchObject({ detail: "Branch tax-france has no pull request yet." });
    // A problem of the last reply comes first, and a request that changes no code does not need one.
    expect(threadState({ ...quiet, pushedBranch, lastEnd: "error" })).toMatchObject({ detail: "The last reply ended in an error." });
    expect(threadState({ ...quiet, pushedBranch, requests: [request()] })).toMatchObject({ detail: null });
  });

  it("waits for the merge of an open pull request, also when a message has no request yet", () => {
    const waitingPullRequests = [{ number: 4 }];
    const waits = (detail: string) => ({ settled: false, reason: "merge", detail });
    // The agent recorded nothing at all, and opened a pull request.
    expect(threadState({ ...quiet, unhandledMessage: true, waitingPullRequests })).toEqual(waits("Waiting for the merge of PR 4. A message has no request yet."));
    expect(threadState({ ...quiet, waitingPullRequests })).toEqual(waits("Waiting for the merge of PR 4."));
    // The request waits for its merge, and the person wrote again.
    const merge = request({ code: true, state: "merge", pullRequests: [pull(5, "open")] });
    expect(threadState({ ...quiet, requests: [merge], unhandledMessage: true })).toEqual(waits("Waiting for the merge of PR 5. A message has no request yet."));
    expect(threadState({ ...quiet, requests: [request({ state: "settled" })], unhandledMessage: true, waitingPullRequests })).toMatchObject({ reason: "merge" });
    // Work that is left comes first, and the pull request is named beside it.
    expect(threadState({ ...quiet, requests: [request()], waitingPullRequests })).toEqual({ settled: false, reason: "idle", detail: "PR 4 waits for its merge." });
    // A reply that failed is what the person has to look at.
    expect(threadState({ ...quiet, unhandledMessage: true, waitingPullRequests, lastEnd: "error" })).toMatchObject({ reason: "idle", failed: true });
  });

  it("waits for the merge after the agent closed the request, and not after the person did", () => {
    const waitingPullRequests = [{ number: 4 }];
    const closed = (result: string | null) => request({ code: true, state: "closed", result });
    expect(threadState({ ...quiet, requests: [closed(CLOSED_BY_AGENT)], waitingPullRequests })).toMatchObject({ settled: false, reason: "merge" });
    expect(threadState({ ...quiet, requests: [closed(`${CLOSED_BY_AGENT}\nBuilt it.`)], waitingPullRequests })).toMatchObject({ settled: false, reason: "merge" });
    expect(threadState({ ...quiet, requests: [closed("Built it.")], waitingPullRequests })).toEqual({ settled: true });
    expect(threadState({ ...quiet, requests: [closed(CLOSED_BY_AGENT)] })).toEqual({ settled: true });
  });

  it("puts a code request whose pull requests all closed without a merge on Needs you", () => {
    const closed = request({ code: true, pullRequests: [pull(7, "closed")] });
    expect(threadState({ ...quiet, requests: [closed] })).toEqual({ settled: false, reason: "needs-you", detail: "PR 7 was closed without a merge." });
  });
});

// A pull request of a repository that the workspace does not use stayed "Waiting for the merge" for ever (29 December 2026).
describe("a pull request that Catervas cannot see", () => {
  const unseen = (number: number) => ({ ...pull(number, "open"), unseen: true as const });
  const waits = (...pullRequests: LinkedPullRequest[]) => request({ code: true, state: "merge", pullRequests });

  // The owner on 29 December 2026: no change may give the person one more step, unless they switch it on.
  it("keeps no thread unsettled at first, because nobody can learn of its merge", () => {
    expect(threadState({ ...quiet, requests: [waits(unseen(2))] })).toEqual({ settled: true });
    expect(threadState({ ...quiet, requests: [request({ state: "settled" })], waitingPullRequests: [{ number: 4, unseen: true }] })).toEqual({ settled: true });
    expect(threadState({ ...quiet, requests: [waits(pull(1, "open"), unseen(2))] })).toEqual({ settled: false, reason: "merge", detail: "Waiting for the merge of PR 1." });
    expect(threadState({ ...quiet, requests: [waits(unseen(2)), request()] })).toEqual({ settled: false, reason: "idle", detail: null });
    // Trouble with the last reply still needs a look.
    expect(threadState({ ...quiet, requests: [waits(unseen(2))], lastEnd: "error" })).toMatchObject({ settled: true });
  });

  it("can wait for the person, when they want that: the thread says what Catervas cannot see, and lets the person settle it", () => {
    expect(threadState({ ...quiet, waitForUnseen: true, requests: [waits(unseen(2))] })).toEqual({ settled: false, reason: "idle", detail: "Catervas cannot see PR 2. Settle the thread when it is merged or closed." });
    expect(threadState({ ...quiet, waitForUnseen: true, requests: [waits(unseen(2), unseen(3)), waits(unseen(5))] })).toMatchObject({
      reason: "idle",
      detail: "Catervas cannot see PR 2, PR 3 and PR 5. Settle the thread when they are merged or closed.",
    });
    expect(threadState({ ...quiet, waitForUnseen: true, requests: [request({ state: "settled" })], waitingPullRequests: [{ number: 4, unseen: true }] })).toMatchObject({ reason: "idle", detail: expect.stringContaining("cannot see PR 4") });
  });

  it("stands beside one that Catervas can see, and beside open work", () => {
    expect(threadState({ ...quiet, waitForUnseen: true, requests: [waits(pull(1, "open"), unseen(2))] })).toEqual({
      settled: false,
      reason: "merge",
      detail: "Waiting for the merge of PR 1. Catervas cannot see PR 2. Settle the thread when it is merged or closed.",
    });
    expect(threadState({ ...quiet, waitForUnseen: true, requests: [waits(unseen(2))], unhandledMessage: true })).toMatchObject({ reason: "idle", detail: expect.stringMatching(/cannot see PR 2.*A message has no request yet\.$/) });
    expect(threadState({ ...quiet, waitForUnseen: true, requests: [waits(unseen(2)), request()] })).toMatchObject({ reason: "idle", detail: expect.stringContaining("cannot see PR 2") });
  });

  it("makes its request one whose merge Catervas cannot see, only when no other one waits", () => {
    expect(cannotSeeMerge(waits(unseen(2), pull(1, "merged")))).toBe(true);
    expect(cannotSeeMerge(waits(unseen(2), pull(1, "open")))).toBe(false);
    expect(cannotSeeMerge(waits(pull(1, "open")))).toBe(false);
    expect(cannotSeeMerge(request({ code: true, state: "settled", pullRequests: [unseen(2)] }))).toBe(false);
  });
});

it("names a pull request one time, also when several requests hold it, and leaves out a closed one", () => {
  const same = request({ code: true, state: "merge", pullRequests: [pull(1, "open"), pull(2, "closed")] });
  expect(threadState({ ...quiet, requests: [same, { ...same, id: "req_2" }, { ...same, id: "req_3" }] })).toMatchObject({ detail: "Waiting for the merge of PR 1." });
});

describe("a thread settled by the person", () => {
  it("is settled with no request, an unanswered message, a stall or a helper left in the background", () => {
    expect(threadState({ ...quiet, settledByPerson: true })).toEqual({ settled: true });
    expect(threadState({ ...quiet, settledByPerson: true, unhandledMessage: true, lastEnd: "error" })).toEqual({ settled: true });
    expect(threadState({ ...quiet, settledByPerson: true, helpersWorking: true, waitsOnStarted: true, stalled: true })).toEqual({ settled: true });
    expect(threadState({ ...quiet, settledByPerson: true, requests: [request({ state: "settled" })] })).toEqual({ settled: true });
  });

  it("is unsettled again while a reply runs, a question waits or a new request is open", () => {
    expect(threadState({ ...quiet, settledByPerson: true, busy: true })).toMatchObject({ settled: false, reason: "working" });
    expect(threadState({ ...quiet, settledByPerson: true, asking: true })).toMatchObject({ settled: false, reason: "needs-you" });
    expect(threadState({ ...quiet, settledByPerson: true, requests: [request({ state: "settled" }), request({ id: "req_2" })] })).toMatchObject({ settled: false, reason: "idle" });
  });
});

describe("stateAfterPullRequests", () => {
  it("settles a code request when every linked pull request is merged, and opens it again when all closed", () => {
    expect(stateAfterPullRequests(request({ code: true, state: "merge", pullRequests: [pull(1, "merged"), pull(2, "merged")] }))).toBe("settled");
    expect(stateAfterPullRequests(request({ code: true, state: "open", pullRequests: [pull(1, "merged")] }))).toBe("settled");
    expect(stateAfterPullRequests(request({ code: true, state: "merge", pullRequests: [pull(1, "merged"), pull(2, "open")] }))).toBe("merge");
    expect(stateAfterPullRequests(request({ code: true, state: "merge", pullRequests: [pull(1, "closed")] }))).toBe("open");
    expect(stateAfterPullRequests(request({ code: true, state: "merge", pullRequests: [pull(1, "closed"), pull(2, "merged")] }))).toBe("settled");
    expect(stateAfterPullRequests(request({ code: true, state: "closed", pullRequests: [pull(1, "merged")] }))).toBe("closed");
  });

  it("writes the result of a merged code request from its pull requests", () => {
    expect(mergedResult(request({ pullRequests: [pull(1, "merged"), pull(2, "closed")] }))).toBe("Change 1: https://github.com/catervas/site/pull/1 (merged)");
  });
});
