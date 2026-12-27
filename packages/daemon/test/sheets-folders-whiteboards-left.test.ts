import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AgentExport } from "@catervas/core";
import { JOBS_CONNECTOR, startDaemon, WORKSPACE_CONNECTOR, type AgentView, type GroupView, type WorkspaceItem } from "../src/index.js";
import type { JobDetail, JobSummary } from "../src/job-book.js";
import type { JobStatus } from "../src/job-runs.js";
import type { Store } from "../src/store.js";
import { Client, tempHome } from "./helpers.js";

let client: Client;
let group: GroupView;
let agent: AgentView;

/** The workspace connector, as the agent's harness reaches it. */
class Mcp {
  private next = 1;
  constructor(
    readonly url: string,
    readonly authorization: string,
    /** The conversation the calls come from, as a harness says in a header, so that show_in_chat knows where to show. */
    readonly conversation: string,
  ) {}

  async rpc(method: string, params: Record<string, unknown> = {}): Promise<any> {
    const response = await fetch(this.url, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: this.authorization, "x-catervas-conversation": this.conversation },
      body: JSON.stringify({ jsonrpc: "2.0", id: this.next++, method, params }),
    });
    const body = await response.json();
    if (body.error) throw new Error(body.error.message);
    return body.result;
  }

  /** Call a tool; a refusal comes back as `{ error }`. */
  async call(name: string, args: Record<string, unknown> = {}): Promise<any> {
    const result = await this.rpc("tools/call", { name, arguments: args });
    const text = result.content[0].text as string;
    if (result.isError) return { error: text };
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }
}

let mcp: Mcp;

/** The daemon's database, to write rows as an earlier Catervas left them. */
const store = () => (client.daemon.manager as unknown as { store: Store }).store;
const ownerOf = (groupId: string) => store().listGroups().find((each) => each.spec.id === groupId)!.spec.ownerId;
/** A spreadsheet as an earlier Catervas kept it. */
const oldSheet = (id: string, name: string) =>
  store().insertItem({ id, groupId: group.id, kind: "spreadsheet", name, content: JSON.stringify({ kind: "tables", tables: [] }), updatedBy: null }, ownerOf(group.id));
/** The workspace as the dashboard reads it. */
const groupView = async () => (await client.call<GroupView[]>("GET", "/api/groups")).find((each) => each.id === group.id)!;
/** The answer's status, for a call that is refused. */
const statusOf = (call: Promise<unknown>) => call.then(() => 200, (error: { status?: number }) => error.status);

beforeAll(async () => {
  client = new Client(await startDaemon({ home: tempHome(), port: 0 }));
  group = await client.call<GroupView>("POST", "/api/groups", { name: "Shop" });
  agent = await client.createAgent({ name: "ada", groupId: group.id });
  const server = (await client.connectors(agent.id)).find((each) => each.name === WORKSPACE_CONNECTOR)!;
  const session = await client.newSession(agent.id);
  mcp = new Mcp(server.url, server.headers.find((header) => header.name === "Authorization")!.value, session.id);
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
});

