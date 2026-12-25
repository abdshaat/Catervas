import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { McpServerSpec } from "@catervas/core";
import { ConnectorHost } from "../../runner/src/connector-host.js";
import { claudePrograms, codexFirstAlone } from "../../runner/src/own-programs.js";
import { isAlive, sleep, tempHome } from "./helpers.js";

/**
 * The runner serves the connectors that are programs on the computer. A program starts when a conversation calls it,
 * and not for each conversation that opens, so that many threads fit in the memory (25 December 2026).
 */

/** A connector that counts its starts, and remembers what its conversation did, as a browser does. */
const PROGRAM = `
const fs = require("node:fs");
fs.appendFileSync(process.env.STARTS, process.pid + "\\n");
let calls = 0;
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\\n");
let tools = [{ name: "note", inputSchema: { type: "object" } }];
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  if (method === "notifications/cancelled") return send({ id: params.requestId, result: { content: [{ type: "text", text: "cancelled" }] } });
  if (id === undefined) return;
  if (method === "initialize") return send({ id, result: { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "notes", version: "1" } } });
  if (method === "tools/list") return send({ id, result: { tools } });
  if (method !== "tools/call") return send({ id, error: { code: -32601, message: "no" } });
  if (params.name === "die") process.exit(3);
  if (params.name === "hang") return;
  if (params.name === "grow") { tools = [...tools, { name: "more", inputSchema: { type: "object" } }]; send({ method: "notifications/tools/list_changed" }); }
  send({ id, result: { content: [{ type: "text", text: (process.env.GREETING ?? "") + " call " + ++calls }] } });
});
`;

let home: string;
let host: ConnectorHost;
let served: Extract<McpServerSpec, { url: string }>;

const starts = () => (fs.existsSync(path.join(home, "starts")) ? fs.readFileSync(path.join(home, "starts"), "utf8").trim().split("\n").map(Number) : []);

/** One conversation's connection, as the agent program makes it. */
class Connection {
  private session: string | null = null;
  private nextId = 1;
  constructor(readonly conversation: string) {}

  post(message: object, signal?: AbortSignal): Promise<Response> {
    return fetch(served.url, {
      method: "POST",
      headers: {
        ...Object.fromEntries(served.headers.map(({ name, value }) => [name.toLowerCase(), value])),
        "x-catervas-conversation": this.conversation,
        "content-type": "application/json",
        ...(this.session && { "mcp-session-id": this.session }),
      },
      body: JSON.stringify({ jsonrpc: "2.0", ...message }),
      ...(signal && { signal }),
    });
  }

  async ask(method: string, params: object = {}): Promise<any> {
    const response = await this.post({ id: this.nextId++, method, params });
    this.session = response.headers.get("mcp-session-id") ?? this.session;
    const text = await response.text();
    const lines = text.split("\n").filter((line) => line.startsWith("data: ")).map((line) => JSON.parse(line.slice(6)));
    return lines.length > 0 ? lines.find((line) => line.id !== undefined) : JSON.parse(text);
  }

