import type { HomeSkill, SkillCatalogEntry, SkillInfo } from "@catervas/daemon";

/** The heading for skills the owner wrote, or that Catervas has no ready-made entry for. */
export const MADE_BY_YOU = "Made by you";

/** The heading for skills in an agent's own home folder, which the agent or its program put there. */
export const MADE_BY_AGENT = "Its own";

/**
 * Whether one agent or workspace has a skill: its own copy ("on"), only
 * through its workspace ("workspace", which it cannot switch off itself), one
 * in its own home folder ("made", which is always on), or not at all ("off").
 */
export type SkillState = "on" | "workspace" | "made" | "off";

/** The name a skill gets from what a person wrote: small letters, digits and dashes, which is all a name can hold. */
export function skillNameFrom(words: string): string {
  return words
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-/, "")
    .slice(0, 64)
    .replace(/-$/, "");
}

/** One card in an agent's skill library. */
export interface LibrarySkill {
  name: string;
  title: string;
  category: string;
  /** What it does, in words for the person. */
  description: string;
  /** For a ready-made skill, its author's words to the agent, which a search finds too. */
  toAgent?: string;
  license?: string;
  source?: string;
  state: SkillState;
  /** True when it ships with Catervas, so switching it on may first put it on the shelf. */
  readyMade: boolean;
  /**
   * True when switching it off would throw away the last copy: it is neither
   * ready-made nor on the shelf, so it could not be switched on again.
   */
  lastCopy: boolean;
}

/**
 * Every skill one agent or workspace could have, under its heading, with
 * whether it has it. The ready-made skills come first, in the order Catervas lists
 * them, which is also the order of their headings; skills the owner wrote come
 * last, under "Made by you". A skill the holder has a copy of but that is no
 * longer on the shelf is still listed, because the holder keeps its copy.
 */
export function skillLibrary({
  catalog,
  shelf,
  own,
  inherited = [],
  made = [],
}: {
  catalog: SkillCatalogEntry[];
  shelf: SkillInfo[];
  /** The holder's own skills, by name. */
  own: string[];
  /** The skills it has through its workspace, by name. */
  inherited?: string[];
  /** The skills in its own home folder. Its program uses these in place of any other of the same name. */
  made?: HomeSkill[];
}): LibrarySkill[] {
  const stateOf = (name: string): SkillState =>
    own.includes(name) ? "on" : inherited.includes(name) ? "workspace" : "off";
  const listed = new Set<string>();
  const library: LibrarySkill[] = [];
  for (const skill of made) {
    listed.add(skill.name);
    library.push({
      name: skill.name,
      title: skill.name,
      category: MADE_BY_AGENT,
      description: skill.description,
      state: "made",
      readyMade: false,
      lastCopy: !skill.onShelf || skill.changed,
    });
  }
  for (const entry of catalog) {
    if (listed.has(entry.name)) continue;
    listed.add(entry.name);
    library.push({
      name: entry.name,
      title: entry.title,
      category: entry.category,
      description: entry.about,
      toAgent: entry.description,
      license: entry.license,
      source: entry.source,
      state: stateOf(entry.name),
      readyMade: true,
      lastCopy: false,
    });
  }
  const described = new Map(shelf.map((skill) => [skill.name, skill.description]));
  const others = [...shelf.map((skill) => skill.name), ...own, ...inherited]
    .filter((name) => !listed.has(name))
    .filter((name, index, all) => all.indexOf(name) === index)
    .sort();
  for (const name of others) {
    library.push({
      name,
      title: name,
      category: MADE_BY_YOU,
      description: described.get(name) ?? "",
      state: stateOf(name),
      readyMade: false,
      lastCopy: own.includes(name) && !described.has(name),
    });
  }
  return library;
}
