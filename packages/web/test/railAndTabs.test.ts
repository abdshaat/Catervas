import { describe, expect, it } from "vitest";
import { addedTabsFrom, ALL_TABS, MAIN_TABS, tabRow } from "../src/tabRow";

describe("the tabs of a workspace's page", () => {
  const offered = ["overview", "list", "board", "jobs", "goal", "pages", "context"] as const;

  it("shows only Overview, Board and Pages at first, and the rest behind +", () => {
    const { row, extra, visiting } = tabRow(offered, [], "overview");
    expect(row).toEqual(["overview", "board", "pages"]);
    expect(extra).toEqual(["list", "jobs", "goal", "context"]);
    expect(visiting).toBeNull();
  });

  it("adds a tab the person chose to the row, in its usual place", () => {
    expect(tabRow(offered, ["jobs", "list"], "overview").row).toEqual(["overview", "list", "board", "jobs", "pages"]);
  });

  it("shows a tab opened from elsewhere while it is open, without adding it", () => {
    const { row, extra, visiting } = tabRow(offered, [], "jobs");
    expect(row).toContain("jobs");
    expect(extra).toContain("jobs");
    expect(visiting).toBe("jobs");
  });

  it("leaves out a tab this Catervas does not offer, even one the person added", () => {
    expect(tabRow(["overview", "board", "pages"], ["jobs"], "overview").row).toEqual(MAIN_TABS);
  });

  it("reads back only tabs that exist and are not already main", () => {
    expect(addedTabsFrom('["jobs","board","gone","jobs"]', ALL_TABS)).toEqual(["jobs"]);
    // The Calendar left on 29 November 2026, and the Email tab on 13 December 2026; a browser that added them keeps the rest.
    expect(addedTabsFrom('["calendar","email","list"]', ALL_TABS)).toEqual(["list"]);
    // Visibility left on 13 December 2026; a browser that added its tab keeps the rest.
    expect(addedTabsFrom('["visibility","jobs"]', ALL_TABS)).toEqual(["jobs"]);
    // Spreadsheets and whiteboards left in December 2026; a browser that added their tabs keeps the rest.
    expect(addedTabsFrom('["files","whiteboards","items","jobs"]', ALL_TABS)).toEqual(["jobs"]);
    expect(addedTabsFrom("{}", ALL_TABS)).toEqual([]);
    expect(addedTabsFrom(null, ALL_TABS)).toEqual([]);
  });
});
