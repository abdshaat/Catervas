import { describe, expect, it } from "vitest";
import type { SkillCatalogEntry } from "@catervas/daemon";
import { MADE_BY_YOU, skillLibrary } from "../src/skillLibrary.js";

const ready = (name: string, category: string): SkillCatalogEntry => ({
  name,
  title: name,
  category,
  description: `About ${name}.`,
  license: "MIT",
  source: `https://github.com/example/skills/tree/${"0".repeat(40)}/${name}`,
});

const catalog = [
  ready("test-driven-development", "Development"),
  ready("frontend-design", "Design"),
  ready("write-spec", "Product management"),
];

const states = (library: ReturnType<typeof skillLibrary>) =>
  Object.fromEntries(library.map((skill) => [skill.name, skill.state]));

describe("an agent's skill library", () => {
  it("lists every ready-made skill under its heading, switched off until the agent has it", () => {
    const library = skillLibrary({ catalog, shelf: [], own: [] });
    expect(library.map((skill) => [skill.name, skill.category])).toEqual([
      ["test-driven-development", "Development"],
      ["frontend-design", "Design"],
      ["write-spec", "Product management"],
    ]);
    expect(library.every((skill) => skill.state === "off" && skill.readyMade)).toBe(true);
  });

  it("shows as on only what this agent has, whatever other agents have", () => {
    // Another agent's skill is on the shelf; that does not switch it on here.
    const shelf = [{ name: "frontend-design", description: "About frontend-design." }];
    const first = skillLibrary({ catalog, shelf, own: ["frontend-design"] });
    const second = skillLibrary({ catalog, shelf, own: ["write-spec"] });
    expect(states(first)).toMatchObject({ "frontend-design": "on", "write-spec": "off" });
    expect(states(second)).toMatchObject({ "frontend-design": "off", "write-spec": "on" });
  });

  it("marks a skill that comes from the workspace, and prefers the agent's own copy", () => {
    const library = skillLibrary({
      catalog,
      shelf: [],
      own: ["write-spec"],
      inherited: ["frontend-design", "write-spec"],
    });
    expect(states(library)).toMatchObject({ "frontend-design": "workspace", "write-spec": "on" });
  });

  it("puts skills the owner wrote last, under their own heading, once each", () => {
    const library = skillLibrary({
      catalog,
      shelf: [
        { name: "house-style", description: "How we write." },
        { name: "frontend-design", description: "About frontend-design." },
      ],
      // The agent still has a copy of a skill that has since left the shelf.
      own: ["house-style", "old-notes"],
      inherited: ["house-style"],
    });
    const made = library.filter((skill) => skill.category === MADE_BY_YOU);
    expect(
      made.map((skill) => [skill.name, skill.state, skill.description, skill.readyMade, skill.lastCopy]),
    ).toEqual([
      ["house-style", "on", "How we write.", false, false],
      // Switching this one off would lose it for good, so the page asks first.
      ["old-notes", "on", "", false, true],
    ]);
    expect(library.slice(-2)).toEqual(made);
  });

  it("shows Catervas's own guide for Cato by its title, as a ready-made skill and never as one the person made", () => {
    const [guide] = skillLibrary({ catalog: [], shelf: [], own: ["catervas-guide"] });
    expect(guide).toMatchObject({ name: "catervas-guide", title: "Catervas guide", category: "Planning and working with agents", state: "on", readyMade: true, lastCopy: true });
    expect(guide!.description).toMatch(/Cato/);
    expect(guide!.category).not.toBe(MADE_BY_YOU);
  });
});
