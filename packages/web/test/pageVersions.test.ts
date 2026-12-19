import { describe, expect, it } from "vitest";
import {
  changedInside,
  changedLine,
  changedPages,
  deletedByWords,
  deletedRoots,
  deletedWhere,
  deletedWords,
  earlierBand,
  joinNames,
  matchDeleted,
  offersSeenVersion,
  restoredWords,
  rowLabel,
  when,
} from "../src/pageVersions";
import type { WorkspaceItemSummary } from "../src/workspaceItems";

const page = (id: string, parentId: string | null = null, changed = false): WorkspaceItemSummary => ({
  id,
  kind: "page",
  name: id,
  folderId: null,
  parentId,
  emoji: null,
  position: 0,
  createdAt: 0,
  updatedAt: 0,
  updatedBy: null,
  ...(changed && { changed: { seenVersion: 1, by: ["ada"], versions: { from: 2, to: 2 }, filed: [] } }),
});

const at = (y: number, m: number, d: number, h: number, min: number) => new Date(y, m - 1, d, h, min).getTime();

describe("when something was done", () => {
  const now = at(2026, 11, 18, 12, 0);
  it("says just now, today, yesterday, or the day", () => {
    expect(when(now - 10_000, now)).toBe("just now");
    expect(when(at(2026, 11, 18, 9, 5), now)).toBe("today at 09:05");
    expect(when(at(2026, 11, 17, 18, 20), now)).toBe("yesterday at 18:20");
    expect(when(at(2026, 11, 12, 18, 20), now)).toBe("12 Nov at 18:20");
    expect(when(at(2025, 11, 12, 18, 20), now)).toBe("12 Nov 2025 at 18:20");
  });
});

describe("the words of versions", () => {
  const now = at(2026, 11, 18, 12, 0);
  it("says which earlier version is shown, and who made it", () => {
    expect(earlierBand({ number: 11, madeBy: null, madeAt: at(2026, 11, 17, 18, 20) }, now)).toBe(
      "Version 11, made by you yesterday at 18:20. This is an earlier version, so it can't be changed here.",
    );
    expect(earlierBand({ number: 3, madeBy: "Cy", madeAt: at(2026, 11, 18, 9, 5) }, now)).toBe(
      "Version 3, made by Cy today at 09:05. This is an earlier version, so it can't be changed here.",
    );
  });

  it("says what a restore made and kept", () => {
    expect(restoredWords(11, 15)).toBe("Version 11 was restored as version 15. Versions 12 to 14 are kept.");
    expect(restoredWords(13, 15)).toBe("Version 13 was restored as version 15. Version 14 is kept.");
    expect(restoredWords(12, 15)).toBe("Version 12 was restored as version 15. Versions 13 and 14 are kept.");
    expect(restoredWords(14, 15)).toBe("Version 14 was restored as version 15.");
  });

  it("joins names as a sentence does", () => {
    expect(joinNames(["A"])).toBe("A");
    expect(joinNames(["A", "B"])).toBe("A and B");
    expect(joinNames(["A", "B", "C"])).toBe("A, B and C");
  });
});

describe("the line on a page someone else changed", () => {
  it("names who changed it and the versions", () => {
    const change = { seenVersion: 11, by: ["Ada", "Cy"], versions: { from: 12, to: 14 }, filed: [] };
    expect(changedLine(change)).toBe("Changed since you last looked, by Ada and Cy (versions 12 to 14)");
    expect(offersSeenVersion(change)).toBe(true);
    expect(changedLine({ seenVersion: 1, by: ["ada"], versions: { from: 2, to: 2 }, filed: [] })).toBe("Changed since you last looked, by ada (version 2)");
  });

  it("says in words when pages were only put inside, and offers no version", () => {
    const change = { seenVersion: 4, by: [], versions: null, filed: [{ by: "Cy", added: 2, removed: 0 }] };
    expect(changedLine(change)).toBe("Cy put 2 pages inside this one");
    expect(offersSeenVersion(change)).toBe(false);
    expect(changedLine({ seenVersion: 4, by: [], versions: null, filed: [{ by: "ada", added: 1, removed: 1 }] })).toBe(
      "ada put a page inside this one and took a page out of it",
    );
  });

  it("does not offer a version the owner never saw", () => {
    expect(offersSeenVersion({ seenVersion: 0, by: ["ada"], versions: { from: 1, to: 1 }, filed: [] })).toBe(false);
  });
});

