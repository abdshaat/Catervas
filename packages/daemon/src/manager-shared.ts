import type { ChatQuestion, FirstReader, ModelPicks, WorkspaceColour } from "@catervas/core";
import type { WaitingItem, AgentSpec, ConnectorConfig, GroupSpec, PermissionOption, SignInMethod, SlashCommand, ToolKind, AgentActivity, AgentState, HarnessOption, McpServerSpec } from "@catervas/core";
import type { FormField } from "@catervas/adapters";
import type { GitHubAccount } from "./github.js";
import type { DeletedPage, WorkspaceItemSummary } from "./items.js";
import type { RemoteCommand, PullRequestState } from "./remote.js";
import type { RunnerClient } from "./runner-client.js";

// What the three parts of the manager share: the agent part in manager.ts, the workspace part in
// manager-workspaces.ts and the views that web calls are sent, in manager-views.ts.

/**
 * Where one secret value of a connector is kept in the vault. The holder is the
 * agent the connector belongs to, or the group whose agents share it; a group's
 * id is used exactly as an agent's id is.
 */
export function secretKey(holderId: string, connector: string, name: string): string {
  return `agent/${holderId}/connector/${connector}/secret/${name}`;
}

export function isGroupId(id: string): boolean {
  return id.startsWith("grp_");
}

export function harnessKeyKey(agentId: string): string {
  return `agent/${agentId}/harness-key`;
}

/**
 * Whoever holds a set of connections: one agent, or a group of agents that
 * share them.
 */
export interface Holder {
  id: string;
  name: string;
  connectors: ConnectorConfig[];
  skills: string[];
  github: AgentSpec["github"];
  /** The folder with the holder's own copies of its skills. */
  skillsDir: string;
  /** Save a change to what it holds, and tell the dashboard. */
  save(patch: { connectors?: ConnectorConfig[]; skills?: string[] }): void;
}

/** A connector as the dashboard sees it. */
export type ConnectorView = ConnectorConfig & {
  /** For a connector with a browser sign-in: whether this agent is signed in. Otherwise null. */
  signedIn: boolean | null;
  /** True when Google ended the sign-in by itself, as it does after seven days while its app is in its test state. */
  signInLapsed: boolean;
  /** True when the agent has it from its group. It is then changed on the group's page. */
  inherited: boolean;
  /** Names of the keys this connector needs that the agent has not been given yet. */
  missing: string[];
};

/** A group as the dashboard sees it. Secret values are never included. */
export interface GroupView {
  continueOpenRequests?: boolean;
  resumeAfterReset?: boolean;
  id: string;
  name: string;
  /** Its logo as the text of a small picture ("data:image/png;base64,…"), or null to show its first letter. */
  logo: string | null;
  /** Its colour, shown on its tile and on the tufts of its agents' Cato. */
  colour: WorkspaceColour;
  /** The connectors every agent in the group uses, with one set of keys and sign-ins. */
  connectors: ConnectorView[];
  skills: string[];
  /** The GitHub account every agent in the group acts as, if any. */
  github: GitHubAccount | null;
  /**
   * The repositories, as "owner/name", that its agents work on with that account. null when the person has not
   * chosen, and the agents may use every repository the account reaches.
   */
  connectedRepositories: string[] | null;
  /** The ids of the agents in the group. */
  members: string[];
  /**
   * The workspace's artifacts: its pages, by name, then its design systems (kind "design_system"), each with the
   * artifact it sits inside and its place among those beside it. Not those in the Deleted list.
   */
  items: WorkspaceItemSummary[];
  /**
   * The workspace's Deleted list: the pages and design systems deleted, newest first, then those that went with them
   * (stage 4). Each says its kind.
   */
  deletedPages: DeletedPage[];
  createdAt: number;
}

export interface PendingPermission {
  id: string;
  sessionId: string | null;
  tool: string;
  toolKind?: ToolKind;
  options: PermissionOption[];
  /** Set for a question about the person's email, which only its card in the chat can answer. */
  review?: "email" | "drafts";
  /** Who is asked first: the person whose message led to it, or the workspace's Owners. Anyone in it may answer. */
  askFirst?: FirstReader;
  /** When it was asked, in milliseconds, so that Waiting on you can list the newest first. */
  askedAt?: number;
}

/**
 * A card of questions an agent asked inside a chat with ask_in_chat that still waits for the person: not answered,
 * and not passed by with a message written in the chat instead. Waiting on you lists it beside the chat's own card.
 */
export interface OpenChatQuestion {
  id: string;
  sessionId: string;
  questions: ChatQuestion[];
  askedAt: number;
}

