import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startDaemon, WORKSPACE_CONNECTOR, type AgentView, type GroupView } from "../src/index.js";
import { setDeleteWait } from "../src/workspace-mcp.js";
import { Client, sleep, tempHome } from "./helpers.js";
import type { Store } from "../src/store.js";

/**
 * Jobs set up by typing to an agent of a workspace: the agent describes the
 * job to its catervas-workspace connector, and Catervas keeps it on its own.
 * Whiteboards left Catervas for agents, so a job is made and changed with no whiteboard at all.
 */

let client: Client;
let billing: GroupView;
let website: GroupView;
let alice: AgentView;
let bob: AgentView;
let trusted: AgentView;
let carol: AgentView;

const servers = new Map<string, { url: string; authorization: string }>();

/** Call one of the workspace connector's tools the way the agent's harness would. */
async function rpc(agent: AgentView, method: string, params: Record<string, unknown>): Promise<any> {
  if (!servers.has(agent.id)) {
    const list = await client.connectors(agent.id);
    const server = list.find((each) => each.name === WORKSPACE_CONNECTOR)!;
    servers.set(agent.id, { url: server.url, authorization: server.headers[0]!.value });
  }
  const server = servers.get(agent.id)!;
  const response = await fetch(server.url, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: server.authorization },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  return (await response.json()).result;
}

async function tool(agent: AgentView, name: string, args: Record<string, unknown> = {}): Promise<any> {
  const result = await rpc(agent, "tools/call", { name, arguments: args });
  const text = result.content[0].text as string;
  return result.isError ? { error: text } : JSON.parse(text);
}

const group = async (id: string) => (await client.call<GroupView[]>("GET", "/api/groups")).find((each) => each.id === id)!;
/** A job as the Jobs screen reads it. */
const jobOf = (id: string) => client.call<any>("GET", `/api/jobs/${id}`);

/** The ticket job of the spec, as an agent would describe it. */
const ticketJob = {
  name: "Ticket fixer",
  schedule: { days: "weekdays", time: "09:00" },
  steps: [
    { key: "pick", kind: "task", title: "Pick a ticket", instructions: "Take the oldest open ticket labelled easy." },
    { key: "fix", kind: "task", title: "Fix it", instructions: "Fix the ticket on a new branch." },
    { key: "tests", kind: "check", title: "Tests pass?", instructions: "Do all the tests pass?", yes: "review", no: "fix", repeat: ["no"] },
    { key: "review", kind: "ask", instructions: "Shall I open the pull request?", allowChanges: true, approve: "open", changes: "fix" },
    { key: "open", kind: "task", instructions: "Open the pull request." },
  ],
};

beforeAll(async () => {
  client = new Client(await startDaemon({ home: tempHome(), port: 0 }));
  billing = await client.call<GroupView>("POST", "/api/groups", { name: "billing" });
  website = await client.call<GroupView>("POST", "/api/groups", { name: "website" });
  // A workspace holds one agent that the person talks to, alice; bob and trusted only run jobs.
  bob = await client.jobsAgent({ name: "bob", groupId: billing.id });
  trusted = await client.jobsAgent({ name: "trusted", groupId: billing.id, approvals: "auto-all" });
  alice = await client.createAgent({ name: "alice", groupId: billing.id });
  carol = await client.createAgent({ name: "carol", groupId: website.id });
});

afterAll(async () => {
  setDeleteWait(50_000);
  await client.destroyAll();
  await client.daemon.close();
});

