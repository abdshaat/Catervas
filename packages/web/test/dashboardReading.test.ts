import type { StoredEvent } from "@catervas/core";
import { describe, expect, it } from "vitest";
import { askedGiven, changedNames, changesOf, clockWords, countLines, readGiven, readStep, tookWords, withEnds } from "../src/dashboard/reading";
import { nowLine, stepLine } from "../src/phoneSteps";

const at = (seq: number, event: object, ts = seq * 1_000) => ({ seq, sessionId: "ses_1", ts, event }) as StoredEvent;

describe("the end of a turn", () => {
  const events = [
    at(1, { type: "turn.start" }),
    at(2, { type: "tool.call", id: "a", name: "Edit src/a.ts", kind: "edit" }),
    at(3, { type: "tool.call", id: "b", name: "Edit src/b.ts", kind: "edit" }),
    at(4, { type: "message.delta", role: "assistant", text: "Done." }),
    at(65, { type: "turn.end", reason: "done" }),
  ];
  const items = [
    { kind: "tool", key: 2, name: "Edit src/a.ts", status: "ok" },
    { kind: "tool", key: 3, name: "Edit src/b.ts", status: "failed" },
    { kind: "assistant", key: 4, text: "Done.\n" },
    { kind: "user", key: 70, text: "Thanks" },
  ] as never[];

  it("holds the reply to copy, the time, and only the changes that worked", () => {
    const shown = withEnds(items, events, items);
    expect(shown.map((each) => each.key)).toEqual([2, 3, 4, 65, 70]);
    expect(shown[3]).toEqual({ kind: "end", key: 65, reply: "Done.", at: 65_000, took: 64_000, changes: [{ seq: 2, name: "Edit src/a.ts" }] });
  });

  it("does not show for a turn that said and changed nothing, or that still goes", () => {
    expect(withEnds([], [at(1, { type: "turn.start" }), at(2, { type: "turn.end", reason: "cancelled" })], [])).toEqual([]);
    expect(withEnds([], events.slice(0, 4), items)).toEqual([]);
  });

  it("says times in few words", () => {
    expect([300, 42_000, 60_000, 102_000, 3_900_000].map(tookWords)).toEqual(["1 s", "42 s", "1 min", "1 min 42 s", "1 h 5 min"]);
    const now = new Date(2026, 11, 27, 12, 0).getTime();
    expect(clockWords(new Date(2026, 11, 27, 9, 5).getTime(), now)).toBe("09:05");
    expect(clockWords(new Date(2026, 11, 3, 14, 5).getTime(), now)).toBe("3 Dec, 14:05");
    expect(changedNames(["Edit src/a.ts", "Write `b.md`", "Edit src/a.ts"])).toEqual(["src/a.ts", "b.md"]);
  });
});

