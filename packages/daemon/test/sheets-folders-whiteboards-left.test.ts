import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AgentExport } from "@catervas/core";
import { JOBS_CONNECTOR, startDaemon, WORKSPACE_CONNECTOR, type AgentView, type GroupView, type WorkspaceItem } from "../src/index.js";
import type { JobDetail, JobSummary } from "../src/job-book.js";
import type { JobStatus } from "../src/job-runs.js";
import type { Store } from "../src/store.js";
import { REMOVED_TOOLS } from "../src/workspace-mcp.js";
import { Client, tempHome } from "./helpers.js";

/*
 * Spreadsheets, folders and whiteboards left Catervas: an agent gets no whiteboard connection and no tool of a
 * spreadsheet or a folder, and an old tool name answers with what to use instead. The dashboard's routes for them are
 * gone too, and an agent's file holds no whiteboard. What was made before stays in the database, unseen, until a later
 * change removes it, so these tests write such rows straight into the database.
 */

const SHEET_TOOLS = ["create_spreadsheet", "read_table", "add_records", "update_records", "delete_records", "add_field", "change_field", "add_table"];
const FOLDER_TOOLS = ["list_folders", "create_folder", "rename_folder", "move_folder", "delete_folder", "move_item"];
const WHITEBOARD_TOOLS = ["list_whiteboards", "read_whiteboard", "create_whiteboard", "rename_whiteboard", "draw_diagram", "redraw_diagram", "remove_diagram"];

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
  store().insertItem({ id, groupId: group.id, folderId: null, kind: "spreadsheet", name, content: JSON.stringify({ kind: "tables", tables: [] }), updatedBy: null }, ownerOf(group.id));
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

