import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { EVERYTHING_OFFERED } from "@catervas/core";
import { sidebarPlaces } from "../src/Sidebar";
import type { WorkspaceItemSummary } from "@catervas/daemon";
import { changedByWords, pagesDashboard, RECENT_COUNT } from "../src/pagesDashboard";
import { placeOf } from "../src/space";

const page = (id: string, name: string, updatedAt: number, more: Partial<WorkspaceItemSummary> = {}): WorkspaceItemSummary =>
  ({ id, kind: "page", name, path: name, createdAt: 0, updatedAt, updatedBy: null, ...more }) as WorkspaceItemSummary;
const agents = new Map([["ag_1", "Rae"]]);
const base = { pins: [], agentNames: agents, myPersonId: "me", query: "", changedBy: "anyone" as const };

// Until 2026-11-23 the Pages place opened the workspace's list of every kind of file, with only names.
describe("the Pages dashboard", () => {
  const items = [
    page("p1", "Plan", 10),
    page("p2", "Design", 30, { path: "Plan/Design", updatedBy: "ag_1" }),
    page("p3", "Notes", 20, { updatedByPerson: { id: "bo", name: "Bo" } }),
    { ...page("s1", "Budget", 40), kind: "spreadsheet" } as unknown as WorkspaceItemSummary,
  ];

  it("lists only pages, newest change first, with who changed each last", () => {
    const view = pagesDashboard(items, base);
    expect(view.all.map((entry) => entry.page.id)).toEqual(["p2", "p3", "p1"]);
    expect(view.all.map((entry) => entry.changedBy)).toEqual(["Rae", "Bo", "You"]);
    expect(view.total).toBe(3);
  });

  it("puts pinned pages first, in the order pinned, and shows the most recent as cards", () => {
    const view = pagesDashboard(items, { ...base, pins: [{ kind: "item", id: "p1" }, { kind: "item", id: "s1" }, { kind: "link", url: "https://x.test/", label: "x" }] });
    expect(view.pinned.map((entry) => entry.page.id)).toEqual(["p1"]);
    expect(view.recent.length).toBeLessThanOrEqual(RECENT_COUNT);
  });

  it("searches names, the pages a page sits inside and who changed it, and narrows to agents or people", () => {
    expect(pagesDashboard(items, { ...base, query: "plan" }).all.map((entry) => entry.page.id)).toEqual(["p2", "p1"]);
    expect(pagesDashboard(items, { ...base, query: "bo" }).all.map((entry) => entry.page.id)).toEqual(["p3"]);
    expect(pagesDashboard(items, { ...base, changedBy: "agents" }).all.map((entry) => entry.page.id)).toEqual(["p2"]);
    expect(pagesDashboard(items, { ...base, changedBy: "people" }).all.map((entry) => entry.page.id)).toEqual(["p3", "p1"]);
    // While searching, the cards would only repeat the list.
    expect(pagesDashboard(items, { ...base, query: "plan", pins: [{ kind: "item", id: "p1" }] }).pinned).toEqual([]);
  });

  it("says You for the person's own change and names an agent no longer listed plainly", () => {
    expect(changedByWords(page("x", "X", 1, { updatedByPerson: { id: "me", name: "Me" } }), agents, "me")).toBe("You");
    expect(changedByWords(page("x", "X", 1, { updatedBy: "ag_gone" }), agents, "me")).toBe("An agent");
  });

  it("belongs to the Pages place on the rail, as the old All files tab did", () => {
    expect(placeOf({ page: "groups", workspaceTab: "pages" })).toBe("pages");
    expect(placeOf({ page: "groups", workspaceTab: "items" })).toBe("pages");
  });
});

// The redesign of 16 December 2026: one sidebar, its places in a fixed order, with the pages as a tree under Pages.
describe("the workspace's sidebar", () => {
  it("lists Home, Waiting on you, Settled, Board, Pages, Schedule and Design System, then the agents", () => {
    expect(sidebarPlaces(EVERYTHING_OFFERED, true, true)).toEqual(["home", "waiting", "settled", "board", "pages", "jobs", "design-system"]);
    const sidebar = readFileSync(new URL("../src/Sidebar.tsx", import.meta.url), "utf8");
    const places = sidebar.indexOf('<ul aria-label="Places"');
    const tree = sidebar.indexOf("<PageTree");
    const agents = sidebar.indexOf('<ul aria-label="Agents"');
    expect(places).toBeGreaterThan(0);
    expect(tree).toBeGreaterThan(places);
    expect(agents).toBeGreaterThan(tree);
  });
});
