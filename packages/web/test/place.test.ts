import { describe, expect, it } from "vitest";
import type { GroupView } from "@catervas/daemon";
import { EVERYTHING_OFFERED, type HostOffers } from "@catervas/core";
import { placeAt } from "../src/address";
import { placeOf } from "../src/space";
import { namedOrKept, placeToOpen, readPlace, shownPlace, writePlace, type Whereabouts } from "../src/place";

// A reload opens the place that was open, on every host (decided 21 November 2026), and Home when that place is gone.
const shown = (over: Partial<Whereabouts>): Whereabouts => ({
  page: "home",
  selectedAgentId: null,
  selectedSession: {},
  selectedGroupId: null,
  workspaceTab: "overview",
  selectedItem: null,
  ...over,
});
const group = { id: "grp_1", name: "Research", items: [{ id: "page_1", kind: "page" }] } as unknown as GroupView;
const known = { agents: [{ id: "ag_1" }], groups: [group], offers: EVERYTHING_OFFERED };

/** A stand-in for the browser's storage of one tab. */
function tabStorage() {
  const kept = new Map<string, string>();
  return { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) };
}

describe("a reload opens the place that was open", () => {
  it("opens the same agent's chat, in the same conversation", () => {
    const place = shownPlace(shown({ page: "agents", selectedAgentId: "ag_1", selectedSession: { ag_1: "ses_2" } }));
    expect(place).toEqual({ page: "agents", agentId: "ag_1", sessionId: "ses_2" });
    expect(placeToOpen(place, known)).toEqual({ page: "agents", selectedAgentId: "ag_1" });
  });

  it("opens the same workspace on the same tab", () => {
    const place = shownPlace(shown({ page: "groups", selectedGroupId: "grp_1", workspaceTab: "members" }));
    expect(placeToOpen(place, known)).toEqual({ page: "groups", selectedGroupId: "grp_1", workspaceTab: "members" });
  });

  it("opens the workspace's Home from an old address to the Visibility tab", () => {
    // Visibility left Catervas on 13 December 2026, and its tab with it.
    const named = placeAt("/workspaces/grp_1/visibility");
    expect(named).toEqual({ page: "groups", groupId: "grp_1", tab: "visibility" });
    const opened = placeToOpen(named, known);
    expect(opened).toEqual({ page: "groups", selectedGroupId: "grp_1", workspaceTab: "overview" });
    // The overview tab is the workspace's Home on the rail.
    expect(placeOf({ page: "groups", workspaceTab: opened!.workspaceTab! })).toBe("home");
  });

  it("opens the goal from an address kept when it was on the tab of the team", () => {
    expect(placeToOpen({ page: "groups", groupId: "grp_1", tab: "goal" }, known)).toEqual({ page: "groups", selectedGroupId: "grp_1", workspaceTab: "goal" });
    // One design system is a place of its own, and only on that tab.
    const system = shownPlace(shown({ page: "groups", selectedGroupId: "grp_1", workspaceTab: "design-system", openDesignSystem: "dsy_1" }));
    expect(system).toEqual({ page: "groups", groupId: "grp_1", tab: "design-system", designSystem: "dsy_1" });
    expect(placeToOpen(system, known)).toEqual({ page: "groups", selectedGroupId: "grp_1", workspaceTab: "design-system", openDesignSystem: "dsy_1" });
    expect(shownPlace(shown({ page: "groups", selectedGroupId: "grp_1", workspaceTab: "board", openDesignSystem: "dsy_1" }))).toEqual({ page: "groups", groupId: "grp_1", tab: "board" });
    expect(placeToOpen({ page: "groups", groupId: "grp_1", tab: "team" }, known)).toEqual({ page: "groups", selectedGroupId: "grp_1", workspaceTab: "goal" });
    // Where agents are not offered there is no goal tab, and the workspace opens on its overview.
    const noAgents = { ...known, offers: { ...known.offers, agents: false } };
    expect(placeToOpen({ page: "groups", groupId: "grp_1", tab: "goal" }, noAgents)).toEqual({ page: "groups", selectedGroupId: "grp_1", workspaceTab: "overview" });
  });

  it("opens the same page", () => {
    const item = shownPlace(shown({ page: "item", selectedItem: { groupId: "grp_1", itemId: "page_1" } }));
    expect(placeToOpen(item, known)).toEqual({ page: "item", selectedGroupId: "grp_1", selectedItem: { groupId: "grp_1", itemId: "page_1" } });
  });

  it("opens Artifacts for a tab kept on Files or All files, and the overview for one kept on Whiteboards", () => {
    // Spreadsheets, whiteboards and folders left Catervas in December 2026.
    expect(placeToOpen({ page: "groups", groupId: "grp_1", tab: "files" }, known)).toEqual({ page: "groups", selectedGroupId: "grp_1", workspaceTab: "artifacts" });
    expect(placeToOpen({ page: "groups", groupId: "grp_1", tab: "items" }, known)).toEqual({ page: "groups", selectedGroupId: "grp_1", workspaceTab: "artifacts" });
    expect(placeToOpen({ page: "groups", groupId: "grp_1", tab: "whiteboards" }, known)).toEqual({ page: "groups", selectedGroupId: "grp_1", workspaceTab: "overview" });
  });

  it("opens Artifacts for a place kept for this tab on Pages or on the Design System's library (19 December 2026)", () => {
    expect(placeToOpen({ page: "groups", groupId: "grp_1", tab: "pages" }, known)).toEqual({ page: "groups", selectedGroupId: "grp_1", workspaceTab: "artifacts" });
    expect(placeToOpen({ page: "groups", groupId: "grp_1", tab: "design-system" }, known)).toEqual({ page: "groups", selectedGroupId: "grp_1", workspaceTab: "artifacts", artifactKind: "design_system" });
    expect(placeToOpen({ page: "groups", groupId: "grp_1", tab: "artifacts" }, known)).toEqual({ page: "groups", selectedGroupId: "grp_1", workspaceTab: "artifacts" });
    // A page kept as opened from Pages or the Design System counts as opened from Artifacts.
    for (const from of ["pages", "design-system", "files"]) {
      expect(placeToOpen({ page: "item", groupId: "grp_1", itemId: "page_1", from } as never, known)).toEqual({
        page: "item",
        selectedGroupId: "grp_1",
        selectedItem: { groupId: "grp_1", itemId: "page_1" },
        itemPlace: "artifacts",
      });
    }
    expect(placeToOpen({ page: "deleted", groupId: "grp_1", from: "pages" } as never, known)).toEqual({ page: "deleted", selectedGroupId: "grp_1", itemPlace: "artifacts" });
  });

  it("opens a design system kept as an item for this tab on its own screen", () => {
    const withSystem = { ...known, groups: [{ ...group, items: [{ id: "page_1", kind: "page" }, { id: "dsy_1", kind: "design_system" }] } as unknown as GroupView] };
    expect(placeToOpen({ page: "item", groupId: "grp_1", itemId: "dsy_1" }, withSystem)).toEqual({ page: "groups", selectedGroupId: "grp_1", workspaceTab: "design-system", openDesignSystem: "dsy_1" });
  });

  it("opens a page of its own, such as Waiting on you", () => {
    expect(placeToOpen(shownPlace(shown({ page: "waiting" })), known)).toEqual({ page: "waiting" });
  });
});

