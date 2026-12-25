import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeAgentPath } from "@catervas/adapters";
import type { ChatGptConnectorsView } from "@catervas/core";
import type { AgentView, GroupView } from "../src/index.js";
import { ChatGptConnectors, writeCodexStart } from "../src/chatgpt-connectors.js";
import { connectorsIn, pluginsIn } from "../src/codex-account.js";
import { Client, boot, tempHome } from "./helpers.js";

/**
 * The connectors and skills of a person's own ChatGPT account (owner, 22 December 2026): an agent on Codex runs on a
 * ChatGPT plan, and nothing of that account reaches it until the person switches it on for that agent. A stand-in
 * plays Codex's app server, so the tests need no account.
 */
describe("what Codex answers about the account", () => {
  const plugin = (id: string, more: object = {}) => ({ id, name: id.split("@")[0], installed: true, enabled: true, localVersion: "1.0.0", installPolicy: "AVAILABLE", interface: { displayName: id.split("@")[0]!.toUpperCase(), shortDescription: "About it" }, ...more });

  it("gives the installed plugins with their skills, and says when Codex has not fetched one yet", () => {
    const installed = { marketplaces: [{ plugins: [plugin("linear@m"), plugin("gmail@m"), plugin("new@m", { localVersion: null }), plugin("sites@m", { installPolicy: "INSTALLED_BY_DEFAULT" }), plugin("off@m", { enabled: false }), plugin("left@m", { installed: false })] }] };
    const skills = { data: [{ skills: [{ name: "linear:triage", pluginId: "linear@m" }, { name: "linear:plan", pluginId: "linear@m" }, { name: "imagegen", pluginId: null }] }] };
    expect(pluginsIn(installed, skills)).toEqual([
      { id: "linear@m", name: "LINEAR", about: "About it", skills: ["triage", "plan"], builtIn: false },
      { id: "gmail@m", name: "GMAIL", about: "About it", skills: [], builtIn: false },
      { id: "new@m", name: "NEW", about: "About it", skills: null, builtIn: false },
      { id: "sites@m", name: "SITES", about: "About it", skills: [], builtIn: true },
    ]);
    expect(pluginsIn(null, null)).toEqual([]);
  });

  it("tells what the person connected from ChatGPT's own tools, and leaves out the parts that nobody is shown", () => {
    const plugins = pluginsIn({ marketplaces: [{ plugins: [plugin("sites@m", { installPolicy: "INSTALLED_BY_DEFAULT" }), plugin("gmail@m")] }] }, null);
    const found = connectorsIn(
      [
        { id: "connector_gmail", name: "Gmail", description: "Read email", iconUrl: "x", installUrl: "https://chatgpt.com/apps/gmail/connector_gmail", pluginDisplayNames: ["GMAIL"] },
        { id: "connector_other", name: "Other", description: null, iconUrl: null, installUrl: "https://elsewhere.example/apps/other" },
        { id: "connector_2020", name: "Sites", iconUrl: "x", pluginDisplayNames: ["SITES"] },
        { id: "connector_openai_video", name: "Video", iconUrl: "x", pluginDisplayNames: [] },
        { id: "connector_openai_hotline", name: "Hotline", iconUrl: null, pluginDisplayNames: [] },
        { name: "No id" },
      ],
      plugins,
    );
    // Before Codex fetched the plugins, it names none for a connector.
    expect(connectorsIn([{ id: "connector_2020", name: "Sites", iconUrl: "x", pluginDisplayNames: [] }], plugins)).toMatchObject([{ plugins: ["SITES"], builtIn: true }]);
    expect(found.map((each) => [each.name, each.builtIn, each.page])).toEqual([
      ["Gmail", false, "https://chatgpt.com/apps/gmail/connector_gmail"],
      ["Other", false, null],
      ["Sites", true, null],
      ["Video", true, null],
    ]);
  });
});

