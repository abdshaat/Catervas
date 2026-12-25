import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AccessView, StoredEvent } from "@catervas/core";
import type { AgentView, LibraryConnector } from "../src/index.js";
import { Client, boot, givenToRunner, sleep, tempHome } from "./helpers.js";

/**
 * Levels of access to connectors: Catervas checks every connector tool call itself, where it passes the call on,
 * and refuses, asks the person, or lets it go on as the person set it. See the page "Levels of access to
 * connectors: the spec".
 */

/** Tools the stand-in service lists, with the hints real connectors give. */
const TOOLS = [
  { name: "read_notes", description: "Read the notes", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
  { name: "write_note", description: "Write a note", inputSchema: { type: "object" }, annotations: { readOnlyHint: false, destructiveHint: false } },
  { name: "delete_note", description: "Delete a note", inputSchema: { type: "object" }, annotations: { destructiveHint: true } },
  { name: "mystery", description: "Says nothing about itself", inputSchema: { type: "object" } },
];

/** A connector service reached over the network, with a key, that counts the calls it gets. */
class NotesService {
  readonly calls: string[] = [];
  readonly keys: string[] = [];
  private server = http.createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      this.keys.push(String(request.headers["x-api-key"] ?? ""));
      const message = JSON.parse(body || "{}");
      let result: unknown = {};
      if (message.method === "tools/list") result = { tools: TOOLS };
      if (message.method === "tools/call") {
        this.calls.push(message.params.name);
        result = { content: [{ type: "text", text: `did ${message.params.name}` }] };
      }
      // Answered as a stream of events, as many connectors answer.
      response.writeHead(200, { "content-type": "text/event-stream", "mcp-session-id": "s1" });
      response.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: message.id, result })}\n\n`);
    });
  });
  origin = "";
  async start() {
    await new Promise<void>((resolve) => this.server.listen(0, "127.0.0.1", resolve));
    this.origin = `http://127.0.0.1:${(this.server.address() as { port: number }).port}`;
  }
  stop() {
    return new Promise((resolve) => this.server.close(resolve));
  }
}

/** A connector that runs as a program on the computer, speaking one message per line. */
const PROGRAM = `
const readline = require("node:readline");
const fs = require("node:fs");
const tools = ${JSON.stringify(TOOLS)};
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  if (message.id === undefined) return;
  let result = {};
  if (message.method === "initialize") result = { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "notes", version: "1" } };
  if (message.method === "tools/list") result = { tools };
  if (message.method === "tools/call") {
    fs.appendFileSync(process.env.CALLS_FILE, message.params.name + "\\n");
    result = { content: [{ type: "text", text: "program did " + message.params.name }] };
  }
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }) + "\\n");
});
`;

let home: string;
let client: Client;
let service: NotesService;
let notes: LibraryConnector;
let program: LibraryConnector;
let callsFile: string;

/** What the agent's harness was told about its connectors. */
async function given(agentId: string): Promise<any[]> {
  const session = await client.newSession(agentId);
  return JSON.parse(await client.ask(agentId, session.id, "connectors"));
}

/** Call a tool through the connector the agent was given, as its harness would. */
async function call(server: { url: string; headers: { name: string; value: string }[] }, tool: string, signal?: AbortSignal) {
  const response = await fetch(server.url, {
    method: "POST",
    headers: { "content-type": "application/json", ...Object.fromEntries(server.headers.map((each) => [each.name, each.value])) },
    body: JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: tool, arguments: { title: "Lunch" } } }),
    signal,
  });
  const text = await response.text();
  const json = text.startsWith("event:") || text.startsWith("data:") ? JSON.parse(text.split("\n").find((line) => line.startsWith("data:"))!.slice(5)) : JSON.parse(text);
  return json.result as { content: { text: string }[]; isError?: boolean };
}

