import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AgentView, CatalogEntry, LibraryConnector } from "../src/index.js";
import { Client, boot, sleep, tempHome } from "./helpers.js";

/**
 * The Playwright connector starts a browser that is installed. Started as `npx -y @playwright/mcp@latest` with no
 * options, Playwright MCP looked for Google Chrome at /opt/google/chrome/chrome, which many computers lack, so every
 * call failed. And each new release of @latest needed a newer browser build than the one installed.
 */

/** A connector program that answers a tool call, as the access-levels test's program does. */
const PROGRAM = `
const readline = require("node:readline");
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  if (message.id === undefined) return;
  let result = {};
  if (message.method === "initialize") result = { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "pages", version: "1" } };
  if (message.method === "tools/list") result = { tools: [{ name: "open_page", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } }] };
  if (message.method === "tools/call") result = { content: [{ type: "text", text: "program did " + message.params.name }] };
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }) + "\\n");
});
`;

/** A command that readies something: it prints progress, as Playwright's browser install does, and leaves a mark. */
const PREPARE = `
process.stdout.write("|■■■■■■■■■■| 100% of 131.1 MiB\\n");
require("node:fs").writeFileSync(process.argv[2], "ready");
`;

let home: string;
let client: Client;

beforeAll(async () => {
  home = tempHome();
  client = await boot(home);
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

async function agentWith(connector: LibraryConnector): Promise<AgentView> {
  const agent = await client.createAgent({ start: false });
  await client.call("POST", `/api/agents/${agent.id}/connectors`, { connectorId: connector.id, secrets: {} });
  return client.call("POST", `/api/agents/${agent.id}/start`);
}

/** What the agent's harness was told about its connectors. */
async function given(agentId: string): Promise<{ name: string; args: string[]; env: { name: string; value: string }[] }[]> {
  const session = await client.newSession(agentId);
  return JSON.parse(await client.ask(agentId, session.id, "connectors"));
}

const envOf = (server: { env: { name: string; value: string }[] }) =>
  Object.fromEntries(server.env.map((each) => [each.name, each.value]));

describe("the Playwright connector", () => {
  it("is listed at a fixed version, with Playwright's own Chromium, and installs that browser", async () => {
    const catalog = await client.call<CatalogEntry[]>("GET", "/api/catalog");
    const connector = catalog.find((entry) => entry.name === "playwright")!.connector;
    if (connector.kind !== "stdio") throw new Error("Playwright is a program");
    const version = connector.args.find((arg) => arg.startsWith("@playwright/mcp@"))!;
    expect(version).toMatch(/^@playwright\/mcp@\d+\.\d+\.\d+$/);
    expect(connector.args).toEqual(["-y", version, "--browser", "chromium", "--headless"]);
    expect(JSON.parse(connector.env.CATERVAS_CONNECTOR_PREPARE!)).toEqual(["npx", "-y", version, "install-browser", "chrome-for-testing"]);
  });

  it("starts with today's command for an agent that added it when the catalog said @latest", async () => {
    const old = await client.call<LibraryConnector>("POST", "/api/connectors", {
      kind: "stdio",
      name: "playwright",
      command: "npx",
      args: ["-y", "@playwright/mcp@latest"],
    });
    try {
      const agent = await agentWith(old);
      const [server] = await given(agent.id);
      expect(server!.args.slice(1)).toEqual(["npx", "-y", "@playwright/mcp@0.0.87", "--browser", "chromium", "--headless"]);
      expect(envOf(server!).CATERVAS_CONNECTOR_PREPARE).toContain("install-browser");
    } finally {
      await client.destroyAll();
      await client.call("DELETE", `/api/connectors/${old.id}`);
    }
  });

  it("keeps a Playwright command that the person wrote themselves", async () => {
    const own = await client.call<LibraryConnector>("POST", "/api/connectors", {
      kind: "stdio",
      name: "playwright",
      command: "npx",
      args: ["-y", "@playwright/mcp@0.0.80", "--browser", "firefox"],
    });
    try {
      const agent = await agentWith(own);
      const [server] = await given(agent.id);
      expect(server!.args.slice(1)).toEqual(["npx", "-y", "@playwright/mcp@0.0.80", "--browser", "firefox"]);
      expect(envOf(server!).CATERVAS_CONNECTOR_PREPARE).toBeUndefined();
    } finally {
      await client.destroyAll();
      await client.call("DELETE", `/api/connectors/${own.id}`);
    }
  });
});

describe("a connector's command that readies what it needs", () => {
  it("runs beside the connector, and its output does not reach the connector's messages", async () => {
    const program = path.join(home, "pages-program.cjs");
    const prepare = path.join(home, "prepare.cjs");
    const mark = path.join(home, "prepared.txt");
    fs.writeFileSync(program, PROGRAM);
    fs.writeFileSync(prepare, PREPARE);
    const connector = await client.call<LibraryConnector>("POST", "/api/connectors", {
      kind: "stdio",
      name: "pages",
      command: process.execPath,
      args: [program],
      env: { CATERVAS_CONNECTOR_PREPARE: JSON.stringify([process.execPath, prepare, mark]) },
    });
    const agent = await agentWith(connector);
    const session = await client.newSession(agent.id);
    expect(await client.ask(agent.id, session.id, "use pages open_page")).toBe("program did open_page");
    for (let tries = 0; tries < 200 && !fs.existsSync(mark); tries++) await sleep(25);
    expect(fs.readFileSync(mark, "utf8")).toBe("ready");
  });
});
