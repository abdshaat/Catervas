import fs from "node:fs";
import path from "node:path";
import { getAdapter } from "@catervas/adapters";
import { agentPaths } from "@catervas/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentView, EcosystemAdded, GroupView } from "../src/index.js";
import { Client, boot, reply, tempHome } from "./helpers.js";

/**
 * A skill reaches an agent that runs, with no restart: Claude Code, Codex and Antigravity CLI read their skills folder
 * again while they run (measured 30 December 2026). What the agent possibly uses in its work leaves only after the work.
 */
let home: string;
let client: Client;
const fake = getAdapter("fake")!;
const live = fake.readsNewSkills;

beforeEach(async () => {
  home = tempHome();
  client = await boot(home);
  await shelve("house-style");
});
afterEach(async () => {
  fake.readsNewSkills = live;
  await client.destroyAll();
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

const shelve = (name: string, body = "Words.") => client.call("POST", "/api/skills", { name, description: "A test skill.", body });
const give = (agentId: string, name = "house-style") => client.call<AgentView>("POST", `/api/agents/${agentId}/skills`, { name });
const take = (agentId: string, name = "house-style") => client.call<AgentView>("DELETE", `/api/agents/${agentId}/skills/${name}`);
const waits = async (agentId: string) => (await client.agent(agentId)).restartWaiting;
const folder = (agentId: string, ...place: string[]) => path.join(agentPaths(agentId, home).home, ".fake", "skills", ...place);
const has = (agentId: string, name = "house-style") => fs.existsSync(folder(agentId, name, "SKILL.md"));
/** The skills that the agent's program finds, asked in a thread that was open already. */
const seen = async (agentId: string, sessionId: string) => (await client.ask(agentId, sessionId, "skills")).split(",");

/** An agent in the middle of a reply that goes on for some seconds. */
async function working(input: Record<string, unknown> = {}): Promise<AgentView> {
  const agent = await client.createAgent(input);
  const session = await client.newSession(agent.id);
  await client.prompt(agent.id, session.id, "stream 60 50");
  await client.waitForEvents(agent.id, (all) => reply(all).includes("chunk 2 "));
  return agent;
}
const workEnds = (agentId: string) => client.waitForEvents(agentId, (all) => all.some((each) => each.event.type === "turn.end"));

describe("a skill of a running agent", () => {
  it("is there in a thread that is open, with no restart", async () => {
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    expect(await seen(agent.id, session.id)).not.toContain("house-style");
    expect((await give(agent.id)).restartWaiting).toBeUndefined();
    expect(await seen(agent.id, session.id)).toContain("house-style");
    expect((await take(agent.id)).restartWaiting).toBeUndefined();
    expect(await seen(agent.id, session.id)).not.toContain("house-style");
  });

  it("comes from its workspace too, for each agent there", async () => {
    const group = await client.call<GroupView>("POST", "/api/groups", { name: "Harbour Bakery" });
    const agents = [await client.createAgent({ groupId: group.id }), await client.createAgent({ groupId: group.id })];
    await client.call("POST", `/api/groups/${group.id}/skills`, { name: "house-style" });
    for (const { id } of agents) expect([has(id), await waits(id)]).toEqual([true, undefined]);
    await client.call("DELETE", `/api/groups/${group.id}/skills/house-style`);
    for (const { id } of agents) expect([has(id), await waits(id)]).toEqual([false, undefined]);
  });

  it("comes at once while the agent works, and leaves only when the work ends", async () => {
    await shelve("later");
    const agent = await client.createAgent();
    await give(agent.id);
    const session = await client.newSession(agent.id);
    await client.prompt(agent.id, session.id, "stream 60 50");
    await client.waitForEvents(agent.id, (all) => reply(all).includes("chunk 2 "));
    await take(agent.id);
    await give(agent.id, "later");
    expect([has(agent.id), has(agent.id, "later")]).toEqual([true, true]);
    expect(await waits(agent.id)).toBeUndefined();
    await workEnds(agent.id);
    await vi.waitFor(() => expect(has(agent.id)).toBe(false), 5_000);
    expect(has(agent.id, "later")).toBe(true);
  });

  it("leaves after the work also when Catervas started again meanwhile", async () => {
    const agent = await working();
    await give(agent.id);
    await take(agent.id);
    expect(has(agent.id)).toBe(true);
    await client.daemon.close();
    client = await boot(home);
    await workEnds(agent.id);
    await vi.waitFor(() => expect(has(agent.id)).toBe(false), 5_000);
  });

  it("is there when it was added while the agent started", async () => {
    const agent = await client.createAgent({ start: false });
    const started = client.call("POST", `/api/agents/${agent.id}/start`);
    // From here on, the start has copied the skills that the agent had before.
    await vi.waitFor(() => expect(has(agent.id, "pdf")).toBe(true), { timeout: 10_000, interval: 1 });
    await give(agent.id);
    await started;
    expect([has(agent.id), await waits(agent.id)]).toEqual([true, undefined]);
  });

  it("takes the place of the workspace's one of the same name", async () => {
    const group = await client.call<GroupView>("POST", "/api/groups", { name: "Harbour Bakery" });
    await client.call("POST", `/api/groups/${group.id}/skills`, { name: "house-style" });
    const agent = await client.createAgent({ groupId: group.id });
    const text = () => fs.readFileSync(folder(agent.id, "house-style", "SKILL.md"), "utf8");
    await client.call("DELETE", "/api/skills/house-style");
    await shelve("house-style", "Newer words.");
    expect(text()).not.toContain("Newer words.");
    await give(agent.id);
    expect(text()).toContain("Newer words.");
    // Without its own one, it uses the workspace's again.
    await take(agent.id);
    expect(text()).not.toContain("Newer words.");
  });

  it("leaves the other skills as the agent has them", async () => {
    const agent = await client.createAgent();
    fs.appendFileSync(folder(agent.id, "pdf", "SKILL.md"), "The agent's note.\n");
    await give(agent.id);
    expect(fs.readFileSync(folder(agent.id, "pdf", "SKILL.md"), "utf8")).toContain("The agent's note.");
  });
});

describe("a skill that cannot reach a running agent", () => {
  it("waits for a restart, and Catervas says so, when the copy fails", async () => {
    const agent = await client.createAgent();
    const elsewhere = path.join(home, "elsewhere");
    fs.mkdirSync(elsewhere);
    fs.rmSync(folder(agent.id), { recursive: true });
    fs.symlinkSync(elsewhere, folder(agent.id));
    expect((await give(agent.id)).restartWaiting).toEqual({ itself: false });
    expect(fs.readdirSync(elsewhere)).toEqual([]);
  });

  it("waits for a restart where the program reads its skills only at its start", async () => {
    fake.readsNewSkills = undefined;
    const agent = await client.createAgent();
    expect((await give(agent.id)).restartWaiting).toEqual({ itself: false });
    expect(has(agent.id)).toBe(false);
  });
});

describe("a ready-made set for a running agent", () => {
  it("needs no restart, also with its lines in the instructions", async () => {
    const agent = await client.createAgent();
    const added = await client.call<EcosystemAdded>("POST", `/api/agents/${agent.id}/ecosystems`, { id: "software-development", skills: ["test-driven-development"] });
    expect(added.instructions).toBe("written");
    expect([has(agent.id, "test-driven-development"), added.agent.restartWaiting]).toEqual([true, undefined]);
  });
});
