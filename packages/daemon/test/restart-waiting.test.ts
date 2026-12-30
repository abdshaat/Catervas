import fs from "node:fs";
import { getAdapter } from "@catervas/adapters";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AgentView, GroupView } from "../src/index.js";
import { phoneAgent } from "../src/phones/phone-views.js";
import type { Store } from "../src/store.js";
import { Client, boot, reply, sleep, tempHome } from "./helpers.js";

/**
 * A change that a running agent takes only at its next start. Only the page that made the change once said so, and it
 * forgot it on a reload (F31 of the user test of 29 December 2026). Catervas itself keeps it now, so that every page, a
 * second tab and the phone say the same.
 */
let home: string;
let client: Client;
/** A program that reads its skills only at its start: there a skill waits. With the others it does not (skills-live.test.ts). */
const fake = getAdapter("fake")!;
const live = fake.readsNewSkills;

beforeEach(async () => {
  home = tempHome();
  client = await boot(home);
});
afterEach(async () => {
  fake.readsNewSkills = live;
  await client.destroyAll();
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

const waits = async (agentId: string) => (await client.agent(agentId)).restartWaiting;
const change = (agentId: string, body: Record<string, unknown>) => client.call<AgentView>("PATCH", `/api/agents/${agentId}`, body);
const skill = (name: string) => client.call("POST", "/api/skills", { name, description: "A test skill.", body: "Words." });

describe("changes that wait for a restart of a running agent", () => {
  it("are kept by Catervas, also when Catervas itself starts again, until the agent starts", async () => {
    const agent = await client.createAgent();
    expect(await waits(agent.id)).toBeUndefined();
    expect((await change(agent.id, { approvals: "auto-read" })).restartWaiting).toEqual({ itself: false });
    await client.daemon.close();
    client = await boot(home);
    await client.waitForAgent(agent.id, (view) => view.state === "running");
    expect(await waits(agent.id)).toEqual({ itself: false });
    await client.call("POST", `/api/agents/${agent.id}/restart`);
    expect(await waits(agent.id)).toBeUndefined();
  });

  it("are the changes that need one, and no others", async () => {
    const agent = await client.createAgent();
    await change(agent.id, { name: "Harbour" });
    await change(agent.id, { autostart: true });
    await change(agent.id, { approvals: "ask" });
    expect(await waits(agent.id)).toBeUndefined();
    await change(agent.id, { prTemplate: "What changed" });
    expect(await waits(agent.id)).toEqual({ itself: false });
  });

  it("wait no more when the person sets the choice back to what the agent started with", async () => {
    const agent = await client.createAgent();
    await change(agent.id, { approvals: "auto-read" });
    expect((await change(agent.id, { approvals: "ask" })).restartWaiting).toBeUndefined();
    // Two changes: setting one of them back leaves the other.
    await change(agent.id, { approvals: "auto-read" });
    await change(agent.id, { prTemplate: "What changed" });
    expect((await change(agent.id, { approvals: "ask" })).restartWaiting).toEqual({ itself: false });
    expect((await change(agent.id, { prTemplate: null })).restartWaiting).toBeUndefined();
  });

  it("still wait when a skill was added too, although the choice is back", async () => {
    fake.readsNewSkills = undefined;
    await skill("house-style");
    const agent = await client.createAgent();
    await client.call("POST", `/api/agents/${agent.id}/skills`, { name: "house-style" });
    await change(agent.id, { approvals: "auto-read" });
    expect((await change(agent.id, { approvals: "ask" })).restartWaiting).toEqual({ itself: false });
  });

  it("are said no more after the person closed the notice, until something else changes", async () => {
    const agent = await client.createAgent();
    const close = () => client.call<AgentView>("POST", `/api/agents/${agent.id}/restart-waiting/close`);
    await change(agent.id, { approvals: "auto-read" });
    expect((await close()).restartWaiting).toBeUndefined();
    await client.daemon.close();
    client = await boot(home);
    await client.waitForAgent(agent.id, (view) => view.state === "running");
    expect(await waits(agent.id)).toBeUndefined();
    // Back to what the agent started with: nothing waits, so nothing is said.
    expect((await change(agent.id, { approvals: "ask" })).restartWaiting).toBeUndefined();
    expect((await change(agent.id, { prTemplate: "What changed" })).restartWaiting).toEqual({ itself: false });
    // Closing it with nothing to close is no fault.
    await close();
    expect((await close()).restartWaiting).toBeUndefined();
  });

  it("can be closed when an older Catervas noted them, which kept only the number of the run", async () => {
    const agent = await client.createAgent();
    const { store } = client.daemon.manager as unknown as { store: Store };
    store.setHostSetting(`restart-waiting/${agent.id}`, String(store.getAgent(agent.id)!.epoch));
    expect(await waits(agent.id)).toEqual({ itself: false });
    await client.call("POST", `/api/agents/${agent.id}/restart-waiting/close`);
    expect(await waits(agent.id)).toBeUndefined();
  });

  it("are not said of an agent that is stopped", async () => {
    const agent = await client.createAgent({ start: false });
    await change(agent.id, { approvals: "auto-read" });
    expect(await waits(agent.id)).toBeUndefined();
    await client.call("POST", `/api/agents/${agent.id}/start`);
    expect(await waits(agent.id)).toBeUndefined();
  });

  it("come from skills too, for the agent itself and for each agent of a workspace", async () => {
    fake.readsNewSkills = undefined;
    await skill("house-style");
    const group = await client.call<GroupView>("POST", "/api/groups", { name: "Harbour Bakery" });
    const first = await client.createAgent({ groupId: group.id });
    const second = await client.createAgent({ groupId: group.id });
    await client.call("POST", `/api/agents/${first.id}/skills`, { name: "house-style" });
    expect(await waits(first.id)).toEqual({ itself: false });
    expect(await waits(second.id)).toBeUndefined();
    await client.call("POST", `/api/agents/${first.id}/restart`);
    await client.call("DELETE", `/api/agents/${first.id}/skills/house-style`);
    expect(await waits(first.id)).toEqual({ itself: false });
    await client.call("POST", `/api/groups/${group.id}/skills`, { name: "house-style" });
    expect(await waits(second.id)).toEqual({ itself: false });
  });

  it("say that Catervas restarts the agent itself, where it does, and reach the phone", async () => {
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    await client.prompt(agent.id, session.id, "stream 200 30");
    await client.waitForEvents(agent.id, (all) => reply(all).includes("chunk 2 "));
    await (client.daemon.manager as unknown as { restartToConnect(id: string, what: string[]): Promise<void> }).restartToConnect(agent.id, ["Gmail"]);
    expect(await waits(agent.id)).toEqual({ itself: true });
    expect(phoneAgent(await client.agent(agent.id)).restartWaiting).toEqual({ itself: true });
    // The person does not want to wait.
    await client.call("POST", `/api/agents/${agent.id}/restart`);
    await sleep(100);
    expect(await waits(agent.id)).toBeUndefined();
  });
});
