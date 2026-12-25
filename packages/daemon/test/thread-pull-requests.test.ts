import { describe, expect, it } from "vitest";
import type { ThreadRequest } from "@catervas/core";
import { ThreadPullRequests, threadBranch } from "../src/thread-pull-requests.js";
import { Threads, type ThreadLiveFacts } from "../src/threads.js";
import type { Store } from "../src/store.js";
import type { ThreadMarks } from "../src/store-agent.js";

/** The part of the store that threads use, in memory. */
function memoryStore() {
  const requests = new Map<string, ThreadRequest>();
  const marks = new Map<string, ThreadMarks>();
  const reviews = new Map<string, string>();
  const store = {
    // The conversations' own marks and the history are in thread-every-pull-request.test.ts.
    listSessions: () => [],
    getSession: () => null,
    hostSetting: () => "read",
    requestReview: (agent: string, id: string) => reviews.get(`${agent} ${id}`),
    setRequestReview: (agent: string, id: string, value: string | null) => {
      if (value === null) reviews.delete(`${agent} ${id}`);
      else reviews.set(`${agent} ${id}`, value);
    },
    unrecordedThreads: (agentId: string) => [...marks].flatMap(([key, mark]) => {
      const [owner, sessionId] = key.split(" ");
      if (owner !== agentId || mark.personAt <= mark.handledAt || store.threadRequests(agentId, sessionId).length) return [];
      return [{ sessionId, personAt: mark.personAt }];
    }),
    threadRequests: (agentId: string, sessionId?: string) =>
      [...requests.values()].filter((request) => request.agentId === agentId && (sessionId === undefined || request.sessionId === sessionId)),
    threadRequest: (_agentId: string, id: string) => requests.get(id) ?? null,
    insertThreadRequest: (request: ThreadRequest) => void requests.set(request.id, request),
    updateThreadRequest: (request: ThreadRequest) => void requests.set(request.id, request),
    threadMarks: (agentId: string, sessionId: string) => marks.get(`${agentId} ${sessionId}`) ?? { personAt: 0, handledAt: 0, nudges: 0, beforeThreads: false, from: null, reported: false, personSettledAt: 0 },
    setThreadMarks: (agentId: string, sessionId: string, next: Partial<ThreadMarks>) =>
      void marks.set(`${agentId} ${sessionId}`, { ...store.threadMarks(agentId, sessionId), ...next }),
  };
  return store as unknown as Store;
}

const quiet: ThreadLiveFacts = { asking: false, busy: false, waitsOnStarted: false, helpersWorking: false, lastEnd: "done", agentFailed: false };

function setUp(answers: (route: string) => { status: number | null; body: unknown }) {
  const store = memoryStore();
  const changes: string[] = [];
  const threads = new Threads(store, { liveFacts: () => quiet, sessionPullRequest: () => null, changed: (_a, s) => void changes.push(s) });
  const asked: string[] = [];
  const watch = new ThreadPullRequests(store, threads, {
    agents: () => [{ agentId: "alice", groupId: "launch" }],
    account: () => ({ accountId: "acct", repositories: ["catervas/site"] }),
    get: async (_account, route) => {
      asked.push(route);
      return answers(route);
    },
  });
  return { store, threads, watch, asked, changes };
}

