import { describe, expect, it } from "vitest";
import type { ConversationOverview, StoredEvent } from "@catervas/core";
import { withoutGuides } from "../src/ChatPanel.js";
import { mergedOverview, replyCheckpoints, stepWords } from "../src/chatSteps.js";


describe("the steps of the agent's latest reply", () => {
  it("are said in plain words", () => {
    expect(stepWords({ name: "mcp__catervas-workspace__create_page", toolKind: "other" })).toBe("Made a page");
    expect(stepWords({ name: "edit_page", toolKind: "other" })).toBe("Changed a page");
    expect(stepWords({ name: "mcp__notion__notion-create-pages", toolKind: "other" })).toBe("Notion: create pages");
    expect(stepWords({ name: 'Search "Northwind pricing"', toolKind: "fetch" })).toBe('Searched the web for "Northwind pricing"');
    expect(stepWords({ name: "Fetch https://www.example.com/a", toolKind: "fetch" })).toBe("Read a web page on example.com");
    expect(stepWords({ name: "Load skill: sales-follow-up", toolKind: "other" })).toBe("Used the skill sales-follow-up");
    expect(stepWords({ name: "git status && git log", toolKind: "execute" })).toBe("Ran a command");
    expect(stepWords({ name: "Read notes.md", toolKind: "read" })).toBe("Read notes.md");
  });
});

describe("the overview the panel shows", () => {
  const held: StoredEvent[] = [
    { seq: 90, sessionId: "s1", ts: 0, event: { type: "item.changed", groupId: "g", itemId: "page_1", name: "Plan (new name)", kind: "page", made: false } },
    { seq: 91, sessionId: "s2", ts: 0, event: { type: "item.changed", groupId: "g", itemId: "page_9", name: "Elsewhere", kind: "page", made: true } },
  ];
  const fetched: ConversationOverview = {
    outputs: [
      { kind: "item", seq: 10, groupId: "g", itemId: "page_1", name: "Plan", itemKind: "page", made: true },
      { kind: "file", seq: 5, groupId: "g", fileId: "f1", name: "a.pdf", bytes: 1, fileType: "x" },
    ],
    uploads: ["call.png"],
    connectors: ["notion"],
    searches: 2,
    pagesRead: 0,
    skills: [],
  };

  it("is Catervas's over the whole conversation, brought up to date with newer turns held, from this conversation only", () => {
    const merged = mergedOverview(fetched, held, "s1");
    expect(merged.outputs.map((each) => (each.kind === "item" ? [each.itemId, each.name, each.made] : each.kind))).toEqual([
      ["page_1", "Plan (new name)", true],
      "file",
    ]);
    expect(merged).toMatchObject({ uploads: ["call.png"], connectors: ["notion"], searches: 2 });
  });

  it("leaves out the guides of the Context center, which older conversations still name", () => {
    const groups = [{ id: "g", items: [{ id: "page_1", kind: "page", name: "Plan", guide: true }] }] as never;
    expect(withoutGuides(fetched, groups).outputs.map((each) => each.kind)).toEqual(["file"]);
    expect(withoutGuides(fetched, [])).toBe(fetched);
  });

  it("is worked out from the turns held where Catervas gave none", () => {
    expect(mergedOverview(null, held, "s1").outputs).toEqual([expect.objectContaining({ itemId: "page_1", made: false })]);
  });
});

describe("the checkpoints of the latest reply", () => {
  const at = (seq: number, ts: number, event: StoredEvent["event"]): StoredEvent => ({ seq, sessionId: "s1", ts, event });
  const events: StoredEvent[] = [
    at(1, 0, { type: "message.delta", role: "user", text: "First" }),
    at(2, 500, { type: "tool.call", id: "old", name: "Read old.md", kind: "read" }),
    at(3, 1_000, { type: "message.delta", role: "user", text: "Draft the Northwind follow-up\n\nmore words" }),
    at(4, 1_100, { type: "turn.start" }),
    at(5, 2_000, { type: "tool.call", id: "a", name: "Read a.md", kind: "read" }),
    at(6, 3_000, { type: "tool.update", id: "a", status: "ok" }),
    at(7, 4_000, { type: "tool.call", id: "b", name: "Read b.md", kind: "read" }),
    at(8, 9_000, { type: "tool.update", id: "b", status: "ok" }),
    at(9, 10_000, { type: "tool.call", id: "c", name: "mcp__notion__notion-update-page", kind: "other" }),
    at(10, 11_000, { type: "tool.update", id: "c", status: "failed" }),
    at(11, 12_000, { type: "tool.call", id: "d", name: "Edit plan.md", kind: "edit" }),
    at(12, 13_000, { type: "tool.update", id: "d", status: "ok" }),
    at(13, 14_000, { type: "usage", inputTokens: 1, outputTokens: 1, costUsd: 0.25 }),
    at(14, 70_000, { type: "tool.call", id: "e", name: "Web search", kind: "fetch" }),
  ];

  it("tells the reply's steps since the person's last message, alike ones in a row as one, timed from that message", () => {
    const reply = replyCheckpoints(events, "s1");
    expect(reply.task).toBe("Draft the Northwind follow-up");
    expect(reply.steps.map((step) => [step.title, step.at, step.failed, step.files])).toEqual([
      ["Read 2 files", "0:08", false, undefined],
      ["Notion: update page", "0:10", true, undefined],
      ["Edit plan.md", "0:12", false, 1],
    ]);
    expect(reply.steps[1]!.mark).toEqual({ connector: "notion" });
    expect(reply).toMatchObject({ running: true, activity: "Searching the web", cost: "$0.25" });
  });

  it("keeps a message sent into the agent's work inside the reply it arrived in", () => {
    const steered = [...events.slice(0, 8), at(9, 9_500, { type: "message.delta", role: "user", text: "skip the rest", steer: true }), ...events.slice(8)];
    const reply = replyCheckpoints(steered, "s1");
    expect(reply.task).toBe("Draft the Northwind follow-up");
    expect(reply.steps[0]).toMatchObject({ title: "Read 2 files" });
    expect(reply).toMatchObject({ running: true });
  });

  it("marks a step left running when the reply ended as one that did not succeed", () => {
    const reply = replyCheckpoints([...events, at(15, 80_000, { type: "turn.end", reason: "done" })], "s1");
    expect(reply.steps.at(-1)).toMatchObject({ title: "Searched the web", failed: true, at: "1:09" });
    expect(reply).toMatchObject({ running: false, activity: null });
  });
});
