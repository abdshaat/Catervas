import { CATALOG, type CatalogEntry, type SkillCatalogEntry } from "../../daemon/src/catalog.js";
import { CatervasError } from "../../daemon/src/errors.js";
import { ECOSYSTEMS, type Ecosystem, type EcosystemOffer } from "../../daemon/src/ecosystems.js";
import SKILLS from "../../daemon/assets/skill-catalog/catalog.json";
import type { JobShelf } from "../../daemon/src/job-book.js";
import type { CloudConnector } from "./agent-connections.js";

/**
 * Ecosystems for agents in the cloud: the same ready-made bundles of connectors and skills as on a person's own
 * computer, given as far as an agent in the cloud can use them.
 *
 * A connector from the library becomes one of the cloud's own kinds (`src/agent-connections.ts`): a service on the
 * internet becomes a web connector, signed in from the agent's Connectors tab, or used as it is when it needs no
 * sign-in; a program that needs no key and runs with npx becomes a program inside the agent's container. What an
 * agent in the cloud cannot run yet is named with why, in words for the person, and never given.
 *
 * A skill is given by name: the agent's computer has every ready-made skill in its image, and copies those the
 * agent has into its own skills folder each time it starts (`container/box.mjs`).
 */

/** The ready-made skills, as the daemon lists them, for their names and descriptions on the screen. */
export const CLOUD_SKILL_CATALOG = SKILLS as SkillCatalogEntry[];

/** Programs that need a web browser on the agent's computer, which the cloud's image does not have yet. */
const NEEDS_A_BROWSER = new Set(["playwright", "chrome-devtools"]);

const NOT_YET = {
  key: "It needs a key. Add it by itself on the agent's Connectors tab, where its key is asked for.",
  header: "Its service takes a key with every call, which the cloud cannot add for this kind of connector yet.",
  browser: "It needs a web browser on the agent's computer, which agents in the cloud do not have yet.",
  program: "It is a program that agents' computers in the cloud cannot start yet.",
  skill: "This skill is not in the cloud's copy of the library yet.",
  google: "It signs in with Google, which agents in the cloud cannot do yet.",
  microsoft: "It signs in with Microsoft, which agents in the cloud cannot do yet.",
  slack: "It signs in with Slack, which agents in the cloud cannot do yet.",
};

/**
 * A library connector as an agent in the cloud has it, or why the cloud cannot give it yet.
 *
 * A program that needs keys is given only with them, typed by an Owner when adding that one connector: `keys` holds
 * a value for each name in the entry's `secrets`. It then runs inside the container with its keys beside it, where
 * the agent could read them, as for an agent in Docker; its view says so. Without `keys`, as when a whole ecosystem
 * is given in one step, such a connector is left out with the reason.
 */
export function cloudConnectorOf(entry: CatalogEntry, keys?: Record<string, string>): { connector: CloudConnector; env?: Record<string, string> } | { why: string } {
  const config = entry.connector;
  if (config.kind === "http") {
    // Google Search Console is answered by the workspace's object with the workspace's own sign-in (search-console.ts).
    if (config.google?.service === "search-console") return { connector: { name: config.name, kind: "web", url: config.url, workspace: true } };
    if (config.google) return { why: NOT_YET.google };
    if (config.microsoft) return { why: NOT_YET.microsoft };
    if (config.slack) return { why: NOT_YET.slack };
    // Fixed headers are not carried by the cloud's web connectors, which only add a sign-in.
    if (config.secrets.length > 0 || Object.keys(config.headers).length > 0) return { why: NOT_YET.header };
    return { connector: { name: config.name, kind: "web", url: config.url, ...(!config.signIn && { open: true }) } };
  }
  if (NEEDS_A_BROWSER.has(config.name)) return { why: NOT_YET.browser };
  if (config.command !== "npx" && config.command !== "uvx") return { why: NOT_YET.program };
  if (config.secrets.length > 0 && !keys) return { why: NOT_YET.key };
  const env: Record<string, string> = { ...config.env };
  for (const name of config.secrets) {
    const value = keys?.[name]?.trim() ?? "";
    if (value === "") throw new CatervasError(400, `${entry.title} needs ${config.secrets.join(" and ")}. Paste ${config.secrets.length === 1 ? "it" : "each of them"} and add it again.`);
    env[name] = value;
  }
  const envNames = Object.keys(env);
  return { connector: { name: config.name, kind: "inside", command: config.command, args: config.args, envNames }, ...(envNames.length > 0 && { env }) };
}