describe("an agent after spreadsheets, folders and whiteboards left", () => {
  it("is given no whiteboard connection, in a workspace or in none", async () => {
    expect((await client.connectors(agent.id)).map((each) => each.name)).toEqual([WORKSPACE_CONNECTOR, JOBS_CONNECTOR]);
    const loner = await client.createAgent({ name: "loner" });
    expect((await client.connectors(loner.id)).map((each) => each.name)).toEqual([JOBS_CONNECTOR]);
    // The old address of the whiteboard connection answers nothing.
    const response = await fetch(mcp.url.replace(/\/workspace$/, "/whiteboard"), {
      method: "POST",
      headers: { "content-type": "application/json", authorization: mcp.authorization },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    expect(response.status).toBe(404);
  });

  it("has no tool of a spreadsheet, a folder or a whiteboard on its list", async () => {
    const { tools } = await mcp.rpc("tools/list");
    const names: string[] = tools.map((tool: { name: string }) => tool.name);
    expect(names).toEqual(expect.arrayContaining(["create_page", "edit_page", "list_items", "delete_item", "create_job"]));
    for (const gone of [...SHEET_TOOLS, ...FOLDER_TOOLS, ...WHITEBOARD_TOOLS]) expect(names, gone).not.toContain(gone);
    // No description sends the agent to a spreadsheet, a folder or a whiteboard.
    const words = JSON.stringify(tools);
    expect(words).not.toMatch(/spreadsheet|whiteboard|draw_on|remove_drawing/i);
    expect(words).not.toMatch(/in a folder|into a folder|folder path|create_folder/i);
  });

  it("gets the replacement words when it calls an old tool name", async () => {
    for (const old of SHEET_TOOLS) {
      const answer = await mcp.call(old, { name: "Costs" });
      expect(answer.error, old).toContain("Spreadsheets left Catervas");
      expect(answer.error, old).toContain("table in a page");
      expect(answer.error, old).toContain("create_page");
      expect(answer.error, old).toContain("edit_page");
    }
    for (const old of FOLDER_TOOLS) {
      const answer = await mcp.call(old, { name: "Research" });
      expect(answer.error, old).toContain("Folders left Catervas");
      expect(answer.error, old).toContain("Pages sit inside other pages");
      expect(answer.error, old).toContain("move_page");
    }
    for (const old of WHITEBOARD_TOOLS) {
      const answer = await mcp.call(old, {});
      expect(answer.error, old).toContain("Whiteboards left Catervas");
      expect(answer.error, old).toContain("Describe a plan in a page");
      expect(answer.error, old).toContain("create_job");
    }
    // Each replacement names only tools the agent has.
    const { tools } = await mcp.rpc("tools/list");
    const offered = new Set(tools.map((tool: { name: string }) => tool.name));
    for (const old of [...SHEET_TOOLS, ...FOLDER_TOOLS, ...WHITEBOARD_TOOLS]) {
      const named = [...REMOVED_TOOLS[old]!.matchAll(/\b[a-z]+(?:_[a-z]+)+\b/g)].map((match) => match[0]);
      expect(named.filter((tool) => !offered.has(tool)), old).toEqual([]);
    }
  });

  it("works only with pages, and finds no spreadsheet made earlier", async () => {
    const sheet = oldSheet("sht_oldcosts", "Old costs");
    const page = await mcp.call("create_page", { name: "Costs", markdown: "| Item | Cost |\n| --- | --- |\n| Paper | 4 |" });
    const listed = await mcp.call("list_items");
    expect(listed.map((each: { name: string }) => each.name)).toContain("Costs");
    expect(listed.map((each: { name: string }) => each.name)).not.toContain("Old costs");
    expect(listed.every((each: { kind: string; folder?: unknown }) => each.kind === "page" && !("folder" in each))).toBe(true);
    // The agent cannot show, rename or delete the spreadsheet: it is not found, and stays in the database as it was.
    expect((await mcp.call("show_in_chat", { item: sheet.id })).error).toContain("nothing called");
    expect((await mcp.call("rename_item", { item: sheet.id, name: "New costs" })).error).toContain("nothing called");
    expect((await mcp.call("delete_item", { item: "Old costs" })).error).toContain("nothing called");
    expect(store().getItem(sheet.id)).toMatchObject({ name: "Old costs", kind: "spreadsheet" });
    // A page is deleted as before, without asking anyone.
    expect(await mcp.call("delete_item", { item: page.id })).toMatchObject({ deleted: true, pagesInside: 0 });
    // A page asked for in a folder is refused with a word on why.
    expect((await mcp.call("create_page", { name: "Notes", folder: "Research" })).error).toContain("Catervas has no folders");
  });

  it("makes and changes a job without a whiteboard, and is refused a drawing", async () => {
    const steps = [{ key: "check", kind: "task", instructions: "Read the new orders." }];
    const made = await mcp.call("create_job", { name: "Morning check", schedule: { days: "weekdays", time: "09:00" }, steps });
    expect(made.message).toContain('The job "Morning check" was set up');
    expect(JSON.stringify(made)).not.toMatch(/whiteboard|drawnOn/i);
    const listed = await mcp.call("list_jobs");
    expect(listed).not.toHaveProperty("whiteboards");
    expect(listed.jobs.map((each: { name: string }) => each.name)).toContain("Morning check");
    expect(JSON.stringify(await mcp.call("read_job", { job: "Morning check" }))).not.toContain("drawnOn");
    const changed = await mcp.call("update_job", { job: "Morning check", on: false });
    expect(changed.message).toContain("is switched off");
    expect(changed.message).not.toMatch(/whiteboard/i);
    // A call that still asks for a drawing is refused before anything is saved.
    const refused = await mcp.call("create_job", { name: "Evening check", schedule: { days: "weekdays", time: "18:00" }, steps, draw_on: "Jobs" });
    expect(refused.error).toContain("Whiteboards left Catervas");
    expect((await mcp.call("list_jobs")).jobs.map((each: { name: string }) => each.name)).not.toContain("Evening check");
    expect((await mcp.call("update_job", { job: "Morning check", draw_on: "Jobs" })).error).toContain("Whiteboards left Catervas");
    expect((await mcp.call("update_job", { job: "Morning check", remove_drawing: true, on: true })).error).toContain("no drawing to remove");
    expect((await mcp.call("read_job", { job: "Morning check" })).on).toBe(false);
  });

  it("cannot be given a connector of a person under the whiteboard connection's old name", async () => {
    await expect(client.call("POST", "/api/connectors", { name: "catervas-whiteboard", kind: "http", url: "https://example.com/mcp" })).rejects.toMatchObject({ status: 409 });
  });
});

describe("the dashboard after spreadsheets, folders and whiteboards left", () => {
  it("answers 404 to every whiteboard route, also for a whiteboard kept from before", async () => {
    store().createBoard("brd_kept", group.id, ownerOf(group.id), "Old plans");
    const loner = await client.createAgent({ name: "loner-board", start: false });
    const calls: [string, string, unknown?][] = [
      ["POST", `/api/groups/${group.id}/boards`, { name: "New plans" }],
      ["GET", "/api/boards/board/brd_kept"],
      ["PUT", "/api/boards/board/brd_kept", { doc: { items: [], arrows: [], workflows: [] }, version: 0 }],
      ["PATCH", "/api/boards/board/brd_kept", { name: "Renamed" }],
      ["DELETE", "/api/boards/board/brd_kept"],
      ["GET", `/api/boards/agent/${loner.id}`],
    ];
    for (const [method, path, body] of calls) expect(await statusOf(client.call(method, path, body)), `${method} ${path}`).toBe(404);
    // The row is left for the later step that removes it.
    expect(store().boardEntry("brd_kept")).toMatchObject({ name: "Old plans" });
    const view = await groupView();
    expect(view).not.toHaveProperty("boards");
    expect(view).not.toHaveProperty("folders");
  });

  it("answers 404 to every folder route, also for a folder kept from before", async () => {
    store().insertFolder({ id: "fld_kept", groupId: group.id, parentId: null, name: "Research" }, ownerOf(group.id));
    const calls: [string, string, unknown?][] = [
      ["POST", `/api/groups/${group.id}/folders`, { name: "Notes" }],
      ["PATCH", "/api/folders/fld_kept", { name: "Renamed" }],
      ["DELETE", "/api/folders/fld_kept"],
    ];
    for (const [method, path, body] of calls) expect(await statusOf(client.call(method, path, body)), `${method} ${path}`).toBe(404);
  });

  it("makes no spreadsheet through the item route, and gives none kept from before", async () => {
    expect(await statusOf(client.call("POST", `/api/groups/${group.id}/items`, { kind: "spreadsheet", name: "New costs" }))).toBe(400);
    const view = await groupView();
    expect(view.items.map((each) => each.name)).not.toContain("New costs");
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
    expect(after.items.every((each) => each.kind === "page" && !("folderId" in each))).toBe(true);
    expect(after.items.map((each) => each.name)).not.toContain("Kept costs");
    expect(store().getItem(sheet.id)).toMatchObject({ name: "Kept costs" });
    // A page is still made, read and changed through the same routes.
    const page = await client.call<WorkspaceItem>("POST", `/api/groups/${group.id}/items`, { kind: "page", name: "Plan" });
    expect((await client.call<WorkspaceItem>("GET", `/api/items/${page.id}`)).name).toBe("Plan");
    expect((await client.call<WorkspaceItem>("PATCH", `/api/items/${page.id}`, { name: "Plan 2" })).name).toBe("Plan 2");
  });

  it("answers 404 to the routes of a job named by a whiteboard and to its drawing, while the job works by its id", async () => {
    store().createBoard("brd_jobs", group.id, ownerOf(group.id), "Jobs");
    const steps = [{ key: "check", kind: "task", instructions: "Read the new orders." }];
    const made = await client.call<JobDetail>("POST", `/api/groups/${group.id}/jobs`, { name: "Drawn check", schedule: { days: "weekdays", time: "09:00" }, steps, runner: agent.id });
    // Drawn on a whiteboard, as an earlier Catervas could.
    store().drawJob(made.id, { kind: "board", id: "brd_jobs" }, store().getJob(made.id)!.workflow, Date.now());
    const calls: [string, string, unknown?][] = [
      ["PUT", `/api/jobs/board/brd_jobs/${made.id}`, { on: true }],
      ["POST", `/api/jobs/board/brd_jobs/${made.id}/run`],
      ["GET", `/api/jobs/board/brd_jobs/${made.id}/runs`],
      ["PUT", `/api/jobs/${made.id}/drawing`, { board: "brd_jobs" }],
      ["DELETE", `/api/jobs/${made.id}/drawing`],
    ];
    for (const [method, path, body] of calls) expect(await statusOf(client.call(method, path, body)), `${method} ${path}`).toBe(404);
    const detail = await client.call<JobDetail>("GET", `/api/jobs/${made.id}`);
    expect(detail).not.toHaveProperty("drawing");
    expect(detail).not.toHaveProperty("whiteboards");
    const saved = await client.call<JobDetail>("PUT", `/api/jobs/${made.id}`, { name: "Drawn check", schedule: { days: "weekdays", time: "10:00" }, steps, runner: agent.id });
    expect(saved.scheduleWords).toBe("on weekdays at 10:00");
    expect((await client.call<JobDetail>("PUT", `/api/jobs/${made.id}/switch`, { on: false })).on).toBe(false);
    expect(await client.call("GET", `/api/jobs/${made.id}/runs`)).toEqual([]);
    // A job made with the old way to draw it is made, and drawn nowhere.
    const plain = await client.call<JobDetail>("POST", `/api/groups/${group.id}/jobs`, { name: "Plain check", schedule: { days: "weekdays", time: "11:00" }, steps, runner: agent.id, drawOn: "brd_jobs" });
    expect(store().getJob(plain.id)!.drawing).toBeNull();
    await client.call("DELETE", `/api/jobs/${made.id}`);
    await client.call("DELETE", `/api/jobs/${plain.id}`);
    expect(await statusOf(client.call("GET", `/api/jobs/${made.id}`))).toBe(404);
  });

  it("tells the dashboard the time zone the jobs wake in, with the jobs", async () => {
    const steps = [{ key: "check", kind: "task", instructions: "Read the new orders." }];
    const made = await client.call<JobDetail>("POST", `/api/groups/${group.id}/jobs`, { name: "Zone check", schedule: { days: "weekdays", time: "09:00" }, steps, runner: agent.id });
    const statuses = await client.call<JobStatus[]>("GET", "/api/jobs");
    const mine = statuses.find((each) => each.jobId === made.id)!;
    expect(mine.timeZone).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
    expect(mine.timeZone).not.toBe("");
    expect(mine).not.toHaveProperty("scope");
    await client.call("DELETE", `/api/jobs/${made.id}`);
  });
});

describe("an agent's file after whiteboards left", () => {
  const steps = [{ key: "check", kind: "task", instructions: "Read the new orders." }];
  const names = async (agentId: string) =>
    (await client.call<JobSummary[]>("GET", `/api/agents/${agentId}/jobs`)).map((job) => [job.name, job.on]).sort();

  it("holds no whiteboard, and holds every job of its own, also one drawn on its whiteboard before", async () => {
    const loner = await client.createAgent({ name: "loner-file", start: false });
    const drawn = await client.call<JobDetail>("POST", `/api/agents/${loner.id}/jobs`, { name: "Drawn", schedule: { days: "weekdays", time: "09:00" }, steps, effort: "medium" });
    await client.call<JobDetail>("POST", `/api/agents/${loner.id}/jobs`, { name: "Undrawn", schedule: { days: "weekdays", time: "10:00" }, steps });
    // The first job drawn on the agent's own whiteboard, with a note beside it, as an earlier Catervas kept it.
    store().drawJob(drawn.id, { kind: "agent", id: loner.id }, store().getJob(drawn.id)!.workflow, Date.now());
    expect(store().getBoard({ kind: "agent", id: loner.id })).not.toBeNull();

    const file = await client.call<AgentExport>("GET", `/api/agents/${loner.id}/export`);
    expect(file).not.toHaveProperty("board");
    expect(file.jobs?.map((each) => each.workflow.name).sort()).toEqual(["Drawn", "Undrawn"]);
    expect(file.jobs?.find((each) => each.workflow.name === "Drawn")?.effort).toBe("medium");

    // A duplicate and an agent made from the file get both jobs, switched off.
    const copy = await client.call<AgentView>("POST", `/api/agents/${loner.id}/duplicate`);
    expect(await names(copy.id)).toEqual([["Drawn", false], ["Undrawn", false]]);
    expect(store().getBoard({ kind: "agent", id: copy.id })).toBeNull();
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
    // The whiteboard itself is not kept.
    expect(store().getBoard({ kind: "agent", id: made.id })).toBeNull();
    const again = await client.call<AgentExport>("GET", `/api/agents/${made.id}/export`);
    expect(again).not.toHaveProperty("board");
  });
});
