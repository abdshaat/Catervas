import { describe, expect, it } from "vitest";
import type { WorkspaceItemSummary } from "@catervas/daemon";
import { pagesDashboard } from "../src/pagesDashboardLogic";
import { pageExcerpt, RECENT_DAYS } from "../src/placeLists";

const DAY = 24 * 60 * 60 * 1000;
const NOW = 100 * DAY;
const page = (id: string, updatedAt: number, more: Partial<WorkspaceItemSummary> = {}): WorkspaceItemSummary =>
  ({ id, kind: "page", name: id, path: id, createdAt: 0, updatedAt, updatedBy: null, ...more }) as WorkspaceItemSummary;
const base = { pins: [], agentNames: new Map([["ag_1", "Rae"]]), myPersonId: "me", query: "", changedBy: "anyone" as const, now: NOW };

// The owner's wish of 22 November: Pages on the rail opens a column of pages only, with All, Mine, Favourites
// (kept as the pins Catervas already has) and Recent.
describe("the lists of the Pages column", () => {
  const items = [
    page("mine-old", NOW - 30 * DAY),
    page("agent-new", NOW - DAY, { updatedBy: "ag_1" }),
    page("bo-new", NOW - 2 * DAY, { updatedByPerson: { id: "bo", name: "Bo" } }),
  ];
  const ids = (list: "all" | "mine" | "pinned" | "recent", pins = base.pins as { kind: "item"; id: string }[]) =>
    pagesDashboard(items, { ...base, pins, list }).all.map((entry) => entry.page.id);

  it("shows every page, the ones the person changed last, the pinned ones and those changed this week", () => {
    expect(ids("all")).toEqual(["agent-new", "bo-new", "mine-old"]);
    expect(ids("mine")).toEqual(["mine-old"]);
    expect(ids("pinned", [{ kind: "item", id: "bo-new" }])).toEqual(["bo-new"]);
    expect(ids("recent")).toEqual(["agent-new", "bo-new"]);
    expect(RECENT_DAYS).toBe(7);
  });

  it("shows a chosen list as one set of cards, without the pinned and recent cards above it", () => {
    const view = pagesDashboard(items, { ...base, pins: [{ kind: "item", id: "bo-new" }], list: "mine" });
    expect(view.pinned).toEqual([]);
    expect(view.recent).toEqual([]);
    expect(view.total).toBe(3);
  });
});

describe("a page's first lines on its card", () => {
  it("keeps the words and leaves out the marks of headings, lists, links, emphasis and inner pages", () => {
    const markdown = [
      "# The plan",
      "",
      "↳ [[Design]]",
      "- [x] Ship **the first** part, see [[Plan/Costs]] and [the site](https://catervas.com)",
      "> A quote with `code` and $E = mc^2$",
      "---",
      "| a | b |",
      "|---|---|",
    ].join("\n");
    expect(pageExcerpt(markdown)).toBe("The plan Ship the first part, see Costs and the site A quote with code and E = mc^2 a b");
  });

  it("leaves out a first heading that only repeats the page's name", () => {
    expect(pageExcerpt("# Launch plan\n\nWe launch in December.", 220, "Launch plan")).toBe("We launch in December.");
    expect(pageExcerpt("# Another title\n\nText", 220, "Launch plan")).toBe("Another title Text");
  });

  it("ends a long page with an ellipsis, and an empty page gives nothing", () => {
    const text = pageExcerpt("word ".repeat(200), 50);
    expect(text.length).toBe(50);
    expect(text.endsWith("…")).toBe(true);
    expect(pageExcerpt("")).toBe("");
  });
});
