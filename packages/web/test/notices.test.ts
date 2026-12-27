import { describe, expect, it } from "vitest";
import { THREAD_TROUBLES, type ThreadState } from "@catervas/core";
import type { AgentView } from "@catervas/daemon";
import {
  Asks,
  askWords,
  endWords,
  endedElsewhere,
  markEnded,
  openedWorkspace,
  readChoice,
  ThreadWatch,
  wanted,
  workOf,
} from "../src/noticesLogic.js";

const working: ThreadState = { settled: false, reason: "working", detail: null };
const settled: ThreadState = { settled: true };
const idle = (detail: string | null): ThreadState => ({ settled: false, reason: "idle", detail });

function agent(id: string, permissions: unknown[] = [], questions: unknown[] = []): AgentView {
  return { id, name: id, pendingPermissions: permissions, chatQuestions: questions } as unknown as AgentView;
}

describe("the choice of the person", () => {
  it("is off until the person switches notices on, with each event chosen", () => {
    expect(readChoice(null)).toEqual({ on: false, asks: true, failed: true, done: true });
    expect(readChoice("not json")).toEqual(readChoice(null));
    expect(readChoice("null")).toEqual(readChoice(null));
  });

  it("gives no notice for an event that is off, and none at all while notices are off", () => {
    const on = readChoice(JSON.stringify({ on: true, done: false }));
    expect([wanted(on, "asks"), wanted(on, "failed"), wanted(on, "done")]).toEqual([true, true, false]);
    expect(wanted({ ...on, on: false }, "asks")).toBe(false);
  });
});

describe("the end of the work of a thread", () => {
  it("tells work that ended from work that failed", () => {
    expect(workOf(working)).toBe("working");
    expect(workOf(settled)).toBe("done");
    expect(workOf({ settled: false, reason: "merge", detail: null })).toBe("done");
    expect(workOf(idle("No request yet."))).toBe("done");
    expect(workOf({ settled: false, reason: "needs-you", detail: null })).toBe("asking");
    for (const trouble of Object.values(THREAD_TROUBLES)) expect(workOf(idle(trouble))).toBe("failed");
  });

  it("is told only for a thread that was seen at work, so nothing older than the page", () => {
    const watch = new ThreadWatch();
    expect(watch.see("a s1", settled)).toBeNull();
    expect(watch.see("a s1", settled)).toBeNull();
    expect(watch.see("a s1", working)).toBeNull();
    expect(watch.see("a s1", settled)).toBe("done");
    expect(watch.see("a s1", settled)).toBeNull();
    watch.see("a s2", working);
    expect(watch.see("a s2", idle(THREAD_TROUBLES.error))).toBe("failed");
  });

  it("says nothing of work that the person stopped", () => {
    const watch = new ThreadWatch();
    watch.see("a s1", working);
    watch.see("a s2", working);
    watch.stop("a s1");
    // News of the work can still come between the press and the end.
    watch.see("a s1", working);
    expect(watch.see("a s1", idle(null))).toBeNull();
    expect(watch.see("a s2", settled)).toBe("done");
    watch.see("a s1", working);
    expect(watch.see("a s1", settled)).toBe("done");
    watch.see("a s1", working);
    watch.stop("a ");
    expect(watch.see("a s1", idle(THREAD_TROUBLES.agent))).toBeNull();
  });
});

describe("questions and approvals", () => {
  it("tells each new one a single time, and none that waited when the page opened", () => {
    const asks = new Asks();
    expect(asks.fresh([agent("a", [{ id: "p1", sessionId: "s1" }])])).toEqual([]);
    const next = [agent("a", [{ id: "p1", sessionId: "s1" }, { id: "p2", sessionId: "s2" }], [{ id: "q1", sessionId: "s3" }])];
    expect(asks.fresh(next).map((each) => [each.key, each.sessionId, each.approval])).toEqual([
      ["ask a p2", "s2", true],
      ["ask a q1", "s3", false],
    ]);
    expect(asks.fresh(next)).toEqual([]);
  });

  it("leaves out an email draft, which waits in the mailbox of the person", () => {
    const asks = new Asks();
    asks.fresh([agent("a")]);
    expect(asks.fresh([agent("a", [{ id: "p1", sessionId: "s1", review: "drafts" }])])).toEqual([]);
  });
});

describe("the words of a notice", () => {
  it("names the workspace and the thread", () => {
    expect(askWords("Harbor Books", "Year end", true)).toEqual({ title: "An agent asks for your approval in Harbor Books", body: "Year end" });
    expect(askWords("Harbor Books", "Year end", false).title).toBe("An agent has a question in Harbor Books");
    expect(endWords("done", "Harbor Books", ["Year end"])).toEqual({ title: "A thread finished in Harbor Books", body: "Year end" });
    expect(endWords("failed", "Harbor Books", ["Year end"]).title).toBe("Work stopped in Harbor Books");
  });

  it("puts several ends of one workspace into one notice", () => {
    expect(endWords("done", "Harbor Books", ["c", "b", "a"])).toEqual({ title: "3 threads finished in Harbor Books", body: "c" });
    expect(endWords("failed", "Harbor Books", ["b", "a"]).title).toBe("Work stopped in 2 threads in Harbor Books");
  });
});

describe("the mark for finished work in the workspace switcher", () => {
  it("comes for a workspace that is not on screen, and goes when the person opens it", () => {
    let marks = markEnded([], "harbor", "north");
    marks = markEnded(marks, "harbor", "north");
    marks = markEnded(marks, "north", "north");
    expect(marks).toEqual(["harbor"]);
    expect(endedElsewhere(marks, ["harbor", "north"], "north")).toBe(1);
    expect(endedElsewhere(marks, ["north"], "north")).toBe(0);
    expect(openedWorkspace(marks, "harbor")).toEqual([]);
  });
});