describe("what Codex is started with", () => {
  const plugin = 'odd "name"@m';
  const saved = { one: { connectors: [{ id: "gmail" }, { id: "notion" }], plugins: [{ id: plugin }], checkedAt: 1, on: { connector: ["gmail"], plugin: [] }, gone: [] } };
  const connectors = new ChatGptConnectors({ hostSetting: () => JSON.stringify(saved), setHostSetting() {}, plan: () => null, read: () => Promise.reject(new Error()), useSource() {}, changed() {}, restart() {}, elsewhere: () => [], accountOf: () => null });

  it("names what is on, switches the rest off, and gives a second plan nothing of the first one", () => {
    // The first line keeps the sign-ins of the services an agent connects itself in its own folder. Codex otherwise puts
    // them in the computer's keychain by name and address alone, where agents of two workspaces share one account.
    const apart = 'mcp_oauth_credentials_store="file"';
    expect(connectors.overrides("a", "one", "codex-cli 0.177.4")).toEqual([
      apart,
      "features.apps=true",
      'apps={"_default"={enabled=false},"gmail"={enabled=true},"notion"={enabled=false}}',
      'plugins={"_default"={enabled=false},"odd \\"name\\"@m"={enabled=false}}',
    ]);
    const nothing = [apart, "features.apps=false", 'apps={"_default"={enabled=false}}', 'plugins={"_default"={enabled=false}}'];
    expect(connectors.overrides("a", "two", null)).toEqual(nothing);
    expect(connectors.overrides("a", null, "codex-cli 0.163.0")).toEqual(nothing);
  });

  it("switches every plugin off in a Codex that does not know the default", () => {
    expect(connectors.overrides("a", null, "codex-cli 0.162.1")).toContain("features.plugins=false");
  });

  it("reaches Codex's app server whole, whatever is in a name, and no other command of Codex", () => {
    const home = tempHome();
    const program = path.join(home, "it's codex");
    fs.writeFileSync(program, `#!${process.execPath}\nconsole.log(JSON.stringify(process.argv.slice(2)));\n`, { mode: 0o755 });
    const start = path.join(home, "start");
    const odd = "apps={\"it's $HOME `x`\"={enabled=true}}";
    writeCodexStart(start, program, [odd]);
    expect(JSON.parse(execFileSync(start, ["app-server", "-c", "a=1"], { encoding: "utf8" }))).toEqual(["app-server", "-c", "a=1", "-c", odd]);
    expect(JSON.parse(execFileSync(start, ["login", "status"], { encoding: "utf8" }))).toEqual(["login", "status"]);
    fs.rmSync(home, { recursive: true, force: true });
  });
});

