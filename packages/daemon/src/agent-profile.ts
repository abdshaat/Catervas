/**
 * The files of an agent that another agent made for one job (agent-maker.ts): its role, its services, the kinds of
 * tools it goes without and which skills it is offered, each in the form its own program reads. Everything here is text
 * in and text out, so that the manager alone reads and writes the agent's folder.
 *
 * What each program does with these settings was measured on 29 December 2026 with Claude Code 2.1.354, Codex 0.177.4
 * and Antigravity CLI 1.6.5:
 * - Claude Code puts the text of the agent named in "agent" in the place of its own prompt for programmers. A tool in
 *   "deny" leaves the request, for its subagents too.
 * - Codex adds "developer_instructions" to its own prompt. It reads files and skills with commands, so it cannot go
 *   without them. `[agents] enabled = false` takes its subagents away; the feature `multi_agent` does not.
 * - Antigravity CLI reads every file in `.gemini/config/rules`. It cuts each at some 24,000 bytes, and Catervas's own
 *   note fills GEMINI.md that far, so a role at the end of that file would never arrive. It refuses a denied action
 *   when the agent tries it, and still lists the tool.
 */

import path from "node:path";
import type { AgentWithout, MadeConnector } from "@catervas/core";

export const PROFILE_PROGRAMS = ["claude-code", "codex", "gemini"] as const;
export type ProfileProgram = (typeof PROFILE_PROGRAMS)[number];

export const isProfileProgram = (id: string): id is ProfileProgram => (PROFILE_PROGRAMS as readonly string[]).includes(id);

/** The option of each program that sets how hard it thinks, and the levels that all three know. */
export const EFFORT_OPTION: Record<ProfileProgram, string> = { "claude-code": "effort", codex: "reasoning_effort", gemini: "thought_level" };
export const PROFILE_EFFORTS = ["low", "medium", "high", "xhigh"] as const;

/** What each program can really go without. */
export const CAN_GO_WITHOUT: Record<ProfileProgram, readonly AgentWithout[]> = {
  "claude-code": ["commands", "file-changes", "web", "subagents"],
  codex: ["web", "subagents"],
  gemini: ["commands", "file-changes"],
};

export interface AgentProfile {
  /** Null leaves the role that its file says, which the person can have changed. */
  role: string | null;
  /** Null leaves the services as the files have them. */
  connectors: readonly MadeConnector[] | null;
  /** Null leaves the tools as the files have them. */
  without: readonly AgentWithout[] | null;
}

/** One file to write in the agent's home folder. */
export interface ProfileFile {
  /** Its place under the home folder. */
  place: string;
  text: string;
}

export class ProfileProblem extends Error {}

const ROLE_NAME = "catervas-role";

const CLAUDE_TOOLS: Record<AgentWithout, readonly string[]> = {
  commands: ["Bash", "PowerShell", "Monitor"],
  "file-changes": ["Edit", "Write", "NotebookEdit"],
  web: ["WebFetch", "WebSearch"],
  subagents: ["Agent", "Workflow"],
};

const GEMINI_ACTIONS: Partial<Record<AgentWithout, readonly string[]>> = {
  commands: ["command(*)", "unsandboxed(*)"],
  "file-changes": ["write_file(*)"],
};

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);

function readJson(text: string | null, place: string): Json {
  if (text === null || text.trim() === "") return {};
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new ProfileProblem(`${place} is not valid JSON.`);
  }
  if (!isObject(value)) throw new ProfileProblem(`${place} is not one set of settings.`);
  return value;
}

const writeJson = (value: Json): string => `${JSON.stringify(value, null, 2)}\n`;

/** The deny rules a settings file has, with those of the profile before taken out and those of the new one put in. */
function withDenied(settings: Json, before: readonly string[], now: readonly string[]): Json {
  const permissions = isObject(settings.permissions) ? { ...settings.permissions } : {};
  const kept = (Array.isArray(permissions.deny) ? permissions.deny : []).filter((rule) => !before.includes(rule as string));
  const deny = [...new Set([...kept, ...now])];
  if (deny.length > 0) permissions.deny = deny;
  else delete permissions.deny;
  const next = { ...settings };
  if (Object.keys(permissions).length > 0) next.permissions = permissions;
  else delete next.permissions;
  return next;
}

const same = (one: MadeConnector) => (other: MadeConnector) => JSON.stringify(one) === JSON.stringify(other);

