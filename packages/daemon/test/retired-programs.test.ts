import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { agentPaths, type GroupSpec, type ModelCenterView, type StoredEvent } from "@catervas/core";
import { workspaceRunner } from "../src/context/cleanup.js";
import type { AgentView, GroupView, SessionView } from "../src/index.js";
import type { Store } from "../src/store.js";
import { Client, boot, tempHome } from "./helpers.js";

/**
 * Cato (the program Goose) and Hermes left Catervas (owner, 21 December 2026). An agent made on one of them stays, with
 * its conversations and files, says plainly why it cannot start, is passed over where Catervas chooses an agent, and
 * can be deleted.
 */

let home: string;
let client: Client;
const store = () => (client.daemon.manager as unknown as { store: Store }).store;

beforeAll(async () => {
  home = tempHome();
  client = await boot(home);
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

/** Turn a stand-in agent into one made on a program that left, and start Catervas again, as an update does. */
async function updateWithAgentOn(program: string, agentId: string): Promise<void> {
  const { spec } = store().getAgent(agentId)!;
  store().updateSpec({ ...spec, harness: { id: program } });
  await client.daemon.close();
  client = await boot(home);
}

describe("an agent whose program left Catervas", () => {
  let group: GroupView;
  let agent: AgentView;
  let session: SessionView;

  beforeAll(async () => {
    group = await client.call<GroupView>("POST", "/api/groups", { name: "Old project" });
    agent = await client.createAgent({ name: "old-cato", groupId: group.id });
    session = await client.newSession(agent.id);
    expect(await client.ask(agent.id, session.id, "hello from before")).toBe("echo: hello from before");
    await updateWithAgentOn("goose", agent.id);
  });

  it("is stopped by the update, although it ran, and stays in its workspace", async () => {
    const now = await client.agent(agent.id);
    expect(now).toMatchObject({ state: "stopped", harness: { id: "goose" }, group: { id: group.id } });
    expect(now.retired).toEqual({ program: "Cato", why: expect.stringContaining("Catervas no longer runs Cato.") });
  });

  it("keeps its conversations and files to read", async () => {
    const sessions = await client.call<SessionView[]>("GET", `/api/agents/${agent.id}/sessions`);
    expect(sessions.map((each) => each.id)).toContain(session.id);
    const events: StoredEvent[] = await client.events(agent.id);
    expect(JSON.stringify(events)).toContain("hello from before");
    expect(fs.existsSync(agentPaths(agent.id, home).workspace)).toBe(true);
  });

  it("refuses to start, and a message, with the reason and what to do", async () => {
    const refusal = { status: 400, message: expect.stringContaining("make a new agent on Claude Code or Codex") };
    await expect(client.call("POST", `/api/agents/${agent.id}/start`)).rejects.toMatchObject(refusal);
    expect((await client.agent(agent.id)).state).toBe("stopped");
    // Another start of Catervas does not try it either.
    await client.daemon.close();
    client = await boot(home);
    expect(await client.agent(agent.id)).toMatchObject({ state: "stopped", error: null });
  });

  it("says the same in its Model center", async () => {
    const center = await client.call<ModelCenterView>("GET", `/api/agents/${agent.id}/model-center`);
    expect(center.agent).toMatchObject({ program: "Cato", kinds: [], sourceId: null, why: expect.stringContaining("no longer runs Cato") });
  });

  it("is passed over for the workspace's own jobs, its goal and the program of a new workspace", async () => {
    const other = await client.createAgent({ name: "still-here", groupId: group.id, start: false });
    const members = [{ id: agent.id, harness: { id: "goose" } }, { id: other.id, harness: { id: "fake" } }];
    expect(workspaceRunner(members)).toBe(other.id);
    expect(workspaceRunner(members.slice(0, 1))).toBeNull();
    expect((await client.call<{ agent: { id: string } | null }>("GET", `/api/groups/${group.id}/goal`)).agent).toMatchObject({ id: other.id });
    // The newest agent is on a program that left; the one before it decides.
    const newest = await client.createAgent({ name: "newest", start: false });
    store().updateSpec({ ...store().getAgent(newest.id)!.spec, harness: { id: "hermes" } });
    const made = await client.call<GroupView>("POST", "/api/groups", { name: "After", firstAgent: true });
    expect((await client.agent(made.members[0]!)).harness.id).toBe("fake");
  });

  it("leaves its jobs saved, which say that they need another agent and start no run until they get one", async () => {
    const steps = [{ key: "work", kind: "task", title: "Work", instructions: "Say hello." }];
    const helper = await client.createAgent({ name: "job-runner", groupId: group.id });
    const job = await client.call<{ id: string }>("POST", `/api/groups/${group.id}/jobs`, { name: "Morning", schedule: { days: [1, 2, 3, 4, 5], time: "09:00" }, steps, runner: helper.id });
    const read = () => client.call<{ problems: string[]; agent: { id: string } | null }>("GET", `/api/jobs/${job.id}`);
    expect((await read()).problems).toEqual([]);
    store().updateSpec({ ...store().getAgent(helper.id)!.spec, harness: { id: "hermes" } });
    expect((await read()).problems).toEqual(["job-runner runs this job, but Catervas no longer runs Hermes. Choose another agent for the job."]);
    await expect(client.call("POST", `/api/jobs/${job.id}/run`)).rejects.toMatchObject({ status: 409, message: expect.stringContaining("Choose another agent for the job.") });
    const other = await client.createAgent({ name: "job-runner-two", groupId: group.id, start: false });
    await client.call("PUT", `/api/jobs/${job.id}`, { name: "Morning", schedule: { days: [1, 2, 3, 4, 5], time: "09:00" }, steps, runner: other.id });
    expect((await read()).problems).toEqual([]);
  });

  it("cannot be made any more", async () => {
    await expect(client.createAgent({ harness: { id: "hermes" } })).rejects.toMatchObject({ status: 400, message: expect.stringContaining("no longer runs Hermes") });
    await expect(client.call("POST", `/api/agents/${agent.id}/duplicate`)).rejects.toMatchObject({ status: 400 });
  });

  it("can be deleted", async () => {
    await client.call("DELETE", `/api/agents/${agent.id}`);
    expect((await client.call<AgentView[]>("GET", "/api/agents")).some((each) => each.id === agent.id)).toBe(false);
    expect(fs.existsSync(path.dirname(agentPaths(agent.id, home).home))).toBe(false);
  });
});

describe("an agent with an empty Model center", () => {
  it("is known to have a model by another way once it finished a reply, so that its chat keeps the message box", async () => {
    const group = await client.call<GroupView>("POST", "/api/groups", { name: "Signed in elsewhere" });
    const agent = await client.createAgent({ name: "terminal-sign-in", groupId: group.id });
    const answered = async () => (await client.call<ModelCenterView>("GET", `/api/agents/${agent.id}/model-center`)).agent;
    expect(await answered()).toMatchObject({ sourceId: null, answered: false });
    const session = await client.newSession(agent.id);
    // A refused message is no reply: the agent still has no model.
    await client.ask(agent.id, session.id, "needs-sign-in").catch(() => undefined);
    expect(await answered()).toMatchObject({ answered: false });
    await client.ask(agent.id, session.id, "hello");
    expect(await answered()).toMatchObject({ sourceId: null, answered: true });
  });
});

describe("a workspace saved before the default agent left", () => {
  it("reads as one that is owed no agent", () => {
    const group = store().listGroups()[0]!.spec as GroupSpec;
    store().saveGroup({ ...group, defaultCato: "made" } as unknown as GroupSpec);
    expect(store().listGroups().find((each) => each.spec.id === group.id)!.spec.firstAgent).toBe("no");
  });
});