async function list(server: { url: string; headers: { name: string; value: string }[] }): Promise<string[]> {
  const response = await fetch(server.url, {
    method: "POST",
    headers: { "content-type": "application/json", ...Object.fromEntries(server.headers.map((each) => [each.name, each.value])) },
    body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
  });
  const text = await response.text();
  const line = text.split("\n").find((each) => each.startsWith("data:"));
  if (!line) throw new Error(`no data line: ${response.status} ${text.slice(0, 300)}`);
  return JSON.parse(line.slice(5)).result.tools.map((tool: { name: string }) => tool.name);
}

async function waitFor<T>(find: () => Promise<T | undefined>, ms = 10_000): Promise<T> {
  const until = Date.now() + ms;
  for (;;) {
    const found = await find();
    if (found !== undefined) return found;
    if (Date.now() > until) throw new Error("timed out");
    await sleep(25);
  }
}

/** The question Catervas is asking about a connector tool, once it shows. */
function question(agentId: string, after: number) {
  return waitFor(async () => {
    const events = await client.events(agentId, after);
    const asked = events.find(
      (each): each is StoredEvent & { event: { type: "permission.request" } } =>
        each.event.type === "permission.request" && each.event.id.startsWith("catervas-ask-"),
    );
    return asked?.event;
  });
}

async function agentWith(connector: LibraryConnector, secrets: Record<string, string> = {}): Promise<AgentView> {
  const agent = await client.createAgent({ start: false });
  await client.call("POST", `/api/agents/${agent.id}/connectors`, { connectorId: connector.id, secrets });
  return client.call("POST", `/api/agents/${agent.id}/start`);
}

