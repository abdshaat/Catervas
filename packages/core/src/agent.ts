import { z } from "zod";
import { Workflow, WORKFLOW_LIMITS } from "./workflow.js";
import { PrTemplate } from "./pr-template.js";
import { GOAL_LIMIT, GoalSpec, NO_GOAL } from "./goal.js";

/**
 * An agent's name: letters and digits from any language, spaces, dots, dashes
 * and underscores. Nothing that could be read as markup or as a path, because
 * the name is shown in pages and used in file names.
 *
 * Marks that are written onto a letter (\p{M}) count as part of it. Hindi and
 * Thai write their vowels that way, so without them a name in those languages
 * was refused although its letters were allowed.
 */
export const AgentName = z
  .string()
  .min(1, "Give it a name.")
  .max(64, "A name can be 64 characters long at most.")
  .regex(/^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._-]*$/u, "Use letters, digits, spaces, dots and dashes.");

/**
 * The name of the agent Catervas makes with a new workspace: the workspace's name followed by "-agent", as "Catervas-agent".
 * A workspace's name may hold punctuation an agent's name may not (& ' ( ) ,), so those are left out ("R&D" gives
 * "RD-agent"), except that an "&" between two words is written as "and". A long name is shortened so that the whole
 * stays within 64 characters. When the name is taken, a number is added: "Catervas-agent-2".
 */
export function workspaceAgentName(workspaceName: string, taken: ReadonlySet<string> = new Set()): string {
  const words = workspaceName
    .replace(/\s&\s/g, " and ")
    .replace(/[^\p{L}\p{M}\p{N} ._-]/gu, "")
    .replace(/\s+/g, " ")
    .replace(/^[^\p{L}\p{N}]+/u, "")
    .trim();
  const base = words === "" ? "Workspace" : words;
  for (let count = 1; ; count += 1) {
    const ending = count === 1 ? "-agent" : `-agent-${count}`;
    const name = `${base.slice(0, 64 - ending.length).trimEnd()}${ending}`;
    if (!taken.has(name)) return name;
  }
}

/**
 * A workspace's name. It allows what an agent's name allows, and also the
 * punctuation ordinary names of teams and clients have: "R&D", "Sales (EU)",
 * "O'Brien, Ltd". The owner agreed to this on 2026-11-16, provided nothing in a
 * name can ever be run as code. A workspace's name is never part of a path, a
 * command or a web address: its folder is named by its id. It is stored through
 * a prepared statement, shown by the dashboard as text, and written into the
 * notes agents read inside double quotes. So the characters that could end a
 * quotation or begin markup (" < > ` \ and the like) stay refused.
 */
export const GroupName = z
  .string()
  .min(1, "Give the workspace a name.")
  .max(64, "A name can be 64 characters long at most.")
  .regex(
    /^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._&'(),-]*$/u,
    "Use letters, digits, spaces and . _ - & ' ( ) , in a workspace's name, and begin with a letter or a digit.",
  );

/** The longest a workspace's logo may be, as the text of its picture. The dashboard shrinks a picture to 128 pixels first. */
export const LOGO_LIMIT = 64_000;

/**
 * A workspace's logo: a small picture, kept with the workspace as the text of a PNG, JPEG or WebP image
 * ("data:image/png;base64,…"), which the dashboard shows where the workspace's first letter was. Only these three
 * kinds are taken, never SVG, because an SVG is a document that can hold more than a picture.
 */
export const WorkspaceLogo = z
  .string()
  .max(LOGO_LIMIT, "That picture is too large. Choose a smaller one.")
  .regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/, "Choose a PNG, JPEG or WebP picture for the logo.");

/**
 * The colours a workspace can have, in the order they are handed out. Each workspace is given one when it is made, so
 * that its tile and its agents' Cato tufts tell a person at a glance which project they are looking at. These are deep
 * colours, so a white letter reads on each, and none of them is Catervas yellow or a colour that means a state.
 * Clay is the closest to Claude Code's orange, so it is handed out last.
 */
export const WORKSPACE_COLOURS = ["teal", "violet", "moss", "plum", "indigo", "ochre", "slate", "clay"] as const;
export const WorkspaceColour = z.enum(WORKSPACE_COLOURS);
export type WorkspaceColour = z.infer<typeof WorkspaceColour>;

