import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { fakeAgentPath } from "@catervas/adapters";
import type { ClaudeConnectorsView, ModelCenterView } from "@catervas/core";
import type { AgentView, GroupView } from "../src/index.js";
import { ClaudeConnectors, connectorKey, connectorKeyOfTool, readAuthStatus, readConnectors } from "../src/claude-connectors.js";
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

  it("gives the connectors of the account with their true state, and leaves out every other server", () => {
    const printed = [
      "Warning: something first",
      JSON.stringify({ type: "system", subtype: "init", mcp_servers: [{ name: "claude.ai Gmail", status: "needs-auth" }, { name: "claude.ai Notion", status: "connected" }, { name: "claude.ai Trello", status: "pending" }, { name: "claude.ai Broken", status: "failed" }, { name: "my-own", status: "connected" }] }),
      JSON.stringify({ type: "result", subtype: "success" }),
    ].join("\n");
    expect(readConnectors(printed)).toEqual([{ name: "Gmail", state: "sign-in" }, { name: "Notion", state: "ready" }, { name: "Trello", state: "ready" }, { name: "Broken", state: "problem" }]);
    expect(readConnectors(JSON.stringify({ type: "system", subtype: "init", mcp_servers: [] }))).toEqual([]);
    expect(readConnectors("something else went wrong")).toBeNull();
  });

  it("matches a tool to its connector as Claude Code names it", () => {
    expect(connectorKey("Microsoft 365")).toBe("claude_ai_Microsoft_365");
    expect(connectorKeyOfTool("mcp__claude_ai_Microsoft_365__get_me")).toBe("claude_ai_Microsoft_365");
    expect(connectorKeyOfTool("mcp__catervas-workspace__create_page")).toBeNull();
    expect(connectorKeyOfTool("Bash")).toBeNull();
  });
});

describe("a switch pressed while Catervas reads the account", () => {
  const AUTH = JSON.stringify({ loggedIn: true, authMethod: "claude.ai", email: "ada@example.com", subscriptionType: "max" });
  const LIST = JSON.stringify({ type: "system", subtype: "init", mcp_servers: [{ name: "claude.ai Gmail", status: "connected" }] });
  it("stays as the person left it", async () => {
    const kept = new Map<string, string>();
    let signedIn: () => void = () => undefined;
    const run = (args: string[]) =>
      args[0] === "auth"
        ? new Promise<{ code: number; output: string }>((resolve) => (signedIn = () => resolve({ code: 0, output: AUTH })))
        : Promise.resolve({ code: 0, output: LIST });
    const claude = new ClaudeConnectors({
      hostSetting: (key: string) => kept.get(key) ?? null,
      setHostSetting: (key: string, value: string) => void kept.set(key, value),
      run: (_agent: string, args: string[]) => run(args),
      addSource: () => undefined, removeSource: () => null, useSource: () => undefined, source: () => ({ otherKey: false, limitedUntil: null }),
      changed: () => undefined, restart: () => undefined, gateCommand: "gate",
    } as unknown as ConstructorParameters<typeof ClaudeConnectors>[0]);
    const on = () => claude.view("a").connectors.filter((each) => each.on).map((each) => each.name);
    const look = async (during: () => void) => {
      const done = claude.refresh("a");
      await new Promise((resolve) => setTimeout(resolve, 5));
      during();
      signedIn();
      await done;
    };
    await look(() => undefined);
    await look(() => void claude.allow("a", "Gmail", true));
    expect(on()).toEqual(["Gmail"]);
    await look(() => void claude.allow("a", "Gmail", false));
    expect(on()).toEqual([]);
  });
});

