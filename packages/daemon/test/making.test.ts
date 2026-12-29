import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { agentPaths } from "@catervas/core";
import { JOBS_CONNECTOR, startDaemon, WORKSPACE_CONNECTOR, type AgentView, type GroupView, type JobSummary, type LoopView, type SessionView } from "../src/index.js";
import { Client, sleep, tempHome, type Connector } from "./helpers.js";

/**
 * A job or a loop that an agent writes from the person's words (user test, F96, F104 and F116). Until it is made, its
 * conversation says so, for Schedule and the Loops tab, and the settings that the person chose on New job reach the job.
 */

const home = tempHome();
let port = 0;
let client: Client;
let group: GroupView;
let agent: AgentView;

const boot = async () => {
  const daemon = await startDaemon({ home, port });
  port = daemon.port;
  return new Client(daemon);
};

beforeAll(async () => {
  client = await boot();
  group = await client.call<GroupView>("POST", "/api/groups", { name: "Shop" });
  agent = await client.createAgent({ name: "Ada", groupId: group.id, approvals: "auto-all" });
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
});

/** The message that New job on the Schedule page sends (newJobMessage in packages/web). */
const newJob = (words: string, runner = "Ada") =>
  [
    "Set up a new job in this workspace with create_job, for what I describe below. I chose these settings on the Schedule page, so use them exactly and do not ask me about them:",
    '- schedule: {"days":[1,2,3,4,5],"time":"08:30"}',
    `- runner: "${runner}" (it runs on Fake)`,
    '- effort: "medium"',
    "- model: leave it out, so the job uses the agent's own model",
    "- on: false, so that it does not run before I have checked its steps",
    "Write the steps yourself and give the job a short name. If what a step should do is unclear, ask me first. When the job is made, tell me its name in one sentence.",
    "",
    words,
  ].join("\n");

const sessionOf = async (id: string) => (await client.call<(SessionView & { making?: string })[]>("GET", `/api/agents/${agent.id}/sessions`)).find((each) => each.id === id)!;

/** Send New job's message in a new conversation, and wait for the end of a reply that makes no job. */
async function asked(words = "Count the orders."): Promise<string> {
  const session = await client.newSession(agent.id);
  await client.ask(agent.id, session.id, newJob(`${words}\nfake: forget`));
  return session.id;
}

