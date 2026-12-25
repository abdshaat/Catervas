import { describe, expect, it } from "vitest";
import type { GroupView } from "@catervas/daemon";
import { EVERYTHING_OFFERED } from "@catervas/core";
import { addressOf, addsStep, placeAt, showAddress, type AddressBar } from "../src/address";
import { placeToOpen, questionShown, shownPlace, type Place, type Whereabouts } from "../src/place";

// Every screen has an address of its own (25 November 2026), so that Back undoes a step instead of leaving Catervas.
const places: [Place, string][] = [
  [{ page: "home" }, "/"],
  [{ page: "start" }, "/start"],
  [{ page: "waiting" }, "/waiting"],
  [{ page: "library" }, "/library"],
  [{ page: "discord" }, "/discord"],
  [{ page: "voice" }, "/voice"],
  [{ page: "settings" }, "/settings"],
  [{ page: "settings", section: "backups" }, "/settings/backups"],
  [{ page: "settings", section: "usage" }, "/settings/usage"],
  [{ page: "agent-list" }, "/agents"],
  [{ page: "agents", agentId: "ag_1", sessionId: null }, "/agents/ag_1"],
  [{ page: "agents", agentId: "ag_1", sessionId: "ses_2" }, "/agents/ag_1?conversation=ses_2"],
  [{ page: "agents", agentId: "ag_1", sessionId: null, tab: "skills" }, "/agents/ag_1/skills"],
  [{ page: "groups", groupId: "grp_1", tab: "overview" }, "/workspaces/grp_1"],
  [{ page: "groups", groupId: "grp_1", tab: "board" }, "/workspaces/grp_1/board"],
  [{ page: "groups", groupId: "grp_1", tab: "jobs" }, "/workspaces/grp_1/jobs"],
  [{ page: "groups", groupId: "grp_1", tab: "artifacts" }, "/workspaces/grp_1/artifacts"],
  // Addresses of before 19 December 2026 still read as the tab they name; `placeToOpen` opens the Artifacts place.
  [{ page: "groups", groupId: "grp_1", tab: "pages" }, "/workspaces/grp_1/pages"],
  [{ page: "groups", groupId: "grp_1", tab: "design-system" }, "/workspaces/grp_1/design-system"],
  [{ page: "groups", groupId: "grp_1", tab: "design-system", designSystem: "dsy_1" }, "/workspaces/grp_1/design-system/dsy_1"],
  // A section of a design system, and one item of it, have addresses of their own (25 December 2026).
  [{ page: "groups", groupId: "grp_1", tab: "design-system", designSystem: "dsy_1", designSection: "colours" }, "/workspaces/grp_1/design-system/dsy_1/colours"],
  [{ page: "groups", groupId: "grp_1", tab: "design-system", designSystem: "dsy_1", designSection: "components", designItem: "dse_1" }, "/workspaces/grp_1/design-system/dsy_1/components/dse_1"],
  [{ page: "item", groupId: "grp_1", itemId: "page_1" }, "/workspaces/grp_1/items/page_1"],
  [{ page: "deleted", groupId: "grp_1" }, "/workspaces/grp_1/deleted"],
];

describe("each place has an address, and the address names the place again", () => {
  for (const [place, address] of places) {
    it(address, () => {
      expect(addressOf(place)).toBe(address);
      const [path, query] = address.split("?");
      // Home is the address that names no place of its own; the dashboard opens its first page there.
      expect(placeAt(path!, query ? `?${query}` : "")).toEqual(place.page === "home" ? null : place);
    });
  }

  it("keeps working with a slash at the end, and with ids that need escaping", () => {
    expect(placeAt("/workspaces/grp_1/")).toEqual({ page: "groups", groupId: "grp_1", tab: "overview" });
    expect(addressOf({ page: "item", groupId: "grp 1", itemId: "a/b" })).toBe("/workspaces/grp%201/items/a%2Fb");
    expect(placeAt("/workspaces/grp%201/items/a%2Fb")).toEqual({ page: "item", groupId: "grp 1", itemId: "a/b" });
  });

  it("names no place for an address that is not one, so the dashboard opens its first page", () => {
    for (const address of ["/nothing", "/agents/ag_1/nonsense", "/settings/nonsense", "/workspaces/grp_1/items/page_1/more", "/whiteboards", "/whiteboards/brd_1", "/%E0%A4%A"]) {
      expect(placeAt(address)).toBeNull();
    }
  });
});

