import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { fakeAgentPath } from "@catervas/adapters";
import type { ClaudeConnectorsView, ModelCenterView } from "@catervas/core";
import type { AgentView, GroupView } from "../src/index.js";
import { connectorKey, connectorKeyOfTool, readAuthStatus, readConnectorList } from "../src/claude-connectors.js";
import { Client, boot, send, tempHome } from "./helpers.js";

/**
 * The connectors of a person's own Claude account (owner, 22 December 2026): an agent on Claude Code signs in on
 * Anthropic's page, and each connector stays off until the person switches it on for that agent. A stand-in program
 * plays Claude Code's own commands, so the tests need no account.
 */
describe("what Claude Code prints", () => {
  it("gives the account of a sign-in with a Claude plan, and none for a key or no sign-in", () => {
    const signedIn = { loggedIn: true, authMethod: "claude.ai", email: "ada@example.com", subscriptionType: "max", loginExpiresAt: "2027-01-20T16:37:16.621Z" };
    expect(readAuthStatus(JSON.stringify(signedIn))).toEqual({ email: "ada@example.com", plan: "max", endsAt: Date.parse("2027-01-20T16:37:16.621Z") });
    expect(readAuthStatus(JSON.stringify({ loggedIn: false, authMethod: "none", loginExpiresAt: null }))).toBeNull();
    expect(readAuthStatus(JSON.stringify({ loggedIn: true, authMethod: "api_key" }))).toBeNull();
    expect(readAuthStatus(`A warning first.\n${JSON.stringify(signedIn, null, 2)}\n`)?.plan).toBe("max");
    expect(readAuthStatus("no answer")).toBeUndefined();
  });

  it("gives the connectors of the account with their state, and leaves out every other server", () => {
    const printed = [
      "Checking MCP server health…",
      "",
      "claude.ai Gmail: https://gmailmcp.googleapis.com/mcp/v1 - ✔ Connected",
      "claude.ai Microsoft 365: https://microsoft365.mcp.claude.com/personal/mcp - ✔ Connected",
      "claude.ai Plane: https://mcp.plane.so/http/mcp - ! Needs authentication",
      "claude.ai Broken: https://broken.example/mcp - ✘ Failed to connect",
      "plugin:finance:gmail:  (HTTP) - - Not configured",
      "my-own: https://own.example/mcp (HTTP) - ✔ Connected",
    ].join("\n");
    expect(readConnectorList(printed)).toEqual([
      { name: "Gmail", host: "gmailmcp.googleapis.com", state: "ready" },
      { name: "Microsoft 365", host: "microsoft365.mcp.claude.com", state: "ready" },
      { name: "Plane", host: "mcp.plane.so", state: "sign-in" },
      { name: "Broken", host: "broken.example", state: "problem" },
    ]);
    expect(readConnectorList("No MCP servers configured. Use `claude mcp add` to add a server.")).toEqual([]);
    expect(readConnectorList("something else went wrong")).toBeNull();
  });

  it("matches a tool to its connector as Claude Code names it", () => {
    expect(connectorKey("Microsoft 365")).toBe("claude_ai_Microsoft_365");
    expect(connectorKeyOfTool("mcp__claude_ai_Microsoft_365__get_me")).toBe("claude_ai_Microsoft_365");
    expect(connectorKeyOfTool("mcp__catervas-workspace__create_page")).toBeNull();
    expect(connectorKeyOfTool("Bash")).toBeNull();
  });
});

