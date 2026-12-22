import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import type { AgentView, GroupView } from "@catervas/daemon";
import { ECOSYSTEMS } from "../../daemon/src/ecosystems";
import { skillCatalogEntries } from "../../daemon/src/catalog";
import { ItemDialog, WorkflowDialog } from "../src/Directory";
import { directoryItems } from "../src/directoryLogic";
import { Library } from "../src/Library";
import { store } from "../src/store";
import { LOOSE_SPACE } from "../src/space";

// The animated agent portrait needs a browser.
vi.mock("../src/ui", async (load) => ({ ...await load<typeof import("../src/ui")>(), Seal: () => null }));
// A closed chooser mounts its options only after a click. Render the supplied
// choices here so the scope test still checks every recipient, including hidden ones.
vi.mock("../src/Chooser", () => ({
  Chooser: ({ choices }: { choices: { value: string; name: string }[] }) =>
    choices.map(({ value, name }) => createElement("span", { key: value }, name)),
}));
const agents = ["Ada", "Ben", "Cy", "LooseAgent"].map((name) => ({ id: name, name, skills: [], connectors: [] } as unknown as AgentView));
const group = (name: string, members: string[]) => ({ id: name, name, members, skills: [], connectors: [] } as unknown as GroupView);
const groups = [group("EastTeam", ["Ada"]), group("WestTeam", ["Ben", "Cy"]), group("EmptyTeam", [])];
const skillCatalog = skillCatalogEntries();
const item = directoryItems({ catalog: [], skillCatalog })[0]!;
const onClose = () => undefined;
afterEach(() => { vi.restoreAllMocks(); });

for (const [label, draw] of [
  ["skill", () => renderToStaticMarkup(createElement(ItemDialog, { item, onClose }))],
  ["set", () => renderToStaticMarkup(createElement(WorkflowDialog, { ecosystem: ECOSYSTEMS[0]!, onClose }))],
] as const) {
  it(`limits the ${label} choices to the workspace on screen`, () => {
    const state = { ...store.snapshot(), agents, groups, skillCatalog, space: "WestTeam" };
    vi.spyOn(store, "snapshot").mockReturnValue(state);
    const west = draw();
    expect(west).toContain(">Ben<");
    expect(west).toContain(">Cy<");
    expect(west).not.toMatch(/>Ada<|LooseAgent|EastTeam|EmptyTeam/);
    if (label === "skill") expect(west).toContain("WestTeam");
    state.space = "EmptyTeam";
    expect(draw()).not.toMatch(/>Ada<|>Ben<|>Cy<|LooseAgent/);
    state.space = LOOSE_SPACE;
    const loose = draw();
    expect(loose).toContain("LooseAgent");
    expect(loose).not.toMatch(/>Ada<|>Ben<|>Cy<|EastTeam|WestTeam/);
  });
}

it("shows only local owners of a skill under Yours", () => {
  const html = renderToStaticMarkup(createElement(Library, {
    agents: agents.map((agent) => ({ ...agent, skills: ["custom"] })),
    groups: groups.map((group) => ({ ...group, skills: ["custom"] })),
    workspaceTargets: new Set(["Ben", "Cy", "WestTeam"]),
    catalog: [], skillCatalog: [], connectors: [], skills: [{ name: "custom", description: "A local skill" }],
    onBack: onClose,
  }));
  expect(html).toContain("Given to Ben, Cy, WestTeam (workspace)");
  expect(html).not.toMatch(/Ada,|LooseAgent|EastTeam|EmptyTeam/);
});

it("calls the place Catervas Skills & Connectors, never Library", () => {
  const html = renderToStaticMarkup(createElement(Library, {
    agents, groups, workspaceTargets: new Set<string>(),
    catalog: [], skillCatalog: [], connectors: [], skills: [],
    onBack: onClose,
  }));
  expect(html).toContain(">Catervas Skills &amp; Connectors<");
  expect(html).not.toMatch(/>Library<|the library/i);
});

it("shows only this workspace's agents for a connector, including one from the shelf", () => {
  const state = { ...store.snapshot(), agents, groups, skillCatalog, space: "WestTeam" };
  vi.spyOn(store, "snapshot").mockReturnValue(state);
  const connector = directoryItems({ catalog: [], skillCatalog: [], connectors: [
    { id: "sample", config: { name: "sample", kind: "http", url: "https://example.org", signIn: false, secrets: [] } },
  ] })[0]!;
  const html = renderToStaticMarkup(createElement(ItemDialog, { item: connector, onClose }));
  expect(html).toContain(">Ben<");
  expect(html).toContain(">Cy<");
  expect(html).not.toMatch(/>Ada<|LooseAgent|EastTeam|EmptyTeam/);
});