export interface AgentView {
  id: string;
  name: string;
  harness: AgentSpec["harness"];
  /** Set for an agent whose program left Catervas: the program's name, and why the agent cannot start, for the person. */
  retired?: { program: string; why: string };
  runtime: AgentSpec["runtime"];
  settings: AgentSpec["settings"];
  toolchains: AgentSpec["toolchains"];
  approvals: AgentSpec["approvals"];
  autostart: boolean;
  /** Whether it only runs jobs, with no chat of its own but the conversation of a run that is going. */
  jobsOnly: boolean;
  /** The group this agent is in, if any. */
  group: { id: string; name: string } | null;
  /**
   * The connectors this agent can use: its own, and those it has from its
   * group. Where both have one of the same name, only the agent's own is here.
   * Secret values are never included.
   */
  connectors: ConnectorView[];
  /** Set where the agent can use the connectors of the person's own Claude account: its tab Claude Connectors. */
  claudeConnectors?: true;
  /** Set where the agent can use the connectors and skills of the person's own ChatGPT account: its tab ChatGPT Connectors. */
  chatgptConnectors?: true;
  /** The agent's own skills. */
  skills: string[];
  /** Skills it has from its group, leaving out any it has a copy of itself. */
  inheritedSkills: string[];
  /** The ready-made ecosystems it was given, by id. Missing where a host does not say. */
  ecosystems?: string[];
  /** The GitHub account this agent acts as, if any: its own, or else its group's. */
  github: GitHubAccount | null;
  /** True when that account is the group's and the agent has none of its own. */
  githubInherited: boolean;
  /** The repositories in its workspace. */
  repositories: string[];
  /** The folder on this machine where the files it works on are kept. */
  workspacePath: string;
  /**
   * What it puts in each pull request it opens: its own template, or null when
   * it follows Catervas's. An empty text means it has no template.
   */
  prTemplate: string | null;
  /** The harness's own options and their choices, known once a conversation has been opened. */
  options: HarnessOption[];
  /**
   * For an agent that thinks with its workspace's Model center: every model of every key and subscription there that
   * its harness can use, chosen under the chat's message box in place of the harness's own model choice. Missing for
   * any other agent.
   */
  modelPicks?: ModelPicks;
  /**
   * The commands the harness understands when typed at the start of a message,
   * as it last listed them, also while the agent is stopped. Empty until it first listed them.
   */
  commands: SlashCommand[];
  /**
   * Whether a message can reach the agent in the middle of its work, which it reads at its next pause without
   * stopping. Known while it runs.
   */
  canSteer?: boolean;
  /**
   * A setup that the harness runs itself in a terminal, offered while the agent runs. It is for a program
   * that keeps its model in its own settings and cannot use the Model center.
   */
  setup?: SignInMethod[];
  state: AgentState;
  activity: AgentActivity;
  /** True when the agent is "busy" only because a conversation waits on a result, and no reply is being written. */
  waitingForResult: boolean;
  error: string | null;
  pendingPermissions: PendingPermission[];
  /** The questions it asked inside its chats that wait for the person. Absent where Catervas offers no questions in the chat. */
  chatQuestions?: OpenChatQuestion[];
  createdAt: number;
  updatedAt: number;
}

/** One of a harness's own text files for an agent, as the dashboard shows it. */
export interface HarnessFileView {
  id: string;
  label: string;
  description: string;
  format: "text" | "json" | "toml" | "yaml";
  /** True for a file the person added to the harness's folder of extra instructions, such as RULES.md. */
  extra?: true;
  /** For a JSON settings file: the settings the dashboard shows as controls. */
  form?: FormField[];
  /** The file's text. Empty when there is no file yet; null when it cannot be shown here. */
  content: string | null;
  /** Why it cannot be shown or changed here, when it cannot. */
  problem: string | null;
}

/** A harness Catervas knows, and whether a copy of it is installed on this machine. */
export interface HarnessView {
  id: string;
  name: string;
  /** One sentence on what the harness is. Absent when it has none. */
  description?: string;
  installed: boolean;
  version: string | null;
  /** False when agents cannot be created on it yet; `reason` says why. */
  supported: boolean;
  reason: string | null;
  /** True when an agent on this harness can be run in a container. */
  container: boolean;
  /** What the user's own existing setup of this harness holds, in words. Empty when there is none. */
  context: string[];
  /** How Catervas can install it here when it is not found: the fixed command it would run, and the makers' page. */
  install: { command: string; docs: string } | null;
  /** The effort levels a job's run on this harness can be given, from least to most, or null when it has none. */
  effort: { value: string; label: string }[] | null;
  /** True when agents on it can be given added instruction files, such as RULES.md, which it reads at every start. */
  extraFiles?: boolean;
  /** The command that brings the copy found here up to date, when it is too old for Catervas. */
  update?: string;
}

