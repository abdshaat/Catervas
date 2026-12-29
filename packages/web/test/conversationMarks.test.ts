import { describe, expect, it } from "vitest";
import { remoteMark, statusMark } from "../src/conversationMarks.js";

describe("the marks beside a conversation", () => {
  it("shows no status for a conversation in which nothing was asked", () => {
    expect(statusMark({ status: null })).toBeNull();
  });
  it("tells working, waiting and done apart in words", () => {
    expect(statusMark({ status: "working" })?.label).toMatch(/working/);
    expect(statusMark({ status: "waiting" })?.label).toMatch(/waiting for your answer/);
    expect(statusMark({ status: "done" })?.label).toMatch(/finished/);
  });
  it("tells a conversation that waits on a result from one being written in", () => {
    expect(statusMark({ status: "working", waitingForResult: true })).toMatchObject({ kind: "working", label: expect.stringMatching(/^Working: waiting for a result/) });
    expect(statusMark({ status: "working", waitingForResult: false })?.label).toBe("The agent is working in this conversation");
  });
  it("shows nothing for a conversation that never pushed", () => {
    expect(remoteMark({ pushed: false, pullRequest: null })).toBeNull();
  });
  it("shows a push that has no pull request yet", () => {
    expect(remoteMark({ pushed: true, pullRequest: null })).toMatchObject({ kind: "pushed", url: null });
  });
  it("shows the pull request rather than the push, with its number and state", () => {
    const url = "https://github.com/catervas/site/pull/7";
    expect(remoteMark({ pushed: true, pullRequest: { url, number: 7, state: "draft" } })).toEqual({
      kind: "draft",
      label: "Pull request #7: a draft, not yet ready for review",
      url,
    });
    expect(remoteMark({ pushed: true, pullRequest: { url, number: 7, state: "open" } })?.kind).toBe("open");
    // Several: the state that most needs the person, and the newest pull request in that state.
    const several = [{ url: `${url}1`, number: 71, state: "open" as const }, { url: `${url}2`, number: 72, state: "open" as const }, { url: `${url}3`, number: 73, state: "merged" as const }];
    expect(remoteMark({ pushed: true, pullRequest: several[2]!, pullRequests: several })).toEqual({ kind: "open", url: `${url}2`, label: "3 pull requests: #71 open, #72 open, #73 merged" });
    expect(remoteMark({ pushed: true, pullRequest: { url, number: 7, state: "merged" } })?.label).toBe("Pull request #7: merged");
  });

  it("never calls a pull request open that Catervas cannot see", () => {
    const url = "https://github.com/catervas/site/pull/";
    const pull = { url: `${url}5`, number: 5, state: "open" as const, unseen: true as const };
    expect(remoteMark({ pushed: true, pullRequest: pull })).toEqual({ kind: "unseen", label: "Pull request #5: Catervas cannot see it", url: `${url}5` });
    const seen = { url: `${url}6`, number: 6, state: "open" as const };
    expect(remoteMark({ pushed: true, pullRequest: seen, pullRequests: [pull, seen] })).toEqual({ kind: "open", label: "2 pull requests: #5 Catervas cannot see it, #6 open", url: `${url}6` });
  });
});
