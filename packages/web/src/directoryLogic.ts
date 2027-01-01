import type { SkillCatalogEntry, SkillInfo } from "@catervas/daemon";

/**
 * The directory of skills on Home and on the page Catervas Skills: what the agents here use most, the ready-made
 * sets, a hand-picked list, what is new, and then every category under a symbol of its own. This file holds what
 * the screen shows and in which order; `Directory.tsx` draws it.
 *
 * Nothing here changes the library itself. The categories of the directory are finer than the headings the library
 * files its skills under, so a few skills are moved by name where their library heading would hide them.
 */

/** The categories of the directory, in the order they are shown. Each `icon` is the name of a symbol in `Directory.tsx`. */
export const DIRECTORY_CATEGORIES = [
  { id: "apis", title: "APIs and automation", icon: "webhook", about: "Design and use the APIs of apps, and run automations between them." },
  { id: "finance", title: "Finance and legal", icon: "wallet", about: "Payments, spending, accounts, contracts and compliance." },
  { id: "sales", title: "Sales and marketing", icon: "megaphone", about: "Customers, email, campaigns, social posts and outreach." },
  { id: "cloud", title: "Servers and cloud", icon: "server", about: "Hosting, websites, deployments and cloud accounts." },
  { id: "notes", title: "Notes and memory", icon: "notebook", about: "Notes, meeting records and what an agent keeps between conversations." },
  { id: "projects", title: "Projects and tasks", icon: "kanban", about: "Issues, boards, plans and roadmaps: where the work on a product is planned and followed." },
  { id: "files", title: "Files and writing", icon: "file", about: "Files, presentations, spreadsheets and clear writing." },
  { id: "meetings", title: "Meetings and calendar", icon: "calendar", about: "Bookings, calendars and meeting transcripts." },
  { id: "code", title: "Code and development", icon: "code", about: "Writing, reviewing, testing and shipping code." },
  { id: "databases", title: "Databases", icon: "database", about: "Databases, queries and sign-in for apps." },
  { id: "data", title: "Data and analytics", icon: "chart", about: "Analytics, dashboards and working with data." },
  { id: "operations", title: "Monitoring and support", icon: "activity", about: "Errors, incidents, uptime and customer support." },
  { id: "design", title: "Design", icon: "palette", about: "Designs, diagrams, interfaces and pictures." },
  { id: "research", title: "Search and research", icon: "telescope", about: "Search the web and documentation, and do careful research." },
  { id: "ai", title: "AI and agents", icon: "sparkles", about: "AI models, prompts, and ways for agents to plan and work together." },
  { id: "browser", title: "Browser and computer", icon: "globe", about: "Work in a real browser and check what it shows." },
  { id: "yours", title: "Made by you", icon: "user", about: "Skills you added yourself." },
  { id: "more", title: "More", icon: "shapes", about: "Everything else in Catervas Skills." },
] as const;

export type DirectoryCategoryId = (typeof DIRECTORY_CATEGORIES)[number]["id"];

/** The library's own headings for skills, and where each goes in the directory. */
const SKILL_HEADINGS: Record<string, DirectoryCategoryId> = {
  Development: "code",
  "Code review, git and security": "code",
  "Planning and working with agents": "ai",
  Design: "design",
  "Product management": "projects",
  "Data and analysis": "data",
  "Documents and writing": "files",
  "Marketing and sales": "sales",
  "Legal and finance": "finance",
  "Support and operations": "operations",
  "AI and machine learning": "ai",
  "Science and research": "research",
  "Making skills and connectors": "apis",
};

/** Skills whose library heading would hide them, moved by name. */
const MOVED: Record<string, DirectoryCategoryId> = {
  "obsidian-markdown": "notes",
  "obsidian-bases": "notes",
  "meeting-minutes": "notes",
  "knowledge-synthesis": "notes",
  handoff: "notes",
  "plan-in-files": "notes",
  cloudflare: "cloud",
  "workers-best-practices": "cloud",
  "durable-objects": "cloud",
  "agents-sdk": "cloud",
  "cloud-design-patterns": "cloud",
  "multi-stage-dockerfile": "cloud",
  "devops-rollout-plan": "cloud",
  "deploy-checklist": "cloud",
  "api-and-interface-design": "apis",
  "supabase-postgres-best-practices": "databases",
  supabase: "databases",
  "sql-queries": "databases",
  "sql-optimization": "databases",
  "sql-code-review": "databases",
  playwright: "browser",
  "browser-testing-with-devtools": "browser",
  "playwright-best-practices": "browser",
};

