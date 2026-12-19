import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { subagentGroups, type Subagent } from "../src/subagents.js";

const read = (file: string) => readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");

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
// finished (card kcard_ca0d0e6ec4, mockup "Proposal: Subagents split into Working and Finished").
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

  it("hides an empty group, folds Finished while a subagent works, and opens it when the last one ends", () => {
    const rows = read("SubagentThread.tsx");
    const part = rows.slice(rows.indexOf("export function SubagentRows"), rows.indexOf("function SubagentGroup"));
    expect(part).toMatch(/\{busy && \(\s*<SubagentGroup title="Working"/);
    expect(part).toMatch(/\{finished\.length > 0 && \(\s*<SubagentGroup title="Finished"[^>]*open=\{finishedOpen\}/);
    expect(part).toMatch(/useState\(!busy\)/);
    expect(part).toMatch(/useEffect\(\(\) => setFinishedOpen\(!busy\), \[busy\]\)/);
  });

  it("drops the working count from the part's title, because the Working group shows it", () => {
    expect(read("ChatPanel.tsx")).toContain("<Section title={`Subagents · ${subagents.length}`}>");
  });
});
