import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { RequestRow, ThreadCard } from "../src/Threads";
import { describe, expect, it } from "vitest";
import type { ThreadRequest, ThreadState } from "@catervas/core";
import type { GroupView, WorkspaceThread } from "@catervas/daemon";
import { addressOf, placeAt } from "../src/address";
import { placeToOpen, shownPlace } from "../src/place";
import { keptPlace, placeOf } from "../src/space";
import { sidebarPlaces } from "../src/Sidebar";
import {
  conversationPulls,
  dayLabel,
  drawnInThreads,
  firstLine,
  pullRequestWords,
  questionsLeftOver,
  requestMark,
  requestOutcome,
  settledAt,
  settledByDay,
  stoppedThreads,
  threadOf,
  threadTitle,
  needsPerson,
  unsettledGroups,
} from "../src/threadsLogic";
import * as logic from "../src/threadsLogic";

// Threads (owner, 19 December 2026): every conversation is a thread, and Catervas works out whether it is settled.

const request = (id: string, more: Partial<ThreadRequest> = {}): ThreadRequest => ({
  id,
  agentId: "ag_1",
  sessionId: "ses_1",
  words: `Request ${id}`,
  code: false,
  state: "open",
  result: null,
  pullRequests: [],
  createdAt: 0,
  endedAt: null,
  ...more,
});

const unsettled = (reason: "needs-you" | "working" | "merge" | "idle", detail: string | null = null): ThreadState => ({ settled: false, reason, detail });
const SETTLED: ThreadState = { settled: true };

const thread = (sessionId: string, state: ThreadState, lastActiveAt: number, more: Partial<WorkspaceThread> = {}): WorkspaceThread => ({
  agentId: "ag_1",
  agentName: "Cato",
  sessionId,
  title: `Thread ${sessionId}`,
  createdAt: 0,
  lastActiveAt,
  requests: [],
  otherPullRequests: [],
  state,
  ...more,
});

describe("Waiting on you's groups of unsettled threads", () => {
  const list = [
    thread("w1", unsettled("working"), 10),
    thread("i1", unsettled("idle", "No request yet."), 30),
    thread("m1", unsettled("merge", "Waiting for the merge of PR 4."), 5),
    thread("n1", unsettled("needs-you"), 1),
    thread("s1", SETTLED, 100),
    thread("i2", unsettled("idle"), 20),
    thread("n2", unsettled("needs-you", "PR 344 was closed without a merge."), 50),
    thread("w2", unsettled("working"), 40),
  ];

  it("lists Needs you, Working and Waiting for merge, then the quiet group Not settled yet, and leaves settled threads out", () => {
    const groups = unsettledGroups(list);
    expect(groups.map((group) => [group.reason, group.title])).toEqual([
      ["needs-you", "Needs you"],
      ["working", "Working"],
      ["merge", "Waiting for merge"],
      ["idle", "Not settled yet"],
    ]);
    expect(groups.flatMap((group) => group.threads.map((each) => each.sessionId))).not.toContain("s1");
  });

  it("does not list a thread where nobody wrote anything yet", () => {
    const empty = { ...thread("e1", unsettled("idle", "No request yet."), 1), title: null };
    expect(unsettledGroups([empty])).toEqual([]);
  });

  it("puts a failed reply under Needs you until the person looks at it", () => {
    const failed: ThreadState = { settled: false, reason: "idle", detail: "The last reply ended in an error.", failed: true };
    const list = [thread("f", failed, 7)];
    expect(unsettledGroups(list).map((group) => group.reason)).toEqual(["needs-you"]);
    expect(unsettledGroups(list, { "ag_1 f": 7 }).map((group) => group.reason)).toEqual(["idle"]);
    // It failed again after the look.
    expect(unsettledGroups(list, { "ag_1 f": 6 }).map((group) => group.reason)).toEqual(["needs-you"]);
  });

  it("puts the idle thread left longest first, and the newest change first everywhere else", () => {
    const groups = Object.fromEntries(unsettledGroups(list).map((group) => [group.reason, group.threads.map((each) => each.sessionId)]));
    expect(groups.idle).toEqual(["i2", "i1"]);
    expect(groups["needs-you"]).toEqual(["n2", "n1"]);
    expect(groups.working).toEqual(["w2", "w1"]);
  });

  it("leaves out a group with no thread", () => {
    expect(unsettledGroups([thread("w1", unsettled("working"), 1)]).map((group) => group.reason)).toEqual(["working"]);
    expect(unsettledGroups([])).toEqual([]);
  });

  it("names a thread with no title yet \"New thread\"", () => {
    expect(threadTitle({ title: null })).toBe("New thread");
    expect(threadTitle({ title: "  " })).toBe("New thread");
    expect(threadTitle({ title: "Fix the login page" })).toBe("Fix the login page");
  });

  it("shows a Needs-you thread's chat questions on its card, and only those leave the section Asked in a chat", () => {
    const groups = unsettledGroups([thread("n1", unsettled("needs-you"), 1), thread("w1", unsettled("working"), 2)]);
    const drawn = drawnInThreads(groups);
    const asked = [
      { agent: { id: "ag_1" }, question: { sessionId: "n1" } },
      // A question in a thread that is working (an answer arrived meanwhile), in an unknown thread, or of another agent stays.
      { agent: { id: "ag_1" }, question: { sessionId: "w1" } },
      { agent: { id: "ag_1" }, question: { sessionId: "ses_unknown" } },
      { agent: { id: "ag_loose" }, question: { sessionId: "n1" } },
    ];
    expect(questionsLeftOver(asked, drawn).map(({ agent, question }) => `${agent.id} ${question.sessionId}`)).toEqual([
      "ag_1 w1",
      "ag_1 ses_unknown",
      "ag_loose n1",
    ]);
  });
});

