import { describe, expect, it } from "vitest";
import { connectorCount, ecosystemLabels, skillCount, toolsLine } from "../src/agentsOverviewLogic";

// The Agents place lists every agent with the ecosystems it was given (card "Agents page: show every agent with
// its ecosystem"). Before, it opened the first agent's chat and showed no ecosystem anywhere.
describe("the Agents page", () => {
  const offers = [
    { id: "writing", title: "Writing" },
    { id: "research", title: "Research" },
  ];

  it("names each ecosystem as the Library does, and an unknown one by its id", () => {
    expect(ecosystemLabels(["research", "writing"], offers)).toEqual(["Research", "Writing"]);
    expect(ecosystemLabels(["marketing"], offers)).toEqual(["marketing"]);
    expect(ecosystemLabels(undefined, offers)).toEqual([]);
  });

  it("counts connectors and skills", () => {
    const here = { connectors: [{}, {}] as never[], skills: ["bluf"], inheritedSkills: ["research"] };
    expect(connectorCount(here)).toBe(2);
    expect(skillCount(here)).toBe(2);
    expect(toolsLine(here)).toBe("2 connectors · 2 skills");
    expect(toolsLine({ connectors: [], skills: ["bluf"], inheritedSkills: [] })).toBe("No connectors · 1 skill");
  });
});
