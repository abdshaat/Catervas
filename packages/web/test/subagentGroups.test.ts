import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SubagentRows } from "../src/SubagentThread";
import { describe, expect, it } from "vitest";
import { subagentGroups, type Subagent } from "../src/subagents.js";

const sub = (letter: string, state: Subagent["state"], started: number, ended: number | null = null): Subagent => ({
  id: `call-${letter}`,
  name: `Task ${letter}`,
  kind: null,
  instructions: null,
  background: false,
  state,
  steps: 1,
  latest: null,
  started,
  ended,
  result: null,
  reported: true,
  letter,
  model: null,
  effort: null,
});

// The owner asked on 19 December 2026 for the Progress panel's subagents in two parts: those at work, then those that
// finished (mockup "Proposal: Subagents split into Working and Finished").
describe("subagents in two groups", () => {
  it("lists the working ones in the order they started, and the finished ones newest end first", () => {
    const { working, finished } = subagentGroups([
      sub("A", "done", 1, 50),
      sub("B", "working", 2),
      sub("C", "failed", 3, 40),
      sub("D", "working", 4),
      sub("E", "stopped", 5, 60),
    ]);
    expect(working.map((each) => each.letter)).toEqual(["B", "D"]);
    expect(finished.map((each) => each.letter)).toEqual(["E", "A", "C"]);
  });

  it("files a finished subagent with no seen end by when it started", () => {
    const { finished } = subagentGroups([sub("A", "done", 10, null), sub("B", "done", 1, 5)]);
    expect(finished.map((each) => each.letter)).toEqual(["A", "B"]);
  });

  it("shows finished tasks by default only when no subagent works", () => {
    const show = (...subagents: Subagent[]) =>
      renderToStaticMarkup(createElement(SubagentRows, { subagents, openId: null, onOpen: () => {}, agentName: "Alex" }));
    const done = sub("A", "done", 1, 10);
    const busy = sub("B", "working", 2);
    const mixed = show(done, busy);
    expect(mixed).toContain("Task B");
    expect(mixed).toContain("Finished · 1");
    expect(mixed).toContain('aria-expanded="false"');
    expect(mixed).not.toContain("Task A");
    expect(show(done)).toContain("Task A");
    expect(show(busy)).not.toContain("Finished");
  });
});