describe("what needs the person", () => {
  const stopped: ThreadState = { settled: false, reason: "needs-you", detail: "Stopped by a restart.", goOn: true };
  const failed: ThreadState = { settled: false, reason: "idle", detail: "The last reply ended in an error.", failed: true };
  const list = [
    thread("finished", unsettled("idle", "No request yet."), 1),
    thread("merge", unsettled("merge"), 2),
    thread("working", unsettled("working"), 3),
    thread("done", SETTLED, 4),
    // Its approval or question is counted, not the thread.
    thread("asks", unsettled("needs-you"), 5),
    thread("stopped", stopped, 6),
    thread("failed", failed, 7),
    thread("closed", unsettled("needs-you", "PR 344 was closed without a merge."), 8),
  ];
  const agents = [
    { pendingPermissions: [{ id: "p" }], chatQuestions: [] },
    { pendingPermissions: [], chatQuestions: [{ id: "q" }] },
  ] as never;

  it("counts approvals, questions, stopped threads, closed pull requests, unseen failed replies and notices", () => {
    expect(needsPerson(agents, list, 1).count).toBe(6);
    expect(needsPerson(agents, list, 1).threads.map((each) => each.sessionId)).toEqual(["closed", "failed", "stopped"]);
    expect(needsPerson(agents, list, 0, { "ag_1 failed": 7 }).count).toBe(4);
  });

  it("counts the approvals and questions until the threads are read, and for the agents in no workspace", () => {
    expect(needsPerson(agents, undefined, 0).count).toBe(2);
  });
});