/** Where one skill goes in the directory. A heading the directory does not know yet goes under "More". */
export function directoryCategory(item: { name: string; heading: string; yours?: boolean }): DirectoryCategoryId {
  if (item.yours) return "yours";
  return MOVED[item.name] ?? SKILL_HEADINGS[item.heading] ?? "more";
}

/** One card of the directory: a skill, from the library or added by the person. */
export interface DirectoryItem {
  /** "skill:<name>". */
  key: string;
  name: string;
  title: string;
  /** What it does, in words for the person. */
  description: string;
  /** For a ready-made skill, its author's words to the agent, which a search finds too. */
  toAgent?: string;
  category: DirectoryCategoryId;
  license?: string | null;
  source?: string;
  /** True when it is a skill that ships with Catervas. */
  readyMade: boolean;
  /** For a skill of the shelf that came from an agent: that agent. */
  by?: SkillInfo["by"];
}

/**
 * Every card of the directory: the ready-made skills, and what the person added themselves that the library does not
 * have, which goes under "Made by you".
 */
export function directoryItems({
  skillCatalog,
  skills = [],
}: {
  skillCatalog: SkillCatalogEntry[];
  /** The shelf's skills; those not in the library are the person's own. */
  skills?: SkillInfo[];
}): DirectoryItem[] {
  const items: DirectoryItem[] = [];
  for (const entry of skillCatalog) {
    items.push({
      key: `skill:${entry.name}`,
      name: entry.name,
      title: entry.title,
      description: entry.about,
      toAgent: entry.description,
      category: directoryCategory({ name: entry.name, heading: entry.category }),
      license: entry.license,
      source: entry.source,
      readyMade: true,
    });
  }
  for (const skill of skills) {
    if (skillCatalog.some((entry) => entry.name === skill.name)) continue;
    items.push({
      key: `skill:${skill.name}`,
      name: skill.name,
      title: skill.name,
      description: skill.description,
      category: "yours",
      readyMade: false,
      ...(skill.by && { by: skill.by }),
    });
  }
  return items;
}

/**
 * A hand-picked list of what agents are often given for the work people ask of them now. Catervas keeps no
 * figures on what is used elsewhere, so this list is chosen, not counted, and the screen says so.
 */
export const TRENDING = [
  "skill:frontend-design",
  "skill:write-spec",
  "skill:copywriting",
  "skill:webapp-testing",
  "skill:content-strategy",
  "skill:code-review-and-quality",
  "skill:seo-audit",
  "skill:avoid-ai-writing",
] as const;

/**
 * What was added to the library most recently, newest first, with the day it was added (from the history of
 * the skills' list). The daily search that adds to the library puts each new
 * item at the top of this list.
 */
export const NEWEST: { key: string; added: string }[] = [
  { key: "skill:billing-run", added: "2026-11-26" },
  { key: "skill:unbilled-work-and-retainers", added: "2026-11-26" },
  { key: "skill:project-profitability", added: "2026-11-26" },
  { key: "skill:pass-through-costs", added: "2026-11-26" },
  { key: "skill:contractor-payments", added: "2026-11-26" },
  { key: "skill:core-web-vitals", added: "2026-11-22" },
  { key: "skill:web-quality-audit", added: "2026-11-22" },
  { key: "skill:better-typography", added: "2026-11-22" },
  { key: "skill:better-colors", added: "2026-11-22" },
  { key: "skill:better-layout", added: "2026-11-22" },
  { key: "skill:value-proposition", added: "2026-11-22" },
  { key: "skill:competitor-analysis", added: "2026-11-22" },
  { key: "skill:beachhead-segment", added: "2026-11-22" },
  { key: "skill:image", added: "2026-11-21" },
  { key: "skill:video", added: "2026-11-21" },
  { key: "skill:social", added: "2026-11-21" },
  { key: "skill:feynman", added: "2026-11-20" },
  { key: "skill:bluf", added: "2026-11-20" },
  { key: "skill:financial-analyst", added: "2026-11-20" },
  { key: "skill:pr-review-expert", added: "2026-11-20" },
  { key: "skill:durable-objects", added: "2026-11-19" },
];

/**
 * Good first choices for "Most used" while no agent here has been given anything yet, so that the row is never
 * empty. The screen says that these are suggestions, not counts.
 */
