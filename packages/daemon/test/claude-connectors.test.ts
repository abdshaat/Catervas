import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { fakeAgentPath } from "@catervas/adapters";
import { agentPaths, type ClaudeConnectorsView, type ModelCenterView } from "@catervas/core";
import { DockerRuntime, type AgentTerminal } from "@catervas/runtimes";
import type { AgentView, GroupView } from "../src/index.js";
import { ClaudeConnectors, readAuthStatus, readConnectors, serviceOf } from "../src/claude-connectors.js";
import { Client, boot, tempHome } from "./helpers.js";

/**
 * The connectors of a person's own Claude account (owner, 22 December 2026): an agent on Claude Code signs in on
 * Anthropic's page, and each connector stays off until the person switches it on for that agent. A stand-in program
 * plays Claude Code's own commands, so the tests need no account.
 */

/** What Claude Code answers when it is asked for its state. */
const stateOf = (mcpServers: object[]) => JSON.stringify({ type: "control_response", response: { subtype: "success", request_id: "mcp_status", response: { mcpServers } } });

describe("what Claude Code prints", () => {
  it("gives the account of a sign-in with a Claude plan, and none for a key or no sign-in", () => {
    const signedIn = { loggedIn: true, authMethod: "claude.ai", email: "ada@example.com", subscriptionType: "max", loginExpiresAt: "2027-01-20T16:37:16.621Z" };
    expect(readAuthStatus(JSON.stringify(signedIn))).toEqual({ email: "ada@example.com", plan: "max", endsAt: Date.parse("2027-01-20T16:37:16.621Z") });
    expect(readAuthStatus(JSON.stringify({ loggedIn: false, authMethod: "none", loginExpiresAt: null }))).toBeNull();
    expect(readAuthStatus(JSON.stringify({ loggedIn: true, authMethod: "api_key" }))).toBeNull();
    expect(readAuthStatus(`A warning first.\n${JSON.stringify(signedIn, null, 2)}\n`)?.plan).toBe("max");
    expect(readAuthStatus("no answer")).toBeUndefined();
  });

  it("gives the connectors of the account with their fixed ids and true state, and leaves out every other server", () => {
    const url = "https://service.example/mcp";
    const server = (name: string, id: string, status: string, scope = "claudeai") => ({ name, status, scope, config: { type: "claudeai-proxy", id, url } });
    const printed = [
      "Warning: something first",
      JSON.stringify({ type: "control_response", response: { subtype: "success", request_id: "initialize", response: { commands: [] } } }),
      stateOf([server("claude.ai Gmail", "one", "connected"), server("claude.ai Gmail 1f2e3d4c", "two", "needs-auth"), server("claude.ai Trello", "t", "pending"), server("claude.ai Broken", "b", "failed"), server("my-own", "x", "connected", "user")]),
    ].join("\n");
    expect(readConnectors(printed)).toEqual([
      { id: "one", name: "Gmail", url, state: "ready" },
      { id: "two", name: "Gmail 1f2e3d4c", url, state: "sign-in" },
      { id: "t", name: "Trello", url, state: "ready" },
      { id: "b", name: "Broken", url, state: "problem" },
    ]);
    expect(readConnectors(stateOf([]))).toEqual([]);
    expect(readConnectors("something else went wrong")).toBeNull();
  });
});

describe("the service of a connection", () => {
  // claude.ai named the second Google account of a real person "Gmail 1f2e3d4c", at the same address as "Gmail".
  const at = (name: string, url = "https://gmail.example/mcp") => ({ name, url });
  it("is one for every account of it, whatever claude.ai adds to the name", () => {
    const all = [at("Gmail"), at("Gmail 1f2e3d4c"), at("Gmail (2)"), at("Gmail Work"), at("Google Drive", "https://drive.example/mcp")];
    expect(all.map((each) => serviceOf(each, all))).toEqual(["Gmail", "Gmail", "Gmail", "Gmail", "Google Drive"]);
    // The further account is alone once the first one left Claude.
    expect(serviceOf(at("Gmail 1f2e3d4c"), [at("Gmail 1f2e3d4c")])).toBe("Gmail");
  });
  it("is another one at another address, and a name of its own stays whole", () => {
    const all = [at("Make", "https://make.example/mcp"), at("Make My Trip", "https://trip.example/mcp"), at("Microsoft 365", "https://ms.example/mcp")];
    expect(all.map((each) => serviceOf(each, all))).toEqual(["Make", "Make My Trip", "Microsoft 365"]);
  });
});