/**
 * The colour a new workspace is given: the one the fewest other workspaces have, and of those the first in order, so
 * that two workspaces only share a colour once all eight are in use.
 */
export function nextWorkspaceColour(taken: readonly WorkspaceColour[]): WorkspaceColour {
  const counts = new Map<WorkspaceColour, number>(WORKSPACE_COLOURS.map((colour) => [colour, 0]));
  for (const colour of taken) counts.set(colour, (counts.get(colour) ?? 0) + 1);
  let chosen: WorkspaceColour = WORKSPACE_COLOURS[0];
  for (const colour of WORKSPACE_COLOURS) if (counts.get(colour)! < counts.get(chosen)!) chosen = colour;
  return chosen;
}

/**
 * A workspace's colour. A workspace made before colours existed has none saved; it shows a colour chosen from its id,
 * the same every time, until one is saved for it.
 */
export function workspaceColourOf(spec: { id: string; colour: WorkspaceColour | null }): WorkspaceColour {
  if (spec.colour) return spec.colour;
  let hash = 0;
  for (const char of spec.id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return WORKSPACE_COLOURS[hash % WORKSPACE_COLOURS.length]!;
}

export const AgentState = z.enum([
  "provisioning",
  "stopped",
  "starting",
  "running",
  "stopping",
  "error",
]);
export type AgentState = z.infer<typeof AgentState>;

/** What a running agent is doing right now. Derived from its events, not stored. */
export const AgentActivity = z.enum(["idle", "busy", "awaiting-approval"]);
export type AgentActivity = z.infer<typeof AgentActivity>;

export const ApprovalPolicy = z.enum(["ask", "auto-read", "auto-all"]);
export type ApprovalPolicy = z.infer<typeof ApprovalPolicy>;

export const RuntimeSpec = z.object({
  type: z.enum(["local", "docker"]),
  /** For a container: extra system packages to install in the agent's own image. */
  packages: z.array(z.string().regex(/^[a-z0-9][a-z0-9+.-]*$/)).default([]),
  /** For a container: the most processor time it may use, in processors. */
  cpus: z.number().positive().optional(),
  /** For a container: the most memory it may use, such as "2g". */
  memory: z.string().regex(/^\d+[kmg]$/i).optional(),
});
export type RuntimeSpec = z.infer<typeof RuntimeSpec>;

/**
 * One of a harness's own options, such as which model to use, with the choices
 * it offers. Harnesses report these themselves when a conversation opens.
 */
export interface HarnessOption {
  id: string;
  name: string;
  description: string | null;
  /**
   * What kind of choice it is, as the harness reports it under the Agent
   * Client Protocol: "model", "thought_level" (the effort), "mode", or null.
   */
  category?: string | null;
  /** The choice currently in effect. */
  value: string;
  choices: {
    value: string;
    name: string;
    description: string | null;
    /** True for a mode in which the harness acts without asking anyone first. Catervas adds this. */
    neverAsks?: boolean;
    /** What the person has to know before they pick it, in words. Catervas adds this. */
    warning?: string;
  }[];
}

/** A recommendation describes the default. It is never evidence of a named selection. */
export function withAutomaticModel(option: HarnessOption): HarnessOption {
  if (option.category !== "model" && option.id !== "model") return option;
  return {
    ...option,
    choices: option.choices.map(choice => choice.value === "default"
      ? { ...choice, name: "Default (automatic)", description: null }
      : choice),
  };
}

/** One way a harness offers to sign in to the account behind it. */
export interface SignInMethod {
  id: string;
  name: string;
  description: string | null;
  /**
   * Set when this way is the harness's own setup, which a person goes through
   * in a terminal: what to add to the harness's command to run it. Some harnesses
   * sign in this way and no other.
   */
  terminal?: string[];
}

const ConnectorName = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]{0,39}$/, "Use lowercase letters, digits and dashes.");

/**
 * A connector of Catervas itself, as agents and workspaces had them until 25 December 2026. Nothing uses one any
 * more: an agent connects services with its own program. Those that were saved are still read, so that an agent can be
 * told what it had (former-connections.ts in the daemon) and an earlier release finds them as they were. Secret
 * values were never part of this description; it only names them.
 */