// Several restarts of an agent each, on a slow computer.
describe("an agent's ChatGPT connectors", { timeout: 120_000 }, () => {
  let home: string;
  let account: string;
  let client: Client;
  let group: GroupView;
  const originalPath = process.env.PATH;

  const app = (name: string, plugins: string[] = []) => ({ id: `connector_${name.toLowerCase()}`, name, description: `About ${name}`, iconUrl: "x", installUrl: `https://chatgpt.com/apps/${name.toLowerCase()}/x`, pluginDisplayNames: plugins });
  /** What the account has. A plugin "Sites" is one that ChatGPT installs for everyone. */
  const has = (apps: object[], plugins: string[] = []) =>
    fs.writeFileSync(
      path.join(account, "has.json"),
      JSON.stringify({
        apps,
        plugins: { marketplaces: [{ plugins: plugins.map((name) => ({ id: `${name}@m`, name, installed: true, enabled: true, localVersion: "1", installPolicy: name === "Sites" ? "INSTALLED_BY_DEFAULT" : "AVAILABLE", interface: { displayName: name } })) }] },
        skills: { data: [{ skills: plugins.map((name) => ({ name: `${name}:help`, pluginId: `${name}@m` })) }] },
      }),
    );
  const view = (id: string) => client.call<ChatGptConnectorsView>("GET", `/api/agents/${id}/chatgpt-connectors`);
  const post = (id: string, what: string) => client.call<ChatGptConnectorsView>("POST", `/api/agents/${id}/chatgpt-connectors/${what}`, {});
  const allow = (id: string, what: string, on: boolean) => client.call<ChatGptConnectorsView>("PUT", `/api/agents/${id}/chatgpt-connectors/allowed`, { id: what, on });
  const names = (now: ChatGptConnectorsView) => now.items.map((each) => `${each.name} ${each.on ? "on" : "off"}`);
  /** A ChatGPT plan in the agent's Model center, as a sign-in leaves it there. */
  const plan = (agent: AgentView, name: string) => {
    const tokens = { access_token: `token of ${name}`, refresh_token: "real", id_token: "id", account_id: name, expires_at: "2099-01-01T00:00:00Z" };
    const { id } = client.daemon.manager.modelCenter.addChatGptPlan(agent.id, JSON.stringify(tokens), `ChatGPT ${name}`);
    client.daemon.manager.emitModelCenter(agent.id);
    return id;
  };
  const make = (start = true) => client.createAgent({ harness: { id: "codexish" }, groupId: group.id, start });
  /** What the agent that runs now was started with. */
  const startedWith = async (agent: AgentView) => {
    const session = await client.newSession(agent.id);
    return fs.readFileSync(await client.ask(agent.id, session.id, "env CODEXISH_PROGRAM"), "utf8");
  };
  const until = (agent: AgentView, words: string) =>
    vi.waitFor(async () => {
      expect((await client.agent(agent.id)).state).toBe("running");
      expect(await startedWith(agent)).toContain(words);
    }, { timeout: 30_000, interval: 300 });

  beforeAll(async () => {
    home = tempHome();
    account = path.join(home, "chatgpt-account");
    const bin = path.join(home, "host-bin");
    for (const dir of [account, bin, path.join(home, "manifests")]) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(bin, "standin.mjs"), STAND_IN.replaceAll("ACCOUNT", JSON.stringify(account)).replaceAll("FAKE_AGENT", JSON.stringify(fakeAgentPath)));
    fs.writeFileSync(path.join(bin, "codexish"), `#!/bin/sh\nexec "${process.execPath}" "${path.join(bin, "standin.mjs")}" "$@"\n`, { mode: 0o755 });
    process.env.PATH = `${bin}${path.delimiter}${originalPath}`;
    fs.writeFileSync(
      path.join(home, "manifests", "codexish.json"),
      JSON.stringify({ id: "codexish", displayName: "Codexish", binaries: ["codexish"], launch: { kind: "binary", args: ["acp"] }, chatgptAccount: { program: "CODEXISH_PROGRAM" }, modelKinds: { chatgpt: { signIn: "codex-device" } } }),
    );
    client = await boot(home);
    group = await client.call<GroupView>("POST", "/api/groups", { name: "ChatGPT connectors" });
  });
  beforeEach(() => {
    has([app("Gmail"), app("Notion"), app("Sites", ["Sites"])], ["Writer", "Sites"]);
    fs.rmSync(path.join(account, "broken"), { force: true });
  });
  afterAll(async () => {
    await client.destroyAll();
    await client.daemon.close();
    process.env.PATH = originalPath;
    fs.rmSync(home, { recursive: true, force: true });
  });

  it("are offered only where the agent's program can use them", async () => {
    const able = await make(false);
    const other = await client.createAgent({ groupId: group.id, start: false });
    expect(able.chatgptConnectors).toBe(true);
    expect(other.chatgptConnectors).toBeUndefined();
    await expect(view(other.id)).rejects.toMatchObject({ status: 400 });
    expect(await view(able.id)).toMatchObject({ account: null, items: [] });
    await expect(allow(able.id, "connector_gmail", true)).rejects.toMatchObject({ status: 409 });
  });

  it("stay away from an agent on a ChatGPT plan until the person switches one on, and only that one reaches it", async () => {
    const agent = await make(false);
    plan(agent, "ada");
    await client.call("POST", `/api/agents/${agent.id}/start`);
    expect(await startedWith(agent)).toContain("features.apps=false");
    const listed = await post(agent.id, "refresh");
    expect(listed.account?.name).toBe("ChatGPT ada");
    expect(names(listed)).toEqual(["Gmail off", "Notion off", "Sites off", "Writer off"]);
    expect(listed.items.map((each) => [each.connector, each.skills, each.builtIn])).toEqual([[true, [], false], [true, [], false], [true, ["help"], true], [false, ["help"], false]]);
    // Codex was asked with a copy of the sign-in that cannot renew it, and nothing of it is left.
    expect(JSON.parse(fs.readFileSync(path.join(account, "asked-with"), "utf8")).tokens).toMatchObject({ access_token: "token of ada", refresh_token: "catervas-shared-plan" });
    expect(fs.existsSync(fs.readFileSync(path.join(account, "asked-in"), "utf8") + "/auth.json")).toBe(false);

    expect(names(await allow(agent.id, "connector_gmail", true))).toEqual(["Gmail on", "Notion off", "Sites off", "Writer off"]);
    await until(agent, '"connector_gmail"={enabled=true},"connector_notion"={enabled=false}');
    expect(await startedWith(agent)).toContain('"Writer@m"={enabled=false}');
    await allow(agent.id, "Writer@m", true);
    await until(agent, '"Writer@m"={enabled=true}');
    await allow(agent.id, "connector_gmail", false);
    await until(agent, "features.apps=false");
    await expect(allow(agent.id, "connector_linear", true)).rejects.toMatchObject({ status: 404 });
  });

  it("are off for an agent that starts or runs, also when Catervas stops right after the switch", async () => {
    const agent = await make(false);
    plan(agent, "ada");
    await post(agent.id, "refresh");
    await allow(agent.id, "connector_gmail", true);
    const starting = client.call("POST", `/api/agents/${agent.id}/start`);
    await vi.waitFor(async () => expect((await client.agent(agent.id)).state).not.toBe("stopped"), { interval: 5 });
    await allow(agent.id, "connector_gmail", false);
    await starting;
    await until(agent, "features.apps=false");

    await allow(agent.id, "connector_gmail", true);
    await until(agent, '"connector_gmail"={enabled=true}');
    await allow(agent.id, "connector_gmail", false);
    await client.daemon.close();
    client = await boot(home);
    await until(agent, "features.apps=false");
  });

  it("give a connector and the plugin of the same name one switch, and a plugin over many services none of them", async () => {
    has([app("Linear", ["Linear", "Data Analytics"]), app("Slack", ["Data Analytics"])], ["Linear", "Data Analytics"]);
    const agent = await make(false);
    const source = plan(agent, "ada");
    expect(names(await post(agent.id, "refresh"))).toEqual(["Linear off", "Slack off", "Data Analytics off"]);
    const started = () => client.daemon.manager.chatgptConnectors.overrides(agent.id, source, null).join(" ");
    await allow(agent.id, "connector_linear", true);
    expect(started()).toContain('"connector_linear"={enabled=true},"connector_slack"={enabled=false}');
    expect(started()).toContain('"Linear@m"={enabled=true},"Data Analytics@m"={enabled=false}');
    await allow(agent.id, "Data Analytics@m", true);
    expect(started()).toContain('"connector_slack"={enabled=false}');
    // A plugin that joins a connector later is on when their one switch is.
    has([app("Linear", ["Linear"]), app("Slack", ["Slack"])], ["Linear", "Slack"]);
    await allow(agent.id, "connector_slack", true);
    expect(names(await post(agent.id, "refresh")).slice(0, 2)).toEqual(["Linear on", "Slack on"]);
    expect(started()).toContain('"Slack@m"={enabled=true}');
  });

  it("switches on what the person adds at chatgpt.com from this agent's tab, for this agent only", async () => {
    const agent = await make(false);
    const other = await make(false);
    plan(agent, "ada");
    plan(other, "ada");
    await post(other.id, "refresh");
    has([app("Gmail"), app("Notion")], ["Writer"]);
    await post(agent.id, "choose");
    // ChatGPT brings a new tool of its own meanwhile, which stays off.
    has([app("Gmail"), app("Notion"), app("Linear", ["Linear"]), app("Sites", ["Sites"])], ["Writer", "Linear", "Sites"]);
    const back = await post(agent.id, "refresh");
    expect(names(back)).toEqual(["Gmail off", "Notion off", "Linear on", "Sites off", "Writer off"]);
    expect(back.justAdded).toEqual([{ id: "connector_linear", name: "Linear" }]);
    expect(names(await post(other.id, "refresh"))).toContain("Linear off");
  });

  it("says so when the account cannot be read and keeps what it knew, and shows one that is on and gone", async () => {
    const agent = await make(false);
    plan(agent, "ada");
    await post(agent.id, "refresh");
    await allow(agent.id, "connector_gmail", true);
    fs.writeFileSync(path.join(account, "broken"), "");
    const broken = await post(agent.id, "refresh");
    expect(broken.problem).toContain("failed to read the apps");
    expect(names(broken)).toEqual(["Gmail on", "Notion off", "Sites off", "Writer off"]);
    fs.rmSync(path.join(account, "broken"));
    has([app("Notion")]);
    const gone = await post(agent.id, "refresh");
    expect(gone).toMatchObject({ problem: null, items: [{ name: "Notion" }, { name: "Gmail", gone: true, on: true }] });
    // Once off, it leaves the list at the next look, and it cannot be switched on again.
    await allow(agent.id, "connector_gmail", false);
    await expect(allow(agent.id, "connector_gmail", true)).rejects.toMatchObject({ status: 409 });
    expect(names(await post(agent.id, "refresh"))).toEqual(["Notion off"]);
  });

  it("belong to one workspace: another one on the same ChatGPT account cannot have the connector, and can have the skills", async () => {
    has([app("Gmail")], ["Writer"]);
    const elsewhere = async (name: string) => client.createAgent({ harness: { id: "codexish" }, groupId: (await client.call<GroupView>("POST", "/api/groups", { name })).id, start: false });
    const first = await elsewhere("Client one");
    const second = await elsewhere("Client two");
    const other = await elsewhere("Client three");
    plan(first, "cleo");
    plan(second, "cleo");
    plan(other, "dan");
    for (const agent of [first, second, other]) await post(agent.id, "refresh");
    await allow(first.id, "connector_gmail", true);
    await allow(first.id, "Writer@m", true);
    const usedBy = async (agent: AgentView) => (await view(agent.id)).items.map((each) => each.usedBy?.workspace ?? null);
    expect(await usedBy(second)).toEqual(["Client one", null]);
    await expect(allow(second.id, "connector_gmail", true)).rejects.toMatchObject({ status: 409, message: expect.stringContaining("Client one") });
    await allow(second.id, "Writer@m", true);
    // The same connector of another ChatGPT account is another mailbox.
    expect(await usedBy(other)).toEqual([null, null]);
    await allow(other.id, "connector_gmail", true);
    await allow(first.id, "connector_gmail", false);
    expect(await usedBy(second)).toEqual([null, null]);
  });

  it("belong to one plan: a second plan starts with nothing on, and a plan that leaves takes its choices along", async () => {
    const agent = await make(false);
    const first = plan(agent, "ada");
    const second = plan(agent, "bea");
    await post(agent.id, "refresh");
    await allow(agent.id, "connector_gmail", true);
    expect((await view(agent.id)).otherKey).toBe(true);
    const { manager } = client.daemon;
    expect(manager.chatgptConnectors.overrides(agent.id, first, null)).toContain("features.apps=true");
    expect(manager.chatgptConnectors.overrides(agent.id, second, null)).toContain("features.apps=false");
    await client.call("DELETE", `/api/agents/${agent.id}/model-center/sources/${first}`);
    expect(await view(agent.id)).toMatchObject({ account: { sourceId: second, name: "ChatGPT bea" }, items: [], checkedAt: null });
    expect(manager.chatgptConnectors.neededPlan(agent.id)).toBeUndefined();
  });
});

