import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import type { AgentView, GroupView } from "@catervas/daemon";
import { commandRank, commandScope, commandWorkspace, newThingTitle, pagesFoundInside } from "../src/commandActions";

describe("the command bar's actions", () => {
  const groups = [
    { id: "grp_a", members: ["ag_a"] },
    { id: "grp_b", members: ["ag_b"] },
  ] as unknown as GroupView[];
  const agents = [{ id: "ag_a" }, { id: "ag_b" }, { id: "ag_loose" }] as unknown as AgentView[];
  const at = (page: string, more: Partial<Parameters<typeof commandScope>[0]> = {}) =>
    commandScope({ page, selectedGroupId: null, selectedItem: null, space: null, groups, agents, ...more });

  it("acts in the workspace open on screen, the workspace of the open page, or the only one there is", () => {
    const base = { selectedGroupId: null, selectedItem: null, space: null, groups, agents };
    expect(commandWorkspace({ ...base, page: "groups", selectedGroupId: "grp_b" })).toBe("grp_b");
    expect(commandWorkspace({ ...base, page: "item", selectedItem: { groupId: "grp_a" } })).toBe("grp_a");
    expect(commandWorkspace({ ...base, page: "home", groups: [groups[0]!], agents: [agents[0]!] })).toBe("grp_a");
  });

  // The owner found on 20 December 2026 that Ctrl K inside a workspace listed the agents of every workspace.
  it("searches only the workspace on screen, on every screen of it, an agent's too", () => {
    expect(at("agents", { space: "grp_b" })).toEqual({ kind: "workspace", groupId: "grp_b" });
    expect(at("waiting", { space: "grp_b" })).toEqual({ kind: "workspace", groupId: "grp_b" });
    expect(at("library", { space: "grp_a" })).toEqual({ kind: "workspace", groupId: "grp_a" });
    // The workspace of the page open wins over the one remembered.
    expect(at("item", { space: "grp_a", selectedItem: { groupId: "grp_b" } })).toEqual({ kind: "workspace", groupId: "grp_b" });
    // A workspace that is gone is never searched: the bar goes to the first one, as the sidebar does.
    expect(at("groups", { selectedGroupId: "grp_gone", space: "grp_gone" })).toEqual({ kind: "workspace", groupId: "grp_a" });
  });

  it("searches only the agents in no workspace when they are on screen, and everything only when nothing else is there", () => {
    expect(at("agents", { space: "loose" })).toEqual({ kind: "loose" });
    expect(commandScope({ page: "home", selectedGroupId: null, selectedItem: null, space: null, groups: [], agents: [] })).toEqual({ kind: "all" });
  });

  it("lists in the bar only the agents and artifacts of the workspace searched", () => {
    const bar = readFileSync(new URL("../src/CommandBar.tsx", import.meta.url), "utf8");
    expect(bar).toContain("const shownAgents = space === null ? state.agents : agentsOn(space, state.agents, state.groups);");
    expect(bar).toContain('const shownGroups = scope.kind === "all" ? state.groups : state.groups.filter((group) => group.id === here);');
    expect(bar).toContain("for (const group of shownGroups) {");
    expect(bar).toMatch(/const waitingFirst = \[\.\.\.shownAgents\]/);
    expect(bar).not.toMatch(/for \(const group of state\.groups\)/);
    expect(bar).not.toMatch(/\[\.\.\.state\.agents\]\.sort/);
    expect(bar).toContain("placeholder={hereName ? `Search ${hereName}…` : \"Search, go to or make…\"}");
  });

  it("names a new card or page from what was typed, without the words that ask for one", () => {
    expect(newThingTitle("  Fix   the login page ")).toBe("Fix the login page");
    expect(newThingTitle("new card: Call the printer")).toBe("Call the printer");
    expect(newThingTitle("make page Launch notes")).toBe("Launch notes");
    expect(newThingTitle("a")).toBeNull();
  });

  it("lists pages found by a line of their text, but not those already listed by their name", () => {
    const hits = [
      { id: "page_a", name: "Billing", line: { section: "Refunds", text: "A refund is paid within 14 days." } },
      { id: "page_b", name: "Refund rules", line: { section: null, text: "Refunds take a week." } },
      { id: "page_c", name: "Refunds", line: null },
    ];
    expect(pagesFoundInside(hits, (id) => id === "page_b")).toEqual([{ id: "page_a", name: "Billing", line: "A refund is paid within 14 days." }]);
  });

  it("puts a page found by a line of its text before the actions that make something new", () => {
    const foundInside = commandRank({ label: "Billing" }, "reminder");
    const newCard = commandRank({ label: "New card: reminder", makesNew: true }, "reminder");
    expect(foundInside).toBeLessThan(newCard);
    expect(commandRank({ label: "Reminder rules" }, "reminder")).toBeLessThan(foundInside);
  });
});