describe("ThreadPullRequests", () => {
  const merged = { number: 356, html_url: "https://github.com/catervas/site/pull/356", title: "Fix the sidebar", state: "closed", merged_at: "2026-12-20T05:58:48Z" };

  it("recovers an idle conversation with no request from its exact branch without hiding a later message", async () => {
    for (const later of [false, true]) {
      const { threads, watch, store } = setUp(() => ({ status: 200, body: [{ ...merged, created_at: "2026-12-20T05:53:35Z" }] }));
      store.setThreadMarks("alice", "lost", { personAt: Date.parse(later ? "2026-12-20T06:00:00Z" : "2026-12-20T05:00:00Z") });
      await watch.tick();
      await watch.tick();
      const view = threads.view("alice", "lost");
      expect(view.requests).toMatchObject([{ state: "settled", pullRequests: [{ number: 356 }] }]);
      expect(view.state.settled).toBe(!later);
    }
  });

  it("recognises a sole request missing its code flag from a new PR on its branch", async () => {
    const { threads, watch } = setUp(() => ({ status: 200, body: [{ ...merged, created_at: new Date().toISOString() }] }));
    threads.add("alice", "s", "Fix the sidebar", false);
    await watch.tick();
    expect(threads.view("alice", "s").requests[0]).toMatchObject({ code: true, state: "settled" });
  });

  it("keeps a link added during a GitHub check", async () => {
    let during = () => {};
    const { threads, watch } = setUp(route => {
      if (route.endsWith("/pulls/356")) during();
      return { status: 200, body: route.includes("?state") ? [] : merged };
    });
    const request = threads.add("alice", "s", "Fix both", true);
    threads.settle("alice", "s", request.id, "Both", [merged.html_url]);
    during = () => void threads.linkPullRequest("alice", "s", request.id, "https://github.com/catervas/site/pull/357");
    await watch.tick();
    expect(threads.view("alice", "s").requests[0]).toMatchObject({ state: "merge", pullRequests: [{ number: 356 }, { number: 357 }] });
  });

  it("discovers a second PR before the first merge can settle the request", async () => {
    const { threads, watch } = setUp(route => ({
      status: 200,
      body: route.includes("?state")
        ? [{ number: 357, html_url: "https://github.com/catervas/site/pull/357", state: "open" }]
        : route.endsWith("/356") ? merged : { state: "open" },
    }));
    const r = threads.add("alice", "s", "Fix both", true);
    threads.settle("alice", "s", r.id, "Both", [merged.html_url]);
    await watch.tick();
    expect(threads.view("alice", "s").requests[0]).toMatchObject({ state: "merge", pullRequests: [{ number: 356 }, { number: 357 }] });
  });

  it("does not settle a later request from an earlier merge on the same branch", async () => {
    const { threads, watch } = setUp(() => ({ status: 200, body: [{ ...merged, created_at: "2020-01-01T00:00:00Z" }] }));
    threads.add("alice", "s", "Another change", true);
    await watch.tick();
    expect(threads.view("alice", "s").requests[0]?.pullRequests).toEqual([]);
  });

  it("finds a code request's pull request on the thread's branch, and settles the request at the merge", async () => {
    let merged = false;
    const { threads, watch, asked } = setUp((route) =>
      route.includes("?state=all")
        ? { status: 200, body: [{ html_url: "https://github.com/catervas/site/pull/5", number: 5, title: "Dark mode", state: "open" }] }
        : { status: 200, body: { title: "Dark mode", state: merged ? "closed" : "open", merged_at: merged ? "2026-12-19T10:00:00Z" : null } },
    );
    const request = threads.add("alice", "ses_1", "Add a dark mode", true);
    await watch.tick();
    expect(asked).toContain(`/repos/catervas/site/pulls?state=all&per_page=100&head=${encodeURIComponent(`catervas:${threadBranch("ses_1")}`)}`);
    let view = threads.view("alice", "ses_1");
    expect(view.requests[0]).toMatchObject({ id: request.id, state: "merge", pullRequests: [{ number: 5, state: "open", title: "Dark mode" }] });
    expect(view.state).toMatchObject({ settled: false, reason: "merge" });
    merged = true;
    await watch.tick();
    view = threads.view("alice", "ses_1");
    expect(view.requests[0]).toMatchObject({ state: "settled", result: "Dark mode: https://github.com/catervas/site/pull/5 (merged)" });
    expect(view.state).toEqual({ settled: true });
  });

  it("opens a request again when its only pull request is closed without a merge, and shows Needs you", async () => {
    const { threads, watch } = setUp(() => ({ status: 200, body: { title: "Fix", state: "closed", merged_at: null } }));
    const request = threads.add("alice", "ses_2", "Fix the footer", true);
    threads.settle("alice", "ses_2", request.id, "Fixed.", ["https://github.com/catervas/site/pull/9"]);
    expect(threads.view("alice", "ses_2").state).toMatchObject({ reason: "merge" });
    await watch.tick();
    const view = threads.view("alice", "ses_2");
    expect(view.requests[0]?.state).toBe("open");
    expect(view.state).toEqual({ settled: false, reason: "needs-you", detail: "PR 9 was closed without a merge." });
  });

  it("keeps the request waiting when GitHub cannot be reached", async () => {
    const { threads, watch } = setUp(() => ({ status: null, body: null }));
    const request = threads.add("alice", "ses_3", "Change the logo", true);
    threads.settle("alice", "ses_3", request.id, "Changed.", ["https://github.com/catervas/site/pull/11"]);
    await watch.tick();
    expect(threads.view("alice", "ses_3").requests[0]?.state).toBe("merge");
  });

  it("links a pull request a command opened to the newest open code request", () => {
    const { threads } = setUp(() => ({ status: 200, body: [] }));
    threads.add("alice", "ses_4", "Write the notes", false);
    const code = threads.add("alice", "ses_4", "Add search", true);
    threads.linkFromSession("alice", "ses_4", "https://github.com/catervas/site/pull/20", "open");
    const view = threads.view("alice", "ses_4");
    expect(view.requests.find((each) => each.id === code.id)?.pullRequests.map((pull) => pull.number)).toEqual([20]);
    expect(view.requests.find((each) => each.id !== code.id)?.pullRequests).toEqual([]);
  });

  it("makes the newest open request a code request when a command opens a pull request and none is marked", () => {
    const { threads } = setUp(() => ({ status: 200, body: [] }));
    const plain = threads.add("alice", "ses_5", "Tidy the readme", false);
    threads.linkFromSession("alice", "ses_5", "https://github.com/catervas/site/pull/21", "open");
    expect(threads.view("alice", "ses_5").requests[0]).toMatchObject({ id: plain.id, code: true });
  });
});