describe("the marks in the sidebar", () => {
  const items = [page("top"), page("middle", "top"), page("leaf", "middle", true), page("alone", null, true), page("plain")];
  it("counts the changed pages for the heading", () => {
    expect(changedPages(items).map((each) => each.id)).toEqual(["leaf", "alone"]);
  });

  it("rings a parent with a changed page anywhere inside it", () => {
    expect(changedInside(items, "top")).toBe(true);
    expect(changedInside(items, "middle")).toBe(true);
    expect(changedInside(items, "leaf")).toBe(false);
    expect(changedInside(items, "plain")).toBe(false);
  });

  it("tells a screen reader what the mark means", () => {
    expect(rowLabel("Columns", true, false)).toBe("Columns, changed since you last looked");
    expect(rowLabel("Cloud plan", false, true)).toBe("Cloud plan, something inside changed");
    expect(rowLabel("Plain", false, false)).toBe("Plain");
  });
});

describe("the words of deleting", () => {
  it("always gives the count", () => {
    expect(deletedWords(["Cloud plan"], 2)).toBe("‘Cloud plan’ and the 2 pages inside it were deleted.");
    expect(deletedWords(["Cloud plan"], 1)).toBe("‘Cloud plan’ and the page inside it were deleted.");
    expect(deletedWords(["Cloud plan"], 0)).toBe("‘Cloud plan’ was deleted.");
    expect(deletedWords(["A", "B"], 3)).toBe("2 pages and the 3 pages inside them were deleted.");
  });

  it("says where a deleted page was, how many were inside, and who deleted it", () => {
    expect(deletedWhere({ wasInside: { id: "b", name: "Board" }, pagesInside: 2 }, "Catervas")).toBe("Was inside Board · 2 pages inside");
    expect(deletedWhere({ wasInside: null, pagesInside: 0 }, "Catervas")).toBe("Was at the top level of Catervas");
    const now = at(2026, 11, 18, 12, 0);
    expect(deletedByWords({ deletedBy: null, deletedAt: now - 1000 }, now)).toBe("Deleted by you just now");
    expect(deletedByWords({ deletedBy: "ada", deletedAt: at(2026, 11, 17, 18, 20) }, now)).toBe("Deleted by ada yesterday at 18:20");
  });

  it("lists only the pages deleted, newest first, and marks the list when one is new", () => {
    const row = (id: string, rootId: string, deletedAt: number, isNew = false) => ({
      id,
      name: id,
      emoji: null,
      rootId,
      wasInside: null,
      pagesInside: 0,
      deletedBy: "ada",
      deletedAt,
      isNew,
    });
    const { rows, anyNew } = deletedRoots([row("a", "a", 1), row("inner", "a", 1), row("b", "b", 2, true)]);
    expect(rows.map((each) => each.id)).toEqual(["b", "a"]);
    expect(anyNew).toBe(true);
    expect(deletedRoots([row("a", "a", 1)]).anyNew).toBe(false);
  });

  it("finds deleted pages by every word of their name or of the page they were inside", () => {
    const row = (name: string, inside: string | null) => ({
      id: name,
      name,
      emoji: null,
      rootId: name,
      wasInside: inside === null ? null : { id: inside, name: inside },
      pagesInside: 0,
      deletedBy: "ada",
      deletedAt: 1,
      isNew: false,
    });
    const rows = [row("Launch notes", "Roadmap"), row("Old pricing", null), row("Design review", "Launch")];
    expect(matchDeleted(rows, "  ").map((each) => each.name)).toEqual(["Launch notes", "Old pricing", "Design review"]);
    expect(matchDeleted(rows, "launch").map((each) => each.name)).toEqual(["Launch notes", "Design review"]);
    expect(matchDeleted(rows, "NOTES road").map((each) => each.name)).toEqual(["Launch notes"]);
    expect(matchDeleted(rows, "nothing")).toEqual([]);
  });
});
