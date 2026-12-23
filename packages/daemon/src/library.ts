import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { ConnectorConfig } from "@catervas/core";
import { shelfConnector, skillCatalogDir, skillCatalogEntries } from "./catalog.js";
import { CatervasError } from "./errors.js";
import { newId } from "./names.js";
import type { Store } from "./store.js";
import { WHITEBOARD_LEFT_CONNECTOR, WORKSPACE_CONNECTOR } from "./workspace-mcp.js";
import { JOBS_CONNECTOR } from "./job-runs.js";

export interface LibraryConnector {
  id: string;
  config: ConnectorConfig;
}

export interface SkillInfo {
  name: string;
  description: string;
}

export const SkillInput = z.object({
  name: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/, "Use lowercase letters, digits and dashes."),
  description: z.string().max(1024).refine((text) => text.trim() !== "", "Write what the skill is for."),
  /** The instructions themselves, in Markdown. */
  body: z.string().refine((text) => text.trim() !== "", "Write the skill's instructions."),
});

/** A name of a key the connector needs: an environment variable or a header. */
const KEY_NAME = /^[A-Za-z_][A-Za-z0-9_-]*$/;

/**
 * Refuses a connector a person adds by hand when its address is not a web
 * address, or when the names of the keys it needs are malformed or repeated.
 */
export function connectorProblem(config: ConnectorConfig): void {
  if (config.kind === "http") {
    let protocol = "";
    try {
      protocol = new URL(config.url).protocol;
    } catch {
      // The schema has already checked that it is an address.
    }
    if (protocol !== "http:" && protocol !== "https:") {
      throw new CatervasError(400, "The connector's address must start with http:// or https://.");
    }
  }
  const seen = new Set<string>();
  for (const name of config.secrets) {
    if (!KEY_NAME.test(name)) {
      throw new CatervasError(
        400,
        `"${name}" cannot be the name of a key. Use letters, digits, underscores and dashes, starting with a letter.`,
      );
    }
    if (seen.has(name)) throw new CatervasError(400, `The key "${name}" is listed twice.`);
    seen.add(name);
  }
}
export type SkillInput = z.infer<typeof SkillInput>;

/**
 * The description from the top of a SKILL.md file. Authors write it on one
 * line, in quotes, or folded over several indented lines; all three are read.
 */