describe("faults of threads (gap 2)", () => {
  function withFaults(answers: (route: string) => { status: number | null; body: unknown }) {
    const store = memoryStore();
    const faults: { key: string; text: string }[] = [];
    const sent: string[] = [];
    const threads = new Threads(store, {
      liveFacts: () => quiet,
      sessionPullRequest: () => null,
      changed: () => undefined,
      prompt: async (_a, _s, text) => void sent.push(text),
      fault: (_a, _s, key, text) => void faults.push({ key, text }),
    });
    const watch = new ThreadPullRequests(store, threads, {
      agents: () => [{ agentId: "alice", groupId: "launch" }],
      account: () => ({ accountId: "acct", repositories: ["catervas/site"] }),
      get: async (_account, route) => answers(route),
    });
    return { threads, watch, faults, sent };
  }

  it("counts a request the person opens again", () => {
    const { threads, faults } = withFaults(() => ({ status: 200, body: [] }));
    const request = threads.add("alice", "s1", "Write the notes", false);
    threads.settle("alice", "s1", request.id, "Page: Notes");
    threads.review("alice", "s1", request.id, "updated");
    const reopened = threads.reopen("alice", "s1", request.id);
    expect(threads.reviewStatus(reopened)).toBeUndefined();
    expect(faults).toEqual([{ key: "reopened", text: 'The person opened the request "Write the notes" again. Its result was: Page: Notes' }]);
  });

  it("counts a code request whose pull requests all closed without a merge, once", async () => {
    const { threads, watch, faults } = withFaults(() => ({ status: 200, body: { title: "Fix", state: "closed", merged_at: null } }));
    const request = threads.add("alice", "s2", "Fix the footer", true);
    threads.settle("alice", "s2", request.id, "Fixed.", ["https://github.com/catervas/site/pull/9"]);
    await watch.tick();
    await watch.tick();
    expect(faults.map((each) => each.key)).toEqual(["pull request closed: catervas/site"]);
  });

  it("counts each failed check of an open pull request's newest commit once", async () => {
    const { threads, watch, faults } = withFaults((route) =>
      route.includes("/check-runs")
        ? { status: 200, body: { check_runs: [{ name: "test", conclusion: "failure" }, { name: "lint", conclusion: "success" }] } }
        : { status: 200, body: { title: "Add search", state: "open", head: { sha: "abc123def4567890" } } },
    );
    const request = threads.add("alice", "s3", "Add search", true);
    threads.settle("alice", "s3", request.id, "Built.", ["https://github.com/catervas/site/pull/12"]);
    await watch.tick();
    await watch.tick();
    expect(faults.map((each) => each.key)).toEqual(["check failed: catervas/site: test"]);
  });

  it("counts an agent that stopped three times without progress, once", async () => {
    const { threads, faults, sent } = withFaults(() => ({ status: 200, body: [] }));
    threads.add("alice", "s4", "Build the page", false);
    for (let round = 0; round < 6; round++) await threads.continueIfNeeded("alice", "s4");
    expect(sent).toHaveLength(3);
    expect(faults.map((each) => each.key)).toEqual(["stalled"]);
  });
});