export const ConnectorConfig = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("stdio"),
    name: ConnectorName,
    /** A program the harness starts and talks to. */
    command: z.string().min(1),
    args: z.array(z.string()).default([]),
    env: z.record(z.string(), z.string()).default({}),
    /** Names of environment variables whose values are secret. */
    secrets: z.array(z.string()).default([]),
  }),
  z.object({
    kind: z.literal("http"),
    name: ConnectorName,
    /** A server reached over the network. */
    url: z.url(),
    headers: z.record(z.string(), z.string()).default({}),
    /** Names of headers whose values are secret. */
    secrets: z.array(z.string()).default([]),
    /** True when the service is signed in to through the browser, with no key. */
    signIn: z.boolean().default(false),
    /**
     * Set when the sign-in is Google's. Google lets no program introduce itself,
     * so Catervas signs in with the Google app the person registered, asking for
     * these permissions (Google calls them scopes). Google runs no connector of
     * its own that Catervas may pass requests to, so for a named service, such
     * as "calendar" or "search-console", Catervas answers the agent's tools itself and turns each
     * into a request to Google at the connector's address.
     */
    google: z
      .object({
        scopes: z.array(z.string().min(1)).min(1),
        service: z.enum(["calendar", "search-console"]).optional(),
      })
      .optional(),
    /**
     * Set when the sign-in is Microsoft's, with the app the person registered with Microsoft, asking for these
     * permissions. As for Google, Catervas answers a named service's tools itself, through Microsoft Graph.
     */
    microsoft: z
      .object({
        scopes: z.array(z.string().min(1)).min(1),
        service: z.enum(["calendar"]).optional(),
      })
      .optional(),
    /**
     * Set when the sign-in is Slack's, with the app the person registered with Slack, asking for these user
     * permissions. Slack lets no program introduce itself, so for a named service, such as "messages", Catervas
     * answers the agent's tools itself through Slack's Web API.
     */
    slack: z
      .object({
        scopes: z.array(z.string().min(1)).min(1),
        service: z.enum(["messages"]).optional(),
      })
      .optional(),
  }),
]);
export type ConnectorConfig = z.infer<typeof ConnectorConfig>;

/** The kinds of tools that an agent made for one job can go without. */
export const AGENT_WITHOUT = ["commands", "file-changes", "web", "subagents"] as const;
export type AgentWithout = (typeof AGENT_WITHOUT)[number];

/**
 * A service that an agent was connected to when another agent made it, as its own program is told of it. It never holds
 * a key: the person signs in to the service through the agent.
 */
export const MadeConnector = z.union([
  z.object({ name: z.string(), url: z.string() }),
  z.object({ name: z.string(), command: z.string(), args: z.array(z.string()) }),
]);
export type MadeConnector = z.infer<typeof MadeConnector>;

/** What is kept of an agent that another agent made for one job. */
export const MadeAgent = z.object({
  /** The agent that made it, and its name then. */
  byId: z.string(),
  by: z.string(),
  at: z.number(),
  purpose: z.string(),
  role: z.string(),
  connectors: z.array(MadeConnector).default([]),
  without: z.array(z.enum(AGENT_WITHOUT)).default([]),
  /** The loop it was given, by id. */
  loopId: z.string().nullable().default(null),
});
export type MadeAgent = z.infer<typeof MadeAgent>;

