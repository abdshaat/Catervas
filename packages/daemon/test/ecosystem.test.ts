import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AgentView } from "../src/index.js";
import { Client, boot, tempHome } from "./helpers.js";
import { FILE_SKILLS } from "../src/manager.js";
/** What the agent's program lists: these skills, and the four every agent is given for attached files. */
const withFileSkills = (...names: string[]) => [...names, ...FILE_SKILLS].sort().join(",");


let home: string;
let client: Client;

async function skillsSeenBy(agentId: string): Promise<string> {
  const session = await client.newSession(agentId);
  return client.ask(agentId, session.id, "skills");
}

const start = (id: string) => client.call<AgentView>("POST", `/api/agents/${id}/start`);
const restart = (id: string) => client.call<AgentView>("POST", `/api/agents/${id}/restart`);

beforeAll(async () => {
  home = tempHome();
  client = await boot(home);
  await client.call("POST", "/api/skills", {
    name: "code-review",
    description: "How to review a change before it is merged.",
    body: "# Code review\n\nRead the whole change before commenting.",
  });
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("skills", () => {
  it("are separate per agent", async () => {
    const withSkill = await client.createAgent({ start: false });
    const without = await client.createAgent({ start: false });
    await client.call("POST", `/api/agents/${withSkill.id}/skills`, { name: "code-review" });
    await Promise.all([start(withSkill.id), start(without.id)]);
    expect(await skillsSeenBy(withSkill.id)).toBe(withFileSkills("code-review"));
    expect(await skillsSeenBy(without.id)).toBe(withFileSkills());
  });

  it("belong to the agent once attached, whatever happens to the library", async () => {
    const agent = await client.createAgent({ start: false });
    await client.call("POST", "/api/skills", {
      name: "temporary",
      description: "A skill that is about to leave the library.",
      body: "Body.",
    });
    await client.call("POST", `/api/agents/${agent.id}/skills`, { name: "temporary" });
    await client.call("DELETE", "/api/skills/temporary");
    await start(agent.id);
    expect(await skillsSeenBy(agent.id)).toBe(withFileSkills("temporary"));

    await client.call("DELETE", `/api/agents/${agent.id}/skills/temporary`);
    await restart(agent.id);
    expect(await skillsSeenBy(agent.id)).toBe(withFileSkills());
  });

  it("are refused when their description or instructions are only spaces", async () => {
    await expect(
      client.call("POST", "/api/skills", { name: "blank-words", description: "   ", body: "Body." }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      client.call("POST", "/api/skills", { name: "blank-body", description: "A skill.", body: " \n  " }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it("are refused when the library has no such skill", async () => {
    const agent = await client.createAgent({ start: false });
    await expect(
      client.call("POST", `/api/agents/${agent.id}/skills`, { name: "does-not-exist" }),
    ).rejects.toMatchObject({ status: 404 });
  });
});

describe("duplicating an agent with skills", () => {
  it("gives the copy its own set", async () => {
    const original = await client.createAgent({ name: "equipped", start: false });
    await client.call("POST", `/api/agents/${original.id}/skills`, { name: "code-review" });
    const copy = await client.call<AgentView>("POST", `/api/agents/${original.id}/duplicate`);

    expect(await skillsSeenBy(copy.id)).toBe(withFileSkills("code-review"));

    // Taking the skill from the original leaves the copy's untouched.
    await client.call("DELETE", `/api/agents/${original.id}/skills/code-review`);
    await restart(copy.id);
    expect(await skillsSeenBy(copy.id)).toBe(withFileSkills("code-review"));
  });
});