describe("Back undoes what the person did, and never loops", () => {
  const agent = (sessionId: string | null, tab?: "skills"): Place => ({ page: "agents", agentId: "ag_1", sessionId, ...(tab && { tab }) });

  it("adds a step for every move to another screen or tab", () => {
    expect(addsStep({ page: "home" }, { page: "waiting" })).toBe(true);
    expect(addsStep({ page: "groups", groupId: "grp_1", tab: "overview" }, { page: "groups", groupId: "grp_1", tab: "board" })).toBe(true);
    expect(addsStep(agent("ses_1"), agent("ses_1", "skills"))).toBe(true);
    expect(addsStep(agent(null), { page: "agents", agentId: "ag_2", sessionId: null })).toBe(true);
    expect(addsStep({ page: "start" }, { page: "home" })).toBe(true);
  });

  it("adds no step when only the conversation changes, such as the one picked once an agent's list arrives", () => {
    expect(addsStep(agent(null), agent("ses_1"))).toBe(false);
    expect(addsStep(agent("ses_1"), agent("ses_2"))).toBe(false);
  });

  it("adds no step for the first place shown, or for the same place again", () => {
    expect(addsStep(null, { page: "home" })).toBe(false);
    expect(addsStep({ page: "waiting" }, { page: "waiting" })).toBe(false);
  });

  it("writes a new step or replaces the address, and leaves the address alone when it is already right", () => {
    const calls: string[] = [];
    const bar: AddressBar = {
      location: { pathname: "/waiting", search: "", hash: "" },
      history: {
        pushState: (_data, _unused, url) => void calls.push(`push ${url}`),
        replaceState: (_data, _unused, url) => void calls.push(`replace ${url}`),
      },
    };
    showAddress({ page: "waiting" }, true, bar);
    showAddress({ page: "library" }, true, bar);
    showAddress({ page: "home" }, false, bar);
    expect(calls).toEqual(["push /library", "replace /"]);
  });
});

