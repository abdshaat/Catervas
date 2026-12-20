import { describe, expect, it } from "vitest";
import type { AgentView, GroupView } from "@catervas/daemon";
import { agentsOn, homeAfterDeleting, itemPlaceFor, keptPlace, LOOSE_SPACE, placeOf, spaceOn, workspaceOnScreen } from "../src/space";

const agent = (id: string) => ({ id, name: id, pendingPermissions: [] }) as unknown as AgentView;
const group = (id: string, members: string[]) => ({ id, name: id, members }) as unknown as GroupView;

describe("the workspace on screen", () => {
  const groups = [group("grp_a", ["ag_1"]), group("grp_b", ["ag_2"])];
  const agents = [agent("ag_1"), agent("ag_2"), agent("ag_3")];

  it("keeps the workspace chosen last while it exists", () => {
    expect(spaceOn({ space: "grp_b", groups, agents })).toBe("grp_b");
  });

  it("opens the first workspace when the one chosen last is gone", () => {
    expect(spaceOn({ space: "grp_gone", groups, agents })).toBe("grp_a");
    expect(spaceOn({ space: null, groups, agents })).toBe("grp_a");
  });

  it("shows the agents in no workspace when they are chosen, and only while there are some", () => {
    expect(spaceOn({ space: LOOSE_SPACE, groups, agents })).toBe(LOOSE_SPACE);
    expect(spaceOn({ space: LOOSE_SPACE, groups, agents: agents.slice(0, 2) })).toBe("grp_a");
    expect(spaceOn({ space: null, groups: [], agents: [agent("ag_9")] })).toBe(LOOSE_SPACE);
    expect(spaceOn({ space: null, groups: [], agents: [] })).toBeNull();
  });

  it("names the workspace on screen for a fresh session, and none for the agents in no workspace", () => {
    expect(workspaceOnScreen({ space: "grp_b", groups, agents })).toBe("grp_b");
    expect(workspaceOnScreen({ space: null, groups, agents })).toBe("grp_a");
    expect(workspaceOnScreen({ space: LOOSE_SPACE, groups, agents })).toBeNull();
    expect(workspaceOnScreen({ space: null, groups: [], agents: [agent("ag_9")] })).toBeNull();
  });

  it("lists only the agents of the workspace on screen", () => {
    expect(agentsOn("grp_a", agents, groups).map((each) => each.id)).toEqual(["ag_1"]);
    expect(agentsOn(LOOSE_SPACE, agents, groups).map((each) => each.id)).toEqual(["ag_3"]);
    expect(agentsOn(null, agents, groups)).toEqual([]);
  });
});

describe("where a delete of the agent on screen goes", () => {
  it("opens the Home of the workspace on screen, not the older Home", () => {
    const groups = [group("grp_a", ["ag_1"]), group("grp_b", ["ag_2"])];
    expect(homeAfterDeleting({ space: "grp_b", groups, agents: [agent("ag_1")] })).toEqual({ page: "groups", selectedGroupId: "grp_b", workspaceTab: "overview" });
    // The last agent of the agents in no workspace is gone, so the first workspace opens.
    expect(homeAfterDeleting({ space: LOOSE_SPACE, groups, agents: [agent("ag_1"), agent("ag_2")] })).toEqual({ page: "groups", selectedGroupId: "grp_a", workspaceTab: "overview" });
  });

  it("keeps the older Home only where there is no workspace", () => {
    expect(homeAfterDeleting({ space: LOOSE_SPACE, groups: [], agents: [agent("ag_9")] })).toEqual({ page: "home" });
  });
});

describe("the place of the rail that is open", () => {
  it("names Waiting on you, which took the place of the Inbox", () => {
    expect(placeOf({ page: "waiting", workspaceTab: "overview" })).toBe("waiting");
  });

  it("follows the workspace page's tab", () => {
    expect(placeOf({ page: "groups", workspaceTab: "overview" })).toBe("home");
    expect(placeOf({ page: "groups", workspaceTab: "settled" })).toBe("settled");
    expect(placeOf({ page: "groups", workspaceTab: "jobs" })).toBe("jobs");
    // The Artifacts place, a design system opened from it, and the tabs of before 19 December 2026 that it replaced.
    expect(placeOf({ page: "groups", workspaceTab: "artifacts" })).toBe("artifacts");
    expect(placeOf({ page: "groups", workspaceTab: "design-system" })).toBe("artifacts");
    expect(placeOf({ page: "groups", workspaceTab: "pages" })).toBe("artifacts");
    expect(placeOf({ page: "groups", workspaceTab: "items" })).toBe("artifacts");
    expect(placeOf({ page: "groups", workspaceTab: "goal" })).toBe("home");
  });

  it("counts Discord as part of Settings, where it moved", () => {
    expect(placeOf({ page: "discord", workspaceTab: "overview" })).toBe("settings");
    // A whiteboard had a page of its own until whiteboards left Catervas in December 2026.
    expect(placeOf({ page: "board", workspaceTab: "overview" })).toBeNull();
    expect(placeOf({ page: "item", workspaceTab: "overview" })).toBe("home");
  });
});