  async open(): Promise<this> {
    const answer = await this.ask("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    expect(answer.result.serverInfo.name).toBe("notes");
    await this.post({ method: "notifications/initialized" });
    return this;
  }

  async tools(): Promise<string[]> {
    return (await this.ask("tools/list")).result.tools.map((tool: { name: string }) => tool.name);
  }

  async call(name: string): Promise<string> {
    return (await this.ask("tools/call", { name, arguments: {} })).result.content[0].text;
  }
}

async function until(done: () => boolean): Promise<void> {
  for (let tries = 0; tries < 200 && !done(); tries++) await sleep(25);
  expect(done()).toBe(true);
}

beforeEach(async () => {
  home = tempHome();
  fs.writeFileSync(path.join(home, "program.cjs"), PROGRAM);
  host = new ConnectorHost({
    env: { PATH: process.env.PATH! },
    cwd: home,
    logFile: path.join(home, "connectors.log"),
    programs: () => [{ name: "notes", command: process.execPath, args: [path.join(home, "program.cjs")], env: { GREETING: "hello", STARTS: path.join(home, "starts") } }],
    times: { unusedMs: 300, stopMs: 300 },
  });
  await host.listen();
  const [one] = host.programs([]);
  served = one as typeof served;
});

afterEach(() => {
  host.close();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("the connectors that the runner serves", () => {
  it("start one program to learn what a connector offers, however many conversations open", async () => {
    const all = await Promise.all(Array.from({ length: 12 }, (_, at) => new Connection(`c${at}`).open()));
    for (const each of all) expect(await each.tools()).toEqual(["note"]);
    expect(starts()).toHaveLength(1);
    // Nobody called it, so it stops, and the next conversation needs none either.
    await until(() => host.running() === 0);
    await until(() => !isAlive(starts()[0]!));
    expect(await (await new Connection("late").open()).tools()).toEqual(["note"]);
    expect(starts()).toHaveLength(1);
  });

  it("give each conversation that calls one a program of its own, with its settings, until the conversation closes", async () => {
    const [one, two] = [await new Connection("one").open(), await new Connection("two").open()];
    expect(await one.call("note")).toBe("hello call 1");
    expect(await one.call("note")).toBe("hello call 2");
    expect(await two.call("note")).toBe("hello call 1");
    // A used program stays, because it possibly holds what the conversation did.
    await sleep(500);
    expect(host.running()).toBe(2);
    expect(host.holds("one")).toBe(true);
    host.endConversation("one");
    expect(host.holds("one")).toBe(false);
    expect(host.running()).toBe(1);
    await until(() => starts().filter(isAlive).length === 1);
    expect(await two.call("note")).toBe("hello call 2");
  });

  it("answer a call whose program stops, and start the program again for the next one", async () => {
    const one = await new Connection("one").open();
    expect(await one.call("die")).toMatch(/stopped \(exit code 3\)/);
    expect(await one.call("note")).toBe("hello call 1");
  });

  it("answer a call that is cancelled", async () => {
    const one = await new Connection("one").open();
    const hanging = one.ask("tools/call", { name: "hang", arguments: {} });
    await until(() => host.holds("one"));
    await sleep(100);
    await one.post({ method: "notifications/cancelled", params: { requestId: 2 } });
    expect((await hanging).result.content[0].text).toBe("cancelled");
  });

  it("keep new tools of one conversation out of the others", async () => {
    const [one, two] = [await new Connection("one").open(), await new Connection("two").open()];
    await one.call("grow");
    expect(await one.tools()).toEqual(["note", "more"]);
    expect(await two.tools()).toEqual(["note"]);
  });

  it("stop the program of a connection that died in the middle of a call, when the conversation opens again", async () => {
    const one = await new Connection("one").open();
    const died = new AbortController();
    const hanging = one.post({ id: 9, method: "tools/call", params: { name: "hang", arguments: {} } }, died.signal).then((response) => response.text());
    await until(() => host.holds("one"));
    died.abort();
    await expect(hanging).rejects.toThrow();
    await sleep(100);
    const again = await new Connection("one").open();
    expect(await again.call("note")).toBe("hello call 1");
    expect(host.running()).toBe(1);
  });

  it("refuse a call without the agent's own key, and one from a web page", async () => {
    const plain = await fetch(served.url, { method: "POST", body: "{}" });
    expect(plain.status).toBe(401);
    const page = await fetch(served.url, { method: "POST", body: "{}", headers: { authorization: served.headers[0]!.value, origin: "https://example.com" } });
    expect(page.status).toBe(401);
  });

  it("stop with the agent", async () => {
    const one = await new Connection("one").open();
    await one.call("note");
    host.close();
    await until(() => !starts().some(isAlive));
  });
});

describe("the programs that an agent added to Claude Code itself", () => {
  const found = (settings: object, taken: string[] = [], project?: object) => {
    fs.writeFileSync(path.join(home, ".claude.json"), JSON.stringify(settings));
    if (project) fs.writeFileSync(path.join(home, ".mcp.json"), JSON.stringify(project));
    return claudePrograms({ CLAUDE_CONFIG_DIR: home, KEY: "k1" }, home, taken);
  };

  it("are read with their settings filled in", () => {
    expect(found({ mcpServers: { git: { type: "stdio", command: "uvx", args: ["mcp-git", "${PLACE:-here}"], env: { TOKEN: "${KEY}" } }, plain: { command: "x" } } })).toEqual([
      { name: "git", command: "uvx", args: ["mcp-git", "here"], env: { TOKEN: "k1" } },
      { name: "plain", command: "x", args: [], env: {} },
    ]);
    expect(found({})).toEqual([]);
    fs.rmSync(path.join(home, ".claude.json"));
    expect(claudePrograms({ CLAUDE_CONFIG_DIR: home }, home, [])).toEqual([]);
  });

  it("stay with Claude Code when they are not plain, or when the project says something about the name", () => {
    const x = { type: "stdio", command: "x" };
    expect(found({ mcpServers: { web: { type: "http", url: "https://example.com" }, unknown: { ...x, timeout: 5 }, empty: { ...x, args: ["${NOWHERE}"] }, "catervas-jobs": x } }, ["catervas-jobs"])).toEqual([]);
    expect(found({ mcpServers: { a: x, b: x, c: x, d: x }, projects: { [home]: { mcpServers: { a: x }, disabledMcpServers: ["b"] } } }, [], { mcpServers: { c: x } }).map(({ name }) => name)).toEqual(["d"]);
  });
});

it("the first Codex thread opens alone only when Codex has connectors of its own", () => {
  const home = tempHome();
  const alone = () => codexFirstAlone({ CODEX_HOME: home }, home);
  const file = path.join(home, "config.toml");
  expect(alone()).toBe(0);
  fs.writeFileSync(file, 'model = "x"\n# [mcp_servers.git]\n[model_providers.mine]\nname = "x"\n');
  expect(alone()).toBe(0);
  for (const text of ['[mcp_servers.git]\ncommand = "uvx"', 'mcp_servers.git = { command = "uvx" }', '[mcp_servers]\ngit = { command = "uvx" }']) {
    fs.writeFileSync(file, 'model = "x"\n' + text + "\n");
    expect(alone()).toBeGreaterThan(0);
  }
});