describe("the workspace tools and calls from older agents", () => {
  it("offers workspace tools only to members, and jobs to every agent", async () => {
    expect((await client.connectors(agent.id)).map((each) => each.name)).toEqual([WORKSPACE_CONNECTOR, JOBS_CONNECTOR]);
    const loner = await client.createAgent({ name: "loner" });
    expect((await client.connectors(loner.id)).map((each) => each.name)).toEqual([JOBS_CONNECTOR]);
  });

  it("directs saved calls to tools the agent can use now", async () => {
    const { tools } = await mcp.rpc("tools/list");
    const offered = new Set(tools.map((tool: { name: string }) => tool.name));
    for (const [old, replacement] of [
      ["create_spreadsheet", "create_artifact"],
      ["draw_diagram", "create_job"],
    ] as const) {
      const { error }: { error: string } = await mcp.call(old, {});
      expect(error, old).toContain(replacement);
      const named = [...error.matchAll(/\b[a-z]+(?:_[a-z]+)+\b/g)].map((match) => match[0]);
      expect(named.filter((name) => name !== old && !offered.has(name)), old).toEqual([]);
    }
  });

  it("protects old records from edits through the page tools", async () => {
    const sheet = oldSheet("sht_oldcosts", "Old costs");
    const page = await mcp.call("create_page", { name: "Costs", markdown: "| Item | Cost |\n| --- | --- |\n| Paper | 4 |" });
    const listed = await mcp.call("list_items");
    expect(listed.map((each: { name: string }) => each.name)).toContain("Costs");
    expect(listed.map((each: { name: string }) => each.name)).not.toContain("Old costs");
    // The agent cannot show, rename or delete the spreadsheet: it is not found, and stays in the database as it was.
    expect((await mcp.call("show_in_chat", { item: sheet.id })).error).toContain("nothing called");
    expect((await mcp.call("rename_item", { item: sheet.id, name: "New costs" })).error).toContain("nothing called");
    expect((await mcp.call("delete_item", { item: "Old costs" })).error).toContain("nothing called");
    expect(store().getItem(sheet.id)).toMatchObject({ name: "Old costs", kind: "spreadsheet" });
    // A page is deleted as before, without asking anyone.
    expect(await mcp.call("delete_item", { item: page.id })).toMatchObject({ deleted: true, pagesInside: 0 });
  });

  it("answers the old folder tools as it answers every unknown tool", async () => {
    for (const old of ["list_folders", "create_folder", "rename_folder", "move_folder", "delete_folder", "move_item"]) {
      expect((await mcp.call(old, {})).error, old).toBe(`There is no tool named "${old}".`);
    }
  });

  it("rejects obsolete job options before it saves a new job or changes a schedule", async () => {
    const steps = [{ key: "check", kind: "task", instructions: "Read the new orders." }];
    const made = await mcp.call("create_job", { name: "Morning check", schedule: { days: "weekdays", time: "09:00" }, steps });
    expect(made.message).toContain('The job "Morning check" was set up');
    const listed = await mcp.call("list_jobs");
    expect(listed.jobs.map((each: { name: string }) => each.name)).toContain("Morning check");
    const changed = await mcp.call("update_job", { job: "Morning check", on: false });
    expect(changed.message).toContain("is switched off");
    // A call that still asks for a drawing is refused before anything is saved.
    const refused = await mcp.call("create_job", { name: "Evening check", schedule: { days: "weekdays", time: "18:00" }, steps, draw_on: "Jobs" });
    expect(refused.error).toContain("Whiteboards left Catervas");
    expect((await mcp.call("list_jobs")).jobs.map((each: { name: string }) => each.name)).not.toContain("Evening check");
    expect((await mcp.call("update_job", { job: "Morning check", draw_on: "Jobs" })).error).toContain("Whiteboards left Catervas");
    expect((await mcp.call("update_job", { job: "Morning check", remove_drawing: true, on: true })).error).toContain("no drawing to remove");
    expect((await mcp.call("read_job", { job: "Morning check" })).on).toBe(false);
  });
});

describe("the dashboard and data from an earlier version", () => {
  it("keeps old table records out of the page editor and preserves their data", async () => {
    const sheet = oldSheet("sht_keptsheet", "Kept costs");
    for (const [method, path, body] of [
      ["GET", `/api/items/${sheet.id}`],
      ["PUT", `/api/items/${sheet.id}/content`, { content: { kind: "tables", tables: [] }, revision: 1 }],
      ["PATCH", `/api/items/${sheet.id}`, { name: "Renamed" }],
      ["DELETE", `/api/items/${sheet.id}`],
    ] as [string, string, unknown?][]) {
      expect(await statusOf(client.call(method, path, body)), `${method} ${path}`).toBe(404);
    }
    const after = await groupView();
    expect(after.items.map((each) => each.name)).not.toContain("Kept costs");
    expect(store().getItem(sheet.id)).toMatchObject({ name: "Kept costs" });
    // A page is still made, read and changed through the same routes.
    const page = await client.call<WorkspaceItem>("POST", `/api/groups/${group.id}/items`, { kind: "page", name: "Plan" });
    expect((await client.call<WorkspaceItem>("GET", `/api/items/${page.id}`)).name).toBe("Plan");
    expect((await client.call<WorkspaceItem>("PATCH", `/api/items/${page.id}`, { name: "Plan 2" })).name).toBe("Plan 2");
  });

  it("lets a person edit, switch off and delete a job from an old board", async () => {
    store().createBoard("brd_jobs", group.id, ownerOf(group.id), "Jobs");
    const steps = [{ key: "check", kind: "task", instructions: "Read the new orders." }];
    const made = await client.call<JobDetail>("POST", `/api/groups/${group.id}/jobs`, { name: "Drawn check", schedule: { days: "weekdays", time: "09:00" }, steps, runner: agent.id });
    // Drawn on a whiteboard, as an earlier Catervas could.
    store().drawJob(made.id, { kind: "board", id: "brd_jobs" }, store().getJob(made.id)!.workflow, Date.now());
    const saved = await client.call<JobDetail>("PUT", `/api/jobs/${made.id}`, { name: "Drawn check", schedule: { days: "weekdays", time: "10:00" }, steps, runner: agent.id });
    expect(saved.scheduleWords).toBe("on weekdays at 10:00");
    expect((await client.call<JobDetail>("PUT", `/api/jobs/${made.id}/switch`, { on: false })).on).toBe(false);
    expect(await client.call("GET", `/api/jobs/${made.id}/runs`)).toEqual([]);
    await client.call("DELETE", `/api/jobs/${made.id}`);
    expect(await statusOf(client.call("GET", `/api/jobs/${made.id}`))).toBe(404);
  });

  it("tells the dashboard the time zone the jobs wake in, with the jobs", async () => {
    const steps = [{ key: "check", kind: "task", instructions: "Read the new orders." }];
    const made = await client.call<JobDetail>("POST", `/api/groups/${group.id}/jobs`, { name: "Zone check", schedule: { days: "weekdays", time: "09:00" }, steps, runner: agent.id });
    const statuses = await client.call<JobStatus[]>("GET", "/api/jobs");
    const mine = statuses.find((each) => each.jobId === made.id)!;
    expect(mine.timeZone).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
    await client.call("DELETE", `/api/jobs/${made.id}`);
  });
});

