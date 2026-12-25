import fs from "node:fs";
import path from "node:path";

/** A connector that is a program on the computer, which the agent added to its harness itself. */
export interface OwnProgram {
  name: string;
  command: string;
  args: string[];
  env: Record<string, string>;
}

function read(file: string): any {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) ?? {};
  } catch {
    return {};
  }
}

const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every((each) => typeof each === "string");

/** Fill in `${NAME}` and `${NAME:-instead}`, as Claude Code does. Null when a name has no value. */
function filled(text: string, env: Record<string, string>): string | null {
  let missing = false;
  const out = text.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g, (_, name: string, instead?: string) => {
    const value = env[name] ?? instead;
    if (value === undefined) missing = true;
    return value ?? "";
  });
  return missing ? null : out;
}

/**
 * The programs that a Claude Code agent added with `claude mcp add --scope user`, read from its settings file. Claude
 * Code starts each one anew for every thread. Given with a thread under the same name, it uses the given one in place
 * of its own (checked with Claude Code 2.1.354 on 25 December 2026). Whatever is not plain stays with Claude Code: a
 * setting that this does not know, a name without a value, and a name that the project folder uses or switches off.
 */
export function claudePrograms(env: Record<string, string>, cwd: string, taken: string[]): OwnProgram[] {
  const folder = env.CLAUDE_CONFIG_DIR ?? env.HOME;
  if (!folder) return [];
  const settings = read(path.join(folder, ".claude.json"));
  const project = settings.projects?.[cwd] ?? {};
  const off = strings(project.disabledMcpServers) ? project.disabledMcpServers : [];
  const others = new Set([...taken, ...off, ...Object.keys(project.mcpServers ?? {}), ...Object.keys(read(path.join(cwd, ".mcp.json")).mcpServers ?? {})]);
  return Object.entries<any>(settings.mcpServers ?? {}).flatMap(([name, server]) => {
    const { type = "stdio", command, args = [], env: own = {}, ...more } = server ?? {};
    if (others.has(name) || type !== "stdio" || typeof command !== "string" || !strings(args) || Object.keys(more).length > 0) return [];
    if (typeof own !== "object" || own === null || !strings(Object.values(own))) return [];
    const [run, ...rest] = [command, ...args].map((each) => filled(each, env));
    const values = Object.entries<string>(own).map(([key, value]) => [key, filled(value, env)] as const);
    if (!run || rest.includes(null) || values.some(([, value]) => value === null)) return [];
    return [{ name, command: run, args: rest as string[], env: Object.fromEntries(values) as Record<string, string> }];
  });
}

/** The time that Codex gets to learn the tools of the agent's own connectors from the first thread after a start. */
const CODEX_LEARNS_MS = 3_000;

/**
 * For how long the first Codex thread after a start opens alone (see `inTurn` in the adapters' acp.ts): not at all
 * when the agent added no connectors with `codex mcp add`, and the project folder names none.
 */
export function codexFirstAlone(env: Record<string, string>, cwd: string): number {
  const folders = [env.CODEX_HOME ?? path.join(env.HOME ?? cwd, ".codex"), path.join(cwd, ".codex")];
  const named = folders.some((folder) => {
    try {
      return /^[^\S\r\n\u2028\u2029]*(\[\s*)?["']?mcp_servers["']?\s*[.=\]]/m.test(fs.readFileSync(path.join(folder, "config.toml"), "utf8"));
    } catch {
      return false;
    }
  });
  return named ? CODEX_LEARNS_MS : 0;
}
