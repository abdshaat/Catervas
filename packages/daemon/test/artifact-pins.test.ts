import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startDaemon, WORKSPACE_CONNECTOR, type GroupView, type WorkspaceItemSummary } from "../src/index.js";
import { ARTIFACT_TOOLS } from "../src/artifact-tools.js";
import { Client, tempHome } from "./helpers.js";

/*
 * Pinned artifacts (owner, 22 December 2026): a pin belongs to the workspace, so that an agent can pin an artifact
 * when the person asks, with "pinned" of create_artifact and edit_artifact, and every browser shows it.
 */

let client: Client;
let counter = 0;

/** A fresh workspace with an agent, the agent's workspace connection, and the workspace's list as the dashboard gets it. */
async function workspace() {
  const n = ++counter;
  const group = await client.call<GroupView>("POST", "/api/groups", { name: `Pins ${n}` });
  const agent = await client.createAgent({ name: `Ada${n}`, groupId: group.id, approvals: "auto-all" });
  const session = await client.newSession(agent.id);
  const servers: { name: string; url: string; headers: { name: string; value: string }[] }[] = JSON.parse(await client.ask(agent.id, session.id, "connectors"));
  const server = servers.find((each) => each.name === WORKSPACE_CONNECTOR)!;
  const authorization = server.headers.find((h) => h.name === "Authorization")!.value;
  let next = 1;
  const call = async (name: string, args: Record<string, unknown> = {}): Promise<any> => {
    const response = await fetch(server.url, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization, "x-catervas-conversation": session.id },
      body: JSON.stringify({ jsonrpc: "2.0", id: next++, method: "tools/call", params: { name, arguments: args } }),
    });
    const result = (await response.json()).result;
    const text = (result.content[0].text as string).split("\n\n---")[0]!;
    return result.isError ? { error: text } : JSON.parse(text);
  };
  const items = async () => (await client.call<(GroupView & { items: WorkspaceItemSummary[] })[]>("GET", "/api/groups")).find((each) => each.id === group.id)!.items;
  /** The ids of the pinned artifacts, in the order they were pinned. */
  const pinned = async () => (await items()).filter((each) => each.pinned !== undefined).sort((a, b) => a.pinned! - b.pinned!).map((each) => each.id);
  return { group, call, items, pinned };
}

beforeAll(async () => {
  client = new Client(await startDaemon({ home: tempHome(), port: 0 }));
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
});

