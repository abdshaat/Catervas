import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import type { ChatGptConnector, ChatGptPlugin } from "@catervas/core";
import { programEnv } from "./browser-sign-in.js";
import type { ChatGptTokens } from "./chatgpt-pass.js";
import { planFile } from "./codex-plan.js";

/**
 * What a ChatGPT account has for Codex: the connectors that the person connected at chatgpt.com, and the installed
 * plugins that bring skills. The installed Codex is asked through its app server, in a folder of Catervas's own with
 * a copy of the plan's sign-in that cannot renew it. No model is called, and the agent's own folder is not touched.
 */

export interface CodexAccount {
  connectors: ChatGptConnector[];
  plugins: ChatGptPlugin[];
}

const READ_MS = 60_000;
/** How long Codex may take to fetch the plugins, whose skills it knows only then. */
const FETCH_MS = 6_000;
const POLL_MS = 500;
const PAGE = 200;
const MAX_PAGES = 50;

interface App {
  id?: unknown;
  name?: unknown;
  description?: unknown;
  installUrl?: unknown;
  isAccessible?: unknown;
}
interface Plugin {
  id?: unknown;
  name?: unknown;
  installed?: unknown;
  enabled?: unknown;
  localVersion?: unknown;
  interface?: { displayName?: unknown; shortDescription?: unknown } | null;
}

const words = (value: unknown): string | null => (typeof value === "string" && value.trim() !== "" ? value.trim() : null);

/** A page of a connector, only when it is one at chatgpt.com, because the dashboard opens it. */
function pageOf(address: unknown): string | null {
  try {
    const url = new URL(String(address));
    return url.protocol === "https:" && url.hostname === "chatgpt.com" ? url.href : null;
  } catch {
    return null;
  }
}

/** The connectors that are connected in the account, from the answers of `app/list`. */
export function connectorsIn(apps: unknown[]): ChatGptConnector[] {
  return (apps as App[]).flatMap((app) => {
    const id = words(app?.id);
    if (id === null || app.isAccessible !== true) return [];
    return [{ id, name: words(app.name) ?? id, about: words(app.description), page: pageOf(app.installUrl) }];
  });
}

/**
 * The installed plugins that bring skills, from the answers of `plugin/installed` and `skills/list`. A plugin that
 * Codex fetched and that has no skill is left out: what it brings is a connector, which has a row of its own.
 */
export function pluginsIn(installed: unknown, skills: unknown): ChatGptPlugin[] {
  const markets = (installed as { marketplaces?: { plugins?: Plugin[] }[] } | null)?.marketplaces ?? [];
  const known = ((skills as { data?: { skills?: { name?: unknown; pluginId?: unknown }[] }[] } | null)?.data ?? []).flatMap((each) => each.skills ?? []);
  return markets.flatMap((market) => market.plugins ?? []).flatMap((plugin) => {
    const id = words(plugin.id);
    if (id === null || plugin.installed !== true || plugin.enabled === false) return [];
    // Codex names a plugin's skill "linear:triage".
    const own = known.filter((skill) => skill.pluginId === id).flatMap((skill) => words(skill.name)?.split(":").at(-1) ?? []);
    const fetched = own.length > 0 || words(plugin.localVersion) !== null;
    if (fetched && own.length === 0) return [];
    return [{ id, name: words(plugin.interface?.displayName) ?? words(plugin.name) ?? id, about: words(plugin.interface?.shortDescription), skills: fetched ? own : null }];
  });
}

/** Ask the installed Codex. `dir` keeps the plugins that Codex fetched for the next time. Everything else leaves it at the end, the sign-in too. */
export async function readCodexAccount(program: string, dir: string, tokens: ChatGptTokens): Promise<CodexAccount> {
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
    const readApps = async () => {
      const apps: unknown[] = [];
      let cursor: string | null = null;
      for (let page = 0; page < MAX_PAGES; page++) {
        const answer = (await ask("app/list", { cursor, limit: PAGE, forceRefetch: page === 0 })) as { data?: unknown[]; nextCursor?: string | null };
        apps.push(...(answer.data ?? []));
        cursor = answer.nextCursor ?? null;
        if (cursor === null) break;
      }
      return connectorsIn(apps);
    };
    const readPlugins = async () => {
      const until = Date.now() + FETCH_MS;
      for (;;) {
        const installed = await ask("plugin/installed", {});
        const plugins = pluginsIn(installed, await ask("skills/list", { cwds: [dir], forceReload: true }));
        if (plugins.every((each) => each.skills !== null) || Date.now() > until) return plugins;
        await new Promise((resolve) => setTimeout(resolve, POLL_MS));
      }
    };
    const connectors = await readApps();
    // Codex asks ChatGPT for the installed plugins once it runs, so they come after the connectors.
    return { connectors, plugins: await readPlugins() };
  } finally {
    clearTimeout(limit);
    child.kill();
    const hard = setTimeout(() => child.kill("SIGKILL"), 3_000);
    await closed;
    clearTimeout(hard);
    for (const each of fs.readdirSync(dir)) if (each !== "plugins") fs.rmSync(path.join(dir, each), { recursive: true, force: true });
  }
}
