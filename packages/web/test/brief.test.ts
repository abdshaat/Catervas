import { describe, expect, it } from "vitest";
import type { WorkspaceItemSummary, WorkspaceThread } from "@catervas/daemon";
import { todayBrief } from "../src/brief";

const midnight = new Date(2026, 11, 27).getTime();
const now = midnight + 1000;
const page = (name: string, updatedAt: number, createdAt = midnight - 1): WorkspaceItemSummary => ({
  id: name, name, kind: "page", createdAt, updatedAt, updatedBy: null,
});
const thread = (title: string | null, lastActiveAt: number): WorkspaceThread => ({
  agentId: "agent", agentName: "Catervas", sessionId: title ?? "empty", title, lastActiveAt,
  createdAt: midnight - 1, requests: [], otherPullRequests: [], state: { settled: false, reason: "idle" },
});

describe("Brief", () => {
  it("includes local midnight and now, but excludes yesterday and future changes", () => {
    const lines = todayBrief([page("Yesterday", midnight - 1), page("Start", midnight)], [thread("Now", now), thread("Later", now + 1)], now);
    expect(lines.map(line => line.title)).toEqual(["Now", "Start"]);
  });

  it("keeps just the three newest changes across both sources", () => {
    const lines = todayBrief([page("First", midnight), page("Last", now, now)], [thread("Second", now - 2), thread("Third", now - 1)], now);
    expect(lines.map(line => line.title)).toEqual(["Last", "Third", "Second"]);
    expect(lines[0]?.label).toBe("New page");
    expect(lines[1]?.label).toBe("Updated thread");
  });

  it("uses the time a person settled a thread even if the last message was yesterday", () => {
    const settled = { ...thread("Search", midnight - 5), state: { settled: true as const }, settledByPersonAt: now };
    expect(todayBrief([], [settled], now)).toMatchObject([{ title: "Search", label: "Settled" }]);
  });

  it("uses a result from today instead of repeating a thread title, and never quotes an older result", () => {
    const work = thread("Search", now);
    const request = {
      id: "search", agentId: work.agentId, sessionId: work.sessionId, words: "Fix search", code: false,
      state: "settled" as const, result: "Search now finds [pages](https://example.com).\nDetails", pullRequests: [],
      createdAt: midnight - 2, endedAt: now,
    };
    const settled = { ...work, state: { settled: true as const }, requests: [request] };
    expect(todayBrief([], [settled], now)).toMatchObject([{ title: "Search now finds pages.", label: "Settled" }]);
    const old = { ...settled, requests: [{ ...request, endedAt: midnight - 1 }] };
    expect(todayBrief([], [old], now)).toMatchObject([{ title: "Search", label: "Updated thread" }]);
  });

  it("leaves out empty threads, guides and old changes", () => {
    expect(todayBrief([{ ...page("Private", now), guide: true }, page("Plan", midnight - 1)], [thread(null, now), thread("Old", midnight - 1)], now)).toEqual([]);
  });

  it("distinguishes an edit across midnight from a new artifact", () => {
    const sheet = { ...page("Prices", now), kind: "sheet" as const };
    expect(todayBrief([sheet], [], now)).toMatchObject([{ title: "Prices", label: "Updated sheet" }]);
  });

  it("keeps a long title short and on one line", () => {
    const [line] = todayBrief([page("Plan\n" + "🌱".repeat(100), now)], [], now);
    expect(line?.title).toMatch(/^Plan 🌱+…$/u);
    expect([...line!.title].length).toBeLessThanOrEqual(64);
  });
});