describe("an agent's Claude connectors", () => {
  let home: string;
  let account: string;
  let client: Client;
  let group: GroupView;
  const originalPath = process.env.PATH;

  const view = (id: string) => client.call<ClaudeConnectorsView>("GET", `/api/agents/${id}/claude-connectors`);
  const post = (id: string, what: string, body: unknown = {}) => client.call<ClaudeConnectorsView>("POST", `/api/agents/${id}/claude-connectors/${what}`, body);
  const allow = (id: string, name: string, on: boolean) => client.call<ClaudeConnectorsView>("PUT", `/api/agents/${id}/claude-connectors/allowed`, { name, on });
  const connectors = (...lines: string[]) => fs.writeFileSync(path.join(account, "connectors"), lines.join("\n"));
  const make = () => client.createAgent({ harness: { id: "claudish" }, groupId: group.id });
  const say = async (agent: AgentView, words: string) => {
    const session = await client.newSession(agent.id);
    return client.ask(agent.id, session.id, words);
  };
  const env = (agent: AgentView, name: string) => say(agent, `env ${name}`);
  const signedIn = async (agent: AgentView) => {
    await post(agent.id, "sign-in");
    fs.writeFileSync(path.join(account, "approved"), "yes");
    await vi.waitFor(async () => expect((await view(agent.id)).account).not.toBeNull(), { timeout: 20_000, interval: 100 });
    fs.rmSync(path.join(account, "approved"), { force: true });
    await vi.waitFor(async () => expect((await view(agent.id)).checking).toBe(false), { timeout: 20_000, interval: 100 });
  };
  /** Wait until the restart that a change asks for is over: the agent runs with this value of a variable. */
  const until = (agent: AgentView, name: string, value: string) =>
    vi.waitFor(async () => {
      expect((await client.agent(agent.id)).state).toBe("running");
      expect(await env(agent, name)).toBe(value);
    }, { timeout: 30_000, interval: 300 });
  const gate = async (agent: AgentView, tool: string, secret?: string) =>
    send(`${client.daemon.url}/agent/${agent.id}/claude-connector-gate`, "POST", { authorization: `Bearer ${secret ?? (await client.secretOf(agent.id))}`, "content-type": "application/json" }, JSON.stringify({ tool }));

  beforeAll(async () => {
    home = tempHome();
    account = path.join(home, "claude-account");
    const bin = path.join(home, "host-bin");
    for (const dir of [account, bin, path.join(home, "manifests")]) fs.mkdirSync(dir, { recursive: true });
    connectors("Gmail https://gmail.example/mcp Connected", "Notion https://notion.example/mcp Connected", "Plane https://plane.example/mcp Needs authentication");
    fs.writeFileSync(path.join(bin, "standin.mjs"), STAND_IN.replaceAll("ACCOUNT", JSON.stringify(account)).replaceAll("FAKE_AGENT", JSON.stringify(fakeAgentPath)));
    fs.writeFileSync(path.join(bin, "claudish"), `#!/bin/sh\nexec "${process.execPath}" "${path.join(bin, "standin.mjs")}" "$@"\n`, { mode: 0o755 });
    process.env.PATH = `${bin}${path.delimiter}${originalPath}`;
    fs.writeFileSync(
      path.join(home, "manifests", "claudish.json"),
      JSON.stringify({ id: "claudish", displayName: "Claudish", binaries: ["claudish"], launch: { kind: "binary", args: ["acp"] }, claudeAccount: true, modelKinds: { anthropic: { env: "ANTHROPIC_API_KEY" } } }),
    );
    client = await boot(home);
    group = await client.call<GroupView>("POST", "/api/groups", { name: "Claude connectors" });
  });

  afterAll(async () => {
    await client.destroyAll();
    await client.daemon.close();
    process.env.PATH = originalPath;
    fs.rmSync(home, { recursive: true, force: true });
  });

  it("are offered only where the agent's program can use them", async () => {
    const agent = await make();
    expect(agent.claudeConnectors).toBe(true);
    expect(await view(agent.id)).toMatchObject({ account: null, connectors: [], signingIn: null });
    const other = await client.createAgent({ groupId: group.id });
    expect(other.claudeConnectors).toBeUndefined();
    await expect(view(other.id)).rejects.toMatchObject({ status: 400 });
  });

  it("stay away from an agent whose person switched none on, also when its program is signed in some other way", async () => {
    const agent = await make();
    expect(await env(agent, "ENABLE_CLAUDEAI_MCP_SERVERS")).toBe("false");
    const settings = JSON.parse(await say(agent, "session-meta")).claudeCode.options.settings;
    expect(settings).toMatchObject({ disableClaudeAiConnectors: true, syncClaudeAiPlugins: false, syncClaudeAiSkills: false });
  });

  it("show after a sign-in on Anthropic's page, all off, while the agent keeps its own key", async () => {
    const agent = await make();
    await client.call<ModelCenterView>("POST", `/api/agents/${agent.id}/model-center/keys`, { key: "sk-ant-api03-test-0001" });
    const started = await post(agent.id, "sign-in");
    expect(started.signingIn?.page).toBe("https://claude.com/cai/oauth/authorize?code=true");
    await vi.waitFor(async () => expect((await view(agent.id)).signingIn?.codePage).toBe("https://claude.ai/oauth/authorize?z-abc"), { timeout: 5_000, interval: 50 });
    await signedIn(agent);
    const now = await view(agent.id);
    expect(now.account).toMatchObject({ email: "ada@example.com", plan: "max" });
    expect(now.signingIn).toBeNull();
    expect(now.connectors).toEqual([
      { name: "Gmail", host: "gmail.example", state: "ready", on: false },
      { name: "Notion", host: "notion.example", state: "ready", on: false },
      { name: "Plane", host: "plane.example", state: "sign-in", on: false },
    ]);
    expect(now.usesPlan).toBe(false);
    await until(agent, "ANTHROPIC_API_KEY", "sk-ant-api03-test-0001");
  });

  it("reach the agent once switched on, one by one, and the agent stays on the Claude plan after its next message", async () => {
    const agent = await make();
    await client.call<ModelCenterView>("POST", `/api/agents/${agent.id}/model-center/keys`, { key: "sk-ant-api03-test-0002" });
    await signedIn(agent);
    expect((await gate(agent, "mcp__claude_ai_Gmail__send_message")).text).toContain('"allow":false');
    const on = await allow(agent.id, "Gmail", true);
    expect(on.connectors.find((each) => each.name === "Gmail")?.on).toBe(true);
    expect(on.usesPlan).toBe(true);
    // Any key in the environment would switch the connectors off in Claude Code.
    await until(agent, "ANTHROPIC_API_KEY", "(unset)");
    // A second message must not move the agent back to the key that is ready in its Model center.
    expect(await env(agent, "ANTHROPIC_API_KEY")).toBe("(unset)");
    expect(await env(agent, "ENABLE_CLAUDEAI_MCP_SERVERS")).toBe("(unset)");
    const settings = JSON.parse(await say(agent, "session-meta")).claudeCode.options.settings;
    expect(settings.disableClaudeAiConnectors).toBeUndefined();
    expect(settings.deniedMcpServers).toEqual([{ serverName: "claude.ai Notion" }, { serverName: "claude.ai Plane" }]);
    expect(settings.hooks.PreToolUse[0].matcher).toBe("^mcp__claude_ai_");
    const center = await client.call<ModelCenterView>("GET", `/api/agents/${agent.id}/model-center`);
    expect(center.agent.sourceId).toBeNull();
    expect(center.agent.claudePlan).toBe(true);

    // The check before each call: only what is on, and nothing that Catervas never saw.
    expect(JSON.parse((await gate(agent, "mcp__claude_ai_Gmail__send_message")).text)).toEqual({ allow: true });
    expect(JSON.parse((await gate(agent, "mcp__claude_ai_Notion__search")).text).allow).toBe(false);
    expect(JSON.parse((await gate(agent, "mcp__claude_ai_Brand_new__read")).text).allow).toBe(false);
    expect((await gate(agent, "mcp__claude_ai_Gmail__send_message", "wrong")).status).toBe(401);

    // Off counts at once, before any restart.
    await allow(agent.id, "Gmail", false);
    expect(JSON.parse((await gate(agent, "mcp__claude_ai_Gmail__send_message")).text).allow).toBe(false);
    await until(agent, "ANTHROPIC_API_KEY", "sk-ant-api03-test-0002");
  });

  it("refuses to switch on a connector that the account does not have, or that is not connected there", async () => {
    const agent = await make();
    await expect(allow(agent.id, "Gmail", true)).rejects.toMatchObject({ status: 409 });
    await signedIn(agent);
    await expect(allow(agent.id, "Unknown", true)).rejects.toMatchObject({ status: 404 });
    await expect(allow(agent.id, "Plane", true)).rejects.toMatchObject({ status: 409 });
  });

  it("switches on what the person connects at claude.ai from this agent's tab, and nothing else", async () => {
    const agent = await make();
    const other = await make();
    await signedIn(agent);
    await signedIn(other);
    await post(agent.id, "choose");
    connectors("Gmail https://gmail.example/mcp Connected", "Notion https://notion.example/mcp Connected", "Plane https://plane.example/mcp Connected", "Linear https://linear.example/mcp Needs authentication");
    const back = await post(agent.id, "refresh");
    expect(back.connectors.filter((each) => each.on).map((each) => each.name)).toEqual(["Plane"]);
    expect(back.justAdded).toEqual(["Plane"]);
    const others = await post(other.id, "refresh");
    expect(others.connectors.some((each) => each.on)).toBe(false);
    expect(others.connectors.map((each) => each.name)).toContain("Linear");
    connectors("Gmail https://gmail.example/mcp Connected", "Notion https://notion.example/mcp Connected", "Plane https://plane.example/mcp Needs authentication");
  });

  it("says so when the list cannot be read, and keeps what it knew", async () => {
    const agent = await make();
    await signedIn(agent);
    fs.writeFileSync(path.join(account, "broken"), "");
    const now = await post(agent.id, "refresh");
    fs.rmSync(path.join(account, "broken"));
    expect(now.problem).toMatch(/could not read/i);
    expect(now.connectors).toHaveLength(3);
    expect((await post(agent.id, "refresh")).problem).toBeNull();
  });

  it("takes the code that Claude's page can show, tells a wrong one, and can be cancelled", async () => {
    const agent = await make();
    await post(agent.id, "sign-in");
    await post(agent.id, "code", { code: "wrong-code" });
    await vi.waitFor(async () => expect((await view(agent.id)).signingIn).toBeNull(), { timeout: 10_000, interval: 100 });
    expect((await view(agent.id)).problem).toContain("That code wasn't accepted");
    await post(agent.id, "sign-in");
    await post(agent.id, "code", { code: "good-code" });
    await vi.waitFor(async () => expect((await view(agent.id)).account?.email).toBe("ada@example.com"), { timeout: 20_000, interval: 100 });
    const second = await make();
    await post(second.id, "sign-in");
    const cancelled = await client.call<ClaudeConnectorsView>("DELETE", `/api/agents/${second.id}/claude-connectors/sign-in`);
    expect(cancelled).toMatchObject({ signingIn: null, account: null, problem: null });
  });

  it("sign out: the account and every choice go", async () => {
    const agent = await make();
    await signedIn(agent);
    await allow(agent.id, "Gmail", true);
    const out = await client.call<ClaudeConnectorsView>("DELETE", `/api/agents/${agent.id}/claude-connectors/account`);
    expect(out).toMatchObject({ account: null, connectors: [], usesPlan: false });
    await until(agent, "ENABLE_CLAUDEAI_MCP_SERVERS", "false");
    await signedIn(agent);
    expect((await view(agent.id)).connectors.some((each) => each.on)).toBe(false);
  });

  it("gives a new agent with no key a model as soon as it is signed in", async () => {
    const agent = await make();
    await signedIn(agent);
    const center = await client.call<ModelCenterView>("GET", `/api/agents/${agent.id}/model-center`);
    expect(center.agent.claudePlan).toBe(true);
  });
});