export const AgentSpec = z.object({
  id: z.string(),
  ownerId: z.string(),
  // What is already stored is read as it is. The rule on names is applied
  // where a name comes in: when an agent is made, renamed or loaded from a file.
  name: z.string().min(1).max(64),
  harness: z.object({ id: z.string(), version: z.string().optional() }),
  runtime: RuntimeSpec,
  /** The harness's own options, as described by its adapter. */
  settings: z.record(z.string(), z.unknown()),
  /** Toolchain ids the agent may see. null means every toolchain found on the machine. */
  toolchains: z.array(z.string()).nullable(),
  approvals: ApprovalPolicy,
  autostart: z.boolean(),
  /** The connectors of Catervas this agent had before 25 December 2026 (see ConnectorConfig). */
  connectors: z.array(ConnectorConfig).default([]),
  /** Names of the skills attached to it. The agent keeps its own copy of each. */
  skills: z.array(z.string()).default([]),
  /** The agent's own range of network ports, so its servers do not collide with another agent's. */
  ports: z.object({ start: z.number().int(), count: z.number().int() }).nullable().default(null),
  /** The GitHub account this agent acts as, if it has been given one. */
  github: z.object({ accountId: z.string() }).nullable().default(null),
  /**
   * Left from before 13 December 2026, when an agent could use a saved account of its own. Every model access is now
   * the workspace's, so it is always null; Catervas moves an old one into the workspace's Model center at its start.
   */
  harnessAccount: z.object({ accountId: z.string() }).nullable().default(null),
  /**
   * The group this agent was made in, if any. It is chosen when the agent is
   * made and never changes. An agent in a group can use the group's GitHub
   * account and skills in addition to its own.
   */
  group: z.object({ groupId: z.string() }).nullable().default(null),
  /**
   * What the agent puts in the description of each pull request it opens.
   * null means Catervas's own template; an empty text means no template at all.
   */
  prTemplate: PrTemplate.nullable().default(null),
  /** The ready-made ecosystems given to it, by id, in the order they were given. */
  ecosystems: z.array(z.string()).optional(),
  /**
   * Whether the agent only runs jobs. It has no chat of its own: it is stopped while none of its runs is going,
   * started when one of its jobs wakes up, and stopped when the run ends. While a run goes, its conversation is
   * the agent's only chat, so that the person can approve or deny what the agent asks.
   */
  jobsOnly: z.boolean().default(false),
  /** The levels of access to those connectors, kept only for an earlier release. */
  access: z.record(z.string(), z.unknown()).default({}),
  /** Whether it can make and set up other agents of its workspace. On for each agent that a person makes, until the person switches it off. */
  makesAgents: z.boolean().default(false),
  /** Set for an agent that another agent made. */
  made: MadeAgent.nullable().default(null),
});
export type AgentSpec = z.infer<typeof AgentSpec>;

/**
 * A workspace saved by an older version kept its goal inside "team", beside
 * the agent that managed the others. The goal moves to "goal"; the rest is
 * left out, because agents of a workspace no longer form a team.
 */
function fromOlderGroup(value: unknown): unknown {
  if (typeof value !== "object" || value === null || "goal" in value || !("team" in value)) return value;
  const { team, ...rest } = value as { team?: { goal?: unknown; goalSetAt?: unknown } };
  return { ...rest, goal: { text: typeof team?.goal === "string" ? team.goal : "", setAt: typeof team?.goalSetAt === "number" ? team.goalSetAt : null } };
}

/**
 * A group: one GitHub account and one set of skills, used by every agent that
 * is put in it. Secret values are kept in the vault under the group, never here.
 */
export const GroupSpec = z.preprocess(fromOlderGroup, z.object({
  continueOpenRequests: z.boolean().optional(),
  resumeAfterReset: z.boolean().optional(),
  id: z.string(),
  ownerId: z.string(),
  name: GroupName,
  /** The workspace's logo, or null to show its first letter. */
  logo: WorkspaceLogo.nullable().default(null),
  /** The workspace's colour, or null for a workspace made before colours existed (see workspaceColourOf). */
  colour: WorkspaceColour.nullable().default(null),
  /** The connectors of Catervas this workspace had before 25 December 2026 (see ConnectorConfig). */
  connectors: z.array(ConnectorConfig).default([]),
  skills: z.array(z.string()).default([]),
  github: z.object({ accountId: z.string() }).nullable().default(null),
  /**
   * The repositories, as "owner/name", that the person chose for the workspace's agents to work on with its GitHub
   * account. null means the person has not chosen, and the agents may use every repository the account reaches, as
   * before the choice existed; an empty list means none.
   */
  repositories: z.array(z.string()).nullable().default(null),
  /** The goal the person set for the workspace's agent. */
  goal: GoalSpec.default(NO_GOAL),
  // "kanban", the board's rules, left with the board (threads, 19 December 2026); a saved spec that holds it is read without it.
  /** The levels of access to those connectors, kept only for an earlier release. */
  access: z.record(z.string(), z.unknown()).default({}),
  /**
   * The workspace's first agent, which Catervas makes itself. "no" is a workspace made without one: Catervas never adds
   * an agent to it. "pending" is a new workspace whose first agent is owed, and Catervas makes it once, also after a
   * restart. "made" means it was made, so that Catervas never makes a second one, even when the person deletes the first.
   */
  firstAgent: z.enum(["no", "pending", "made"]).default("no"),
}));
export type GroupSpec = z.infer<typeof GroupSpec>;