describe("Settled, by day", () => {
  // Noon on 19 December 2026, where the browser is.
  const now = new Date(2026, 11, 19, 12, 0).getTime();
  const at = (day: number, hour: number, year = 2026) => new Date(year, 11, day, hour, 0).getTime();

  it("calls the days Today, Yesterday, then by their date, by the calendar where the browser is", () => {
    expect(dayLabel(at(19, 0), now)).toBe("Today");
    expect(dayLabel(at(18, 23), now)).toBe("Yesterday");
    expect(dayLabel(at(18, 0), now)).toBe("Yesterday");
    expect(dayLabel(at(17, 23), now)).toBe("17 December");
    expect(dayLabel(at(17, 9, 2025), now)).toBe("17 December 2025");
  });

  it("dates a settled thread by its last request's end, or its last change when no request ended", () => {
    expect(settledAt({ lastActiveAt: 5, requests: [request("a", { endedAt: 9 }), request("b", { endedAt: 7 })] })).toBe(9);
    expect(settledAt({ lastActiveAt: 5, requests: [] })).toBe(5);
    // Settled by hand: the moment of the settle, also when it has no request or only older ones.
    expect(settledAt({ lastActiveAt: 5, requests: [], settledByPersonAt: 20 })).toBe(20);
    expect(settledAt({ lastActiveAt: 5, requests: [request("a", { endedAt: 9 })], settledByPersonAt: 20 })).toBe(20);
  });

  it("lists only settled threads, newest first, under their day", () => {
    const list = [
      thread("old", SETTLED, at(10, 9)),
      thread("today-early", SETTLED, 0, { requests: [request("r1", { state: "settled", endedAt: at(19, 8) })] }),
      thread("open", unsettled("idle"), at(19, 11)),
      thread("yesterday", SETTLED, at(18, 15)),
      thread("today-late", SETTLED, at(19, 11)),
    ];
    expect(settledByDay(list, now).map((day) => [day.label, day.threads.map((each) => each.sessionId)])).toEqual([
      ["Today", ["today-late", "today-early"]],
      ["Yesterday", ["yesterday"]],
      ["10 December", ["old"]],
    ]);
  });

  it("gives each request the first line of its result in plain words, or Closed by you", () => {
    expect(firstLine("\n  Fixed the login: [PR 12](https://github.com/o/r/pull/12)\nMore words")).toBe("Fixed the login: PR 12");
    expect(firstLine(null)).toBeNull();
    expect(firstLine(" \n ")).toBeNull();
    expect(requestOutcome(request("a", { state: "closed", result: "ignored" }))).toBe("Closed by you");
    expect(requestOutcome(request("a", { state: "closed", result: "Closed by the agent." }))).toBe("Closed by the agent");
    expect(requestOutcome(request("a", { state: "settled", result: "Done: https://example.com (merged)" }))).toBe("Done: https://example.com (merged)");
  });
});

describe("a request's mark", () => {
  it("marks open ○, waiting for merge ◐, settled ✓ and closed ✕, each with words", () => {
    expect(requestMark({ state: "open", result: null })).toEqual({ symbol: "○", label: "Open" });
    expect(requestMark({ state: "merge", result: null })).toEqual({ symbol: "◐", label: "Waiting for merge" });
    expect(requestMark({ state: "settled", result: null })).toEqual({ symbol: "✓", label: "Settled" });
    expect(requestMark({ state: "closed", result: null })).toEqual({ symbol: "✕", label: "Closed by you" });
    expect(requestMark({ state: "closed", result: "Closed by the agent.\nBuilt it." })).toEqual({ symbol: "✕", label: "Closed by the agent" });
  });

  it("names the pull requests still open, such as \"PR 344 open\"", () => {
    const pull = (number: number, state: "draft" | "open" | "merged" | "closed") => ({ url: "", repo: "o/r", number, state, title: null, checkedAt: 0 });
    expect(pullRequestWords({ pullRequests: [pull(344, "open")] })).toBe("PR 344 open");
    expect(pullRequestWords({ pullRequests: [pull(1, "merged"), pull(2, "open"), pull(3, "draft")] })).toBe("PR 2 open, PR 3 draft");
    expect(pullRequestWords({ pullRequests: [pull(1, "merged")] })).toBeNull();
  });

  it("finds the open conversation's thread among its workspace's threads", () => {
    const list = [thread("ses_1", SETTLED, 1), thread("ses_2", unsettled("idle"), 2)];
    expect(threadOf(list, "ag_1", "ses_2")?.sessionId).toBe("ses_2");
    expect(threadOf(list, "ag_2", "ses_2")).toBeNull();
    expect(threadOf(undefined, "ag_1", "ses_1")).toBeNull();
    expect(threadOf(list, "ag_1", null)).toBeNull();
  });
});

