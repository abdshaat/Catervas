import { describe, expect, it } from "vitest";
import { addedTabsFrom, ALL_TABS, MAIN_TABS, tabRow } from "../src/tabRow";

describe("the tabs of a workspace's page", () => {
  const offered = ["overview", "settled", "jobs", "goal", "artifacts", "context"] as const;

  it("shows only Overview, Settled and Artifacts at first, and the rest behind +", () => {
    const { row, extra, visiting } = tabRow(offered, [], "overview");
    expect(row).toEqual(["overview", "settled", "artifacts"]);
    expect(extra).toEqual(["jobs", "goal", "context"]);
    expect(visiting).toBeNull();
  });

  it("adds a tab the person chose to the row, in its usual place", () => {
    expect(tabRow(offered, ["jobs", "goal"], "overview").row).toEqual(["overview", "settled", "jobs", "goal", "artifacts"]);
  });

  it("shows a tab opened from elsewhere while it is open, without adding it", () => {
    const { row, extra, visiting } = tabRow(offered, [], "jobs");
    expect(row).toContain("jobs");
    expect(extra).toContain("jobs");
    expect(visiting).toBe("jobs");
  });

  it("leaves out a tab this Catervas does not offer, even one the person added", () => {
    expect(tabRow(["overview", "settled", "artifacts"], ["jobs"], "overview").row).toEqual(MAIN_TABS);
  });

  it("reads back only tabs that exist and are not already main", () => {
    expect(addedTabsFrom('["jobs","settled","gone","jobs"]', ALL_TABS)).toEqual(["jobs"]);
    // The Calendar left on 29 November 2026, and the Email tab on 13 December 2026; a browser that added them keeps the rest.
    expect(addedTabsFrom('["calendar","email","goal"]', ALL_TABS)).toEqual(["goal"]);
    // The board and its List left with threads on 19 December 2026; a browser that added them keeps the rest.
    expect(addedTabsFrom('["board","list","jobs"]', ALL_TABS)).toEqual(["jobs"]);
    // Visibility left on 13 December 2026; a browser that added its tab keeps the rest.
    expect(addedTabsFrom('["visibility","jobs"]', ALL_TABS)).toEqual(["jobs"]);
    // Spreadsheets and whiteboards left in December 2026; a browser that added their tabs keeps the rest.
    expect(addedTabsFrom('["files","whiteboards","items","jobs"]', ALL_TABS)).toEqual(["jobs"]);
    // Pages and the Design System became the Artifacts place on 19 December 2026, which is a main tab: a browser that
    // saved them keeps the rest.
    expect(addedTabsFrom('["pages","design-system","goal"]', ALL_TABS)).toEqual(["goal"]);
    expect(addedTabsFrom("{}", ALL_TABS)).toEqual([]);
    expect(addedTabsFrom(null, ALL_TABS)).toEqual([]);
  });
});
