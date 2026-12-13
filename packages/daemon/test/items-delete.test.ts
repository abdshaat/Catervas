import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startDaemon, WORKSPACE_CONNECTOR, type AgentView, type GroupView, type WorkspaceItem } from "../src/index.js";
import { setDeleteWait } from "../src/workspace-mcp.js";
import { Client, sleep, tempHome } from "./helpers.js";

let client: Client;
let billing: GroupView;
let website: GroupView;
/** Agents in billing that must ask before deleting: alice, the workspace's agent, and bob, which only runs jobs. */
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
const newItem = (group: GroupView, name: string, kind = "page") =>
  client.call<WorkspaceItem>("POST", `/api/groups/${group.id}/items`, { kind, name });
const exists = (id: string) =>
  client.call("GET", `/api/items/${id}`).then(
    () => true,
    () => false,
  );
const answer = (agentId: string, permissionId: string, optionId: string) =>
  client.call("POST", `/api/agents/${agentId}/permissions/${permissionId}`, { optionId });

/** Wait until Catervas has asked the owner a question for this agent. */
async function question(agentId: string) {
  for (let tries = 0; tries < 200; tries++) {
    const [first] = await pending(agentId);
    if (first) return first;
    await sleep(20);
  }
  throw new Error("The owner was never asked.");
}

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

describe("an agent deleting a spreadsheet", () => {
  // A page is put in the Deleted list without a question (connected pages, stage 4; connected-pages-versions.test.ts).
  it("asks the owner first, and deletes only when the owner says yes", async () => {
    const doc = await newItem(billing, "Old notes", "spreadsheet");
    const call = tool(alice, "delete_item", { item: doc.id });
    const asked = await question(alice.id);
    expect(asked.tool).toBe('delete the spreadsheet "Old notes" in this workspace');
    expect(asked.toolKind).toBe("delete");
    // Nothing is deleted while the owner has not answered.
    expect(await exists(doc.id)).toBe(true);
    await answer(alice.id, asked.id, "allow");
    expect(await call).toMatchObject({ deleted: true });
    expect(await exists(doc.id)).toBe(false);
    expect(await pending(alice.id)).toEqual([]);
    // The question and its answer are in the agent's history, like any approval.
    const events = (await client.events(alice.id)).map((stored) => stored.event);
    expect(events).toContainEqual(expect.objectContaining({ type: "permission.resolved", id: asked.id, choice: "allow" }));
  });

  it("keeps the item when the owner says no", async () => {
    const sheet = await newItem(billing, "Keep me", "spreadsheet");
    const call = tool(alice, "delete_item", { item: "Keep me" });
    const asked = await question(alice.id);
    expect(asked.tool).toBe('delete the spreadsheet "Keep me" in this workspace');
    await answer(alice.id, asked.id, "reject");
    expect(await call).toMatchObject({ deleted: false });
    expect(await exists(sheet.id)).toBe(true);
  });

  it("tells the agent it is still waiting, and deletes later if the owner says yes", async () => {
    setDeleteWait(200);
    const doc = await newItem(billing, "Later", "spreadsheet");
    expect(await tool(alice, "delete_item", { item: doc.id })).toMatchObject({ deleted: false });
    expect(await exists(doc.id)).toBe(true);
    const asked = await question(alice.id);
    await answer(alice.id, asked.id, "allow");
    expect(await exists(doc.id)).toBe(false);
  });

  it("withdraws the question when the agent stops, and deletes nothing", async () => {
    setDeleteWait(200);
    const doc = await newItem(billing, "Stopped", "spreadsheet");
    await tool(bob, "delete_item", { item: doc.id });
    const asked = await question(bob.id);
    await client.call("POST", `/api/agents/${bob.id}/stop`);
    expect(await pending(bob.id)).toEqual([]);
    await expect(answer(bob.id, asked.id, "allow")).rejects.toMatchObject({ status: 404 });
    expect(await exists(doc.id)).toBe(true);
  });

  it("deletes at once for an agent the owner gave full access", async () => {
    const doc = await newItem(billing, "Scratch sheet", "spreadsheet");
    expect(await tool(trusted, "delete_item", { item: doc.id })).toMatchObject({ deleted: true });
    expect(await exists(doc.id)).toBe(false);
    expect(await pending(trusted.id)).toEqual([]);
  });

  it("cannot delete another workspace's item, even with full access", async () => {
    const theirs = await newItem(website, "Theirs", "spreadsheet");
    expect(await tool(trusted, "delete_item", { item: theirs.id })).toHaveProperty("error");
    expect(await exists(theirs.id)).toBe(true);
  });
});
