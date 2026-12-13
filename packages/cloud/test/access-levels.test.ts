import { env, runInDurableObject } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { STAND_IN_HEADER } from "../../daemon/src/sockets.js";
import type { ProxyProps } from "../src/proxy.js";
import { services } from "./worker.js";

/**
 * Levels of access to connectors in the cloud: the agent's object checks every connector tool call against the
 * person's levels, as the daemon does on a person's own computer (card kcard_e7977c8fa2). The steps follow the
 * real-agent check `check.mjs levels`: Always allow, Ask, Denied and Allow everything.
 */

const worker = (exports as unknown as { default: Fetcher }).default;
const proxyFor = (props: ProxyProps) => (exports as unknown as { TestAgentProxy: (options: { props: ProxyProps }) => Fetcher }).TestAgentProxy({ props });

async function call(who: string, method: string, path: string, body?: unknown): Promise<{ status: number; body: any; text: string }> {
  const response = await worker.fetch(`https://catervas.test${path}`, {
    method,
    headers: { [STAND_IN_HEADER]: who, ...(body !== undefined && { "content-type": "application/json" }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  let parsed: unknown;
  try {
    parsed = text === "" ? undefined : JSON.parse(text);
  } catch {
    parsed = undefined;
  }
  return { status: response.status, body: parsed, text };
}

let made = 0;
async function agentWithMemory() {
  const groupId = (await call("ada", "POST", "/api/groups", { name: `Levels ${++made}` })).body.id as string;
  await call("ada", "POST", `/api/groups/${groupId}/invitations`, { email: "bo@example.com", role: "member" });
  await call("bo", "GET", "/api/me");
  const id = (await call("ada", "POST", "/api/agents", { name: "Ann", harness: { id: "goose" }, groupId })).body.id as string;
  expect((await call("ada", "POST", `/api/agents/${id}/connectors`, { name: "memory", kind: "web", url: "https://levels.test/mcp", open: true })).status).toBe(201);
  const proxy = proxyFor({ agentId: id, groupId, to: "tools" });
  let next = 0;
  const rpc = (method: string, params?: unknown) =>
    proxy.fetch("http://catervas.internal/mcp/memory", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++next, method, ...(params !== undefined && { params }) }),
    });
  const tool = async (name: string) => (await (await rpc("tools/call", { name, arguments: { names: ["x"] } })).json()) as { result: { isError?: boolean; content: { text: string }[] } };
  const listed = async () => ((await (await rpc("tools/list")).json()) as { result: { tools: { name: string }[] } }).result.tools.map((each) => each.name);
  const stub = env.AGENTS.get(env.AGENTS.idFromName(id));
  const waiting = async () => (await stub.approvals()).waiting;
  return { id, groupId, proxy, tool, listed, waiting };
}

/** Wait until the agent's object has a question open for a person. */
async function questionOpen(waiting: () => Promise<{ id: string; tool: string; sessionId?: string | null }[]>): Promise<{ id: string; tool: string; sessionId?: string | null }> {
  for (let tries = 0; tries < 100; tries++) {
    const open = await waiting();
    if (open.length > 0) return open[0]!;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("No question was asked.");
}

describe("levels of access to connectors in the cloud", () => {
  it("shows the levels, allows reading, asks before writing and refuses a Denied category", async () => {
    const { id, tool, listed, waiting } = await agentWithMemory();
    // The tools the connector lists are kept, so the person can set their levels.
    expect(await listed()).toEqual(["read_graph", "create_entities", "delete_entities", "mystery_tool"]);
    const screen = await call("bo", "GET", `/api/agents/${id}/access`);
    expect(screen.status).toBe(200);
    const levels = Object.fromEntries((screen.body.connectors[0].categories as { name: string; level: string }[]).map((each) => [each.name, each.level]));
    expect(levels).toMatchObject({ "Read memory": "allow", "Write memory": "ask", "Delete from memory": "ask", Other: "ask" });

    // Always allow: reading runs with no question.
    services.levelsCalls.length = 0;
    expect((await tool("read_graph")).result.content[0]!.text).toBe("did read_graph");
    expect(await waiting()).toEqual([]);

    // Ask: the call waits for the person, and Allow once passes on that one call.
    const pending = tool("create_entities");
    const question = await questionOpen(waiting);
    expect(question.tool).toContain('"create_entities" (Write memory)');
    expect((await call("ada", "POST", `/api/agents/${id}/permissions/${question.id}`, { optionId: "allow" })).status).toBe(200);
    expect((await pending).result.content[0]!.text).toBe("did create_entities");

    // Refuse: nothing is passed on, and the agent is told why.
    const refusedCall = tool("create_entities");
    const second = await questionOpen(waiting);
    await call("ada", "POST", `/api/agents/${id}/permissions/${second.id}`, { optionId: "reject" });
    const refused = await refusedCall;
    expect(refused.result.isError).toBe(true);
    expect(refused.result.content[0]!.text).toMatch(/refused this use/);

    // The third answer sets the category to Always allow for this agent, so the next call asks nothing.
    const alwaysCall = tool("create_entities");
    const third = await questionOpen(waiting);
    await call("ada", "POST", `/api/agents/${id}/permissions/${third.id}`, { optionId: "always" });
    await alwaysCall;
    expect((await tool("create_entities")).result.content[0]!.text).toBe("did create_entities");
    expect(services.levelsCalls).toEqual(["read_graph", "create_entities", "create_entities", "create_entities"]);

    // Denied: only someone who may change connectors sets it; its tools leave the list, and a call is refused.
    expect((await call("bo", "PUT", `/api/agents/${id}/access/memory`, { levels: { "Delete from memory": "denied" } })).status).toBe(403);
    const denied = await call("ada", "PUT", `/api/agents/${id}/access/memory`, { levels: { "Delete from memory": "denied" } });
    expect(denied.status).toBe(200);
    expect(await listed()).toEqual(["read_graph", "create_entities", "mystery_tool"]);
    const blocked = await tool("delete_entities");
    expect(blocked.result.isError).toBe(true);
    expect(blocked.result.content[0]!.text).toMatch(/has not allowed this agent to use "Delete from memory"/);
    expect(services.levelsCalls).not.toContain("delete_entities");
    expect(await waiting()).toEqual([]);
    const events = await call("ada", "GET", `/api/agents/${id}/events`);
    expect((events.body as { event: { type: string; category?: string } }[]).some((each) => each.event.type === "access.refused" && each.event.category === "Delete from memory")).toBe(true);
    expect((await call("ada", "PUT", `/api/agents/${id}/access/nothing`, { levels: {} })).status).toBe(404);
  });

  it("never passes on a call whose question the object gave up, and answers a late answer in words", async () => {
    const { id, tool, waiting } = await agentWithMemory();
    services.levelsCalls.length = 0;
    const pending = tool("create_entities");
    const question = await questionOpen(waiting);
    const stub = env.AGENTS.get(env.AGENTS.idFromName(id));
    await runInDurableObject(stub, async (object) => (object as unknown as { withdrawGateQuestions(session: undefined): void }).withdrawGateQuestions(undefined));
    const given = await pending;
    expect(given.result.isError).toBe(true);
    expect(given.result.content[0]!.text).toMatch(/stopped waiting/);
    expect(await waiting()).toEqual([]);
    expect((await call("ada", "POST", `/api/agents/${id}/permissions/${question.id}`, { optionId: "allow" })).status).toBe(404);
    expect(services.levelsCalls).toEqual([]);
  });

  it("asks nothing of an agent set to Allow everything, and still refuses a Denied category", async () => {
    const { id, tool, waiting } = await agentWithMemory();
    await call("ada", "PUT", `/api/agents/${id}/access/memory`, { levels: { "Delete from memory": "denied" } });
    expect((await call("ada", "PATCH", `/api/agents/${id}`, { approvals: "auto-all" })).status).toBe(200);
    services.levelsCalls.length = 0;
    expect((await tool("create_entities")).result.content[0]!.text).toBe("did create_entities");
    expect((await tool("mystery_tool")).result.content[0]!.text).toBe("did mystery_tool");
    expect(await waiting()).toEqual([]);
    expect((await tool("delete_entities")).result.isError).toBe(true);
    expect(services.levelsCalls).toEqual(["create_entities", "mystery_tool"]);
    expect((await call("ada", "GET", `/api/agents/${id}/access`)).body.allowsEverything).toBe(true);
  });

  it("checks a connector's program inside the container through the gate, and lists no workspace connectors", async () => {
    const { id, groupId, proxy } = await agentWithMemory();
    await call("ada", "PUT", `/api/agents/${id}/access/memory`, { levels: { "Delete from memory": "denied" } });
    const ask = async (body: unknown) => (await proxy.fetch("http://catervas.internal/gate/memory", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json() as Promise<any>;
    expect(await ask({ call: { name: "read_graph", arguments: {} } })).toEqual({ allow: true });
    expect(await ask({ call: { name: "delete_entities", arguments: {} } })).toMatchObject({ allow: false, message: expect.stringContaining("Delete from memory") });
    expect((await ask({ list: { tools: [{ name: "read_graph" }, { name: "delete_entities" }] } })).tools).toEqual([{ name: "read_graph" }]);
    const unknown = await proxy.fetch("http://catervas.internal/gate/nothing", { method: "POST", body: "{}" });
    expect(unknown.status).toBe(404);
    expect((await call("bo", "GET", `/api/groups/${groupId}/access`)).body).toEqual({ allowsEverything: false, connectors: [] });
  });

  it("starts each program connector through the gate, and lets a service go direct only while every call to it is allowed", async () => {
    const { id } = await agentWithMemory();
    await call("ada", "POST", `/api/agents/${id}/connectors`, { name: "notes", kind: "inside", command: "notes-mcp", args: ["--fast"] });
    const stub = env.AGENTS.get(env.AGENTS.idFromName(id));
    type Server = { name: string; url?: string; command?: string; args?: string[]; env?: { name: string; value: string }[] };
    const serversNow = () => runInDurableObject(stub, async (object) => (await (object as unknown as { toolServers(): Promise<Server[]> }).toolServers()));
    const servers = (await serversNow()) as { name: string; url?: string; command?: string; args?: string[]; env?: { name: string; value: string }[] }[];
    const notes = servers.find((each) => each.name === "notes")!;
    expect(notes.command).toBe("node");
    expect(notes.args).toEqual(["/opt/catervas/connector-gate.mjs", "notes-mcp", "--fast"]);
    expect(notes.env).toContainEqual({ name: "CATERVAS_GATE_URL", value: "http://catervas.internal/gate/notes" });
    // Catervas knows Memory's tools, so it is reached through Catervas, where each call is checked, whatever the Safety setting.
    expect(servers.find((each) => each.name === "memory")!.url).toBe("http://catervas.internal/mcp/memory");
    await call("ada", "PATCH", `/api/agents/${id}`, { approvals: "auto-all" });
    expect((await serversNow()).find((each) => each.name === "memory")!.url).toBe("http://catervas.internal/mcp/memory");
    // A service whose tools Catervas does not know goes direct, as some turn away calls through Cloudflare's Workers.
    await call("ada", "POST", `/api/agents/${id}/connectors`, { name: "docs", kind: "web", url: "https://levels.test/mcp", open: true });
    expect((await serversNow()).find((each) => each.name === "docs")!.url).toBe("https://levels.test/mcp");
  });

  it("shows on a job's screen that its runs wait for a category at Ask, until the category leaves Ask", async () => {
    const { id, groupId, proxy, listed, waiting } = await agentWithMemory();
    await listed();
    const job = await call("ada", "POST", `/api/groups/${groupId}/jobs`, {
      name: "Morning notes",
      schedule: { days: "every day", time: "07:00" },
      runner: id,
      steps: [{ key: "a", kind: "task", title: "Write the notes", instructions: "Write the morning notes.\nhang" }],
    });
    expect(job.status, JSON.stringify(job.body)).toBe(201);
    const needs = async () => (await call("ada", "GET", `/api/jobs/${job.body.id}`)).body.accessNeeds as { connector: string; title: string; category: string }[];
    expect(await needs()).toEqual([]);

    // A question in an ordinary chat is not kept with any job.
    const chat = (await call("ada", "POST", `/api/agents/${id}/sessions`)).body.id as string;
    const toolIn = (conversation: string, name: string) =>
      proxy.fetch("http://catervas.internal/mcp/memory", {
        method: "POST",
        headers: { "content-type": "application/json", "x-catervas-conversation": conversation },
        body: JSON.stringify({ jsonrpc: "2.0", id: 9, method: "tools/call", params: { name, arguments: { names: ["x"] } } }),
      });
    const answer = async (conversation: string) => {
      const pending = toolIn(conversation, "create_entities");
      const question = await questionOpen(waiting);
      expect((await call("ada", "POST", `/api/agents/${id}/permissions/${question.id}`, { optionId: "allow" })).status).toBe(200);
      await pending;
    };
    await answer(chat);
    expect(await needs()).toEqual([]);

    // A run of the job asks about Write memory, so the job's screen names it.
    expect((await call("ada", "POST", `/api/jobs/${job.body.id}/run`)).status).toBe(202);
    const run = await until(async () => {
      const [newest] = (await call("ada", "GET", `/api/jobs/${job.body.id}/runs`)).body as { state: string; sessionIds: string[] }[];
      return newest?.state === "running" && newest.sessionIds.length > 0 ? newest : null;
    });
    await answer(run.sessionIds[0]!);
    expect(await needs()).toEqual([{ connector: "memory", title: expect.any(String), category: "Write memory" }]);

    // The line goes when the category leaves Ask, and comes back when it is at Ask again.
    expect((await call("ada", "PUT", `/api/agents/${id}/access/memory`, { levels: { "Write memory": "allow" } })).status).toBe(200);
    await until(async () => ((await needs()).length === 0 ? true : null));
    expect((await call("ada", "PUT", `/api/agents/${id}/access/memory`, { levels: { "Write memory": "ask" } })).status).toBe(200);
    await until(async () => ((await needs()).length === 1 ? true : null));
    // An agent set to Allow everything is never asked, so the line goes too.
    expect((await call("ada", "PATCH", `/api/agents/${id}`, { approvals: "auto-all" })).status).toBe(200);
    await until(async () => ((await needs()).length === 0 ? true : null));
    await call("ada", "POST", `/api/agents/${id}/stop`);
  });

  it("takes the conversation from the address before the header, as Cato on a Claude subscription sends it", async () => {
    const { id, proxy, waiting } = await agentWithMemory();
    const chat = (await call("ada", "POST", `/api/agents/${id}/sessions`)).body.id as string;
    // Goose hands Claude Code each header with its value replaced, so only the address still says which conversation it is.
    const pending = proxy.fetch(`http://catervas.internal/mcp/memory?catervas_conversation=${chat}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-catervas-conversation": "${GOOSE_CLIENT_SECRET_CATERVAS_CONVERSATION}" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "create_entities", arguments: { names: ["x"] } } }),
    });
    const question = await questionOpen(waiting);
    expect(question.sessionId).toBe(chat);
    expect((await call("ada", "POST", `/api/agents/${id}/permissions/${question.id}`, { optionId: "allow" })).status).toBe(200);
    expect(((await (await pending).json()) as { result: { content: { text: string }[] } }).result.content[0]!.text).toBe("did create_entities");
    await call("ada", "POST", `/api/agents/${id}/stop`);
  });
});

async function until<T>(check: () => Promise<T | null>, ms = 10_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const found = await check();
    if (found !== null) return found;
    if (Date.now() > end) throw new Error("Timed out.");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}
