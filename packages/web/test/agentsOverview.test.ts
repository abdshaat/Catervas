import { describe, expect, it } from "vitest";
import { ecosystemLabels, skillCount, toolsLine } from "../src/agentsOverviewLogic";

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

  it("counts the skills, its own and its workspace's", () => {
    const here = { skills: ["bluf"], inheritedSkills: ["research"] };
    expect(skillCount(here)).toBe(2);
    expect(toolsLine(here)).toBe("2 skills");
    expect(toolsLine({ skills: ["bluf"], inheritedSkills: [] })).toBe("1 skill");
    expect(toolsLine({ skills: [], inheritedSkills: [] })).toBe("No skills");
  });
});
