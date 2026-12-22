import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { EVERYTHING_OFFERED } from "@catervas/core";
import { sidebarPlaces } from "../src/Sidebar";
import type { WorkspaceItemSummary } from "@catervas/daemon";
import { artifactsDashboard, changedByWords, pagesDashboard, RECENT_COUNT } from "../src/pagesDashboardLogic";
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

  it("belongs to the Artifacts place in the sidebar, as the old Pages place and All files tab did", () => {
    expect(placeOf({ page: "groups", workspaceTab: "artifacts" })).toBe("artifacts");
    expect(placeOf({ page: "groups", workspaceTab: "pages" })).toBe("artifacts");
    expect(placeOf({ page: "groups", workspaceTab: "items" })).toBe("artifacts");
  });
});

// The Artifacts place (19 December 2026): the pages and the design systems of a workspace on one screen.
describe("the Artifacts place", () => {
  const system = (id: string, name: string, updatedAt: number, more: Partial<WorkspaceItemSummary> = {}): WorkspaceItemSummary =>
    ({ id, kind: "design_system", name, path: name, emoji: null, createdAt: 0, updatedAt, updatedBy: null, ...more }) as WorkspaceItemSummary;
  const items = [
    page("p1", "Plan", 10),
    page("p2", "Design notes", 30, { path: "Plan/Design notes", parentId: "p1", updatedBy: "ag_1" }),
    system("dsy_1", "Brand", 50),
    system("dsy_2", "Shop app", 5, { path: "Plan/Shop app", parentId: "p1" }),
    page("p3", "Colours", 40, { path: "Brand/Colours", parentId: "dsy_1" }),
    { ...page("s1", "Budget", 60), kind: "spreadsheet" } as unknown as WorkspaceItemSummary,
  ];
  const options = { pins: [], agentNames: agents, myPersonId: "me", query: "", kind: "all" as const, now: 100 };

  it("lists the pages and the design systems together, newest change first, and nothing of another kind", () => {
    const view = artifactsDashboard(items, options);
    expect(view.all.map((entry) => entry.page.id)).toEqual(["dsy_1", "p3", "p2", "p1", "dsy_2"]);
    expect(view.total).toBe(5);
  });

  it("counts each kind for its chip", () => {
    expect(artifactsDashboard(items, options).counts).toEqual({ all: 5, page: 3, sheet: 0, design_system: 2 });
  });

  it("narrows to the kind of the chip chosen, and keeps the pinned and recent cards of that kind", () => {
    const pages = artifactsDashboard(items, { ...options, kind: "page", pins: [{ kind: "item", id: "dsy_1" }, { kind: "item", id: "p1" }] });
    expect(pages.all.map((entry) => entry.page.id)).toEqual(["p3", "p2", "p1"]);
    expect(pages.pinned.map((entry) => entry.page.id)).toEqual(["p1"]);
    expect(pages.recent.every((entry) => entry.page.kind === "page")).toBe(true);
    const systems = artifactsDashboard(items, { ...options, kind: "design_system" });
    expect(systems.all.map((entry) => entry.page.id)).toEqual(["dsy_1", "dsy_2"]);
    // The counts of the chips stay the counts of every kind.
    expect(systems.counts).toEqual({ all: 5, page: 3, sheet: 0, design_system: 2 });
  });

  it("finds an artifact by its name and by its path, with or without the slashes, and counts what it found", () => {
    const find = (query: string) => artifactsDashboard(items, { ...options, query });
    expect(find("shop").all.map((entry) => entry.page.id)).toEqual(["dsy_2"]);
    // Everything inside Plan, and Plan itself.
    expect(find("plan").all.map((entry) => entry.page.id)).toEqual(["p2", "p1", "dsy_2"]);
    expect(find("brand / colours").all.map((entry) => entry.page.id)).toEqual(["p3"]);
    expect(find("brand colours").all.map((entry) => entry.page.id)).toEqual(["p3"]);
    expect(find("plan").counts).toEqual({ all: 3, page: 2, sheet: 0, design_system: 1 });
    // While searching, the cards would only repeat the list.
    expect(find("plan").pinned).toEqual([]);
    expect(find("plan").recent).toEqual([]);
    expect(find("nothing like it").all).toEqual([]);
  });

  it("never says that the person changed a design system last, which the list does not know", () => {
    const view = artifactsDashboard(items, options);
    expect(view.all.find((entry) => entry.page.id === "dsy_1")!.changedBy).toBe("");
    expect(view.all.find((entry) => entry.page.id === "p2")!.changedBy).toBe("Rae");
    expect(view.all.find((entry) => entry.page.id === "p1")!.changedBy).toBe("You");
  });
});

// The redesign of 16 December 2026: one sidebar, its places in a fixed order. From 19 to 20 December 2026 the pages
// and design systems were a tree under Artifacts; since then (owner) they open only from the Artifacts place.
describe("the workspace's sidebar", () => {
  const sidebar = readFileSync(new URL("../src/Sidebar.tsx", import.meta.url), "utf8");

  it("lists Home, Waiting on you, Settled, Artifacts and Schedule, then the agents", () => {
    expect(sidebarPlaces(EVERYTHING_OFFERED, true, true)).toEqual(["home", "waiting", "settled", "artifacts", "jobs"]);
    const places = sidebar.indexOf('<ul aria-label="Places"');
    const artifacts = sidebar.indexOf('go("artifacts")');
    const agents = sidebar.indexOf('<ul aria-label="Agents"');
    expect(places).toBeGreaterThan(0);
    expect(artifacts).toBeGreaterThan(places);
    expect(agents).toBeGreaterThan(artifacts);
  });

  it("has no arrow and no tree of artifacts under Artifacts", () => {
    expect(sidebar).not.toContain("<PageTree");
    expect(sidebar).not.toContain('aria-label="Artifacts"');
    expect(sidebar).not.toContain("Show the artifacts");
    expect(existsSync(new URL("../src/PageTree.tsx", import.meta.url))).toBe(false);
  });

  it("keeps Artifacts lit while a page, a design system or the Deleted list is open", () => {
    expect(sidebar).toMatch(/const inArtifacts =\s*onTab\("artifacts"\) \|\|\s*onTab\("design-system"\)/);
    expect(sidebar).toContain('page === "deleted" && state.selectedGroupId === group.id');
    expect(sidebar).toContain('page === "item" && state.selectedItem?.groupId === group.id');
  });
});

describe("the Artifacts place", () => {
  const place = readFileSync(new URL("../src/PagesDashboard.tsx", import.meta.url), "utf8");

  it("opens the Deleted list and gives every card and row its menu", () => {
    expect(place).toContain("store.showDeleted(group.id)");
    expect(place.match(/<ItemMenu groupId=\{groupId\} item=\{page\} \/>/g)?.length).toBe(2);
  });
});