beforeAll(async () => {
  service = new NotesService();
  await service.start();
  home = tempHome();
  client = await boot(home);
  notes = await client.call("POST", "/api/connectors", {
    kind: "http",
    name: "notes",
    url: `${service.origin}/mcp`,
    secrets: ["x-api-key"],
  });
  const script = path.join(home, "notes-program.cjs");
  fs.writeFileSync(script, PROGRAM);
  callsFile = path.join(home, "program-calls.txt");
  program = await client.call("POST", "/api/connectors", {
    kind: "stdio",
    name: "jotter",
    command: process.execPath,
    args: [script],
    env: { CALLS_FILE: callsFile },
  });
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  await service.stop();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("levels of access to connectors", () => {
  it("points a connector with a key at Catervas, which adds the key, so the agent never holds it", async () => {
    const agent = await agentWith(notes, { "x-api-key": "secret-key-1" });
    const [server] = await given(agent.id);
    expect(server.url).toBe(`${client.daemon.url}/mcp/${agent.id}/notes`);
    expect(JSON.stringify(server)).not.toContain("secret-key-1");
    expect(await list(server)).toContain("read_notes");
    expect(service.keys.at(-1)).toBe("secret-key-1");
  });

  it("sorts tools by their own hints, with reading at Always allow and the rest at Ask", async () => {
    const agent = await agentWith(notes, { "x-api-key": "k" });
    const [server] = await given(agent.id);
    await list(server);
    const view = await client.call<AccessView>("GET", `/api/agents/${agent.id}/access`);
    const categories = view.connectors[0]!.categories.map((each) => [each.name, each.level, each.tools.map((tool) => tool.name)]);
    expect(categories).toEqual([
      ["Read", "allow", ["read_notes"]],
      ["Write", "ask", ["write_note"]],
      ["Delete", "ask", ["delete_note"]],
      ["Other", "ask", ["mystery"]],
    ]);
    // The tools of the first listing are not new: only a tool the service adds later is marked for the person to look at.
    expect(view.connectors[0]!.newTools).toBe(0);
  });

  it("runs Always allow with no question, asks at Ask, and refuses and hides Denied", async () => {
    const agent = await agentWith(notes, { "x-api-key": "k" });
    const [server] = await given(agent.id);
    await list(server);

    expect((await call(server, "read_notes")).content[0]!.text).toBe("did read_notes");

    // Ask: the call waits until the person answers, here with Allow once.
    const before = (await client.events(agent.id)).length;
    const waiting = call(server, "write_note");
    const asked = await question(agent.id, 0);
    expect(asked.tool).toContain('"write_note" (Write) in notes');
    expect(asked.tool).toContain("title: Lunch");
    expect(asked.options.map((option) => option.label)).toEqual(["Allow once", "Refuse", "Always allow Write for " + agent.name]);
    expect(service.calls).not.toContain("write_note");
    await client.call("POST", `/api/agents/${agent.id}/permissions/${asked.id}`, { optionId: "allow" });
    expect((await waiting).content[0]!.text).toBe("did write_note");

    // Refuse: the call is not passed on, and the agent is told in plain words.
    const count = service.calls.length;
    const refusedCall = call(server, "write_note");
    const second = await waitFor(async () => {
      const events = await client.events(agent.id, before);
      const open = events.filter((each) => each.event.type === "permission.request" && each.event.id !== asked.id);
      return open.at(-1)?.event as { id: string } | undefined;
    });
    await client.call("POST", `/api/agents/${agent.id}/permissions/${second.id}`, { optionId: "reject" });
    const refused = await refusedCall;
    expect(refused.isError).toBe(true);
    expect(refused.content[0]!.text).toMatch(/refused this use of "write_note"/);
    expect(service.calls.length).toBe(count);

    // Denied: the tool is left out of the list, and a direct call is refused without reaching the service.
    await client.call("PUT", `/api/agents/${agent.id}/access/notes`, { levels: { Delete: "denied" } });
    expect(await list(server)).not.toContain("delete_note");
    const denied = await call(server, "delete_note");
    expect(denied.isError).toBe(true);
    expect(denied.content[0]!.text).toMatch(/has not allowed this agent to use "Delete" in notes/);
    expect(service.calls).not.toContain("delete_note");
    const events = await client.events(agent.id);
    expect(events.some((each) => each.event.type === "access.refused" && each.event.category === "Delete")).toBe(true);
  });

  it("sets Always allow from the third answer, so the next call asks nothing", async () => {
    const agent = await agentWith(notes, { "x-api-key": "k" });
    const [server] = await given(agent.id);
    const waiting = call(server, "mystery");
    const asked = await question(agent.id, 0);
    await client.call("POST", `/api/agents/${agent.id}/permissions/${asked.id}`, { optionId: "always" });
    expect((await waiting).content[0]!.text).toBe("did mystery");
    const view = await client.call<AccessView>("GET", `/api/agents/${agent.id}/access`);
    expect(view.connectors[0]!.categories.find((each) => each.name === "Other")).toMatchObject({ level: "allow", from: "agent" });
    expect((await call(server, "mystery")).content[0]!.text).toBe("did mystery");
  });

  it("never asks an agent set to Allow everything, and still refuses what is Denied", async () => {
    const agent = await agentWith(notes, { "x-api-key": "k" });
    await client.call("PATCH", `/api/agents/${agent.id}`, { approvals: "auto-all" });
    const [server] = await given(agent.id);
    await list(server);
    expect((await call(server, "write_note")).content[0]!.text).toBe("did write_note");
    expect((await client.events(agent.id)).some((each) => each.event.type === "permission.request")).toBe(false);
    await client.call("PUT", `/api/agents/${agent.id}/access/notes`, { levels: { Write: "denied" } });
    expect((await call(server, "write_note")).isError).toBe(true);
    expect((await client.call<AccessView>("GET", `/api/agents/${agent.id}/access`)).allowsEverything).toBe(true);
  });

  it("withdraws the question and passes nothing on when the agent gives up waiting", async () => {
    const agent = await agentWith(notes, { "x-api-key": "k" });
    const [server] = await given(agent.id);
    const controller = new AbortController();
    const waiting = call(server, "delete_note", controller.signal).catch(() => "given up");
    const asked = await question(agent.id, 0);
    controller.abort();
    expect(await waiting).toBe("given up");
    await waitFor(async () => {
      const events = await client.events(agent.id);
      return events.some((each) => each.event.type === "permission.resolved" && each.event.id === asked.id && each.event.choice === null) ? true : undefined;
    });
    expect(service.calls).not.toContain("delete_note");
  });

  it("gives a workspace's agents the workspace's levels, with an agent's own level winning either way", async () => {
    const group = await client.call<{ id: string }>("POST", "/api/groups", { name: `Levels ${Date.now()}` });
    await client.call("POST", `/api/groups/${group.id}/connectors`, { connectorId: notes.id, secrets: { "x-api-key": "group-key" } });
    const agent = await client.createAgent({ start: false, groupId: group.id });
    await client.call("POST", `/api/agents/${agent.id}/start`);
    const [server] = (await given(agent.id)).filter((each: { name: string }) => each.name === "notes");
    await list(server);
    await client.call("PUT", `/api/groups/${group.id}/access/notes`, { levels: { Read: "denied" } });
    expect((await call(server, "read_notes")).isError).toBe(true);

    // The agent's own level is looser than the workspace's, and wins.
    await client.call("PUT", `/api/agents/${agent.id}/access/notes`, { levels: { Read: "allow" } });
    expect((await call(server, "read_notes")).content[0]!.text).toBe("did read_notes");
    const mine = await client.call<AccessView>("GET", `/api/agents/${agent.id}/access`);
    expect(mine.connectors[0]!.categories[0]).toMatchObject({ name: "Read", level: "allow", from: "agent", workspaceLevel: "denied" });
    const theirs = await client.call<AccessView>("GET", `/api/groups/${group.id}/access`);
    expect(theirs.connectors[0]!.categories[0]).toMatchObject({ level: "denied", agentsWithOwn: 1 });

    // One press back to the workspace's level.
    await client.call("PUT", `/api/agents/${agent.id}/access/notes`, { levels: { Read: null } });
    expect((await call(server, "read_notes")).isError).toBe(true);
    // A workspace connector's tools are moved on the workspace's screen only.
    const moved = await client.call("PUT", `/api/agents/${agent.id}/access/notes`, { moves: { mystery: "Read" } }).catch((error) => error);
    expect(moved.status).toBe(400);
  });

  it("checks a connector that runs as a program on the computer, through the go-between program", async () => {
    const agent = await agentWith(program);
    const [server] = givenToRunner(client, agent.id);
    expect(server!.args[0]).toMatch(/connector-gate\.mjs$/);
    expect(JSON.stringify(server!.env)).toContain("CATERVAS_GATE_URL");
    // The runner checks each call, starts the program and gives the harness an address of its own.
    const [seen] = await given(agent.id);
    expect(seen).toMatchObject({ type: "http", name: "jotter", url: expect.stringMatching(/^http:\/\/127\.0\.0\.1:\d+\/connector\//) });

    const session = await client.newSession(agent.id);
    expect(await client.ask(agent.id, session.id, "use jotter read_notes")).toBe("program did read_notes");
    await client.call("PUT", `/api/agents/${agent.id}/access/jotter`, { levels: { Delete: "denied" } });
    expect(await client.ask(agent.id, session.id, "use jotter delete_note")).toMatch(/has not allowed this agent to use "Delete"/);
    const calls = fs.existsSync(callsFile) ? fs.readFileSync(callsFile, "utf8") : "";
    expect(calls).toContain("read_notes");
    expect(calls).not.toContain("delete_note");
  });

  it("answers the agent program's own question about a connector tool, so the person is asked at most once", async () => {
    const agent = await agentWith(notes, { "x-api-key": "k" });
    const session = await client.newSession(agent.id);
    // Set to ask, as every agent starts, the stand-in asks before every connector tool, as Claude Code does.
    expect(await client.ask(agent.id, session.id, "mode")).toBe("ask");
    expect(await client.ask(agent.id, session.id, "use notes read_notes")).toBe("did read_notes");
    const asked = (await client.events(agent.id)).filter((each) => each.event.type === "permission.request");
    expect(asked.length).toBe(1);
    const resolved = (await client.events(agent.id)).filter((each) => each.event.type === "permission.resolved");
    expect(resolved.length).toBe(1);
  });
});