/** Plays Codex: its app server answers from the account's file, and any other start is the stand-in agent. */
const STAND_IN = `
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
const account = ACCOUNT;
if (process.argv[2] === "--version") { console.log("codexish 0.177.4"); process.exit(0); }
if (process.argv[2] === "app-server") {
  fs.copyFileSync(path.join(process.env.CODEX_HOME, "auth.json"), path.join(account, "asked-with"));
  fs.writeFileSync(path.join(account, "asked-in"), process.env.CODEX_HOME);
  const has = JSON.parse(fs.readFileSync(path.join(account, "has.json"), "utf8"));
  const answers = {
    "initialize": () => ({}),
    "app/installed": () => ({ apps: has.apps.map(({ id }) => ({ id, enabled: true, callable: true })) }),
    "app/read": ({ appIds }) => ({ apps: has.apps.filter(({ id }) => appIds.includes(id)), missingAppIds: [] }),
    "plugin/installed": () => has.plugins,
    "skills/list": () => has.skills,
  };
  readline.createInterface({ input: process.stdin }).on("line", (line) => {
    const { id, method, params } = JSON.parse(line);
    if (id === undefined) return;
    const broken = method === "app/installed" && fs.existsSync(path.join(account, "broken"));
    console.log(JSON.stringify({ method: "app/list/updated", params: {} }));
    console.log(JSON.stringify(broken ? { id, error: { code: -32603, message: "failed to read the apps" } } : { id, result: answers[method](params) }));
  });
} else {
  await import(FAKE_AGENT);
}
`;
