import { describe, expect, it } from "vitest";
import type { UsageThread } from "@catervas/daemon";
import { costWords, dayWords, kindRows, modelName, percentWords, periodWords, stateWords, threadName, tokenWords } from "../src/usageLogic";

describe("the numbers of Usage", () => {
  it("writes tokens in millions and thousands", () => {
    expect([0, 940, 1200, 286_000, 999_960, 1_100_000, 455_300_000, 14_248_000_000].map(tokenWords)).toEqual(["0", "940", "1.2 k", "286 k", "1.0 M", "1.1 M", "455.3 M", "14,248 M"]);
  });
  it("writes a share, and never 0% for something that is there", () => {
    expect([percentWords(47, 100), percentWords(1, 500), percentWords(0, 500), percentWords(0, 0), percentWords(969, 1000, 1), percentWords(1, 5000, 1)]).toEqual(["47%", "<1%", "0%", "0%", "96.9%", "<0.1%"]);
  });
  it("writes the cost as an estimate", () => {
    expect([costWords(380.4), costWords(4.126), costWords(0.004), costWords(1234.4)]).toEqual(["About $380", "About $4.13", "Under $0.01", "About $1,234"]);
  });
  it("names the period and the day", () => {
    expect([periodWords(1), periodWords(7), periodWords(0)]).toEqual(["today", "last 7 days", "all time"]);
    expect(dayWords("2026-12-24", "en-GB")).toBe("24 December 2026");
  });
  it("names a model without its maker", () => {
    expect([modelName("claude-opus-5-5"), modelName("gpt-6"), modelName(null)]).toEqual(["Opus 5.5", "gpt-6", null]);
  });
});

it("puts shell commands and file edits together as coding, the largest kind first", () => {
  const rows = kindRows([{ kind: "reasoning", tokens: 50 }, { kind: "shell", tokens: 40 }, { kind: "edits", tokens: 20 }, { kind: "summaries", tokens: 5 }]);
  expect(rows.map((row) => [row.name, row.tokens])).toEqual([["Coding", 60], ["Reasoning", 50], ["Summaries", 5]]);
  expect(rows[0]!.parts.map((part) => [part.name, part.tokens])).toEqual([["Shell commands", 40], ["File edits", 20]]);
  expect(kindRows([])).toEqual([]);
});

describe("a thread in the list", () => {
  const thread = (change: Partial<UsageThread> = {}): UsageThread => ({
    agentId: "ag_1", agentName: "Writer", sessionId: "ses_1", title: "Booking form", tokens: 1, requests: 1, model: null, program: "Claude Code", working: false, settled: true, job: null, lastActiveAt: 0, ...change,
  });
  it("has its title, or says why it has none", () => {
    expect([threadName(thread()), threadName(thread({ title: " " })), threadName(thread({ title: null, sessionId: null }))]).toEqual(["Booking form", "New thread", "Deleted threads and terminal use"]);
  });
  it("says what it does now", () => {
    const now = 5 * 60_000;
    expect([thread({ working: true }), thread(), thread({ settled: false }), thread({ job: "Weekly check" }), thread({ sessionId: null, lastActiveAt: null })].map((each) => stateWords(each, now))).toEqual([
      "Works now", "Settled · 5 min ago", "Open · 5 min ago", "Job · 5 min ago", null,
    ]);
  });
});