export const STARTERS = [
  "skill:brainstorming",
  "skill:systematic-debugging",
  "skill:doc-coauthoring",
  "skill:frontend-design",
  "skill:write-spec",
  "skill:copywriting",
  "skill:research",
  "skill:test-driven-development",
] as const;

/** The file skills Catervas gives every new agent (FILE_SKILLS in packages/daemon/src/manager.ts). */
const GIVEN_TO_EVERY_AGENT = new Set(["skill:pdf", "skill:docx", "skill:xlsx", "skill:pptx"]);

/** Someone a skill is given to: an agent, or a whole workspace. */
export interface Holder {
  skills: string[];
}

/**
 * How many of the agents and workspaces here have each item as their own, so that "Most used" counts what is
 * really used on this Catervas. What an agent has only from its workspace is counted once, for the workspace.
 */
export function usage(holders: Holder[]): Map<string, number> {
  const counts = new Map<string, number>();
  const add = (key: string) => {
    // Every new agent is given the four file skills by Catervas itself, so they say nothing about what is used.
    if (!GIVEN_TO_EVERY_AGENT.has(key)) counts.set(key, (counts.get(key) ?? 0) + 1);
  };
  for (const holder of holders) {
    for (const skill of holder.skills) add(`skill:${skill}`);
  }
  return counts;
}

/** How many cards each row of the directory shows. */
export const ROW_LENGTH = 8;

/**
 * The cards of "Most used": the items given most often here, most first, and by title where two are level.
 * `counted` is false when nothing is given to anyone yet and the row shows the suggestions instead.
 */
export function mostUsed(items: DirectoryItem[], counts: Map<string, number>, length = ROW_LENGTH): { items: DirectoryItem[]; counted: boolean } {
  const used = items
    .filter((item) => (counts.get(item.key) ?? 0) > 0)
    .sort((a, b) => (counts.get(b.key) ?? 0) - (counts.get(a.key) ?? 0) || a.title.localeCompare(b.title))
    .slice(0, length);
  if (used.length > 0) return { items: used, counted: true };
  return { items: pick(items, STARTERS), counted: false };
}

/** The items named in a list, in the list's order, leaving out any the library no longer has. */
export function pick(items: DirectoryItem[], keys: readonly string[]): DirectoryItem[] {
  const byKey = new Map(items.map((item) => [item.key, item]));
  return keys.map((key) => byKey.get(key)).filter((item): item is DirectoryItem => item !== undefined);
}

/** The items whose title, name, description, words to the agent or category hold every word typed, best matches first. */
export function searchDirectory(items: DirectoryItem[], typed: string): DirectoryItem[] {
  const words = typed.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const titleOf = (id: DirectoryCategoryId) => DIRECTORY_CATEGORIES.find((each) => each.id === id)?.title ?? "";
  const found = items.filter((item) => {
    const text = `${item.title} ${item.name} ${item.description} ${item.toAgent ?? ""} ${titleOf(item.category)}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
  // A title that starts with what was typed comes first, then one that holds it, then the rest.
  const rank = (item: DirectoryItem) => {
    const title = item.title.toLowerCase();
    const first = words[0]!;
    return title.startsWith(first) ? 0 : title.includes(first) ? 1 : 2;
  };
  return found.sort((a, b) => rank(a) - rank(b) || a.title.localeCompare(b.title));
}

/** How many items each category holds. A category with none is left out of the grid. */
export function categoryCounts(items: DirectoryItem[]): Map<DirectoryCategoryId, number> {
  const counts = new Map<DirectoryCategoryId, number>();
  for (const item of items) counts.set(item.category, (counts.get(item.category) ?? 0) + 1);
  return counts;
}

/** What one agent or workspace has of an item: its own copy, only through its workspace, or nothing. */
export type HolderState = "has" | "workspace" | "none";

export function holderState(item: Pick<DirectoryItem, "name">, holder: { skills: string[]; inheritedSkills?: string[] }): HolderState {
  if (holder.skills.includes(item.name)) return "has";
  return holder.inheritedSkills?.includes(item.name) ? "workspace" : "none";
}

/** What the person reads after they gave a skill to an agent, or to a workspace when no agent is named. */
export function givenWords(to: { name: string }, agent?: { state: string; restartWaiting?: { itself: boolean } }): string {
  if (!agent) return `Every agent in ${to.name} has it.`;
  if (agent.state !== "running") return `${to.name} uses it from its next start.`;
  return agent.restartWaiting?.itself === false ? `${to.name} has it. Its page says what waits for a restart.` : `${to.name} uses it from its next message.`;
}