/** What to do to the servers a file has: those to take out, and those to write. One that stays as it was is not touched, so that what the person added to it stays. */
function serverChanges(before: AgentProfile | null, now: readonly MadeConnector[], has: (name: string) => boolean): { out: MadeConnector[]; put: MadeConnector[] } {
  const had = before?.connectors ?? [];
  for (const { name } of now) {
    if (has(name) && !had.some((each) => each.name === name)) throw new ProfileProblem(`the person connected something named "${name}" there already. Choose another name.`);
  }
  return { out: had.filter((each) => !now.some(same(each))), put: now.filter((each) => !had.some(same(each)) || !has(each.name)) };
}

/** A file of MCP servers in JSON, with the profile's servers in the place of those of the profile before. No file is made for no server. */
function serversFile(place: string, before: AgentProfile | null, profile: AgentProfile, read: (place: string) => string | null, form: (each: MadeConnector) => Json): ProfileFile[] {
  if (profile.connectors === null) return [];
  const text = read(place);
  if (text === null && profile.connectors.length === 0) return [];
  const value = readJson(text, place);
  const servers = isObject(value.mcpServers) ? { ...value.mcpServers } : {};
  const { out, put } = serverChanges(before, profile.connectors, (name) => Object.hasOwn(servers, name));
  for (const each of out) delete servers[each.name];
  for (const each of put) servers[each.name] = form(each);
  return [{ place, text: writeJson({ ...value, mcpServers: servers }) }];
}

// ---- Codex's settings, line by line --------------------------------------------
//
// Catervas carries no reader for TOML (settings-text.ts), so only lines that it wrote itself, or could have written, are
// touched: a key of one line, and a table from its heading to the next one.

/** A TOML text on one line. JSON's text is one, once the one character that TOML refuses and JSON does not is written out. */
const tomlText = (value: string): string => JSON.stringify(value).replaceAll("\u007f", "\\u007F");

