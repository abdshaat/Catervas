import { z } from "zod";
import type { ApprovalPolicy } from "./agent.js";

/**
 * Levels of access to connectors. A connector's tools are sorted into a few categories, such as "Read memory" and
 * "Delete from memory", and the person gives each category one level: Denied, Ask or Always allow. Catervas applies
 * the level itself, where it passes an agent's tool call on to the connector, whichever agent program is behind the
 * agent. See the page "Levels of access to connectors: the spec".
 */

export const AccessLevel = z.enum(["denied", "ask", "allow"]);
export type AccessLevel = z.infer<typeof AccessLevel>;

/** The six kinds every category belongs to, from the strictest to the loosest order of the spec's table. */
export const CategoryKind = z.enum(["read", "write", "send", "delete", "pay", "other"]);
export type CategoryKind = z.infer<typeof CategoryKind>;

/** The words a person reads for each kind. A category sorted by a tool's own hints is named by its kind. */
export const KIND_LABELS: Record<CategoryKind, string> = {
  read: "Read",
  write: "Write",
  send: "Send or publish",
  delete: "Delete",
  pay: "Pay",
  other: "Other",
};

/** One line on what each kind means, under the category's name. */
export const KIND_MEANINGS: Record<CategoryKind, string> = {
  read: "Looking and searching, changing nothing",
  write: "Making or changing something that stays private",
  send: "Something leaves for other people",
  delete: "Something is removed",
  pay: "Money moves or a paid thing is ordered",
  other: "The service does not say what these tools do",
};

/** A tool of a connector as Catervas last saw it listed. */
export const SeenTool = z.object({
  name: z.string().min(1),
  description: z.string().default(""),
  /** The kind the tool's own hints give it, or "other" when it gives none. */
  hinted: CategoryKind.default("other"),
  /** When Catervas first saw it, in milliseconds. */
  firstSeen: z.number().int().default(0),
});
export type SeenTool = z.infer<typeof SeenTool>;

/** What a holder of a connector (an agent or a workspace) has set for it. */
export const ConnectorAccess = z.object({
  /** The level the person chose for each category, by the category's name. A category not named starts as its kind says. */
  levels: z.record(z.string(), AccessLevel).default({}),
  /** Tools the person moved to another category of the same connector, by tool name. */
  moves: z.record(z.string(), z.string()).default({}),
  /** The tools Catervas has seen the connector offer. Kept only by whoever holds the connector. */
  tools: z.array(SeenTool).default([]),
  /** Tools the person has looked at, so that a tool added later shows as new until they do. */
  looked: z.array(z.string()).default([]),
});
export type ConnectorAccess = z.infer<typeof ConnectorAccess>;

/** Every connector's access, by the connector's name. */
export const AccessByConnector = z.record(z.string(), ConnectorAccess);
export type AccessByConnector = z.infer<typeof AccessByConnector>;

export const EMPTY_ACCESS: ConnectorAccess = { levels: {}, moves: {}, tools: [], looked: [] };

/** A category Catervas knows in advance for a well-known connector. */
export interface KnownCategory {
  name: string;
  kind: CategoryKind;
  /** The level it starts at, where it differs from what its kind says. */
  starts?: AccessLevel;
  tools: string[];
}

const camelToSnake = (name: string) => name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();

/**
 * The categories Catervas ships for connectors it knows, by the connector's name. Each tool is in exactly one.
 *
 * GitHub's grouping comes from the spreadsheet "Connector tool categories" (Researcher, 19 November 2026), which
 * named GitHub's server's tools in their program's own spelling, such as "GetFileContents"; the server lists them as
 * "get_file_contents", which is what is kept here. The spreadsheet's rows for Gmail, Calendar, Drive, Docs and
 * Sheets name Google's own interface methods, such as "users.messages.get", which no connector Catervas offers
 * lists as tools, so they are not used. Catervas's own Google and Outlook calendar tools say that they only read.
 */