/**
 * The ready-made spaces a new workspace can start as (owner, 8 December 2026): Software product, Financial
 * management, Content generation and Marketing. What each holds is in the daemon's ready-made-spaces.ts.
 */
export const READY_MADE_SPACE_IDS = ["software", "finance", "content", "marketing"] as const;
export type ReadyMadeSpaceId = (typeof READY_MADE_SPACE_IDS)[number];

export const CreateGroupInput = z.object({
  name: GroupName,
  /** Also give the new workspace a page called "Welcome", which says what a workspace holds and how to begin. */
  welcomePage: z.boolean().optional(),
  /**
   * Also make the workspace's first agent, named after it ("Catervas-agent"), with the same program, place and saved
   * sign-in as the person's most recent agent. When it cannot be made, the workspace is made all the same.
   */
  firstAgent: z.boolean().optional(),
  /**
   * The agent program of that first agent, by its id, such as "codex", as the person chose it when making the
   * workspace. Left out, it is the program of the person's most recent agent, or the first installed of Claude Code and Codex when
   * they have none.
   */
  agentHarness: z.string().min(1).max(100).optional(),
  /** False to make the first agent without starting it, for a start page that connects it to a model first. */
  startAgent: z.boolean().optional(),
  /**
   * Start the workspace set up for one kind of work: its board columns, starter pages, and for its first agent an
   * ecosystem and a job saved switched off. Left out, the workspace starts empty.
   */
  space: z.enum(READY_MADE_SPACE_IDS).optional(),
  /**
   * The colour the person chose for the workspace's tile and its agents' Cato tufts. Two workspaces may share a colour.
   * Left out, the workspace gets the colour the fewest other workspaces have.
   */
  colour: WorkspaceColour.optional(),
});
export type CreateGroupInput = z.infer<typeof CreateGroupInput>;

export const UpdateGroupInput = z.object({
  continueOpenRequests: z.boolean().optional(),
  resumeAfterReset: z.boolean().optional(),
  name: GroupName.optional(),
  /** A new logo, or null to take the logo away and show the workspace's first letter again. */
  logo: WorkspaceLogo.nullable().optional(),
  /** A new colour for the workspace's tile and its agents' Cato tufts. */
  colour: WorkspaceColour.optional(),
  /** The GitHub account every member acts as, or null for none. */
  githubAccountId: z.string().nullable().optional(),
  /** What the workspace's agent is to achieve. An empty text takes the goal away. */
  goal: z.string().max(GOAL_LIMIT).optional(),
});
export type UpdateGroupInput = z.infer<typeof UpdateGroupInput>;

/** A repository name as GitHub writes it, "owner/name". */
export const RepositoryName = z.string().regex(/^[\w.-]+\/[\w.-]+$/, "That does not look like a repository name.").max(200);

export const ConnectRepositoriesInput = z.object({
  /**
   * Every repository the workspace's agents are to work on, as "owner/name": the ones already connected that stay,
   * and new ones to connect. null lets them use every repository the account reaches again.
   */
  repositories: z.array(RepositoryName).max(100, "Tick at most 100 repositories, or choose all of them.").nullable(),
});
export type ConnectRepositoriesInput = z.infer<typeof ConnectRepositoriesInput>;

/** A new order for the workspaces in the sidebar: every workspace's id, once each. */
export const ReorderGroupsInput = z.object({
  ids: z.array(z.string()),
});
export type ReorderGroupsInput = z.infer<typeof ReorderGroupsInput>;

