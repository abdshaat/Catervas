/**
 * What an agent's program keeps in its own files, as far as Catervas shows it or goes by it: the model it names, the
 * permissions that ask no more, and the services it connected. Everything here is text in and values out. The manager
 * alone reads and writes the agent's folders. A file that is missing or broken counts as one that says nothing.
 */

import path from "node:path";
import { getAdapter } from "@catervas/adapters";
import type { AgentPaths } from "@catervas/core";

/** The text of a file by its place in the agent's home folder or, for a file of its project folder, by its whole path. */
type Read = (place: string) => string | null;
type Json = Record<string, unknown>;

const CLAUDE_SETTINGS = ".claude/settings.json";
const CLAUDE_STATE = ".claude/.claude.json";
const CODEX_SETTINGS = ".codex/config.toml";
const GEMINI_SERVERS = ".gemini/config/mcp_config.json";

const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const objectIn = (value: unknown, key: string): Json => (isObject(value) && isObject(value[key]) ? value[key] : {});
const words = (value: unknown): string | undefined => (typeof value === "string" && value.trim() !== "" ? value.trim() : undefined);

export function readSettings(text: string | null): Json {
  try {
    const value: unknown = JSON.parse(text ?? "");
    return isObject(value) ? value : {};
  } catch {
    return {};
  }
}

// ---- The model ------------------------------------------------------------------

/** The model that the agent's own settings name, which wins over the one Catervas starts new threads on. */
export function namedModel(program: string, read: Read): string | undefined {
  if (program === "claude-code") {
    const settings = readSettings(read(CLAUDE_SETTINGS));
    return words(objectIn(settings, "env").ANTHROPIC_MODEL) ?? words(settings.model);
  }
  if (program === "codex") {
    // Only above the first table: below it, the same word belongs to a profile.
    const top = (read(CODEX_SETTINGS) ?? "").split(/^\s*\[/m)[0]!;
    return /^\s*model\s*=\s*["']([^"'\n]+)["']/m.exec(top)?.[1];
  }
  return undefined;
}

/** Whether the agent's own settings send its program to an address that is not the one of the model's maker. */
export function usesOwnAddress(program: string, read: Read): boolean {
  const adapter = getAdapter(program);
  // The places are read from inside the agent's home folder, so it does not matter which folder that is.
  const home = "/home";
  const files = adapter?.files?.({ home, workspace: "/workspace" } as AgentPaths) ?? [];
  const env: Json = Object.assign({}, ...files.filter((file) => file.format === "json").map((file) => objectIn(readSettings(read(path.relative(home, file.path))), "env")));
  return Object.values(adapter?.modelKinds ?? {}).some((kind) => {
    const proxy = kind && "proxy" in kind ? kind.proxy : undefined;
    const address = proxy && words(env[proxy.hostEnv]);
    return address !== undefined && (!URL.canParse(address) || new URL(address).host !== new URL(proxy!.upstream).host);
  });
}

// ---- The permissions that ask no more -------------------------------------------

/** Where a program writes the answer "do not ask again": a place in the project folder or in the home folder. */
export const SAVED_PERMISSIONS: Record<string, { in: "workspace" | "home"; place: string } | undefined> = {
  "claude-code": { in: "workspace", place: ".claude/settings.local.json" },
  codex: { in: "home", place: ".codex/rules/default.rules" },
};

/** What a line of Codex's rules allows, or null for every other line. */
function codexRule(line: string): string | null {
  if (!/decision\s*=\s*"allow"/.test(line)) return null;
  const pattern = /^\s*prefix_rule\(\s*pattern\s*=\s*(\[.*?\])\s*,/.exec(line)?.[1];
  if (pattern !== undefined) {
    try {
      const parts: unknown = JSON.parse(pattern);
      return Array.isArray(parts) ? parts.map((part) => (typeof part === "string" ? part : JSON.stringify(part))).join(" ") : null;
    } catch {
      return null;
    }
  }
  if (!/^\s*network_rule\(/.test(line)) return null;
  const host = /host\s*=\s*"([^"]+)"/.exec(line)?.[1];
  const protocol = /protocol\s*=\s*"([^"]+)"/.exec(line)?.[1];
  return host === undefined ? null : `${protocol ?? "https"}://${host}`;
}

const allowed = (settings: Json): unknown[] => {
  const { allow } = objectIn(settings, "permissions");
  return Array.isArray(allow) ? allow : [];
};