export const KNOWN_CATEGORIES: Record<string, KnownCategory[]> = {
  memory: [
    { name: "Read memory", kind: "read", tools: ["read_graph", "search_nodes", "open_nodes"] },
    { name: "Write memory", kind: "write", tools: ["create_entities", "create_relations", "add_observations"] },
    { name: "Delete from memory", kind: "delete", tools: ["delete_entities", "delete_observations", "delete_relations"] },
  ],
  slack: [
    {
      name: "Read messages",
      kind: "read",
      tools: ["list_conversations", "read_messages", "read_thread", "search_messages", "list_people", "read_person"],
    },
  ],
  github: [
    {
      name: "Read code and repositories",
      kind: "read",
      tools: [
        "GetMe", "GetTeams", "GetTeamMembers", "SearchRepositories", "GetFileContents", "GetRepositoryTree", "ListCommits",
        "SearchCode", "SearchCommits", "GetCommit", "GetFileBlame", "ListBranches", "ListTags", "GetTag", "ListReleases",
        "GetLatestRelease", "GetReleaseByTag", "ListStarredRepositories", "ListRepositoryCollaborators", "SearchUsers",
        "SearchOrgs",
      ].map(camelToSnake),
    },
    {
      name: "Read issues, pull requests and alerts",
      kind: "read",
      tools: [
        "IssueRead", "ListIssues", "SearchIssues", "ListIssueTypes", "PullRequestRead", "ListPullRequests",
        "SearchPullRequests", "ListNotifications", "GetNotificationDetails", "ListDiscussions", "GetDiscussion",
        "GetDiscussionComments", "ListDiscussionCategories", "ListWorkflows", "ListWorkflowRuns", "GetWorkflowRun",
        "GetWorkflowRunLogs", "ListWorkflowJobs", "GetJobLogs", "ListWorkflowRunArtifacts", "DownloadWorkflowRunArtifact",
        "GetWorkflowRunUsage", "ListCodeScanningAlerts", "GetCodeScanningAlert", "ListSecretScanningAlerts",
        "GetSecretScanningAlert", "ListDependabotAlerts", "GetDependabotAlert", "ListGlobalSecurityAdvisories",
        "GetGlobalSecurityAdvisory", "ListRepositorySecurityAdvisories", "ListOrgRepositorySecurityAdvisories",
        "ListGists", "GetGist", "ListProjects", "GetProject", "ListProjectFields",
      ].map(camelToSnake),
    },
    {
      name: "Change notifications, stars and branches",
      kind: "write",
      tools: [
        "DismissNotification", "MarkAllNotificationsRead", "ManageNotificationSubscription",
        "ManageRepositoryNotificationSubscription", "StarRepository", "UnstarRepository", "CreateBranch",
      ].map(camelToSnake),
    },
    {
      name: "Publish code and gists",
      kind: "send",
      tools: ["CreateOrUpdateFile", "PushFiles", "CreateRepository", "ForkRepository", "CreateGist", "UpdateGist"].map(camelToSnake),
    },
    {
      name: "Comment on and change issues and pull requests",
      kind: "send",
      tools: [
        "IssueWrite", "AddIssueComment", "SubIssueWrite", "AssignCopilotToIssue", "CreatePullRequest", "UpdatePullRequest",
        "UpdatePullRequestBranch", "PullRequestReviewWrite", "AddCommentToPendingReview", "RequestCopilotReview",
        "AddProjectItem", "UpdateProjectItem",
      ].map(camelToSnake),
    },
    { name: "Merge pull requests", kind: "send", tools: ["merge_pull_request"] },
    { name: "Delete repositories and files", kind: "delete", tools: ["delete_file", "delete_repository"] },
    {
      name: "Delete reviews, comments, labels and project items",
      kind: "delete",
      tools: ["DeletePendingPullRequestReview", "DeleteProjectItem", "DeleteLabel", "DeleteIssueComment"].map(camelToSnake),
    },
    { name: "Run workflows", kind: "other", tools: ["RunWorkflow", "RerunWorkflowRun", "RerunFailedJobs", "CancelWorkflowRun"].map(camelToSnake) },
  ],
};

/** The level a category starts at: reading at Always allow, everything else at Ask. Nothing starts at Denied. */
export function startingLevel(category: { kind: CategoryKind; starts?: AccessLevel }): AccessLevel {
  return category.starts ?? (category.kind === "read" ? "allow" : "ask");
}

/**
 * The kind a tool's own hints give it. A connector's tool may say that it only reads, or that it can destroy
 * something. A tool that says nothing goes to Other. A tool that says it changes things but not whether it
 * destroys counts as destroying, as the hints' own rules say.
 */
