import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { catervasOpening, GroupSpec, type StoredEvent } from "@catervas/core";
import { startDaemon, type AgentView, type GoalView, type GroupView, type SessionView } from "../src/index.js";
import { isGoalToolName } from "../src/manager.js";
import { Client, sleep, tempHome } from "./helpers.js";

/**
 * A workspace may hold several agents that the person talks to, beside any
 * number of agents that only run jobs (owner, 7 December 2026; from
 * 26 November 2026 it held only one). They form no team. What Catervas tells
 * the workspace's agent, the goal the person sets, comes to it as notices. The
 * cards it was given until threads (19 December 2026) left with the board. The stand-in harness uses the workspace tools as "catervas ..."
 * at the start of a message tells it to, and answers a notice as a line
 * "fake: ..." in it says; see its own notes.
 */

const home = tempHome();
let client: Client;
let counter = 0;

beforeAll(async () => {
  const daemon = await startDaemon({ home, port: 0, notices: { limits: { tickMs: 300 } } });
  client = new Client(daemon);
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

const newGroup = () => client.call<GroupView>("POST", "/api/groups", { name: `One agent ${++counter}` });
const goal = (groupId: string) => client.call<GoalView>("GET", `/api/groups/${groupId}/goal`);

async function refused(work: Promise<unknown>): Promise<{ status: number; message: string }> {
  try {
    await work;
  } catch (error) {
    return { status: (error as { status: number }).status, message: (error as Error).message };
  }
  throw new Error("It was not refused.");
}

/** Everything an agent was sent, as the messages of the "user" side of its conversations, whole and in order. */
function received(events: StoredEvent[]): { sessionId: string | null; text: string }[] {
  const out: { sessionId: string | null; text: string }[] = [];
  let open = false;
  for (const { event, sessionId } of events) {
    if (event.type === "message.delta" && event.role === "user") {
      if (open && out[out.length - 1]!.sessionId === sessionId) out[out.length - 1]!.text += event.text;
      else out.push({ sessionId, text: event.text });
      open = true;
    } else {
      open = false;
    }
  }
  return out;
}

/** Wait until Catervas has sent an agent something that holds these words, and give it back. */
async function waitForNotice(agentId: string, words: string, timeoutMs = 10_000): Promise<{ sessionId: string | null; text: string }> {
  const matches = (text: string) => catervasOpening(text) !== null && text.includes(words);
  const events = await client.waitForEvents(agentId, (all) => received(all).some((each) => matches(each.text)), timeoutMs);
  return received(events).find((each) => matches(each.text))!;
}

async function waitForGoal(groupId: string, done: (view: GoalView) => boolean, timeoutMs = 10_000): Promise<GoalView> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const view = await goal(groupId);
    if (done(view)) return view;
    if (Date.now() > deadline) throw new Error(`Timed out. Goal: ${JSON.stringify(view)}`);
    await sleep(25);
  }
}

describe("several agents in each workspace", () => {
  it("makes a second agent the person talks to beside the first, and agents that only run jobs", async () => {
    const group = await newGroup();
    const first = await client.createAgent({ name: `First${counter}`, groupId: group.id, start: false });
    const second = await client.createAgent({ name: `Second${counter}`, groupId: group.id, start: false });
    expect(second.jobsOnly).toBe(false);
    const jobs = await client.createAgent({ name: `Jobs${counter}`, groupId: group.id, start: false, jobsOnly: true });
    expect(jobs.jobsOnly).toBe(true);
    const names = (await client.call<AgentView[]>("GET", "/api/agents")).filter((agent) => agent.group?.id === group.id).map((agent) => agent.name);
    expect(names.sort()).toEqual([first.name, second.name, jobs.name].sort());
    // The goal goes to the oldest agent that the person talks to.
    expect((await goal(group.id)).agent).toMatchObject({ id: first.id });
  });

  it("keeps an agent to talk to when the first is deleted, and lets an agent that only runs jobs talk at any time", async () => {
    // The fault of 7 December 2026: a second agent was added beside Claude Code, Claude Code was deleted, and no agent was left to talk to.
    const group = await newGroup();
    const first = await client.createAgent({ name: `Claude${counter}`, groupId: group.id, start: false });
    const added = await client.createAgent({ name: `Added${counter}`, groupId: group.id, start: false });
    const jobs = await client.createAgent({ name: `Runner${counter}`, groupId: group.id, start: false, jobsOnly: true });
    const switched = await client.call<AgentView>("PATCH", `/api/agents/${jobs.id}`, { jobsOnly: false });
    expect(switched.jobsOnly).toBe(false);
    await client.call("DELETE", `/api/agents/${first.id}`);
    const left = (await client.call<AgentView[]>("GET", "/api/agents")).filter((agent) => agent.group?.id === group.id);
    expect(left.map((agent) => agent.id).sort()).toEqual([added.id, jobs.id].sort());
    expect(left.every((agent) => !agent.jobsOnly)).toBe(true);
    // The goal now goes to the oldest agent left.
    expect((await goal(group.id)).agent).toMatchObject({ id: added.id });
  });

  it("offers the goal tools through the workspace connection", async () => {
    const group = await newGroup();
    const agent = await client.createAgent({ name: `Tools${counter}`, groupId: group.id });
    const session = await client.newSession(agent.id);
    const servers = JSON.parse(await client.ask(agent.id, session.id, "connectors")) as { name: string }[];
    expect(servers.map((server) => server.name)).toContain("catervas-workspace");
    const reply = await client.ask(agent.id, session.id, "catervas read-goal");
    expect(reply).toContain("The person has set no goal");
  });

  it("reads a workspace saved with a team, keeping its goal", () => {
    const parsed = GroupSpec.parse({ id: "grp_old", ownerId: "local", name: "Old", team: { managerId: "ag_x", goal: "Ship it", goalSetAt: 5 } });
    expect(parsed.goal).toEqual({ text: "Ship it", setAt: 5 });
  });
});