/** The library connectors an agent in the cloud cannot be given yet, each with why, in words for the person. */
export function cloudLibraryNotHere(): Record<string, string> {
  const notHere: Record<string, string> = {};
  for (const entry of CATALOG) {
    // A connector that only lacks its keys can be given: the person types them when adding it.
    const made = cloudConnectorOf(entry, Object.fromEntries(entry.connector.secrets.map((name) => [name, "-"])));
    if ("why" in made) notHere[entry.name] = made.why;
  }
  return notHere;
}

/** Every ecosystem, with the parts an agent in the cloud cannot be given yet and why. */
export function cloudEcosystems(): EcosystemOffer[] {
  return ECOSYSTEMS.map((ecosystem) => {
    const connectors: Record<string, string> = {};
    for (const name of [...ecosystem.connectors.core, ...ecosystem.connectors.optional]) {
      const entry = CATALOG.find((each) => each.name === name);
      const made = entry ? cloudConnectorOf(entry) : { why: NOT_YET.program };
      if ("why" in made) connectors[name] = made.why;
    }
    const skills: Record<string, string> = {};
    for (const name of [...ecosystem.skills.core, ...ecosystem.skills.optional]) {
      if (!CLOUD_SKILL_CATALOG.some((each) => each.name === name)) skills[name] = NOT_YET.skill;
    }
    return { ...ecosystem, notHere: { connectors, skills } };
  });
}

/**
 * The connectors to give for the parts a person ticked, as the cloud has them. Refuses, in plain words, a part
 * the cloud cannot give yet, as the daemon refuses one that needs a key.
 */
export function cloudPartsOf(
  ecosystem: Ecosystem,
  chosen: { connectors: string[]; skills: string[] },
): { connectors: { connector: CloudConnector; env?: Record<string, string> }[]; skills: string[] } {
  const connectors: { connector: CloudConnector; env?: Record<string, string> }[] = [];
  const refused: string[] = [];
  for (const name of new Set(chosen.connectors)) {
    const entry = CATALOG.find((each) => each.name === name)!;
    const made = cloudConnectorOf(entry);
    if ("why" in made) refused.push(entry.title);
    else connectors.push(made);
  }
  const skills = [...new Set(chosen.skills)];
  const missing = skills.filter((name) => !CLOUD_SKILL_CATALOG.some((each) => each.name === name));
  if (refused.length > 0 || missing.length > 0) {
    const parts = [...refused, ...missing];
    throw new CatervasError(400, `${parts.join(", ")} cannot be given to an agent in the cloud yet, so untick ${parts.length === 1 ? "it" : "them"} and add the ${ecosystem.title} ecosystem again.`);
  }
  return { connectors, skills };
}

/** Where the agent's computer keeps every ready-made skill, read-only, as `container/box.mjs` and the image have it. */
export const IMAGE_SKILLS = "/opt/catervas/skills";

/**
 * What a job in the cloud can be given for its runs alone: the library's connectors that an agent in the cloud can
 * run, and the ready-made skills. A web connector that needs a sign-in is offered as one, which a job cannot hold.
 */
export function cloudJobShelf(): JobShelf {
  const connectors: JobShelf["connectors"] = [];
  for (const entry of CATALOG) {
    const made = cloudConnectorOf(entry, Object.fromEntries(entry.connector.secrets.map((name) => [name, "-"])));
    if ("why" in made) continue;
    const signIn = made.connector.kind === "web" && !made.connector.open;
    connectors.push({ name: entry.name, title: entry.title, secrets: entry.connector.secrets, signIn });
  }
  return { connectors, skills: CLOUD_SKILL_CATALOG.map(({ name, description }) => ({ name, description })) };
}

/**
 * One of a job's connectors, as a run's conversation is given it, with the keys the job holds. Null for one no
 * longer in the library, one that needs a sign-in, or one whose keys are not all there yet.
 */
export function cloudJobConnector(name: string, keys: Record<string, string>): { connector: CloudConnector; env?: Record<string, string> } | null {
  const entry = CATALOG.find((each) => each.name === name);
  if (!entry || entry.connector.secrets.some((key) => (keys[key] ?? "").trim() === "")) return null;
  const made = cloudConnectorOf(entry, keys);
  if ("why" in made || (made.connector.kind === "web" && !made.connector.open)) return null;
  return made;
}

/** The ready-made skills a run is lent, each where the agent's computer keeps it. */
export function cloudLentSkills(names: string[]): { name: string; path: string; description: string }[] {
  return names.flatMap((name) => {
    const found = CLOUD_SKILL_CATALOG.find((each) => each.name === name);
    return found ? [{ name, path: `${IMAGE_SKILLS}/${name}/SKILL.md`, description: found.description }] : [];
  });
}