describe("the address of a Gmail account", () => {
  const AUTH = JSON.stringify({ loggedIn: true, authMethod: "claude.ai", email: "ada@example.com", subscriptionType: "max" });
  const gmail = (name: string, id: string) => ({ name: `claude.ai ${name}`, status: "connected", scope: "claudeai", config: { type: "claudeai-proxy", id, url: "https://gmailmcp.googleapis.com/mcp/v1" } });
  const wrote = (sender: string, ...labelIds: string[]) => ({ sender, labelIds });
  /** Mailboxes by connection: the thread that a search finds, as far as the search shows it, and the whole of it. */
  type Mailbox = { shown: object[]; whole?: object[] } | "empty" | "broken";

  /** One Claude account in agents "a" and "b" of two workspaces, with these mailboxes in it. */
  function account(mailboxes: Record<string, Mailbox>) {
    const kept = new Map<string, string>();
    const asked: string[] = [];
    let now = 1_000_000;
    const list = stateOf(Object.keys(mailboxes).map((id, at) => gmail(at === 0 ? "Gmail" : `Gmail 1f2e3d4${at}`, id)));
    const run = async (args: string[], reply?: (line: string) => string | null | undefined) => {
      if (args[0] === "auth") return { code: 0, output: AUTH };
      if (!reply) return { code: 0, output: list };
      const { id } = JSON.parse(args.at(-1)!).mcpServers.mail;
      const box = mailboxes[id]!;
      const answer = (request_id: string, structuredContent: object) => reply(JSON.stringify({ type: "control_response", response: box === "broken" ? { subtype: "error", request_id, error: "no" } : { subtype: "success", request_id, response: { structuredContent } } }));
      asked.push(id);
      expect(reply("a line that is no answer")).toBeUndefined();
      const more = answer("search_threads", { threads: typeof box === "string" ? [] : [{ id: "t1", messages: box.shown }] });
      if (typeof more === "string") {
        expect(JSON.parse(more).request).toMatchObject({ tool: "mcp__mail__get_thread", arguments: { threadId: "t1" } });
        expect(answer("get_thread", { messages: (box as { whole?: object[] }).whole ?? [] })).toBeNull();
      } else expect(more).toBeNull();
      return { code: 0, output: "" };
    };
    const claude = new ClaudeConnectors(
      {
        hostSetting: (key: string) => kept.get(key) ?? null,
        setHostSetting: (key: string, value: string) => void kept.set(key, value),
        run: (_agent: string, args: string[], _ms: number, more?: { reply?: (line: string) => string | null | undefined }) => run(args, more?.reply),
        addSource: () => undefined, removeSource: () => null, useSource: () => undefined, source: () => ({ otherKey: false, limitedUntil: null }),
        changed: () => undefined, restart: () => undefined,
        elsewhere: (agentId: string) => ["a", "b"].filter((id) => id !== agentId).map((id) => ({ id, agent: id, workspace: `Shop ${id}` })),
      } as unknown as ConstructorParameters<typeof ClaudeConnectors>[0],
      () => now,
    );
    const addresses = (agentId: string) => claude.view(agentId).connectors.map((each) => each.address);
    return { claude, asked, kept, addresses, later: (ms: number) => void (now += ms) };
  }

  it("is the sender of a sent email, never of what others wrote in the same thread", async () => {
    const { claude, addresses, kept } = account({
      one: { shown: [wrote("Someone <someone@else.example>", "INBOX"), wrote("Ada <ada@shop.example>", "SENT")] },
      // The search shows only the newest emails of a long thread, and none of them is the person's own.
      two: { shown: [wrote("client@else.example", "INBOX")], whole: [wrote("old@two.example", "SENT"), wrote("ada@two.example", "SENT"), wrote("client@else.example", "INBOX")] },
    });
    await claude.refresh("a");
    await vi.waitFor(() => expect(addresses("a")).toEqual(["ada@shop.example", "ada@two.example"]));
    expect([...kept.values()].join()).not.toContain("else.example");
  });

  it("stays unknown for a mailbox with no sent email, which is looked at again a day later", async () => {
    const { claude, addresses, asked, later } = account({ one: "empty", two: "broken" });
    const look = async () => {
      await claude.refresh("a");
      // Each read waits for the look after the one before it.
      await claude.refresh("a");
      await claude.refresh("a");
    };
    await look();
    expect(addresses("a")).toEqual([null, null]);
    expect(asked.filter((id) => id === "one")).toHaveLength(1);
    // One that could not be read is tried at the next look.
    expect(asked.filter((id) => id === "two").length).toBeGreaterThan(1);
    later(25 * 60 * 60_000);
    await look();
    expect(asked.filter((id) => id === "one")).toHaveLength(2);
  });

  it("is looked for only where it is on or has to be told apart, and shows to the other workspace too", async () => {
    const { claude, addresses, asked } = account({ one: { shown: [wrote("ada@shop.example", "SENT")] } });
    for (const agent of ["a", "b", "a", "b"]) await claude.refresh(agent);
    expect(asked).toEqual([]);
    claude.allow("a", "one", true);
    await vi.waitFor(() => expect(addresses("a")).toEqual(["ada@shop.example"]));
    await claude.refresh("b");
    expect(claude.view("b").connectors).toMatchObject([{ address: "ada@shop.example", usedBy: { agent: "a", workspace: "Shop a" } }]);
    expect(asked).toEqual(["one"]);
  });
});

describe("a switch pressed while Catervas reads the account", () => {
  const AUTH = JSON.stringify({ loggedIn: true, authMethod: "claude.ai", email: "ada@example.com", subscriptionType: "max" });
  const LIST = stateOf([{ name: "claude.ai Gmail", status: "connected", scope: "claudeai", config: { type: "claudeai-proxy", id: "srv_Gmail", url: "https://service.example/Gmail" } }]);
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
      changed: () => undefined, restart: () => undefined, elsewhere: () => [],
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
    await look(() => void claude.allow("a", "srv_Gmail", true));
    expect(on()).toEqual(["Gmail"]);
    await look(() => void claude.allow("a", "srv_Gmail", false));
    expect(on()).toEqual([]);
  });
});