export function hintedKind(annotations: unknown): CategoryKind {
  if (typeof annotations !== "object" || annotations === null) return "other";
  const hints = annotations as { readOnlyHint?: unknown; destructiveHint?: unknown };
  if (hints.readOnlyHint === true) return "read";
  if (hints.readOnlyHint === false || hints.destructiveHint !== undefined) {
    return hints.destructiveHint === false ? "write" : "delete";
  }
  return "other";
}

/** A category of one connector, as the person sees it. */
export interface CategoryView {
  name: string;
  kind: CategoryKind;
  starts: AccessLevel;
  /** The names of its tools that Catervas has seen listed or knows in advance. */
  tools: string[];
  /** The line under its name, where the kind's own line would mislead. */
  meaning?: string;
  /** A category whose Denied also holds for this one while this one has no level of its own. */
  deniedWith?: string;
}

/**
 * Tools that a service does not describe, but whose names say they only read, such as DeepWiki's
 * "read_wiki_contents" (owner, 19 December 2026). They go to a category of their own, of the kind Read, that still
 * starts at Ask, because only the name says it: the person allows them with one press. A tool whose name also holds a
 * word for changing something stays in Other.
 */
export const READ_BY_NAME = "Read by name";
export const READ_BY_NAME_MEANING = "The names say these tools only read, but the service does not say so. Catervas asks first.";
const READING_WORDS = new Set(["read", "get", "list", "search", "find", "fetch", "query", "view", "show", "describe", "lookup"]);
const CHANGING_WORDS = new Set([
  "add", "apply", "archive", "cancel", "clear", "close", "create", "delete", "deploy", "drop", "edit", "exec", "execute", "insert", "kill",
  "merge", "move", "patch", "post", "publish", "purge", "push", "put", "remove", "rename", "replace", "reset", "restart", "revoke", "run",
  "save", "send", "set", "start", "stop", "submit", "trigger", "update", "upload", "upsert", "write",
]);

/** Whether a tool's name says that it only reads: its first word is a reading word, and no word is a changing word. */
export function readsByName(tool: string): boolean {
  const words = tool
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  if (words.length === 0 || !READING_WORDS.has(words[0]!)) return false;
  return !words.some((word) => CHANGING_WORDS.has(word));
}

/** Where a tool belongs before the person moved anything: Catervas's own list first, then the tool's hints, then its name. */
function placeOf(
  connector: string,
  tool: string,
  hinted: CategoryKind,
): { name: string; kind: CategoryKind; starts?: AccessLevel; meaning?: string; deniedWith?: string } {
  const known = KNOWN_CATEGORIES[connector]?.find((category) => category.tools.includes(tool));
  if (known) return known;
  if (hinted === "other" && readsByName(tool)) {
    // Such a tool was in Other until 19 December 2026, so a person who denied Other keeps it denied.
    return { name: READ_BY_NAME, kind: "read", starts: "ask", meaning: READ_BY_NAME_MEANING, deniedWith: KIND_LABELS.other };
  }
  return { name: KIND_LABELS[hinted], kind: hinted };
}

/**
 * The categories of a connector: those Catervas knows for it, and those its seen tools fall into, with each tool
 * in exactly one. A tool the person moved goes where they put it.
 */
export function categoriesOf(connector: string, access: ConnectorAccess): CategoryView[] {
  const byName = new Map<string, CategoryView>();
  const add = (name: string, kind: CategoryKind, starts?: AccessLevel, extra: { meaning?: string; deniedWith?: string } = {}) => {
    let category = byName.get(name);
    if (!category) {
      category = {
        name,
        kind,
        starts: startingLevel({ kind, starts }),
        tools: [],
        ...(extra.meaning !== undefined && { meaning: extra.meaning }),
        ...(extra.deniedWith !== undefined && { deniedWith: extra.deniedWith }),
      };
      byName.set(name, category);
    }
    return category;
  };
  for (const known of KNOWN_CATEGORIES[connector] ?? []) add(known.name, known.kind, known.starts);
  for (const tool of access.tools) {
    const place = placeOf(connector, tool.name, tool.hinted);
    const moved = access.moves[tool.name];
    const target = moved !== undefined && byName.has(moved) ? byName.get(moved)! : add(place.name, place.kind, place.starts, place);
    if (!target.tools.includes(tool.name)) target.tools.push(tool.name);
  }
  // Tools Catervas knows in advance belong to their categories even before they are seen.
  for (const known of KNOWN_CATEGORIES[connector] ?? []) {
    const category = byName.get(known.name)!;
    for (const tool of known.tools) {
      const moved = access.moves[tool];
      if (moved !== undefined && moved !== known.name) continue;
      if (!category.tools.includes(tool)) category.tools.push(tool);
    }
  }
  const order = CategoryKind.options;
  // By kind; within a kind, a category sorted only by its tools' names comes after the others.
  const byNameOnly = (category: CategoryView) => (category.deniedWith !== undefined ? 1 : 0);
  return [...byName.values()].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || byNameOnly(a) - byNameOnly(b));
}

