import { afterAll, beforeAll, expect, it } from "vitest";
import type { Ecosystem, SkillCatalogEntry } from "../src/index.js";
import { Client, boot, tempHome } from "./helpers.js";

/*
 * The description of a ready-made skill is written for the agent, which decides by it when to open the skill. A person
 * who reads the list needs to know what the skill does (user test, December 2026). The words for the agent stay as
 * their author wrote them.
 */
let client: Client;
beforeAll(async () => void (client = await boot(tempHome())));
afterAll(() => client.daemon.close());

const entries = () => client.call<(SkillCatalogEntry & { about?: string })[]>("GET", "/api/skill-catalog");

it("says of each ready-made skill in a line for the person what it does", async () => {
  const wrong = (await entries()).flatMap(({ name, about = "" }) => {
    if (about.length < 15 || about.length > 170) return [`${name}: ${about.length} letters`];
    // These are orders to an agent, or speak of the person as somebody else.
    if (/^(use|trigger|when the user|you must|this skill|always|invoke)\b/i.test(about)) return [`${name}: ${about}`];
    if (/\b(the user|your human partner|human partner|claude should|copilot|subagent)\b/i.test(about)) return [`${name}: ${about}`];
    return /[.?!]$/.test(about) ? [] : [`${name} ends without a full stop: ${about}`];
  });
  expect(wrong).toEqual([]);
});

it("keeps the words for the agent as their author wrote them", async () => {
  const skill = (await entries()).find((each) => each.name === "brainstorming")!;
  expect(skill.description).toMatch(/^You MUST use this/);
});

it("names in each set only skills of that set as ones to open", async () => {
  for (const set of await client.call<(Ecosystem & { uses?: { skill: string }[] })[]>("GET", "/api/ecosystems")) {
    expect(set.uses?.length, set.id).toBeGreaterThan(0);
    for (const { skill } of set.uses!) expect([...set.skills.core, ...set.skills.optional], `${set.id}: ${skill}`).toContain(skill);
    // A skill that is named in the other lines would be ordered whether the agent has it or not.
    for (const skill of set.skills.core.filter((name) => name.includes("-"))) expect(set.instructions, set.id).not.toContain(skill);
  }
});
