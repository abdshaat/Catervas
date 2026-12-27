import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { AgentEvent, StoredEvent } from "@catervas/core";
import type { AgentView } from "@catervas/daemon";
import { buildTranscript, sameItem, type ChatItem } from "../src/chatLogic.js";
import { replyCheckpoints } from "../src/chatSteps.js";

/** What an agent changes in a file, as a person reads it: on the approval, in the opened step and on the checkpoint. */

const at = (events: AgentEvent[]): StoredEvent[] => events.map((event, index) => ({ seq: index + 1, sessionId: "s1", ts: index * 1000, event }));
const diff = (path: string, oldText: string | null, newText: string, kind?: string) => ({ type: "diff", path, oldText, newText, ...(kind && { _meta: { kind } }) });
const call = (id: string, name = "Write a.txt"): AgentEvent => ({ type: "tool.call", id, name, kind: "edit", input: {} });
const told = (id: string, ...content: unknown[]): AgentEvent => ({ type: "tool.update", id, status: "running", output: { content } });
const ended = (id: string, status: "ok" | "failed" = "ok"): AgentEvent => ({ type: "tool.update", id, status, output: { raw: "The file was updated." } });
const asks = (id: string): AgentEvent => ({ type: "permission.request", id: `p-${id}`, tool: "Write a.txt", toolKind: "edit", toolCallId: id, options: [{ id: "yes", label: "Yes", kind: "allow_once" }] });
const start: AgentEvent[] = [{ type: "message.delta", role: "user", text: "Write it" }, { type: "turn.start" }];
const found = <K extends ChatItem["kind"]>(events: AgentEvent[], kind: K) => buildTranscript(at(events), "s1").items.find((item) => item.kind === kind) as Extract<ChatItem, { kind: K }>;
const logic = () => import("../src/fileChangesLogic.js");

describe("the change of a file in a thread", () => {
  it("comes with the approval that asks for it, and with the step", () => {
    const events = [...start, call("t1"), told("t1", diff("/w/a.txt", null, "one\n")), asks("t1")];
    const expected = [{ path: "/w/a.txt", parts: [{ before: null, after: "one\n" }] }];
    expect(found(events, "permission").changes).toEqual(expected);
    expect(found(events, "tool").changes).toEqual(expected);
  });

  it("comes with the approval of a subagent, whose own steps the main chat leaves out", () => {
    const events: AgentEvent[] = [...start, { ...call("t1"), parent: "agent-1" } as AgentEvent, { ...told("t1", diff("/w/a.txt", null, "one\n")), parent: "agent-1" } as AgentEvent, asks("t1")];
    expect(found(events, "permission").changes).toHaveLength(1);
  });

  it("stays when the last update says only that the step is done, and is the newest one that was told", () => {
    const events = [...start, call("t1"), told("t1", diff("/w/a.txt", "two", "2")), told("t1", diff("/w/a.txt", "one\ntwo", "one\n2"), diff("/w/a.txt", "nine", "9")), ended("t1")];
    expect(found(events, "tool").changes).toEqual([{ path: "/w/a.txt", parts: [{ before: "one\ntwo", after: "one\n2" }, { before: "nine", after: "9" }] }]);
  });

  it("does not make the step look changed each time that the thread is read", () => {
    const events = at([...start, call("t1"), told("t1", diff("/w/a.txt", null, "one\n")), asks("t1")]);
    const [before, after] = [buildTranscript(events, "s1").items, buildTranscript(events, "s1").items];
    expect(before.every((item, index) => sameItem(item, after[index]!))).toBe(true);
  });

  it("shows on the checkpoint, which counts the files and not the steps", () => {
    const { steps } = replyCheckpoints(
      at([...start, call("t1", "Edit a.txt"), told("t1", diff("/w/a.txt", "1", "one")), ended("t1"), call("t2", "Edit a.txt"), told("t2", diff("/w/a.txt", "2", "two")), ended("t2"),
        call("t3", "Editing files"), told("t3", diff("/w/b.txt", "gone\n", "", "delete")), ended("t3")]),
      "s1",
    );
    expect(steps).toHaveLength(1);
    expect(steps[0]).toMatchObject({ title: "Changed 2 files", files: 2 });
    expect(steps[0]!.changes).toEqual([
      { path: "/w/a.txt", parts: [{ before: "1", after: "one" }, { before: "2", after: "two" }] },
      { path: "/w/b.txt", parts: [{ before: "gone\n", after: "" }], deleted: true },
    ]);
  });
});

