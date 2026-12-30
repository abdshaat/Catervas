import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { UnsafePlace, agentFolderMark, agentPlace, copyToAgentFolder, listAgentFolder, makeAgentFolder, removeAgentPlace, writeAgentFile } from "@catervas/core/agent-files";
import { skillCatalogDir, skillCatalogEntries } from "./catalog.js";
import { CatervasError } from "./errors.js";
import { SKILL_NAME, SKILL_TEXT, copySkill, readSkill, sameSkill, skillInstructions, type SkillContents, type SkillFolder } from "./skill-files.js";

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
 * The shared shelf of skills. An agent never uses these
 * directly: attaching one gives the agent its own copy, which can then change
 * without affecting any other agent.
 */
export class Library {
  private readonly skillsRoot: string;
  /**
   * Which agent made each skill that came from one, beside the skills, so that a copy given away does not carry it.
   * `shared` says that the person put it on the shelf, and not the agent by itself.
   */
  private readonly makersFile: string;

  constructor(catervasHome: string) {
    this.skillsRoot = path.join(catervasHome, "library", "skills");
    this.makersFile = path.join(catervasHome, "library", "skill-makers.json");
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
      skills.push({ name, description: skillDescription(fs.readFileSync(file, "utf8")), ...(makers[name] && { by: { id: makers[name].id, name: makers[name].name } }) });
    }
    return skills;
  }

  /**
   * The skills that the agents of one workspace are shown: those that the person put on the shelf, and those that these
   * agents made. An agent of another workspace may have written private things in a skill it put there by itself.
   */
  shownTo(agentIds: string[]): string[] {
    const makers = this.makers();
    return this.listSkills()
      .map((skill) => skill.name)
      .filter((name) => !makers[name] || makers[name].shared === true || agentIds.includes(makers[name].id));
  }

  private makers(): Record<string, { id: string; name: string; shared?: boolean }> {
    try {
      return JSON.parse(fs.readFileSync(this.makersFile, "utf8")) as Record<string, { id: string; name: string; shared?: boolean }>;
    } catch {
      return {};
    }
  }

  private setMaker(name: string, by: { id: string; name: string; shared?: boolean } | null): void {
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
  standing(name: string, dir: SkillFolder, agentId: string): { onShelf: boolean; changed: boolean; cannot: string | null } {
    const no = (cannot: string) => ({ onShelf: false, changed: false, cannot });
    if (!SKILL_NAME.test(name)) return no("Its folder's name can hold only lowercase letters, digits and dashes.");
    if (skillCatalogEntries().some((entry) => entry.name === name)) return no(`Catervas has a ready-made skill named "${name}". Give this one another name first.`);
    const shelved = path.join(this.skillsRoot, name);
    if (!fs.existsSync(shelved)) return { onShelf: false, changed: false, cannot: null };
    const same = sameSkill(dir, shelved);
    if (!same && this.makers()[name]?.id !== agentId) return no(`Catervas Skills already has another skill named "${name}".`);
    return { onShelf: true, changed: !same, cannot: null };
  }

  /**
   * Put a skill that an agent has on the shelf, with all its files, and keep which agent made it. What is there stays
   * unless `replace` is given, and then only when it came from the same agent. It is given to nobody. `shared` says
   * that the person puts it there, so that the agents of every workspace are shown it.
   */
  addSkillFrom(dir: SkillFolder, name: string, by: { id: string; name: string }, replace = false, shared = false): SkillInfo {
    const description = skillDescription(skillInstructions(dir) ?? "");
    if (description === "") throw new CatervasError(400, `The skill "${name}" has no description at the top of its ${SKILL_TEXT}. An agent reads it to decide when to use the skill.`);
    const { onShelf, changed, cannot } = this.standing(name, dir, by.id);
    if (cannot) throw new CatervasError(409, cannot);
    if (onShelf && !(replace && changed)) throw new CatervasError(409, `Catervas Skills already has the skill "${name}".`);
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
    this.setMaker(name, { ...by, ...(shared && { shared }) });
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

  /** The same into a folder that the agent can change, `root`, such as its project folder. */
  lendSkill(name: string, root: string, place: string): void {
    const from = this.skillDir(name);
    removeAgentPlace(root, place);
    copyToAgentFolder(from, root, place);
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
 * The folder is in the agent's home folder, `home`, which the agent can change. One that leads out of there is left
 * alone, and the agent starts without the skills.
 *
 * A skill whose folder and copy are both as they were after the last copying stays as it is, because copying every file
 * holds up everybody's work. `record` is the file that says how they were, outside the agent's reach. Without it, or when
 * it is of no use, everything is copied.
 */
export function syncSkills(skills: { name: string; dir: string }[], harnessSkillsDir: string, home: string, record?: string): void {
  try {
    makeAgentFolder(home, harnessSkillsDir);
  } catch (error) {
    if (!(error instanceof UnsafePlace)) throw error;
    console.error(`Catervas gave no skills to an agent: ${error.message}`);
    return;
  }
  const before = record === undefined ? {} : readCopies(record);
  const after: Record<string, SkillCopy> = {};
  if (record !== undefined) {
    for (const { name, dir } of skills) {
      const was = Object.hasOwn(before, name) ? before[name] : undefined;
      if (was && was.from === markOf(path.join(dir, name)) && was.to === markOf(home, path.join(harnessSkillsDir, name))) after[name] = was;
    }
  }
  for (const entry of listAgentFolder(home, harnessSkillsDir)) {
    if (Object.hasOwn(after, entry.name)) continue;
    const dir = path.join(harnessSkillsDir, entry.name);
    // What Catervas put there is a folder. A link is of the agent or the person, and can lead anywhere.
    if (entry.isDirectory() && agentPlace(home, path.join(dir, MARKER))) removeAgentPlace(home, dir);
  }
  for (const { name, dir } of skills) {
    if (Object.hasOwn(after, name)) continue;
    const copy = copySkillTo(path.join(dir, name), path.join(harnessSkillsDir, name), home);
    if (copy) after[name] = copy;
  }
  if (record !== undefined && JSON.stringify(after) !== JSON.stringify(before)) noteCopies(record, after);
}

/**
 * The same for an agent that runs, whose program reads the folder again by itself. A skill that did not change on
 * Catervas's side stays as the agent has it. While the agent works, only new skills come: one that left, or that
 * another takes the place of, stays until the work ends, because the work possibly uses its files.
 *
 * Says what came of it: "done", "later" when something waits for the end of the work, or "refused" when the folder
 * leads out of the agent's home folder.
 */
export function syncSkillsLive(skills: { name: string; dir: string }[], harnessSkillsDir: string, home: string, record: string, works: boolean): "done" | "later" | "refused" {
  try {
    makeAgentFolder(home, harnessSkillsDir);
  } catch (error) {
    if (!(error instanceof UnsafePlace)) throw error;
    return "refused";
  }
  const before = readCopies(record);
  const after: Record<string, SkillCopy> = {};
  const was = (name: string) => (Object.hasOwn(before, name) ? before[name] : undefined);
  const stay = new Set(skills.filter(({ name, dir }) => was(name) !== undefined && was(name)!.from === markOf(path.join(dir, name))).map(({ name }) => name));
  let later = false;
  for (const entry of listAgentFolder(home, harnessSkillsDir)) {
    const dir = path.join(harnessSkillsDir, entry.name);
    if (!entry.isDirectory() || !agentPlace(home, path.join(dir, MARKER))) continue;
    if (!stay.has(entry.name)) {
      if (!works) {
        removeAgentPlace(home, dir);
        continue;
      }
      later = true;
    }
    const copy = was(entry.name);
    if (copy) after[entry.name] = copy;
  }
  for (const { name, dir } of skills) {
    const copy = copySkillTo(path.join(dir, name), path.join(harnessSkillsDir, name), home);
    if (copy) after[name] = copy;
  }
  if (JSON.stringify(after) !== JSON.stringify(before)) noteCopies(record, after);
  return later ? "later" : "done";
}

/** Copy one skill into the agent's folder, unless something of that name is there. Says how both were, where it is known. */
function copySkillTo(source: string, destination: string, home: string): SkillCopy | null {
  if (!fs.existsSync(source) || agentPlace(home, destination)) return null;
  // Read before the copying, so that a change to the skill meanwhile is seen at the next start.
  const from = markOf(source);
  // First, so that a copying that is cut off leaves a folder that is known as Catervas's own, and is made anew.
  writeAgentFile(home, path.join(destination, MARKER), "");
  copyToAgentFolder(source, home, destination);
  const to = markOf(home, destination);
  return from !== null && to !== null ? { from, to } : null;
}

/** Note how the copies of an agent's skills are. */
function noteCopies(record: string, copies: Record<string, SkillCopy>): void {
  try {
    fs.mkdirSync(path.dirname(record), { recursive: true, mode: 0o700 });
    fs.writeFileSync(record, JSON.stringify(copies), { mode: 0o600 });
  } catch (error) {
    // The skills are there. The next start copies them again.
    console.error(`Catervas could not note which skills an agent has: ${(error as Error).message}`);
  }
}

/** How a skill's folder and the agent's copy of it were when it was copied. */
interface SkillCopy {
  from: string;
  to: string;
}

/** What was noted of the copies of an agent's skills. Nothing when there is no note, or one that cannot be read. */
function readCopies(record: string): Record<string, SkillCopy> {
  try {
    const noted = JSON.parse(fs.readFileSync(record, "utf8")) as unknown;
    return typeof noted === "object" && noted !== null ? (noted as Record<string, SkillCopy>) : {};
  } catch {
    return {};
  }
}

/** The mark of a folder, or null for one that is not there or that leads elsewhere, which is then copied. */
function markOf(root: string, place = root): string | null {
  try {
    return agentFolderMark(root, place);
  } catch {
    return null;
  }
}