describe("what the dashboard shows is the place in the address", () => {
  const shown = (over: Partial<Whereabouts>): Whereabouts => ({
    page: "home",
    selectedAgentId: null,
    selectedSession: {},
    selectedGroupId: null,
    workspaceTab: "overview",
    selectedItem: null,
    ...over,
  });

  it("is the first-use question while it covers the page", () => {
    const fresh = { firstUse: { asked: false }, agents: [], groups: [] };
    expect(questionShown(fresh)).toBe(true);
    expect(shownPlace(shown({ ...fresh, page: "agents" }))).toEqual({ page: "start" });
    expect(shownPlace(shown({ firstUse: { asked: true }, askingFirstUse: true, agents: [{}], groups: [] }))).toEqual({ page: "start" });
    expect(shownPlace(shown({ firstUse: { asked: true }, agents: [], groups: [], page: "agents" }))).toEqual({ page: "home" });
    // The start page waits for a sign-in, over the chat of the agent that it made.
    expect(shownPlace(shown({ firstUse: { asked: true }, askingFirstUse: true, agentUnderStart: true, agents: [{}], groups: [{}], page: "agents", selectedAgentId: "ag_1" }))).toEqual({ page: "agents", agentId: "ag_1", sessionId: null });
  });

  it("is the agent's tab and the Settings section that are open", () => {
    expect(shownPlace(shown({ page: "agents", selectedAgentId: "ag_1", agentTab: "terminal" }))).toEqual({
      page: "agents",
      agentId: "ag_1",
      sessionId: null,
      tab: "terminal",
    });
    expect(shownPlace(shown({ page: "settings", globalSection: "check" }))).toEqual({ page: "settings", section: "check" });
    expect(shownPlace(shown({ page: "agents", agents: [{}] }))).toEqual({ page: "agent-list" });
    expect(shownPlace(shown({ page: "deleted", selectedGroupId: "grp_1" }))).toEqual({ page: "deleted", groupId: "grp_1" });
  });

  const group = { id: "grp_1", name: "Research", items: [{ id: "page_1", kind: "page" }] } as unknown as GroupView;
  const known = { agents: [{ id: "ag_1", group: { id: "grp_1", name: "Research" } }, { id: "ag_2", group: null }], groups: [group], offers: EVERYTHING_OFFERED };

  it("opens an agent on the tab its address names, and on its chat where the agent has no such tab", () => {
    expect(placeToOpen(placeAt("/agents/ag_1/skills"), known as never)).toEqual({ page: "agents", selectedAgentId: "ag_1", agentTab: "skills" });
    // Only an agent in no workspace has a Jobs tab.
    expect(placeToOpen(placeAt("/agents/ag_1/jobs"), known as never)).toEqual({ page: "agents", selectedAgentId: "ag_1" });
    expect(placeToOpen(placeAt("/agents/ag_2/jobs"), known as never)).toEqual({ page: "agents", selectedAgentId: "ag_2", agentTab: "jobs" });
  });

  it("opens a workspace on its overview when the tab in the address is not one", () => {
    expect(placeToOpen(placeAt("/workspaces/grp_1/nonsense"), known as never)).toEqual({ page: "groups", selectedGroupId: "grp_1", workspaceTab: "overview" });
  });

  it("opens a workspace on its overview from an old address to its Calendar or its Email tab", () => {
    expect(placeToOpen(placeAt("/workspaces/grp_1/calendar"), known as never)).toEqual({ page: "groups", selectedGroupId: "grp_1", workspaceTab: "overview" });
    // The Email tab left on 13 December 2026, and email left Catervas on 16 December 2026.
    expect(placeToOpen(placeAt("/workspaces/grp_1/email"), known as never)).toEqual({ page: "groups", selectedGroupId: "grp_1", workspaceTab: "overview" });
  });

  it("opens Artifacts from an old address to the Files tab, and the overview from one to the Whiteboards tab", () => {
    // Spreadsheets, whiteboards and folders left Catervas in December 2026.
    expect(placeToOpen(placeAt("/workspaces/grp_1/files"), known as never)).toEqual({ page: "groups", selectedGroupId: "grp_1", workspaceTab: "artifacts" });
    expect(placeToOpen(placeAt("/workspaces/grp_1/whiteboards"), known as never)).toEqual({ page: "groups", selectedGroupId: "grp_1", workspaceTab: "overview" });
  });

  it("opens a section and an item of a design system, and the overview where the address names no section it has", () => {
    const withSystem = { ...known, groups: [{ ...group, items: [{ id: "dsy_1", kind: "design_system" }] }] };
    const open = (href: string) => placeToOpen(placeAt(href), withSystem as never);
    const system = { page: "groups", selectedGroupId: "grp_1", workspaceTab: "design-system", openDesignSystem: "dsy_1" };
    expect(open("/workspaces/grp_1/design-system/dsy_1/colours")).toEqual({ ...system, designSection: "colours" });
    expect(open("/workspaces/grp_1/design-system/dsy_1/mockups/dse_1")).toEqual({ ...system, designSection: "mockups", designItem: "dse_1" });
    expect(open("/workspaces/grp_1/design-system/dsy_1/nonsense")).toEqual(system);
    // The tab of one mockup alone is not a place of the dashboard (mockupAddress.ts).
    expect(placeAt("/workspaces/grp_1/design-system/dsy_1/mockup/dse_1")).toBeNull();
    expect(addressOf(shownPlace(shown({ page: "groups", selectedGroupId: "grp_1", workspaceTab: "design-system", openDesignSystem: "dsy_1", designSection: "strokes", designItem: "dse_2" }))!)).toBe("/workspaces/grp_1/design-system/dsy_1/strokes/dse_2");
    // The overview is what a design system opens on, so its address stays short.
    expect(addressOf(shownPlace(shown({ page: "groups", selectedGroupId: "grp_1", workspaceTab: "design-system", openDesignSystem: "dsy_1", designSection: "overview", designItem: null }))!)).toBe("/workspaces/grp_1/design-system/dsy_1");
  });

  it("opens the Artifacts place, or the same design system, from the addresses of the Pages and Design System places (19 December 2026)", () => {
    const withSystem = { ...known, groups: [{ ...group, items: [{ id: "page_1", kind: "page" }, { id: "dsy_1", kind: "design_system" }] }] };
    const open = (address: string) => placeToOpen(placeAt(address), withSystem as never);
    expect(open("/workspaces/grp_1/artifacts")).toEqual({ page: "groups", selectedGroupId: "grp_1", workspaceTab: "artifacts" });
    expect(open("/workspaces/grp_1/pages")).toEqual({ page: "groups", selectedGroupId: "grp_1", workspaceTab: "artifacts" });
    // The Design System's library opens the Artifacts place on its chip "Design systems".
    expect(open("/workspaces/grp_1/design-system")).toEqual({ page: "groups", selectedGroupId: "grp_1", workspaceTab: "artifacts", artifactKind: "design_system" });
    // One design system opens its own screen, by its own address and by the address of an item, which agents give out.
    const system = { page: "groups", selectedGroupId: "grp_1", workspaceTab: "design-system", openDesignSystem: "dsy_1" };
    expect(open("/workspaces/grp_1/design-system/dsy_1")).toEqual(system);
    expect(open("/workspaces/grp_1/items/dsy_1")).toEqual(system);
    // A page keeps opening the page screen.
    expect(open("/workspaces/grp_1/items/page_1")).toEqual({ page: "item", selectedGroupId: "grp_1", selectedItem: { groupId: "grp_1", itemId: "page_1" } });
    // Where design systems are not offered, the library's address opens the Artifacts place on every kind, and a
    // design system's address the overview.
    const noSystems = { ...withSystem, offers: { ...withSystem.offers, designSystem: false } };
    expect(placeToOpen(placeAt("/workspaces/grp_1/design-system"), noSystems as never)).toEqual({ page: "groups", selectedGroupId: "grp_1", workspaceTab: "artifacts" });
    expect(placeToOpen(placeAt("/workspaces/grp_1/design-system/dsy_1"), noSystems as never)).toEqual({ page: "groups", selectedGroupId: "grp_1", workspaceTab: "overview" });
  });

  it("shows the Artifacts place's own address, never the old library's, once the state rests there", () => {
    const at = (over: Partial<Whereabouts>) => addressOf(shownPlace({ page: "groups", selectedAgentId: null, selectedSession: {}, selectedGroupId: "grp_1", workspaceTab: "overview", selectedItem: null, ...over })!);
    expect(at({ workspaceTab: "artifacts" })).toBe("/workspaces/grp_1/artifacts");
    expect(at({ workspaceTab: "design-system", openDesignSystem: null })).toBe("/workspaces/grp_1/artifacts");
    expect(at({ workspaceTab: "design-system", openDesignSystem: "dsy_1" })).toBe("/workspaces/grp_1/design-system/dsy_1");
  });

  it("opens nothing from an old address to a spreadsheet, so the dashboard opens its first page", () => {
    const withSheet = { ...known, groups: [{ ...group, items: [{ id: "page_1", kind: "page" }, { id: "sht_1", kind: "spreadsheet" }] }] };
    expect(placeToOpen(placeAt("/workspaces/grp_1/items/sht_1"), withSheet as never)).toBeNull();
  });

  it("opens the first-use question again from its address", () => {
    expect(placeToOpen(placeAt("/start"), known as never)).toEqual({ page: "home", askingFirstUse: true });
  });

  it("opens nothing for an address whose agent, workspace or page is gone", () => {
    for (const address of ["/agents/ag_gone", "/workspaces/grp_gone", "/workspaces/grp_1/items/page_gone", "/workspaces/grp_gone/deleted", "/whiteboards/brd_gone"]) {
      expect(placeToOpen(placeAt(address), known as never)).toBeNull();
    }
  });
});