const HEADING = /^\s*\[\[?[^\],]+\]\]?\s*(#.*)?$/;

/** Where the lines of a table begin and end, its heading left out, or null when it is not there. Null as a name is the part before every table. */
function tableRange(lines: string[], table: string | null): { from: number; to: number } | null {
  const start = table === null ? -1 : lines.findIndex((line) => line.trim() === `[${table}]`);
  if (table !== null && start === -1) return null;
  const next = lines.findIndex((line, index) => index > start && HEADING.test(line));
  return { from: start + 1, to: next === -1 ? lines.length : next };
}

function setTomlKey(lines: string[], table: string | null, key: string, value: string | null): void {
  const range = tableRange(lines, table);
  const line = `${key} = ${value}`;
  if (range === null) {
    if (value !== null) lines.push(`[${table}]`, line, "");
    return;
  }
  const at = lines.findIndex((each, index) => index >= range.from && index < range.to && new RegExp(`^\\s*${key}\\s*=`).test(each));
  // A value of several lines is somebody else's, and half of it would stay.
  if (at !== -1 && /("""|''')/.test(lines[at]!)) throw new ProfileProblem(`the setting ${key} in config.toml has a value of several lines.`);
  if (at === -1) {
    if (value !== null) lines.splice(range.from, 0, line);
  } else if (value === null) {
    lines.splice(at, 1);
    // A table that holds nothing any more goes with its last key.
    const left = tableRange(lines, table)!;
    if (table !== null && lines.slice(left.from, left.to).every((each) => each.trim() === "")) lines.splice(left.from - 1, left.to - left.from + 1);
  } else {
    lines[at] = line;
  }
}

const hasServer = (lines: string[], name: string): boolean => lines.some((line) => new RegExp(`^\\s*\\[\\s*mcp_servers\\s*\\.\\s*(["']?)${name}\\1\\s*[\\].]`).test(line));

/** Take a server's table away, with the tables inside it. Comments before the next heading stay. */
function dropServer(lines: string[], name: string): void {
  for (;;) {
    const start = lines.findIndex((line) => line.trim() === `[mcp_servers.${name}]` || line.trim().startsWith(`[mcp_servers.${name}.`));
    if (start === -1) return;
    let end = lines.findIndex((line, index) => index > start && HEADING.test(line));
    if (end === -1) end = lines.length;
    const comment = lines.findIndex((line, index) => index > start && index < end && line.trim().startsWith("#"));
    lines.splice(start, (comment === -1 ? end : comment) - start);
  }
}

function codexSettings(text: string | null, before: AgentProfile | null, profile: AgentProfile): string {
  const lines = (text ?? "").replace(/\r\n?/g, "\n").split("\n");
  while (lines.length > 0 && lines.at(-1)!.trim() === "") lines.pop();
  if (lines.length > 0) lines.push("");
  if (profile.role !== null) setTomlKey(lines, null, "developer_instructions", tomlText(profile.role));
  const { without } = profile;
  const changed = (each: AgentWithout) => without !== null && (without.includes(each) || before?.without?.includes(each) === true);
  if (changed("web")) setTomlKey(lines, null, "web_search", without!.includes("web") ? '"disabled"' : null);
  // The first table needs an empty line before it only to be read by a person.
  if (lines.at(-1) !== "") lines.push("");
  if (changed("subagents")) setTomlKey(lines, "agents", "enabled", without!.includes("subagents") ? "false" : null);
  setTomlKey(lines, "skills.bundled", "enabled", "false");
  const { out, put } = profile.connectors === null ? { out: [], put: [] } : serverChanges(before, profile.connectors, (name) => hasServer(lines, name));
  for (const each of out) dropServer(lines, each.name);
  if (lines.at(-1) !== "") lines.push("");
  for (const each of put) {
    lines.push(`[mcp_servers.${each.name}]`);
    if ("url" in each) lines.push(`url = ${tomlText(each.url)}`);
    else lines.push(`command = ${tomlText(each.command)}`, `args = [${each.args.map(tomlText).join(", ")}]`);
    lines.push("");
  }
  return lines.join("\n");
}

const ROLE_FILES = {
  "claude-code": {
    place: path.join(".claude", "agents", `${ROLE_NAME}.md`),
    head: `---\nname: ${ROLE_NAME}\ndescription: The role of this agent. It is the main agent, so never start it as a subagent.\n---\n`,
  },
  gemini: { place: path.join(".gemini", "config", "rules", `${ROLE_NAME}.md`), head: "---\ntrigger: always_on\n---\n" },
};

function roleFile(program: "claude-code" | "gemini", role: string | null): ProfileFile[] {
  const { place, head } = ROLE_FILES[program];
  return role === null ? [] : [{ place, text: `${head}\n${role}\n` }];
}

/** The role as the agent's files say it now, or null when they say none that can be read. */
export function roleOf(program: ProfileProgram, read: (place: string) => string | null): string | null {
  if (program === "codex") {
    const line = /^\s*developer_instructions\s*=\s*(".*")\s*$/m.exec(read(path.join(".codex", "config.toml")) ?? "")?.[1];
    try {
      return line === undefined ? null : (JSON.parse(line) as string);
    } catch {
      return null;
    }
  }
  const text = read(ROLE_FILES[program].place)?.replace(/^---\r?\n[\s\S]*?\r?\n---[ \t]*\r?\n/, "").trim();
  return text === undefined || text === "" ? null : text;
}

/**
 * The files that give an agent this profile, from what its files say now. `before` is the profile it has, whose parts
 * are taken out. What the person or the program put in the same files stays.
 */
export function profileFiles(program: ProfileProgram, profile: AgentProfile, before: AgentProfile | null, read: (place: string) => string | null): ProfileFile[] {
  if (program === "codex") {
    const place = path.join(".codex", "config.toml");
    return [{ place, text: codexSettings(read(place), before, profile) }];
  }
  if (program === "claude-code") {
    const settingsPlace = path.join(".claude", "settings.json");
    const denied = (each: AgentProfile | null) => (each?.without ?? []).flatMap((kind) => CLAUDE_TOOLS[kind]);
    const had = readJson(read(settingsPlace), settingsPlace);
    const settings = profile.without === null ? had : withDenied(had, denied(before), denied(profile));
    return [
      ...roleFile(program, profile.role),
      // Its role says how it writes, so Catervas's short reply style is not put over it.
      { place: settingsPlace, text: writeJson({ outputStyle: "default", ...settings, agent: ROLE_NAME, disableBundledSkills: true }) },
      ...serversFile(path.join(".claude", ".claude.json"), before, profile, read, (each) =>
        "url" in each ? { type: "http", url: each.url } : { type: "stdio", command: each.command, args: each.args },
      ),
    ];
  }
  const settingsPlace = path.join(".gemini", "antigravity-cli", "settings.json");
  const denied = (each: AgentProfile | null) => (each?.without ?? []).flatMap((kind) => GEMINI_ACTIONS[kind] ?? []);
  const had = readJson(read(settingsPlace), settingsPlace);
  return [
    ...roleFile(program, profile.role),
    { place: settingsPlace, text: writeJson({ modelProvider: "gemini", ...(profile.without === null ? had : withDenied(had, denied(before), denied(profile))) }) },
    ...serversFile(path.join(".gemini", "config", "mcp_config.json"), before, profile, read, (each) =>
      "url" in each ? { serverUrl: each.url } : { command: each.command, args: each.args },
    ),
  ];
}