describe("a reload opens Home, without an error, when the place is gone", () => {
  it("when the agent was deleted", () => {
    expect(placeToOpen({ page: "agents", agentId: "ag_gone", sessionId: null }, known)).toBeNull();
  });

  it("when the workspace was deleted, or the person was removed from it and no longer sees it", () => {
    expect(placeToOpen({ page: "groups", groupId: "grp_gone", tab: "overview" }, known)).toBeNull();
    expect(placeToOpen({ page: "item", groupId: "grp_gone", itemId: "page_1" }, known)).toBeNull();
  });

  it("when the page was deleted", () => {
    expect(placeToOpen({ page: "item", groupId: "grp_1", itemId: "page_gone" }, known)).toBeNull();
  });

  it("when a whiteboard or a spreadsheet was kept, from before they left Catervas in December 2026", () => {
    const storage = tabStorage();
    storage.setItem("catervas.place", JSON.stringify({ page: "board", boardId: "brd_1" }));
    expect(placeToOpen(readPlace(storage), known)).toBeNull();
    expect(placeToOpen({ page: "item", groupId: "grp_1", itemId: "sht_1" }, known)).toBeNull();
  });

  it("when the page is one this Catervas does not offer, such as Settings in the cloud", () => {
    const neither = { ...EVERYTHING_OFFERED, settings: false, shelf: false, ecosystems: false } as HostOffers;
    expect(placeToOpen({ page: "settings" }, { ...known, offers: neither })).toBeNull();
    expect(placeToOpen({ page: "library" }, { ...known, offers: neither })).toBeNull();
    // The cloud has no shelf but offers the Ecosystems section, so the page "Connectors and skills" opens again.
    const cloud = { ...neither, ecosystems: true } as HostOffers;
    expect(placeToOpen({ page: "library" }, { ...known, offers: cloud })).toEqual({ page: "library" });
  });

  it("when nothing was kept, or what was kept cannot be read", () => {
    expect(placeToOpen(null, known)).toBeNull();
    const storage = tabStorage();
    expect(readPlace(storage)).toBeNull();
    storage.setItem("catervas.place", "{not json");
    expect(readPlace(storage)).toBeNull();
  });
});