/** Every permission in the program's file: the parsed settings of Claude Code, or the text of Codex's rules. */
export function savedPermissions(program: string, content: unknown): string[] {
  if (program === "claude-code") return isObject(content) ? [...new Set(allowed(content).filter((each): each is string => typeof each === "string"))] : [];
  if (program !== "codex" || typeof content !== "string") return [];
  return [...new Set(content.split("\n").flatMap((line) => codexRule(line) ?? []))];
}

/** The same file without one permission, or null when the file does not hold it. */
export function withoutPermission(program: string, content: unknown, rule: string): Json | string | null {
  if (!savedPermissions(program, content).includes(rule)) return null;
  if (typeof content === "string") return content.split("\n").filter((line) => codexRule(line) !== rule).join("\n");
  const settings = content as Json;
  return { ...settings, permissions: { ...objectIn(settings, "permissions"), allow: allowed(settings).filter((each) => each !== rule) } };
}

// ---- The services -----------------------------------------------------------------

export interface ConnectedService {
  name: string;
  /** The computer it is on, such as "mcp.notion.com". Null for a program on the agent's own computer. */
  at: string | null;
}

/** The computer of an address, and nothing else of it: a name, a password or a key can stand in the rest. */
function hostOf(address: unknown): string | null {
  if (typeof address !== "string") return null;
  try {
    return new URL(address).hostname || null;
  } catch {
    return null;
  }
}

const inJson = (servers: Json): ConnectedService[] =>
  Object.entries(servers).map(([name, server]) => ({ name, at: isObject(server) ? hostOf(server.url ?? server.serverUrl ?? server.httpUrl) : null }));

function inToml(text: string): ConnectedService[] {
  const found: ConnectedService[] = [];
  let current: ConnectedService | null = null;
  for (const line of text.split("\n")) {
    if (/^\s*\[/.test(line)) {
      const name = /^\s*\[\s*mcp_servers\s*\.\s*(?:"([^"]+)"|'([^']+)'|([\w-]+))\s*\]/.exec(line);
      current = name ? { name: (name[1] ?? name[2] ?? name[3])!, at: null } : null;
      if (current) found.push(current);
    } else if (current) {
      const address = /^\s*url\s*=\s*["']([^"']+)["']/.exec(line)?.[1];
      if (address !== undefined) current.at = hostOf(address);
    }
  }
  return found;
}

/** The services that the agent connected with its own program, by name. `workspace` is its project folder as the program names it. */
export function connectedServices(program: string, read: Read, workspace: string): ConnectedService[] {
  let found: ConnectedService[] = [];
  if (program === "claude-code") {
    const state = readSettings(read(CLAUDE_STATE));
    const shared = readSettings(read(path.join(workspace, ".mcp.json")));
    found = [...inJson(objectIn(state, "mcpServers")), ...inJson(objectIn(objectIn(objectIn(state, "projects"), workspace), "mcpServers")), ...inJson(objectIn(shared, "mcpServers"))];
  } else if (program === "codex") found = inToml(read(CODEX_SETTINGS) ?? "");
  else if (program === "gemini") found = inJson(objectIn(readSettings(read(GEMINI_SERVERS)), "mcpServers"));
  const byName = new Map(found.map((each) => [each.name, each]));
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

// ---- Instructions above the project folder ----------------------------------------

/**
 * Claude Code reads the instructions in every folder above the one it works in. Above an agent's project folder these
 * are the person's own, such as the CLAUDE.md of their home folder, and they reach every agent of every workspace. So
 * each start names them as files to leave out (the setting "claudeMdExcludes").
 */
export function instructionsAbove(workspacePath: string): string[] {
  const all: string[] = [];
  for (let folder = path.dirname(workspacePath); ; folder = path.dirname(folder)) {
    const here = folder === "/" ? "" : folder;
    for (const file of ["CLAUDE.md", "CLAUDE.local.md", ".claude/CLAUDE.md"]) all.push(`${here}/${file}`);
    // A path is taken as it is. In a pattern, a sign such as "(" in a folder's name has a meaning, so any one sign stands in its place.
    all.push(`${here.replace(/[\\*?[\]{}()!+@|]/g, "?")}/.claude/rules/**`);
    if (folder === path.dirname(folder)) return all;
  }
}
