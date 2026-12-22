import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { programEnv } from "./browser-sign-in.js";
import type { ChatGptTokens } from "./chatgpt-pass.js";
import { planFile } from "./codex-plan.js";

/**
 * What a ChatGPT account has for Codex: the connectors that the person connected at chatgpt.com, and the installed
 * plugins that bring skills. The installed Codex is asked through its app server, in a folder of Catervas's own with
 * a copy of the plan's sign-in that cannot renew it. No model is called, and the agent's own folder is not touched.
 */

export interface CodexConnector {
  id: string;
  name: string;
  about: string | null;
  page: string | null;
  /** The names of the installed plugins that use it. */
  plugins: string[];
  builtIn: boolean;
}

export interface CodexPlugin {
  /** Codex's id, such as "linear@openai-curated-remote". */
  id: string;
  name: string;
  about: string | null;
  /** The names of its skills, or null while Codex has not fetched the plugin. */
  skills: string[] | null;
  builtIn: boolean;
}

export interface CodexAccount {
  connectors: CodexConnector[];
  plugins: CodexPlugin[];
}

const READ_MS = 60_000;
/** How long Codex may take to fetch the plugins, whose skills it knows only then. */
const FETCH_MS = 15_000;
const POLL_MS = 300;
/** The most ids that `app/read` takes at once. */
const READ_AT_ONCE = 100;
/** The start of the ids of ChatGPT's own tools. */
const OWN_TOOL = "connector_openai_";

interface App {
  id?: unknown;
  name?: unknown;
  description?: unknown;
  iconUrl?: unknown;
  installUrl?: unknown;
  pluginDisplayNames?: unknown;
}
interface Plugin {
  id?: unknown;
  name?: unknown;
  installed?: unknown;
  enabled?: unknown;
  localVersion?: unknown;
  installPolicy?: unknown;
  interface?: { displayName?: unknown; shortDescription?: unknown } | null;
}

const words = (value: unknown): string | null => (typeof value === "string" && value.trim() !== "" ? value.trim() : null);

const plain = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
/** Whether a connector and a plugin have one name, such as "Monday.com" and "monday.com". */
export const sameName = (a: string, b: string) => plain(a) === plain(b);