describe("settling a thread by hand", () => {
  function hand(facts: Partial<ThreadLiveFacts> = {}) {
    const store = memoryStore();
    const changes: string[] = [];
    let live: ThreadLiveFacts = { ...quiet, ...facts };
    let now = 1000;
    const threads = new Threads(store, { liveFacts: () => live, sessionPullRequest: () => null, changed: (_a, s) => void changes.push(s) }, () => now);
    return { store, threads, changes, setLive: (next: Partial<ThreadLiveFacts>) => (live = { ...quiet, ...next }), tick: () => (now += 1) };
  }

  it("settles every open request and every request that waits for a merge, keeping its pull requests", () => {
    const { threads, changes, tick } = hand();
    threads.personMessage("alice", "s1");
    const open = threads.add("alice", "s1", "Write the summary", false);
    const code = threads.add("alice", "s1", "Fix the footer", true);
    threads.linkPullRequest("alice", "s1", code.id, "https://github.com/catervas/site/pull/14");
    tick();
    const view = threads.settleByPerson("alice", "s1");
    expect(view.state).toEqual({ settled: true });
    expect(view.requests.map((each) => [each.id, each.state, each.result])).toEqual([
      [open.id, "settled", "Settled by the person."],
      [code.id, "settled", "Settled by the person before the merge."],
    ]);
    expect(view.requests[1]!.pullRequests.map((pull) => pull.number)).toEqual([14]);
    expect(changes.at(-1)).toBe("s1");
  });

  it("settles a thread with no request and an unanswered message, until the person writes again", () => {
    const { threads, tick } = hand();
    threads.personMessage("alice", "s2");
    expect(threads.view("alice", "s2").state).toMatchObject({ settled: false, reason: "idle" });
    threads.settleByPerson("alice", "s2");
    expect(threads.view("alice", "s2").state).toEqual({ settled: true });
    // A message in the same millisecond as the settle still unsettles the thread.
    threads.personMessage("alice", "s2");
    expect(threads.view("alice", "s2").state).toMatchObject({ settled: false, reason: "idle", detail: "No request yet." });
    tick();
    threads.settleByPerson("alice", "s2");
    threads.add("alice", "s2", "A new request", false);
    expect(threads.view("alice", "s2").state).toMatchObject({ settled: false, reason: "idle" });
  });

  it("refuses while the agent replies or a question waits, and changes nothing", () => {
    const { threads, setLive } = hand({ busy: true });
    threads.personMessage("alice", "s3");
    const request = threads.add("alice", "s3", "Build the page", false);
    expect(() => threads.settleByPerson("alice", "s3")).toThrow(/The agent works in this thread now/);
    setLive({ asking: true });
    expect(() => threads.settleByPerson("alice", "s3")).toThrow(/A question or an approval waits for you/);
    expect(threads.view("alice", "s3").requests.find((each) => each.id === request.id)?.state).toBe("open");
  });

  it("does not wake an agent with Continue once settled", async () => {
    const { store } = hand();
    const prompts: string[] = [];
    const threads = new Threads(store, { liveFacts: () => quiet, sessionPullRequest: () => null, changed: () => {}, prompt: async (_a, _s, text) => void prompts.push(text) });
    threads.personMessage("alice", "s4");
    threads.add("alice", "s4", "Build the page", false);
    threads.settleByPerson("alice", "s4");
    expect(await threads.continueIfNeeded("alice", "s4")).toBeNull();
    expect(prompts).toEqual([]);
  });
});

// The sidebar colours a thread's pull request symbol by its state (owner, 20 December 2026), so each change on GitHub
// must reach the dashboard at the next check, not only the merge.
describe("ThreadPullRequests tells the dashboard of every state change", () => {
  it("moves a linked pull request from draft to open to merged, with a change for each", async () => {
    let github: Record<string, unknown> = { state: "open", draft: true };
    const { threads, watch, changes } = setUp(route => ({ status: 200, body: route.includes("?state") ? [] : github }));
    const request = threads.add("alice", "s", "Fix the sidebar", true);
    threads.linkPullRequest("alice", "s", request.id, "https://github.com/catervas/site/pull/360");
    const stateNow = () => threads.view("alice", "s").requests[0]!.pullRequests[0]!.state;

    changes.length = 0;
    await watch.tick();
    expect(stateNow()).toBe("draft");

    changes.length = 0;
    github = { state: "open", draft: false };
    await watch.tick();
    expect(stateNow()).toBe("open");
    expect(changes).toContain("s");

    changes.length = 0;
    github = { state: "closed", merged_at: "2026-12-20T07:00:00Z" };
    await watch.tick();
    expect(stateNow()).toBe("merged");
    expect(changes).toContain("s");
  });
});