describe("an agent setting up a job the person asked for", () => {
  it("offers the job tools on the workspace connector, with effort and no drawing", async () => {
    const { tools } = await rpc(alice, "tools/list", {});
    const names = tools.map((each: { name: string }) => each.name);
    expect(names).toEqual(expect.arrayContaining(["list_jobs", "read_job", "create_job", "update_job", "delete_job"]));
    const create = tools.find((each: { name: string }) => each.name === "create_job");
    expect(Object.keys(create.inputSchema.properties)).toEqual(expect.arrayContaining(["effort"]));
    expect(create.inputSchema.properties.board).toBeUndefined();
    const update = tools.find((each: { name: string }) => each.name === "update_job");
    expect(Object.keys(update.inputSchema.properties)).toEqual(expect.arrayContaining(["effort"]));
    expect(update.inputSchema.required).toEqual(["job"]);
    // Whiteboards left Catervas: no job tool takes a drawing or names a whiteboard, and none calls a page a document.
    for (const each of tools.filter((one: { name: string }) => names.includes(one.name) && /_jobs?$/.test(one.name))) {
      expect(Object.keys(each.inputSchema.properties ?? {}), each.name).not.toEqual(expect.arrayContaining(["draw_on"]));
      expect(Object.keys(each.inputSchema.properties ?? {}), each.name).not.toEqual(expect.arrayContaining(["remove_drawing"]));
      expect(each.description).not.toMatch(/whiteboard|drawing|drawn|document/i);
    }
    // The instructions send the agent to create_job for anything on a schedule; how jobs work is in create_job's own
    // description, because Claude Code cuts the instructions at 4,096 characters.
    const hello = await rpc(alice, "initialize", { protocolVersion: "2025-06-18" });
    expect(hello.instructions).toContain("Anything that should happen on a schedule");
    expect(hello.instructions).toContain("a job, with create_job");
    expect(hello.instructions).not.toContain("Jobs are drawn on the workspace's whiteboards");
    expect(create.description).toContain("never a scheduler of your own or of this computer");
    expect(create.description).toContain("A job you set up is switched on");
  });

  it("keeps the job on its own, ready to run and run by the agent asked", async () => {
    const made = await tool(alice, "create_job", ticketJob);
    expect(made).toMatchObject({ name: "Ticket fixer", runBy: "alice", ready: true, wakesUp: "on weekdays at 09:00", effort: "low", on: true });
    expect(made.message).toContain("it is switched on: it wakes up on weekdays at 09:00");
    expect(JSON.stringify(made)).not.toMatch(/whiteboard|drawnOn/i);

    // The job itself, as the Jobs screen reads it.
    const job = await jobOf(made.id);
    expect(job).toMatchObject({ id: made.id, groupId: billing.id, on: true, agent: { id: alice.id, name: "alice" }, ready: true });
    expect(job).not.toHaveProperty("drawing");
    expect(job).not.toHaveProperty("whiteboards");
    expect(job.problems).toEqual([]);
    // The five steps listed, and the End Catervas added for the last task.
    expect(job.steps.map((step: { kind: string }) => step.kind)).toEqual(["task", "task", "check", "ask", "task", "end"]);
    expect(job.schedule).toEqual({ days: [1, 2, 3, 4, 5], time: "09:00" });
    // The No of the check is a Repeat arrow back to the fix.
    expect(job.steps[2]).toMatchObject({ no: job.steps[1].key, repeat: ["no"] });
    const listed = await tool(bob, "list_jobs");
    expect(listed.jobs).toEqual([expect.objectContaining({ name: "Ticket fixer", ready: true, runBy: "alice" })]);
    expect(listed).not.toHaveProperty("whiteboards");
    expect(listed.jobs[0]).not.toHaveProperty("drawnOn");
  });

  it("refuses a job that is not ready to run, says what to fix by the agent's own step keys, and saves nothing", async () => {
    const before = (await tool(alice, "list_jobs")).jobs.length;
    const refused = await tool(alice, "create_job", {
      name: "Half done",
      schedule: { days: ["monday"], time: "08:00" },
      steps: [
        { key: "look", kind: "task", instructions: "" },
        { key: "ok", kind: "check", instructions: "Is it fine?", yes: "end" },
      ],
    });
    expect(refused.error).toContain("not saved");
    expect(refused.error).toContain('At step "look": Write what the agent should do');
    expect(refused.error).toContain('At step "ok": "Check" needs its "no" arrow.');
    expect((await tool(alice, "list_jobs")).jobs).toHaveLength(before);

    expect((await tool(alice, "create_job", { ...ticketJob, steps: [{ key: "a", kind: "task", instructions: "x", next: "nowhere" }] })).error).toBe(
      '"a" points to "nowhere", but no step has that key.',
    );
    expect((await tool(alice, "create_job", { ...ticketJob, steps: [{ key: "a", kind: "task", instructions: "x", yes: "end" }] })).error).toContain(
      '"a" has no way out called "yes"',
    );
    expect((await tool(alice, "create_job", { ...ticketJob, schedule: { days: "someday", time: "9" } })).error).toContain("could not be read");
    expect((await tool(alice, "create_job", { ...ticketJob, runner: "zed" })).error).toBe(
      'No agent of this workspace is called "zed". Its agents are: bob, trusted, alice.',
    );
    expect((await tool(alice, "create_job", { ...ticketJob, effort: "huge" })).error).toContain('"huge" is not an effort');
    expect((await tool(alice, "list_jobs")).jobs).toHaveLength(before);
  });

  it("lets the agent name another agent of the workspace to run it, and choose its effort", async () => {
    const made = await tool(alice, "create_job", {
      name: "Morning summary",
      runner: "bob",
      effort: "medium",
      schedule: { days: "every day", time: "07:30" },
      steps: [{ key: "sum", kind: "task", instructions: "Write a summary of yesterday's tickets." }],
    });
    expect(made).toMatchObject({ runBy: "bob", ready: true, wakesUp: "every day at 07:30", effort: "medium" });
    const read = await tool(bob, "read_job", { job: "Morning summary" });
    expect(read).toMatchObject({ effort: "medium", effortsOffered: ["low (Low)", "medium (Medium)", "high (High)"] });
    expect(await tool(bob, "update_job", { job: made.id, effort: "High" })).toMatchObject({ effort: "high" });
  });

  it("reads a job back in the form it takes, and changes it in place", async () => {
    const read = await tool(bob, "read_job", { job: "Ticket fixer" });
    expect(read).toMatchObject({ name: "Ticket fixer", runner: "alice", effort: "low", schedule: { days: [1, 2, 3, 4, 5], time: "09:00" } });
    expect(read).not.toHaveProperty("drawnOn");
    expect(read.steps[0]).toMatchObject({ kind: "task", title: "Pick a ticket" });

    const old = await jobOf(read.id);
    // Given back unchanged with a new time, it is the same job with the new time.
    const changed = await tool(bob, "update_job", { job: read.id, name: read.name, schedule: { ...read.schedule, time: "10:15" }, steps: read.steps });
    expect(changed).toMatchObject({ id: read.id, ready: true, wakesUp: "on weekdays at 10:15", runBy: "alice" });
    expect(changed.message).not.toMatch(/whiteboard|drawn/i);
    const now = await jobOf(read.id);
    expect(now.steps.map((step: any) => [step.kind, step.title, step.instructions])).toEqual(old.steps.map((step: any) => [step.kind, step.title, step.instructions]));
    // The arrows go between the same steps as before, by place, as the steps' own keys are made again.
    const arrows = (steps: any[]) => steps.map((step) => [steps.findIndex((each) => each.key === step.no), step.repeat ?? null]);
    expect(arrows(now.steps)).toEqual(arrows(old.steps));
    expect(now.schedule).toEqual({ days: [1, 2, 3, 4, 5], time: "10:15" });

    // A change that would break it is refused and leaves it as it was.
    const broken = read.steps.map((step: { key: string }) => (step.key === read.steps[2].key ? { ...step, no: undefined, repeat: undefined } : step));
    expect((await tool(bob, "update_job", { job: read.id, name: read.name, schedule: read.schedule, steps: broken })).error).toContain("not saved");
    expect((await jobOf(read.id)).schedule.time).toBe("10:15");
    // Name, schedule and steps go together.
    expect((await tool(bob, "update_job", { job: read.id, name: "Only a name" })).error).toContain("could not be read");
  });

  it("keeps each workspace's jobs to itself", async () => {
    const theirs = await tool(alice, "read_job", { job: "Ticket fixer" });
    expect((await tool(carol, "list_jobs")).jobs).toEqual([]);
    expect((await tool(carol, "read_job", { job: theirs.id })).error).toContain("There is no job");
    expect((await tool(carol, "update_job", { job: theirs.id, ...ticketJob })).error).toContain("There is no job");
    expect((await tool(carol, "delete_job", { job: theirs.id })).error).toContain("There is no job");
    expect((await tool(carol, "create_job", { ...ticketJob, runner: "alice" })).error).toContain("No agent of this workspace");
  });

  it("makes a job in a workspace, and makes no whiteboard for it", async () => {
    const boards = () => (client.daemon.manager as unknown as { store: Store }).store.listBoards(website.id);
    expect(boards()).toEqual([]);
    const job = { name: "Weekly release", schedule: { days: ["fri"], time: "16:00" }, steps: [{ key: "r", kind: "task", instructions: "Release." }] };
    expect(await tool(carol, "create_job", job)).toMatchObject({ ready: true });
    expect(boards()).toEqual([]);
    expect(await group(website.id)).not.toHaveProperty("boards");
  });

});