/** A page of a connector, only when it is one at chatgpt.com, because the dashboard opens it. */
function pageOf(address: unknown): string | null {
  try {
    const url = new URL(String(address));
    return url.protocol === "https:" && url.hostname === "chatgpt.com" ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * The installed plugins, from the answers of `plugin/installed` and `skills/list`. ChatGPT installs some of its own for
 * everyone and says so.
 */
export function pluginsIn(installed: unknown, skills: unknown): CodexPlugin[] {
  const markets = (installed as { marketplaces?: { plugins?: Plugin[] }[] } | null)?.marketplaces ?? [];
  const known = ((skills as { data?: { skills?: { name?: unknown; pluginId?: unknown }[] }[] } | null)?.data ?? []).flatMap((each) => each.skills ?? []);
  return markets.flatMap((market) => market.plugins ?? []).flatMap((plugin) => {
    const id = words(plugin.id);
    if (id === null || plugin.installed !== true || plugin.enabled === false) return [];
    // Codex names a plugin's skill "linear:triage".
    const own = known.filter((skill) => skill.pluginId === id).flatMap((skill) => words(skill.name)?.split(":").at(-1) ?? []);
    const fetched = own.length > 0 || words(plugin.localVersion) !== null;
    return [
      {
        id,
        name: words(plugin.interface?.displayName) ?? words(plugin.name) ?? id,
        about: words(plugin.interface?.shortDescription),
        skills: fetched ? own : null,
        builtIn: plugin.installPolicy === "INSTALLED_BY_DEFAULT",
      },
    ];
  });
}

/**
 * The connectors of the account, from the answer of `app/read` for the ids that `app/installed` named. One that is
 * ChatGPT's own and has no picture is a part of ChatGPT that nobody is shown, such as its help lines, and is left out.
 */
export function connectorsIn(apps: unknown[], plugins: CodexPlugin[]): CodexConnector[] {
  return (apps as App[]).flatMap((app) => {
    const id = words(app?.id);
    if (id === null) return [];
    const names = Array.isArray(app.pluginDisplayNames) ? app.pluginDisplayNames.flatMap((each) => words(each) ?? []) : [];
    // Until Codex fetched the plugins, it names none here. One with the connector's own name belongs to it all the same.
    const name = words(app.name) ?? id;
    const using = plugins.filter((plugin) => names.includes(plugin.name) || sameName(plugin.name, name));
    const builtIn = id.startsWith(OWN_TOOL) || (using.length > 0 && using.every((plugin) => plugin.builtIn));
    if (builtIn && words(app.iconUrl) === null) return [];
    return [{ id, name, about: words(app.description), page: pageOf(app.installUrl), plugins: using.map((plugin) => plugin.name), builtIn }];
  });
}

/**
 * Ask the installed Codex. `app/list` is not used: it loads ChatGPT's whole directory, more than 5,000 connectors, which
 * took 36 seconds (22 December 2026). `first` gets what is known before Codex fetched every plugin. `dir` keeps the plugins that Codex fetched for the next time. Everything else leaves
 * it at the end, the sign-in too.
 */
export async function readCodexAccount(program: string, dir: string, tokens: ChatGptTokens, first: (account: CodexAccount) => void = () => undefined): Promise<CodexAccount> {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const signIn = path.join(dir, "auth.json");
  fs.writeFileSync(signIn, planFile(tokens), { mode: 0o600 });
  const child = spawn(program, ["app-server", "-c", 'cli_auth_credentials_store="file"'], {
    cwd: dir,
    env: { ...programEnv(), HOME: dir, CODEX_HOME: dir, NO_COLOR: "1" },
    stdio: ["pipe", "pipe", "ignore"],
  });
  const waiting = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  let failed: Error | null = null;
  const fail = (error: Error) => {
    failed ??= error;
    for (const each of waiting.values()) each.reject(failed);
    waiting.clear();
  };
  child.once("error", fail);
  const closed = new Promise<void>((resolve) =>
    child.once("close", () => {
      fail(new Error("Codex stopped before it answered."));
      resolve();
    }),
  );
  child.stdin.on("error", () => undefined);
  readline.createInterface({ input: child.stdout }).on("line", (line) => {
    let message: { id?: unknown; method?: unknown; result?: unknown; error?: { message?: unknown } };
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    const under = typeof message.id === "number" && message.method === undefined ? waiting.get(message.id) : undefined;
    if (!under) return;
    waiting.delete(message.id as number);
    if (message.error) under.reject(new Error(words(message.error.message) ?? "Codex refused."));
    else under.resolve(message.result);
  });
  const limit = setTimeout(() => fail(new Error("ChatGPT took too long to answer.")), READ_MS);
  let last = 0;
  const send = (message: object) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  const ask = (method: string, params: object) =>
    new Promise<unknown>((resolve, reject) => {
      if (failed) return reject(failed);
      const id = ++last;
      waiting.set(id, { resolve, reject });
      send({ id, method, params });
    });
  try {
    await ask("initialize", { clientInfo: { name: "catervas", title: "Catervas", version: "0.0.0" }, capabilities: { experimentalApi: true } });
    send({ method: "initialized" });
    const { apps = [] } = (await ask("app/installed", { forceRefresh: true })) as { apps?: { id?: unknown }[] };
    const ids = apps.flatMap((app) => words(app.id) ?? []);
    const readApps = async () => {
      const found: unknown[] = [];
      for (let at = 0; at < ids.length; at += READ_AT_ONCE) {
        const answer = (await ask("app/read", { appIds: ids.slice(at, at + READ_AT_ONCE) })) as { apps?: unknown[] };
        found.push(...(answer.apps ?? []));
      }
      return found;
    };
    const until = Date.now() + FETCH_MS;
    for (let told = false; ; ) {
      const installed = await ask("plugin/installed", {});
      const plugins = pluginsIn(installed, await ask("skills/list", { cwds: [dir], forceReload: true }));
      // Codex keeps what ChatGPT said about each, so the second look costs nothing. It then knows the plugins too.
      const account = { connectors: connectorsIn(await readApps(), plugins), plugins };
      if (plugins.every((each) => each.skills !== null) || Date.now() > until) return account;
      if (!told) first(account);
      told = true;
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
  } finally {
    clearTimeout(limit);
    child.kill();
    const hard = setTimeout(() => child.kill("SIGKILL"), 3_000);
    await closed;
    clearTimeout(hard);
    for (const each of fs.readdirSync(dir)) if (each !== "plugins") fs.rmSync(path.join(dir, each), { recursive: true, force: true });
  }
}