describe("the place Settled", () => {
  const group = { id: "grp_1", name: "Research", items: [] } as unknown as GroupView;
  const known = { agents: [], groups: [group] };

  it("comes right under Waiting on you, only for a workspace on screen", () => {
    expect(sidebarPlaces(true, true).slice(0, 3)).toEqual(["home", "waiting", "settled"]);
    expect(sidebarPlaces(false, false)).not.toContain("settled");
    expect(keptPlace("settled")).toBe("settled");
  });

  it("is a tab of the workspace with an address of its own, which a reload keeps", () => {
    expect(placeOf({ page: "groups", workspaceTab: "settled" })).toBe("settled");
    const place = shownPlace({ page: "groups", selectedAgentId: null, selectedSession: {}, selectedGroupId: "grp_1", workspaceTab: "settled", selectedItem: null });
    expect(place).toEqual({ page: "groups", groupId: "grp_1", tab: "settled" });
    expect(addressOf(place!)).toBe("/workspaces/grp_1/settled");
    expect(placeAt("/workspaces/grp_1/settled")).toEqual(place);
    expect(placeToOpen(place, known)).toEqual({ page: "groups", selectedGroupId: "grp_1", workspaceTab: "settled" });
  });
});

it("combines the conversation mark and distinct thread links, including merged ones", () => {
  const mark = { url: "https://github.com/catervas/site/pull/1", number: 1, state: "open" as const };
  const merged = { ...mark, repo: "catervas/site", title: null, state: "merged" as const, checkedAt: 5 };
  const second = { ...merged, repo: "catervas/docs", url: "https://github.com/catervas/docs/pull/1" };
  const requests = [request("a", { pullRequests: [merged] }), request("b", { pullRequests: [merged, second] })];
  expect(conversationPulls(null, { pullRequest: null })).toEqual([]);
  expect(conversationPulls(null, { pullRequest: mark })).toEqual([mark]);
  expect(conversationPulls({ requests }, { pullRequest: mark })).toEqual([merged, second]);
  // Every pull request of the conversation shows, also one that no request holds.
  const later = { url: "https://github.com/catervas/site/pull/2", number: 2, state: "open" as const };
  expect(conversationPulls({ requests }, { pullRequest: later, pullRequests: [mark, later] })).toEqual([merged, later, second]);
});

describe("Settled cards", () => {
  const render = (requests: ThreadRequest[]) =>
    renderToStaticMarkup(createElement(ThreadCard, { thread: thread("s", SETTLED, 10, { requests }), onOpen: () => {}, outcome: true }));

  it("shows only the first request and its result until the reader advances", () => {
    const html = render([request("a", { state: "settled", result: "First result" }), request("b", { state: "closed" })]);
    expect(html).toContain("Request a");
    expect(html).toContain("First result");
    expect(html).not.toContain("Request b");
    expect(html).toContain("1 of 2");
    expect(html).toContain("Show more");
  });

  it("offers no next page for a single or empty thread", () => {
    for (const requests of [[], [request("a", { state: "closed" })]]) {
      const html = render(requests);
      expect(html).toContain(requests.length ? "Closed by you" : "No requests");
      for (const control of ["Previous", "Show more", "1 of 1", "0 of 0"]) expect(html).not.toContain(control);
    }
  });
});