/** The category one tool is in, for this connector, once the person's moves are counted. */
export function categoryOfTool(connector: string, tool: string, access: ConnectorAccess, hinted?: CategoryKind): CategoryView {
  const seen = access.tools.find((each) => each.name === tool);
  const categories = categoriesOf(
    connector,
    seen ? access : { ...access, tools: [...access.tools, { name: tool, description: "", hinted: hinted ?? "other", firstSeen: 0 }] },
  );
  return categories.find((category) => category.tools.includes(tool))!;
}

/** Where a level came from: the agent's own choice, the workspace's, or the level the category starts at. */
export type LevelSource = "agent" | "workspace" | "start";

/**
 * The level that holds for an agent. For a connector the agent has from its workspace, the agent's own level for a
 * category wins when it has one, whether stricter or looser (owner, 23 November 2026); otherwise the workspace's
 * holds; otherwise the category's starting level.
 */
export function levelFor(
  category: { name: string; starts: AccessLevel; deniedWith?: string },
  own: ConnectorAccess | undefined,
  workspace: ConnectorAccess | undefined,
): { level: AccessLevel; from: LevelSource } {
  const mine = own?.levels[category.name];
  if (mine) return { level: mine, from: "agent" };
  const theirs = workspace?.levels[category.name];
  if (theirs) return { level: theirs, from: "workspace" };
  // A category split off another keeps that one's Denied until the person sets a level for it.
  if (category.deniedWith !== undefined) {
    if (own?.levels[category.deniedWith] === "denied") return { level: "denied", from: "agent" };
    if (own?.levels[category.deniedWith] === undefined && workspace?.levels[category.deniedWith] === "denied") return { level: "denied", from: "workspace" };
  }
  return { level: category.starts, from: "start" };
}

/** What Catervas does with one call. */
export type Decision = "allow" | "ask" | "deny";

/**
 * What a level means for an agent with this Safety setting. An agent set to Allow everything is never asked about a
 * connector tool: Ask runs as Always allow there. Denied refuses whatever the Safety setting says. For the two other
 * Safety settings the level decides alone (owner, 23 November 2026).
 */
export function decide(level: AccessLevel, approvals: ApprovalPolicy): Decision {
  if (level === "denied") return "deny";
  if (level === "allow") return "allow";
  return approvals === "auto-all" ? "allow" : "ask";
}

/** The tools seen that the person has not looked at yet, which the screen marks as new. */
/**
 * The tools a service added after Catervas first listed the connector, which the person has not looked at yet. The
 * tools of the first listing are not new: on 18 December 2026 the owner found every connector marked "new tools"
 * the first time Access was opened, which said nothing. A tool counts as new only when it was first seen later than
 * the connector's first listing.
 */
export function newTools(access: ConnectorAccess): string[] {
  if (access.tools.length === 0) return [];
  const firstListing = Math.min(...access.tools.map((tool) => tool.firstSeen));
  return access.tools
    .filter((tool) => tool.firstSeen > firstListing && !access.looked.includes(tool.name))
    .map((tool) => tool.name);
}