describe("the goal", () => {
  it("is handed to the workspace's agent in a conversation of its own, and reported on", async () => {
    const group = await newGroup();
    const agent = await client.createAgent({ name: `Goal${counter}`, groupId: group.id, approvals: "auto-all" });
    await client.call("PATCH", `/api/groups/${group.id}`, { goal: "Write the plan.\nfake: goal done The plan is on the page Plan." });
    expect(await goal(group.id)).toMatchObject({ text: expect.stringContaining("Write the plan."), state: "not-started", agent: { id: agent.id } });
    await client.call("POST", `/api/groups/${group.id}/goal/start`);
    const notice = await waitForNotice(agent.id, "Write the plan.");
    expect(notice.text.startsWith("From Catervas:")).toBe(true);
    expect(notice.text).toContain("report_goal");
    const done = await waitForGoal(group.id, (view) => view.state === "done");
    expect(done.summary).toBe("The plan is on the page Plan.");
    const sessions = await client.call<SessionView[]>("GET", `/api/agents/${agent.id}/sessions`);
    const opened = sessions.find((each) => each.id === notice.sessionId)!;
    expect(opened.title).toBe("Goal · Write the plan.");
    expect(opened.fromCatervas).toBe(true);
    // The dashboard opens that thread from the goal, until the person deletes it.
    expect(done.sessionId).toBe(notice.sessionId);
    await client.call("DELETE", `/api/agents/${agent.id}/sessions/${notice.sessionId}`);
    expect((await goal(group.id)).sessionId).toBeNull();
  });

  it("names no thread before it is handed over, and names the new one after it is handed over again", async () => {
    const group = await newGroup();
    const agent = await client.createAgent({ name: `Again${counter}`, groupId: group.id, approvals: "auto-all" });
    await client.call("PATCH", `/api/groups/${group.id}`, { goal: "Paint the fence." });
    expect((await goal(group.id)).sessionId).toBeNull();
    await client.call("POST", `/api/groups/${group.id}/goal/start`);
    const first = await waitForGoal(group.id, (view) => view.sessionId !== null);
    expect(first.sessionId).toBe((await waitForNotice(agent.id, "Paint the fence.")).sessionId);
    await client.call("POST", `/api/groups/${group.id}/goal/start`);
    const second = await waitForGoal(group.id, (view) => view.sessionId !== null && view.sessionId !== first.sessionId);
    expect(second.state).toBe("working");
  });

  it("starts a stopped agent to hand it the goal", async () => {
    const group = await newGroup();
    const agent = await client.createAgent({ name: `Asleep${counter}`, groupId: group.id, start: false, approvals: "auto-all" });
    await client.call("PATCH", `/api/groups/${group.id}`, { goal: "Wake up for this." });
    await client.call("POST", `/api/groups/${group.id}/goal/start`);
    await waitForNotice(agent.id, "Wake up for this.");
    expect((await client.agent(agent.id)).state).toBe("running");
  });

  it("cannot be handed over in a workspace with no agent, or with no goal", async () => {
    const group = await newGroup();
    expect((await refused(client.call("POST", `/api/groups/${group.id}/goal/start`))).status).toBe(409);
    await client.call("PATCH", `/api/groups/${group.id}`, { goal: "Something" });
    const none = await refused(client.call("POST", `/api/groups/${group.id}/goal/start`));
    expect(none.message).toContain("Make the workspace's agent first");
  });

  it("is reported without asking the person, even by an agent set to ask", async () => {
    expect(isGoalToolName("mcp__catervas-workspace__report_goal")).toBe(true);
    expect(isGoalToolName("mcp__other__report_goal")).toBe(false);
    const group = await newGroup();
    const agent = await client.createAgent({ name: `Asks${counter}`, groupId: group.id, approvals: "ask" });
    await client.call("PATCH", `/api/groups/${group.id}`, { goal: "Tidy up." });
    const session = await client.newSession(agent.id);
    const reply = await client.ask(agent.id, session.id, "catervas ask-first goal working Half way.");
    expect(reply).toContain("Recorded.");
    expect((await goal(group.id)).summary).toBe("Half way.");
  });
});