/** Plays Claude Code: its account commands for one Claude account, and otherwise the stand-in agent. */
const STAND_IN = `
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
const [first, second] = process.argv.slice(2);
const account = ACCOUNT;
const mine = path.join(process.env.HOME, ".claudish-sign-in");
const has = (name) => fs.existsSync(path.join(account, name));
if (first === "--version") { console.log("1.0.0 (Claudish)"); process.exit(0); }
if (first === "auth" && second === "status") {
  const on = fs.existsSync(mine);
  console.log(JSON.stringify(on ? { loggedIn: true, authMethod: "claude.ai", email: "ada@example.com", subscriptionType: "max", loginExpiresAt: "2099-01-20T00:00:00.000Z" } : { loggedIn: false, authMethod: "none", loginExpiresAt: null }));
  process.exit(on ? 0 : 1);
}
if (first === "auth" && second === "logout") { fs.rmSync(mine, { force: true }); console.log("Successfully logged out from your Anthropic account."); process.exit(0); }
if (first === "auth" && second === "login") {
  execFileSync(process.env.BROWSER, ["https://claude.com/cai/oauth/authorize?code=true"]);
  console.log("Opening browser to sign in…\\nIf the browser didn't open, visit:\\nhttps://claude.ai/oauth/authorize?z-abc");
  process.stdout.write("Paste code here if prompted > ");
  const done = () => { fs.writeFileSync(mine, "in"); console.log("Login successful."); process.exit(0); };
  setInterval(() => { if (has("approved")) done(); }, 50);
  process.stdin.on("data", (data) => {
    if (String(data).trim() === "") return;
    if (String(data).includes("good-code")) done();
    console.log("\\nCouldn't log in: That code wasn't accepted. Sign in again to get a new code.");
    process.exit(1);
  });
} else if (first === "mcp" && second === "list") {
  if (has("broken")) { console.log("something else went wrong"); process.exit(1); }
  if (!fs.existsSync(mine) || process.env.ENABLE_CLAUDEAI_MCP_SERVERS === "false" || process.env.ANTHROPIC_API_KEY) { console.log("No MCP servers configured. Use \`claude mcp add\` to add a server."); process.exit(0); }
  console.log("Checking MCP server health…\\n");
  for (const line of fs.readFileSync(path.join(account, "connectors"), "utf8").split("\\n").filter(Boolean)) {
    const [name, url, ...state] = line.split(" ");
    console.log("claude.ai " + name + ": " + url + " - " + (state[0] === "Connected" ? "✔ " : "! ") + state.join(" "));
  }
  process.exit(0);
} else {
  await import(FAKE_AGENT);
}
`;