/** Call a tool of one of the agent's connectors from a conversation, as its harness does. */
async function tool(sessionId: string, connector: string, name: string, args: Record<string, unknown>): Promise<any> {
  const listed = JSON.parse(await client.ask(agent.id, (await client.newSession(agent.id)).id, "connectors")) as Connector[];
  const server = listed.find((each) => each.name === connector)!;
  const headers = Object.fromEntries(server.headers.map((each) => [each.name.toLowerCase(), each.value]));
  const response = await fetch(server.url, {
    method: "POST",
    // Each conversation is given its own id in the connector's headers, so the harness sends it only where it was given one.
    headers: { "content-type": "application/json", ...headers, ...(headers["x-catervas-conversation"] && { "x-catervas-conversation": sessionId }) },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const result = (await response.json()).result;
  return result.isError ? { error: result.content[0].text } : JSON.parse(result.content[0].text);
}
const createJob = (sessionId: string, args: Record<string, unknown> = {}) =>
  tool(sessionId, WORKSPACE_CONNECTOR, "create_job", { name: "Orders", steps: [{ key: "count", kind: "task", instructions: "Count the orders." }], ...args });
const jobOf = async (id: string) => (await client.call<JobSummary[]>("GET", `/api/groups/${group.id}/jobs`)).find((each) => each.id === id)!;

describe("a job that an agent writes from New job", () => {
  it("is in preparation from the message until the agent makes it, also after Catervas starts again", async () => {
    const session = await client.newSession(agent.id);
    await client.prompt(agent.id, session.id, newJob("Count the orders.\nfake: until go-write"));
    await client.waitForAgent(agent.id, (view) => view.activity === "busy");
    expect(await sessionOf(session.id)).toMatchObject({ status: "working", making: "job" });
    fs.writeFileSync(path.join(agentPaths(agent.id, home).home, ".fake", "go-write"), "");
    await client.waitForAgent(agent.id, (view) => view.activity !== "busy");
    expect((await sessionOf(session.id)).making).toBeUndefined();

    const unmade = await asked();
    expect(await sessionOf(unmade)).toMatchObject({ status: "done", making: "job" });
    await client.daemon.close();
    client = await boot();
    await client.waitForAgent(agent.id, (view) => view.state === "running");
    expect((await sessionOf(unmade)).making).toBe("job");
    const ordinary = await client.newSession(agent.id);
    await client.ask(agent.id, ordinary.id, "hello");
    expect((await sessionOf(ordinary.id)).making).toBeUndefined();
  });

  it("is no longer in preparation when the person settles its thread", async () => {
    const session = await asked();
    expect((await sessionOf(session)).making).toBe("job");
    await client.call("POST", `/api/agents/${agent.id}/sessions/${session}/settle`);
    expect((await sessionOf(session)).making).toBeUndefined();
  });

  it("gets the time and the effort that the person chose when the agent leaves them out", async () => {
    const made = await createJob(await asked());
    expect(made.error).toBeUndefined();
    expect(await jobOf(made.id)).toMatchObject({ schedule: { days: [1, 2, 3, 4, 5], time: "08:30" }, effort: "medium", on: false, agent: { id: agent.id } });
    expect(made.message).toContain("The person chose these settings on the Schedule page, so Catervas put them on the job");
  });

  it("gets the person's settings in place of others that the agent chose", async () => {
    const session = await asked();
    const made = await createJob(session, { schedule: { days: "every day", time: "06:00" }, effort: "low", on: true });
    expect(await jobOf(made.id)).toMatchObject({ schedule: { days: [1, 2, 3, 4, 5], time: "08:30" }, effort: "medium", on: false });
    // The settings are for this one job, and not for a later one of the same conversation.
    const later = await createJob(session, { name: "Later", schedule: { days: "every day", time: "06:00" } });
    expect(await jobOf(later.id)).toMatchObject({ schedule: { time: "06:00" }, on: true });
  });

  it("keeps what the agent says after the person wrote again, and gets only what is left out", async () => {
    const session = await asked();
    await client.ask(agent.id, session, "Make it ten o'clock.");
    const made = await createJob(session, { schedule: { days: "weekdays", time: "10:00" } });
    expect(await jobOf(made.id)).toMatchObject({ schedule: { time: "10:00" }, effort: "medium", on: false });
  });

  it("stays with the agent that makes it when that agent may not give it to the one chosen", async () => {
    const other = await client.createAgent({ name: "Bo", groupId: group.id, start: false });
    const session = await client.newSession(agent.id);
    await client.ask(agent.id, session.id, newJob("Count the orders.\nfake: forget", other.name));
    const made = await createJob(session.id);
    expect(made.error).toBeUndefined();
    expect(await jobOf(made.id)).toMatchObject({ schedule: { time: "08:30" }, on: false, agent: { id: agent.id } });
  });

  it("is still refused without a time in a conversation that did not come from New job", async () => {
    const session = await client.newSession(agent.id);
    await client.ask(agent.id, session.id, "hello");
    expect((await createJob(session.id)).error).toContain("Say when the job wakes up");
  });
});

describe("a loop that an agent writes from the person's words", () => {
  const describeLoop = async (words: string) => {
    const { sessionId } = await client.call<{ sessionId: string }>("POST", `/api/agents/${agent.id}/loops/describe`, { words });
    await client.waitForEvents(agent.id, (events) => events.some((stored) => stored.sessionId === sessionId && stored.event.type === "turn.end"));
    return sessionId;
  };
  const save = (sessionId: string) => tool(sessionId, JOBS_CONNECTOR, "save_loop", { name: "Issues", work: "Fix one issue.", go_on: "Is there one more?" });

  it("is in preparation until the agent saves it, and stays so when the agent ends without it", async () => {
    expect((await sessionOf(await describeLoop("Fix the issues.\nfake: save"))).making).toBeUndefined();
    expect((await client.call<LoopView[]>("GET", `/api/agents/${agent.id}/loops`)).map((each) => each.name)).toContain("Loop from words");
    const unsaved = await describeLoop("Fix the issues.");
    expect(await sessionOf(unsaved)).toMatchObject({ status: "done", making: "loop" });
    // A loop saved in another conversation is not this one.
    await save((await client.newSession(agent.id)).id);
    await sleep(100);
    expect((await sessionOf(unsaved)).making).toBe("loop");
    await save(unsaved);
    expect((await sessionOf(unsaved)).making).toBeUndefined();
  });
});