describe("threads that a restart cut short", () => {
  const stopped: ThreadState = { settled: false, reason: "needs-you", detail: "Stopped by a restart.", goOn: true };

  it("are the ones that the service marks, newest change first", () => {
    const list = [thread("old", stopped, 1), thread("asks", unsettled("needs-you"), 5), thread("new", stopped, 3), thread("done", SETTLED, 4)];
    expect(stoppedThreads(list).map((each) => each.sessionId)).toEqual(["new", "old"]);
  });

  it("have a Go on button on their card, and other threads have none", () => {
    const card = (state: ThreadState) => renderToStaticMarkup(createElement(ThreadCard, { thread: thread("s", state, 1), onOpen: () => {}, settle: true }));
    expect(card(stopped)).toContain("Stopped by a restart.");
    expect(card(stopped)).toContain("Go on with the thread");
    expect(card(unsettled("needs-you"))).not.toContain("Go on with the thread");
  });
});

describe("the first line of Waiting on you", () => {
  it("names the threads that wait for a merge, which the number leaves out", () => {
    expect(logic.waitingLine(0, 0)).toBe("Nothing is waiting for you.");
    expect(logic.waitingLine(2, 0)).toBe("2 things are waiting for you.");
    expect(logic.waitingLine(1, 3)).toBe("1 thing is waiting for you. 3 threads wait for a merge.");
    expect(logic.waitingLine(0, 1)).toBe("No question is waiting for you. 1 thread waits for a merge.");
  });
});

describe("a pull request that Catervas cannot see", () => {
  const pull = (number: number, more: object = {}) => ({ url: `https://github.com/catervas/site/pull/${number}`, repo: "catervas/site", number, state: "open" as const, title: null, checkedAt: 0, ...more });
  const waits = request("a", { code: true, state: "merge", pullRequests: [pull(2, { unseen: true })] });

  it("is not called open or waiting for its merge", () => {
    expect(requestMark(waits).label).toBe("Catervas cannot see its pull request");
    expect(requestMark({ ...waits, pullRequests: [pull(1)] }).label).toBe("Waiting for merge");
    expect(pullRequestWords(waits)).toBe("PR 2 not visible to Catervas");
    expect(pullRequestWords({ pullRequests: [pull(1), pull(2, { unseen: true })] })).toBe("PR 1 open, PR 2 not visible to Catervas");
  });

  it("says so on the card, also for one that no request holds, and the card can be settled", () => {
    const state = unsettled("idle", "Catervas cannot see PR 2. Settle the thread when it is merged or closed.");
    const other = { url: "https://github.com/catervas/site/pull/3", repo: "catervas/site", number: 3, state: "open" as const, unseen: true as const };
    const html = renderToStaticMarkup(createElement(ThreadCard, { thread: thread("s", state, 1, { requests: [waits], otherPullRequests: [other] }), onOpen: () => {}, settle: true }));
    expect(html).toContain("PR 2 not visible to Catervas");
    expect(html).toContain("not visible to Catervas</span>");
    expect(html).not.toContain("text-pr-open");
    expect(html).toContain("Settle the thread “");
  });
});

it("can ask before it closes a request, and then says what goes on", () => {
  const html = renderToStaticMarkup(createElement(RequestRow, { request: request("a") }));
  expect(html).toContain("Close the request “Request a”");
  const source = readFileSync(new URL("../src/Threads.tsx", import.meta.url), "utf8");
  expect(source).toMatch(/<ConfirmButton[\s\S]*?question="[^"]*Work that runs now goes on\."[\s\S]*?confirmLabel="Close the request"/);
});

describe("the Settle button of a thread", () => {
  it("is offered beside the chat for a thread that is not settled and in which nothing goes on", () => {
    for (const reason of ["merge", "idle"] as const) expect(logic.canSettle(unsettled(reason))).toBe(true);
    for (const state of [SETTLED, unsettled("working"), unsettled("needs-you")]) expect(logic.canSettle(state)).toBe(false);
    // Catervas waits for the person to look, and no question is open.
    expect(logic.canSettle(unsettled("needs-you", "PR 7 was closed without a merge."))).toBe(true);
  });
});