// Several restarts of an agent each, on a slow computer.
describe("an agent's Claude connectors", { timeout: 120_000 }, () => {
  let home: string;
  let account: string;
  let client: Client;
  let group: GroupView;
  const originalPath = process.env.PATH;
  const ALL = ["Gmail Connected", "Notion Connected", "Plane Needs authentication"];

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
    connectors(...ALL);
    fs.writeFileSync(path.join(bin, "standin.mjs"), STAND_IN.replaceAll("ACCOUNT", JSON.stringify(account)).replaceAll("FAKE_AGENT", JSON.stringify(fakeAgentPath)));
    fs.writeFileSync(path.join(bin, "claudish"), `#!/bin/sh\nexec "${process.execPath}" "${path.join(bin, "standin.mjs")}" "$@"\n`, { mode: 0o755 });
    process.env.PATH = `${bin}${path.delimiter}${originalPath}`;
    fs.writeFileSync(
      path.join(home, "manifests", "claudish.json"),
      JSON.stringify({ id: "claudish", displayName: "Claudish", binaries: ["claudish"], launch: { kind: "binary", args: ["acp"] }, claudeAccount: true, modelKinds: { anthropic: { env: "ANTHROPIC_API_KEY" }, claude: { env: "CLAUDE_CODE_OAUTH_TOKEN" } } }),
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
      { name: "Gmail", state: "ready", on: false },
      { name: "Notion", state: "ready", on: false },
      { name: "Plane", state: "sign-in", on: false },
    ]);
    // The sign-in joins the end of the Model center's order, so the key that was there stays the main one.
    expect(now.otherKey).toBe(true);
    await until(agent, "ANTHROPIC_API_KEY", "sk-ant-api03-test-0001");
    const center = await client.call<ModelCenterView>("GET", `/api/agents/${agent.id}/model-center`);
    expect(center.sources.map((each) => [each.kind, each.label, each.signIn ?? false])).toEqual([["anthropic", "Anthropic key", false], ["claude", "ada@example.com", true]]);
    expect(center.agent).toMatchObject({ claudeSignIn: true, sourceId: center.order[0] });
  });

  it("reach the agent once switched on, one by one, and the agent stays on the Claude plan after its next message", async () => {
    const agent = await make();
    await client.call<ModelCenterView>("POST", `/api/agents/${agent.id}/model-center/keys`, { key: "sk-ant-api03-test-0002" });
    await signedIn(agent);
    expect((await gate(agent, "mcp__claude_ai_Gmail__send_message")).text).toContain('"allow":false');
    const on = await allow(agent.id, "Gmail", true);
    expect(on.connectors.find((each) => each.name === "Gmail")?.on).toBe(true);
    // Any key in the environment would switch the connectors off in Claude Code.
    await until(agent, "ANTHROPIC_API_KEY", "(unset)");
    // A second message must not move the agent back to the key that is ready in its Model center.
    expect(await env(agent, "ANTHROPIC_API_KEY")).toBe("(unset)");
    expect(await env(agent, "ENABLE_CLAUDEAI_MCP_SERVERS")).toBe("(unset)");
    expect(await env(agent, "MCP_CONNECTION_NONBLOCKING")).toBe("0");
    const settings = JSON.parse(await say(agent, "session-meta")).claudeCode.options.settings;
    expect(settings.disableClaudeAiConnectors).toBeUndefined();
    expect(settings.deniedMcpServers).toEqual([{ serverName: "claude.ai Notion" }, { serverName: "claude.ai Plane" }]);
    expect(settings.hooks.PreToolUse[0].matcher).toBe("^mcp__claude_ai_");
    const center = await client.call<ModelCenterView>("GET", `/api/agents/${agent.id}/model-center`);
    const own = center.sources.find((each) => each.signIn)!;
    expect(center.agent.sourceId).toBe(own.id);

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
    connectors("Gmail Connected", "Notion Connected", "Plane Connected", "Linear Needs authentication");
    const back = await post(agent.id, "refresh");
    expect(back.connectors.filter((each) => each.on).map((each) => each.name)).toEqual(["Plane"]);
    expect(back.justAdded).toEqual(["Plane"]);
    const others = await post(other.id, "refresh");
    expect(others.connectors.some((each) => each.on)).toBe(false);
    expect(others.connectors.map((each) => each.name)).toContain("Linear");
    connectors("Gmail Connected", "Notion Connected", "Plane Needs authentication");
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
    // Claude Code can answer that there are none, with no word of a fault. An account that had some keeps them.
    connectors();
    const empty = await post(agent.id, "refresh");
    connectors(...ALL);
    expect(empty.problem).toMatch(/could not read/i);
    expect(empty.connectors).toHaveLength(3);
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
    expect(out).toMatchObject({ account: null, connectors: [] });
    expect((await client.call<ModelCenterView>("GET", `/api/agents/${agent.id}/model-center`)).sources).toEqual([]);
    await until(agent, "ENABLE_CLAUDEAI_MCP_SERVERS", "false");
    await signedIn(agent);
    expect((await view(agent.id)).connectors.some((each) => each.on)).toBe(false);
  });

  it("gives a new agent a model by its sign-in alone, with no key or token to paste", async () => {
    const agent = await make();
    await signedIn(agent);
    const center = await client.call<ModelCenterView>("GET", `/api/agents/${agent.id}/model-center`);
    expect(center.sources).toHaveLength(1);
    await vi.waitFor(async () => {
      const now = await client.call<ModelCenterView>("GET", `/api/agents/${agent.id}/model-center`);
      expect(now.agent).toMatchObject({ sourceId: center.sources[0]!.id, why: null });
    }, { timeout: 20_000, interval: 200 });
    // The sign-in starts the agent again, so the source can show a moment before the agent runs.
    await until(agent, "ANTHROPIC_API_KEY", "(unset)");
    // Taking the source out of the Model center signs the program itself out.
    const left = await client.call<ModelCenterView>("DELETE", `/api/agents/${agent.id}/model-center/sources/${center.sources[0]!.id}`);
    expect(left.sources).toEqual([]);
    expect((await view(agent.id)).account).toBeNull();
    expect((await post(agent.id, "refresh")).account).toBeNull();
  });

  it("lets a stopped agent start as soon as Claude Code is signed in, and does not start it a second time", async () => {
    const agent = await make();
    await client.call("POST", `/api/agents/${agent.id}/stop`);
    // An account without connectors is asked for them three times, which takes some seconds.
    connectors();
    const again = vi.spyOn(client.daemon.manager as unknown as { restartToConnect: (id: string) => Promise<void> }, "restartToConnect");
    try {
      await post(agent.id, "sign-in");
      fs.writeFileSync(path.join(account, "approved"), "yes");
      await vi.waitFor(async () => expect(await view(agent.id)).toMatchObject({ account: { email: "ada@example.com" }, checking: true }), { timeout: 10_000, interval: 50 });
      fs.rmSync(path.join(account, "approved"), { force: true });
      await client.call("POST", `/api/agents/${agent.id}/start`);
      expect((await view(agent.id)).checking).toBe(true);
      await vi.waitFor(async () => expect((await view(agent.id)).checking).toBe(false), { timeout: 20_000, interval: 100 });
      await new Promise((resolve) => setTimeout(resolve, 2_000));
      // Agents of the tests before this one can still start again.
      expect(again.mock.calls.filter(([id]) => id === agent.id)).toEqual([]);
      expect((await client.agent(agent.id)).state).toBe("running");
    } finally {
      fs.rmSync(path.join(account, "approved"), { force: true });
      again.mockRestore();
      connectors(...ALL);
    }
  });

  it("goes on with the next key while the plan of the sign-in is at its limit, and comes back after it", async () => {
    const agent = await make();
    await client.call<ModelCenterView>("POST", `/api/agents/${agent.id}/model-center/keys`, { key: "sk-ant-api03-test-0003" });
    await signedIn(agent);
    await allow(agent.id, "Gmail", true);
    await until(agent, "ANTHROPIC_API_KEY", "(unset)");
    const { modelCenter } = client.daemon.manager;
    const own = modelCenter.read(agent.id).sources.find((each) => each.signIn)!;
    modelCenter.markLimited(agent.id, own.id, "You've hit your 5-hour limit");
    expect((await view(agent.id)).limitedUntil).toBeGreaterThan(Date.now());
    expect(await env(agent, "ANTHROPIC_API_KEY")).toBe("sk-ant-api03-test-0003");
    modelCenter.clearLimit(agent.id, own.id);
    expect(await env(agent, "ANTHROPIC_API_KEY")).toBe("(unset)");
  });

  it("switches on a connector once the person authorized it at claude.ai, and keeps it on when a list leaves it out", async () => {
    const agent = await make();
    connectors("Gmail Needs authentication", "Notion Connected");
    await signedIn(agent);
    const now = await view(agent.id);
    expect(now.connectors.map((each) => [each.name, each.state])).toEqual([["Gmail", "sign-in"], ["Notion", "ready"]]);
    // The person finishes it at claude.ai, from this agent's tab: it is on.
    await post(agent.id, "choose");
    connectors("Gmail Connected", "Notion Connected");
    expect((await post(agent.id, "refresh")).connectors[0]).toMatchObject({ name: "Gmail", state: "ready", on: true });
    // A list that leaves it out once does not switch it off.
    connectors("Notion Connected");
    expect((await post(agent.id, "refresh")).connectors.find((each) => each.name === "Gmail")).toMatchObject({ state: "problem", on: true });
    connectors(...ALL);
    expect((await post(agent.id, "refresh")).connectors.find((each) => each.name === "Gmail")).toMatchObject({ state: "ready", on: true });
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
} else if (first === "-p" && second === "/cost") {
  // The run that calls no model: its first line names each connector of the account with its state.
  if (has("broken")) { console.log("something else went wrong"); process.exit(1); }
  const reaches = fs.existsSync(mine) && process.env.MCP_CONNECTION_NONBLOCKING === "0" && process.env.ENABLE_CLAUDEAI_MCP_SERVERS !== "false" && !process.env.ANTHROPIC_API_KEY;
  const lines = reaches ? fs.readFileSync(path.join(account, "connectors"), "utf8").split("\\n").filter(Boolean) : [];
  const mcp_servers = lines.map((line) => ({ name: "claude.ai " + line.split(" ")[0], status: line.endsWith(" Connected") ? "connected" : "needs-auth" }));
  console.log(JSON.stringify({ type: "system", subtype: "init", mcp_servers }));
  console.log(JSON.stringify({ type: "result", subtype: "success", total_cost_usd: 0 }));
  process.exit(0);
} else {
  await import(FAKE_AGENT);
}
`;