export function skillDescription(text: string): string {
  const lines = (/^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? text).split(/\r?\n/);
  const at = lines.findIndex((line) => line.startsWith("description:"));
  if (at < 0) return "";
  let value = lines[at]!.slice("description:".length).trim();
  if (value === "" || /^[>|][+-]?$/.test(value)) {
    const rest: string[] = [];
    for (const line of lines.slice(at + 1)) {
      if (/^\S/.test(line)) break;
      rest.push(line.trim());
    }
    value = rest.join(" ");
  }
  const quoted = /^(["'])([\s\S]*)\1$/.exec(value);
  if (quoted) {
    value = quoted[1] === '"' ? quoted[2]!.replace(/\\"/g, '"') : quoted[2]!.replace(/''/g, "'");
  }
  return value.replace(/\s+/g, " ").trim();
}

/** Marks a skill folder that Catervas put into a harness's skills folder, so it can be taken out again. */
const MARKER = ".catervas-skill";

/**
 * The shared shelf of connectors and skills. An agent never uses these
 * directly: attaching one gives the agent its own copy, which can then change
 * without affecting any other agent.
 */
export class Library {
  private readonly skillsRoot: string;

  constructor(
    private readonly store: Store,
    catervasHome: string,
  ) {
    this.skillsRoot = path.join(catervasHome, "library", "skills");
  }

  /** The shelf, each connector as it is given to an agent or a workspace from now on. */
  listConnectors(): LibraryConnector[] {
    return this.store.listConnectors().map(({ id, config }) => ({ id, config: shelfConnector(config) }));
  }

  /**
   * The shelf as it was saved, for jobs. A job reads its connectors from the shelf at each run and cannot hold a
   * browser sign-in, so a job that uses a replaced program with a key goes on with that program.
   */
  savedConnectors(): LibraryConnector[] {
    return this.store.listConnectors();
  }

  addConnector(config: ConnectorConfig): LibraryConnector {
    if (config.name === WORKSPACE_CONNECTOR) {
      throw new CatervasError(
        409,
        `The name "${WORKSPACE_CONNECTOR}" is kept for the connector that reaches a workspace's pages, board and jobs. Choose another name.`,
      );
    }
    if (config.name === JOBS_CONNECTOR) {
      throw new CatervasError(409, `The name "${JOBS_CONNECTOR}" is kept for the connector through which an agent reports a step of a job. Choose another name.`);
    }
    // Whiteboards left Catervas, but their connector's old name stays kept, so that a skill or job that still names
    // it never reaches a person's own connector by mistake.
    if (config.name === WHITEBOARD_LEFT_CONNECTOR) {
      throw new CatervasError(409, `The name "${WHITEBOARD_LEFT_CONNECTOR}" is kept by Catervas. Choose another name.`);
    }
    if (this.listConnectors().some((connector) => connector.config.name === config.name)) {
      throw new CatervasError(409, `A connector named "${config.name}" already exists.`);
    }
    connectorProblem(config);
    const connector = { id: newId("con"), config };
    this.store.insertConnector(connector);
    return connector;
  }

  connector(id: string): LibraryConnector {
    const connector = this.listConnectors().find((candidate) => candidate.id === id);
    if (!connector) throw new CatervasError(404, "There is no connector with that id.");
    return connector;
  }

  removeConnector(id: string): void {
    this.connector(id);
    this.store.deleteConnector(id);
  }

  listSkills(): SkillInfo[] {
    let names: string[] = [];
    try {
      names = fs.readdirSync(this.skillsRoot).sort();
    } catch {
      return [];
    }
    const skills: SkillInfo[] = [];
    for (const name of names) {
      const file = path.join(this.skillsRoot, name, "SKILL.md");
      if (!fs.existsSync(file)) continue;
      skills.push({ name, description: skillDescription(fs.readFileSync(file, "utf8")) });
    }
    return skills;
  }

  addSkill(input: SkillInput): SkillInfo {
    const dir = path.join(this.skillsRoot, input.name);
    if (fs.existsSync(dir)) throw new CatervasError(409, `A skill named "${input.name}" already exists.`);
    fs.mkdirSync(dir, { recursive: true });
    const description = input.description.replace(/\s+/g, " ").trim();
    fs.writeFileSync(
      path.join(dir, "SKILL.md"),
      `---\nname: ${input.name}\ndescription: ${description}\n---\n\n${input.body.trim()}\n`,
    );
    return { name: input.name, description };
  }

  /** Put one of the ready-made skills that ship with Catervas on the shelf, with its licence file. */
  addCatalogSkill(name: string): SkillInfo {
    const entry = skillCatalogEntries().find((candidate) => candidate.name === name);
    if (!entry) throw new CatervasError(404, `There is no ready-made skill named "${name}".`);
    const dir = path.join(this.skillsRoot, entry.name);
    if (fs.existsSync(dir)) throw new CatervasError(409, `A skill named "${entry.name}" already exists.`);
    fs.mkdirSync(this.skillsRoot, { recursive: true });
    fs.cpSync(path.join(skillCatalogDir(), "skills", entry.name), dir, { recursive: true });
    return { name: entry.name, description: entry.description };
  }

  removeSkill(name: string): void {
    this.skillDir(name);
    fs.rmSync(path.join(this.skillsRoot, name), { recursive: true, force: true });
  }

  /** Give an agent its own copy of one of the ready-made skills, straight from the catalogue, leaving the shelf as it is. */
  copyCatalogSkill(name: string, destination: string): void {
    if (!skillCatalogEntries().some((candidate) => candidate.name === name)) {
      throw new CatervasError(404, `There is no ready-made skill named "${name}".`);
    }
    fs.rmSync(destination, { recursive: true, force: true });
    fs.cpSync(path.join(skillCatalogDir(), "skills", name), destination, { recursive: true });
  }

  /** Whether a folder holds exactly one of the ready-made skills as the catalogue has it, file for file. */
  sameAsCatalog(name: string, dir: string): boolean {
    if (!skillCatalogEntries().some((candidate) => candidate.name === name)) return false;
    const listing = (root: string): string[] =>
      fs.existsSync(root) ? (fs.readdirSync(root, { recursive: true, withFileTypes: true }) as fs.Dirent[])
        .filter((entry) => entry.isFile())
        .map((entry) => path.relative(root, path.join(entry.parentPath, entry.name)))
        .sort() : [];
    const original = path.join(skillCatalogDir(), "skills", name);
    const ours = listing(dir);
    const theirs = listing(original);
    return (
      ours.length === theirs.length &&
      ours.every((file, index) => file === theirs[index] && fs.readFileSync(path.join(dir, file)).equals(fs.readFileSync(path.join(original, file))))
    );
  }

  /** Give an agent its own copy of a skill. */
  copySkill(name: string, destination: string): void {
    fs.rmSync(destination, { recursive: true, force: true });
    fs.cpSync(this.skillDir(name), destination, { recursive: true });
  }

  private skillDir(name: string): string {
    const dir = path.join(this.skillsRoot, path.basename(name));
    if (!fs.existsSync(path.join(dir, "SKILL.md"))) {
      throw new CatervasError(404, `There is no skill named "${name}".`);
    }
    return dir;
  }
}

/**
 * Make a harness's skills folder hold exactly the skills the agent can use:
 * its own, and those of its group. Each is named with the folder its copy is
 * kept in. Skills the harness or the user put there by other means are left alone.
 */
export function syncSkills(skills: { name: string; dir: string }[], harnessSkillsDir: string): void {
  fs.mkdirSync(harnessSkillsDir, { recursive: true });
  for (const entry of fs.readdirSync(harnessSkillsDir)) {
    const dir = path.join(harnessSkillsDir, entry);
    if (fs.existsSync(path.join(dir, MARKER))) fs.rmSync(dir, { recursive: true, force: true });
  }
  for (const { name, dir } of skills) {
    const source = path.join(dir, name);
    if (!fs.existsSync(source)) continue;
    const destination = path.join(harnessSkillsDir, name);
    fs.rmSync(destination, { recursive: true, force: true });
    fs.cpSync(source, destination, { recursive: true });
    fs.writeFileSync(path.join(destination, MARKER), "");
  }
}
