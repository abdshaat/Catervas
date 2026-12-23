import type { CatalogEntry, LibraryConnector, SkillCatalogEntry, SkillInfo } from "@catervas/daemon";

/**
 * The directory of connectors and skills on Home, laid out as Claude's own directory of connectors is: what
 * the agents here use most, the ready-made workflows, a hand-picked list, what is new, and then every category
 * under a symbol of its own. This file holds what the screen shows and in which order; `Directory.tsx` draws it.
 *
 * Nothing here changes the library itself. The categories of the directory are wider than the headings the
 * library files its connectors and skills under, so that a connector and a skill for the same kind of work sit
 * together, and a few items are moved by name where their library heading would hide them, such as Notion under
 * "Notes and memory".
 */

/** The categories of the directory, in the order they are shown. Each `icon` is the name of a symbol in `Directory.tsx`. */
export const DIRECTORY_CATEGORIES = [
  { id: "apis", title: "APIs and automation", icon: "webhook", about: "Connect to other apps' APIs and run automations between them." },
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
  { id: "browser", title: "Browser and computer", icon: "globe", about: "A real browser and small tools that run on this computer." },
  { id: "yours", title: "Made by you", icon: "user", about: "Connectors and skills you added yourself." },
  { id: "more", title: "More", icon: "shapes", about: "Everything else in Catervas Skills & Connectors." },
] as const;

export type DirectoryCategoryId = (typeof DIRECTORY_CATEGORIES)[number]["id"];

/** The library's own headings for connectors, and where each goes in the directory. */
const CONNECTOR_HEADINGS: Record<string, DirectoryCategoryId> = {
  "Work and documents": "files",
  "Meetings and calendar": "meetings",
  "Hosting and websites": "cloud",
  "Databases and sign-in": "databases",
  Payments: "finance",
  "Monitoring and analytics": "data",
  "Code and builds": "code",
  "Customers and email": "sales",
  Automation: "apis",
  "Search and reference": "research",
  "AI and machine learning": "ai",
  "Browser and local tools": "browser",
};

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