describe("where the place is kept", () => {
  it("is this tab's own storage in the browser, read back as it was written", () => {
    const storage = tabStorage();
    writePlace({ page: "agents", agentId: "ag_1", sessionId: null }, storage);
    expect(readPlace(storage)).toEqual({ page: "agents", agentId: "ag_1", sessionId: null });
    writePlace(null, storage);
    expect(readPlace(storage)).toBeNull();
  });

  it("is nothing at all where the browser refuses storage, and no error is raised", () => {
    const refusing = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); }, removeItem: () => undefined };
    expect(() => writePlace({ page: "waiting" }, refusing)).not.toThrow();
    expect(readPlace(refusing)).toBeNull();
  });
});

describe("a reload keeps the place a page was opened from", () => {
  it("keeps it beside the page, but not in the address", () => {
    const item = shownPlace(shown({ page: "item", selectedItem: { groupId: "grp_1", itemId: "page_1" }, itemPlace: "agents" }));
    expect(item).toEqual({ page: "item", groupId: "grp_1", itemId: "page_1", from: "agents" });
    expect(placeToOpen(item, known)).toEqual({ page: "item", selectedGroupId: "grp_1", selectedItem: { groupId: "grp_1", itemId: "page_1" }, itemPlace: "agents" });
  });

  it("keeps it beside the Deleted list too", () => {
    const deleted = shownPlace(shown({ page: "deleted", selectedGroupId: "grp_1", itemPlace: "agents" }));
    expect(deleted).toEqual({ page: "deleted", groupId: "grp_1", from: "agents" });
    expect(placeToOpen(deleted, known)).toEqual({ page: "deleted", selectedGroupId: "grp_1", itemPlace: "agents" });
    expect(namedOrKept({ page: "deleted", groupId: "grp_1" }, deleted)).toEqual(deleted);
    expect(namedOrKept({ page: "deleted", groupId: "grp_2" }, deleted)).toEqual({ page: "deleted", groupId: "grp_2" });
  });

  it("takes it from the kept place when the address names the same page, and never for another page", () => {
    const kept = { page: "item" as const, groupId: "grp_1", itemId: "page_1", from: "agents" as const };
    expect(namedOrKept({ page: "item", groupId: "grp_1", itemId: "page_1" }, kept)).toEqual(kept);
    expect(namedOrKept({ page: "item", groupId: "grp_1", itemId: "page_2" }, kept)).toEqual({ page: "item", groupId: "grp_1", itemId: "page_2" });
    expect(namedOrKept({ page: "waiting" }, kept)).toEqual({ page: "waiting" });
  });
});
