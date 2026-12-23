import type { AccessCategoryView, AccessConnectorView, AccessLevel } from "@catervas/core";

/**
 * The words of the Access screen, kept apart from the screen so that they can be tested. See the page "Levels of
 * access to connectors: the screen design".
 */

/** The three levels, from the strictest to the loosest, in the order the screen always shows them. */
export const LEVELS: readonly AccessLevel[] = ["denied", "ask", "allow"];

export const LEVEL_WORDS: Record<AccessLevel, string> = {
  denied: "Denied",
  ask: "Ask",
  allow: "Always allow",
};

/**
 * A tool's name as words, for people: "read_wiki_contents" reads "Read wiki contents" and "resolve-library-id" reads
 * "Resolve library id". The tool's own name stays beside it, because it is the name the agent and the service use.
 */
export function toolWords(name: string): string {
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(/[_\-\s.]+/)
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The connectors that show their categories, and those whose tools Catervas has not seen yet, which share one line. */
export function splitBySeen<T extends { categories: unknown[] }>(connectors: T[]): { seen: T[]; unseen: T[] } {
  return {
    seen: connectors.filter((connector) => connector.categories.length > 0),
    unseen: connectors.filter((connector) => connector.categories.length === 0),
  };
}

/** The line for connectors whose tools are not seen yet: "Catervas shows the tools of Git and Notion after Ada first uses them." */
export function unseenWords(titles: string[], holderName: string, forWorkspace: boolean): string {
  const who = forWorkspace ? "an agent" : holderName;
  return `Catervas shows the tools of ${listWords(titles)} here after ${who} first ${titles.length === 1 ? "uses it" : "uses them"}.`;
}

/** A list of names in plain English: "A", "A and B", "A, B and C". */
export function listWords(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** The levels in force for a connector's categories. */
function levelsOf(connector: AccessConnectorView): AccessLevel[] {
  return connector.categories.map((category) => category.level);
}

/** How many categories are at each level. */
export function countsOf(connector: AccessConnectorView): Record<AccessLevel, number> {
  const counts: Record<AccessLevel, number> = { denied: 0, ask: 0, allow: 0 };
  for (const level of levelsOf(connector)) counts[level] += 1;
  return counts;
}

/** The counts read as words, for a screen reader: "2 categories at Always allow, 1 at Ask, 1 Denied". */
export function countsWords(connector: AccessConnectorView): string {
  const counts = countsOf(connector);
  const parts: string[] = [];
  if (counts.allow > 0) parts.push(`${counts.allow} at Always allow`);
  if (counts.ask > 0) parts.push(`${counts.ask} at Ask`);
  if (counts.denied > 0) parts.push(`${counts.denied} Denied`);
  if (parts.length === 0) return "No categories yet";
  const total = connector.categories.length;
  return `${total} ${total === 1 ? "category" : "categories"}: ${parts.join(", ")}`;
}

/**
 * The sentence that says what the agent may do with a connector, written from the levels so that it always matches
 * them. For an agent set to Allow everything, Ask runs without asking.
 */
export function accessSentence(connector: AccessConnectorView, allowsEverything = false): string {
  if (connector.categories.length === 0) {
    return "Catervas has not seen this connector's tools yet. They show here after the agent first uses it.";
  }
  const named = (level: AccessLevel) => connector.categories.filter((category) => category.level === level).map((category) => category.name);
  const allowed = allowsEverything ? [...named("allow"), ...named("ask")] : named("allow");
  const asks = allowsEverything ? [] : named("ask");
  const denied = named("denied");
  const sentences: string[] = [];
  if (allowed.length > 0) sentences.push(`Goes ahead by itself with ${listWords(allowed)}.`);
  if (asks.length > 0) sentences.push(`Asks before ${listWords(asks)}.`);
  if (denied.length > 0) sentences.push(`Never allowed: ${listWords(denied)}.`);
  return sentences.join(" ");
}

/** The level all categories share, or null when they differ ("Now mixed"). */
export function sharedLevel(connector: AccessConnectorView): AccessLevel | null {
  const levels = new Set(levelsOf(connector));
  return levels.size === 1 ? [...levels][0]! : null;
}

/** True when going from one level to another lets the agent do more without a question. */
export function loosens(from: AccessLevel, to: AccessLevel): boolean {
  return LEVELS.indexOf(to) > LEVELS.indexOf(from);
}

/**
 * The categories that one level for the whole connector would loosen. Making things stricter happens at once;
 * making them looser asks first, and names what would change.
 */
export function loosenedBy(connector: AccessConnectorView, level: AccessLevel): AccessCategoryView[] {
  return connector.categories.filter((category) => loosens(category.level, level));
}

/** The question asked before the whole connector is made looser, naming what would change. */
export function looseningQuestion(connector: AccessConnectorView, level: AccessLevel, agentName: string): string {
  const names = listWords(loosenedBy(connector, level).map((category) => category.name));
  if (level === "allow") {
    return `Set every category of ${connector.title} to Always allow? ${agentName} will then use ${names} with no question.`;
  }
  return `Set every category of ${connector.title} to Ask? ${agentName} will then be able to use ${names} after you allow it.`;
}

/** The line under a category whose agent level is not the workspace's. */
export function differentWords(category: AccessCategoryView): string | null {
  if (category.workspaceLevel === null || category.from !== "agent" || category.level === category.workspaceLevel) return null;
  return `Different from the workspace, which says ${LEVEL_WORDS[category.workspaceLevel]}.`;
}

/**
 * The first-day note (the screen design, section "The first day"). Connectors that agents already had took the
 * starting levels, so agents began to ask before they send, change or delete. The Access screen shows this note the
 * first time a person opens it, and the workspace's Home shows it until it is closed or shown there.
 */
export const FIRST_DAY_TITLE = "Your agents ask first.";
export const FIRST_DAY_WORDS =
  "They ask before they send, change or delete with a connector. Reading goes ahead without a question. Set a category to Always allow where you want no question.";

/** Where this browser remembers that the first-day note was shown. */
export const FIRST_DAY_KEY = "catervas.accessLevels.firstDayShown";

/** The part of the browser's storage the note needs, or null where storage is closed. */
export type NoteStorage = Pick<Storage, "getItem" | "setItem"> | null;

/** The browser's storage, or null where it is closed, as it is in some private windows. */
export function noteStorage(): NoteStorage {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** Whether this browser already showed the first-day note. Without storage it counts as shown, so it never nags. */
export function firstDayShown(storage: NoteStorage): boolean {
  if (storage === null) return true;
  try {
    return storage.getItem(FIRST_DAY_KEY) !== null;
  } catch {
    return true;
  }
}

export function markFirstDayShown(storage: NoteStorage, now: number = Date.now()): void {
  try {
    storage?.setItem(FIRST_DAY_KEY, String(now));
  } catch {
    // Without storage the note is not shown at all, so there is nothing to remember.
  }
}

/**
 * Whether the first-day note shows: only where this Catervas has levels of access, only once there is a connector
 * whose levels changed, and only until this browser showed it.
 */
export function showsFirstDayNote(input: { offered: boolean; connectors: number; shown: boolean }): boolean {
  return input.offered && input.connectors > 0 && !input.shown;
}

/** The line on a job's screen for a category its runs ask about (the screen design, section "Jobs"). */
export function accessNeedWords(need: { title: string; category: string }): string {
  return `This job needs ${need.category} in ${need.title}, which is at Ask, so a run waits for you there.`;
}