describe("a page opened from a place stays in that place (owner, 9 December 2026)", () => {
  const pages = { id: "grp_a", name: "A", members: [], items: [{ id: "page_1", kind: "page", name: "Budget" }] } as unknown as GroupView;

  it("keeps the agent's place, so that its sidebar of agents stays", () => {
    expect(itemPlaceFor({ page: "agents", workspaceTab: "overview" })).toBe("agents");
    expect(placeOf({ page: "item", workspaceTab: "overview", itemPlace: "agents" })).toBe("agents");
    expect(placeOf({ page: "item", workspaceTab: "overview", groups: [pages], itemPlace: "agents" })).toBe("agents");
    expect(itemPlaceFor({ page: "agents", workspaceTab: "overview", groups: [pages] })).toBe("agents");
  });

  it("keeps Home, Settled and Waiting on you too", () => {
    expect(itemPlaceFor({ page: "groups", workspaceTab: "overview" })).toBe("home");
    expect(itemPlaceFor({ page: "groups", workspaceTab: "settled" })).toBe("settled");
    expect(itemPlaceFor({ page: "waiting", workspaceTab: "overview" })).toBe("waiting");
  });

  it("keeps the place of the page that was open when another page is opened from it", () => {
    expect(itemPlaceFor({ page: "item", workspaceTab: "overview", itemPlace: "agents" })).toBe("agents");
  });

  it("keeps Artifacts for a page opened there, and for one opened from a design system", () => {
    expect(itemPlaceFor({ page: "groups", workspaceTab: "artifacts", groups: [pages] })).toBe("artifacts");
    expect(itemPlaceFor({ page: "groups", workspaceTab: "design-system", groups: [pages] })).toBe("artifacts");
    expect(placeOf({ page: "item", workspaceTab: "overview", itemPlace: "artifacts" })).toBe("artifacts");
  });

  it("counts a place kept on Sheets, Pages or Design System as Artifacts, and one kept on Whiteboards as Home", () => {
    expect(keptPlace("files")).toBe("artifacts");
    expect(keptPlace("pages")).toBe("artifacts");
    expect(keptPlace("design-system")).toBe("artifacts");
    expect(keptPlace("artifacts")).toBe("artifacts");
    expect(keptPlace("whiteboards")).toBe("home");
    // The board left with threads on 19 December 2026: a place kept on it opens Waiting on you.
    expect(keptPlace("board")).toBe("waiting");
    expect(keptPlace("agents")).toBe("agents");
    expect(keptPlace("nonsense")).toBeNull();
    expect(keptPlace(undefined)).toBeNull();
  });

  it("shows the workspace's sidebar, with its agents, for an item opened with nothing remembered (owner, 10 December 2026)", () => {
    // Such as an address opened in a new tab, a bookmark, or a tab whose kept place is older than 9 December 2026.
    expect(placeOf({ page: "item", workspaceTab: "overview", itemPlace: null })).toBe("home");
    expect(placeOf({ page: "item", workspaceTab: "overview", groups: [pages] })).toBe("home");
    // The next page opened from that sidebar keeps it, rather than staying in Artifacts.
    expect(itemPlaceFor({ page: "item", workspaceTab: "overview", itemPlace: null })).toBe("home");
  });

  it("opens the Deleted list in the place the person is in, as a page opens", () => {
    expect(itemPlaceFor({ page: "agents", workspaceTab: "overview" })).toBe("agents");
    expect(placeOf({ page: "deleted", workspaceTab: "overview", itemPlace: "agents" })).toBe("agents");
    expect(itemPlaceFor({ page: "groups", workspaceTab: "artifacts" })).toBe("artifacts");
    expect(placeOf({ page: "deleted", workspaceTab: "overview", itemPlace: "artifacts" })).toBe("artifacts");
    expect(placeOf({ page: "deleted", workspaceTab: "overview" })).toBe("home");
  });
});
