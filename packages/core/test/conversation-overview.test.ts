import { describe, expect, it } from "vitest";
import { conversationOverview, type AgentEvent } from "../src/index.js";

const numbered = (events: AgentEvent[]) => events.map((event, at) => ({ seq: at + 1, event }));

/** The steps of code work that Catervas can see by itself (user test, 29 December 2026). */
it.each([
  [["git worktree add ../shop-2 -b dark-mode", "pnpm test"], [], { branch: true, tests: "ran" }],
  [["git -C shop switch -c dark-mode", "node --test"], ["node --test"], { branch: true, tests: "failed" }],
  [["cd shop && npm run test:unit -- --watch=false"], [], { tests: "ran" }],
  [["ls test", "git checkout main", "cat pytest.ini", "echo npm-test"], [], undefined],
  [["git checkout -b dark-mode"], ["git checkout -b dark-mode"], undefined],
] as const)("sees the branch and the tests in the commands of a conversation: %j", (commands, failed, work) => {
  const events = commands.flatMap((name, at): { seq: number; event: AgentEvent }[] => [
    { seq: at * 2 + 1, event: { type: "tool.call", id: `c${at}`, name, kind: "execute" } },
    { seq: at * 2 + 2, event: { type: "tool.update", id: `c${at}`, status: (failed as readonly string[]).includes(name) ? "failed" : "ok" } },
  ]);
  expect((conversationOverview(events) as { work?: unknown }).work).toEqual(work);
});

describe("what a conversation made and used", () => {
  it("lists everything made or changed newest first, each once, made if it was ever made", () => {
    const overview = conversationOverview(
      numbered([
        { type: "item.changed", groupId: "g", itemId: "page_1", name: "Notes", kind: "page", made: true },
        { type: "file.given", groupId: "g", fileId: "file_1", name: "offer.docx", bytes: 10, fileType: "x", note: null },
        { type: "item.changed", groupId: "g", itemId: "sht_1", name: "Prices", kind: "spreadsheet", made: false },
        { type: "item.changed", groupId: "g", itemId: "page_1", name: "Launch notes", kind: "page", made: false },
      ]),
    );
    expect(overview.outputs.map((each) => (each.kind === "item" ? [each.itemId, each.name, each.made] : each.kind))).toEqual([
      ["page_1", "Launch notes", true],
      ["sht_1", "Prices", false],
      "file",
    ]);
  });

  it("counts searches, pages read, skills and outside connectors by the names calls ended with, leaving out failed ones", () => {
    const overview = conversationOverview(
      numbered([
        { type: "tool.call", id: "a", name: "Web search", kind: "fetch" },
        { type: "tool.update", id: "a", status: "running", name: 'Search "Northwind pricing"' },
        { type: "tool.update", id: "a", status: "ok" },
        { type: "tool.call", id: "b", name: "Fetch https://example.com", kind: "fetch" },
        { type: "tool.update", id: "b", status: "ok" },
        { type: "tool.call", id: "c", name: "Load skill", kind: "other" },
        { type: "tool.update", id: "c", status: "running", name: "Load skill: sales-follow-up" },
        { type: "tool.call", id: "d", name: "mcp__slack__slack_search", kind: "other" },
        { type: "tool.update", id: "d", status: "ok" },
        { type: "tool.call", id: "e", name: "mcp__catervas-workspace__read_page", kind: "other" },
        { type: "tool.call", id: "f", name: "mcp__linear__create_issue", kind: "other" },
        { type: "tool.update", id: "f", status: "failed" },
      ]),
    );
    expect(overview).toMatchObject({ searches: 1, pagesRead: 1, skills: ["sales-follow-up"], connectors: ["slack"] });
  });

  it("names the files the person attached, from the note under their messages", () => {
    const note = "Look at these\n\nThe person attached these files to the message. Read them before you answer:\n- call.png (46 KB): /w/attachments/1/call.png\n- notes.pdf (1 MB): /w/attachments/2/notes.pdf";
    const overview = conversationOverview(
      numbered([
        { type: "message.delta", role: "user", text: note.slice(0, 20) },
        { type: "message.delta", role: "user", text: note.slice(20) },
        { type: "turn.start" },
      ]),
    );
    expect(overview.uploads).toEqual(["call.png", "notes.pdf"]);
  });
});