describe("jobs in an agent file", () => {
  const steps = [{ key: "check", kind: "task", instructions: "Read the new orders." }];
  const names = async (agentId: string) =>
    (await client.call<JobSummary[]>("GET", `/api/agents/${agentId}/jobs`)).map((job) => [job.name, job.on]).sort();

  it("preserves both kinds of jobs on export, duplication and import", async () => {
    const loner = await client.createAgent({ name: "loner-file", start: false });
    const drawn = await client.call<JobDetail>("POST", `/api/agents/${loner.id}/jobs`, { name: "Drawn", schedule: { days: "weekdays", time: "09:00" }, steps, effort: "medium" });
    await client.call<JobDetail>("POST", `/api/agents/${loner.id}/jobs`, { name: "Undrawn", schedule: { days: "weekdays", time: "10:00" }, steps });
    // The first job drawn on the agent's own whiteboard, with a note beside it, as an earlier Catervas kept it.
    store().drawJob(drawn.id, { kind: "agent", id: loner.id }, store().getJob(drawn.id)!.workflow, Date.now());
    expect(store().getBoard({ kind: "agent", id: loner.id })).not.toBeNull();

    const file = await client.call<AgentExport>("GET", `/api/agents/${loner.id}/export`);
    expect(file.jobs?.map((each) => each.workflow.name).sort()).toEqual(["Drawn", "Undrawn"]);
    expect(file.jobs?.find((each) => each.workflow.name === "Drawn")?.effort).toBe("medium");

    // A duplicate and an agent made from the file get both jobs, switched off.
    const copy = await client.call<AgentView>("POST", `/api/agents/${loner.id}/duplicate`);
    expect(await names(copy.id)).toEqual([["Drawn", false], ["Undrawn", false]]);
    const made = await client.call<AgentView>("POST", "/api/agents/import", file);
    expect(await names(made.id)).toEqual([["Drawn", false], ["Undrawn", false]]);
  });

  it("made before whiteboards left, with a whiteboard in it, still makes an agent, with the jobs drawn on it", async () => {
    const loner = await client.createAgent({ name: "loner-old", start: false });
    await client.call<JobDetail>("POST", `/api/agents/${loner.id}/jobs`, { name: "Undrawn", schedule: { days: "weekdays", time: "10:00" }, steps });
    const drawn = await client.call<JobDetail>("POST", `/api/agents/${loner.id}/jobs`, { name: "Drawn", schedule: { days: "weekdays", time: "09:00" }, steps });
    const file = await client.call<AgentExport>("GET", `/api/agents/${loner.id}/export`);
    // As an earlier Catervas wrote it: the drawn job in the whiteboard, beside a note and an arrow, and not in "jobs".
    const workflow = file.jobs!.find((each) => each.workflow.name === "Drawn")!.workflow;
    const old = {
      ...file,
      jobs: file.jobs!.filter((each) => each.workflow.name !== "Drawn"),
      board: {
        items: [
          { id: "n1", kind: "note", x: 0, y: 0, width: 160, height: 80, text: "Plan" },
          { id: "n2", kind: "shape", shape: "rounded", x: 300, y: 0, width: 160, height: 80, text: "Shop" },
        ],
        arrows: [{ id: "a1", from: "n1", to: "n2", label: "" }],
        workflows: [{ ...workflow, id: drawn.id }],
      },
    };
    const made = await client.call<AgentView>("POST", "/api/agents/import", old);
    expect(await names(made.id)).toEqual([["Drawn", false], ["Undrawn", false]]);
  });
});
