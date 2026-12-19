import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { JOBS_CONNECTOR, startDaemon, WORKSPACE_CONNECTOR, type AgentView, type GroupView, type WorkspaceItem } from "../src/index.js";
import { REMOVED_TOOLS } from "../src/workspace-mcp.js";
import { Client, tempHome } from "./helpers.js";

/*
 * Spreadsheets, folders and whiteboards left Catervas for agents: an agent gets no whiteboard connection and no tool of
 * a spreadsheet or a folder, and an old tool name answers with what to use instead. The dashboard keeps what was made
 * before, until a later change takes it out of the dashboard too.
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

  it("works only with pages, while a spreadsheet made earlier stays in the dashboard", async () => {
    const sheet = await client.call<WorkspaceItem>("POST", `/api/groups/${group.id}/items`, { kind: "spreadsheet", name: "Old costs" });
    const page = await mcp.call("create_page", { name: "Costs", markdown: "| Item | Cost |\n| --- | --- |\n| Paper | 4 |" });
    const listed = await mcp.call("list_items");
    expect(listed.map((each: { name: string }) => each.name)).toContain("Costs");
    expect(listed.map((each: { name: string }) => each.name)).not.toContain("Old costs");
    expect(listed.every((each: { kind: string; folder?: unknown }) => each.kind === "page" && !("folder" in each))).toBe(true);
    // The agent cannot show, rename or delete the spreadsheet, and is not asked to wait for the owner.
    expect((await mcp.call("show_in_chat", { item: sheet.id })).error).toContain("not a page");
    expect((await mcp.call("rename_item", { item: sheet.id, name: "New costs" })).error).toContain("not a page");
    expect((await mcp.call("delete_item", { item: "Old costs" })).error).toContain("not a page");
    expect((await client.call<WorkspaceItem>("GET", `/api/items/${sheet.id}`)).name).toBe("Old costs");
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