describe("an agent deleting a job", () => {
  const pending = async (agentId: string) => (await client.agent(agentId)).pendingPermissions;
  async function question(agentId: string) {
    for (let tries = 0; tries < 200; tries++) {
      const [first] = await pending(agentId);
      if (first) return first;
      await sleep(20);
    }
    throw new Error("The owner was never asked.");
  }
  const names = async () => (await tool(alice, "list_jobs")).jobs.map((each: { name: string }) => each.name);
  const answer = (agentId: string, permissionId: string, optionId: string) =>
    client.call("POST", `/api/agents/${agentId}/permissions/${permissionId}`, { optionId });

  it("asks the owner first and deletes only on a yes", async () => {
    const call = tool(alice, "delete_job", { job: "Morning summary" });
    const asked = await question(alice.id);
    expect(asked.tool).toBe('delete the job "Morning summary"');
    expect(asked.toolKind).toBe("delete");
    expect(await names()).toContain("Morning summary");
    await answer(alice.id, asked.id, "allow");
    expect(await call).toMatchObject({ deleted: true });
    expect(await names()).not.toContain("Morning summary");
  });

  it("keeps the job when the owner says no", async () => {
    await tool(alice, "create_job", { name: "Live", schedule: { days: "weekends", time: "12:00" }, steps: [{ key: "a", kind: "task", instructions: "Look." }] });
    const call = tool(alice, "delete_job", { job: "Live" });
    const asked = await question(alice.id);
    expect(asked.tool).toBe('delete the job "Live"');
    await answer(alice.id, asked.id, "reject");
    expect(await call).toMatchObject({ deleted: false });
    expect(await names()).toContain("Live");
  });

  it("deletes at once for an agent with full access, leaving the other jobs", async () => {
    expect(await tool(trusted, "delete_job", { job: "Live" })).toMatchObject({ deleted: true, message: 'The job "Live" was deleted.' });
    expect(await names()).not.toContain("Live");
    expect(await names()).toContain("Ticket fixer");
  });
});