describe("an agent pins an artifact", () => {
  it("is offered in create_artifact and edit_artifact, and needs no tool of its own", () => {
    const withPin = ARTIFACT_TOOLS.filter((tool) => "pinned" in tool.inputSchema.properties).map((tool) => tool.name);
    expect(withPin).toEqual(["create_artifact", "edit_artifact"]);
    expect(ARTIFACT_TOOLS.find((tool) => tool.name === "create_artifact")!.inputSchema.required).not.toContain("pinned");
  });

  it("makes each kind pinned when asked, and not pinned when left out or false", async () => {
    const { call, pinned } = await workspace();
    const plan = await call("create_artifact", { kind: "document", name: "Plan", pinned: true });
    const costs = await call("create_artifact", { kind: "sheet", name: "Costs", columns: [{ id: "a", name: "A", type: "text" }], pinned: true });
    const brand = await call("create_artifact", { kind: "design system", name: "Brand", pinned: true });
    const notes = await call("create_artifact", { kind: "document", name: "Notes" });
    const draft = await call("create_artifact", { kind: "document", name: "Draft", pinned: false });
    for (const made of [plan, costs, brand]) expect(made).toMatchObject({ pinned: true });
    for (const made of [notes, draft]) expect(made).not.toHaveProperty("pinned");
    // Three pins made within one millisecond still keep their order.
    expect(await pinned()).toEqual([plan.id, costs.id, brand.id]);
    const listed = (await call("list_artifacts")).artifacts as { id: string; pinned?: boolean }[];
    expect(listed.filter((each) => each.pinned).map((each) => each.id).sort()).toEqual([plan.id, costs.id, brand.id].sort());
  });

  it("refuses a pin that is not true or false, and makes nothing", async () => {
    const { call, items } = await workspace();
    expect((await call("create_artifact", { kind: "document", name: "Plan", pinned: "yes" })).error).toMatch(/"pinned" is true or false/);
    expect(await items()).toEqual([]);
  });

  it("pins and unpins an artifact that exists, without a new version of it", async () => {
    const { call, pinned, items } = await workspace();
    const plan = await call("create_artifact", { kind: "document", name: "Plan", markdown: "We launch in May." });
    const costs = await call("create_artifact", { kind: "sheet", name: "Costs", columns: [{ id: "a", name: "A", type: "text" }] });
    const before = (await items()).find((each) => each.id === plan.id)!;
    expect(await call("edit_artifact", { artifact: "Plan", pinned: true })).toMatchObject({ id: plan.id, version: 1, pinned: true });
    // A pin on a sheet needs no revision.
    expect(await call("edit_artifact", { artifact: "Costs", pinned: true })).toMatchObject({ id: costs.id, revision: costs.revision, pinned: true });
    expect(await pinned()).toEqual([plan.id, costs.id]);
    expect((await items()).find((each) => each.id === plan.id)).toMatchObject({ updatedAt: before.updatedAt, version: 1 });
    expect(await call("edit_artifact", { artifact: "Plan", pinned: false })).not.toHaveProperty("pinned");
    expect(await pinned()).toEqual([costs.id]);
  });

  it("pins beside another change, and keeps a pin when an agent that fills every field gives false beside one", async () => {
    const { call, pinned } = await workspace();
    const plan = await call("create_artifact", { kind: "document", name: "Plan", markdown: "We launch in May." });
    expect(await call("edit_artifact", { artifact: "Plan", find: "in May", replace: "in June", pinned: true })).toMatchObject({ version: 2, pinned: true });
    expect(await call("edit_artifact", { artifact: "Plan", append: "Then we rest.", pinned: false })).toMatchObject({ pinned: true });
    expect(await pinned()).toEqual([plan.id]);
    // A change that is refused pins nothing.
    const notes = await call("create_artifact", { kind: "document", name: "Notes", markdown: "Hello." });
    expect((await call("edit_artifact", { artifact: "Notes", find: "not there", replace: "x", pinned: true })).error).toBeDefined();
    expect(await pinned()).not.toContain(notes.id);
  });

  it("keeps the pin of a deleted artifact for when it comes back", async () => {
    const { call, pinned } = await workspace();
    const plan = await call("create_artifact", { kind: "document", name: "Plan", pinned: true });
    await call("delete_artifact", { artifact: "Plan" });
    expect(await pinned()).toEqual([]);
    await call("delete_artifact", { artifact: "Plan", restore: true });
    expect(await pinned()).toEqual([plan.id]);
  });
});

describe("a person pins an artifact on the dashboard", () => {
  it("pins and unpins every kind through the route that changes an artifact", async () => {
    const { call, pinned } = await workspace();
    const made = [
      await call("create_artifact", { kind: "document", name: "Plan" }),
      await call("create_artifact", { kind: "sheet", name: "Costs", columns: [{ id: "a", name: "A", type: "text" }] }),
      await call("create_artifact", { kind: "design system", name: "Brand" }),
    ].map((each) => each.id as string);
    for (const id of made) expect((await client.call<WorkspaceItemSummary>("PATCH", `/api/items/${id}`, { pinned: true })).pinned, id).toBeGreaterThan(0);
    expect(await pinned()).toEqual(made);
    // Pinning again keeps its place.
    await client.call("PATCH", `/api/items/${made[0]}`, { pinned: true });
    expect(await pinned()).toEqual(made);
    for (const id of made) expect(await client.call<WorkspaceItemSummary>("PATCH", `/api/items/${id}`, { pinned: false }), id).not.toHaveProperty("pinned");
    expect(await pinned()).toEqual([]);
  });
});