export interface SessionView {
  id: string;
  title: string | null;
  /** False once the agent has been restarted: the conversation is no longer open in the harness. */
  live: boolean;
  /** True when such a conversation can be picked up again simply by writing in it. */
  resumable: boolean;
  createdAt: number;
  /** When the person or the agent last wrote in it; its start for one nobody has written in yet. */
  lastActiveAt: number;
  /**
   * What is happening in it: the agent is working in it, the agent is waiting
   * for the person to allow something, or the agent has answered and nothing is
   * running. Null when nothing has been asked in it yet.
   */
  status: "working" | "waiting" | "done" | null;
  /**
   * True while the agent is not writing in it but still waits there on a result it asked for, such as a command it
   * left running or a wake-up it set; the harness takes the conversation up again by itself. Its status is then "working".
   */
  waitingForResult: boolean;
  /** True once the agent has pushed commits from it to a repository elsewhere. */
  pushed: boolean;
  /** The pull request the agent opened from it, if it opened one. */
  pullRequest: { url: string; number: number; state: PullRequestState } | null;
  /** The job whose run opened this conversation, or null for one the person opened. */
  job: { runId: string; name: string } | null;
  /** True for a conversation Catervas opened for a card or the goal, or where the agent hears from Catervas. */
  fromCatervas: boolean;
  /**
   * The choices the person made in this thread alone, by the harness's option id, such as Claude Code's "model".
   * `catervas.model` is a thread's choice from the Model center list. Left out when the thread follows the
   * agent's own choices.
   */
  choices?: Record<string, string>;
  modelPause?: { option: string; wanted?: string; reported?: string; legacy: boolean };
  /**
   * The harness's options as this thread last reported them, while it is open: its model, its effort and the effort
   * levels that model offers. Left out for a thread that is not open or reported none.
   */
  options?: HarnessOption[];
}

/** What the daemon keeps in memory about one agent while it runs. */
export interface Live {
  /** One current stamp and guide receipts per conversation, discarded on restart. */
  contextSessions: Map<string, { stamp?: Record<string, string>; guides: Map<string, number> }>;
  client: RunnerClient | null;
  busy: Set<string>;
  /** What each conversation still waits on after its reply ended, by conversation, as the harness last said. */
  waiting: Map<string, WaitingItem[]>;
  permissions: Map<string, PendingPermission>;
  /** The ways the harness offers to sign in, as it reported them when it started. */
  signInMethods: SignInMethod[];
  /** Whether the harness can pick up a conversation from before it was restarted. */
  canResume: boolean;
  /** Whether the harness can read a message in the middle of a turn, as its runner said when it started. */
  canSteer: boolean;
  /** Whether the harness can close a quiet thread and pick it up again, as its runner said when it started. */
  canRest: boolean;
  /** The threads open in the harness now, by Catervas's id, each with the time of its last sign of life. */
  awake: Map<string, number>;
  /** Harness session id -> Catervas session id, for the current run. */
  sessions: Map<string, string | null>;
  /** Harness session ids of conversations deleted in this run. What the harness still says in them is dropped. */
  deleted: Set<string>;
  ackPending: boolean;
  /** The commands the harness last said it understands. */
  commands: SlashCommand[];
  /**
   * Options the harness changed by itself in this run, such as its mode after a
   * plan was approved, where they now differ from the agent's own choice.
   */
  changedByHarness: Map<string, string>;
  /** The harness's options as each open thread last reported them, by Catervas's id for the thread. */
  threadOptions: Map<string, HarnessOption[]>;
  /** Commands that push or open a pull request, still running, by the harness's id for the call. */
  remoteCommands: Map<string, RemoteCommand>;
  /** The number of the latest tool call each conversation began in this run, by conversation. */
  lastToolCall: Map<string, number>;
}

/** Everything an agent can use: its own connections, and what it has from its workspace. */
export type AgentUses = {
  group: GroupSpec | null;
  connectors: { config: ConnectorConfig; holderId: string; inherited: boolean }[];
  skills: { name: string; dir: string; inherited: boolean }[];
  /**
   * The GitHub account it acts as. `repositories` is the workspace's choice of repositories when the account is the
   * workspace's, and null when every repository the account reaches may be used: when the person has not chosen, or
   * when the account is the agent's own.
   */
  github: { accountId: string; inherited: boolean; repositories: string[] | null } | null;
};

/** One repository a workspace's agents work on, as checked with GitHub when it is shown or connected. */
export type RepositoryConnection =
  | { fullName: string; status: "connected"; private: boolean }
  | { fullName: string; status: "failed"; reason: string };

/** A workspace's choice of repositories, as its GitHub panel shows it. */
export interface WorkspaceRepositories {
  /** The workspace's GitHub account, or null for none. */
  account: GitHubAccount | null;
  /** False while the person has not chosen, and the agents may use every repository the account reaches. */
  chosen: boolean;
  /** The repositories saved as the choice, or null while the agents may use every one. */
  connected: string[] | null;
  /** Each repository chosen, with what GitHub said about it just now. */
  repositories: RepositoryConnection[];
  /** Where on github.com Catervas's app is given more repositories, when the account signed in through it. */
  appSettingsUrl: string | null;
  /** The list reflects GitHub grants without a narrower workspace selection. */
  fromInstallation?: boolean;
}