/** The sentence a connector's row shows, written from its levels so that it always matches them. */
export function accessSentence(rows: { name: string; level: AccessLevel }[]): string {
  const of = (level: AccessLevel) => rows.filter((row) => row.level === level).map((row) => row.name.toLowerCase());
  const list = (names: string[]) => (names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
  const parts: string[] = [];
  const allowed = of("allow");
  const asked = of("ask");
  const denied = of("denied");
  if (allowed.length > 0) parts.push(`Goes ahead with ${list(allowed)}.`);
  if (asked.length > 0) parts.push(`Asks before ${list(asked)}.`);
  if (denied.length > 0) parts.push(`Never allowed: ${list(denied)}.`);
  return parts.join(" ");
}

/** One tool of a category, as the Access screen lists it. */
export interface AccessToolView {
  name: string;
  description: string;
  /** True when the person moved it here from where Catervas had put it. */
  moved: boolean;
  /** True when Catervas saw it listed and the person has not looked at it yet. */
  isNew: boolean;
}

/** One category of a connector, as the Access screen shows it for an agent or a workspace. */
export interface AccessCategoryView {
  name: string;
  kind: CategoryKind;
  /** The line under its name, where the kind's own line would mislead. */
  meaning?: string;
  starts: AccessLevel;
  level: AccessLevel;
  /** Where the level comes from. On a workspace's own screen it is "workspace" or "start". */
  from: LevelSource;
  /** For an agent's connector from its workspace: the workspace's level, to compare and go back to. */
  workspaceLevel: AccessLevel | null;
  /** On a workspace's screen: how many of its agents have a level of their own for this category. */
  agentsWithOwn: number;
  tools: AccessToolView[];
}

/** One connector on the Access screen. */
export interface AccessConnectorView {
  connector: string;
  title: string;
  /** True for a connector an agent has from its workspace. */
  inherited: boolean;
  /** Tools moved on the screen of whoever holds the connector: the agent for its own, the workspace for one from it. */
  movesHere: boolean;
  categories: AccessCategoryView[];
  newTools: number;
}

/** The Access screen of an agent or a workspace. */
export interface AccessView {
  /** For an agent: whether its Safety setting is Allow everything, so that Ask runs without asking. */
  allowsEverything: boolean;
  connectors: AccessConnectorView[];
}

/** A change to what an agent or a workspace has set for one connector. null takes a choice away. */
export const AccessChange = z.object({
  levels: z.record(z.string(), AccessLevel.nullable()).optional(),
  moves: z.record(z.string(), z.string().nullable()).optional(),
  /** Tools the person has now looked at. */
  looked: z.array(z.string()).optional(),
});
export type AccessChange = z.infer<typeof AccessChange>;

/** What a holder has set, once a change is made. */
export function applyAccessChange(access: ConnectorAccess, change: AccessChange): ConnectorAccess {
  const levels = { ...access.levels };
  for (const [name, level] of Object.entries(change.levels ?? {})) {
    if (level === null) delete levels[name];
    else levels[name] = level;
  }
  const moves = { ...access.moves };
  for (const [tool, category] of Object.entries(change.moves ?? {})) {
    if (category === null) delete moves[tool];
    else moves[tool] = category;
  }
  const looked = [...new Set([...access.looked, ...(change.looked ?? [])])];
  return { ...access, levels, moves, looked };
}

/** One connector's view, from what its holder keeps and what the agent and the workspace set. */
export function connectorAccessView(input: {
  connector: string;
  title: string;
  inherited: boolean;
  held: ConnectorAccess;
  own: ConnectorAccess | undefined;
  workspace: ConnectorAccess | undefined;
  /** On a workspace's screen: what each of its agents set for the connector. */
  agents?: (ConnectorAccess | undefined)[];
  /** True on a workspace's own screen. */
  forWorkspace?: boolean;
}): AccessConnectorView {
  const fresh = new Set(newTools(input.held));
  const descriptions = new Map(input.held.tools.map((tool) => [tool.name, tool.description]));
  const categories = categoriesOf(input.connector, input.held).map((category): AccessCategoryView => {
    const resolved = input.forWorkspace
      ? levelFor(category, undefined, input.held)
      : levelFor(category, input.own, input.workspace);
    const workspaceLevel = input.inherited && !input.forWorkspace ? levelFor(category, undefined, input.workspace).level : null;
    return {
      name: category.name,
      kind: category.kind,
      ...(category.meaning !== undefined && { meaning: category.meaning }),
      starts: category.starts,
      level: resolved.level,
      from: resolved.from,
      workspaceLevel,
      agentsWithOwn: (input.agents ?? []).filter((each) => each?.levels[category.name] !== undefined).length,
      tools: category.tools.map((name) => ({
        name,
        description: descriptions.get(name) ?? "",
        moved: input.held.moves[name] === category.name,
        isNew: fresh.has(name),
      })),
    };
  });
  return {
    connector: input.connector,
    title: input.title,
    inherited: input.inherited,
    movesHere: input.forWorkspace === true || !input.inherited,
    categories,
    newTools: fresh.size,
  };
}
