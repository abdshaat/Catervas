import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ECOSYSTEMS, startDaemon, type AgentView, type Daemon, type Ecosystem, type EcosystemAdded, type GroupView } from "../src/index.js";
import { skillCatalogEntries } from "../src/catalog.js";
import { FILE_SKILLS } from "../src/manager.js";
import { StandInPeople } from "../src/sockets.js";
import { Client, tempHome } from "./helpers.js";

describe("the ecosystems", () => {
  const skills = new Set(skillCatalogEntries().map((entry) => entry.name));

  it("name only skills that are in the library", () => {
    for (const ecosystem of ECOSYSTEMS) {
      for (const name of [...ecosystem.skills.core, ...ecosystem.skills.optional]) {
        expect(skills.has(name), `${ecosystem.id}: skill ${name}`).toBe(true);
      }
    }
  });

  it("name each thing once and leave out the skills every agent has", () => {
    for (const ecosystem of ECOSYSTEMS) {
      const allSkills = [...ecosystem.skills.core, ...ecosystem.skills.optional];
      expect(new Set(allSkills).size, ecosystem.id).toBe(allSkills.length);
      expect(allSkills.filter((name) => (FILE_SKILLS as readonly string[]).includes(name)), ecosystem.id).toEqual([]);
    }
    expect(new Set(ECOSYSTEMS.map((each) => each.id)).size).toBe(ECOSYSTEMS.length);
  });
});

