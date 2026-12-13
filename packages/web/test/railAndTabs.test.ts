import { describe, expect, it } from "vitest";
import { IN_APPS_AT_FIRST, movePlace, NEW_FOR_MS, newPlaces, railLayoutFrom } from "../src/railApps";
import { addedTabsFrom, ALL_TABS, MAIN_TABS, tabRow } from "../src/tabRow";

describe("the New tag in the Apps menu", () => {
  it("shows the Design System as new for two weeks from the first time this browser shows it", () => {
    const first = newPlaces(null, 1000);
    expect(first.shown).toEqual(["design-system"]);
    expect(newPlaces(first.save, 1000 + NEW_FOR_MS - 1).shown).toEqual(["design-system"]);
    expect(newPlaces(first.save, 1000 + NEW_FOR_MS).shown).toEqual([]);
    // The first time is kept, not moved on by later visits.
    expect(JSON.parse(newPlaces(first.save, 5000).save)).toEqual({ "design-system": 1000 });
    expect(newPlaces("not json", 7).shown).toEqual(["design-system"]);
  });

  it("shows the Design System as new from when a browser that knew an earlier new place first shows it", () => {
    const seen = JSON.stringify({ calendar: 1000 });
    const later = newPlaces(seen, 1000 + NEW_FOR_MS);
    expect(later.shown).toEqual(["design-system"]);
    expect(JSON.parse(later.save)).toEqual({ calendar: 1000, "design-system": 1000 + NEW_FOR_MS });
  });
});

describe("the places on the dark rail and behind Apps", () => {
  it("keeps Board, Schedule, Whiteboards and the Design System behind Apps in a new browser", () => {
    expect(railLayoutFrom(null)).toEqual({ rail: ["pages", "files", "library"], apps: ["board", "jobs", "whiteboards", "design-system"] });
    expect(railLayoutFrom("not json").apps).toEqual(IN_APPS_AT_FIRST);
  });

  it("keeps the order the person chose, and puts a place it never saw where a new browser would", () => {
    const saved = JSON.stringify({ rail: ["jobs", "pages"], apps: ["whiteboards", "board"] });
    // The Design System came after this layout was saved: it goes behind Apps, after the lowest of the places before it.
    expect(railLayoutFrom(saved)).toEqual({ rail: ["jobs", "pages", "files", "library"], apps: ["whiteboards", "board", "design-system"] });
  });

  it("reads a layout saved while Calendar and Email were places without either", () => {
    // The Calendar left on 29 November 2026, and Email on 13 December 2026, when its setup moved to Settings.
    const saved = JSON.stringify({ rail: ["email", "pages"], apps: ["calendar", "board", "jobs"] });
    expect(railLayoutFrom(saved)).toEqual({ rail: ["pages", "files", "library"], apps: ["board", "jobs", "whiteboards", "design-system"] });
    const behindApps = JSON.stringify({ rail: ["pages", "files", "library"], apps: ["board", "email", "jobs", "whiteboards", "design-system"] });
    expect(railLayoutFrom(behindApps)).toEqual(railLayoutFrom(null));
  });

  it("reads a layout saved while Visibility was a place without it", () => {
    // Visibility left Catervas on 13 December 2026, from the rail or from behind Apps.
    const onRail = JSON.stringify({ rail: ["visibility", "pages"], apps: ["board", "jobs"] });
    expect(railLayoutFrom(onRail)).toEqual({ rail: ["pages", "files", "library"], apps: ["board", "jobs", "whiteboards", "design-system"] });
    const behindApps = JSON.stringify({ rail: ["pages", "files", "library"], apps: ["board", "jobs", "whiteboards", "visibility", "design-system"] });
    expect(railLayoutFrom(behindApps)).toEqual(railLayoutFrom(null));
  });

  it("forgets places that no longer exist and counts a place on both sides only once, on the rail", () => {
    const saved = JSON.stringify({ rail: ["gone", "jobs", "jobs"], apps: ["jobs", "board"] });
    const layout = railLayoutFrom(saved);
    expect(layout.rail.filter((each) => each === "jobs")).toHaveLength(1);
    expect(layout.apps).not.toContain("jobs");
    expect([...layout.rail, ...layout.apps]).not.toContain("gone");
  });

  it("moves a place onto the rail before another, or to the end of either side", () => {
    const start = railLayoutFrom(null);
    expect(movePlace(start, "jobs", "rail", "files").rail).toEqual(["pages", "jobs", "files", "library"]);
    expect(movePlace(start, "jobs", "rail").rail).toEqual(["pages", "files", "library", "jobs"]);
    expect(movePlace(start, "jobs", "rail").apps).toEqual(["board", "whiteboards", "design-system"]);
    expect(movePlace(start, "pages", "apps").apps).toEqual([...IN_APPS_AT_FIRST, "pages"]);
    expect(movePlace(start, "whiteboards", "apps", "board").apps).toEqual(["whiteboards", "board", "jobs", "design-system"]);
  });

  it("changes nothing when a place is dropped on itself", () => {
    const start = railLayoutFrom(null);
    expect(movePlace(start, "files", "rail", "files")).toBe(start);
  });
});

describe("the tabs of a workspace's page", () => {
  const offered = ["overview", "list", "board", "jobs", "goal", "pages", "files", "whiteboards", "items"] as const;

  it("shows only Overview, Board, Pages and Sheets and slides at first, and the rest behind +", () => {
    const { row, extra, visiting } = tabRow(offered, [], "overview");
    expect(row).toEqual(["overview", "board", "pages", "files"]);
    expect(extra).toEqual(["list", "jobs", "goal", "whiteboards", "items"]);
    expect(visiting).toBeNull();
  });

  it("adds a tab the person chose to the row, in its usual place", () => {
    expect(tabRow(offered, ["jobs", "list"], "overview").row).toEqual(["overview", "list", "board", "jobs", "pages", "files"]);
  });

  it("shows a tab opened from elsewhere while it is open, without adding it", () => {
    const { row, extra, visiting } = tabRow(offered, [], "jobs");
    expect(row).toContain("jobs");
    expect(extra).toContain("jobs");
    expect(visiting).toBe("jobs");
  });

  it("leaves out a tab this Catervas does not offer, even one the person added", () => {
    expect(tabRow(["overview", "board", "pages", "files"], ["jobs"], "overview").row).toEqual(MAIN_TABS);
  });

  it("reads back only tabs that exist and are not already main", () => {
    expect(addedTabsFrom('["jobs","board","gone","jobs"]', ALL_TABS)).toEqual(["jobs"]);
    // The Calendar left on 29 November 2026, and the Email tab on 13 December 2026; a browser that added them keeps the rest.
    expect(addedTabsFrom('["calendar","email","list"]', ALL_TABS)).toEqual(["list"]);
    // Visibility left on 13 December 2026; a browser that added its tab keeps the rest.
    expect(addedTabsFrom('["visibility","jobs"]', ALL_TABS)).toEqual(["jobs"]);
    expect(addedTabsFrom("{}", ALL_TABS)).toEqual([]);
    expect(addedTabsFrom(null, ALL_TABS)).toEqual([]);
  });
});
