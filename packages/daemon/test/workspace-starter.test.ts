import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startDaemon, WORKSPACE_CONNECTOR, type AgentView, type GroupView } from "../src/index.js";
import type { Store } from "../src/store.js";
import { Client, tempHome } from "./helpers.js";

/**
 * A workspace made from the dashboard comes with its own agent, named after it, and a page called "Welcome"
 * (owner's request, 2026-11-26). The agent copies the program, place and saved sign-in of the person's most
 * recent agent.
 */

let client: Client;

beforeAll(async () => {
  client = new Client(await startDaemon({ home: tempHome(), port: 0 }));
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
});

const newWorkspace = (body: Record<string, unknown>) => client.call<GroupView>("POST", "/api/groups", body);

/** Call one of the workspace tools as the agent's program would. */
async function workspaceTool(agent: AgentView, name: string, args: Record<string, unknown>): Promise<any> {
  const session = await client.newSession(agent.id);
  const servers = JSON.parse(await client.ask(agent.id, session.id, "connectors")) as {
    name: string;
    url: string;
    headers: { name: string; value: string }[];
  }[];
  const server = servers.find((each) => each.name === WORKSPACE_CONNECTOR)!;
  const response = await fetch(server.url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json",
      authorization: server.headers.find((header) => header.name === "Authorization")!.value,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const body = await response.json();
  return JSON.parse(body.result.content[0].text);
}

describe("a new workspace's agent and Welcome page", () => {
  it("makes an agent named after the workspace, set up like the person's most recent agent", async () => {
    await client.createAgent({ name: "earlier", start: false });

    const group = await newWorkspace({ name: "R&D (EU)", welcomePage: true, firstAgent: true });
    expect(group.members).toHaveLength(1);
    const agent = await client.agent(group.members[0]!);
    expect(agent).toMatchObject({ name: "RD EU-agent", harness: { id: "fake" }, runtime: { type: "local" }, group: { id: group.id } });
    // It is started, ready for its first conversation.
    expect(agent.state).toBe("running");

    const page = await workspaceTool(agent, "read_page", { page: "Welcome" });
    expect(page).toMatchObject({ name: "Welcome", emoji: "👋", inside: null });
    // Markdown given back marks the "&" as plain text; the page itself shows "R&D (EU)".
    expect(page.markdown).toMatch(/This is \*\*R\\?&D \(EU\)\*\*/);
    expect(page.markdown).toContain("**RD EU-agent** is this workspace's agent.");
    expect(page.markdown).toContain("Catervas does not provide the AI");
  });

  it("makes the agent on the program the person chose, which takes its model from the workspace's Model center", async () => {
    await client.createAgent({ name: "chosen-earlier", start: false });
    const group = await newWorkspace({ name: "Chosen", welcomePage: true, firstAgent: true, agentHarness: "fake" });
    const agent = await client.agent(group.members[0]!);
    expect(agent).toMatchObject({ name: "Chosen-agent", harness: { id: "fake" }, group: { id: group.id } });
    expect(agent).not.toHaveProperty("account");
  });

  it("refuses a program that cannot be used, before it makes the workspace", async () => {
    await expect(newWorkspace({ name: "Unknown program", welcomePage: true, firstAgent: true, agentHarness: "no-such-program" })).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining('does not know a harness called "no-such-program"'),
    });
    const groups = await client.call<GroupView[]>("GET", "/api/groups");
    expect(groups.some((group) => group.name === "Unknown program")).toBe(false);
  });

  it("adds a number to the agent's name when that name is already taken", async () => {
    await client.createAgent({ name: "Acme-agent", start: false });
    const group = await newWorkspace({ name: "Acme", welcomePage: true, firstAgent: true });
    expect((await client.agent(group.members[0]!)).name).toBe("Acme-agent-2");
  });

  it("still makes the workspace and its page when the agent cannot be made", async () => {
    // The most recent agent's program is made unknown, as if it had been taken off this computer since.
    const recent = await client.createAgent({ name: "gone-program", start: false });
    const store = (client.daemon.manager as unknown as { store: Store }).store;
    const spec = store.getAgent(recent.id)!.spec;
    store.updateSpec({ ...spec, harness: { id: "no-such-program" } });
    try {
      const group = await newWorkspace({ name: "Unlucky", welcomePage: true, firstAgent: true });
      expect(group.members).toHaveLength(0);
      const agent = await client.createAgent({ name: "Unlucky-reader", groupId: group.id });
      const page = await workspaceTool(agent, "read_page", { page: "Welcome" });
      expect(page.markdown).toContain("If there is none yet, add one from the workspace's Home.");
    } finally {
      store.updateSpec(spec);
    }
  });

  it("gives only the page when the agent is made afterwards, as on the first screen", async () => {
    const group = await newWorkspace({ name: "First", welcomePage: true, firstAgent: false });
    expect(group.members).toHaveLength(0);
    const agent = await client.createAgent({ name: "First-agent", groupId: group.id });
    const page = await workspaceTool(agent, "read_page", { page: "Welcome" });
    expect(page.markdown).toContain("This workspace's agent is listed in the sidebar.");
  });

  it("makes neither when neither is asked for", async () => {
    const group = await newWorkspace({ name: "Bare" });
    expect(group.members).toHaveLength(0);
    const agent = await client.createAgent({ name: "bare-one", groupId: group.id });
    expect(JSON.stringify(await workspaceTool(agent, "list_items", {}))).not.toContain("Welcome");
  });
});
