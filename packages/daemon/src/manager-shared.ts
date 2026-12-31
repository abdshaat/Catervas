import { OUTSIDE, withMarksShown, type ChatQuestion, type WorkspaceColour } from "@catervas/core";
import type { WaitingItem, AgentSpec, GroupSpec, ModelSourceKind, PermissionOption, SignInMethod, SlashCommand, ToolKind, AgentActivity, AgentState, HarnessOption } from "@catervas/core";
import type { FormField } from "@catervas/adapters";
import type { GitHubAccount } from "./github.js";
import type { DeletedPage, WorkspaceItemSummary } from "./items.js";
import type { ProjectRepository } from "./project-repository.js";
import type { RemoteCommands, PullRequestState } from "./remote.js";
import type { RunnerClient } from "./runner-client.js";
import type { WaitingMessageView } from "./waiting-messages.js";

// What the three parts of the manager share: the agent part in manager.ts, the workspace part in
// manager-workspaces.ts and the views that web calls are sent, in manager-views.ts.

export function harnessKeyKey(agentId: string): string {
  return `agent/${agentId}/harness-key`;
}

/**
 * Whoever holds a set of skills: one agent, or a group of agents that share them.
 */
export interface Holder {
  name: string;
  skills: string[];
  /** The folder with the holder's own copies of its skills. */
  skillsDir: string;
  /** Save a change to what it holds, and tell the dashboard. */
  save(patch: { skills?: string[] }): void;
}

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
  /** What the call was given, when the program sent it with its question, for a screen that does not hold the thread. */
  input?: string;
  /** Set when `input` is only the start of it: nobody can say yes to a part. */
  inputCut?: true;
  /** What the person must know before they allow it, in plain sentences, when Catervas knows of a danger. */
  warnings?: string[];
  options: PermissionOption[];
  /** The call that started the subagent that asks, when a subagent asks and not the agent itself. */
  askedBy?: string;
  /** A question of Personal email, which left Catervas. An open one closes when Catervas starts. */
  review?: "email" | "drafts";
  /** Set while Catervas answers it itself, which takes a moment: the person is not asked. */
  auto?: true;
  /** When it was asked, in milliseconds, so that Waiting on you can list the newest first. */
  askedAt?: number;
}

const INPUT_LIMIT = 4_000;
/** What a call was given, as its question shows it. A plan is left out, because the thread shows it as a text. */
export function askedInput(event: { input?: unknown; inWords?: string | undefined; toolKind?: ToolKind | undefined }): Pick<PendingPermission, "input" | "inputCut"> {
  if (event.toolKind === "switch_mode") return {};
  if (event.inWords !== undefined) return shown(event.inWords);
  if (event.input === undefined || event.input === null) return {};
  const outside = (event.input as Record<string, unknown>)[OUTSIDE] === true;
  // First, so that it is still there when the end of a long command is cut.
  const input = outside ? { [OUTSIDE]: true, ...(event.input as object) } : event.input;
  return shown(typeof input === "string" ? input : JSON.stringify(input, null, 2));
}
function shown(input: string): Pick<PendingPermission, "input" | "inputCut"> {
  const text = withMarksShown(input);
  return text.length > INPUT_LIMIT ? { input: text.slice(0, INPUT_LIMIT), inputCut: true } : { input: text };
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
  /** Set where the person lets it make and set up other agents of its workspace. */
  makesAgents?: true;
  /** Set for an agent that another agent made: which one, when and what for. */
  made?: { by: string; at: number; purpose: string };
  /** The group this agent is in, if any. */
  group: { id: string; name: string } | null;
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
  /** Set while its project folder is empty and the person chose repositories for its workspace: the chat says what comes. */
  projectRepository?: ProjectRepository;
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
  /**
   * A change that the running agent takes only at its next start. `itself` says that Catervas starts it again by
   * itself, once its work has ended.
   */
  restartWaiting?: { itself: boolean };
  activity: AgentActivity;
  /** True when the agent is "busy" only because a conversation waits on a result, and no reply is being written. */
  waitingForResult: boolean;
  error: string | null;
  pendingPermissions: PendingPermission[];
  /** The questions it asked inside its chats that wait for the person. Absent where Catervas offers no questions in the chat. */
  chatQuestions?: OpenChatQuestion[];
  /** What people wrote while the agent worked, oldest first, which goes when it is free. A daemon from before December 2026 has none. */
  waitingMessages?: WaitingMessageView[];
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
  /** The part of the text that Catervas put there when it made the agent, as long as nobody changed it. */
  builtIn?: string;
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

/** A pull request that an agent opened from a conversation, as Catervas last knew it. */
export interface SessionPullRequest {
  url: string;
  number: number;
  state: PullRequestState;
  /** Catervas cannot read it on GitHub, so that "open" is only what was last known. */
  unseen?: true;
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
  /** The newest pull request the agent opened from it, if it opened one. */
  pullRequest: SessionPullRequest | null;
  /** Every pull request the agent opened from it, oldest first. Left out when there are fewer than two. */
  pullRequests?: SessionPullRequest[];
  /** The branch the agent pushed last, while it has no pull request, with the page on GitHub that opens one. */
  branch?: { name: string; url: string };
  /** The job whose run opened this conversation, or null for one the person opened. */
  job: { runId: string; name: string } | null;
  /** True for a conversation Catervas opened for a card or the goal, or where the agent hears from Catervas. */
  fromCatervas: boolean;
  /** What the agent writes in it from the person's words, a job or a loop, until that is made. Left out in any other. */
  making?: "job" | "loop";
  /**
   * The choices the person made in this thread alone, by the harness's option id, such as Claude Code's "model". Left
   * out when the thread follows the agent's own choices.
   */
  choices?: Record<string, string>;
  modelPause?: { option: string; wanted?: string; reported?: string };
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
  /** The harness's options as each open thread last reported them, by Catervas's id for the thread. */
  threadOptions: Map<string, HarnessOption[]>;
  /** Follows the tool calls, for those that push or open a pull request. */
  remoteCommands: RemoteCommands;
  /** The number of the latest tool call each conversation began in this run, by conversation. */
  lastToolCall: Map<string, number>;
  /**
   * The open conversations that still hold an older configuration than the runner, by the program's ids, as the runner
   * last said. Each one rests when nothing goes on in it, and its next message picks it up with the new configuration.
   */
  stale: Set<string>;
  /**
   * The model key that a conversation in `stale` was opened with, by the program's id of the conversation, after the
   * agent moved to a key of another kind with no new start. Null for one that was opened with no key. A conversation
   * that is only stale for another change is not in here.
   */
  keyOf: Map<string, { centerId: string; sourceId: string; kind: ModelSourceKind; label: string } | null>;
}

/** Everything an agent can use: its own skills and GitHub account, and what it has from its workspace. */
export type AgentUses = {
  group: GroupSpec | null;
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
}
