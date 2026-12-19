import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startDaemon, WORKSPACE_CONNECTOR, type AgentView, type GroupView, type WorkspaceItem } from "../src/index.js";
import { setDeleteWait } from "../src/workspace-mcp.js";
import type { Store } from "../src/store.js";
import { Client, oldSpreadsheet, tempHome } from "./helpers.js";

let client: Client;
let billing: GroupView;
let website: GroupView;
/** Agents in billing: alice, the workspace's agent, and bob, which only runs jobs. */
let alice: AgentView;
let bob: AgentView;
/** An agent in billing that only runs jobs, which the owner gave full access ("Allow everything"). */
let trusted: AgentView;

/** Call one of the workspace connector's tools the way the agent's harness would. */
async function tool(agent: AgentView, name: string, args: Record<string, unknown>): Promise<any> {
  const servers = await client.connectors(agent.id);
  const server = servers.find((each) => each.name === WORKSPACE_CONNECTOR)!;
  const response = await fetch(server.url, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: server.headers[0]!.value },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const { result } = await response.json();
  const text = result.content[0].text as string;
  return result.isError ? { error: text } : JSON.parse(text);
}

const pending = async (agentId: string) => (await client.agent(agentId)).pendingPermissions;
const newItem = (group: GroupView, name: string) => client.call<WorkspaceItem>("POST", `/api/groups/${group.id}/items`, { kind: "page", name });
/** Whether a spreadsheet kept from before is still in the database, where Catervas no longer gives it. */
const kept = (id: string) => (client.daemon.manager as unknown as { store: Store }).store.getItem(id) !== undefined;
const exists = (id: string) =>
  client.call("GET", `/api/items/${id}`).then(
    () => true,
    () => false,
  );
beforeAll(async () => {
  client = new Client(await startDaemon({ home: tempHome(), port: 0 }));
  billing = await client.call<GroupView>("POST", "/api/groups", { name: "billing" });
  website = await client.call<GroupView>("POST", "/api/groups", { name: "website" });
  // A workspace holds one agent that the person talks to, alice; the others only run jobs.
  bob = await client.jobsAgent({ name: "bob", groupId: billing.id });
  trusted = await client.jobsAgent({ name: "trusted", groupId: billing.id, approvals: "auto-all" });
  alice = await client.createAgent({ name: "alice", groupId: billing.id });
});

afterAll(async () => {
  setDeleteWait(50_000);
  await client.destroyAll();
  await client.daemon.close();
});

// Spreadsheets left Catervas (Artifacts phase 1), and delete_item acts on pages only: a spreadsheet kept from before is
// not found. A page goes to the Deleted
// list, where it can be brought back, so deleting one asks nobody.
describe("an agent deleting an item", () => {
  it("puts a page in the Deleted list at once, asking nobody", async () => {
    const page = await newItem(billing, "Old notes");
    expect(await tool(alice, "delete_item", { item: page.id })).toMatchObject({ deleted: true });
    expect(await pending(alice.id)).toEqual([]);
  });

  it("refuses a spreadsheet made earlier, asks nobody and keeps it", async () => {
    const sheet = oldSpreadsheet(client.daemon, billing.id, "Scratch sheet");
    expect((await tool(alice, "delete_item", { item: sheet.id })).error).toContain("nothing called");
    expect(await pending(alice.id)).toEqual([]);
    expect(kept(sheet.id)).toBe(true);
  });

  it("refuses a spreadsheet even for an agent the owner gave full access", async () => {
    const sheet = oldSpreadsheet(client.daemon, billing.id, "Another sheet");
    expect((await tool(trusted, "delete_item", { item: "Another sheet" })).error).toContain("nothing called");
    expect(kept(sheet.id)).toBe(true);
  });

  it("cannot delete another workspace's page, even with full access", async () => {
    const theirs = await newItem(website, "Theirs");
    expect(await tool(trusted, "delete_item", { item: theirs.id })).toHaveProperty("error");
    expect(await exists(theirs.id)).toBe(true);
  });
});
