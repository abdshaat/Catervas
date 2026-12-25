import fs from "node:fs";
import { fileURLToPath } from "node:url";

/** A ready-made skill that ships with Catervas, copied from an openly licensed collection. */
export interface SkillCatalogEntry {
  name: string;
  title: string;
  /** The shelf heading it is listed under. */
  category: string;
  /** When an agent should use it, in its author's words. */
  description: string;
  /** The licence it was published under. Its licence file is inside the skill's folder. */
  license: string;
  /** The exact version it was copied from. */
  source: string;
}

/**
 * The folder inside Catervas that holds the ready-made skills and their list.
 */
export function skillCatalogDir(): string {
  return fileURLToPath(new URL("../assets/skill-catalog", import.meta.url));
}

let skillCatalog: SkillCatalogEntry[] | null = null;

/** The ready-made skills, as written by scripts/vendor-skills.mjs. */
export function skillCatalogEntries(): SkillCatalogEntry[] {
  skillCatalog ??= JSON.parse(
    fs.readFileSync(`${skillCatalogDir()}/catalog.json`, "utf8"),
  ) as SkillCatalogEntry[];
  return skillCatalog;
}
