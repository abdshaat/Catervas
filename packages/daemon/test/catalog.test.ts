import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AgentView, SkillCatalogEntry, SkillInfo } from "../src/index.js";
import { skillCatalogDir } from "../src/catalog.js";
import { skillDescription } from "../src/library.js";
import { Client, boot, tempHome } from "./helpers.js";
import { FILE_SKILLS } from "../src/manager.js";
/** What the agent's program lists: these skills, and the four every agent is given for attached files. */
const withFileSkills = (...names: string[]) => [...names, ...FILE_SKILLS].sort().join(",");


let home: string;
let client: Client;
let skills: SkillCatalogEntry[];

beforeAll(async () => {
  home = tempHome();
  client = await boot(home);
  skills = await client.call("GET", "/api/skill-catalog");
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("ready-made skills", () => {
  it("each come with their instructions and a licence that allows copying", () => {
    expect(skills.length).toBeGreaterThan(50);
    expect(new Set(skills.map((entry) => entry.name)).size).toBe(skills.length);
    for (const entry of skills) {
      const dir = path.join(skillCatalogDir(), "skills", entry.name);
      const text = fs.readFileSync(path.join(dir, "SKILL.md"), "utf8");
      expect(skillDescription(text), entry.name).not.toBe("");
      // One skill holds reference material under CC BY-SA 4.0 beside its own Apache-2.0 text.
      expect(entry.license, entry.name).toMatch(/^(MIT|Apache-2\.0|Apache-2\.0 AND CC-BY-SA-4\.0)$/);
      expect(entry.source, entry.name).toMatch(
        // A skill Catervas wrote itself is kept in this repository and pointed at on main.
        /^https:\/\/github\.com\/(.+\/tree\/[0-9a-f]{40}|ashaat-catervas\/Catervas\/tree\/main\/packages\/daemon\/own-skills)\//,
      );
      // The licence's text travels in the folder, because MIT and Apache-2.0 both
      // ask for it in every copy.
      const file = fs.readdirSync(dir).some((name) => /^licen[cs]e/i.test(name));
      expect(file, entry.name).toBe(true);
    }
  });

  it("are listed under a fixed set of headings, one heading after another", () => {
    const headings = [
      "Development",
      "Code review, git and security",
      "Planning and working with agents",
      "Design",
      "Product management",
      "Data and analysis",
      "Documents and writing",
      "Marketing and sales",
      "Legal and finance",
      "Support and operations",
      "AI and machine learning",
      "Science and research",
      "Making skills and connectors",
    ];
    // The dashboard shows the headings in the order the list first uses them.
    const order = skills.map((entry) => entry.category).filter((each, i, all) => all.indexOf(each) === i);
    expect(order).toEqual(headings);
    // Each heading's skills sit together, so no heading appears twice.
    const runs = skills.map((entry) => entry.category).filter((each, i, all) => each !== all[i - 1]);
    expect(runs).toEqual(headings);
  });

  it("hold nothing but text, so a saved agent can carry them", () => {
    const files = fs.readdirSync(path.join(skillCatalogDir(), "skills"), {
      recursive: true,
      withFileTypes: true,
    });
    for (const file of files) {
      if (!file.isFile()) continue;
      const full = path.join(file.parentPath, file.name);
      expect(fs.readFileSync(full).includes(0), full).toBe(false);
    }
  });

  it("go on the shelf and from there to an agent, licence file included", async () => {
    const entry = skills.find((one) => one.name === "test-driven-development")!;
    const added = await client.call<SkillInfo>("POST", "/api/skills/from-catalog", {
      name: entry.name,
    });
    expect(added).toEqual({ name: entry.name, description: entry.description });
    expect(await client.call<SkillInfo[]>("GET", "/api/skills")).toContainEqual(added);

    const agent = await client.createAgent({ start: false });
    await client.call("POST", `/api/agents/${agent.id}/skills`, { name: entry.name });
    await client.call<AgentView>("POST", `/api/agents/${agent.id}/start`);
    const session = await client.newSession(agent.id);
    expect(await client.ask(agent.id, session.id, "skills")).toBe(withFileSkills(entry.name));
    const copies = fs
      .readdirSync(home, { recursive: true })
      .map(String)
      .filter((file) => file.endsWith(path.join(entry.name, "LICENSE.txt")));
    expect(copies.length).toBeGreaterThan(0);
  });

  it("are refused when already on the shelf or not in the list", async () => {
    await expect(
      client.call("POST", "/api/skills/from-catalog", { name: "test-driven-development" }),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      client.call("POST", "/api/skills/from-catalog", { name: "../outside" }),
    ).rejects.toMatchObject({ status: 404 });
  });
});

describe("a skill's description", () => {
  it("is read whether it is on one line, in quotes or folded over several", () => {
    expect(skillDescription("---\nname: a\ndescription: Plain words.\n---\nBody")).toBe("Plain words.");
    expect(skillDescription('---\nname: a\ndescription: "Quoted: words."\n---\n')).toBe("Quoted: words.");
    expect(skillDescription("---\nname: a\ndescription: >-\n  Folded over\n  two lines.\nlicense: MIT\n---\n")).toBe(
      "Folded over two lines.",
    );
  });

  // On 2026-11-22 the cloud host could not be published: this file worked out a folder from its own address while
  // loading, and a file has no address where the cloud host runs ("Invalid URL string").
  it("asks for its own address only inside a function, so that the cloud host can load it", () => {
    const source = fs.readFileSync(new URL("../src/catalog.ts", import.meta.url), "utf8");
    const atLoad = source.split("\n").filter((line) => line.includes("import.meta.url") && !line.startsWith("  "));
    expect(atLoad).toEqual([]);
  });
});