/** Items whose library heading would hide them, moved by name. A connector and a skill never share a name here. */
const MOVED: Record<string, DirectoryCategoryId> = {
  // Connectors
  notion: "notes",
  granola: "notes",
  memory: "notes",
  linear: "projects",
  atlassian: "projects",
  trello: "projects",
  monday: "projects",
  clickup: "projects",
  shortcut: "projects",
  todoist: "projects",
  basecamp: "projects",
  greenhouse: "projects",
  // Time tracking and invoices, for billing clients.
  harvest: "finance",
  miro: "design",
  canva: "design",
  lucid: "design",
  icons8: "design",
  excalidraw: "design",
  framer: "design",
  cloudinary: "design",
  postman: "apis",
  retool: "apis",
  sentry: "operations",
  grafana: "operations",
  honeycomb: "operations",
  axiom: "operations",
  "incident-io": "operations",
  instatus: "operations",
  betterstack: "operations",
  intercom: "operations",
  git: "code",
  // Skills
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

/** Where one connector or skill goes in the directory. A heading the directory does not know yet goes under "More". */
export function directoryCategory(item: { kind: "connector" | "skill"; name: string; heading: string; yours?: boolean }): DirectoryCategoryId {
  if (item.yours) return "yours";
  return MOVED[item.name] ?? (item.kind === "connector" ? CONNECTOR_HEADINGS : SKILL_HEADINGS)[item.heading] ?? "more";
}

/** One card of the directory: a connector or a skill, from the library or added by the person. */
export interface DirectoryItem {
  /** "connector:<name>" or "skill:<name>", so that a connector and a skill of one name stay apart. */
  key: string;
  kind: "connector" | "skill";
  name: string;
  title: string;
  description: string;
  category: DirectoryCategoryId;
  /** For a connector: how an agent reaches it, in words for the person. */
  needs?: string;
  license?: string | null;
  source?: string;
  /** The library's entry, when it is a well-known connector. */
  entry?: CatalogEntry;
  /** The shelf's copy, when it is a connector the person added by its address. */
  shelved?: LibraryConnector;
  /** True when it is a skill that ships with Catervas. */
  readyMade?: boolean;
  /** For a skill of the shelf that came from an agent: that agent. */
  by?: SkillInfo["by"];
}

/** How a connector is reached, in one sentence for its card. */
export function connectorNeeds(config: CatalogEntry["connector"], note?: string): string {
  if (config.kind === "http" && config.signIn) return "Signs in with your account in the browser.";
  if (note) return note;
  if (config.secrets.length === 1) return "Needs a key.";
  if (config.secrets.length > 1) return `Needs ${config.secrets.length} keys.`;
  return config.kind === "stdio" ? "Runs on this computer. Needs no key." : "Needs no sign-in and no key.";
}

/**
 * Every card of the directory: the well-known connectors, the ready-made skills, and what the person added
 * themselves that the library does not have, which goes under "Made by you".
 */
export function directoryItems({
  catalog,
  skillCatalog,
  connectors = [],
  skills = [],
}: {
  catalog: CatalogEntry[];
  skillCatalog: SkillCatalogEntry[];
  /** The shelf's connectors; those not in the library are the person's own. */
  connectors?: LibraryConnector[];
  /** The shelf's skills; those not in the library are the person's own. */
  skills?: SkillInfo[];
}): DirectoryItem[] {
  const items: DirectoryItem[] = [];
  for (const entry of catalog) {
    items.push({
      key: `connector:${entry.name}`,
      kind: "connector",
      name: entry.name,
      title: entry.title,
      description: entry.description,
      category: directoryCategory({ kind: "connector", name: entry.name, heading: entry.category }),
      needs: connectorNeeds(entry.connector, entry.note),
      license: entry.license,
      source: entry.source,
      entry,
    });
  }
  for (const connector of connectors) {
    if (catalog.some((entry) => entry.name === connector.config.name)) continue;
    items.push({
      key: `connector:${connector.config.name}`,
      kind: "connector",
      name: connector.config.name,
      title: connector.config.name,
      description: connector.config.kind === "http" ? connector.config.url : [connector.config.command, ...connector.config.args].join(" "),
      category: "yours",
      needs: connectorNeeds(connector.config),
      shelved: connector,
    });
  }
  for (const entry of skillCatalog) {
    items.push({
      key: `skill:${entry.name}`,
      kind: "skill",
      name: entry.name,
      title: entry.title,
      description: entry.description,
      category: directoryCategory({ kind: "skill", name: entry.name, heading: entry.category }),
      license: entry.license,
      source: entry.source,
      readyMade: true,
    });
  }
  for (const skill of skills) {
    if (skillCatalog.some((entry) => entry.name === skill.name)) continue;
    items.push({
      key: `skill:${skill.name}`,
      kind: "skill",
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
  "connector:notion",
  "connector:linear",
  "skill:frontend-design",
  "connector:context7",
  "connector:stripe",
  "skill:write-spec",
  "connector:playwright",
  "skill:copywriting",
] as const;

/**
 * What was added to the library most recently, newest first, with the day it was added (from the history of
 * `packages/daemon/src/catalog.ts` and the skills' list). The daily search that adds to the library puts each new
 * item at the top of this list.
 */
export const NEWEST: { key: string; added: string }[] = [
  { key: "connector:harvest", added: "2026-11-26" },
  { key: "connector:quickbooks", added: "2026-11-26" },
  { key: "skill:billing-run", added: "2026-11-26" },
  { key: "skill:unbilled-work-and-retainers", added: "2026-11-26" },
  { key: "skill:project-profitability", added: "2026-11-26" },
  { key: "skill:pass-through-costs", added: "2026-11-26" },
  { key: "skill:contractor-payments", added: "2026-11-26" },
  { key: "connector:plane", added: "2026-11-22" },
  { key: "connector:mermaid", added: "2026-11-22" },
  { key: "connector:hostinger", added: "2026-11-22" },
  { key: "connector:appwrite", added: "2026-11-22" },
  { key: "connector:cockroachdb", added: "2026-11-22" },
  { key: "connector:expo", added: "2026-11-22" },
  { key: "connector:kong", added: "2026-11-22" },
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
  { key: "connector:godaddy", added: "2026-11-21" },
  { key: "connector:similarweb", added: "2026-11-21" },
  { key: "skill:feynman", added: "2026-11-20" },
  { key: "skill:bluf", added: "2026-11-20" },
  { key: "connector:storyblok", added: "2026-11-20" },
  { key: "skill:financial-analyst", added: "2026-11-20" },
  { key: "skill:pr-review-expert", added: "2026-11-20" },
  { key: "connector:expensify", added: "2026-11-19" },
  { key: "connector:betterstack", added: "2026-11-19" },
  { key: "connector:greenhouse", added: "2026-11-19" },
  { key: "skill:durable-objects", added: "2026-11-19" },
];

/**
 * Good first choices for "Most used" while no agent here has been given anything yet, so that the row is never
 * empty. The screen says that these are suggestions, not counts.
 */
export const STARTERS = [
  "connector:notion",
  "connector:context7",
  "connector:fetch",
  "skill:brainstorming",
  "connector:linear",
  "skill:systematic-debugging",
  "connector:exa",
  "skill:doc-coauthoring",
] as const;

/** The file skills Catervas gives every new agent (FILE_SKILLS in packages/daemon/src/manager.ts). */
const GIVEN_TO_EVERY_AGENT = new Set(["skill:pdf", "skill:docx", "skill:xlsx", "skill:pptx"]);

/** Someone a connector or a skill is given to: an agent, or a whole workspace. */
export interface Holder {
  connectors: { name: string; inherited?: boolean }[];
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
    for (const connector of holder.connectors) if (!connector.inherited) add(`connector:${connector.name}`);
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

/** The items whose title, name, description or category hold every word typed, best matches first. */
export function searchDirectory(items: DirectoryItem[], typed: string): DirectoryItem[] {
  const words = typed.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const titleOf = (id: DirectoryCategoryId) => DIRECTORY_CATEGORIES.find((each) => each.id === id)?.title ?? "";
  const found = items.filter((item) => {
    const text = `${item.title} ${item.name} ${item.description} ${titleOf(item.category)}`.toLowerCase();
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

export function holderState(
  item: Pick<DirectoryItem, "kind" | "name">,
  holder: { connectors: { name: string; inherited?: boolean }[]; skills: string[]; inheritedSkills?: string[] },
): HolderState {
  if (item.kind === "connector") {
    const found = holder.connectors.find((each) => each.name === item.name);
    return !found ? "none" : found.inherited ? "workspace" : "has";
  }
  if (holder.skills.includes(item.name)) return "has";
  return holder.inheritedSkills?.includes(item.name) ? "workspace" : "none";
}

/**
 * How an item is given to an agent on this Catervas: it goes through the shared shelf, and a well-known connector or
 * a ready-made skill is put on the shelf first.
 */
export type GiveRoute = "shelf-catalog-connector" | "shelf-own-connector" | "shelf-catalog-skill" | "shelf-own-skill" | "none";

export function giveRoute(item: Pick<DirectoryItem, "kind" | "entry" | "shelved" | "readyMade">): GiveRoute {
  if (item.kind === "connector") return item.entry ? "shelf-catalog-connector" : item.shelved ? "shelf-own-connector" : "none";
  return item.readyMade ? "shelf-catalog-skill" : "shelf-own-skill";
}

/** What the switch above the directory shows: everything, only connectors, or only skills. */
export type KindFilter = "all" | DirectoryItem["kind"];

/** The items the switch lets through, in the order they came. */
export function ofKind<T extends Pick<DirectoryItem, "kind">>(items: T[], kind: KindFilter): T[] {
  return kind === "all" ? items : items.filter((item) => item.kind === kind);
}

/** What the Connectors tab of one agent needs to know of each connector it has, as `ConnectorView` gives it. */
export interface HeldConnector {
  name: string;
  kind: "http" | "stdio";
  url?: string;
  command?: string;
  secrets: string[];
  signedIn: boolean | null;
  /** True when Google ended the sign-in by itself, as it does after seven days while its app is in its test state. */
  signInLapsed?: boolean;
  inherited: boolean;
  missing: string[];
}

/**
 * One connector an agent has, as a row of its Connectors tab: drawn like a row of the directory on Home, with the
 * same title, description and category, and a quiet line that says whether it is ready.
 */
export interface ConnectedRow {
  name: string;
  title: string;
  description: string;
  category: DirectoryCategoryId;
  /** Whether it is ready, in words: "Signed in", "Needs a key before it can be used", and so on. */
  status: string;
  /** How the status is coloured: ready, waiting for the person, or nothing to say. */
  tone: "ready" | "waiting" | "quiet";
  /** True when the agent has it from its workspace, which is where it is changed. */
  inherited: boolean;
}

/**
 * The rows of an agent's Connectors tab: its own connectors first, then those it has from its workspace, each
 * group by title. A connector that is in the library takes the library's title, description and category; one
 * added by its address is shown by its name and address, under "Made by you", as on Home.
 */
export function connectedRows(held: HeldConnector[], catalog: CatalogEntry[], workspace?: string): ConnectedRow[] {
  const rows = held.map((connector): ConnectedRow => {
    const entry = catalog.find((each) => each.name === connector.name);
    const where = connector.kind === "http" ? (connector.url ?? "") : (connector.command ?? "");
    const parts: string[] = [];
    let tone: ConnectedRow["tone"] = "quiet";
    if (connector.missing.length > 0) {
      parts.push("Needs a key before it can be used");
      tone = "waiting";
    } else if (connector.signedIn === false) {
      parts.push(connector.signInLapsed ? "Google ended the sign-in after seven days. Press Connect again" : "Not signed in yet");
      tone = "waiting";
    } else if (connector.signedIn === true) {
      parts.push("Signed in");
      tone = "ready";
    } else if (connector.secrets.length > 0) {
      parts.push("Key saved");
      tone = "ready";
    } else {
      parts.push("Ready");
      tone = "ready";
    }
    if (connector.inherited) parts.push(workspace ? `From the workspace “${workspace}”` : "From its workspace");
    return {
      name: connector.name,
      title: entry?.title ?? connector.name,
      description: entry?.description ?? where,
      category: entry ? directoryCategory({ kind: "connector", name: entry.name, heading: entry.category }) : "yours",
      status: parts.join("  ·  "),
      tone,
      inherited: connector.inherited,
    };
  });
  return rows.sort((a, b) => Number(a.inherited) - Number(b.inherited) || a.title.localeCompare(b.title));
}