export const CreateAgentInput = z.object({
  name: AgentName.optional(),
  harness: z.object({ id: z.string(), version: z.string().optional() }),
  runtime: RuntimeSpec.optional(),
  settings: z.record(z.string(), z.unknown()).optional(),
  toolchains: z.array(z.string()).nullable().optional(),
  approvals: ApprovalPolicy.optional(),
  autostart: z.boolean().optional(),
  /** Start the agent as soon as it has been created. */
  start: z.boolean().optional(),
  /** Give the new agent a copy of the user's existing setup of this harness. */
  importContext: z.boolean().optional(),
  /**
   * Make the agent inside this group. This is the only moment an agent can be
   * put in a group: afterwards it stays in that group, or in none, for good.
   */
  groupId: z.string().optional(),
  /** Make an agent that only runs jobs. It is not started when it is made. */
  jobsOnly: z.boolean().optional(),
});
export type CreateAgentInput = z.infer<typeof CreateAgentInput>;

/**
 * An agent written out as a file, so the same setup can be made again here or
 * on another machine. It never contains a key or a sign-in.
 */
export const AgentExport = z.object({
  format: z.literal("catervas-agent"),
  version: z.literal(1),
  name: AgentName,
  harness: z.object({ id: z.string(), version: z.string().optional() }),
  runtime: RuntimeSpec,
  settings: z.record(z.string(), z.unknown()).default({}),
  toolchains: z.array(z.string()).nullable().default(null),
  approvals: ApprovalPolicy.default("ask"),
  autostart: z.boolean().default(false),
  // "connectors", in a file saved before 25 December 2026, is ignored: Catervas has no connectors of its own any more.
  /** Each skill with the text of its files, so the file is complete in itself. */
  skills: z
    // Files that are no text, such as a font, are in `binary`, in base64. A file from before 23 December 2026 has none.
    .array(z.object({ name: z.string(), files: z.record(z.string(), z.string()), binary: z.record(z.string(), z.string()).optional() }))
    .default([]),
  /**
   * The text of the harness's own files, such as its instructions and
   * settings. A file saved by an older version has none, which is fine.
   */
  harnessFiles: z.array(z.object({ id: z.string(), content: z.string() })).default([]),
  /**
   * The agent's own whiteboard, in a file saved before whiteboards left Catervas. A new file never holds one. Only
   * the jobs drawn on it are read, and they become jobs of the new agent like those in `jobs`; the rest is ignored.
   */
  board: z.object({ workflows: z.array(Workflow).max(WORKFLOW_LIMITS.workflows).default([]) }).optional(),
  /**
   * The agent's own jobs, each with its effort. Only an agent in no workspace has its own jobs; a file saved by an
   * older version has none. A file saved while whiteboards were in Catervas holds here only the jobs drawn on none.
   */
  jobs: z
    .array(z.object({ workflow: Workflow, effort: z.string().min(1).max(40).default("low") }))
    .max(WORKFLOW_LIMITS.workflows)
    .optional(),
  /** The agent's own pull request template, or null for Catervas's. A file saved by an older version has none. */
  prTemplate: PrTemplate.nullable().default(null),
});
export type AgentExport = z.infer<typeof AgentExport>;

export const UpdateAgentInput = z.object({
  name: AgentName.optional(),
  settings: z.record(z.string(), z.unknown()).optional(),
  toolchains: z.array(z.string()).nullable().optional(),
  approvals: ApprovalPolicy.optional(),
  autostart: z.boolean().optional(),
  /** The GitHub account to act as, or null to act as none. */
  githubAccountId: z.string().nullable().optional(),
  /**
   * What the agent puts in each pull request it opens, or null to follow Catervas's
   * template. A change takes effect the next time it starts.
   */
  prTemplate: PrTemplate.nullable().optional(),
  /** Whether the agent only runs jobs. Switching it on stops the agent when no run of it is going. */
  jobsOnly: z.boolean().optional(),
  /** Whether it can make and set up other agents of its workspace. A change reaches it the next time it starts. */
  makesAgents: z.boolean().optional(),
  /**
   * For an agent in a container: the most processor time and memory it may
   * use. null removes a limit. A change takes effect the next time it starts.
   */
  limits: z
    .object({
      cpus: z.number().positive().nullable().optional(),
      memory: z.string().regex(/^\d+[kmg]$/i).nullable().optional(),
    })
    .optional(),
});
export type UpdateAgentInput = z.infer<typeof UpdateAgentInput>;

/** The id of the one person who uses this Catervas. Every agent and workspace is saved with it. */
export const DEFAULT_OWNER = "owner";
/** That person, as pages and files name them. */
export const OWNER = { id: DEFAULT_OWNER, name: "Owner" };
