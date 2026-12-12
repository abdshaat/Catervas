import type { SkillCatalogEntry, SkillInfo } from "@catervas/daemon";

/** The heading for skills the owner wrote, or that Catervas has no ready-made entry for. */
export const MADE_BY_YOU = "Made by you";

/**
 * Whether one agent or workspace has a skill: its own copy ("on"), only
 * through its workspace ("workspace", which it cannot switch off itself), or
 * not at all ("off").
 */
export type SkillState = "on" | "workspace" | "off";

/** One card in an agent's skill library. */
export interface LibrarySkill {
  name: string;
  title: string;
  category: string;
  description: string;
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
 * Skills that Catervas gives by itself and that are in no catalogue: the skill catervas-guide, which every agent on
 * Cato gets. They show by their own title and words, as ready-made skills, never as skills the person wrote.
 */
const CATERVAS_OWN_SKILLS: Record<string, { title: string; category: string; description: string }> = {
  "catervas-guide": {
    title: "Catervas guide",
    category: "Planning and working with agents",
    description: "Catervas gives it to Cato: which of Catervas's own tools fits which request.",
  },
};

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
}: {
  catalog: SkillCatalogEntry[];
  shelf: SkillInfo[];
  /** The holder's own skills, by name. */
  own: string[];
  /** The skills it has through its workspace, by name. */
  inherited?: string[];
}): LibrarySkill[] {
  const stateOf = (name: string): SkillState =>
    own.includes(name) ? "on" : inherited.includes(name) ? "workspace" : "off";
  const listed = new Set<string>();
  const library: LibrarySkill[] = [];
  for (const entry of catalog) {
    listed.add(entry.name);
    library.push({
      name: entry.name,
      title: entry.title,
      category: entry.category,
      description: entry.description,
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
    const catervas = CATERVAS_OWN_SKILLS[name];
    if (catervas) {
      // Catervas gives it once, so a person who switches it off does not get it back: that is its last copy.
      library.push({ name, ...catervas, state: stateOf(name), readyMade: true, lastCopy: stateOf(name) === "on" });
      continue;
    }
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