describe("adding an ecosystem to an agent", () => {
  let home: string;
  let daemon: Daemon;
  let client: Client;
  let omar: Client;
  const writing = ECOSYSTEMS.find((each) => each.id === "writing")!;
  const core = (ecosystem: Ecosystem) => ({
    id: ecosystem.id,
    skills: ecosystem.skills.core,
  });
  const instructionsOf = async (agentId: string) =>
    (await client.call<{ id: string; content: string | null }[]>("GET", `/api/agents/${agentId}/files`)).find(
      (file) => file.id === "instructions",
    )!.content ?? "";

  beforeAll(async () => {
    home = tempHome();
    daemon = await startDaemon({
      home,
      port: 0,
      keyStore: null,
      sockets: { identity: new StandInPeople({ omar: { email: "omar@example.com", name: "Omar" } }) },
    });
    client = new Client(daemon);
    omar = client.as("omar");
  });

  afterAll(async () => {
    await client.destroyAll();
    await daemon.close();
    fs.rmSync(home, { recursive: true, force: true });
  });

  it("is listed for the dashboard", async () => {
    const listed = await client.call<Ecosystem[]>("GET", "/api/ecosystems");
    expect(listed.map((each) => each.id)).toEqual(["marketing", "software-development", "writing", "research", "accounting"]);
  });

  it("gives the agent its own copy of each chosen skill, and its instructions once", async () => {
    const agent = await client.createAgent({ start: false });
    // Something the agent already has is left as it is.
    await client.call("POST", "/api/skills/from-catalog", { name: "bluf" });
    await client.call("POST", `/api/agents/${agent.id}/skills`, { name: "bluf" });

    const added = await client.call<EcosystemAdded>("POST", `/api/agents/${agent.id}/ecosystems`, core(writing));
    expect(added.skills).not.toContain("bluf");
    expect(added.instructions).toBe("written");
    const after = added.agent;
    expect(after.skills).toEqual(expect.arrayContaining(writing.skills.core));
    const text = await instructionsOf(agent.id);
    expect(text).toContain("## Writing (from the Writing ecosystem)");
    expect(text).toContain(writing.instructions);

    // Adding it again changes nothing, and writes the instructions no second time.
    const again = await client.call<EcosystemAdded>("POST", `/api/agents/${agent.id}/ecosystems`, core(writing));
    expect(again).toMatchObject({ skills: [], instructions: "already" });
    expect(again.agent.skills.length).toBe(after.skills.length);
    expect((await instructionsOf(agent.id)).split("Writing ecosystem").length).toBe(2);
    // The agent keeps which ecosystems it was given, once each, for the Agents page.
    expect(after.ecosystems).toEqual(["writing"]);
    expect(again.agent.ecosystems).toEqual(["writing"]);
    expect((await client.agent(agent.id)).ecosystems).toEqual(["writing"]);
  });

  it("adds only the optional parts the person ticked", async () => {
    const agent = await client.createAgent({ start: false });
    const { agent: after } = await client.call<EcosystemAdded>("POST", `/api/agents/${agent.id}/ecosystems`, {
      id: "writing",
      skills: ["ux-copy"],
    });
    expect(after.skills).toContain("ux-copy");
    expect(after.skills).not.toContain("bluf");
  });

  it("keeps the person's own lines in the instructions, and adds the section after them", async () => {
    const agent = await client.createAgent({ start: false });
    await client.call("PUT", `/api/agents/${agent.id}/files/instructions`, { content: "My own line.\n" });
    await client.call("POST", `/api/agents/${agent.id}/ecosystems`, { id: "research", skills: [] });
    const text = await instructionsOf(agent.id);
    expect(text.startsWith("My own line.\n\n## Research (from the Research ecosystem)")).toBe(true);
  });

  it("leaves a workspace's skill to the workspace", async () => {
    const workspace = await client.call<GroupView>("POST", "/api/groups", { name: "Writers" });
    await client.call("POST", "/api/skills/from-catalog", { name: "teach" });
    await client.call("POST", `/api/groups/${workspace.id}/skills`, { name: "teach" });
    const agent = await client.createAgent({ groupId: workspace.id, start: false });

    const added = await client.call<EcosystemAdded>("POST", `/api/agents/${agent.id}/ecosystems`, {
      id: "writing",
      skills: ["teach", "bluf"],
    });
    expect(added.skills).toEqual(["bluf"]);
    expect(added.agent.skills).not.toContain("teach");
    expect(added.agent.inheritedSkills).toContain("teach");
  });

  it("never puts anything on the shelf, and needs the right to change agents", async () => {
    const workspace = await client.call<GroupView>("POST", "/api/groups", { name: "Omar's workspace" });
    await client.call("POST", `/api/groups/${workspace.id}/invitations`, { email: "omar@example.com", role: "owner" });
    await omar.call("GET", "/api/me");
    const agent = await client.createAgent({ groupId: workspace.id, start: false });
    const shelfBefore = (await client.call<{ name: string }[]>("GET", "/api/skills")).map((each) => each.name).sort();

    // Omar, an Owner of the workspace but not of this Catervas, may not fill its shelf himself.
    await expect(omar.call("POST", "/api/skills/from-catalog", { name: "doublecheck" })).rejects.toMatchObject({ status: 403 });
    const added = await omar.call<EcosystemAdded>("POST", `/api/agents/${agent.id}/ecosystems`, {
      id: "research",
      skills: ["doublecheck"],
    });
    expect(added.agent.skills).toContain("doublecheck");
    // The shelf is as it was.
    expect((await client.call<{ name: string }[]>("GET", "/api/skills")).map((each) => each.name).sort()).toEqual(shelfBefore);

    // As a Member, Omar may not add a bundle at all.
    await client.call("PUT", `/api/groups/${workspace.id}/members/omar`, { role: "member" });
    await expect(
      omar.call("POST", `/api/agents/${agent.id}/ecosystems`, { id: "writing", skills: ["bluf"] }),
    ).rejects.toMatchObject({ status: 403 });
  });

  it("refuses what the ecosystem does not offer and an unknown ecosystem", async () => {
    const agent = await client.createAgent({ start: false });
    const add = (body: object) => client.call("POST", `/api/agents/${agent.id}/ecosystems`, body);
    await expect(add({ id: "writing", skills: ["commit"] })).rejects.toMatchObject({ status: 400 });
    await expect(add({ id: "cooking", skills: [] })).rejects.toMatchObject({ status: 404 });
    // Nothing was given by a refused request.
    const view = await client.call<AgentView>("GET", `/api/agents/${agent.id}`);
    expect([...view.skills].sort()).toEqual([...FILE_SKILLS].sort());
  });
});