describe("the lines of a change", () => {
  const said = async (before: string | null, after: string) => {
    const { compareLines } = await logic();
    const { lines, added, removed } = compareLines(before, after);
    return { added, removed, lines: lines.map((line) => `${{ add: "+", remove: "-", same: " ", skip: "~" }[line.kind]}${line.text}`) };
  };

  it("are all added in a new file, and all removed in a deleted one", async () => {
    expect(await said(null, "one\ntwo\n")).toEqual({ added: 2, removed: 0, lines: ["+one", "+two"] });
    expect(await said("one\n\ntwo", "")).toEqual({ added: 0, removed: 3, lines: ["-one", "-", "-two"] });
    expect(await said(null, "")).toEqual({ added: 0, removed: 0, lines: [] });
  });

  it("show three lines around an edit in the middle, and how many are left out", async () => {
    const file = Array.from({ length: 20 }, (_, index) => `line ${index + 1}`);
    expect(await said(file.join("\n"), file.with(9, "ten").join("\n"))).toEqual({
      added: 1,
      removed: 1,
      lines: ["~6", " line 7", " line 8", " line 9", "-line 10", "+ten", " line 11", " line 12", " line 13", "~7"],
    });
  });

  it("find two changes far from each other, and keep what is between them", async () => {
    expect((await said("a\nb\nc\nd\ne", "a\nB\nc\nd\nE\nf")).lines).toEqual([" a", "-b", "+B", " c", " d", "-e", "+E", "+f"]);
  });

  it("of 5,000 lines are ready at once, also when every line differs", async () => {
    const { compareLines } = await logic();
    const file = (word: string) => Array.from({ length: 5000 }, (_, index) => `${word} ${index}`).join("\n");
    const from = performance.now();
    expect(compareLines(file("a"), file("a").replace("a 2500", "b"))).toMatchObject({ added: 1, removed: 1 });
    expect(compareLines(file("a"), file("b"))).toMatchObject({ added: 5000, removed: 5000 });
    expect(performance.now() - from).toBeLessThan(1000);
  });

  it("name the file by its place in the project", async () => {
    const { shownPath } = await logic();
    expect(shownPath("/home/m/agents/ag_1/workspace/src/a b.ts", "/home/m/agents/ag_1/workspace")).toBe("src/a b.ts");
    // An agent in a container sees its project folder there.
    expect(shownPath("/workspace/a.ts", "/home/m/agents/ag_1/workspace")).toBe("a.ts");
    expect(shownPath("a.ts", "/home/m/w")).toBe("a.ts");
    expect(shownPath("/etc/hosts", "/home/m/w")).toBe("/etc/hosts");
  });
});

describe("the view of a change", () => {
  const agent = { id: "ag_1", name: "Baker", workspacePath: "/w" } as AgentView;
  const drawn = async (stage: "asked" | "done" | "not-done", ...content: unknown[]) => {
    const { FileChanges } = await import("../src/FileChanges.js");
    const { changesIn } = await logic();
    return renderToStaticMarkup(createElement(FileChanges, { agent, sessionId: "s1", changes: changesIn({ content })!, stage }));
  };

  it("marks each line with a sign as well as a colour, and offers the written file", async () => {
    const page = await drawn("done", diff("/w/a b.txt", "one", "<b>two</b>"));
    expect(page).toMatch(/data-line="remove"[^>]*><span[^>]*>-<\/span><span[^>]*>one</);
    expect(page).toMatch(/data-line="add"[^>]*><span[^>]*>\+<\/span><span[^>]*>&lt;b&gt;two&lt;\/b&gt;</);
    expect(page).toContain('aria-label="Open a b.txt"');
    expect(page).toContain('aria-label="Download a b.txt"');
  });

  it("offers no file that is not written yet, was not written or is deleted", async () => {
    expect(await drawn("asked", diff("/w/a.txt", "one", "two"))).not.toContain("Open a.txt");
    expect(await drawn("not-done", diff("/w/a.txt", "one", "two"))).not.toContain("Open a.txt");
    const deleted = await drawn("done", diff("/w/a.txt", "one", "", "delete"));
    expect(deleted).toContain("Deleted");
    expect(deleted).not.toContain("Open a.txt");
  });

  it("draws the first lines of a long file, and says how many there are", async () => {
    const page = await drawn("done", diff("/w/a.txt", null, Array.from({ length: 5000 }, (_, index) => `n${index}`).join("\n")));
    expect(page.match(/data-line="add"/g)!.length).toBeLessThan(100);
    expect(page).toContain("Show all 5,000 lines");
  });
});