describe("what a person sees of a step before they allow it", () => {
  it("is the command, the change, and every other field, so that nothing is hidden", () => {
    expect(readGiven({ command: "pnpm test", timeout: 5, description: "Test it" })).toEqual({ command: "pnpm test", changes: [], others: [["timeout", "5"], ["description", "Test it"]] });
    expect(readGiven({ file_path: "a.md", old_string: "x", new_string: "y", replace_all: true })).toEqual({ command: null, changes: [{ path: "a.md", parts: [{ before: "x", after: "y" }] }], others: [["replace_all", "true"]] });
    expect(readGiven({ file_path: "a.md", content: "all" }).changes).toEqual([{ path: "a.md", parts: [{ before: null, after: "all" }] }]);
    expect(readGiven({ command: ["rm", "-r", "x"] }).command).toBe("rm -r x");
    expect(readGiven({ command: { odd: 1 } }).others).toHaveLength(1);
  });

  it("is nothing for an approval whose input is cut or has no fields, so that its text shows as it came", () => {
    expect(askedGiven({ input: '{"command":"ls"}', inputCut: true }, "ag_1")).toBeNull();
    expect(askedGiven({ input: '{"command":"l' }, "ag_1")).toBeNull();
    expect(askedGiven({ input: "{}" }, "ag_1")).toBeNull();
    expect(askedGiven({}, "ag_1")).toBeNull();
    expect(askedGiven({ input: '{"command":"ls"}' }, "ag_1")?.command).toBe("ls");
  });

  it("names a changed file by its place in the project", () => {
    const step = { input: { file_path: "/home/sam/.catervas/agents/ag_1/workspace/src/a.ts", old_string: "one\ntwo\n", new_string: "one\nthree\nfour\n" } };
    expect(readStep(step, "ag_1").changes[0]!.path).toBe("src/a.ts");
    // The project of another agent is outside, and so is a path that leaves its own.
    const outside = "/home/sam/.catervas/agents/ag_2/workspace/.claude/settings.json";
    expect(askedGiven({ input: JSON.stringify({ file_path: outside, content: "{}" }) }, "ag_1")!.changes[0]!.path).toBe(outside);
    const up = "/home/sam/.catervas/agents/ag_1/workspace/../home/.bashrc";
    expect(askedGiven({ input: JSON.stringify({ file_path: up, content: "" }) }, "ag_1")!.changes[0]!.path).toBe(up);
    expect(countLines(changesOf([step], "ag_1"))).toEqual({ added: 2, removed: 1 });
  });

  it("shows what a command printed without the marks around it", () => {
    expect(readStep({ input: { command: "ls" }, output: "```console\na.md\nb.md\n```" }, "ag_1").output).toBe("a.md\nb.md");
    expect(readStep({ input: { command: "true" } }, "ag_1").output).toBeNull();
  });
});

describe("one step in one line", () => {
  it("says what the agent did, and exactly what with", () => {
    expect(stepLine({ name: "cd /home/sam/site && pnpm test", toolKind: "execute" })).toEqual({ icon: "terminal", words: "Ran", exact: "pnpm test" });
    expect(stepLine({ name: "Terminal", toolKind: "execute" })).toEqual({ icon: "terminal", words: "Ran a command", exact: null });
    expect(stepLine({ name: "Read src/a.ts", toolKind: "read" })).toEqual({ icon: "file", words: "Read", exact: "src/a.ts" });
    expect(stepLine({ name: "Write `src/a.ts`", toolKind: "edit" })).toEqual({ icon: "pencil", words: "Wrote", exact: "src/a.ts" });
    expect(stepLine({ name: "Editing files", toolKind: "edit" })).toMatchObject({ words: "Changed", exact: "files" });
    expect(stepLine({ name: 'grep -rn "readFile" src', toolKind: "search" })).toEqual({ icon: "search", words: "Searched", exact: '"readFile" src' });
    expect(stepLine({ name: "mcp__catervas-workspace__create_page", toolKind: "other" })).toEqual({ icon: "copies", words: "Made a page", exact: null });
    expect(stepLine({ name: "mcp__notion__search", toolKind: "other" })).toEqual({ icon: "plug", words: "Notion: search", exact: null });
  });

  it("says what happens when the conversation gets shorter", () => {
    expect(nowLine({ name: "Compact conversation", toolKind: "think" }).words).toBe("Shortening the conversation to make room, which can take some minutes");
  });

  it("says it as it happens", () => {
    expect(nowLine({ name: "pnpm build", toolKind: "execute" })).toMatchObject({ words: "Running", exact: "pnpm build" });
    expect(nowLine({ name: "Edit src/a.ts", toolKind: "edit" })).toMatchObject({ words: "Changing", exact: "src/a.ts" });
    expect(nowLine({ name: "Write src/a.ts", toolKind: "edit" })).toMatchObject({ words: "Writing" });
    expect(nowLine({ name: 'grep "x" src', toolKind: "search" })).toMatchObject({ words: "Searching the files", exact: null });
  });
});
