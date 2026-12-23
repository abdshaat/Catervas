import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { ConnectorConfig } from "@catervas/core";
import { shelfConnector, skillCatalogDir, skillCatalogEntries } from "./catalog.js";
import { CatervasError } from "./errors.js";
import { newId } from "./names.js";
import { SKILL_NAME, SKILL_TEXT, copySkill, readSkill, sameSkill, skillInstructions, type SkillContents } from "./skill-files.js";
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
  /** The agent that made it, for a skill that came to the shelf from an agent. */
  by?: { id: string; name: string };
}

export const SkillInput = z.object({
  name: z.string().regex(SKILL_NAME, "Use lowercase letters, digits and dashes."),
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

/** The name at the top of a SKILL.md file, or null when it gives none that a skill's folder can have. */
export function skillName(text: string): string | null {
  const name = /^name:[ \t]*(["']?)([^"'\r\n]*)\1[ \t]*$/m.exec(/^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? "")?.[2]?.trim();
  return name !== undefined && SKILL_NAME.test(name) ? name : null;
}

/** Marks a skill folder that Catervas put into a harness's skills folder, so it can be taken out again. */
export const MARKER = ".catervas-skill";

/**
 * The shared shelf of connectors and skills. An agent never uses these
 * directly: attaching one gives the agent its own copy, which can then change
 * without affecting any other agent.
 */
export class Library {
  private readonly skillsRoot: string;
  /** Which agent made each skill that came from one, beside the skills, so that a copy given away does not carry it. */
  private readonly makersFile: string;

  constructor(
    private readonly store: Store,
    catervasHome: string,
  ) {
    this.skillsRoot = path.join(catervasHome, "library", "skills");
    this.makersFile = path.join(catervasHome, "library", "skill-makers.json");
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
    const makers = this.makers();
    const skills: SkillInfo[] = [];
    for (const name of names) {
      const file = path.join(this.skillsRoot, name, "SKILL.md");
      if (name.startsWith(".") || !fs.existsSync(file)) continue;
      skills.push({ name, description: skillDescription(fs.readFileSync(file, "utf8")), ...(makers[name] && { by: makers[name] }) });
    }
    return skills;
  }

  private makers(): Record<string, { id: string; name: string }> {
    try {
      return JSON.parse(fs.readFileSync(this.makersFile, "utf8")) as Record<string, { id: string; name: string }>;
    } catch {
      return {};
    }
  }

  private setMaker(name: string, by: { id: string; name: string } | null): void {
    const { [name]: before, ...makers } = this.makers();
    if (!by && !before) return;
    fs.writeFileSync(this.makersFile, `${JSON.stringify({ ...makers, ...(by && { [name]: by }) }, null, 2)}\n`);
  }

  /** A skill of the shelf as its card shows it. */
  readSkill(name: string, file?: string): SkillContents {
    const dir = this.skillDir(name);
    return readSkill(dir, { name, description: skillDescription(skillInstructions(dir) ?? "") }, file);
  }

  /** A ready-made skill as its card shows it, before anyone has it. */
  readCatalogSkill(name: string, file?: string): SkillContents {
    const entry = skillCatalogEntries().find((candidate) => candidate.name === name);
    if (!entry) throw new CatervasError(404, `There is no ready-made skill named "${name}".`);
    return readSkill(path.join(skillCatalogDir(), "skills", entry.name), { name, description: entry.description }, file);
  }

  /**
   * How a skill of an agent stands to the shelf: on it already, on it but changed by the agent since, or why it
   * cannot go there. The shelf keeps one skill for each name, and a ready-made skill's name stays that skill's,
   * because an agent is given the shelf's copy in place of the ready-made one.
   */
  standing(name: string, dir: string, agentId: string): { onShelf: boolean; changed: boolean; cannot: string | null } {
    const no = (cannot: string) => ({ onShelf: false, changed: false, cannot });
    if (!SKILL_NAME.test(name)) return no("Its folder's name can hold only lowercase letters, digits and dashes.");
    if (skillCatalogEntries().some((entry) => entry.name === name)) return no(`Catervas has a ready-made skill named "${name}". Give this one another name first.`);
    const shelved = path.join(this.skillsRoot, name);
    if (!fs.existsSync(shelved)) return { onShelf: false, changed: false, cannot: null };
    const same = sameSkill(dir, shelved);
    if (!same && this.makers()[name]?.id !== agentId) return no(`Catervas Skills & Connectors already has another skill named "${name}".`);
    return { onShelf: true, changed: !same, cannot: null };
  }

  /**
   * Put a skill that an agent has on the shelf, with all its files, and keep which agent made it. What is there stays
   * unless `replace` is given, and then only when it came from the same agent. It is given to nobody.
   */
  addSkillFrom(dir: string, name: string, by: { id: string; name: string }, replace = false): SkillInfo {
    const description = skillDescription(skillInstructions(dir) ?? "");
    if (description === "") throw new CatervasError(400, `The skill "${name}" has no description at the top of its ${SKILL_TEXT}. An agent reads it to decide when to use the skill.`);
    const { onShelf, changed, cannot } = this.standing(name, dir, by.id);
    if (cannot) throw new CatervasError(409, cannot);
    if (onShelf && !(replace && changed)) throw new CatervasError(409, `Catervas Skills & Connectors already has the skill "${name}".`);
    fs.mkdirSync(this.skillsRoot, { recursive: true });
    // Copied beside its place first, so that the shelf never holds half a skill.
    const target = path.join(this.skillsRoot, name);
    const arriving = fs.mkdtempSync(path.join(this.skillsRoot, ".arriving-"));
    try {
      copySkill(dir, path.join(arriving, "new"));
      if (onShelf) fs.renameSync(target, path.join(arriving, "old"));
      fs.renameSync(path.join(arriving, "new"), target);
    } finally {
      fs.rmSync(arriving, { recursive: true, force: true });
    }
    this.setMaker(name, by);
    return { name, description, by };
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
    this.setMaker(name, null);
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
 * kept in. Skills the harness, the agent or the user put there by other means are left alone, also when Catervas has
 * one of the same name to give: the agent's own is the one it uses, and its files may be nowhere else.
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
    if (fs.lstatSync(destination, { throwIfNoEntry: false })) continue;
    fs.cpSync(source, destination, { recursive: true });
    fs.writeFileSync(path.join(destination, MARKER), "");
  }
}