describe("a connector that the person removed from the list", () => {
  const AUTH = JSON.stringify({ loggedIn: true, authMethod: "claude.ai", email: "ada@example.com", subscriptionType: "max" });
  const server = (name: string, status = "connected") => ({ name: `claude.ai ${name}`, status, scope: "claudeai", config: { type: "claudeai-proxy", id: `srv_${name}`, url: `https://service.example/${name}` } });
  /** One signed-in agent, whose Claude account holds what `listed` says. */
  async function signedIn() {
    const kept = new Map<string, string>();
    const restart = vi.fn();
    const at = { listed: [server("Gmail"), server("Notion")] };
    const host = {
      hostSetting: (key: string) => kept.get(key) ?? null,
      setHostSetting: (key: string, value: string) => void kept.set(key, value),
      run: async (_agent: string, args: string[]) => ({ code: 0, output: args[0] === "auth" ? AUTH : stateOf(at.listed) }),
      addSource: () => undefined, removeSource: () => null, useSource: () => undefined, source: () => ({ otherKey: false, limitedUntil: null }),
      changed: () => undefined, restart, elsewhere: () => [],
    } as unknown as ConstructorParameters<typeof ClaudeConnectors>[0];
    const claude = new ClaudeConnectors(host);
    await claude.refresh("a");
    const names = () => claude.view("a").connectors.map((each) => each.name);
    const removed = () => claude.view("a").removed.map((each) => each.name);
    return { claude, at, restart, names, removed, again: () => new ClaudeConnectors(host) };
  }

  it("is off, leaves the list, and stays away after the next look and a new start of Catervas", async () => {
    const { claude, restart, names, removed, again } = await signedIn();
    claude.allow("a", "srv_Gmail", true);
    restart.mockClear();
    claude.remove("a", "srv_Gmail");
    expect(claude.launch("a").servers).toEqual({});
    expect(restart).toHaveBeenCalledTimes(1);
    await claude.refresh("a");
    expect(names()).toEqual(["Notion"]);
    expect(removed()).toEqual(["Gmail"]);
    expect(again().view("a").connectors.map((each) => each.name)).toEqual(["Notion"]);
  });

  it("does not start the agent again when it was off", async () => {
    const { claude, restart } = await signedIn();
    claude.remove("a", "srv_Notion");
    expect(restart).not.toHaveBeenCalled();
  });

  it("goes for good when Claude no longer has it, also one that was on", async () => {
    const { claude, at, names, removed } = await signedIn();
    claude.allow("a", "srv_Gmail", true);
    at.listed = [server("Notion")];
    await claude.refresh("a");
    expect(names()).toContain("Gmail");
    claude.remove("a", "srv_Gmail");
    await claude.refresh("a");
    expect([names(), removed()]).toEqual([["Notion"], []]);
  });

  it("comes back off when the person puts it back", async () => {
    const { claude, names, removed } = await signedIn();
    claude.allow("a", "srv_Gmail", true);
    claude.remove("a", "srv_Gmail");
    claude.putBack("a", "srv_Gmail");
    expect([names(), removed()]).toEqual([["Gmail", "Notion"], []]);
    expect(claude.view("a").connectors.some((each) => each.on)).toBe(false);
  });

  it("comes back on when the person connects it again at claude.ai from this tab", async () => {
    const { claude, at, removed } = await signedIn();
    claude.remove("a", "srv_Gmail");
    at.listed = [server("Gmail", "needs-auth"), server("Notion")];
    await claude.refresh("a");
    await claude.choose("a");
    at.listed = [server("Gmail"), server("Notion")];
    await claude.refresh("a");
    expect(removed()).toEqual([]);
    expect(claude.view("a").connectors.find((each) => each.name === "Gmail")?.on).toBe(true);
  });

  it("must be one that the account has", async () => {
    const { claude } = await signedIn();
    expect(() => claude.remove("a", "srv_Unknown")).toThrow("no such connector");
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
  /** A connector by its fixed id, which the stand-in makes from the name unless a line gives one. */
  const allow = (id: string, name: string, on: boolean) => client.call<ClaudeConnectorsView>("PUT", `/api/agents/${id}/claude-connectors/allowed`, { id: name.startsWith("srv_") ? name : `srv_${name}`, on });
  const row = (name: string, more: object = {}) => ({ id: `srv_${name}`, name, service: name, address: null, state: "ready", on: false, usedBy: null, ...more });
  /** The options that Claude Code gets with each conversation. */
  const options = async (agent: AgentView) => JSON.parse(await say(agent, "session-meta")).claudeCode.options;
  /** Which Gmail the agent gets. A switch starts the agent again a moment later, and until then a message can be refused. */
  const reaches = (agent: AgentView, id: string) => vi.waitFor(async () => expect((await options(agent)).mcpServers["claude-gmail"].id).toBe(id), { timeout: 30_000, interval: 300 });
  /** An agent in a workspace of its own. */
  const elsewhere = async (name: string) => client.createAgent({ harness: { id: "claudish" }, groupId: (await client.call<GroupView>("POST", "/api/groups", { name })).id });
  const connectors = (...lines: string[]) => fs.writeFileSync(path.join(account, "connectors"), lines.join("\n"));
  const make = () => client.createAgent({ harness: { id: "claudish" }, groupId: group.id });
  /**
   * A change of the account starts the agent again a moment later, once for several changes. A question asked just
   * before that gets an empty answer, so each question waits until no restart is left.
   */
  const settled = (agent: AgentView) => {
    const { accountRestarts, connectionRestarts, restartWhenIdle, liveChanges } = client.daemon.manager as unknown as Record<string, Map<string, unknown>>;
    return vi.waitFor(() => {
      if ([accountRestarts, connectionRestarts, restartWhenIdle, liveChanges].some((each) => each!.has(agent.id))) throw new Error("A restart is left.");
    }, { timeout: 30_000, interval: 50 });
  };
  const say = async (agent: AgentView, words: string) => {
    await settled(agent);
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
    // The same program, with its keys given at each opening of a conversation, as the real Claude Code gets them.
    const proxy = (auth: string, keyStart: string) => ({ hostEnv: "ANTHROPIC_BASE_URL", upstream: "https://api.anthropic.example", auth, keyStart });
    fs.writeFileSync(
      path.join(home, "manifests", "claudish-opening.json"),
      JSON.stringify({
        id: "claudish-opening",
        displayName: "Claudish at opening",
        binaries: ["claudish"],
        launch: { kind: "binary", args: ["acp"] },
        claudeAccount: true,
        keysAtOpening: true,
        modelKinds: { anthropic: { env: "ANTHROPIC_API_KEY", proxy: proxy("x-api-key", "sk-ant-api03-") }, claude: { env: "CLAUDE_CODE_OAUTH_TOKEN", proxy: proxy("bearer", "sk-ant-oat01-") } },
      }),
    );
    client = await boot(home);
    group = await client.call<GroupView>("POST", "/api/groups", { name: "Claude connectors" });
  });

  // One that fails half way leaves the next ones the whole account.
  afterEach(() => connectors(...ALL));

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

  it("leave the model of a thread in the opening of its conversation, beside the settings of Catervas", async () => {
    const agent = await make();
    // The first conversation of a run teaches the program's list of models, and starts on the program's own.
    expect(await say(agent, "opened-on")).toBe("default");
    await settled(agent);
    // From then on a thread is born on its model: the program is on it before any command comes.
    const thread = await client.daemon.manager.newSession(agent.id, { model: "large" });
    expect(await client.ask(agent.id, thread.id, "opened-on")).toBe("large");
    const settings = JSON.parse(await client.ask(agent.id, thread.id, "session-meta")).claudeCode.options.settings;
    expect(settings).toMatchObject({ disableClaudeAiConnectors: true, model: "large" });
    expect(await client.ask(agent.id, thread.id, "model")).toBe("large");
  });

  it("stay away from an agent whose person switched none on, also when its program is signed in some other way", async () => {
    const agent = await make();
    expect(await env(agent, "ENABLE_CLAUDEAI_MCP_SERVERS")).toBe("false");
    const settings = JSON.parse(await say(agent, "session-meta")).claudeCode.options.settings;
    expect(settings).toMatchObject({ disableClaudeAiConnectors: true, syncClaudeAiPlugins: false, syncClaudeAiSkills: false });
    // Claude Code also reads the instructions in every folder above its project folder, such as the person's own in
    // their home folder, which belong to no workspace (F77 of the user test of 29 December 2026).
    expect(settings.claudeMdExcludes).toContain(path.join(path.dirname(home), "CLAUDE.md"));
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
      row("Gmail"),
      row("Notion"),
      row("Plane", { state: "sign-in" }),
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
    const on = await allow(agent.id, "Gmail", true);
    expect(on.connectors.find((each) => each.name === "Gmail")?.on).toBe(true);
    // Any key in the environment would switch the connectors off in Claude Code.
    await until(agent, "ANTHROPIC_API_KEY", "(unset)");
    // A second message must not move the agent back to the key that is ready in its Model center.
    expect(await env(agent, "ANTHROPIC_API_KEY")).toBe("(unset)");
    // Claude Code never loads the account's connectors by itself. It gets the one that is on, by its fixed id.
    expect(await env(agent, "ENABLE_CLAUDEAI_MCP_SERVERS")).toBe("false");
    expect(await env(agent, "MCP_CONNECTION_NONBLOCKING")).toBe("0");
    const given = await options(agent);
    expect(given.settings.disableClaudeAiConnectors).toBeUndefined();
    expect(given.mcpServers).toEqual({ "claude-gmail": { type: "claudeai-proxy", id: "srv_Gmail", url: "https://service.example/Gmail" } });
    const center = await client.call<ModelCenterView>("GET", `/api/agents/${agent.id}/model-center`);
    const own = center.sources.find((each) => each.signIn)!;
    expect(center.agent.sourceId).toBe(own.id);

    await allow(agent.id, "Gmail", false);
    await until(agent, "ANTHROPIC_API_KEY", "sk-ant-api03-test-0002");
  });

  it("move an agent from its key to the Claude plan with no new start, when its program takes the key at each opening", async () => {
    const agent = await client.createAgent({ harness: { id: "claudish-opening" }, groupId: group.id });
    await client.call<ModelCenterView>("POST", `/api/agents/${agent.id}/model-center/keys`, { key: "sk-ant-api03-test-0009" });
    await signedIn(agent);
    await settled(agent);
    const thread = await client.newSession(agent.id);
    const program = await client.ask(agent.id, thread.id, "pid");
    // The key stands before the sign-in in the Model center, so the agent thinks with the key.
    expect(await client.ask(agent.id, thread.id, "env ANTHROPIC_API_KEY")).toMatch(/^sk-ant-api03-/);
    await allow(agent.id, "Gmail", true);
    await settled(agent);
    // The connector works only on the Claude plan. The open thread has both with its next message.
    expect(await client.ask(agent.id, thread.id, "env ANTHROPIC_API_KEY")).toBe("(unset)");
    expect(JSON.parse(await client.ask(agent.id, thread.id, "session-meta")).claudeCode.options.mcpServers).toEqual({ "claude-gmail": { type: "claudeai-proxy", id: "srv_Gmail", url: "https://service.example/Gmail" } });
    const center = await client.call<ModelCenterView>("GET", `/api/agents/${agent.id}/model-center`);
    expect(center.agent.sourceId).toBe(center.sources.find((each) => each.signIn)!.id);
    expect(await client.ask(agent.id, thread.id, "pid")).toBe(program);
    // The next tests switch this connector on for other agents of the workspace.
    await allow(agent.id, "Gmail", false);
    await settled(agent);
  });

  it("start an agent again for a connector on another key, when its program cannot take a change as it runs", async () => {
    const agent = await client.createAgent({ harness: { id: "claudish-opening" }, groupId: group.id });
    await client.call<ModelCenterView>("POST", `/api/agents/${agent.id}/model-center/keys`, { key: "sk-ant-api03-test-0010" });
    await signedIn(agent);
    const program = await say(agent, "pid");
    expect(await env(agent, "ANTHROPIC_API_KEY")).toMatch(/^sk-ant-api03-/);
    // A program that cannot rest a conversation takes neither the connector nor the plan as it runs.
    (client.daemon.manager as unknown as { live: Map<string, { canRest: boolean }> }).live.get(agent.id)!.canRest = false;
    await allow(agent.id, "Gmail", true);
    await vi.waitFor(async () => {
      const now = await say(agent, "pid");
      expect(Number(now)).toBeGreaterThan(0);
      expect(now).not.toBe(program);
    }, { timeout: 30_000, interval: 300 });
    expect(await env(agent, "ANTHROPIC_API_KEY")).toBe("(unset)");
    expect((await options(agent)).mcpServers).toEqual({ "claude-gmail": { type: "claudeai-proxy", id: "srv_Gmail", url: "https://service.example/Gmail" } });
    const center = await client.call<ModelCenterView>("GET", `/api/agents/${agent.id}/model-center`);
    expect(center.agent.sourceId).toBe(center.sources.find((each) => each.signIn)!.id);
    // The next tests switch this connector on for other agents of the workspace.
    await allow(agent.id, "Gmail", false);
    await settled(agent);
  });

  it("refuses to switch on a connector that the account does not have, or that is not connected there", async () => {
    const agent = await make();
    await expect(allow(agent.id, "Gmail", true)).rejects.toMatchObject({ status: 409 });
    await signedIn(agent);
    await expect(allow(agent.id, "Unknown", true)).rejects.toMatchObject({ status: 404 });
    await expect(allow(agent.id, "Plane", true)).rejects.toMatchObject({ status: 409 });
  });

  it("leave the list of one agent when the person removes them there, and can be put back", async () => {
    const agent = await make();
    const other = await make();
    await signedIn(agent);
    await signedIn(other);
    const names = (now: ClaudeConnectorsView) => now.connectors.map((each) => each.name);
    const without = await client.call<ClaudeConnectorsView>("PUT", `/api/agents/${agent.id}/claude-connectors/removed`, { id: "srv_Plane", removed: true });
    expect(names(without)).toEqual(["Gmail", "Notion"]);
    expect(without.removed).toEqual([{ id: "srv_Plane", name: "Plane", service: "Plane", address: null }]);
    expect(names(await view(other.id))).toContain("Plane");
    const back = await client.call<ClaudeConnectorsView>("PUT", `/api/agents/${agent.id}/claude-connectors/removed`, { id: "srv_Plane", removed: false });
    expect(names(back)).toContain("Plane");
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
    expect(back.justAdded).toEqual([{ id: "srv_Plane", name: "Plane" }]);
    const others = await post(other.id, "refresh");
    expect(others.connectors.some((each) => each.on)).toBe(false);
    expect(others.connectors.map((each) => each.name)).toContain("Linear");
    connectors("Gmail Connected", "Notion Connected", "Plane Needs authentication");
  });

  it("belong to one workspace: another one on the same Claude account cannot have it, and takes a second account of its own", async () => {
    const first = await elsewhere("Client one");
    const second = await elsewhere("Client two");
    const beside = await client.createAgent({ harness: { id: "claudish" }, groupId: first.group!.id });
    for (const agent of [first, second, beside]) await signedIn(agent);
    await allow(first.id, "Gmail", true);
    const gmail = async (agent: AgentView) => (await view(agent.id)).connectors.filter((each) => each.name.startsWith("Gmail"));
    expect(await gmail(second)).toEqual([row("Gmail", { usedBy: { agent: first.name, workspace: "Client one" } })]);
    await expect(allow(second.id, "Gmail", true)).rejects.toMatchObject({ status: 409, message: expect.stringContaining("Client one") });
    // An agent of the same workspace may have it too.
    expect(await gmail(beside)).toEqual([row("Gmail")]);

    // The person goes to claude.ai from the second workspace and adds another Google account.
    await post(second.id, "choose");
    // Coming back before the sign-in there is complete says so, in place of a page that looks as before.
    expect((await post(second.id, "refresh")).nothingNew).toBe(true);
    connectors("Gmail Connected", "Gmail=srv_two Connected", "Notion Connected");
    const back = await post(second.id, "refresh");
    expect(back.justAdded).toEqual([{ id: "srv_two", name: "Gmail" }]);
    expect(back.connectors.filter((each) => each.service === "Gmail").map((each) => [each.id, each.on])).toEqual([["srv_Gmail", false], ["srv_two", true]]);
    await vi.waitFor(async () => expect((await options(second)).mcpServers).toEqual({ "claude-gmail": { type: "claudeai-proxy", id: "srv_two", url: "https://service.example/Gmail" } }), { timeout: 30_000, interval: 300 });
    await reaches(first, "srv_Gmail");

    // The first account leaves Claude. The second one takes its name, and each workspace keeps what it had.
    connectors("Gmail=srv_two Connected", "Notion Connected");
    await post(first.id, "refresh");
    await post(second.id, "refresh");
    expect(await gmail(first)).toEqual([
      { id: "srv_two", name: "Gmail", service: "Gmail", address: null, state: "ready", on: false, usedBy: { agent: second.name, workspace: "Client two" } },
      row("Gmail", { state: "problem", on: true }),
    ]);
    await reaches(first, "srv_Gmail");
    await reaches(second, "srv_two");
    connectors(...ALL);
    // Once the workspace switches it off, another one can have it.
    await allow(first.id, "Gmail", false);
    await post(second.id, "refresh");
    expect((await gmail(second)).find((each) => each.id === "srv_Gmail")?.usedBy).toBeNull();
  });

  it("from Catervas 0.1.11, which knew only names, load nothing until the account tells which connection each one is", async () => {
    const first = await elsewhere("Old one");
    const second = await elsewhere("Old two");
    for (const agent of [first, second]) await signedIn(agent);
    const { store } = client.daemon.manager as unknown as { store: { hostSetting(key: string): string; setHostSetting(key: string, value: string): void } };
    for (const agent of [first, second]) {
      const { on: _, ...saved } = JSON.parse(store.hostSetting(`claude-connectors/${agent.id}`));
      store.setHostSetting(`claude-connectors/${agent.id}`, JSON.stringify({ ...saved, connectors: saved.connectors.map(({ name, state }: { name: string; state: string }) => ({ name, state })), allowed: ["Gmail", "Gone"] }));
    }
    const { claudeConnectors } = client.daemon.manager;
    expect(claudeConnectors.launch(first.id).servers).toEqual({});
    await claudeConnectors.upgrade(first.id);
    await claudeConnectors.upgrade(second.id);
    expect(Object.values(claudeConnectors.launch(first.id).servers)).toMatchObject([{ id: "srv_Gmail" }]);
    // Both had the one Gmail on. It stays with the first, and the second says who has it.
    expect(claudeConnectors.launch(second.id).servers).toEqual({});
    expect((await view(second.id)).connectors[0]).toMatchObject({ name: "Gmail", on: false, usedBy: { workspace: "Old one" } });
    await allow(first.id, "Gmail", false);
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
    await post(agent.id, "code", { code: "wrong#code" });
    await vi.waitFor(async () => expect((await view(agent.id)).signingIn).toBeNull(), { timeout: 10_000, interval: 100 });
    expect((await view(agent.id)).problem).toContain("That code wasn't accepted");
    await post(agent.id, "sign-in");
    await post(agent.id, "code", { code: "good#code" });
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

describe("a sign-in whose page cannot come back to the program", () => {
  // The browser's answer goes to the computer of the person, and a program in a container does not listen there.
  it("shows the page that gives a code as the page to open, and asks for the code", async () => {
    const kept = new Map<string, string>();
    let print: (data: string) => void = () => undefined;
    const wrote: string[] = [];
    const terminal: AgentTerminal = { write: (data) => void wrote.push(data), resize: () => undefined, close: () => undefined, onData: (listener) => void (print = listener), onExit: () => undefined };
    const claude = new ClaudeConnectors({
      hostSetting: (key: string) => kept.get(key) ?? null,
      setHostSetting: (key: string, value: string) => void kept.set(key, value),
      signIn: async () => ({ terminal, pages: null }),
      source: () => ({ otherKey: false, limitedUntil: null }),
      changed: () => undefined,
      elsewhere: () => [],
    } as unknown as ConstructorParameters<typeof ClaudeConnectors>[0]);
    const waits = claude.signIn("a");
    await vi.waitFor(() => expect(claude.view("a").signingIn).not.toBeNull());
    print("Opening browser to sign in…\r\nIf the browser didn't open, visit:\r\nhttps://claude.ai/oauth/authorize?z-abc\r\nPaste code here if prompted > ");
    expect((await waits).signingIn).toEqual({ page: "https://claude.ai/oauth/authorize?z-abc", codePage: "https://claude.ai/oauth/authorize?z-abc", byCode: true });
    claude.code("a", "good#code");
    expect(wrote).toEqual(["good#code\r"]);
    claude.cancel("a");
  });

  it("opens the box again with Claude's words when Claude asks again for a code that is not whole", async () => {
    const kept = new Map<string, string>();
    let print: (data: string) => void = () => undefined;
    const wrote: string[] = [];
    let changes = 0;
    const terminal: AgentTerminal = { write: (data) => void wrote.push(data), resize: () => undefined, close: () => undefined, onData: (listener) => void (print = listener), onExit: () => undefined };
    const claude = new ClaudeConnectors({
      hostSetting: (key: string) => kept.get(key) ?? null,
      setHostSetting: (key: string, value: string) => void kept.set(key, value),
      signIn: async () => ({ terminal, pages: null }),
      source: () => ({ otherKey: false, limitedUntil: null }),
      changed: () => void changes++,
      elsewhere: () => [],
    } as unknown as ConstructorParameters<typeof ClaudeConnectors>[0]);
    const waits = claude.signIn("a");
    await vi.waitFor(() => expect(claude.view("a").signingIn).not.toBeNull());
    print("Opening browser to sign in…\r\nIf the browser didn't open, visit:\r\nhttps://claude.ai/oauth/authorize?z-abc\r\nPaste code here if prompted > ");
    await waits;
    // The first question for the code is no answer to a code.
    expect(claude.view("a").signingIn?.codeProblem).toBeUndefined();
    expect(claude.code("a", "half-of-the-code").signingIn?.codeProblem).toBeUndefined();
    // These are the bytes of Claude Code 2.1.354 in a container, in two parts as a terminal can give them.
    const before = changes;
    print("half-of-the-code\r\r\nThat doesn't look like the full code. Copy all");
    expect(claude.view("a").signingIn?.codeProblem).toBeUndefined();
    print(" of it, including the # in the middle.\r\nPaste code here if prompted > ");
    // The sign-in goes on, the same program takes the next code, and the person's code is in no words.
    expect(claude.view("a").signingIn).toMatchObject({ byCode: true, codeProblem: "That doesn't look like the full code. Copy all of it, including the # in the middle." });
    expect(changes).toBeGreaterThan(before);
    // The next code waits for its own answer, so the same words two times open the box two times.
    expect(claude.code("a", "second-half").signingIn?.codeProblem).toBeUndefined();
    print("second-half\r\r\nPaste code here if prompted > ");
    expect(claude.view("a").signingIn?.codeProblem).toBe("Claude did not take that code. Copy all of the code from Claude's page, then paste it again.");
    // A whole code is on its way to Anthropic: nothing asks again.
    expect(claude.code("a", "whole#code").signingIn?.codeProblem).toBeUndefined();
    print("whole#code\r\r\nFinishing sign-in…\r\n");
    expect(claude.view("a").signingIn?.codeProblem).toBeUndefined();
    expect(wrote).toEqual(["half-of-the-code\r", "second-half\r", "whole#code\r"]);
    claude.cancel("a");
  });
});

// These tests run real containers, as `docker.test.ts` does. They are left out where Docker is not installed, and the
// automatic run on GitHub refuses to leave them out (CATERVAS_REQUIRE_DOCKER, checked in `docker.test.ts`).
const hasDocker = await DockerRuntime.available();

/**
 * An agent in a container signs in to Claude too (owner, 24 December 2026: the sign-in must not be lost with the
 * container). The stand-in for Claude Code runs inside a real container, from the agent's own folder.
 */
describe.skipIf(!hasDocker)("the Claude sign-in of an agent in a container", { timeout: 600_000 }, () => {
  let home: string;
  let client: Client;
  let group: GroupView;
  const originalPath = process.env.PATH;
  const INSIDE = "/home/agent/standin";
  const PAGE = "https://claude.ai/oauth/authorize?z-abc";

  const view = (id: string) => client.call<ClaudeConnectorsView>("GET", `/api/agents/${id}/claude-connectors`);
  const post = (id: string, what: string, body: unknown = {}) => client.call<ClaudeConnectorsView>("POST", `/api/agents/${id}/claude-connectors/${what}`, body);
  const containerOf = (id: string) => execFileSync("docker", ["ps", "-q", "--no-trunc", "--filter", `name=^catervas-${id}$`]).toString().trim();
  /** Every container that Catervas made for this agent: its own, and each short-lived one. */
  const containersOf = (id: string) => execFileSync("docker", ["ps", "-a", "--format", "{{.Names}}"]).toString().split("\n").filter((name) => name.toLowerCase().includes(id.toLowerCase()));
  /** The sign-in programs that run in the agent's container. */
  const signInsIn = (id: string) => execFileSync("docker", ["exec", `catervas-${id}`, "ps", "-eo", "args"]).toString().split("\n").filter((line) => line.includes("auth login"));
  const say = async (agent: AgentView, words: string) => client.ask(agent.id, (await client.newSession(agent.id)).id, words);
  /** A change of the account starts the agent again a moment later. Each check waits until no restart is left. */
  const settled = (agent: AgentView) => {
    const { accountRestarts, connectionRestarts, restartWhenIdle, liveChanges } = client.daemon.manager as unknown as Record<string, Map<string, unknown>>;
    return vi.waitFor(async () => {
      if ([accountRestarts, connectionRestarts, restartWhenIdle, liveChanges].some((each) => each!.has(agent.id))) throw new Error("A restart is left.");
      expect((await client.agent(agent.id)).state).toBe("running");
    }, { timeout: 60_000, interval: 100 });
  };

  /** An agent in a container whose folder holds the stand-in, as its image holds Claude Code. */
  async function boxed(start = true): Promise<AgentView> {
    const agent = await client.createAgent({ harness: { id: "claudish-box" }, runtime: { type: "docker" }, groupId: group.id, start: false });
    const standin = path.join(agentPaths(agent.id, home).home, "standin");
    fs.mkdirSync(path.join(standin, "account"), { recursive: true });
    fs.writeFileSync(path.join(standin, "account", "connectors"), "Gmail Connected\nNotion Connected");
    fs.copyFileSync(fakeAgentPath, path.join(standin, "fake-agent.mjs"));
    fs.writeFileSync(path.join(standin, "standin.mjs"), STAND_IN.replaceAll("ACCOUNT", JSON.stringify(`${INSIDE}/account`)).replaceAll("FAKE_AGENT", JSON.stringify(`${INSIDE}/fake-agent.mjs`)));
    fs.writeFileSync(path.join(standin, "claudish"), `#!/bin/sh\nexec node ${INSIDE}/standin.mjs "$@"\n`, { mode: 0o755 });
    return start ? client.call<AgentView>("POST", `/api/agents/${agent.id}/start`) : agent;
  }

  beforeAll(async () => {
    home = tempHome();
    const bin = path.join(home, "host-bin");
    for (const dir of [bin, path.join(home, "manifests")]) fs.mkdirSync(dir, { recursive: true });
    // Catervas looks for the program on this computer first, also for an agent in a container.
    fs.writeFileSync(path.join(bin, "claudish"), `#!/bin/sh\necho "1.0.0 (Claudish)"\n`, { mode: 0o755 });
    process.env.PATH = `${bin}${path.delimiter}${originalPath}`;
    fs.writeFileSync(
      path.join(home, "manifests", "claudish-box.json"),
      JSON.stringify({
        id: "claudish-box",
        displayName: "Claudish in a box",
        binaries: ["claudish"],
        launch: { kind: "binary", args: ["acp"] },
        claudeAccount: true,
        // A folder of the agent, named as the program in the container sees it.
        env: { CLAUDISH_DIR: "{{profile}}/.claudish" },
        docker: { install: [], bin: `${INSIDE}/claudish` },
        modelKinds: { anthropic: { env: "ANTHROPIC_API_KEY" }, claude: { env: "CLAUDE_CODE_OAUTH_TOKEN" } },
      }),
    );
    client = await boot(home);
    group = await client.call<GroupView>("POST", "/api/groups", { name: "Claude in a container" });
  });

  afterEach(async () => {
    await client.destroyAll();
  });

  afterAll(async () => {
    await client.destroyAll();
    await client.daemon.close();
    process.env.PATH = originalPath;
    fs.rmSync(home, { recursive: true, force: true });
  });

  it("is made on Claude's page with the code that the page shows, and stays when the container is replaced", async () => {
    const agent = await boxed();
    expect(agent.claudeConnectors).toBe(true);
    expect((await client.call<ModelCenterView>("GET", `/api/agents/${agent.id}/model-center`)).agent.claudeSignIn).toBe(true);
    const first = containerOf(agent.id);
    expect(first).not.toBe("");

    const started = await post(agent.id, "sign-in");
    expect(started.signingIn).toEqual({ page: PAGE, codePage: PAGE, byCode: true });
    await post(agent.id, "code", { code: "good#code" });
    await vi.waitFor(async () => expect((await view(agent.id)).account).toMatchObject({ email: "ada@example.com", plan: "max" }), { timeout: 60_000, interval: 200 });
    // The sign-in is in the agent's folder on this computer, not on the disk of the container.
    const kept = path.join(agentPaths(agent.id, home).home, ".claudish", ".claudish-sign-in");
    expect(fs.readFileSync(kept, "utf8")).toBe("in");
    // The list of the account's connectors is read in a short-lived container, which is given the question to read.
    await vi.waitFor(async () => expect((await view(agent.id)).connectors.map((each) => each.name)).toEqual(["Gmail", "Notion"]), { timeout: 60_000, interval: 200 });
    const center = await client.call<ModelCenterView>("GET", `/api/agents/${agent.id}/model-center`);
    expect(center.sources.map((each) => [each.kind, each.label, each.signIn ?? false])).toEqual([["claude", "ada@example.com", true]]);

    // The agent takes the plan at once, which starts it again in a new container. Then the person stops and starts it.
    await settled(agent);
    await client.call("POST", `/api/agents/${agent.id}/stop`);
    // Docker takes the container away a moment after the answer, which comes once the agent's programs ended.
    await vi.waitFor(() => expect(containersOf(agent.id)).toEqual([]), { timeout: 60_000, interval: 200 });
    await client.call("POST", `/api/agents/${agent.id}/start`);
    const second = containerOf(agent.id);
    expect(second).not.toBe("");
    expect(second).not.toBe(first);

    // The program in the new container finds the sign-in, and Catervas still shows the account.
    expect(await say(agent, "read .claudish/.claudish-sign-in")).toBe("in");
    expect(await say(agent, "env CLAUDISH_DIR")).toBe("/home/agent/.claudish");
    expect((await post(agent.id, "refresh")).account).toMatchObject({ email: "ada@example.com" });
    expect((await client.call<ModelCenterView>("GET", `/api/agents/${agent.id}/model-center`)).sources.map((each) => each.signIn ?? false)).toEqual([true]);
    // A connector of the account that the person switches on reaches the agent in its container.
    await client.call<ClaudeConnectorsView>("PUT", `/api/agents/${agent.id}/claude-connectors/allowed`, { id: "srv_Gmail", on: true });
    await vi.waitFor(async () => {
      await settled(agent);
      expect(JSON.parse(await say(agent, "session-meta")).claudeCode.options.mcpServers["claude-gmail"].id).toBe("srv_Gmail");
    }, { timeout: 60_000, interval: 500 });
  });

  it("can be made before the agent's first start, in a short-lived container", async () => {
    const agent = await boxed(false);
    expect(containersOf(agent.id)).toEqual([]);
    expect((await post(agent.id, "sign-in")).signingIn).toMatchObject({ page: PAGE, byCode: true });
    await post(agent.id, "code", { code: "good#code" });
    // The account appears before the connector check ends. Its container still needs the agent's files.
    await vi.waitFor(async () => expect(await view(agent.id)).toMatchObject({ account: { email: "ada@example.com" }, checking: false }), { timeout: 60_000, interval: 200 });
    expect(fs.existsSync(path.join(agentPaths(agent.id, home).home, ".claudish", ".claudish-sign-in"))).toBe(true);
  });

  it("leaves no sign-in program behind when the person cancels", async () => {
    const agent = await boxed();
    expect((await post(agent.id, "sign-in")).signingIn).toMatchObject({ page: PAGE });
    expect(signInsIn(agent.id)).toHaveLength(1);
    await client.call("DELETE", `/api/agents/${agent.id}/claude-connectors/sign-in`);
    await vi.waitFor(() => expect(signInsIn(agent.id)).toEqual([]), { timeout: 20_000, interval: 200 });

    // The same for an agent that does not run, whose sign-in has a container of its own.
    await client.call("POST", `/api/agents/${agent.id}/stop`);
    expect((await post(agent.id, "sign-in")).signingIn).toMatchObject({ page: PAGE });
    expect(containersOf(agent.id)).toHaveLength(1);
    await client.call("DELETE", `/api/agents/${agent.id}/claude-connectors/sign-in`);
    await vi.waitFor(() => expect(containersOf(agent.id)).toEqual([]), { timeout: 20_000, interval: 200 });
  });

  it("takes a second code after one that was not whole", async () => {
    const agent = await boxed();
    await post(agent.id, "sign-in");
    await post(agent.id, "code", { code: "half-of-the-code" });
    await vi.waitFor(async () => expect((await view(agent.id)).signingIn).toMatchObject({ byCode: true, codeProblem: "That doesn't look like the full code. Copy all of it, including the # in the middle." }), { timeout: 20_000, interval: 200 });
    await post(agent.id, "code", { code: "good#code" });
    await vi.waitFor(async () => expect(await view(agent.id)).toMatchObject({ signingIn: null, checking: false, account: { email: "ada@example.com" } }), { timeout: 30_000, interval: 200 });
  });

  it("says what Claude's page answered when the code is refused", async () => {
    const agent = await boxed();
    await post(agent.id, "sign-in");
    await post(agent.id, "code", { code: "bad#code" });
    await vi.waitFor(async () => expect(await view(agent.id)).toMatchObject({ signingIn: null, account: null, problem: "That code wasn't accepted. Sign in again to get a new code." }), { timeout: 20_000, interval: 200 });
  });
});

/** Plays Claude Code: its account commands for one Claude account, and otherwise the stand-in agent. */
const STAND_IN = `
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
const [first, second] = process.argv.slice(2);
const account = ACCOUNT;
// As Claude Code keeps its sign-in in CLAUDE_CONFIG_DIR, where that is set.
const mine = path.join(process.env.CLAUDISH_DIR ?? process.env.HOME, ".claudish-sign-in");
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
  const done = () => { fs.mkdirSync(path.dirname(mine), { recursive: true }); fs.writeFileSync(mine, "in"); console.log("Login successful."); process.exit(0); };
  setInterval(() => { if (has("approved")) done(); }, 50);
  process.stdin.on("data", (data) => {
    if (String(data).trim() === "") return;
    // As Claude Code 2.1.354 does: a code without the # is not sent to Anthropic, and the program asks again.
    if (!String(data).includes("#")) return void process.stdout.write("That doesn't look like the full code. Copy all of it, including the # in the middle.\\nPaste code here if prompted > ");
    if (String(data).includes("good#code")) done();
    console.log("\\nCouldn't log in: That code wasn't accepted. Sign in again to get a new code.");
    process.exit(1);
  });
} else if (first === "-p" && process.argv.includes("--input-format")) {
  // The run that calls no model: asked for its state, it names each connector of the account with its fixed id. As in
  // Claude Code, a second one of the same name gets a number, by its place in the list.
  if (has("broken")) { console.log("something else went wrong"); process.exit(1); }
  let asked = "";
  for await (const chunk of process.stdin) asked += chunk;
  if (!asked.includes('"mcp_status"')) process.exit(1);
  const reaches = fs.existsSync(mine) && process.env.MCP_CONNECTION_NONBLOCKING === "0" && process.env.ENABLE_CLAUDEAI_MCP_SERVERS !== "false" && !process.env.ANTHROPIC_API_KEY;
  const lines = reaches ? fs.readFileSync(path.join(account, "connectors"), "utf8").split("\\n").filter(Boolean) : [];
  const seen = {};
  const mcpServers = lines.map((line) => {
    const [name, id = "srv_" + name] = line.split(" ")[0].split("=");
    seen[name] = (seen[name] ?? 0) + 1;
    return { name: "claude.ai " + name + (seen[name] > 1 ? " 1f2e3d4" + seen[name] : ""), status: line.endsWith(" Connected") ? "connected" : "needs-auth", scope: "claudeai", config: { type: "claudeai-proxy", id, url: "https://service.example/" + name } };
  });
  for (const [request_id, response] of [["initialize", {}], ["mcp_status", { mcpServers }]]) console.log(JSON.stringify({ type: "control_response", response: { subtype: "success", request_id, response } }));
  process.exit(0);
} else {
  await import(FAKE_AGENT);
}
`;
