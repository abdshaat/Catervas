import { isModeOption, isNoFreer, modeIn, modeName } from "./thread-mode.js";
import { SAVED_PERMISSIONS, connectedServices, instructionsAbove, namedModel, readSettings, savedPermissions, usesOwnAddress, withoutPermission, type ConnectedService } from "./program-settings.js";
import { MODEL_CHECK, READY, UNKNOWN, matchesReply, modelPause, openingSettings, startingEffort, startingModel } from "./thread-model.js";
import { conversationKey, type OldConversation } from "./storage.js";
import { dayOf, type UsageSession } from "./usage.js";
import { listMark, ownWordsTitle, readAttachmentNote, requestIsOpen, shortTitle, titleOfMessage, titleWithoutNote, withMarksShown, withoutWorkspaceNote, type ThreadReason, type ThreadRequest } from "@catervas/core";
import { ChatMessageReader, eventMark, firstWords, holdsWords, type ChatMark, type MessageHit } from "@catervas/core";
import { codexBrowserLogin, type SignInHandle, type SignInPrompt } from "./browser-sign-in.js";
import { codexLogin, codexPlan, codexTokens } from "./codex-plan.js";
import { bestPlaces } from "./context/codemap/places.js";
import { ContextCenter } from "./context/context-center.js";
import { LESSON_LIMITS, codemapForNote, contextFolderFiles, lessonLines, noteLessons, workflowsForNote, writeContextFolder } from "./context/delivery.js";
import { HistoryTrim } from "./history-trim.js";
import { adapterOf, checkKey, nodeHttp, testModelSource } from "./model-checks.js";
import type { AutomaticMessage, HttpFetch } from "@catervas/core";
import { dangersOf, plainAnswers, OWN_MODEL_ACCOUNT_REFUSAL, ownModelCredentialIn } from "@catervas/core";
import { attachmentKind, isKeyRefusal, isLimitRefusal, MODEL_SOURCE_INFO, MODEL_SOURCE_KINDS, modelKindOfKey, modelKindsWords, modelKindWords, type ModelCenterView, type ModelSource, type ModelSourceKind } from "@catervas/core";
import type { WorkspaceExports } from "./workspace-exports.js";
import { forgetVisibilitySecrets, handOverJobsFromVisibility } from "./jobs-from-visibility.js";
import { forgetEmailSecrets, forgetPersonalMail, mailDraftsKey, noteJobsFromEmail } from "./email-left.js";
import { archiveBoards, noteJobsFromBoard } from "./board-left.js";
import type { DesignSystem } from "./design-system.js";
import { isUtf8 } from "node:buffer";
import { EventEmitter } from "node:events";
import { tomlProblem, yamlProblem } from "./settings-text.js";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import {
  UnsafePlace,
  agentPlace,
  listAgentFolder,
  openAgentFile,
  readAgentFile,
  readAgentText,
  removeAgentPlace,
  writeAgentFile,
} from "@catervas/core/agent-files";
import { LARGE_JOURNAL, journalLines, numberOfLine } from "@catervas/core/event-journal";
import {
  answersYes,
  ensureBridge,
  builtinAdapters,
  getAdapter,
  listAdapters,
  retiredProgram,
  retiredProgramWords,
  type DetectedHarness,
  type HarnessAdapter,
  type HostInfo,
  type HarnessFile,
  type ModelKindLaunch,
  type ModelProxyWay,
} from "@catervas/adapters";
import {
  CONVERSATION_PLACEHOLDER,
  answersMessage,
  answerWords,
  readChatAnswers,
  type ChatAnswer,
  type ChatQuestion,
  DEFAULT_OWNER,
  OWNER,
  DEFAULT_PR_TEMPLATE,
  NEW_JOB_OPENING,
  newJobSettings,
  isUpkeepCommand,
  takesWorkspaceNote,
  withWorkspaceNote,
  agentPaths,
  type AgentEvent,
  type AgentExport,
  type AgentSpec,
  type MadeAgent,
  type AgentState,
  type CreateAgentInput,
  type CreateGroupInput,
  workspaceAgentName,
  type Workflow,
  type ReorderGroupsInput,
  type GroupSpec,
  type HarnessOption,
  type LiveConfig,
  type McpServerSpec,
  type PermissionOption,
  type SignInMethod,
  type SteerOutcome,
  type StoredEvent,
  type ToolKind,
  type UpdateAgentInput,
  type UpdateGroupInput,
  type ConversationOverview,
  type ActivityPage,
  type WorkspaceActivity,
} from "@catervas/core";
import type { AgentTerminal, AgentUsage, RunResult, RuntimeDriver } from "@catervas/runtimes";
import { CatervasError, ModeNotTaken, TooLittleMemory } from "./errors.js";
import { ActivityNotes } from "./activity-notes.js";
import { FolderAttachments, Uploads, attachmentNote, keepAttachmentsOutOfGit, type AttachmentDrop, type AttachmentFile } from "./attachments.js";
import { CallCheck } from "./access.js";
import { installerSaid, runInstall, whyInstallFailed } from "./install.js";
import type { GitHub } from "./github.js";
import { fewAtOnce } from "./asker.js";
import { afterCommand, pullRequestsIn, pullsOf, RemoteCommands, samePull, stateFrom, withPull, type PullRequestMark, type PushedBranch } from "./remote.js";
import { RepositoryFolders } from "./repository-folders.js";
import { WorkspaceFiles } from "./files.js";
import { ABOUT_PAGE_NAME, WELCOME_PAGE_EMOJI, WELCOME_PAGE_NAME, aboutHeading, welcomeOpening, welcomePageMarkdown } from "./welcome-page.js";
import { KeptOverviews } from "./kept-overviews.js";
import { createKnowledgeBase, DecisionsRecorder } from "./knowledge-base.js";
import { WorkspaceItems } from "./items.js";
import { formerConnections } from "./former-connections.js";
import { changedRequiredGuides, DESIGN_SYSTEM_TOOL_NAMES, overviewSources, WORKSPACE_CONNECTOR, type WorkspaceCaller } from "./workspace-mcp.js";
import { ARTIFACT_TOOL_NAMES, artifactCallIsForDesignSystem } from "./artifact-tools.js";
import { addWaitingLessons, proposalOrigin } from "./context/proposals.js";
import { ContextCleanup, workspaceRunner } from "./context/cleanup.js";
import { ContextLearn, learnReader } from "./context/learn.js";
import { CodemapBuilder } from "./context/codemap/builder.js";
import { githubSource } from "./context/codemap/github-source.js";
import { CodemapCheck, githubTree } from "./context/codemap/check.js";
import { timerWakeups } from "./wakeups.js";
import { placeInProject } from "./asked-text.js";
import { readAskedFile, readProjectFile, type MissingFile, type ProjectFileView } from "./project-file.js";
import { askedJob, type AskedNewJob } from "./workspace-jobs.js";
import type { JobsCaller } from "./jobs-mcp.js";
import { DiskProjectFolder, type ReadFile } from "./project-folder.js";
import type { LoopBook } from "./loop-book.js";
import { Questions } from "./question-settings.js";
import { AgentMaker, type AgentMakerHost } from "./agent-maker.js";
import { ProfileProblem } from "./agent-profile.js";
import { AGENTS_CONNECTOR, isAgentsCall, type AgentsCaller } from "./agents-mcp.js";
import { JOB_QUESTION, JOB_RUN_EFFORT, JOBS_CONNECTOR, JobRunner, saysUsageLimit, type AfterLimit, type JobLimits, type SessionChoices } from "./job-runs.js";
import { Notices, chatAgentOf, turnNews, type NoticeLimits } from "./notices.js";
import { JobBook, parseJobSave, type JobOwner } from "./job-book.js";
import { MARKER, skillDescription, skillName, syncSkills, syncSkillsLive, type Library, type SkillInfo } from "./library.js";
import type { HandedOver } from "./thread-tools.js";
import { SKILL_TEXT, isInside, readSkill, skillInstructions, type SkillContents, type SkillFolder } from "./skill-files.js";
import { chosenEcosystem, ECOSYSTEMS, ecosystemSection, hasEcosystemLines, withEcosystemLines, type Ecosystem } from "./ecosystems.js";
import { layOutSpace, readyMadeSpace, type ReadyMadeSpace } from "./ready-made-spaces.js";
import { briefing, briefingIn, withBriefing, withoutBriefing } from "./briefing.js";
import { withCurrentDefaults } from "./changed-instructions.js";
import { GuideReads } from "./guide-reads.js";
import { changedGuideLines, guidesInFull, guidesTold, projectContextLines, runNote, workspaceNote, type GuidesTold, type ProjectContext, type OverviewThread } from "./workspace-context.js";
import { generateName, newId } from "./names.js";
import { CONTINUE_AFTER_LIMIT_TEXT, LimitResumes } from "./limit-resumes.js";
import { ChatGptConnectors, writeCodexStart } from "./chatgpt-connectors.js";
import { ClaudeConnectors } from "./claude-connectors.js";
import { MessageSearch, type SearchedThread } from "./message-search.js";
import { readCodexAccount, type CodexAccount } from "./codex-account.js";
import { ModelCenter, modelSecretKey } from "./model-center.js";
import { chatGptAccount, chatGptAccountName, ChatGptRenewalError, needsRenewal, parseChatGptTokens, renewChatGpt, type ChatGptTokens } from "./chatgpt-pass.js";
import { RequestRefused, RunnerClient } from "./runner-client.js";
import { WorkspaceManager, type WorkspaceHost } from "./manager-workspaces.js";
import { ManagerViews, waitingSessions, waitsOnResult } from "./manager-views.js";
import {
  askedInput,
  harnessKeyKey,
  type AgentUses,
  type AgentView,
  type GroupView,
  type Holder,
  type HarnessFileView,
  type HarnessView,
  type Live,
  type OpenChatQuestion,
  type PendingPermission,
  type SessionView,
} from "./manager-shared.js";
import { WaitingMessages, type WaitingChoice, type WaitingHost } from "./waiting-messages.js";
import { REST_TIMES, ThreadRest, type Memory, type OpenThread, type RestTimes } from "./thread-rest.js";
import { Threads, type ThreadLiveFacts, type ThreadView } from "./threads.js";
import { ThreadNews } from "./thread-news.js";
import type { Making, ThreadMarks } from "./store-agent.js";
import type { WorkspaceNotice } from "./store-workspace.js";
import { isThreadToolName } from "./thread-tools.js";
import { runMayUse } from "./run-tools.js";
import { githubLines, type GitHubFacts } from "./github-note.js";
import { COPY_LIMIT_MS, COPY_SCRIPT, ProjectRepositories } from "./project-repository.js";
import { readPullRequestChanges, type PullRequestChanges } from "./pull-request-changes.js";
import { mergePullRequest } from "./pull-request-merge.js";
import { mayAsk, ThreadPullRequests, threadBranch } from "./thread-pull-requests.js";
import { DEFAULT_JOB_EFFORT, newJobId, type AgentRecord, type InterruptSource, type SessionRecord, type Store } from "./store.js";
import type { Secrets } from "./vault.js";
import { sameToken } from "./owner-token.js";

export { CatervasError };
export type { AgentView, GroupView, HarnessFileView, HarnessView, OpenChatQuestion, PendingPermission, SessionView } from "./manager-shared.js";

/** A skill in an agent's own home folder, as its Skills tab lists it. */
export interface HomeSkill {
  name: string;
  description: string;
  /** True when Catervas Skills has it. */
  onShelf: boolean;
  /** True when the shelf has an older one that came from this agent. */
  changed: boolean;
  /** Why it cannot go on the shelf, in a sentence for the person, or null when it can. */
  cannot: string | null;
}

/** The ready-made skills every agent is given, so that it can read and change the files a person attaches. */
export const FILE_SKILLS = ["pdf", "docx", "xlsx", "pptx"] as const;
/** The mark, beside an agent's own skills, that says it has been given them. */
const FILE_SKILLS_GIVEN = ".catervas-file-skills";
/** The most folders in one skills folder of an agent that are read as skills, by name. An agent can make very many. */
const MOST_HOME_SKILLS = 500;
/** How long after the last deletion of a thread or an agent the journal of the database is emptied. */
const JOURNAL_AFTER_MS = 1_000;
const JOURNAL_AGAIN_MS = 60_000;
/** How long a restart to connect something waits for the agent's open turns to stop. */
const TURN_END_WAIT_MS = 5_000;
/** How long an agent program has to close a quiet thread. */
const REST_TIMEOUT_MS = 20_000;
/** How long a message that nobody would send again waits while other threads use the computer's memory. */
const MEMORY_WAIT_MS = 60 * 60_000;
/** How often an agent whose threads start and end replies is told of. */
const TOLD_EVERY_MS = 100;
/** How long what GitHub said about a pull request is taken as still true. */
const PULL_REQUEST_FRESH_MS = 60_000;
/**
 * How much of a conversation the dashboard is given at a time: this many
 * turns, or fewer when they hold more than this many events. One answer can
 * be hundreds of events, because it arrives in small pieces.
 */
const HISTORY_TURNS = 10;
const HISTORY_EVENTS = 1_500;
/** How many events the message tree reads before it lets other work go on. */
const MARK_EVENTS = 2_000;

/** What an agent is told after it was restarted in the middle of a task to connect something. */
export function carryOnMessage(connectors: string[]): string {
  const names = connectors.join(", ");
  return (
    `You were restarted just now so that ${connectors.length === 1 ? "a new connection" : "new connections"} ` +
    `(${names}) could take effect. This interrupted the task you were working on. ` +
    "Carry on with it from where you stopped."
  );
}

/**
 * What an agent is told after it was stopped in the middle of a task by
 * something other than the person stopping it, and has been started again.
 */
export function carryOnAfterStopMessage(asked: boolean): string {
  return (
    (asked
      ? "You were restarted just now, which interrupted the task you were working on. "
      : "You stopped unexpectedly in the middle of a task, for example because the computer was restarted, " +
        "and have just been started again. ") +
    "The step you were in the middle of may or may not have been finished, so check what is already done " +
    "before you repeat anything. Then carry on with the task from where you stopped."
  );
}

/**
 * What an agent is told in a conversation whose reply had ended while it still waited on a command it left
 * running in the background, or on a wake-up it set, when a restart stopped that. Nothing would ever take the
 * conversation up again by itself, so the task would stop without a word.
 */
export function carryOnWaitingMessage(cause: "asked" | "connect" | "unexpected", connectors: string[] = []): string {
  const restarted =
    cause === "unexpected"
      ? "You stopped unexpectedly, for example because the computer was restarted, and have just been started again."
      : cause === "connect"
        ? `You were restarted just now so that ${connectors.length === 1 ? "a new connection" : "new connections"} (${connectors.join(", ")}) could take effect.`
        : "You were restarted just now.";
  return (
    `${restarted} This conversation was waiting on a command you left running in the background, or on a wake-up ` +
    "you set, and the restart stopped it, so it will not report back. Check what it had done, run it again if it " +
    "is still needed, and then carry on with the task from where you stopped."
  );
}

/** What an agent is told when it goes on in a conversation whose open question to the person a restart closed. */
export function carryOnQuestionMessage(): string {
  return (
    "Catervas was restarted while a question for the person was open in this conversation, and that closed the question without an answer. " +
    "Ask the person again if you still need the answer. Then carry on with the task from where you stopped."
  );
}

/** Where the key of a saved harness account is kept in the vault. */
function accountKeyKey(accountId: string): string {
  return `account/${accountId}/key`;
}

/**
 * Whether a tool's own name, as a harness gives it, is read_goal or report_goal of the workspace connection:
 * the connection's name and the tool's, joined as harnesses join them, and nothing else. Claude Code writes
 * "mcp__catervas-workspace__report_goal". They only read or note how the workspace's goal stands.
 */
export function isGoalToolName(name: string | undefined): boolean {
  if (typeof name !== "string") return false;
  const match = /^(?:mcp__)?([a-z0-9-]+)(?:__|[.:/])([a-z_]+)$/.exec(name);
  return match !== null && match[1] === WORKSPACE_CONNECTOR && (match[2] === "report_goal" || match[2] === "read_goal");
}

/**
 * Whether a tool's own name is give_file or export_page of the workspace connection, which ask nobody: the file only
 * goes from the agent's project folder, or from a page of the workspace, to the person, inside Catervas.
 */
export function isGiveFileToolName(name: string | undefined): boolean {
  if (typeof name !== "string") return false;
  const match = /^(?:mcp__)?([a-z0-9-]+)(?:__|[.:/])([a-z_]+)$/.exec(name);
  return match !== null && match[1] === WORKSPACE_CONNECTOR && (match[2] === "give_file" || match[2] === "export_page");
}

/**
 * Whether a tool's own name is one of the Design System's tools of the workspace connection, which ask nobody: they
 * only read and change the workspace's design system, which the person sees and changes in the app, and the person
 * asked for it to be filled. Asking for each call would stop the agent dozens of times for one design.
 */
export function isDesignSystemToolName(name: string | undefined): boolean {
  if (typeof name !== "string") return false;
  const match = /^(?:mcp__)?([a-z0-9-]+)(?:__|[.:/])([a-z_]+)$/.exec(name);
  return match !== null && match[1] === WORKSPACE_CONNECTOR && DESIGN_SYSTEM_TOOL_NAMES.has(match[2]!);
}

/**
 * The artifact tool a tool's own name is, of the workspace connection, or null (plan "Artifacts", 19 December 2026).
 * Such a tool asks nobody when its call is about a design system, as the Design System's tools do, and asks as the page
 * tools do when it is about a document; which of them is read from the call's input (`artifactCallIsForDesignSystem`).
 */
export function artifactToolOf(name: string | undefined): string | null {
  const tool = workspaceToolOf(name);
  return tool !== null && ARTIFACT_TOOL_NAMES.has(tool) ? tool : null;
}

/** The tool of the workspace connection that a tool's own name is, or null for any other. */
function workspaceToolOf(name: string | undefined): string | null {
  const match = typeof name === "string" ? /^(?:mcp__)?([a-z0-9-]+)(?:__|[.:/])([a-z_]+)$/.exec(name) : null;
  return match !== null && match[1] === WORKSPACE_CONNECTOR ? match[2]! : null;
}

/**
 * Whether a tool's own name is ask_in_chat, ask_to_sign_in or show_in_chat of the workspace connection, which ask nobody
 * either: they only show the agent's questions, a Sign in button or a card that opens an item, to the person in the
 * agent's own chat. Asking first would put an approval on Waiting on you,
 * which questions in the chat are meant to stay off (owner, 26 November 2026).
 */
export function isAskInChatToolName(name: string | undefined): boolean {
  if (typeof name !== "string") return false;
  const match = /^(?:mcp__)?([a-z0-9-]+)(?:__|[.:/])([a-z_]+)$/.exec(name);
  return match !== null && match[1] === WORKSPACE_CONNECTOR && (match[2] === "ask_in_chat" || match[2] === "show_in_chat");
}

/** How the id of an approval request begins when Catervas itself asks it, and not the harness. */
const OWNER_QUESTION = "catervas-ask-";
/** How the id of a card of questions an agent asked inside its chat with ask_in_chat begins. */
const CHAT_QUESTION = "chatq-";

/** What a stand-in model key holds after its kind's start: it marks the key as Catervas's, before the agent's secret. */
const MODEL_STAND_IN_MARK = "catervas-standin-";

/**
 * The place of a key in the address that an agent calls its model at, since live configuration (owner, 30 December
 * 2026): it names no key, so Catervas puts the key that the agent thinks with at that moment on each call. An agent
 * can then move to another key of the same kind while its program runs on.
 */
const CURRENT_SOURCE = "current";

/**
 * For how long a refusal that an agent's program reports is taken as the one that the maker gave to a call just
 * before. A program reports the refusal right after the last call that it tried, so the time only has to cover a
 * busy computer.
 */
const REFUSED_CALL_MS = 15_000;

/** For how long a move at a usage limit waits for the program to end the reply that was refused. */
const REFUSED_REPLY_END_MS = 10_000;

function proxySecretKey(agentId: string): string {
  return `agent/${agentId}/proxy-secret`;
}

interface ManagerEvents {
  event: [agentId: string, stored: StoredEvent];
  /** With `newsFollows`, only some threads of the agent changed, and `threads` gives those a moment later. */
  agent: [view: AgentView, newsFollows?: boolean];
  /** Sent with every group whenever a group, or who is in one, has changed. */
  groups: [views: GroupView[]];
  removed: [agentId: string];
  /** What a workspace's agents spent on model use changed. */
  spending: [groupId: string];
  /** An agent's Model center changed: its workspace, for the dashboards that show it, and the agent. */
  "model-center": [groupId: string, agentId: string];
  /** The Claude account of an agent, its connectors or a sign-in under way changed. */
  "claude-connectors": [agentId: string];
  "chatgpt-connectors": [agentId: string];
  /** An agent of a workspace did something that the workspace's record notes. */
  activity: [groupId: string];
  /** A thread may have changed. `message` is the text for the live readers, made once and only when one asks for it. */
  threads: [groupId: string, agentId: string, sessionId: string, message: () => string];
  /** The marks of an agent's lists of threads, for the readers to compare with their own (thread-news.ts). */
  "threads-check": [groupId: string, agentId: string, message: () => string];
  /** A workspace's notices from Catervas changed (gap 3 of the threads plan). */
  notices: [groupId: string];
}

/** What adding an ecosystem gave an agent, and what became of its instructions. */
export interface EcosystemAdded {
  agent: AgentView;
  /** The skills given now; what the agent could already use is not among them. */
  skills: string[];
  /** Whether the instructions were written, were there already, found no room, or the agent's program has no such file. */
  instructions: "written" | "already" | "no-room" | "no-file";
}

export interface ManagerOptions {
  catervasHome: string;
  /** How long after a reply ends Catervas looks whether to send "Continue" in its thread. Three seconds when left out. */
  threadContinueMs?: number;
  /** How long save_agent waits for the person before it lets its agent go on. For tests. */
  agentAnswerWaitMs?: number;
  store: Store;
  runtimes: Partial<Record<AgentSpec["runtime"]["type"], RuntimeDriver>>;
  /** Docker when it did not answer in time: once it is known whether it runs here, and null where it does not. */
  docker?: Promise<RuntimeDriver | null>;
  /** The opening of the address that agents in containers reach Catervas at, which comes after Catervas listens. */
  door?: () => Promise<void> | undefined;
  /** The first port of the first block given to an agent. Tests give each run its own, apart from a real Catervas's. */
  portBase?: number;
  /** The real user's environment and home, where installed harnesses are looked for. */
  host: HostInfo;
  library: Library;
  vault: Secrets;
  /** How the connection tests of the Model center reach the makers; tests give a fixture. */
  modelHttp?: HttpFetch;
  github: GitHub;
  /** Where repositories are cloned from, and the program git calls for an agent's sign-in. */
  cloneUrl: string;
  credentialHelper: string;
  /** The daemon's own address, which agents use to reach Catervas's own tools. */
  baseUrl: () => string;
  /** When threads rest, and what the computer's memory is. Set by tests. */
  threadRest?: { times?: Partial<RestTimes>; memory?: () => Promise<Memory | null> };
  /** The address at which an agent in a container can reach the daemon, if there is one. */
  containerBaseUrl: () => string | null;
  /** How long the harness has to pick a conversation up again. Tests make it short. */
  loadTimeoutMs?: number;
  /** The limits on a job's run and the clock its schedule is read against. Tests change both. */
  jobs?: { limits?: Partial<JobLimits>; now?: () => number };
  /** The limits on handing Catervas's notices to agents. Tests change them. */
  notices?: { limits?: Partial<NoticeLimits>; now?: () => number };
}

const DETECTION_TTL_MS = 30_000;
const JUST_FOUND_MS = 5_000;
/** How long a switch of a Claude connector waits for the next one, before the agent starts again. */
const ACCOUNT_RESTART_WAIT_MS = 1_500;
/** An old conversation with more events than this is deleted in parts, because in one step it would hold up everybody. */
const LONG_CONVERSATION = 5_000;
/**
 * Where agents' blocks of ports begin. This sits below the range operating
 * systems hand out by themselves for short-lived connections, so that a port
 * in an agent's block is not taken by something unrelated at the wrong moment.
 */
const PORT_BASE = 21_000;

/** What the runner answers to a message for a conversation that works on another one (packages/runner/src/main.ts). */
const STILL_WORKING = "This session is still working on its last message.";
/** "Locked": the message was not taken, and can go when the reply that is written now has ended. The dashboard knows it. */
const STILL_WORKING_STATUS = 423;
const NOT_RUNNING = "The agent is not running. Start it first.";

/** Set once a Catervas without connectors of its own has started, so that agents from before start again one time. */
const CONNECTORS_LEFT_KEY = "connectors-left";
/** Where Catervas keeps that an agent still has to start again for a change of its connections: a text, or a list as JSON. */
const accountRestartKey = (agentId: string) => `account-restart/${agentId}`;
/** Where Catervas keeps that the person has written to an agent. */
const heardPersonKey = (agentId: string) => `heard-person/${agentId}`;
/** Where Catervas keeps that a changed skill waits for the end of a running agent's work, or of its start. */
const skillsLaterKey = (agentId: string) => `skills-later/${agentId}`;
/** Where Catervas keeps what an agent's run began without: a RestartNote. */
const restartWaitingKey = (agentId: string) => `restart-waiting/${agentId}`;
/** What the agent's program took at its start and cannot take while it runs, as `startBoundOf` gives it. */
const startBoundKey = (agentId: string) => `start-bound/${agentId}`;

/** What waits for the next start of a run. An older Catervas kept only the number of the run, for any change. */
interface RestartNote {
  /** The run, by its number. A note of an earlier run says nothing. */
  epoch: number;
  /** The choices that this run began with, as `takenAtStart` writes them. Set at the first change of one of them. */
  began?: string;
  /** Something else changed too, such as a permission taken away, which Catervas cannot compare with what the run began with. */
  other?: true;
  /** The person closed the notice, and nothing changed since. */
  closed?: true;
}

/** The choices that an agent is given only at a start. */
const takenAtStart = ({ approvals, toolchains, runtime, prTemplate, makesAgents }: AgentSpec) =>
  JSON.stringify([approvals, toolchains, runtime, prTemplate, makesAgents]);

/** Set once every agent that a person made was let make agents, which was off for each agent until 30 December 2026. */
const AGENTS_MAKE_AGENTS_KEY = "agents-make-agents";
const PORT_BLOCK = 20;
/** How long an agent on this computer waits for the ports that Docker holds. A well Docker answers in some 20 ms. */
const DOCKER_PORTS_MS = 2_000;
/** A harness file larger than this is not shown for editing. */
const HARNESS_FILE_LIMIT = 256 * 1024;
/**
 * A file a person adds to the harness's folder of extra instructions, such as
 * RULES.md, has an id of this beginning followed by its name.
 */
export const EXTRA_FILE_PREFIX = "extra:";
/** An added file's name: a plain name ending in .md, so it can never lead into another folder. */
const EXTRA_FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9 _.-]{0,60}\.md$/i;
/** At most this many added files are kept for one agent. */
const EXTRA_FILE_COUNT = 50;
/** Skill files larger than this are left out of an export. */
const EXPORT_FILE_LIMIT = 256 * 1024;
/**
 * How a new agent is told to write to the person it works for. It is put into
 * the agent's instructions file when the agent is made, where it can be read,
 * changed or removed like anything else in that file.
 */
export const DEFAULT_INSTRUCTIONS_PATH = fileURLToPath(
  new URL("../assets/default-instructions.md", import.meta.url),
);
/** The line that opens the default instructions, so that they are never added twice. */
const DEFAULT_INSTRUCTIONS_MARK = "<!-- catervas:voice -->";
function hasDefaultInstructions(content: string): boolean {
  return content.includes(DEFAULT_INSTRUCTIONS_MARK);
}

/** The first line of a file Catervas writes into an agent's folder and replaces at every start. */
const WRITTEN_MARK = "# Written by Catervas. It is replaced whenever the agent starts.";

/** The Model center source a running agent was started with. */
interface ModelInUse {
  centerId: string;
  sourceId: string;
  kind: ModelSourceKind;
  label: string;
  /** The agent's program calls its model at an address that names no key, so the key can change while it runs. */
  live?: boolean;
  /**
   * The keys of other kinds that the agent thought with before moves with no new start, by their kind. A reply that
   * was under way at a move still calls the address of its kind, until its thread is picked up with the key of now.
   */
  before?: Partial<Record<ModelSourceKind, string>>;
}

/** A model maker's refusal of a reply. */
interface ModelRefusal {
  sessionId: string | null;
  message: string;
  /** The words that can give the reset time, the most certain first. */
  timeWords: string[];
  /** When the maker refused, and the number of that event in the agent's history. */
  at: number;
  seq: number;
  /** The program had started the turn by itself, such as after a subagent ended, so the refusal answers no message. */
  ownTurn: boolean;
  /** The source that refused. The agent can be on another one by the time the refusal is looked at. */
  inUse: ModelInUse;
}

/**
 * When a rest at a limit ends, in words on this computer's clock, where the person reads it: "4:05 PM", with the day
 * when it is not today, such as "Mon 9:05 AM".
 */
export function restEndWords(until: number, now: number): string {
  const time = new Date(until).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  const sameDay = new Date(until).toDateString() === new Date(now).toDateString();
  return sameDay ? time : `${new Date(until).toLocaleDateString("en-US", { weekday: "short" })} ${time}`;
}

/** Whether a harness option is a model choice. */
function isModelOption(option: Pick<HarnessOption, "id" | "category">): boolean {
  return option.category === "model" || (option.category == null && option.id === "model");
}

/**
 * Whether a harness option is one each thread keeps for itself: its model and its effort (owner, 19 December 2026),
 * and its mode (owner, 29 December 2026). The agent's own is what a new thread opens with.
 */
function isThreadOption(option: Pick<HarnessOption, "id" | "category">): boolean {
  return isModelOption(option) || isModeOption(option) || option.category === "thought_level" || (option.category == null && option.id === "effort");
}

/** Owns every agent's lifecycle. Each agent moves through it independently of the others. */
export class AgentManager extends EventEmitter<ManagerEvents> {
  private readonly portBase: number;
  private readonly store: Store;
  /** Whether a call to the service may go on. */
  readonly callCheck: CallCheck;
  private readonly catervasHome: string;
  /** Files uploaded for messages not sent yet. */
  readonly uploads: Uploads;
  /** Where a message's files are saved for its agent. */
  private readonly attachments: AttachmentDrop;
  private readonly runtimes: ManagerOptions["runtimes"];
  /** Resolves when it is known whether Docker runs here. */
  private readonly dockerKnown: Promise<void>;
  private readonly door: ManagerOptions["door"];
  /** The agents that Catervas is reaching at its start (see `boot`). */
  private readonly reaching = new Map<string, Promise<void>>();
  private allReached: Promise<void> = Promise.resolve();
  /** Those that went down, that nobody meant to be stopped, and that were found late (see `startAgents`). */
  private readonly toStart: string[] = [];
  private readonly live = new Map<string, Live>();
  private readonly locks = new Map<string, Promise<unknown>>();
  private readonly repositoryFolders = new RepositoryFolders();
  /** Conversations being picked up again right now, so that two messages do not both try. */
  private readonly resuming = new Map<string, Promise<SessionRecord>>();
  private readonly overviews: KeptOverviews;
  /** Questions to GitHub about a conversation's pull request that are under way, by "<agent id> <conversation id>". */
  private readonly pullRequestChecks = new Map<string, Promise<void>>();
  /** Merges that the person asked for and that are under way, by "<address> <commit> <target>". */
  private readonly merges = new Map<string, Promise<{ state: "merged" }>>();
  /** At most ten questions to GitHub about pull requests at the same time. */
  private readonly pullRequestTurn = fewAtOnce(10);
  /**
   * Restarts that bring in a new connection, by agent. While one runs, the
   * names of connectors that change in the meantime wait in `again` for one
   * more restart after it.
   */
  private readonly connectionRestarts = new Map<string, { again: string[]; done: Promise<void> }>();
  /** Agents whose harness cannot pick a conversation up again, waiting for their task to end before such a restart. */
  private readonly restartWhenIdle = new Map<string, string[]>();
  private readonly host: HostInfo;
  private readonly library: Library;
  private readonly vault: Secrets;
  private readonly modelHttp: HttpFetch;
  private readonly github: GitHub;
  private readonly cloneUrl: string;
  private readonly credentialHelper: string;
  private readonly baseUrl: () => string;
  /** Each agent's keys and subscriptions, and the order it uses them in. See ModelCenter. */
  readonly modelCenter: ModelCenter;
  /** What Catervas asks the person beside the questions of an agent's own mode. */
  readonly questions: Questions;
  /** The connectors of the person's own Claude account that each agent may use. See ClaudeConnectors. */
  readonly claudeConnectors: ClaudeConnectors;
  private readonly messageSearch: MessageSearch;
  /** The connectors and skills of the person's own ChatGPT account that each agent may use. See ChatGptConnectors. */
  readonly chatgptConnectors: ChatGptConnectors;
  /** Agents about to start again for a change of those connectors, so that several switches give one restart. */
  private readonly accountRestarts = new Map<string, { timer: ReturnType<typeof setTimeout>; what: string[]; needsStart: boolean; newPlan: boolean; live: boolean }>();
  readonly limitResumes: LimitResumes;
  /** What people wrote while an agent worked, which goes when it is free. */
  private readonly waitingMessages: WaitingMessages;
  private checkingLimitResumes = false;
  /** The look every few minutes at the shared ChatGPT plans in use. */
  private readonly planRenewal: ReturnType<typeof setInterval>;
  /** The Model center source each running agent was started with, by agent. */
  private readonly modelInUse = new Map<string, ModelInUse>();
  /** Agents that are being moved to the next source, so that one refusal moves them once. */
  private readonly modelMoving = new Set<string>();
  /** The last message a person sent in each conversation, by "agent conversation", to send again after a move. */
  private readonly lastPrompts = new Map<string, { text: string; automatic?: AutomaticMessage; keepsQuestions?: boolean }>();
  /** Conversations, by agent and conversation, whose next message to the agent keeps the open cards of questions. */
  private readonly keepingQuestions = new Set<string>();
  private readonly loadTimeoutMs: number | undefined;
  private readonly containerBaseUrl: () => string | null;
  private readonly detections = new Map<string, { at: number; found: DetectedHarness | null }>();
  private detaching = false;

  constructor(options: ManagerOptions) {
    super();
    this.store = options.store;
    this.overviews = new KeptOverviews(this.store);
    this.limitResumes = new LimitResumes(this.store);
    this.callCheck = new CallCheck(options.store);
    this.catervasHome = options.catervasHome;
    this.uploads = new Uploads(path.join(options.catervasHome, "uploads"), Date.now, () => this.waitingMessages.files());
    this.waitingMessages = new WaitingMessages(this.store, this.waitingHost());
    this.attachments = new FolderAttachments((agentId) => agentPaths(agentId, options.catervasHome).workspace);
    this.runtimes = { ...options.runtimes };
    this.dockerKnown = (options.docker ?? Promise.resolve(null)).then((docker) => {
      if (docker) this.runtimes.docker = docker;
    });
    this.door = options.door;
    this.portBase = options.portBase ?? PORT_BASE;
    this.host = options.host;
    this.library = options.library;
    this.vault = options.vault;
    this.github = options.github;
    this.cloneUrl = options.cloneUrl;
    this.credentialHelper = options.credentialHelper;
    this.baseUrl = options.baseUrl;
    this.modelCenter = new ModelCenter(this.store, this.vault);
    this.questions = new Questions(this.store);
    let waitedForUnseen = this.questions.view().unseenPullRequests;
    this.questions.on("changed", ({ unseenPullRequests }) => {
      if (waitedForUnseen === unseenPullRequests) return;
      waitedForUnseen = unseenPullRequests;
      this.tellUnseenThreads();
    });
    this.messageSearch = new MessageSearch(this.store);
    this.claudeConnectors = new ClaudeConnectors({
      hostSetting: (key) => this.store.hostSetting(key),
      setHostSetting: (key, value) => this.store.setHostSetting(key, value),
      run: (agentId, args, timeoutMs, more) => this.runClaude(agentId, args, timeoutMs, more),
      signIn: (agentId) => this.openClaudeSignIn(agentId),
      addSource: (agentId, account, place) => {
        if (!this.claudeSource(agentId)) this.modelCenter.addSignIn(agentId, account, place);
      },
      removeSource: (agentId) => this.dropClaudeSource(agentId),
      useSource: (agentId) => {
        const { order } = this.modelCenter.read(agentId);
        const own = this.claudeSource(agentId);
        if (own && !order.includes(own.id)) this.modelCenter.setOrder(agentId, [...order, own.id]);
      },
      source: (agentId) => {
        const own = this.claudeSource(agentId);
        const rests = own?.limitedUntil ?? null;
        return { otherKey: this.hasOtherModelKey(agentId), limitedUntil: rests !== null && rests > Date.now() ? rests : null };
      },
      changed: (agentId) => {
        this.emit("claude-connectors", agentId);
        // The Model center and the chat say which access the agent thinks with.
        this.emitModelCenter(agentId);
      },
      restart: (agentId, why) => this.restartForAccount(agentId, "the connectors of the person's Claude account", why),
      elsewhere: (agentId) => this.agentsElsewhere(agentId).filter(({ spec }) => this.offersClaudeConnectors(spec)).map(({ spec }) => this.asKnown(spec)),
    });
    this.chatgptConnectors = new ChatGptConnectors({
      hostSetting: (key) => this.store.hostSetting(key),
      setHostSetting: (key, value) => this.store.setHostSetting(key, value),
      plan: (agentId) => this.chatgptPlan(agentId),
      read: (agentId, sourceId, first) => this.readChatGptAccount(agentId, sourceId, first),
      useSource: (agentId, sourceId) => {
        const { order } = this.modelCenter.read(agentId);
        if (!order.includes(sourceId)) this.modelCenter.setOrder(agentId, [...order, sourceId]);
      },
      changed: (agentId) => this.emit("chatgpt-connectors", agentId),
      elsewhere: (agentId) => this.agentsElsewhere(agentId).filter(({ spec }) => this.offersChatGptConnectors(spec)).map(({ spec }) => this.asKnown(spec)),
      accountOf: (agentId, sourceId) => chatGptAccount(this.vault.get(modelSecretKey(agentId, sourceId))),
      restart: (agentId) => this.restartForAccount(agentId, "the connectors and skills of the person's ChatGPT account"),
    });
    this.on("model-center", (_groupId, agentId) => {
      // The tab ChatGPT Connectors names the plan of the Model center.
      const spec = this.store.getAgent(agentId)?.spec;
      if (spec && this.offersChatGptConnectors(spec)) this.emit("chatgpt-connectors", agentId);
      // Clear now, not on the timer: a person can switch off and on between two checks.
      if (!this.modelCenter.read(agentId).continueAfterLimit) this.limitResumes.clearAgent(agentId);
    });
    this.modelHttp = options.modelHttp ?? nodeHttp;
    this.planRenewal = setInterval(() => this.renewSharedPlans(), 5 * 60_000);
    this.planRenewal.unref?.();
    this.containerBaseUrl = options.containerBaseUrl;
    this.loadTimeoutMs = options.loadTimeoutMs;
    this.views = new ManagerViews({
      store: this.store,
      catervasHome: this.catervasHome,
      github: this.github,
      host: {
        live: this.live,
        liveState: (agentId) => this.liveState(agentId),
        uses: (spec) => this.uses(spec),
        repositories: (agentId) => this.repositories(agentId),
        projectRepository: (agentId) => this.projectRepositories.view(agentId),
        jobQuestions: (agentId) => this.jobQuestions(agentId),
        chatQuestions: (agentId) => this.chatQuestions(agentId),
        seenPull: (agentId, pull) => this.threads.seenPull(agentId, pull),
        waitingMessages: (agentId) => this.waitingMessages.list(agentId),
        offersClaudeConnectors: (spec) => this.offersClaudeConnectors(spec),
        offersChatGptConnectors: (spec) => this.offersChatGptConnectors(spec),
        restartWaiting: (record, idle) => this.restartWaiting(record, idle),
        usesOwnAddress: (spec) => this.usesOwnAddress(spec),
        get workspaces() {
          return workspaces();
        },
      },
    });
    const workspaces = (): WorkspaceManager => this.workspaces;
    this.workspaces = new WorkspaceManager({
      store: this.store,
      catervasHome: this.catervasHome,
      vault: this.vault,
      github: this.github,
      jobs: options.jobs,
      notices: options.notices,
      host: {
        emit: ((event: "groups" | "notices", value: GroupView[] | string) =>
          event === "groups" ? this.emit("groups", value as GroupView[]) : this.emit("notices", value as string)) as WorkspaceHost["emit"],
        record: (agentId) => this.record(agentId),
        writeGitIdentity: (spec) => this.writeGitIdentity(spec),
        skillsChanged: (agentId) => this.skillsChanged(agentId),
        attachSkillTo: (holder, name) => this.attachSkillTo(holder, name),
        detachSkillFrom: (holder, name) => this.detachSkillFrom(holder, name),
        views: this.views,
        changed: (agentId) => this.changed(agentId),
      },
      agents: {
        threadsOf: (groupId) =>
          this.workspaceThreads(groupId).map((thread) => ({ agentName: thread.agentName, title: thread.title, createdAt: thread.createdAt, settled: thread.state.settled, requests: thread.requests })),
        startThread: (agentId, title, text) => this.startThread(agentId, title, text),
        runThread: (agentId, sessionId, name, moment, words) => this.threads.runMoment(agentId, sessionId, name, moment, words),
        start: (agentId) => this.start(agentId),
        stop: (agentId) => this.stop(agentId),
        restart: (agentId) => this.restart(agentId),
        settled: (agentId) => this.locked(agentId, async () => undefined),
        connecting: (agentId) => this.connectionRestarts.has(agentId),
        busy: (agentId) => (this.store.getAgent(agentId)?.state === "running" ? [...this.liveState(agentId).busy] : []),
        hasQuestion: (agentId, id) => this.liveState(agentId).permissions.has(id),
        waitsForYes: (agentId, sessionId) =>
          [...this.liveState(agentId).permissions.values()].find((each) => each.sessionId === sessionId && !each.auto && !each.id.startsWith(JOB_QUESTION))?.id ?? null,
        newSession: (agentId, choices) => this.newSession(agentId, choices),
        prompt: (agentId, sessionId, text) => this.prompt(agentId, sessionId, text),
        afterLimit: (agentId) => this.runAfterLimit(agentId),
        promptNotices: (agentId, sessionId, text, messageIds) => this.promptNotices(agentId, sessionId, text, messageIds),
        acceptedNotices: (agentId, messageIds) => this.store.acceptedTeamMessages(agentId, messageIds),
        endTurn: (agentId, sessionId) => this.endTurn(agentId, sessionId),
        append: (agentId, sessionId, event) => this.append(agentId, sessionId, event),
        resolvePermission: (agentId, id, optionId) => this.resolvePermission(agentId, id, optionId),
        changed: (agentId) => this.changed(agentId),
        effortLevels: (agentId) => this.effortLevels(agentId),
        modelChoices: (agentId) => this.modelChoices(agentId),
        jobShelf: () => this.jobShelf(),
        jobShelfFor: (groupId) => this.library.shownTo(this.workspaces.members(groupId).map((member) => member.id)),
        lendJobSkills: (agentId, runId, names) => this.lendJobSkills(agentId, runId, names),
        takeBackJobSkills: (agentId, runId) => this.takeBackJobSkills(agentId, runId),
        runJobCode: (agentId, code, options) => this.runJobCode(agentId, code, options),
        forgetJobKeys: (jobId) => this.vault.removePrefix(`agent/${jobId}/`),
      },
    });
    this.jobs = this.workspaces.jobs;
    this.jobBook = this.workspaces.jobBook;
    this.loops = this.workspaces.loops;
    this.agentMaker = new AgentMaker(this.makerHost(), options.agentAnswerWaitMs);
    this.notices = this.workspaces.notices;
    this.items = this.workspaces.items;
    this.decisions = new DecisionsRecorder(this.items);
    this.files = this.workspaces.files;
    this.exports = this.workspaces.exports;
    this.designSystem = this.workspaces.designSystem;
    this.context = new ContextCenter(this.store.context);
    // A saved or approved change of a code map note or a workflow reaches the files of each running agent at once.
    this.context.onChanged((groupId) => this.writeContextOfWorkspace(groupId));
    // context-cleanup starts itself when a context file nears its limit, run by an agent of the workspace (context/cleanup.ts).
    this.contextCleanup = new ContextCleanup(this.context, {
      book: this.jobBook,
      runner: (groupId) => workspaceRunner(this.workspaces.members(groupId)),
      wakeupsFor: timerWakeups(this.store),
    });
    this.contextCleanup.start();
    // A lesson that found its file full is added once a clean-up or a person made room (context/proposals.ts).
    this.context.onChanged((groupId) => void addWaitingLessons(this.context, groupId));
    // context-learn looks once a week at the conversations that failed, set off by the first fault (context/learn.ts).
    this.contextLearn = new ContextLearn(this.context, {
      book: this.jobBook,
      runner: (groupId) => workspaceRunner(this.workspaces.members(groupId)),
      reader: (groupId, conversations) => learnReader(this.workspaces.members(groupId), conversations, (agentId, conversation) => this.store.getSession(agentId, conversation) !== null),
      wakeupsFor: timerWakeups(this.store),
    });
    this.contextLearn.start();
    // "Build the code map" of a connected repository, with tree-sitter and no model (context/codemap/).
    this.codemap = new CodemapBuilder({
      context: this.context,
      connection: (groupId) => {
        const spec = this.workspaces.groupSpec(groupId);
        return spec.github ? { accountId: spec.github.accountId, repositories: spec.repositories ?? null } : null;
      },
      source: (accountId) => githubSource((route, accept) => this.github.download(accountId, route, accept)),
      parser: async () => (await import("./context/codemap/tree-sitter.js")).treeSitterParser(),
      guides: (groupId) => this.items.knowledgePages(groupId).filter((page) => !page.empty).map((page) => ({ id: page.id, text: this.items.textOf(page.id) })),
      kept: path.join(this.catervasHome, "codemap"),
    });
    // context-codemap-check: after each merge to a mapped repository's base branch, build its map again and mark the
    // notes that fell behind as old, with no model (context/codemap/check.ts).
    this.codemapCheck = new CodemapCheck({
      context: this.context,
      builder: this.codemap,
      workspaces: () => this.store.listGroups().map((group) => group.spec.id),
      source: (accountId) => {
        const get = (route: string, accept: string) => this.github.download(accountId, route, accept);
        return { commitOf: githubSource(get).commitOf, tree: (repository, commit) => githubTree(get, repository, commit) };
      },
      log: (line) => console.warn(`catervas: ${line}`),
    });
    this.codemapCheck.start();
    // Threads: the person's requests in each conversation, and whether it is settled (design "Threads: settled and unsettled work").
    this.threads = new Threads(this.store, {
      liveFacts: (agentId, sessionId) => this.threadLiveFacts(agentId, sessionId),
      sessionPullRequest: (agentId, sessionId) => this.store.getSession(agentId, sessionId)?.remote?.pullRequest ?? null,
      sessionPullRequests: (agentId, sessionId) => pullsOf(this.store.getSession(agentId, sessionId)?.remote),
      canSee: (agentId, repo, number) => this.canSeePull(agentId, repo, number),
      waitForUnseen: () => this.questions.view().unseenPullRequests,
      pushedBranch: (agentId, sessionId) => this.store.getSession(agentId, sessionId)?.remote?.branch?.name ?? null,
      changed: (agentId, sessionId) => this.tellThreads(agentId, sessionId),
      canContinue: (agentId) => this.automaticEnabled(agentId, "openRequests"),
      prompt: (agentId, sessionId, text) => this.prompt(agentId, sessionId, text, [], "openRequests"),
      isRun: (agentId, sessionId) => this.store.runSession(agentId, sessionId) !== null,
      // A sign that a thread's work went wrong counts as a fault, which context-learn reads (gap 2 of the plan).
      fault: (agentId, sessionId, key, text) => {
        const groupId = this.store.getAgent(agentId)?.spec.group?.groupId;
        if (!groupId) return;
        try {
          this.context.recordFault(groupId, { fault: key, conversation: sessionId, text, source: `thread ${sessionId}` });
        } catch (error) {
          console.error(`A fault of thread ${sessionId} could not be counted: ${(error as Error).message}`);
        }
      },
    }, Date.now, options.threadContinueMs);
    this.threadPullRequests = new ThreadPullRequests(this.store, this.threads, {
      agents: () => this.store.listAgents().flatMap((record) => (record.spec.group ? [{ agentId: record.spec.id, groupId: record.spec.group.groupId }] : [])),
      account: (groupId) => {
        const spec = this.store.getGroup(groupId)?.spec;
        if (!spec?.github) return null;
        const { accountId } = spec.github;
        const login = this.github.accounts().find((account) => account.id === accountId)?.login;
        return { accountId, repositories: spec.repositories ?? null, ...(login !== undefined && { login }) };
      },
      own: (agentId) => {
        const accountId = this.store.getAgent(agentId)?.spec.github?.accountId;
        return accountId === undefined ? null : { accountId, repositories: null };
      },
      get: (accountId, route, etag) => this.github.apiGet(accountId, route, etag),
      changed: (agentId, sessionId) => {
        if (!this.store.getAgent(agentId)) return;
        this.changed(agentId);
        this.tellThreads(agentId, sessionId);
      },
    });
    this.historyTrim = new HistoryTrim(this.store);
    this.threadRest = new ThreadRest(
      { quiet: () => this.quietThreads(), rest: ({ agentId, sessionId }, gently) => this.restThread(agentId, sessionId, gently) },
      { ...REST_TIMES, ...options.threadRest?.times },
      options.threadRest?.memory,
    );
  }

  /** What belongs to a workspace rather than to one agent. */
  readonly workspaces: WorkspaceManager;
  /** What web calls are sent. */
  readonly views: ManagerViews;

  /** Running every job: the schedules and the runs. */
  readonly jobs: JobRunner;
  /** Every job, kept on its own: made, read, changed, drawn and deleted here. */
  readonly jobBook: JobBook;
  /** The loops on agents' Loops tabs. */
  readonly loops: LoopBook;
  /** What an agent that the person let make agents does with that right. */
  private readonly agentMaker: AgentMaker;

  /** What Catervas tells each workspace's agent: the cards it is given, and the goal the person set. */
  readonly notices: Notices;

  /** The pages and spreadsheets of every workspace. */
  readonly items: WorkspaceItems;

  /** The pictures of every workspace. */
  readonly files: WorkspaceFiles;
  /** Each workspace's export on a schedule into storage the company owns. */
  readonly exports: WorkspaceExports;
  /** Each workspace's Design System: the look and the voice of its project, under Apps. */
  readonly designSystem: DesignSystem;
  /** Each workspace's Context center: the context files its agents read, their versions and the changes they propose. */
  readonly context: ContextCenter;
  readonly contextCleanup: ContextCleanup;
  readonly contextLearn: ContextLearn;
  /** Builds the code map of each repository a workspace connects. */
  readonly codemap: CodemapBuilder;
  readonly codemapCheck: CodemapCheck;
  /** Shortens the tool output of conversations unused for 30 days, once a day. */
  readonly historyTrim: HistoryTrim;
  /** Lets threads that nobody uses give their memory back. */
  readonly threadRest: ThreadRest;
  /** The person's requests in each conversation, and whether each thread is settled. */
  readonly threads: Threads;
  /** Writes each answered question of ask_the_person on the workspace's Decisions page. */
  private readonly decisions: DecisionsRecorder;
  /** Links code requests to their pull requests and settles them at the merge, by asking GitHub. */
  readonly threadPullRequests: ThreadPullRequests;

  /** Whether the agent is in the middle of a reply in this conversation. */
  busyIn(agentId: string, sessionId: string): boolean {
    return this.live.get(agentId)?.busy.has(sessionId) === true;
  }

  /** The daemon's address as one agent's own processes can reach it. */
  private daemonUrlFor(spec: AgentSpec): string {
    return spec.runtime.type === "docker" ? (this.containerBaseUrl() ?? this.baseUrl()) : this.baseUrl();
  }

  // ---- reading ----------------------------------------------------------

  list(): AgentView[] {
    return this.store.listAgents().map((record) => this.views.view(record));
  }

  get(id: string): AgentView {
    return this.views.view(this.record(id));
  }

  /** Which ways of running an agent are available on this machine. */
  async runtimeTypes(): Promise<AgentSpec["runtime"]["type"][]> {
    await this.dockerKnown;
    return Object.keys(this.runtimes) as AgentSpec["runtime"]["type"][];
  }

  /** The harnesses Catervas knows, with whether each one is installed here. */
  async harnesses(refresh = false): Promise<HarnessView[]> {
    const visible = listAdapters().filter((adapter) => !adapter.hidden);
    return Promise.all(
      visible.map(async (adapter) => {
        const found = await this.detect(adapter, refresh);
        return {
          id: adapter.id,
          name: adapter.displayName,
          ...(adapter.description !== undefined && { description: adapter.description }),
          installed: found !== null,
          version: found?.version ?? null,
          supported: adapter.unsupported === undefined,
          reason: adapter.unsupported ?? null,
          container: adapter.unsupported === undefined && adapter.docker !== undefined,
          context: found !== null && adapter.context ? adapter.context.inspect(this.host).items : [],
          install: adapter.install ?? null,
          effort: adapter.effort && adapter.effort.length > 0 ? adapter.effort : null,
          extraFiles: adapter.extraFilesDir !== undefined,
          ...(found !== null && adapter.update?.(found) && { update: adapter.update(found)! }),
        };
      }),
    );
  }

  /** Which harnesses found here the person is signed in to, by their id. It says nothing about whose account it is. */
  async signedInHarnesses(): Promise<Record<string, boolean>> {
    const known = listAdapters().filter((adapter) => !adapter.hidden && adapter.unsupported === undefined && adapter.signedIn);
    const answers = await Promise.all(
      known.map(async (adapter) => {
        const found = await this.detect(adapter);
        return [adapter.id, found !== null && (await adapter.signedIn!(found, this.host))] as const;
      }),
    );
    return Object.fromEntries(answers);
  }

  /**
   * Fetch the helper programs of the harnesses found here before an agent needs them, so that the first agent does
   * not wait. The desktop app asks for this when Catervas starts. A helper that cannot be fetched is fetched again
   * when an agent starts, which then says why.
   */
  async fetchHelpers(): Promise<void> {
    for (const adapter of listAdapters()) {
      if (adapter.hidden || adapter.unsupported !== undefined || !adapter.helper) continue;
      if ((await this.detect(adapter)) === null) continue;
      await ensureBridge(this.catervasHome, adapter.helper).catch((error: Error) => console.error(error.message));
    }
  }

  /** The installations under way, by harness. A second ask for the same one waits for it. */
  private installing = new Map<string, Promise<HarnessView>>();

  /**
   * Install a harness that is not found on this machine, by running the fixed
   * command in its description, then look for it again. One that is found but too
   * old for Catervas is brought up to date with its own command. Only the harness's
   * id comes from the dashboard; the command never does.
   *
   * It can be asked again at any time: while it runs, for example after a reload of the page, the ask joins it, and
   * once the harness is there, for example because the person installed it in a terminal, the answer is the harness.
   */
  async installHarness(harnessId: string): Promise<HarnessView> {
    const adapter = getAdapter(harnessId);
    if (!adapter || adapter.hidden) throw new CatervasError(404, "Catervas does not know that agent program.");
    if (!adapter.install) throw new CatervasError(400, `Catervas does not know how to install ${adapter.displayName}. Its makers' instructions explain how.`);
    const running = this.installing.get(harnessId);
    if (running) return running;
    const work = this.runInstallation(adapter, adapter.install.command).finally(() => this.installing.delete(harnessId));
    this.installing.set(harnessId, work);
    return work;
  }

  private async runInstallation(adapter: HarnessAdapter, command: string): Promise<HarnessView> {
    const name = adapter.displayName;
    const look = async () => (await this.harnesses(true)).find((each) => each.id === adapter.id)!;
    const before = await look();
    if (before.installed && !before.update) return before;
    const result = await runInstall(before.update ?? command);
    const view = await look();
    // The harness on this machine is what counts. An installer can end badly after it put the program in its place.
    if (view.installed && !view.update) return view;
    const said = installerSaid(result.output);
    const output = said === "" ? undefined : said;
    if (view.update) throw new CatervasError(502, `${name} is still too old for Catervas.${result.ok ? "" : ` ${whyInstallFailed(result.output)}`}`, output);
    throw new CatervasError(
      502,
      result.ok
        ? `The installer finished, but Catervas cannot find ${name} on this computer.`
        : `${name} is not installed yet. ${whyInstallFailed(result.output)}`,
      output,
    );
  }

  sessions(agentId: string): SessionView[] {
    const record = this.record(agentId);
    const sessions = this.store.listSessions(agentId);
    this.askPullRequestsAgain(agentId, sessions);
    return this.sessionRows(record, sessions);
  }

  private sessionRows(record: AgentRecord, sessions: SessionRecord[]): SessionView[] {
    const agentId = record.spec.id;
    const fromRuns = this.store.runSessions(agentId);
    const fromCatervas = record.spec.group ? this.store.teamConversations(agentId) : new Set<string>();
    const choices = this.store.allSessionChoices(agentId);
    const makings = this.store.makings(agentId);
    return sessions.map((session) => this.views.sessionView(record, session, fromRuns.get(session.id) ?? null, fromCatervas, choices.get(session.id) ?? {}, makings.get(session.id)));
  }

  /** The repository that Catervas puts into the empty project folder of an agent (project-repository.ts). */
  private readonly projectRepositories = new ProjectRepositories({
    chosen: (agentId) => {
      const record = this.store.getAgent(agentId);
      return (record && this.uses(record.spec).github?.repositories) ?? [];
    },
    folder: (agentId) => agentPaths(agentId, this.catervasHome).workspace,
    hasHeard: (agentId) => this.hasHeardPerson(agentId),
    copy: (agentId, fullName, into, signal) => this.copyIntoProject(agentId, fullName, into, signal),
    changed: (agentId) => {
      if (!this.detaching && this.store.getAgent(agentId)) this.changed(agentId);
    },
  });

  /** Whether the person ever wrote to the agent. It is noted, because the threads that show it can be deleted. */
  private hasHeardPerson(agentId: string): boolean {
    if (this.store.hostSetting(heardPersonKey(agentId))) return true;
    if (!this.store.hasHeardPerson(agentId)) return false;
    this.store.setHostSetting(heardPersonKey(agentId), "1");
    return true;
  }

  /** When the pull requests of each agent's threads are looked at again. */
  private readonly pullRequestsAt = new Map<string, number>();

  /**
   * A pull request can be merged or closed on GitHub without the agent doing anything, so one still open is asked about
   * again when the list is read, or when a dashboard hears news of the agent and so does not read the list.
   */
  private askPullRequestsAgain(agentId: string, sessions = this.store.listSessions(agentId)): void {
    const now = Date.now();
    let next = now + PULL_REQUEST_FRESH_MS;
    for (const session of sessions) {
      for (const pull of pullsOf(session.remote)) {
        if (pull.state === "merged") continue;
        const until = pull.checkedAt + PULL_REQUEST_FRESH_MS;
        if (until < now) void this.refreshPullRequest(agentId, session.id, pull.url);
        else next = Math.min(next, until + 1);
      }
      const branch = session.remote?.branch;
      if (!branch) continue;
      if (branch.checkedAt + PULL_REQUEST_FRESH_MS < now) void this.findPullRequestOf(agentId, session.id, branch);
      else next = Math.min(next, branch.checkedAt + PULL_REQUEST_FRESH_MS + 1);
    }
    this.pullRequestsAt.set(agentId, next);
  }

  /**
   * Ask GitHub what state one of a conversation's pull requests is in, and tell the
   * dashboard when it has changed. Without a GitHub account, or when GitHub
   * does not answer, the state stays as it was last known.
   */
  private refreshPullRequest(agentId: string, sessionId: string, url: string): Promise<void> {
    const key = `${agentId} ${sessionId} ${url.toLowerCase()}`;
    const running = this.pullRequestChecks.get(key);
    if (running) return running;
    const known = () => pullsOf(this.store.getSession(agentId, sessionId)?.remote).find((pull) => samePull(pull.url, url));
    const check = this.pullRequestTurn(async () => {
      if (this.detaching) return;
      const record = this.store.getAgent(agentId);
      const before = known();
      const account = record ? this.uses(record.spec).github : null;
      if (!before || !account) return;
      if (!mayAsk(account.repositories, before.repo)) return;
      const seen = this.canSeePull(agentId, before.repo, before.number);
      const state = await this.threadPullRequests.state(account.accountId, before.repo, before.number).catch(() => null);
      // The conversation may have been deleted, or have opened another pull request, meanwhile.
      const now = known();
      if (!now) return;
      const remote = this.store.getSession(agentId, sessionId)!.remote!;
      const news: PullRequestMark = { ...now, state: state ?? now.state, checkedAt: Date.now(), ...(state !== null && { confirmed: true as const }) };
      const put = (pull: PullRequestMark) => (samePull(pull.url, url) ? news : pull);
      this.store.setSessionRemote(agentId, sessionId, {
        ...remote,
        pullRequest: remote.pullRequest && put(remote.pullRequest),
        ...(remote.earlier && { earlier: remote.earlier.map(put) }),
      });
      if ((news.state !== now.state || news.confirmed !== now.confirmed || seen !== this.canSeePull(agentId, now.repo, now.number)) && this.store.getAgent(agentId)) {
        this.changed(agentId);
        this.tellThreads(agentId, sessionId);
      }
    }).finally(() => this.pullRequestChecks.delete(key));
    this.pullRequestChecks.set(key, check);
    return check;
  }

  /** Whether Catervas can read a pull request on GitHub for an agent, with the workspace's sign-in or the agent's own. */
  private canSeePull(agentId: string, repo: string, number: number): boolean {
    return this.threadPullRequests.canSee(agentId, this.store.getAgent(agentId)?.spec.group?.groupId ?? null, repo, number);
  }

  /** Ask GitHub whether somebody opened a pull request for the branch that a conversation pushed, and link it. */
  private findPullRequestOf(agentId: string, sessionId: string, branch: PushedBranch): Promise<void> {
    const key = `${agentId} ${sessionId} ${branch.url}`;
    const running = this.pullRequestChecks.get(key);
    if (running) return running;
    const check = this.pullRequestTurn(async () => {
      const record = this.store.getAgent(agentId);
      const account = record ? this.uses(record.spec).github : null;
      if (this.detaching || !account || !mayAsk(account.repositories, branch.repo)) return;
      const head = encodeURIComponent(`${branch.repo.split("/")[0]}:${branch.name}`);
      const answer = await this.github.apiGet(account.accountId, `/repos/${branch.repo}/pulls?state=all&per_page=1&head=${head}`).catch(() => null);
      const remote = this.store.getSession(agentId, sessionId)?.remote;
      // The conversation may have been deleted, or its branch have got a pull request, meanwhile.
      if (!remote?.branch || remote.branch.url !== branch.url) return;
      const found = answer?.status === 200 && Array.isArray(answer.body) ? answer.body[0] : undefined;
      if (typeof found?.html_url !== "string" || typeof found.number !== "number") {
        return this.store.setSessionRemote(agentId, sessionId, { ...remote, branch: { ...remote.branch, checkedAt: Date.now() } });
      }
      const openedAt = Date.parse(found.created_at);
      const state = stateFrom(found);
      this.store.setSessionRemote(agentId, sessionId, withPull(remote, {
        url: found.html_url, repo: branch.repo, number: found.number, state, checkedAt: Date.now(), confirmed: true, ...(Number.isFinite(openedAt) && { openedAt }),
      }));
      this.threads.linkFromSession(agentId, sessionId, found.html_url, state);
      this.changed(agentId);
      this.tellThreads(agentId, sessionId);
    }).finally(() => this.pullRequestChecks.delete(key));
    this.pullRequestChecks.set(key, check);
    return check;
  }

  /**
   * Take the harness's own title for a conversation in place of the one Catervas cut
   * from the first message. The harness writes it from what is being asked, so
   * it says what the conversation is about. Returns true when the title changed.
   */
  private takeTitle(agentId: string, stored: StoredEvent): boolean {
    const { event, sessionId } = stored;
    if (event.type !== "title.update" || sessionId === null) return false;
    const session = this.store.getSession(agentId, sessionId);
    const own = titleWithoutNote(event.title).trim();
    const title = shortTitle(own);
    // A harness that has no title of its own yet repeats the first message, which Catervas already shows.
    if (!session || title === "" || title === session.title || event.title === session.title) return false;
    // A conversation opened by a job's run keeps the name the run gave it: the job, the date and the time.
    if (this.store.runSession(agentId, sessionId) !== null) return false;
    // One that another agent handed over keeps the name that says who did, and what the work is.
    if (this.store.threadMarks(agentId, sessionId).from) return false;
    // The program can name it after the text that Catervas adds to a message, which says nothing about this thread.
    const last = this.lastPrompts.get(`${agentId} ${sessionId}`);
    if (!ownWordsTitle(own, [session.title, last && !last.automatic && !last.keepsQuestions ? last.text : null])) return false;
    this.store.setSessionTitle(agentId, sessionId, title);
    return true;
  }

  /**
   * Note what a command did in a repository elsewhere once it has ended: a push,
   * or pull requests opened. Returns true when the conversation's marks changed.
   */
  private trackRemote(agentId: string, live: Live, stored: StoredEvent): boolean {
    const { event, sessionId } = stored;
    if (sessionId === null) return false;
    const ended = live.remoteCommands.read(event, stored.ts);
    if (!ended) return false;
    const { command, ok, output, since } = ended;
    const before = this.store.getSession(agentId, sessionId)?.remote ?? null;
    const found = command.opens ? pullRequestsIn(output) : [];
    const groupId = this.store.getAgent(agentId)?.spec.group?.groupId ?? null;
    // A loop opened several, or the command also printed others: GitHub says which ones are new.
    const unsure = found.length > command.creates;
    const after = afterCommand(before, unsure ? { ...command, opens: false } : command, ok, output, stored.ts);
    if (after !== null && after !== before) this.store.setSessionRemote(agentId, sessionId, after);
    if (unsure) void this.threadPullRequests.sortOut(agentId, sessionId, groupId, found, since).catch((error: Error) => this.detaching || console.warn(`catervas: could not sort the pull requests of thread ${sessionId}: ${error.message}`));
    else if (command.opens && found.length === 0) this.threadPullRequests.expect(agentId, sessionId, command.text, since, stored.ts);
    const known = pullsOf(before);
    const opened = pullsOf(after).filter((pull) => !known.some((each) => samePull(each.url, pull.url)));
    // A pull request the thread just opened belongs to its open code request, which then waits for the merge.
    for (const pull of opened) this.threads.linkFromSession(agentId, sessionId, pull.url, pull.state);
    if (opened.length > 0) this.tellThreads(agentId, sessionId);
    // The record of the workspace's agents' actions names the push and the pull request, and the GitHub account.
    if (ok && command.pushes) {
      for (const link of opened.length > 0 ? opened.map((pull) => pull.url) : [null]) {
        this.addActivity(agentId, sessionId, {
          kind: "github",
          what: link ? `Opened a pull request on GitHub` : "Pushed commits to GitHub",
          service: "GitHub",
          account: this.gitHubLoginOf(agentId),
          link,
        });
      }
    }
    // The state GitHub holds is the true one: a pull request just opened, marked
    // ready, merged or closed is asked about straight away.
    for (const pull of command.changes ? pullsOf(after).filter((each) => each.state !== "merged") : opened) void this.refreshPullRequest(agentId, sessionId, pull.url);
    return after !== before;
  }

  /** The kept events of a tool call that began before Catervas started again, oldest first. */
  private eventsOfCall(agentId: string, id: string): { event: AgentEvent; ts: number }[] {
    return [...this.store.recentEventsOfType(agentId, "tool.call", 200), ...this.store.recentEventsOfType(agentId, "tool.update", 1000)]
      .filter(({ event }) => (event.type === "tool.call" || event.type === "tool.update") && event.id === id)
      .sort((a, b) => a.seq - b.seq);
  }

  /**
   * Add a reply's model cost to its workspace's month: the part of the conversation's running total that is new since
   * the program last reported it. An agent in no workspace has no month to add it to.
   */
  private noteSpending(agentId: string, sessionId: string, total: number): void {
    try {
      const added = this.store.takeSessionCost(agentId, sessionId, total);
      const record = this.store.getAgent(agentId);
      // The program works a cost out from the makers' prices, which say nothing about a model at an own address.
      if (record && added > 0 && this.usesOwnAddress(record.spec)) return;
      if (added > 0) this.store.addUsageCost(agentId, dayOf(Date.now()), added);
      const groupId = record?.spec.group?.groupId;
      if (!record || !groupId || added <= 0) return;
      this.store.addSpending(groupId, { id: agentId, name: record.spec.name }, monthOf(Date.now()), added);
      this.emit("spending", groupId);
    } catch (error) {
      // The record of spending must never stop an agent's work.
      console.error(`The workspace's spending could not be written: ${(error as Error).message}`);
    }
  }

  /** An agent's threads, as Usage in Settings lists them (usage.ts). */
  usageSessions(agentId: string): UsageSession[] {
    const record = this.record(agentId);
    const fromRuns = this.store.runSessions(agentId);
    const live = record.state === "running" ? this.live.get(agentId) : undefined;
    return this.store.listSessions(agentId).map((session) => ({
      sessionId: session.id,
      programId: session.harnessSessionId,
      title: session.title,
      createdAt: session.createdAt,
      lastActiveAt: session.lastActiveAt ?? session.createdAt,
      working: live?.busy.has(session.id) === true,
      job: fromRuns.get(session.id)?.name ?? null,
    }));
  }

  /** Whether nothing is left to do in a thread. */
  threadSettled(agentId: string, sessionId: string): boolean {
    return this.threads.view(agentId, sessionId).state.settled;
  }

  /** What a workspace's agents spent on model use, this month first and then the months before, as their programs reported it. */
  spending(groupId: string): WorkspaceSpending {
    const rows = this.store.spending(groupId, SPENDING_MONTHS);
    const months = [...new Set([monthOf(Date.now()), ...rows.map((row) => row.month)])].sort().reverse().slice(0, SPENDING_MONTHS);
    return {
      month: monthOf(Date.now()),
      months: months.map((month) => {
        const agents = rows.filter((row) => row.month === month).map((row) => ({ id: row.agentId, name: row.agentName, usd: row.usd }));
        return { month, usd: agents.reduce((sum, agent) => sum + agent.usd, 0), agents };
      }),
    };
  }

  // ---- the record of what a workspace's agents did ----

  /** What each agent's events add to the record, with its tool calls under way between their start and end. */
  private readonly activityNotes = new Map<string, ActivityNotes>();

  /** Note in the workspace's record what an agent did, as `ActivityNotes` reads it from the agent's events. */
  private noteActivity(agentId: string, stored: StoredEvent): void {
    let notes = this.activityNotes.get(agentId);
    if (!notes) this.activityNotes.set(agentId, (notes = new ActivityNotes()));
    const draft = notes.read(stored);
    if (!draft) return;
    this.addActivity(agentId, stored.sessionId, draft);
  }

  private addActivity(agentId: string, sessionId: string | null, entry: Partial<Omit<WorkspaceActivity, "id" | "agent" | "at">> & Pick<WorkspaceActivity, "kind" | "what">): void {
    const record = this.store.getAgent(agentId);
    const groupId = record?.spec.group?.groupId;
    if (!record || !groupId) return;
    try {
      this.store.addActivity(
        { at: Date.now(), agent: { id: agentId, name: record.spec.name }, service: null, account: null, itemId: null, versionBefore: null, link: null, sessionId, ...entry },
        groupId,
      );
      this.emit("activity", groupId);
    } catch (error) {
      // The record must never stop an agent's work.
      console.error(`The workspace's record could not be written: ${(error as Error).message}`);
    }
  }

  /** The GitHub account an agent acts as, by its login, or null when it has none. */
  private gitHubLoginOf(agentId: string): string | null {
    const record = this.store.getAgent(agentId);
    if (!record) return null;
    const { github } = this.uses(record.spec);
    return github ? (this.github.accounts().find((account) => account.id === github.accountId)?.login ?? null) : null;
  }

  /** A workspace's record of its agents' actions, newest first. */
  activity(groupId: string, before: number | null): ActivityPage {
    return this.store.activity(groupId, before, ACTIVITY_PAGE);
  }

  events(agentId: string, after: number, limit: number, sessionId?: string): StoredEvent[] {
    this.record(agentId);
    return this.store.eventsAfter(agentId, after, limit, sessionId);
  }

  /**
   * The latest turns of one conversation, or the turns before event number
   * `before`. The dashboard shows these first and asks for earlier ones only
   * when the reader goes up, so opening a long conversation stays quick.
   */
  history(agentId: string, sessionId: string, before: number | null, reach: number | null = null): { events: StoredEvent[]; more: boolean } {
    this.record(agentId);
    return this.store.historyBefore(agentId, sessionId, before, HISTORY_TURNS, HISTORY_EVENTS, reach);
  }

  /**
   * What the message tree shows of one conversation before event number `before`: the person's messages, questions to
   * them, files and new artifacts, and every pull request of the conversation, also a later one, because only the
   * service knows when each was opened. With `words`, it is every message that holds them. A long conversation is read
   * in parts, so that other work goes on between them.
   */
  async marks(agentId: string, sessionId: string, before: number | null, words: string | null): Promise<ChatMark[]> {
    this.record(agentId);
    const end = before ?? Number.MAX_SAFE_INTEGER;
    const pulls = words === null ? pullsOf(this.store.getSession(agentId, sessionId)?.remote).filter((pull) => pull.openedAt !== undefined) : [];
    const newestPull = Math.max(0, ...pulls.map((pull) => pull.openedAt!));
    /** By address, the last thing that happened before the pull request was opened. */
    const places = new Map<string, number>();
    const reader = new ChatMessageReader();
    const others: ChatMark[] = [];
    let after = 0;
    for (;;) {
      const part = this.store.messageEvents(agentId, sessionId, after, pulls.length > 0 ? Number.MAX_SAFE_INTEGER : end, MARK_EVENTS);
      for (const stored of part) {
        for (const pull of pulls) if (stored.ts <= pull.openedAt!) places.set(pull.url, stored.seq);
        if (stored.seq >= end) continue;
        reader.add(stored);
        const other = words === null ? eventMark(stored) : null;
        if (other) others.push(other);
      }
      const last = part[part.length - 1];
      if (!last || part.length < MARK_EVENTS || (last.seq >= end && last.ts > newestPull)) break;
      after = last.seq;
      await new Promise((resolve) => setImmediate(resolve));
    }
    const messages = reader.messages.filter((message) => (words === null ? message.who !== "agent" : holdsWords(message.text, words)));
    return [
      ...messages.map(({ key, who, text }): ChatMark => ({ key, kind: who, words: firstWords(text) })),
      ...others,
      ...pulls.flatMap(({ url, number }): ChatMark[] => (places.has(url) ? [{ key: places.get(url)!, kind: "pull", words: `Pull request #${number}`, url }] : [])),
    ].sort((a, b) => a.key - b.key);
  }

  /** The threads of a workspace whose messages hold the words, the thread with the newest change first. */
  searchWorkspaceMessages(groupId: string, words: string, box?: string): Promise<MessageHit[]> {
    const agents = this.store.listAgents().filter((record) => record.spec.group?.groupId === groupId);
    return this.messageSearch.find(this.searchedThreads(agents.map((record) => record.spec.id)), words, box);
  }

  /** The threads of one agent whose messages hold the words. */
  searchAgentMessages(agentId: string, words: string, box?: string): Promise<MessageHit[]> {
    this.record(agentId);
    return this.messageSearch.find(this.searchedThreads([agentId]), words, box);
  }

  private searchedThreads(agentIds: string[]): SearchedThread[] {
    return agentIds
      .flatMap((agentId) => this.store.listSessions(agentId).map((session) => ({ agentId, sessionId: session.id, at: session.lastActiveAt ?? session.createdAt })))
      .sort((a, b) => b.at - a.at);
  }

  /**
   * What one conversation made and used, over all of it, for the panel beside the chat: the chat itself holds only
   * the latest turns until the reader goes up.
   */
  overview(agentId: string, sessionId: string): ConversationOverview {
    this.record(agentId);
    return this.overviews.read(agentId, sessionId);
  }

  /** A file of the agent's project as it is now, for a person who reads the thread that tells of it. */
  async projectFile(agentId: string, sessionId: string, file: string): Promise<ReadFile> {
    const { spec } = this.record(agentId);
    if (!this.store.getSession(agentId, sessionId)) throw new CatervasError(404, "There is no conversation with that id.");
    return readProjectFile(this.projectFolder(spec), file);
  }

  /** What a file holds that the agent asks to write, for the person who decides. */
  async askedFile(agentId: string, sessionId: string, file: string): Promise<ProjectFileView | MissingFile> {
    const { spec } = this.record(agentId);
    if (!this.store.getSession(agentId, sessionId)) throw new CatervasError(404, "There is no conversation with that id.");
    return readAskedFile(this.projectFolder(spec), file);
  }

  /** A file that the person sent with one message of a thread, by the number of the message and its place in it. */
  async sentFile(agentId: string, sessionId: string, seq: number, index: number): Promise<ReadFile> {
    const event = this.store.messageEvents(agentId, sessionId, seq - 1, seq + 1, 1)[0]?.event;
    const file = event?.type === "message.delta" && event.role === "user" ? readAttachmentNote(withoutWorkspaceNote(event.text).body).files[index] : undefined;
    // The words of a message can name any place. Only what Catervas saved for a message is a file that was sent.
    const { spec } = this.record(agentId);
    const place = file && path.posix.relative(this.runtime(spec).view(spec).workspace, file.path);
    if (!place || !/^attachments\/[0-9a-f]{8}\/[^/]+$/.test(place)) throw new CatervasError(404, "There is no such file in this thread.");
    return this.projectFile(agentId, sessionId, file.path);
  }

  /** What the person asked for in one thread, in the order of asking. */
  requestsOf(agentId: string, sessionId: string): ThreadRequest[] {
    return this.threads.seen(agentId, this.store.threadRequests(agentId, sessionId));
  }

  /** What went into one step of a thread and what came out of it, as the step is now. */
  step(agentId: string, sessionId: string, seq: number): { input?: unknown; output?: unknown } {
    const call = this.store.messageEvents(agentId, sessionId, seq - 1, seq + 1, 1)[0]?.event;
    // What a subagent does stays on the computer.
    if (call?.type !== "tool.call" || call.parent) throw new CatervasError(404, "There is no such step in this thread.");
    const step: { input?: unknown; output?: unknown } = { input: call.input };
    for (const { event } of this.store.stepUpdates(agentId, sessionId, seq, call.id)) {
      if (event.type !== "tool.update") continue;
      if (event.input !== undefined) step.input = event.input;
      if (event.output !== undefined) step.output = event.output;
    }
    return step;
  }

  /** The agent's project folder, and where the agent itself sees it. */
  private projectFolder(spec: AgentSpec): DiskProjectFolder {
    return new DiskProjectFolder(agentPaths(spec.id, this.catervasHome).workspace, this.runtime(spec).view(spec).workspace);
  }

  /** The number of the agent's newest event, or 0 when it has none. */
  lastEventNumber(agentId: string): number {
    this.record(agentId);
    return this.store.maxSeq(agentId);
  }

  // ---- lifecycle --------------------------------------------------------

  /**
   * Make an agent. A new agent's instructions begin with Catervas's default way of
   * writing. A copy of an existing agent passes `defaultInstructions: false`,
   * because it is given that agent's own instructions instead.
   */
  async create(
    input: CreateAgentInput,
    options: { defaultInstructions?: boolean; ownerId?: string; made?: MadeAgent } = {},
  ): Promise<AgentView> {
    if (ownModelCredentialIn(input) !== null) throw new CatervasError(400, OWN_MODEL_ACCOUNT_REFUSAL);
    if (input.runtime?.type === "docker") {
      await this.dockerKnown;
      await this.door?.();
    }
    const { adapter } = await this.usable(input.harness.id, input.runtime?.type ?? "local");
    const taken = new Set(this.store.listAgents().map((record) => record.spec.name));
    if (input.name !== undefined && taken.has(input.name)) {
      throw new CatervasError(409, `An agent named "${input.name}" already exists.`);
    }
    const spec: AgentSpec = {
      id: newId("ag"),
      // Whoever makes it owns it. An agent in no workspace is seen only by its owner.
      ownerId: options.ownerId ?? DEFAULT_OWNER,
      name: input.name ?? generateName(taken),
      harness: input.harness,
      runtime: input.runtime ?? { type: "local", packages: [] },
      settings: input.settings ?? {},
      toolchains: input.toolchains ?? null,
      approvals: input.approvals ?? "ask",
      autostart: input.autostart ?? false,
      connectors: [],
      skills: [],
      github: null,
      // The one moment an agent can be put in a group.
      group: input.groupId === undefined ? null : { groupId: this.workspaces.groupSpec(input.groupId).id },
      // Every model access is the workspace's (owner, 13 December 2026), so an agent has no account of its own.
      harnessAccount: null,
      ports: await this.allocatePorts(input.runtime?.type ?? "local"),
      prTemplate: null,
      jobsOnly: input.jobsOnly ?? false,
      access: {},
      // An agent that another agent made does not make more, unless the person switches that on.
      makesAgents: !options.made,
      made: options.made ?? null,
    };
    const runtime = this.runtime(spec);
    this.store.insertAgent(spec, "provisioning");
    if (spec.group) {
      this.emit("groups", this.views.groups());
      this.notices.refresh(spec.group.groupId);
    }
    try {
      await runtime.prepare(spec);
      if (input.importContext && adapter.context) adapter.context.import(this.host, agentPaths(spec.id, this.catervasHome));
      if (options.defaultInstructions !== false) this.addDefaultInstructions(spec.id);
      this.giveFileSkills(spec.id);
      this.setState(spec.id, "stopped");
    } catch (error) {
      this.setState(spec.id, "error", (error as Error).message);
      throw error;
    }
    // An agent that only runs jobs waits, stopped, for its first run.
    if (input.start && !spec.jobsOnly && spec.harness.id !== "gemini") await this.start(spec.id);
    return this.get(spec.id);
  }

  /**
   * Give an agent the four skills for working with the files a person attaches: reading and changing PDF, Word,
   * Excel and PowerPoint files. Every agent gets them once, when it is made, or, for an agent made before
   * Catervas gave them, the first time Catervas starts after its update. A mark beside the agent's skills says
   * they were given, so that a person who removes one does not get it back. An agent whose program has no
   * place for skills is left without them, and so is one whose workspace already gives it a skill of that name.
   * A failure here is only logged: an agent works without these skills, so it is never refused for them.
   */
  private giveFileSkills(agentId: string): void {
    const record = this.store.getAgent(agentId);
    if (!record || !getAdapter(record.spec.harness.id)?.skillsDir) return;
    const holder = this.agentHolder(record.spec);
    const mark = path.join(holder.skillsDir, FILE_SKILLS_GIVEN);
    if (fs.existsSync(mark)) return;
    try {
      const inherited = new Set(this.workspaces.groupOf(record.spec)?.skills ?? []);
      const given = FILE_SKILLS.filter((name) => !holder.skills.includes(name) && !inherited.has(name));
      for (const name of given) this.library.copyCatalogSkill(name, path.join(holder.skillsDir, name));
      fs.mkdirSync(holder.skillsDir, { recursive: true });
      fs.writeFileSync(mark, "");
      if (given.length > 0) holder.save({ skills: [...holder.skills, ...given] });
    } catch (error) {
      console.error(`Could not give ${record.spec.name} the skills for attached files: ${(error as Error).message}`);
    }
  }

  /**
   * Put Catervas's default way of writing into a new agent's instructions file. When
   * the file already has text, brought over from the user's own setup, that
   * text is kept and the default is added after it. This happens only when an
   * agent is made, so a person who removes the text later does not get it back.
   */
  private addDefaultInstructions(agentId: string): void {
    const file = this.harnessFiles(agentId).find((each) => each.id === "instructions");
    if (!file || file.content === null || hasDefaultInstructions(file.content)) return;
    const text = fs.readFileSync(DEFAULT_INSTRUCTIONS_PATH, "utf8");
    const existing = file.content.trimEnd();
    try {
      this.writeHarnessFile(agentId, file.id, existing === "" ? text : `${existing}\n\n${text}`);
    } catch (error) {
      // Instructions brought over that leave no room for this text are kept as they are.
      if (!(error instanceof CatervasError)) throw error;
    }
  }

  /** Bring an agent's own copy of the default instructions up to date, except for what the person changed in it. */
  private updateDefaultInstructions(agentId: string): void {
    const file = this.harnessFiles(agentId).find((each) => each.id === "instructions");
    if (!file?.content || !hasDefaultInstructions(file.content)) return;
    const current = withCurrentDefaults(file.content);
    if (current === file.content) return;
    try {
      this.writeHarnessFile(agentId, file.id, current);
    } catch (error) {
      if (!(error instanceof CatervasError)) throw error;
    }
  }

  /** Keep delivery receipts with the thread, never in shared project memory. */
  private contextSession(agentId: string, sessionId: string) {
    const sessions = this.liveState(agentId).contextSessions;
    let session = sessions.get(sessionId);
    if (!session) {
      session = { guides: sessionId === "" ? new Map() : new GuideReads(this.store, agentId, sessionId) };
      sessions.set(sessionId, session);
    }
    return session;
  }

  private projectContext(spec: AgentSpec, groupId: string, request = ""): ProjectContext {
    return {
      project: this.context.byName(groupId, "project", "project")?.text ?? "",
      memory: this.context.byName(groupId, "memory", "memory")?.text ?? "",
      codemap: codemapForNote(this.context, groupId, request),
      home: this.runtime(spec).view(spec).home,
      workflows: workflowsForNote(this.context, groupId),
    };
  }

  /**
   * What a run of a job or a loop gets on its first message: the project description, the memory and the lessons of the
   * code map notes that fit its step (runNote). The runs
   * of Catervas's own jobs, such as context-cleanup, get nothing: their steps hold what they need.
   */
  private runNoteFor(spec: AgentSpec, sessionId: string, groupId: string, step: string): string {
    const agentId = spec.id;
    const github = this.gitHubFacts(spec);
    if (this.context.contextJobOfRun(groupId, this.store.runSession(agentId, sessionId)?.runId) !== null) return "";
    return runNote({
      project: this.context.byName(groupId, "project", "project")?.text ?? "",
      memory: this.context.byName(groupId, "memory", "memory")?.text ?? "",
      home: this.runtime(spec).view(spec).home,
      lessons: lessonLines(noteLessons(this.context, groupId), step, LESSON_LIMITS.run),
      ...(github.account !== null && { github: [...githubLines(github), this.projectRepositories.line(agentId)].filter(Boolean) }),
    });
  }

  /** What GitHub gives an agent now: the account that git and gh act as, and the repositories that the person chose. */
  private gitHubFacts(spec: AgentSpec): GitHubFacts {
    const { github } = this.uses(spec);
    const account = github && this.github.accounts().find((each) => each.id === github.accountId);
    return { account: account?.login ?? null, repositories: account ? github!.repositories : null, inWorkspace: Boolean(spec.group) };
  }

  /**
   * What an agent in no workspace is told of GitHub with a message: nothing while it is as the thread knows it, which
   * is from the note of the agent's start for a new thread without an account.
   */
  private looseGitHubNote(spec: AgentSpec, told: string | undefined): { note: string; github: string } {
    const facts = this.gitHubFacts(spec);
    const github = githubLines(facts).join("\n");
    const known = told === undefined ? facts.account === null : told === github;
    return { note: known ? "" : github, github };
  }

  /**
   * The note for a message of a thread, from what the thread was told before. `request` is what the person wrote.
   * `read` holds the guides whose text the note gives whole, or whose changes it gives, each with its version: once the
   * message is sent, they count as read, so that no tool asks for them again (requiredGuidesUnread).
   */
  private workspaceNoteFor(spec: AgentSpec, sessionId: string, groupId: string, request: string, previous?: Record<string, string>) {
    const reads = this.contextSession(spec.id, sessionId).guides;
    const read = new Map<string, number>();
    const reader = { groupId, agentId: spec.id };
    const pages = this.items.knowledgePages(groupId);
    const files = this.context.list(groupId).files;
    const versions = (kind: string) => JSON.stringify(files.filter(file => file.kind.startsWith(kind)).map(file => [file.id, file.version]));
    // Ignore read times and other threads. Retain only the current identifiers, never old rules.
    const stamp = {
      groupId, guides: JSON.stringify(guidesTold(pages)),
      github: githubLines(this.gitHubFacts(spec)).join("\n"), place: this.projectRepositories.line(spec.id),
      project: versions("project"), memory: versions("memory"), codemap: versions("codemap"), workflows: versions("workflow"),
    };
    if (!previous || previous.groupId !== groupId) {
      const sources = overviewSources(this.items, groupId, this.jobBook, () => this.notices.readGoal(reader), () => this.unsettledThreads(groupId, sessionId));
      // After a restart of Catervas a thread gets this note again, without the guides that it read before.
      const versionOf = new Map(pages.map((page) => [page.id, this.items.pageVersionOf(groupId, page.id)?.version]));
      const known = pages.filter((page) => reads.has(page.id) && reads.get(page.id) === versionOf.get(page.id));
      const files = bestPlaces(this.context.codeGraphs(groupId), request).map(({ repository, place }) => ({ repository, path: place.path }));
      const inFull = guidesInFull(pages.filter((page) => !known.includes(page)), request, (id) => this.items.textOf(id), this.context.goneNames(groupId), this.context.guidesNaming(groupId, files));
      for (const guide of inFull) {
        const version = versionOf.get(guide.id);
        if (guide.whole && version !== undefined) read.set(guide.id, version);
      }
      const note = workspaceNote({
        ...sources, knowledge: () => pages, request, guidesInFull: inFull,
        github: () => [stamp.github, stamp.place].filter(Boolean),
        projectContext: () => this.projectContext(spec, groupId, request),
      }, reader);
      return { stamp, read, note: [note, threadNote(sessionId)].filter(Boolean).join("\n\n") };
    }
    const changes: string[] = [];
    if (stamp.github !== previous.github) changes.push("- Your GitHub account or repositories changed since your last message. The next lines hold now, in place of what you were told before.", stamp.github);
    if (stamp.place !== previous.place && stamp.place !== "") changes.push(stamp.place);
    if (stamp.guides !== previous.guides) {
      changes.push(...changedGuideLines(pages, JSON.parse(previous.guides ?? "{}") as GuidesTold));
      // The changed lines of a Required guide that the thread knows, so that it does not have to open the guide again.
      const changed = changedRequiredGuides(this.items, groupId, reads);
      for (const guide of changed) read.set(guide.id, guide.version);
      if (changed.length > 0) changes.push(changed.map((guide) => `- ${guide.text}`).join("\n"));
    }
    const changed = (["project", "memory", "codemap", "workflows"] as const).filter(key => stamp[key] !== previous[key]);
    if (changed.length) {
      changes.push(`Replace the previous ${changed.join(", ")}. Discard removed rules. Read changed files again.`);
      const context = this.projectContext(spec, groupId, request);
      const update: ProjectContext = { project: "", memory: "", home: context.home };
      for (const key of changed) Object.assign(update, { [key]: context[key] });
      changes.push(...projectContextLines(update));
    }
    return { stamp, read, note: changes.join("\n") };
  }

  /** The note that tells an agent it runs under Catervas, written from its setup as it is now. */
  private briefingFor(spec: AgentSpec, view: { home: string; workspace: string }): string {
    const uses = this.uses(spec);
    return briefing({
      name: spec.name,
      home: view.home,
      workspace: view.workspace,
      container: spec.runtime.type === "docker",
      ports: spec.ports && { start: spec.ports.start, end: spec.ports.start + spec.ports.count - 1 },
      group: uses.group?.name ?? null,
      github: this.gitHubFacts(spec).account,
      program: spec.harness.id,
      formerConnections: formerConnections(spec, uses.group),
      // Only an agent in a workspace has pages and spreadsheets to write.
      ...(spec.group && {
        pages: {
          styleInInstructions:
            hasDefaultInstructions(this.harnessFiles(spec.id).find((each) => each.id === "instructions")?.content ?? ""),
          style: fs.readFileSync(DEFAULT_INSTRUCTIONS_PATH, "utf8"),
        },
      }),
      prTemplate: spec.prTemplate ?? DEFAULT_PR_TEMPLATE,
    });
  }

  /**
   * Put the note at the top of the agent's instructions file, in place of the
   * one from its last start, for a harness that cannot take a system prompt.
   * An instructions file Catervas may not write, or one too large to take the note,
   * is left as it is, and the agent starts without the note.
   */
  private writeBriefing(agentId: string, note: string): void {
    const file = this.harnessFiles(agentId).find((each) => each.id === "instructions");
    if (!file || file.content === null) return;
    try {
      this.writeHarnessFile(agentId, file.id, withBriefing(file.content, note));
    } catch (error) {
      if (!(error instanceof CatervasError)) throw error;
    }
  }

  /**
   * Write the workspace's context files into the home folder of an agent, before it starts and before each
   * conversation: the code map notes and the workflows under `~/.catervas/context/` (contextFolderFiles), which the
   * note names, and nothing in its program's own folders, settings or skills (owner, 20 December 2026). A file is
   * written only when its text changed, and an empty one is not written. A failure is only logged: the conversation
   * opens without the newest context.
   */
  private writeContext(spec: AgentSpec): void {
    if (!spec.group) return;
    try {
      writeContextFolder(agentPaths(spec.id, this.catervasHome).home, contextFolderFiles(this.context, spec.group.groupId));
    } catch (error) {
      console.error(`Could not write the context files for ${spec.name}: ${(error as Error).message}`);
    }
  }

  /** Write the context files again for each running agent of a workspace, after a file of its Context center changed. */
  private writeContextOfWorkspace(groupId: string): void {
    for (const record of this.store.listAgents()) {
      if (record.spec.group?.groupId === groupId && record.state === "running") this.writeContext(record.spec);
    }
  }

  /** Make a new agent with the same settings, a fresh history and an empty workspace. */
  async duplicate(id: string): Promise<AgentView> {
    const { spec } = this.record(id);
    const taken = new Set(this.store.listAgents().map((record) => record.spec.name));
    const base = `${spec.name.slice(0, 54)}-copy`;
    let name = base;
    for (let count = 2; taken.has(name); count++) name = `${base}-${count}`;
    const copy = await this.create({
      name,
      harness: spec.harness,
      runtime: spec.runtime,
      settings: spec.settings,
      toolchains: spec.toolchains,
      approvals: spec.approvals,
      autostart: spec.autostart,
      // A copy of an agent that only runs jobs only runs jobs too, so that a workspace can hold it beside its agent.
      ...(spec.jobsOnly && { jobsOnly: true }),
      // A copy of an agent in a group is made in the same group.
      ...(this.workspaces.groupOf(spec) && { groupId: spec.group!.groupId }),
    }, { defaultInstructions: false, ownerId: spec.ownerId });
    // The copy gets its own skills. From here on the two agents share nothing.
    const from = agentPaths(id, this.catervasHome).skills;
    const to = agentPaths(copy.id, this.catervasHome).skills;
    // The copy has exactly the original's skills, so the ones it was given when it was made are taken away first.
    // It keeps the original's choice about the skills for attached files, and is never given them again.
    fs.rmSync(to, { recursive: true, force: true });
    if (fs.existsSync(from)) fs.cpSync(from, to, { recursive: true });
    fs.mkdirSync(to, { recursive: true });
    fs.writeFileSync(path.join(to, FILE_SKILLS_GIVEN), "");
    this.applyHarnessFiles(
      copy.id,
      this.ownHarnessFiles(id),
    );
    this.store.updateSpec({
      ...this.record(copy.id).spec,
      skills: spec.skills,
      github: spec.github,
      prTemplate: spec.prTemplate,
      makesAgents: spec.makesAgents,
    });
    // An agent in no workspace has jobs of its own, and the copy gets a copy of each, switched off. A copy in a
    // workspace already sees the workspace's jobs.
    if (!spec.group) this.copyOwnJobs(copy.id, spec.ownerId, this.ownJobs(id));
    return spec.harness.id === "gemini" ? this.get(copy.id) : this.start(copy.id);
  }

  // ---- skills ------------------------------------------------------------

  private attachSkillTo(holder: Holder, name: string): void {
    if (holder.skills.includes(name)) {
      throw new CatervasError(409, `${holder.name} already has the skill "${name}".`);
    }
    this.library.copySkill(name, path.join(holder.skillsDir, name));
    holder.save({ skills: [...holder.skills, name] });
  }

  private detachSkillFrom(holder: Holder, name: string): void {
    if (!holder.skills.includes(name)) {
      throw new CatervasError(404, `${holder.name} does not have the skill "${name}".`);
    }
    fs.rmSync(path.join(holder.skillsDir, path.basename(name)), { recursive: true, force: true });
    holder.save({ skills: holder.skills.filter((skill) => skill !== name) });
  }

  /** The effort levels an agent's harness offers for a job's run, or null when it offers none. */
  effortLevels(agentId: string): { value: string; label: string }[] | null {
    const record = this.store.getAgent(agentId);
    if (!record) return null;
    const levels = getAdapter(record.spec.harness.id)?.effort;
    return levels && levels.length > 0 ? levels : null;
  }

  private agentHolder(spec: AgentSpec): Holder {
    return {
      name: spec.name,
      skills: spec.skills,
      skillsDir: agentPaths(spec.id, this.catervasHome).skills,
      save: (patch) => {
        this.store.updateSpec({ ...this.record(spec.id).spec, ...patch });
        if (patch.skills) this.skillsChanged(spec.id);
        this.changed(spec.id);
      },
    };
  }

  /**
   * Everything an agent can use: its own connections, and what it has from its
   * group. Its own come first and win: a group's skill is left out when the
   * agent has one of the same name, and the group's GitHub account is used only
   * when the agent has none of its own.
   */
  private uses(spec: AgentSpec): AgentUses {
    const group = this.workspaces.groupOf(spec);
    const ownDir = agentPaths(spec.id, this.catervasHome).skills;
    return {
      group,
      skills: [
        ...spec.skills.map((name) => ({ name, dir: ownDir, inherited: false })),
        ...(group?.skills ?? [])
          .filter((name) => !spec.skills.includes(name))
          .map((name) => ({ name, dir: this.workspaces.groupSkillsDir(group!.id), inherited: true })),
      ],
      github: spec.github
        ? { accountId: spec.github.accountId, inherited: false, repositories: null }
        : group?.github
          ? { accountId: group.github.accountId, inherited: true, repositories: group.repositories }
          : null,
    };
  }

  /** An agent's own connections, in order to change them. */
  private own(agentId: string): Holder {
    return this.agentHolder(this.record(agentId).spec);
  }

  // ---- workspaces, kept in manager-workspaces.ts ------------------------------

  groups(): GroupView[] {
    return this.views.groups();
  }

  group(id: string): GroupView {
    return this.views.group(id);
  }

  /**
   * Make a workspace, and with it, when asked, its first agent and its Welcome page. The agent is named after the
   * workspace ("Catervas-agent") and copies the program and place of the person's most recent agent, or
   * is Claude Code on this computer when they have none (owner's decision, 2026-11-26). An agent that cannot be
   * made, because its program is not installed or its place cannot be reached, is only logged: the workspace and its
   * page are made all the same, and its Home asks the person to add an agent as it does for any empty workspace.
   */
  async createWorkspace(input: CreateGroupInput, ownerId: string = DEFAULT_OWNER): Promise<GroupView> {
    // A program the person chose by name is checked before anything is made, so that a program that is missing
    // refuses the whole request instead of leaving a workspace without the agent they asked for.
    const chosen = input.firstAgent && input.agentHarness !== undefined ? await this.workspaceAgentPlan(input.agentHarness, ownerId) : null;
    if (chosen) await this.usable(chosen.harness, chosen.runtime);
    const group = this.workspaces.createGroup(input, ownerId);
    const space = input.space === undefined ? null : readyMadeSpace(input.space);
    let agent: AgentView | null = null;
    if (input.firstAgent) {
      try {
        agent = await this.createWorkspaceAgent(group.id, group.name, ownerId, input.agentHarness, space, input.startAgent !== false);
        if (this.workspaces.groupSpec(group.id).firstAgent === "pending") this.markFirstAgent(group.id, "made");
      } catch (error) {
        console.error(`Could not make the first agent of the workspace "${group.name}": ${(error as Error).message}`);
      }
    }
    if (input.welcomePage) {
      this.items.createPage(group.id, WELCOME_PAGE_NAME, null, welcomePageMarkdown(group.name, agent?.name ?? null), null, WELCOME_PAGE_EMOJI);
      // And its knowledge base, which the Welcome page explains and its agents add to.
      createKnowledgeBase(this.items, group.id, group.name);
    }
    if (space) {
      layOutSpace(this.items, group.id, space);
      // Its jobs need an agent to run them, and are saved switched off, as every new workspace job is.
      if (agent) this.giveSpaceJobs(group.id, agent.id, space);
    }
    return this.views.group(group.id);
  }

  private markFirstAgent(groupId: string, state: "pending" | "made"): void {
    this.store.saveGroup({ ...this.workspaces.groupSpec(groupId), firstAgent: state });
  }

  private readonly makingFirstAgent = new Set<string>();

  /**
   * Make the first agent that a new workspace still owes: for a workspace marked "pending" whose first agent could
   * not be made, or whose Catervas went down before it was made. It makes at most one, also when called twice at once,
   * and never for a workspace whose first agent was made once or that has an agent to talk to by now.
   */
  async ensureFirstAgent(groupId: string): Promise<void> {
    if (this.makingFirstAgent.has(groupId)) return;
    this.makingFirstAgent.add(groupId);
    try {
      const spec = this.workspaces.groupSpec(groupId);
      if (spec.firstAgent !== "pending") return;
      const owned = chatAgentOf(this.workspaces.members(groupId)) !== null;
      if (!owned) await this.createWorkspaceAgent(groupId, spec.name, spec.ownerId, undefined, null);
      this.markFirstAgent(groupId, "made");
    } finally {
      this.makingFirstAgent.delete(groupId);
    }
  }

  /** Save a ready-made space's jobs, switched off, run by the workspace's first agent. One that is refused is only logged. */
  private giveSpaceJobs(groupId: string, agentId: string, space: ReadyMadeSpace): void {
    for (const job of space.jobs) {
      try {
        this.jobBook.create({ groupId }, parseJobSave({ ...job, runner: agentId }), { on: false });
      } catch (error) {
        console.error(`Could not save the job "${job.name}" of the ready-made space "${space.title}": ${(error as Error).message}`);
      }
    }
  }

  /**
   * The program and place of a new workspace's agent. The program is the one the person chose, or else that of their
   * most recent agent on a program that Catervas still knows, or else the first of the built-in programs that is
   * installed: Claude Code, then Codex. The place is copied from their most recent agent on that same program; with
   * none, it runs on this computer. No sign-in is copied: the agent thinks with its own Model center.
   */
  private async workspaceAgentPlan(harnessId: string | undefined, ownerId: string): Promise<{ harness: string; runtime: AgentSpec["runtime"]["type"] }> {
    // The agents are listed oldest first, so the last of the person's own is their most recent.
    const mine = this.store.listAgents().filter((record) => record.spec.ownerId === ownerId && !record.spec.jobsOnly && getAdapter(record.spec.harness.id) !== undefined);
    const harness = harnessId ?? mine.at(-1)?.spec.harness.id ?? (await this.firstInstalledProgram());
    const like = mine.filter((record) => record.spec.harness.id === harness).at(-1)?.spec;
    return { harness, runtime: like?.runtime.type ?? "local" };
  }

  /** The first built-in program installed on this computer, or the first of them when none is, which is then refused by name. */
  private async firstInstalledProgram(): Promise<string> {
    for (const adapter of builtinAdapters) {
      if ((await this.detect(adapter, true)) !== null) return adapter.id;
    }
    return builtinAdapters[0]!.id;
  }

  private async createWorkspaceAgent(
    groupId: string,
    workspaceName: string,
    ownerId: string,
    harnessId?: string,
    space: ReadyMadeSpace | null = null,
    start = true,
  ): Promise<AgentView> {
    const plan = await this.workspaceAgentPlan(harnessId, ownerId);
    const name = workspaceAgentName(workspaceName, new Set(this.store.listAgents().map((record) => record.spec.name)));
    const input: CreateAgentInput = {
      name,
      harness: { id: plan.harness },
      runtime: { type: plan.runtime, packages: [] },
      groupId,
      // A ready-made space's ecosystem is given while the agent is stopped, so that it starts once, with it.
      start: start && space === null,
    };
    const made = await this.create(input, { ownerId });
    if (space === null) return made;
    try {
      const ecosystem = ECOSYSTEMS.find((each) => each.id === space.ecosystem)!;
      await this.addEcosystem(made.id, ecosystem.id, { skills: ecosystem.skills.core });
    } catch (error) {
      // The agent works without it, and the person can give it from the Ecosystems tab.
      console.error(`Could not give ${made.name} the ecosystem "${space.ecosystem}": ${(error as Error).message}`);
    }
    if (start && plan.harness !== "gemini") await this.start(made.id);
    return this.get(made.id);
  }

  reorderGroups(input: ReorderGroupsInput): GroupView[] {
    return this.workspaces.reorderGroups(input);
  }

  updateGroup(id: string, input: UpdateGroupInput): GroupView {
    const before = this.workspaces.groupSpec(id).name;
    const group = this.workspaces.updateGroup(id, input);
    if (group.name !== before) {
      this.items.replaceOwnWords(id, WELCOME_PAGE_NAME, welcomeOpening(before), welcomeOpening(group.name));
      this.items.replaceOwnWords(id, ABOUT_PAGE_NAME, aboutHeading(before), aboutHeading(group.name));
    }
    if (input.resumeAfterReset === false) {
      for (const agentId of group.members) this.limitResumes.clearAgent(agentId);
    }
    return group;
  }

  private automaticEnabled(agentId: string, reason: AutomaticMessage): boolean {
    const id = this.store.getAgent(agentId)?.spec.group?.groupId;
    if (!id) return true;
    const workspace = this.groupSpec(id);
    return (reason === "limitReset" ? workspace.resumeAfterReset : workspace.continueOpenRequests) !== false;
  }

  deleteGroup(id: string): void {
    this.workspaces.deleteGroup(id);
    // A workspace's shared Model center from before 20 December 2026, when one was left.
    this.modelCenter.removeCenter(id);
  }

  /**
   * Close a workspace when its work ends and it is handed to the client: delete each of its
   * agents, with their folders, keys and sign-ins, then the workspace itself with its own sign-ins. The
   * person downloads the workspace for the client first; nothing of it is kept after.
   */
  async closeGroup(id: string): Promise<void> {
    this.workspaces.groupSpec(id);
    for (const member of this.workspaces.members(id)) await this.destroy(member.id);
    this.deleteGroup(id);
  }

  groupSpec(id: string): GroupSpec {
    return this.workspaces.groupSpec(id);
  }

  attachGroupSkill(id: string, name: string): GroupView {
    return this.workspaces.attachGroupSkill(id, name);
  }

  detachGroupSkill(id: string, name: string): GroupView {
    return this.workspaces.detachGroupSkill(id, name);
  }

  ownJobsOwner(agentId: string): JobOwner {
    return this.workspaces.ownJobsOwner(agentId);
  }

  // ---- export and import ----------------------------------------------------

  /** Write an agent out as a document that can make the same setup again. No keys, no sign-ins. */
  exportAgent(agentId: string): AgentExport {
    const { spec } = this.record(agentId);
    // For an agent in a group, the file also holds the skills it
    // has from the group, so that it makes a complete agent anywhere.
    const used = this.uses(spec);
    // The skills for attached files are left out while they are as the catalogue has them, because every agent
    // made from the file is given them anyway, and their text would make the file several megabytes.
    const written = used.skills.filter(
      ({ name, dir }) => !((FILE_SKILLS as readonly string[]).includes(name) && this.library.sameAsCatalog(name, path.join(dir, name))),
    );
    const skills = written.map(({ name, dir: root }) => {
      const files: Record<string, string> = {};
      const binary: Record<string, string> = {};
      const walk = (dir: string, prefix: string) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) walk(full, relative);
          else if (entry.isFile() && fs.statSync(full).size <= EXPORT_FILE_LIMIT) {
            const bytes = fs.readFileSync(full);
            // A font or a sound is no text, and would not come back as it was from one.
            if (isUtf8(bytes)) files[relative] = bytes.toString("utf8");
            else binary[relative] = bytes.toString("base64");
          }
        }
      };
      if (fs.existsSync(path.join(root, name))) walk(path.join(root, name), "");
      return { name, files, ...(Object.keys(binary).length > 0 && { binary }) };
    });
    return {
      format: "catervas-agent",
      version: 1,
      name: spec.name,
      harness: spec.harness,
      runtime: spec.runtime,
      settings: spec.settings,
      toolchains: spec.toolchains,
      approvals: spec.approvals,
      autostart: spec.autostart,
      skills,
      harnessFiles: this.ownHarnessFiles(agentId),
      prTemplate: spec.prTemplate,
      // Only the agent's own jobs; a workspace's jobs stay with the workspace.
      ...(!spec.group && { jobs: this.ownJobs(agentId) }),
    };
  }

  /** The jobs of an agent in no workspace, as an export holds them. */
  private ownJobs(agentId: string): { workflow: Workflow; effort: string }[] {
    return this.store.jobsOf({ agentId }).map((job) => ({ workflow: job.workflow, effort: job.effort }));
  }

  /** Give an agent in no workspace jobs of its own, each with a new id and switched off. */
  private copyOwnJobs(agentId: string, ownerId: string, jobs: { workflow: Workflow; effort: string }[]): void {
    const now = Date.now();
    for (const { workflow, effort } of jobs) {
      let id = newJobId();
      while (this.store.jobIdTaken(id)) id = newJobId();
      this.store.insertJob({ id, ownerId, owner: { agentId }, workflow: { ...workflow, id }, effort, enabled: false, now });
      this.jobBook.fitEffort(id);
    }
  }

  /**
   * Put saved text into some of an agent's harness files. The same checks apply
   * as when a person saves a file. A file that fails them, or that this harness
   * does not have, is left out and the others still go in.
   */
  private applyHarnessFiles(agentId: string, files: { id: string; content: string }[]): void {
    for (const file of files) {
      try {
        this.writeHarnessFile(agentId, file.id, file.content);
      } catch (error) {
        if (!(error instanceof CatervasError)) throw error;
      }
    }
  }

  /** Make a new agent from an exported document. A file from before 25 December 2026 can name connectors, which are ignored. */
  async importAgent(document: AgentExport, ownerId: string = DEFAULT_OWNER): Promise<AgentView> {
    const taken = new Set(this.store.listAgents().map((record) => record.spec.name));
    let name = document.name;
    for (let count = 2; taken.has(name); count++) name = `${document.name.slice(0, 58)}-${count}`;
    for (const skill of document.skills) {
      if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(skill.name)) {
        throw new CatervasError(400, `"${skill.name}" is not a usable skill name.`);
      }
      for (const file of [...Object.keys(skill.files), ...Object.keys(skill.binary ?? {})]) {
        // A file may only land inside its own skill's folder.
        if (path.isAbsolute(file) || file.split(/[\\/]/).includes("..")) {
          throw new CatervasError(400, "This file contains a skill that reaches outside its own folder.");
        }
      }
    }
    const created = await this.create({
      name,
      harness: document.harness,
      runtime: document.runtime,
      settings: document.settings,
      toolchains: document.toolchains,
      approvals: document.approvals,
      autostart: document.autostart,
      // The saved file holds the agent's own instructions, or none if it had none.
    }, { defaultInstructions: false, ownerId });
    const root = agentPaths(created.id, this.catervasHome).skills;
    for (const skill of document.skills) {
      // The file's own copy of a skill replaces one the new agent was given.
      fs.rmSync(path.join(root, skill.name), { recursive: true, force: true });
      const written = [
        ...Object.entries(skill.files).map(([file, text]) => [file, Buffer.from(text, "utf8")] as const),
        ...Object.entries(skill.binary ?? {}).map(([file, bytes]) => [file, Buffer.from(bytes, "base64")] as const),
      ];
      for (const [file, bytes] of written) {
        const target = path.join(root, skill.name, file);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, bytes);
      }
    }
    this.store.updateSpec({
      ...this.record(created.id).spec,
      // The skills in the file, and the ones every new agent is given for attached files.
      skills: [...new Set([...this.record(created.id).spec.skills, ...document.skills.map((skill) => skill.name)])],
      prTemplate: document.prTemplate,
    });
    this.applyHarnessFiles(created.id, document.harnessFiles);
    // An agent made from a file is in no workspace, so its jobs are its own. A file saved while whiteboards were in
    // Catervas may hold the agent's whiteboard: the jobs drawn on it are copied too, and the rest of it is ignored.
    const drawn = (document.board?.workflows ?? []).map((workflow) => ({ workflow, effort: DEFAULT_JOB_EFFORT }));
    const jobs = [...(document.jobs ?? []), ...drawn];
    if (jobs.length > 0) this.copyOwnJobs(created.id, ownerId, jobs);
    return this.changed(created.id);
  }

  /** Give an agent its own copy of a skill from the library. */
  attachSkill(agentId: string, name: string): AgentView {
    if (this.homeSkillDirs(agentId).has(name)) {
      throw new CatervasError(409, `${this.record(agentId).spec.name} has a skill of its own named "${name}", which it uses already.`);
    }
    this.attachSkillTo(this.own(agentId), name);
    return this.get(agentId);
  }

  /**
   * The skills an agent has in its own home folder, which the agent, its program or the person put there, by the name
   * of their folder, each with the real folder it is in. What Catervas put there carries a mark and is left out. A
   * folder that is a link counts only while it leads to a place inside the agent's own folders.
   */
  private homeSkillDirs(agentId: string): Map<string, { dir: string; within: string; entry: string }> {
    const { spec } = this.record(agentId);
    const paths = agentPaths(spec.id, this.catervasHome);
    const adapter = getAdapter(spec.harness.id);
    const found = new Map<string, { dir: string; within: string; entry: string }>();
    for (const root of [...(adapter?.skillsDir ? [adapter.skillsDir(paths)] : []), ...(adapter?.moreSkillsDirs?.(paths) ?? [])]) {
      let folder: string;
      let own: string[];
      let names: string[];
      try {
        folder = fs.realpathSync(root);
        own = [paths.home, paths.workspace].filter((each) => fs.existsSync(each)).map((each) => fs.realpathSync(each));
        if (!isInside(fs.realpathSync(paths.home), folder)) continue;
        names = listAgentFolder(paths.home, folder).flatMap((each) => (each.name.startsWith(".") ? [] : [each.name])).sort();
      } catch {
        continue;
      }
      for (const name of names.slice(0, MOST_HOME_SKILLS)) {
        if (found.has(name)) continue;
        // Under the real folder, so that a folder changed for a link later does not lead a deletion elsewhere.
        const entry = path.join(folder, name);
        try {
          const dir = fs.realpathSync(entry);
          // Which of the agent's folders it is in goes with it, because the agent can still change it for a link.
          const within = own.find((each) => isInside(each, dir));
          if (within === undefined || agentPlace(within, path.join(dir, MARKER)) !== null || skillInstructions({ dir, within }) === null) continue;
          found.set(name, { dir, within, entry });
        } catch {
          // A link that leads nowhere, such as one that only means something inside a container.
        }
      }
    }
    return found;
  }

  /** The skills an agent has in its own home folder, and how each stands to the shelf. */
  homeSkills(agentId: string): HomeSkill[] {
    return [...this.homeSkillDirs(agentId)].map(([name, folder]) => ({
      name,
      description: skillDescription(skillInstructions(folder) ?? ""),
      ...this.library.standing(name, folder, agentId),
    }));
  }

  /** The folder of a skill an agent can use: its own in its home folder first, as its program finds it, then a copy it was given. */
  private skillDirOf(agentId: string, name: string): SkillFolder {
    const own = this.homeSkillDirs(agentId).get(name);
    if (own) return own;
    const { spec } = this.record(agentId);
    const given = this.uses(spec).skills.find((skill) => skill.name === name);
    if (!given) throw new CatervasError(404, `${spec.name} does not have the skill "${name}".`);
    return path.join(given.dir, name);
  }

  /** A skill an agent can use, as its card shows it. */
  readAgentSkill(agentId: string, name: string, file?: string): SkillContents {
    const dir = this.skillDirOf(agentId, name);
    return readSkill(dir, { name, description: skillDescription(skillInstructions(dir) ?? "") }, file);
  }

  /** A skill a workspace gives its agents, as its card shows it. */
  readGroupSkill(id: string, name: string, file?: string): SkillContents {
    const group = this.workspaces.groupSpec(id);
    if (!group.skills.includes(name)) throw new CatervasError(404, `${group.name} does not have the skill "${name}".`);
    const dir = path.join(this.workspaces.groupSkillsDir(id), name);
    return readSkill(dir, { name, description: skillDescription(skillInstructions(dir) ?? "") }, file);
  }

  /** Put a skill an agent has on the shelf, for the person. `replace` puts the agent's newer one in place of its older. */
  shelveSkill(agentId: string, name: string, replace: boolean): SkillInfo {
    return this.library.addSkillFrom(this.skillDirOf(agentId, name), name, { id: agentId, name: this.record(agentId).spec.name }, replace, true);
  }

  /**
   * How add_skill puts a skill the agent made on the shelf: one of its home folder by its name, or a folder inside
   * its project or home folder. It never replaces one, because a job reads its skills from the shelf at each run, so
   * an agent could change what the agents of another workspace do.
   */
  private skillAdder(agentId: string): (skill: string) => SkillInfo {
    return (skill) => {
      const { spec } = this.record(agentId);
      const by = { id: agentId, name: spec.name };
      const own = this.homeSkillDirs(agentId).get(skill);
      if (own) return this.library.addSkillFrom(own, skill, by);
      const paths = agentPaths(agentId, this.catervasHome);
      const seen = this.runtime(spec).view(spec);
      let asked = skill.replace(/^~(?=\/|$)/, seen.home);
      // An agent in a container names a folder as it sees it; the same folder is on this computer under its own paths.
      for (const [inside, here] of [[seen.workspace, paths.workspace], [seen.home, paths.home]] as const) {
        if (inside !== here && (asked === inside || asked.startsWith(`${inside}/`))) {
          asked = path.join(here, asked.slice(inside.length));
          break;
        }
      }
      let dir: string;
      try {
        dir = fs.realpathSync(path.resolve(paths.workspace, asked));
        if (path.basename(dir) === SKILL_TEXT) dir = path.dirname(dir);
      } catch {
        throw new CatervasError(404, `You have no skill named "${skill}", and there is no folder of that name in your project folder. Give the name of a skill in your home folder, or the path of the skill's folder.`);
      }
      const roots = [paths.workspace, paths.home].map((each) => fs.realpathSync(each));
      const within = roots.find((root) => isInside(root, dir));
      if (within === undefined) throw new CatervasError(403, `"${skill}" is not inside your project folder or your home folder.`);
      const folder = { dir, within };
      const text = skillInstructions(folder);
      if (text === null) throw new CatervasError(400, `"${skill}" is not a skill: a skill is a folder with a file ${SKILL_TEXT} in it.`);
      if (agentPlace(within, path.join(dir, MARKER)) !== null) throw new CatervasError(409, `"${skill}" came from Catervas, which has it already.`);
      return this.library.addSkillFrom(folder, skillName(text) ?? path.basename(dir), by);
    };
  }

  detachSkill(agentId: string, name: string): AgentView {
    // A skill of the agent's own is its folder in the agent's home folder, or only the link where it is a link.
    const own = this.homeSkillDirs(agentId).get(name);
    if (own && !this.record(agentId).spec.skills.includes(name)) {
      removeAgentPlace(agentPaths(agentId, this.catervasHome).home, own.entry);
      // Its workspace possibly gives one of the same name, which comes in its place now.
      this.skillsChanged(agentId);
      this.changed(agentId);
      return this.get(agentId);
    }
    this.detachSkillFrom(this.own(agentId), name);
    return this.get(agentId);
  }

  /**
   * Give an agent the skills of an ecosystem the person chose, in one step.
   * Each skill becomes the agent's own copy, taken straight from the
   * ready-made library; the shelf of this Catervas is never changed, because
   * only the owner of the machine may put things on it. A skill the agent can
   * already use, as its own or from its workspace, is left out. The
   * ecosystem's instructions go at the end of the agent's instructions file,
   * once. Resolves with what was given.
   */
  async addEcosystem(
    agentId: string,
    ecosystemId: string,
    chosen: { skills: string[] },
  ): Promise<EcosystemAdded> {
    const ecosystem = chosenEcosystem(ecosystemId, chosen);
    const uses = this.uses(this.record(agentId).spec);
    const skills = [...new Set(chosen.skills)].filter((name) => !uses.skills.some((each) => each.name === name));
    for (const name of skills) {
      const holder = this.own(agentId);
      this.library.copyCatalogSkill(name, path.join(holder.skillsDir, name));
      holder.save({ skills: [...holder.skills, name] });
    }
    const instructions = this.addEcosystemInstructions(agentId, ecosystem);
    // A new thread reads the lines by itself where the program reads new skills while it runs.
    if (instructions === "written" && !getAdapter(this.record(agentId).spec.harness.id)?.readsNewSkills) this.waitForRestart(agentId);
    // Kept with the agent, so that the Agents page can say which ecosystems each agent was given.
    const given = this.record(agentId).spec;
    if (!(given.ecosystems ?? []).includes(ecosystem.id)) this.store.updateSpec({ ...given, ecosystems: [...(given.ecosystems ?? []), ecosystem.id] });
    return { agent: this.get(agentId), skills, instructions };
  }

  /**
   * Put an ecosystem's instructions after what the agent's instructions file already says. They name only skills the
   * agent has. Where they are there already, a skill given since is added to them, unless the person changed them.
   */
  private addEcosystemInstructions(agentId: string, ecosystem: Ecosystem): EcosystemAdded["instructions"] {
    const file = this.harnessFiles(agentId).find((each) => each.id === "instructions");
    if (!file || file.content === null) return "no-file";
    const has = this.uses(this.record(agentId).spec).skills.map((skill) => skill.name);
    const existing = file.content.trimEnd();
    const next = hasEcosystemLines(file.content, ecosystem)
      ? withEcosystemLines(file.content, ecosystem, has)
      : `${existing === "" ? "" : `${existing}\n\n`}${ecosystemSection(ecosystem, has)}\n`;
    if (next === null || next === file.content) return "already";
    try {
      this.writeHarnessFile(agentId, file.id, next);
      return "written";
    } catch (error) {
      // An instructions file with no room left keeps what it has; the skills are still given.
      if (!(error instanceof CatervasError)) throw error;
      return "no-room";
    }
  }

  // ---- the account behind the harness ------------------------------------------

  /**
   * Where the harness's BROWSER program writes the pages it is asked to open: a small program written into the
   * agent's run folder, so that a sign-in page reaches the dashboard instead of a browser the agent cannot open.
   */
  private browserProgram(agentId: string): { program: string; pages: string } {
    const run = agentPaths(agentId, this.catervasHome).run;
    fs.mkdirSync(run, { recursive: true });
    const pages = path.join(run, "browser-pages");
    const program = path.join(run, "browser-open");
    fs.writeFileSync(program, `#!/bin/sh\nprintf '%s\\n' "$1" >> '${pages.replaceAll("'", "'\\''")}'\n`, { mode: 0o755 });
    return { program, pages };
  }

  // ---- the connectors of a person's own Claude account ---------------------------

  /**
   * Whether an agent has its own Claude sign-in and the tab Claude Connectors: one on a program that can use a Claude
   * account, on this computer or in a container (owner, 24 December 2026). In a container the program keeps its
   * sign-in in the agent's home folder, which is on this computer, so a new container finds it.
   */
  offersClaudeConnectors(spec: AgentSpec): boolean {
    const adapter = getAdapter(spec.harness.id);
    return adapter?.claudeAccount === true && (spec.runtime.type === "local" || adapter.docker !== undefined);
  }

  /** The agents that are in another workspace than this one. An agent in no workspace stands alone. */
  private agentsElsewhere(agentId: string): AgentRecord[] {
    const here = this.store.getAgent(agentId)?.spec.group?.groupId;
    return this.store.listAgents().filter(({ spec }) => spec.id !== agentId && (here === undefined || spec.group?.groupId !== here));
  }

  /** An agent and its workspace as the person calls them. */
  private asKnown(spec: AgentSpec): { id: string; agent: string; workspace: string | null } {
    return { id: spec.id, agent: spec.name, workspace: spec.group ? (this.store.getGroup(spec.group.groupId)?.spec.name ?? null) : null };
  }

  /** The same for a call that needs it, with the reason when it does not. Answers the agent's id. */
  claudeAgent(agentId: string): string {
    const { spec } = this.record(agentId);
    if (!this.offersClaudeConnectors(spec)) throw new CatervasError(400, "Claude connectors work only for an agent on Claude Code.");
    return agentId;
  }

  /** The agent's own Claude sign-in among the sources of its Model center. */
  private claudeSource(agentId: string): ModelSource | undefined {
    return this.modelCenter.read(agentId).sources.find((each) => each.signIn);
  }

  private dropClaudeSource(agentId: string): number | null {
    const own = this.claudeSource(agentId);
    if (!own) return null;
    const place = this.modelCenter.read(agentId).order.indexOf(own.id);
    this.modelCenter.remove(agentId, own.id);
    return place === -1 ? null : place;
  }

  /** The sign-in's source while a connector of its account is on, which then goes before every other key. */
  private neededClaudeSource(spec: AgentSpec): string | undefined {
    return this.offersClaudeConnectors(spec) && this.claudeConnectors.needsPlan(spec.id) ? this.claudeSource(spec.id)?.id : undefined;
  }

  /** The same for the ChatGPT plan whose connectors or skills are on. */
  private neededChatGptSource(spec: AgentSpec): string | undefined {
    return this.offersChatGptConnectors(spec) ? this.chatgptConnectors.neededPlan(spec.id) : undefined;
  }

  /** Whether the Model center holds a key beside the sign-in that the agent could think with. */
  private hasOtherModelKey(agentId: string): boolean {
    const spec = this.store.getAgent(agentId)?.spec;
    const adapter = spec ? getAdapter(spec.harness.id) : undefined;
    if (!spec?.group || !adapter) return false;
    const { sources, order } = this.modelCenter.read(agentId);
    const kinds = this.modelKindsOf(adapter);
    return sources.some((each) => !each.signIn && kinds.has(each.kind) && order.includes(each.id));
  }

  /** What Claude Code's own commands run with: the agent's profile, and none of its Model center keys. */
  private async claudeProgram(agentId: string): Promise<{ spec: AgentSpec; command: string; cwd: string; env: Record<string, string>; install?: string[] }> {
    const { spec } = this.record(this.claudeAgent(agentId));
    const { adapter, detected } = await this.usable(spec.harness.id, spec.runtime.type);
    const runtime = this.runtime(spec);
    await runtime.prepare(spec);
    const paths = agentPaths(agentId, this.catervasHome);
    const boxed = spec.runtime.type === "docker";
    // In a container the program sees its folders elsewhere, as at a start. With the folders as this computer names
    // them, Claude Code would keep its sign-in on the container's own disk, and lose it with the container.
    const seen = boxed ? { ...paths, ...runtime.view(spec) } : paths;
    return {
      spec,
      command: detected.path,
      cwd: paths.workspace,
      env: { ...adapter.profileEnv?.(seen, detected), ...this.agentEnv(spec) },
      // An agent that never started has no image with the program yet.
      ...(boxed && { install: adapter.docker?.install(detected.version) ?? [] }),
    };
  }

  private async runClaude(agentId: string, args: string[], timeoutMs: number, more?: { env: Record<string, string>; input: string; reply?: (line: string) => string | null | undefined }): Promise<RunResult> {
    const { spec, command, cwd, env, install } = await this.claudeProgram(agentId);
    return this.runtime(spec).run(spec, command, args, { cwd, env: { ...env, ...more?.env }, ...(more && { input: more.input }), ...(more?.reply && { reply: more.reply }), ...(install && { install }), timeoutMs, outputLimit: 400_000 });
  }

  /**
   * Claude Code's sign-in, which hands the page to open to a program of Catervas's in place of a browser. For an agent
   * in a container there is no such page (`pages` is null): the answer of that page goes to the person's computer,
   * where the program in the container does not listen. Claude Code then prints the page that shows a code.
   */
  private async openClaudeSignIn(agentId: string): Promise<{ terminal: AgentTerminal; pages: string | null }> {
    const { spec, command, env, install } = await this.claudeProgram(agentId);
    // Wide, so that no address or reason is broken over two lines.
    const open = (browser: string) =>
      this.runtime(spec).openTerminal(spec, { cols: 500, rows: 40, env: { ...env, BROWSER: browser }, run: { command, args: ["auth", "login"] }, ...(install && { install }) });
    // A program that does nothing, so that Claude Code looks for no browser in the container.
    if (spec.runtime.type === "docker") return { terminal: await open("true"), pages: null };
    const { program, pages } = this.browserProgram(agentId);
    fs.writeFileSync(pages, "");
    return { terminal: await open(program), pages };
  }

  /**
   * Give a running agent a change of what it gets from the person's own account, a moment later, once for several
   * changes. Most changes reach the agent as it runs (`applyLive`). With `why`, the agent's program reads the change
   * only when it starts: what an older Catervas told the agent at its start ("needs-start"), or a new sign-in
   * ("new-plan"), which needs a start only while the agent does not think with that plan yet. Each change that came in
   * the same moment keeps what it needs: a restart that is owed stays owed, and so does a change without one.
   */
  private restartForAccount(agentId: string, what: string | string[], why?: "new-plan" | "needs-start"): void {
    const before = this.accountRestarts.get(agentId);
    clearTimeout(before?.timer);
    const waiting = {
      what: [...new Set([...(before?.what ?? []), ...[what].flat()])],
      needsStart: before?.needsStart === true || why === "needs-start",
      newPlan: before?.newPlan === true || why === "new-plan",
      live: before?.live === true || why === undefined,
    };
    // Written down until the agent has it: Catervas can stop before that, and the agent would go on with what is
    // switched off. As an object, the change needs a restart. As a list, Catervas still has to look at it.
    this.store.setHostSetting(accountRestartKey(agentId), JSON.stringify(waiting.needsStart || waiting.newPlan ? { restart: waiting.what } : waiting.what));
    const timer = setTimeout(() => {
      this.accountRestarts.delete(agentId);
      // The note stays for the next start of Catervas.
      if (this.detaching) return;
      // An agent that was started after the sign-in thinks with the plan already, and possibly writes its first reply.
      const plan = this.claudeSource(agentId);
      const thinksWithPlan = plan !== undefined && this.modelInUse.get(agentId)?.sourceId === plan.id;
      if (waiting.needsStart || (waiting.newPlan && !thinksWithPlan)) void this.restartToConnect(agentId, waiting.what).catch(() => undefined);
      else if (waiting.live) void this.applyLive(agentId, waiting.what).catch(() => undefined);
      else this.changeGiven(agentId);
    }, ACCOUNT_RESTART_WAIT_MS);
    timer.unref?.();
    this.accountRestarts.set(agentId, { timer, ...waiting });
  }

  /** The agent has the change that Catervas wrote down for it. The note stays while another change or a restart waits. */
  private changeGiven(agentId: string): void {
    if (this.accountRestarts.has(agentId) || this.restartWhenIdle.has(agentId) || this.connectionRestarts.has(agentId)) return;
    if (this.store.hostSetting(accountRestartKey(agentId))) this.store.setHostSetting(accountRestartKey(agentId), "");
  }

  /** The change that Catervas wrote down for an agent and has not given it yet. See `restartForAccount`. */
  private owedChange(agentId: string): { restart: boolean; what: string[] } | null {
    const note = this.store.hostSetting(accountRestartKey(agentId));
    if (!note) return null;
    try {
      const read = JSON.parse(note) as unknown;
      const list = (value: unknown) => (Array.isArray(value) ? value.filter((each): each is string => typeof each === "string") : []);
      if (Array.isArray(read)) return { restart: false, what: list(read) };
      if (read && typeof read === "object" && "restart" in read) return { restart: true, what: list(read.restart) };
    } catch {
      // A text, from a Catervas before the notes were lists.
    }
    return { restart: false, what: [note] };
  }

  // ---- the connectors and skills of a person's own ChatGPT account ---------------

  /** Whether an agent has the tab ChatGPT Connectors: on this computer, in a workspace, on a program that can use a ChatGPT account. */
  offersChatGptConnectors(spec: AgentSpec): boolean {
    return spec.runtime.type === "local" && spec.group !== null && getAdapter(spec.harness.id)?.chatgptAccount !== undefined;
  }

  /** The same for a call that needs it, with the reason when it does not. Answers the agent's id. */
  chatgptAgent(agentId: string): string {
    const { spec } = this.record(agentId);
    if (!this.offersChatGptConnectors(spec)) throw new CatervasError(400, "ChatGPT connectors work only for an agent on Codex on this computer, in a workspace.");
    return agentId;
  }

  /** The small program that starts Codex for an agent with what the person switched on. */
  private codexStart(agentId: string): string {
    return path.join(agentPaths(agentId, this.catervasHome).run, "codex-start");
  }

  /** The ChatGPT plan whose account the agent's tab shows: the first in the order of its Model center. */
  private chatgptPlan(agentId: string): { sourceId: string; name: string; otherKey: boolean; limitedUntil: number | null } | null {
    const { sources, order } = this.modelCenter.read(agentId);
    const plans = sources.filter((each) => each.kind === "chatgpt");
    const plan = order.map((id) => plans.find((each) => each.id === id)).find((each) => each !== undefined) ?? plans[0];
    if (!plan) return null;
    const rests = plan.limitedUntil !== null && plan.limitedUntil > Date.now() ? plan.limitedUntil : null;
    return { sourceId: plan.id, name: plan.label, otherKey: order.some((id) => id !== plan.id), limitedUntil: rests };
  }

  private async readChatGptAccount(agentId: string, sourceId: string, first: (account: CodexAccount) => void): Promise<CodexAccount> {
    const { spec } = this.record(agentId);
    const secret = this.vault.get(modelSecretKey(agentId, sourceId));
    const tokens = secret === undefined ? null : await this.freshChatGpt(agentId, sourceId, secret);
    if (!tokens) throw new CatervasError(409, "its sign-in ended. Sign out here, then sign in again.");
    const { detected } = await this.usable(spec.harness.id, spec.runtime.type);
    return readCodexAccount(detected.path, path.join(agentPaths(agentId, this.catervasHome).run, "chatgpt-account"), tokens, first);
  }

  // ---- the workspace's Model center ----------------------------------------------

  /**
   * Put a Model center key into an agent's start. Where its kind says how, the agent gets only a stand-in, made from
   * its own secret, and Catervas's address, which names the source: Catervas puts the real key on each call (owner,
   * 13 December 2026: no agent sees a real model key). Nothing is kept in memory, so the agents that run on when
   * Catervas restarts go on calling. Otherwise the real key goes in, as before.
   */
  private giveModelKey(
    spec: AgentSpec,
    source: ModelSource,
    way: Extract<ModelKindLaunch, { env: string }>,
    launch: Awaited<ReturnType<HarnessAdapter["materialize"]>>,
    secret: string,
  ): void {
    if (!way.proxy) {
      launch.env[way.env] = secret;
      return;
    }
    Object.assign(launch.env, this.standInKey(spec, source.kind, way.env, way.proxy));
  }

  /** The two variables of a kind whose calls go through Catervas: the stand-in key and Catervas's address. */
  private standInKey(spec: AgentSpec, kind: ModelSourceKind, env: string, proxy: ModelProxyWay): Record<string, string> {
    return {
      [env]: `${proxy.keyStart}${MODEL_STAND_IN_MARK}${this.proxySecret(spec.id)}`,
      [proxy.hostEnv]: `${this.daemonUrlFor(spec)}/agent/${spec.id}/model/${kind}/${CURRENT_SOURCE}`,
    };
  }

  /**
   * Whether an agent's program gets its key variables with each opening and none at its start. With a source, whether
   * a start on that source gives the program no key variable: only the stand-in key of a kind that goes through
   * Catervas travels with an opening, because a real key never goes into the settings of a conversation. A key of
   * another kind goes into the start as before, and a move from it or to it needs a new start.
   */
  private keysGoAtOpening(adapter: HarnessAdapter | undefined, source?: ModelSource | null): boolean {
    if (adapter?.keysAtOpening !== true) return false;
    if (!source || source.signIn) return true;
    const way = adapter.modelKinds?.[source.kind];
    return way !== undefined && "env" in way && way.proxy !== undefined;
  }

  /** Whether this start of the agent gave its program no key variable, because each conversation gets them when it opens. */
  private startedWithKeysAtOpening(agentId: string): boolean {
    try {
      return (JSON.parse(this.store.hostSetting(startBoundKey(agentId)) || "{}") as { keys?: unknown }).keys === "opening";
    } catch {
      return false;
    }
  }

  /**
   * The key variables that each conversation of an agent gets when it opens or is picked up, for a program that reads
   * them there (`keysAtOpening`). None when the agent thinks with its own sign-in or with no key, so that such a
   * conversation uses the sign-in in the agent's folder.
   */
  private keysForOpening(spec: AgentSpec): Record<string, string> | undefined {
    const adapter = getAdapter(spec.harness.id);
    const inUse = this.modelInUse.get(spec.id);
    if (!this.keysGoAtOpening(adapter) || !inUse?.live || !this.startedWithKeysAtOpening(spec.id)) return undefined;
    const way = adapter?.modelKinds?.[inUse.kind];
    return way && "env" in way && way.proxy ? this.standInKey(spec, inUse.kind, way.env, way.proxy) : undefined;
  }

  /**
   * A model call that an agent sends through Catervas: the stand-in key is checked, and the answer says where the
   * call goes and with which real key. Refused when the stand-in is not this agent's, or the source is not one of the
   * kind in the agent's own Model center.
   */
  modelProxyTarget(
    agentId: string,
    kind: string,
    sourceId: string,
    presented: string | undefined,
  ): { upstream: string; auth: ModelProxyWay["auth"]; key: string; sourceId: string } {
    const record = this.store.getAgent(agentId);
    const adapter = record ? getAdapter(record.spec.harness.id) : undefined;
    const way = adapter?.modelKinds?.[kind as ModelSourceKind];
    const proxy = way && "env" in way ? way.proxy : undefined;
    if (!record || !proxy) throw new CatervasError(404, "This agent sends no model calls of that kind through Catervas.");
    const mark = `${proxy.keyStart}${MODEL_STAND_IN_MARK}`;
    const secret = presented?.startsWith(mark) ? presented.slice(mark.length) : undefined;
    this.checkAgentSecret(agentId, secret);
    // A call can come before a Catervas that started again reached the agent, so the note of its start is read too.
    const inUse = this.modelInUse.get(agentId) ?? this.keptModelInUse(agentId);
    // A reply that was under way when the agent moved to a key of another kind still calls the address of its kind.
    // It is answered with the key of that kind from before the move.
    const own = inUse?.live === true && inUse.kind === kind;
    const named = sourceId !== CURRENT_SOURCE ? sourceId : own ? inUse.sourceId : (inUse?.before?.[kind as ModelSourceKind] ?? inUse?.sourceId);
    const source = this.modelCenter.read(agentId).sources.find((each) => each.id === named);
    const key = source?.kind === kind ? this.vault.get(modelSecretKey(agentId, source.id)) : undefined;
    if (key === undefined || source?.signIn) throw new CatervasError(409, "That key is no longer in this agent's Model center. Send your message again.");
    return { upstream: proxy.upstream, auth: proxy.auth, key, sourceId: source!.id };
  }

  /** The key that each agent thought with before a move to another kind that is on its way to the runner. Null for none. */
  private readonly modelMovingFrom = new Map<string, ModelInUse | null>();

  /** The newest call of each agent that its maker refused, with the key that the call left with. */
  private readonly refusedCalls = new Map<string, { sourceId: string; at: number }>();

  /**
   * The maker refused a model call of an agent, at a usage limit or for another reason. The agent's program reports
   * it as a refused reply a moment later. Every refusal counts, not only a 429: after a move, a refusal of the key
   * that the agent moved to must replace the one of the key before, or it is laid on the key before.
   */
  modelCallRefused(agentId: string, sourceId: string): void {
    this.refusedCalls.set(agentId, { sourceId, at: Date.now() });
  }

  /**
   * The key that a refused reply belongs to: the key of the newest call that the maker refused, when that was a
   * moment ago, and otherwise the key that the agent thinks with. After a move with no new start, a call of another
   * thread that left with the key before can still be refused, and its refusal must not rest the key that the agent
   * moved to. Null when the person removed that key meanwhile: the refusal then says nothing about any key that is left.
   */
  private refusedSource(agentId: string, sessionId: string | null): ModelInUse | null {
    const inUse = this.modelInUse.get(agentId) ?? null;
    const sources = () => this.modelCenter.read(agentId).sources;
    // After a move to a key of another kind, a thread that did not take the key yet still thinks with the one that
    // its conversation was opened with. Its refusal belongs to that key, also when no call through Catervas names it,
    // as for the agent's own sign-in. While a move is on its way to the runner, each other conversation still holds
    // the key that the agent leaves.
    const own = this.heldKey(agentId, sessionId);
    const held = own !== undefined ? own : this.modelMovingFrom.has(agentId) ? this.modelMovingFrom.get(agentId) : undefined;
    if (held !== undefined) return held && sources().some((each) => each.id === held.sourceId) ? held : null;
    const refused = this.refusedCalls.get(agentId);
    if (!inUse?.live || !refused || Date.now() - refused.at > REFUSED_CALL_MS || refused.sourceId === inUse.sourceId) return inUse;
    const source = sources().find((each) => each.id === refused.sourceId);
    return source ? { centerId: agentId, sourceId: source.id, kind: source.kind, label: source.label } : null;
  }

  private modelKindsOf(adapter: HarnessAdapter): Set<ModelSourceKind> {
    const kinds = new Set(Object.keys(adapter.modelKinds ?? {}) as ModelSourceKind[]);
    // Only Codex can use a ChatGPT plan, and `chatgptAccount` marks it. A program file from an earlier version can name one.
    if (!adapter.chatgptAccount) kinds.delete("chatgpt");
    return kinds;
  }

  /**
   * The source of the agent's own Model center that it starts with: the first in the order that its harness
   * takes and that is not resting at its limit. With `orResting`, the one whose rest ends first when all of them rest,
   * so that an agent that starts then still has a key (owner's fault of 19 December 2026).
   */
  private modelCenterSource(spec: AgentSpec, adapter: HarnessAdapter, orResting = false, prefer?: string): ReturnType<ModelCenter["pick"]> {
    if (!spec.group || !adapter.modelKinds) return null;
    const kinds = this.modelKindsOf(adapter);
    // A ChatGPT sign-in file is read inside the agent's own folder, which only an agent on this computer has as a
    // plain folder.
    if (spec.runtime.type !== "local") kinds.delete("chatgpt");
    return this.modelCenter.pick(spec.id, kinds, prefer ?? this.neededClaudeSource(spec) ?? this.neededChatGptSource(spec) ?? undefined, orResting);
  }

  /**
   * Before a message, move a running agent to a better source of its Model center when one is ready: one earlier in
   * the order than the one it runs on, or any source when it runs on none. This
   * is how an agent goes back to its main key once that key's rest has ended, and how an agent that started with no
   * key takes one. Before 19 December 2026 both needed a restart by hand, and an agent that started while its only
   * subscription rested answered "Authentication required" to every message. The agent never moves to a source later
   * in the order here, which only a refusal does (`onModelRefusal`), so a workspace set to stop at a limit stays
   * stopped. The move waits while a reply is written or a background command still runs, which a restart would cut.
   */
  private async takeBetterModelSource(agentId: string): Promise<void> {
    // A move under way, for a limit or to a better source: the message goes once the agent runs again. Two
    // conversations written to seconds apart would otherwise send the second into an agent that restarts.
    const moving = this.modelMoves.get(agentId);
    if (moving) {
      await moving.catch(() => undefined);
      return;
    }
    const record = this.store.getAgent(agentId);
    if (!record || record.state !== "running" || !record.spec.group || this.modelMoving.has(agentId)) return;
    const adapter = getAdapter(record.spec.harness.id);
    if (!adapter?.modelKinds) return;
    const ready = this.modelCenterSource(record.spec, adapter);
    if (!ready) return;
    const inUse = this.modelInUse.get(agentId);
    if (inUse?.sourceId === ready.source.id) return;
    if (inUse) {
      const order = this.modelCenter.read(agentId).order;
      const now = order.indexOf(inUse.sourceId);
      // A connector of the person's Claude account needs that account's plan, wherever it stands in the order.
      const better = this.neededClaudeSource(record.spec) === ready.source.id || now === -1 || order.indexOf(ready.source.id) < now;
      if (!better) return;
    }
    if ((this.live.get(agentId)?.busy.size ?? 0) > 0 || this.waitingAfterReply(agentId).length > 0) return;
    this.modelMoving.add(agentId);
    try {
      await this.moveModel(agentId);
      // No thread works, so no call is on its way with the key before. A call of it that the maker refused a moment
      // ago and that the program got over by itself must not take the next refusal, which belongs to the new key.
      this.refusedCalls.delete(agentId);
    } catch (error) {
      console.error(`The move of agent ${agentId} to a ready model source failed: ${(error as Error).message}`);
    } finally {
      this.modelMoved(agentId);
    }
  }

  /** The restarts of agents that move to another Model center source, which messages sent meanwhile wait for. */
  private readonly modelMoves = new Map<string, Promise<unknown>>();

  /** A runner reports the start of a turn before it acknowledges the message. */
  private readonly pendingPrompts = new Map<string, Set<Promise<unknown>>>();

  private async sendToRunner(agentId: string, sessionId: string, text: string, automatic?: AutomaticMessage): Promise<void> {
    const sent = this.client(agentId).request("session.prompt", { sessionId, text, ...(automatic && { automatic }) });
    const pending = this.pendingPrompts.get(agentId) ?? new Set<Promise<unknown>>();
    this.pendingPrompts.set(agentId, pending);
    pending.add(sent);
    try {
      await sent;
    } finally {
      pending.delete(sent);
      if (pending.size === 0) this.pendingPrompts.delete(agentId);
    }
  }

  /**
   * How a running agent can take the source that a start would give it now, with no new start. Null when only a new
   * start can do the move, as for a plan, or a key of a kind that does not go through Catervas.
   */
  private liveMove(agentId: string): { next: ModelSource; inUse: ModelInUse | undefined; throughCatervas: boolean; by: "address" | "opening" } | null {
    const record = this.store.getAgent(agentId);
    const inUse = this.modelInUse.get(agentId);
    const adapter = record && getAdapter(record.spec.harness.id);
    if (!record || record.state !== "running" || !adapter) return null;
    const next = this.modelCenterSource(record.spec, adapter)?.source;
    if (!next) return null;
    const way = adapter.modelKinds?.[next.kind];
    const throughCatervas = way !== undefined && "env" in way && way.proxy !== undefined && !next.signIn;
    // Two keys of one kind: the address that the program calls stays, and Catervas puts the other key on each call.
    if (inUse?.live && throughCatervas && next.kind === inUse.kind) return { next, inUse, throughCatervas, by: "address" };
    // Another kind of key, the agent's own sign-in, or a first key: each conversation gets the key when it opens, so
    // the threads take it by a rest and a pick-up. Only for a program that was started with no key variable.
    if (!this.keysGoAtOpening(adapter) || !this.startedWithKeysAtOpening(agentId) || !(throughCatervas || next.signIn)) return null;
    // A restart that waits, or goes on now, has the change.
    if (this.restartWhenIdle.has(agentId) || this.connectionRestarts.has(agentId)) return null;
    return { next, inUse, throughCatervas, by: "opening" };
  }

  /**
   * Move a running agent to the source that a start would give it now, with no new start: both are keys of one kind
   * that the agent calls through Catervas, at an address that names no key. The replies of its other threads go on.
   * Answers false when only a new start can do the move, as for a key of another kind or a plan.
   */
  private async moveModelLive(agentId: string): Promise<boolean> {
    const move = this.liveMove(agentId);
    if (!move) return false;
    const { next, inUse } = move;
    if (move.by === "address" && inUse) {
      if (next.id !== inUse.sourceId) {
        this.rememberModelInUse(agentId, { ...inUse, sourceId: next.id, label: next.label });
        this.emitModelCenter(agentId);
        this.changed(agentId);
      }
      return true;
    }
    const from = this.noteOpeningMove(agentId, move);
    try {
      // Written down until the runner has it: Catervas can stop before that, and its next start gives the change.
      if (!this.store.hostSetting(accountRestartKey(agentId))) this.store.setHostSetting(accountRestartKey(agentId), JSON.stringify(["model"]));
      if (!(await this.giveLive(agentId, from))) {
        // The program still holds what it had. The note says so until the new start that follows chooses the source:
        // the caller's, or the one of the next message, when the key from before is gone.
        if (this.modelInUse.get(agentId)?.sourceId === next.id) {
          if (from) this.rememberModelInUse(agentId, from);
          else this.forgetModelInUse(agentId);
        }
        return false;
      }
    } finally {
      this.modelMovingFrom.delete(agentId);
    }
    this.emitModelCenter(agentId);
    this.changed(agentId);
    return true;
  }

  /**
   * Note the source that an agent moves to by the keys of each opening, before its runner has the move. Gives back
   * what the agent thought with before, or null for no key. The caller gives the runner the configuration next, and
   * then takes `modelMovingFrom` away.
   */
  private noteOpeningMove(agentId: string, { next, inUse, throughCatervas }: NonNullable<ReturnType<AgentManager["liveMove"]>>): ModelInUse | null {
    const before = { ...inUse?.before, ...(inUse?.live && { [inUse.kind]: inUse.sourceId }) };
    // Calls of the kind that the agent thinks with now belong to the key of now.
    if (throughCatervas) delete before[next.kind];
    // Until the runner has the change, each conversation still holds the key from before, and so does its refusal.
    this.modelMovingFrom.set(agentId, inUse ?? null);
    this.rememberModelInUse(agentId, {
      centerId: agentId,
      sourceId: next.id,
      kind: next.kind,
      label: next.label,
      ...(throughCatervas && { live: true }),
      ...(Object.keys(before).length > 0 && { before }),
    });
    return inUse ?? null;
  }

  /**
   * Before a change of connectors goes to a running agent: connectors of the person's own account work only while the
   * agent thinks with that account. A program that takes its key at each opening moves there with the same change, so
   * that it needs no new start. Gives back what the agent thought with before, or undefined when nothing moved.
   */
  private moveToNeededSource(agentId: string): ModelInUse | null | undefined {
    const record = this.store.getAgent(agentId);
    const needed = record && (this.neededClaudeSource(record.spec) ?? this.neededChatGptSource(record.spec));
    if (needed === undefined || needed === null || this.modelInUse.get(agentId)?.sourceId === needed) return undefined;
    // A move for a limit, or a new start, decides the source by itself.
    if (this.modelMoving.has(agentId) || this.modelMoves.has(agentId)) return undefined;
    const move = this.liveMove(agentId);
    // A plan at its limit is not the next source, and the connectors pause until its rest ends.
    return move?.by === "opening" && move.next.id === needed ? this.noteOpeningMove(agentId, move) : undefined;
  }

  /** Move an agent onto another source. Where that needs a new start, a message sent in the meantime waits until it runs again. */
  private async moveModel(agentId: string, live = true): Promise<void> {
    if (live && (await this.moveModelLive(agentId))) return;
    // A different thread can hit its limit while a message is on its way. Let the runner accept or refuse
    // that message before restart takes its list of interrupted turns. New messages wait on modelMoves.
    const move = Promise.allSettled(this.pendingPrompts.get(agentId) ?? []).then(() => this.restart(agentId));
    this.modelMoves.set(agentId, move);
    try {
      await move;
    } finally {
      if (this.modelMoves.get(agentId) === move) this.modelMoves.delete(agentId);
    }
  }

  /**
   * Note the Model center source an agent starts with, in memory and in a file that no container sees. The runner
   * keeps going when Catervas stops, so a Catervas started again reads the file for the agents it picks up again.
   * Without it, the Model center said such an agent had no key, and the chat asked for a model again (found on
   * 13 December 2026).
   */
  private rememberModelInUse(agentId: string, inUse: NonNullable<ReturnType<AgentManager["modelInUse"]["get"]>>): void {
    this.modelInUse.set(agentId, inUse);
    this.keepModelInUse(agentId, inUse);
  }

  /** The agent starts with no source. This is written down too, so that no older file is asked. */
  private forgetModelInUse(agentId: string): void {
    this.modelInUse.delete(agentId);
    this.refusedCalls.delete(agentId);
    this.keepModelInUse(agentId, null);
  }

  private keepModelInUse(agentId: string, inUse: object | null): void {
    const paths = agentPaths(agentId, this.catervasHome);
    try {
      fs.mkdirSync(paths.kept, { recursive: true, mode: 0o700 });
      fs.writeFileSync(path.join(paths.kept, "model-in-use.json"), JSON.stringify(inUse), { mode: 0o600 });
      removeAgentPlace(paths.run, "model-in-use.json");
    } catch {
      // Only what is shown after a restart of Catervas depends on it.
    }
  }

  /**
   * The source an agent was started with, as it was written down. Until 25 December 2026 the file was in the run
   * folder, which an agent in a container can change. It is read there only while there is none in the new place.
   */
  private keptModelInUse(agentId: string): (NonNullable<ReturnType<AgentManager["modelInUse"]["get"]>>) | null {
    const paths = agentPaths(agentId, this.catervasHome);
    try {
      const file = path.join(paths.kept, "model-in-use.json");
      const text = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : readAgentText(paths.run, "model-in-use.json", 64 * 1024);
      const kept = JSON.parse(text ?? "null");
      return kept && typeof kept.sourceId === "string" ? kept : null;
    } catch {
      return null;
    }
  }

  /** Read back the source a running agent was started with, when Catervas picks the agent up again. */
  private recallModelInUse(agentId: string): void {
    // None when it was started before this file was written, or without a key from the Model center.
    const kept = this.keptModelInUse(agentId);
    // A file from before 20 December 2026 named the workspace's shared Model center. Its sources are now in the
    // agent's own, under the same ids.
    if (kept) this.modelInUse.set(agentId, { ...kept, centerId: agentId });
  }

  /** Put a Model center source into the harness's start, as its harness says that kind goes in. */
  private async launchWithModelSource(
    spec: AgentSpec,
    adapter: HarnessAdapter,
    launch: Awaited<ReturnType<HarnessAdapter["materialize"]>>,
    view: { home: string; workspace: string },
    chosen: NonNullable<ReturnType<ModelCenter["pick"]>>,
  ): Promise<void> {
    const way = adapter.modelKinds?.[chosen.source.kind];
    if (!way || !spec.group) return;
    if (!("env" in way)) {
      const tokens = await this.freshChatGpt(spec.id, chosen.source.id, chosen.secret);
      if (!tokens) throw new CatervasError(409, `Check the ChatGPT plan in ${spec.name}'s Model center before starting Codex.`);
      codexPlan(view.home, tokens);
    } else if (!chosen.source.signIn) {
      // The agent's own Claude sign-in needs nothing here: Claude Code finds it in the agent's folder, and any key in
      // the environment would go before it. A program that reads its key at each opening gets it there
      // (`keysForOpening`), so that it can change to the sign-in and back while it runs.
      if (!this.keysGoAtOpening(adapter, chosen.source)) this.giveModelKey(spec, chosen.source, way, launch, chosen.secret);
    }
    const live = "env" in way && way.proxy !== undefined && !chosen.source.signIn;
    this.rememberModelInUse(spec.id, { centerId: spec.id, sourceId: chosen.source.id, kind: chosen.source.kind, label: chosen.source.label, ...(live && { live }) });
  }

  /** Renewals of ChatGPT plans under way, by "Model center source", so that a plan is renewed once at a time. */
  private readonly chatgptRenewals = new Map<string, Promise<ChatGptTokens | null>>();

  /**
   * A shared ChatGPT plan's sign-in, renewed first when it expires soon. After a renewal, every running agent on the
   * plan gets the new access token in its file, which the program reads before each call. Null when the saved sign-in cannot
   * be read or OpenAI refused to renew it; the plan then rests, and the Model center says why.
   */
  private freshChatGpt(centerId: string, sourceId: string, secret: string): Promise<ChatGptTokens | null> {
    const tokens = parseChatGptTokens(secret);
    if (!tokens) return Promise.resolve(null);
    if (!needsRenewal(tokens, Date.now())) return Promise.resolve(tokens);
    const renewal = `${centerId} ${sourceId}`;
    const under = this.chatgptRenewals.get(renewal);
    if (under) return under;
    const work = (async () => {
      try {
        const renewed = await renewChatGpt(tokens);
        this.modelCenter.updateSecret(centerId, sourceId, JSON.stringify(renewed));
        this.giveRenewedChatGpt(centerId, sourceId, renewed);
        return renewed;
      } catch (error) {
        const words = error instanceof ChatGptRenewalError && error.signedOut ? "The ChatGPT sign-in ended. Remove this plan and add it again." : (error as Error).message;
        this.modelCenter.markLimited(centerId, sourceId, words);
        this.emitModelCenter(centerId);
        return null;
      } finally {
        this.chatgptRenewals.delete(renewal);
      }
    })();
    this.chatgptRenewals.set(renewal, work);
    return work;
  }

  /** Write a renewed plan's access token into the file of the running Codex agent on that plan. */
  private giveRenewedChatGpt(centerId: string, sourceId: string, tokens: ChatGptTokens): void {
    for (const [agentId, inUse] of this.modelInUse) {
      if (inUse.sourceId !== sourceId || inUse.centerId !== centerId || centerId !== agentId) continue;
      const record = this.store.getAgent(agentId);
      // Only an agent on this computer runs on a plan, so none is written into a folder that a container shares.
      if (record?.spec.runtime.type !== "local" || record.spec.harness.id !== "codex" || record.state !== "running") continue;
      if (!this.modelCenter.read(centerId).sources.some((source) => source.id === sourceId)) continue;
      try {
        codexPlan(agentPaths(agentId, this.catervasHome).home, tokens);
      } catch {
        console.warn(`Could not update the ChatGPT plan for Codex agent ${agentId}. Restart the agent.`);
      }
    }
  }

  /** Every few minutes, the shared ChatGPT plans that running agents use are renewed before they expire. */
  private renewSharedPlans(): void {
    const seen = new Set<string>();
    for (const inUse of this.modelInUse.values()) {
      const plan = `${inUse.centerId} ${inUse.sourceId}`;
      if (inUse.kind !== "chatgpt" || seen.has(plan)) continue;
      seen.add(plan);
      const secret = this.vault.get(modelSecretKey(inUse.centerId, inUse.sourceId));
      if (secret !== undefined) void this.freshChatGpt(inUse.centerId, inUse.sourceId, secret);
    }
  }

  /**
   * Remove a source from an agent's Model center. A Codex agent that runs on it loses the plan's sign-in file at
   * once, because Codex reads it before each call.
   */
  async removeModelSource(agentId: string, sourceId: string): Promise<void> {
    if (this.claudeSource(agentId)?.id === sourceId) {
      // Claude Code keeps this sign-in, so it signs out itself. That takes the source away too.
      const { problem } = await this.claudeConnectors.signOut(agentId);
      if (problem !== null) throw new CatervasError(502, problem);
      return;
    }
    this.modelCenter.remove(agentId, sourceId);
    this.chatgptConnectors.forgetPlan(agentId, sourceId);
    const use = this.modelInUse.get(agentId);
    if (use?.centerId !== agentId || use.sourceId !== sourceId) return;
    const record = this.store.getAgent(agentId);
    if (record?.spec.harness.id !== "codex") {
      // The agent thinks with a key that is gone. Where it can take the next key as it runs, it moves now, so that a
      // reply under way goes on with that key. Otherwise its next message starts it again with the next key, as before.
      if (record?.state !== "running" || this.modelMoving.has(agentId) || this.modelMoves.has(agentId)) return;
      this.modelMoving.add(agentId);
      try {
        await this.moveModelLive(agentId);
      } catch (error) {
        console.error(`Agent ${agentId} could not move from the key that was removed: ${(error as Error).message}`);
      } finally {
        this.modelMoved(agentId);
      }
      return;
    }
    if (record.spec.runtime.type === "local") codexPlan(agentPaths(agentId, this.catervasHome).home, null);
    this.forgetModelInUse(agentId);
  }

  /** Sign-ins that Catervas runs through the installed Codex, by the agent whose Model center gets the plan. */
  private readonly planSignIns = new Map<string, { stop: AbortController; prompt: SignInPrompt | null; ended: Promise<void> }>();

  /** Run one sign-in for an agent's Model center, with its page shown there while it waits for the person. */
  private async planSignIn<T>(agentId: string, run: (under: SignInHandle) => Promise<T>): Promise<T> {
    if (this.planSignIns.has(agentId)) throw new CatervasError(409, "A sign-in is already under way for this agent.");
    let end = () => {};
    const under = { stop: new AbortController(), prompt: null as SignInPrompt | null, ended: new Promise<void>((resolve) => (end = resolve)) };
    this.planSignIns.set(agentId, under);
    this.emitModelCenter(agentId);
    try {
      return await run({
        signal: under.stop.signal,
        show: (prompt) => {
          under.prompt = prompt;
          this.emitModelCenter(agentId);
        },
      });
    } finally {
      this.planSignIns.delete(agentId);
      if (this.store.getAgent(agentId)) this.emitModelCenter(agentId);
      end();
    }
  }

  /** Stop a sign-in under way that the person no longer wants. It is over when this ends, so a new one can begin. */
  async stopModelSignIn(agentId: string): Promise<void> {
    this.modelCenterAgent(agentId);
    const under = this.planSignIns.get(agentId);
    under?.stop.abort();
    await under?.ended;
  }

  /**
   * Add a ChatGPT plan to a Codex agent's Model center. The installed Codex program signs in, in a temporary profile. It
   * never runs in an agent's project or replaces the person's own sign-in.
   */
  async addModelChatGptPlan(agentId: string, label?: string, page: "browser" | "code" = "code"): Promise<ModelCenterView> {
    const target = this.modelCenterAgent(agentId);
    const adapter = getAdapter(target.spec.harness.id);
    if (!adapter || !this.modelKindsOf(adapter).has("chatgpt")) {
      throw new CatervasError(400, `${adapter?.displayName ?? "This agent's program"} cannot use a ChatGPT plan.`);
    }
    if (target.spec.runtime.type !== "local") throw new CatervasError(400, "Only an agent on this computer can use a ChatGPT plan.");
    const tokens = await this.planSignIn(agentId, async (under) => {
      const { detected } = await this.usable("codex", "local");
      if (page === "browser") {
        const file = await codexBrowserLogin(this.catervasHome, detected.path, under);
        const signedIn = file === null ? null : codexTokens(file);
        if (signedIn) return signedIn;
        if (file !== null) throw new CatervasError(502, "ChatGPT gave a sign-in that Codex cannot use. Try again.");
      }
      return codexLogin(this.catervasHome, detected.path, under.show, under.signal);
    });
    this.modelCenterAgent(agentId);
    const text = JSON.stringify(tokens);
    this.modelCenter.addChatGptPlan(agentId, text, label?.trim() || chatGptAccountName(text) || undefined);
    this.emitModelCenter(agentId);
    return this.modelCenterView(agentId);
  }

  /** Test one source of an agent's Model center against its maker and keep what it showed. */
  async testModelSource(agentId: string, sourceId: string): Promise<ModelCenterView> {
    const record = this.modelCenterAgent(agentId);
    // The isolation check looks for the same key in another workspace. Agents of one workspace may share a key.
    const others = this.store.listAgents().filter((each) => each.spec.group?.groupId !== record.spec.group?.groupId).map((each) => each.spec.id);
    await testModelSource(this.modelCenter, agentId, [agentId, ...others], sourceId, this.modelHttp, Date.now, record.spec.group?.groupId);
    this.emitModelCenter(agentId);
    return this.modelCenterView(agentId);
  }

  /** An agent whose Model center a person may open: it is in a workspace. */
  modelCenterAgent(agentId: string): AgentRecord {
    const record = this.record(agentId);
    if (!record.spec.group) throw new CatervasError(400, "This agent is in no workspace, so it has no Model center.");
    return record;
  }

  /** Tell the dashboards that an agent's Model center changed. */
  emitModelCenter(agentId: string): void {
    const groupId = this.store.getAgent(agentId)?.spec.group?.groupId;
    if (groupId) this.emit("model-center", groupId, agentId);
  }

  /**
   * Save a pasted key or Claude token in an agent's Model center. A kind that the agent's program cannot use is
   * refused, with the kinds it can use, so that nothing is saved that the agent would quietly pass over. The maker is
   * asked first: a key it refuses is not saved, and one it could not be asked about is marked as not checked.
   */
  async addModelKey(agentId: string, input: { key: string; kind?: ModelSourceKind; label?: string }): Promise<ModelCenterView> {
    const record = this.modelCenterAgent(agentId);
    const adapter = getAdapter(record.spec.harness.id);
    const kinds = adapter ? this.modelKindsOf(adapter) : new Set<ModelSourceKind>();
    const kind = input.kind ?? modelKindOfKey(input.key.trim());
    if (kind !== null && !kinds.has(kind)) {
      const program = adapter?.displayName ?? "This agent's program";
      const can = MODEL_SOURCE_KINDS.filter((each) => kinds.has(each));
      throw new CatervasError(
        400,
        can.length === 0 ? `${program} cannot use the Model center yet.` : `${program} cannot use ${modelKindWords(kind)}. It can use ${modelKindsWords(can)}.`,
      );
    }
    const pasted = this.modelCenter.readKey(agentId, input);
    const checked = await checkKey(pasted.kind, pasted.key, this.modelHttp);
    if (checked === "refused") {
      const { maker, where } = MODEL_SOURCE_INFO[pasted.kind];
      throw new CatervasError(400, `${maker} refused this key, so Catervas did not save it. Copy the whole key again, or make a new one at ${where}.`);
    }
    // The agent can be deleted while its key is checked.
    this.modelCenterAgent(agentId);
    const source = this.modelCenter.addKey(agentId, input);
    if (checked === "unchecked") this.modelCenter.setKeyState(agentId, source.id, "unchecked");
    this.emitModelCenter(agentId);
    // A running agent with no key takes this one now, where its program reads the key at each opening. The panel that
    // asked for the key then needs no new start of the agent (owner, 30 December 2026).
    if (this.keysGoAtOpening(adapter, source) && this.store.getAgent(agentId)?.state === "running" && !this.modelInUse.has(agentId) && this.startedWithKeysAtOpening(agentId)) {
      await this.takeBetterModelSource(agentId).catch(() => undefined);
    }
    return this.modelCenterView(agentId);
  }

  /** An agent's own Model center as the dashboard shows it, with the source the agent uses now. */
  modelCenterView(agentId: string): ModelCenterView {
    const record = this.modelCenterAgent(agentId);
    const saved = this.modelCenter.read(agentId);
    const adapter = getAdapter(record.spec.harness.id);
    const program = adapter?.displayName ?? retiredProgram(record.spec.harness.id) ?? record.spec.harness.id;
    const kinds = adapter ? this.modelKindsOf(adapter) : new Set<ModelSourceKind>();
    if (record.spec.runtime.type !== "local") kinds.delete("chatgpt");
    let sourceId: string | null = null;
    let why: string | null = null;
    if (retiredProgram(record.spec.harness.id) !== null) why = retiredProgramWords(program);
    else if (!adapter?.modelKinds) why = `${program} cannot use the Model center yet.`;
    else {
      const inUse = this.modelInUse.get(agentId);
      const running = record.state === "running" || record.state === "starting";
      if (running && inUse) {
        sourceId = inUse.sourceId;
        const first = this.modelCenterSource(record.spec, adapter);
        if (first && first.source.id !== inUse.sourceId) why = "Started on this key. Its next message moves it to a ready key earlier in the order.";
      } else if (running) why = "This agent runs without a key or a plan from its Model center. When you add one, the agent uses it from its next message.";
      else {
        const next = this.modelCenterSource(record.spec, adapter, true);
        sourceId = next?.source.id ?? null;
        if (!next) why = saved.sources.length === 0 ? "No key yet. Add one here." : `${program} can use none of these.`;
        else if (next.source.limitedUntil !== null && next.source.limitedUntil > Date.now()) why = "Every key it can use is at its limit for now. It starts on the one whose limit ends first.";
      }
    }
    const anywhere = new Set(listAdapters().filter((each) => !each.hidden && each.unsupported === undefined).flatMap((each) => [...this.modelKindsOf(each)]));
    const otherKinds = MODEL_SOURCE_KINDS.filter((each) => anywhere.has(each) && !kinds.has(each));
    const plan = this.planSignIns.get(agentId);
    const signingIn = plan ? { kind: "chatgpt" as const, page: null, ...plan.prompt } : null;
    return {
      ...saved,
      agent: { id: agentId, name: record.spec.name, program, kinds: MODEL_SOURCE_KINDS.filter((each) => kinds.has(each)), otherKinds, ...(retiredProgram(record.spec.harness.id) !== null && { retired: true as const }), answered: this.store.hasFinishedReply(agentId), ...(this.offersClaudeConnectors(record.spec) && { claudeSignIn: true as const }), sourceId, why },
      signingIn,
    };
  }

  /** Keep what a reply showed about the key it used. */
  private noteKey(inUse: { centerId: string; sourceId: string }, state: "refused" | null): void {
    const source = this.modelCenter.read(inUse.centerId).sources.find((each) => each.id === inUse.sourceId);
    if (!source || (source.keyState ?? null) === state || adapterOf(source.kind, this.modelHttp) === null) return;
    // A test that passed earlier says nothing against a refusal of now.
    this.modelCenter.setKeyState(inUse.centerId, source.id, state, state === "refused");
    this.emitModelCenter(inUse.centerId);
  }

  /** Refusals that arrived while their agent moved to another source, which are looked at once it has moved. */
  private readonly lateRefusals = new Map<string, ModelRefusal[]>();

  /** Whether Catervas continues this agent's threads by itself after a limit. */
  private continuesAfterLimit(agentId: string): boolean {
    return this.modelCenter.read(agentId).continueAfterLimit && this.automaticEnabled(agentId, "limitReset") && this.store.getAgent(agentId)?.stoppedBy !== "person";
  }

  /**
   * A reply ended with the maker's refusal. When it refused because of a limit and the agent runs on a Model center
   * source, rest that source. An immediate fallback repeats the message. When there is no fallback, save the
   * conversation, not the message: after the reset the agent only needs a cue to continue its existing work.
   */
  private async onModelRefusal(agentId: string, refusal: ModelRefusal): Promise<void> {
    const { sessionId, message, timeWords, at, ownTurn, inUse } = refusal;
    if (!isLimitRefusal(message)) {
      // A refused key is not ready, whatever it showed before. Only kinds with a test say so, as when one is saved.
      if (isKeyRefusal(timeWords[0] ?? "", timeWords[1])) this.noteKey(inUse, "refused");
      return;
    }
    if (this.modelMoving.has(agentId)) {
      // The source it moves to can be at its limit too, and a thread it refuses must not be lost.
      this.lateRefusals.set(agentId, [...(this.lateRefusals.get(agentId) ?? []), refusal]);
      return;
    }
    this.modelMoving.add(agentId);
    const say = (text: string) => {
      if (sessionId !== null) this.append(agentId, sessionId, { type: "message.delta", role: "assistant", text });
    };
    try {
      this.modelCenter.markLimited(inUse.centerId, inUse.sourceId, message, timeWords, at);
      this.emitModelCenter(agentId);
      const record = this.record(agentId);
      const adapter = getAdapter(record.spec.harness.id);
      const saved = this.modelCenter.read(inUse.centerId);
      const next = adapter ? this.modelCenterSource(record.spec, adapter) : null;
      const until = saved.sources.find((each) => each.id === inUse.sourceId)?.limitedUntil ?? null;
      const back = until === null ? "" : ` Catervas tries it again from ${restEndWords(until, Date.now())}.`;
      if (sessionId === null || this.store.runSession(agentId, sessionId) !== null) return;
      const waiting = this.continuesAfterLimit(agentId) && !this.store.interruptedTurns(agentId, "person").some((turn) => turn.sessionId === sessionId);
      const wait = () => waiting && this.limitResumes.wait(sessionId, agentId, inUse.centerId, inUse.sourceId, this.store.usedToolInLastTurn(agentId, sessionId));
      const waitWords = (resume: boolean) =>
        resume ? " Catervas will continue this thread when a suitable key is ready." : " Catervas stopped automatic attempts after three limits in a row. Send a message to continue.";
      // A refusal from while Catervas was down is read before the agent is back, or once its limit has already ended.
      // The check on the timer then moves or starts the agent.
      const attached = this.live.get(agentId)?.client?.isClosed === false;
      if (waiting && saved.atLimit !== "stop" && next && (!attached || next.source.id === inUse.sourceId)) {
        const resume = wait();
        say(`\n\n${inUse.label} reached its limit.${back}${waitWords(resume)}`);
        return;
      }
      if (saved.atLimit === "stop" || !next || !attached) {
        const resume = wait();
        say(
          saved.atLimit === "stop"
            ? `\n\n${inUse.label} reached its limit.${back} ${record.spec.name}'s Model center is set to stop, so it waits until the limit resets, or until you choose another key in its Model center.`
            : `\n\n${inUse.label} reached its limit.${back}${next ? "" : ` ${record.spec.name}'s Model center has no other key or subscription that ${adapter?.displayName ?? "this agent program"} can use. To go on before then, add one there, in the workspace's Settings.`}`,
        );
        if (waiting) say(waitWords(resume));
        return;
      }
      // The message is held in memory only. After a restart of Catervas the agent gets the cue to continue instead.
      // So does an agent whose own turn was refused, because the last message has its answer already.
      const last = ownTurn ? undefined : this.lastPrompts.get(`${agentId} ${sessionId}`);
      const again = last?.text.trim() ? last : waiting ? { text: CONTINUE_AFTER_LIMIT_TEXT, automatic: "limitReset" as const } : null;
      say(`\n\n${inUse.label} reached its limit.${back} ${record.spec.name} moves to ${next.source.label}${again === null ? "" : again === last ? " and sends your message again" : " and continues this thread"}.`);
      try {
        // The refused reply has ended. Left marked as being written, the restart would note it as cut short and send
        // the general note that the agent was restarted in place of the person's own message, which goes next.
        // A subscription limit is said while the reply is still open, and the program then ends the reply. Until that
        // end, the conversation can take no other key and no other message. A new start ends the reply itself.
        if (again && !ownTurn && this.liveMove(agentId)) {
          await this.refusedReplyEnded(agentId, sessionId, refusal.seq);
          // The person stopped the agent in that time, or Catervas stops: the move would start the agent again.
          if (this.detaching || this.store.getAgent(agentId)?.state !== "running") return;
        }
        if (again) this.liveState(agentId).busy.delete(sessionId);
        // The same holds for what a thread between replies still waits on: the cue to continue goes to it once.
        if (again && ownTurn) this.liveState(agentId).waiting.delete(sessionId);
        // A late refusal of the source before this one finds the agent moved already.
        if (this.modelInUse.get(agentId)?.sourceId !== next.source.id) await this.moveModel(agentId);
        // The message would go again into a conversation that still holds the key at its limit, and be refused again.
        if (again && (await this.keepsOlderKey(agentId, sessionId))) await this.moveModel(agentId, false);
        if (again) await this.deliverPrompt(agentId, sessionId, again.text, [], again.automatic, again === last && last.keepsQuestions);
      } catch (error) {
        console.error(`The move of agent ${agentId} to its next model source failed: ${(error as Error).message}`);
        // The thread would stop here without a word. The check on the timer starts the agent and continues it.
        if (this.detaching || !this.store.getSession(agentId, sessionId) || this.liveState(agentId).busy.has(sessionId)) return;
        if (this.continuesAfterLimit(agentId) && wait()) say(` The move did not succeed.${waitWords(true)}`);
      }
    } catch (error) {
      console.error(`The limit of agent ${agentId} could not be handled: ${(error as Error).message}`);
    } finally {
      this.modelMoved(agentId);
    }
  }

  /** Wait until the reply that was refused has ended in the program, for a few seconds at most. */
  private async refusedReplyEnded(agentId: string, sessionId: string, refusedAt: number): Promise<void> {
    const until = Date.now() + REFUSED_REPLY_END_MS;
    while (Date.now() < until && !this.detaching && this.store.getAgent(agentId)?.state === "running") {
      if ((this.store.lastTurnEnd(agentId, sessionId)?.seq ?? 0) > refusedAt) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }

  /**
   * How an agent stands after a job's run was refused at a usage limit. Threads wait in `limitResumes`; a run waits by
   * itself (job-runs.ts), because it must report its step, and asks here whether it can go on. When another source is
   * ready and the person did not set the agent to stop, the agent moves to it first, unless that cuts other work short.
   */
  private async runAfterLimit(agentId: string): Promise<AfterLimit> {
    const record = this.store.getAgent(agentId);
    const adapter = record && getAdapter(record.spec.harness.id);
    if (!record || !adapter) return "unknown";
    const center = this.modelCenter.read(agentId);
    if (!center.continueAfterLimit || !this.automaticEnabled(agentId, "limitReset")) return "off";
    const inUse = record.state === "running" ? this.modelInUse.get(agentId) : undefined;
    // An agent on its program's own sign-in, or one that does not run and has no key here.
    if (!inUse && !this.modelCenterSource(record.spec, adapter, true)) return "unknown";
    if (record.state === "running" && !inUse) return "unknown";
    const rests = (id: string) => (center.sources.find((each) => each.id === id)?.limitedUntil ?? 0) > Date.now();
    if (inUse && center.atLimit === "stop" && center.order.includes(inUse.sourceId)) return rests(inUse.sourceId) ? "wait" : "ready";
    const next = this.modelCenterSource(record.spec, adapter);
    if (!next) return "wait";
    if (!inUse || next.source.id === inUse.sourceId) return "ready";
    // The move starts the agent again, which cuts the replies of its other threads short.
    const live = this.liveState(agentId);
    if (this.modelMoving.has(agentId) || this.modelMoves.has(agentId) || live.busy.size > 0 || this.waitingAfterReply(agentId).length > 0) return "wait";
    this.modelMoving.add(agentId);
    try {
      await this.moveModel(agentId);
      return "ready";
    } catch (error) {
      console.error(`The move of agent ${agentId} to its next model source failed: ${(error as Error).message}`);
      return "wait";
    } finally {
      this.modelMoved(agentId);
    }
  }

  /** The agent's move to another source is over: look at the refusals that arrived in the meantime. */
  private modelMoved(agentId: string): void {
    this.modelMoving.delete(agentId);
    this.waitingMessages.retry(agentId);
    const late = this.lateRefusals.get(agentId) ?? [];
    this.lateRefusals.delete(agentId);
    for (const refusal of late) {
      const { sessionId, seq } = refusal;
      if (this.detaching || !this.store.getAgent(agentId)) return;
      if (sessionId !== null) {
        // The restart of the move already carried this thread on, or is about to.
        const goesOn =
          !this.store.getSession(agentId, sessionId) ||
          this.store.lastTurnStart(agentId, sessionId) > seq ||
          this.store.interruptedTurns(agentId, "catervas").some((turn) => turn.sessionId === sessionId);
        if (goesOn) continue;
      }
      void this.onModelRefusal(agentId, refusal);
    }
  }

  /** The threads whose continuation this Catervas sends now. */
  private readonly continuingAfterLimit = new Set<string>();

  /**
   * Put back the continuations that an earlier Catervas took up and never sent, because it went down in between. The
   * thread's history tells: a reply that started since then means that the message arrived.
   */
  private recoverLimitResumes(): void {
    for (const { agentId, sessionId, claimedAt } of this.limitResumes.claimed()) {
      if (this.continuingAfterLimit.has(sessionId)) continue;
      const state = this.store.getAgent(agentId)?.state;
      // Its last events are in the history once it runs, or once its journal was read at its end.
      if (state === "starting" || state === "stopping") continue;
      if (this.store.lastTurnStart(agentId, sessionId) > claimedAt) this.limitResumes.delivered(sessionId);
      else this.limitResumes.again(sessionId);
    }
  }

  /** Check durable waits after boot and on the daemon's timer. Concurrent checks share no deliveries. */
  async tickLimitResumes(now = Date.now()): Promise<void> {
    if (this.checkingLimitResumes || this.detaching) return;
    this.checkingLimitResumes = true;
    try {
      this.recoverLimitResumes();
      for (const wait of this.limitResumes.pending()) {
        if (this.detaching) return;
        const { agentId, sessionId, centerId, sourceId } = wait;
        const record = this.store.getAgent(agentId);
        if (!record || centerId !== agentId || !this.modelCenter.read(centerId).continueAfterLimit ||
            !this.store.getSession(agentId, sessionId) || this.store.runSession(agentId, sessionId) !== null) {
          this.limitResumes.clear(sessionId);
          continue;
        }
        // An agent that the person stopped stays stopped. Its threads still wait, and continue once the person starts
        // it: until 25 December 2026 a stop forgot them, although each one said that Catervas will continue it.
        if (record.stoppedBy === "person") continue;
        if (wait.retryAt !== undefined && wait.retryAt > now) continue;
        const adapter = getAdapter(record.spec.harness.id);
        if (!adapter || this.modelMoving.has(agentId) || this.locks.has(agentId)) continue;
        /** Whether the agent can go on with this source now, by its Model center. */
        const canUse = (id: string | undefined): id is string => {
          const policy = this.modelCenter.read(centerId);
          if (id === undefined || !policy.order.includes(id) || !policy.continueAfterLimit || !this.automaticEnabled(agentId, "limitReset")) return false;
          // Set to stop, only the source that reached its limit continues the thread, unless the person replaced it.
          if (policy.atLimit === "stop" && id !== sourceId && policy.order.includes(sourceId)) return false;
          const rests = policy.sources.find((each) => each.id === id)?.limitedUntil ?? null;
          return rests === null || rests <= Date.now();
        };
        const prefer = this.modelCenter.read(centerId).atLimit === "stop" ? sourceId : undefined;
        const best = this.modelCenterSource(record.spec, adapter, false, prefer)?.source.id;
        const using = record.state === "running" ? this.modelInUse.get(agentId)?.sourceId : undefined;
        const live = this.liveState(agentId);
        // A move would cut the work of the other threads short, so with a source that works they all stay on it.
        const quiet = live.busy.size === 0 && this.waitingAfterReply(agentId).length === 0;
        const target = !quiet && canUse(using) ? using : best;
        // An agent whose program ended by itself is started again for its waiting threads.
        if (!canUse(target) || !["running", "stopped", "error"].includes(record.state)) continue;
        if (live.busy.has(sessionId)) continue;
        const current = () => !this.detaching && this.limitResumes.isPending(sessionId);
        try {
          if (record.state !== "running") {
            await this.startOnSource(agentId, target);
          } else if (using !== target) {
            // A restart would interrupt the replies of other threads. Wait until they end.
            if (live.busy.size || this.pendingPrompts.has(agentId)) continue;
            // A command left in the background can run for days, on a source that takes no calls. Its thread is told.
            const waits = this.waitingAfterReply(agentId);
            if (waits.length && !live.canResume) continue;
            this.interruptedByCatervas(agentId, waits.filter((id) => id !== sessionId), carryOnWaitingMessage("asked"));
            const move = (async () => {
              await this.stopAgent(agentId, "catervas");
              if (!this.detaching) await this.startOnSource(agentId, target);
            })();
            this.modelMoves.set(agentId, move);
            try { await move; } finally { this.modelMoves.delete(agentId); }
          }
          if (!current() || !canUse(target) || this.modelInUse.get(agentId)?.sourceId !== target) continue;
          const started = this.record(agentId);
          const stored = this.store.getSession(agentId, sessionId);
          if (started.state !== "running" || !stored) continue;
          const session = stored.epoch === started.epoch ? stored : await this.resume(started, stored);
          await this.checkModel(started, session);
          await this.checkMode(session);
          // The person can cancel, write, disable the switch or stop the agent during any await above.
          // Claim only immediately before delivery. A daemon restart must never send the same continuation twice.
          if (!current() || !canUse(target) || this.record(agentId).stoppedBy === "person" || this.liveState(agentId).busy.has(sessionId)) continue;
          this.continuingAfterLimit.add(sessionId);
          if (!this.limitResumes.claim(sessionId, this.store.maxSeq(agentId))) continue;
          this.lastPrompts.set(`${agentId} ${sessionId}`, { text: CONTINUE_AFTER_LIMIT_TEXT, automatic: "limitReset" });
          await this.keepingOpenQuestions(agentId, sessionId, () =>
            this.sendToRunner(agentId, session.harnessSessionId, CONTINUE_AFTER_LIMIT_TEXT, "limitReset"),
          );
          this.limitResumes.delivered(sessionId);
        } catch (error) {
          if (this.detaching) return;
          // Other threads use the memory. The wait stays, and the next look tries again.
          if (error instanceof TooLittleMemory) return;
          // The person wrote, settled or deleted the thread in the meantime, or its reply started after all.
          const claimed = this.limitResumes.claimed().find((each) => each.sessionId === sessionId);
          if (!claimed && !this.limitResumes.isPending(sessionId)) continue;
          if (this.liveState(agentId).busy.has(sessionId) || (claimed && this.store.lastTurnStart(agentId, sessionId) > claimed.claimedAt)) {
            this.limitResumes.delivered(sessionId);
            continue;
          }
          if (this.store.getAgent(agentId)?.stoppedBy === "person") {
            this.limitResumes.again(sessionId);
            continue;
          }
          // A model that the person must choose first does not come by itself. Anything else can pass, such as a
          // network that is not back yet when the computer wakes.
          if (!this.modelMustBeChosen(agentId, sessionId) && this.limitResumes.failed(sessionId, now)) {
            console.error(`Catervas tries again to continue thread ${sessionId} after the limit: ${(error as Error).message}`);
            continue;
          }
          this.limitResumes.clear(sessionId);
          this.append(agentId, sessionId, { type: "error", message: `Catervas could not continue this thread after the limit: ${(error as Error).message}` });
        } finally {
          this.continuingAfterLimit.delete(sessionId);
        }
      }
    } finally {
      this.checkingLimitResumes = false;
      if (!this.detaching) this.waitingMessages.tick();
    }
  }

  // ---- a workspace's shared Model center, from 12 to 20 December 2026 ----------------

  /**
   * Each agent has a Model center of its own (owner, 20 December 2026). Before, a workspace had one that all its
   * agents shared. At the first start of Catervas after the change, each agent of such a workspace gets a copy of the
   * keys and subscriptions that its program can use, under the same ids, so that the key it uses and the model chosen
   * in its chats stay. A ChatGPT plan goes to one agent only, because two copies would sign each other out when one is
   * renewed: the agent that runs on it, or else the first agent that can use it. What no agent took stays under the
   * workspace's id, unused, so that nothing is lost. It runs once for each workspace.
   */
  private splitWorkspaceModelCenters(): void {
    for (const { spec: group } of this.store.listGroups()) {
      const done = `model-center-split/${group.id}`;
      if (this.store.hostSetting(done) !== null) continue;
      if (this.modelCenter.has(group.id)) {
        const shared = this.modelCenter.read(group.id);
        const members = this.store.listAgents().filter((record) => record.spec.group?.groupId === group.id);
        const kindsOf = (record: AgentRecord) => {
          const adapter = getAdapter(record.spec.harness.id);
          const kinds = adapter ? this.modelKindsOf(adapter) : new Set<ModelSourceKind>();
          if (record.spec.runtime.type !== "local") kinds.delete("chatgpt");
          return kinds;
        };
        const usedBy = (record: AgentRecord): string | null => this.keptModelInUse(record.spec.id)?.sourceId ?? null;
        const planOwner = new Map<string, string>();
        for (const source of shared.sources) {
          if (source.kind !== "chatgpt") continue;
          const able = members.filter((record) => kindsOf(record).has("chatgpt"));
          const owner = able.find((record) => usedBy(record) === source.id) ?? able[0];
          if (owner) planOwner.set(source.id, owner.spec.id);
        }
        const taken = new Set<string>();
        for (const record of members) {
          const kinds = kindsOf(record);
          if (kinds.size === 0) continue;
          const keep = (source: ModelSource) => kinds.has(source.kind) && (source.kind !== "chatgpt" || planOwner.get(source.id) === record.spec.id);
          this.modelCenter.copyCenter(group.id, record.spec.id, keep);
          for (const source of shared.sources) if (keep(source)) taken.add(source.id);
          this.emitModelCenter(record.spec.id);
        }
        const left = shared.sources.filter((source) => !taken.has(source.id));
        for (const source of shared.sources) if (taken.has(source.id)) this.vault.removePrefix(modelSecretKey(group.id, source.id));
        if (left.length === 0) this.modelCenter.removeCenter(group.id);
        else {
          this.modelCenter.keepOnly(group.id, new Set(left.map((source) => source.id)));
          console.warn(`catervas: ${left.length === 1 ? "1 key" : `${left.length} keys`} of workspace "${group.name}" fit none of its agents' programs, so no agent got ${left.length === 1 ? "it" : "them"}. Catervas keeps ${left.length === 1 ? "it" : "them"}, unused.`);
        }
      }
      this.store.setHostSetting(done, "1");
    }
  }

  // ---- model access of an agent's own, from before 13 December 2026 ----------------

  /**
   * From 13 to 20 December 2026 every model access was the workspace's. An agent of before could hold a key of its
   * own, use a saved account, or keep a ChatGPT sign-in that its program ran for it. At each start of Catervas, each of these
   * that an agent in a workspace still has moves into the agent's own Model center (owner, 20 December 2026), and
   * leaves the old place. A key that the Model center already holds is not saved twice. A key of a kind the Model
   * center does not know stays where it was, unused, so that nothing is lost. An agent in no workspace has no Model
   * center, so its old key stays unused too.
   */
  private moveOwnModelAccess(): void {
    for (const record of this.store.listAgents()) {
      const { spec } = record;
      const groupId = spec.group?.groupId;
      if (!groupId || !this.workspaces.groupOf(spec)) continue;
      const moved = (key: string): boolean => {
        try {
          this.modelCenter.addKey(spec.id, { key });
          return true;
        } catch (error) {
          // Already in the Model center: the agent gets it from there, so its own copy can go.
          if (error instanceof CatervasError && error.status === 409) return true;
          console.warn(`catervas: kept the old key of ${spec.name}, which the Model center does not take: ${(error as Error).message}`);
          return false;
        }
      };
      const own = this.vault.get(harnessKeyKey(spec.id));
      if (own !== undefined && moved(own)) this.vault.removePrefix(harnessKeyKey(spec.id));
      // The saved account itself stays saved, unused, because agents of other workspaces may have used it too.
      if (spec.harnessAccount) {
        const key = this.vault.get(accountKeyKey(spec.harnessAccount.accountId));
        if (key === undefined || moved(key)) this.store.updateSpec({ ...this.record(spec.id).spec, harnessAccount: null });
      }
    }
  }

  // ---- terminal ---------------------------------------------------------------

  /**
   * Open a command line inside an agent's environment. The harness, run by hand
   * there, uses the agent's own profile, so this is also where a harness's own
   * sign-in is done.
   */
  async openTerminal(agentId: string, cols: number, rows: number, signInMethodId?: string): Promise<AgentTerminal> {
    const { spec } = this.record(agentId);
    const runtime = this.runtime(spec);
    const { adapter, detected } = await this.usable(spec.harness.id, spec.runtime.type);
    await runtime.prepare(spec);
    this.writeGitIdentity(spec);
    // The harness's profile is named as the agent's own processes see it.
    const paths = { ...agentPaths(agentId, this.catervasHome), ...runtime.view(spec) };
    const env = { ...adapter.profileEnv?.(paths, detected), ...this.agentEnv(spec) };
    if (signInMethodId === undefined) return runtime.openTerminal(spec, { cols, rows, env });

    // The harness's own setup: its usual command, with what the harness said to add.
    const method = this.live.get(agentId)?.signInMethods.find((each) => each.id === signInMethodId);
    if (!method?.terminal) {
      throw new CatervasError(409, "This agent program is not offering that setup right now. Start the agent, then try again.");
    }
    const launch = await adapter.materialize({
      agent: spec,
      paths: agentPaths(agentId, this.catervasHome),
      catervasHome: this.catervasHome,
      detected,
      ...(spec.runtime.type === "docker" && {
        target: { ...runtime.view(spec), bin: adapter.docker?.bin ?? detected.path },
      }),
    });
    return runtime.openTerminal(spec, {
      cols,
      rows,
      env: { ...env, ...launch.env },
      run: { command: launch.command, args: [...launch.args, ...method.terminal] },
    });
  }

  // ---- ports and previews ----------------------------------------------------

  /**
   * A block of ports no other agent has, so servers started by different agents do not collide. A block in
   * which another program on this machine already listens is passed over too, such as another Catervas or a
   * server the person runs, because an agent in a container could not be started on it: the container's ports
   * are opened on this machine when it starts, and one that is in use stops it. An agent outside Docker does not wait
   * long for a Docker that gives no answer.
   */
  private async allocatePorts(type: AgentSpec["runtime"]["type"]): Promise<{ start: number; count: number }> {
    const taken = new Set(this.store.listAgents().map((record) => record.spec.ports?.start));
    // The block that holds Catervas's own port is never given out, so an agent's servers cannot clash with it.
    const own = this.ownPort();
    const holdsOwn = (start: number) => own !== null && own >= start && own < start + PORT_BLOCK;
    // Ports Docker has set aside for containers look free to a listening check, but Docker will not publish them twice.
    const reserved = new Set<number>();
    for (const runtime of Object.values(this.runtimes)) {
      for (const port of (await runtime.reservedPorts?.(type === "local" ? DOCKER_PORTS_MS : undefined)) ?? []) reserved.add(port);
    }
    const holdsReserved = (start: number) => Array.from({ length: PORT_BLOCK }, (_, i) => start + i).some((port) => reserved.has(port));
    let start = this.portBase;
    for (let tries = 0; ; tries++) {
      while (taken.has(start) || holdsOwn(start)) start += PORT_BLOCK;
      // After many busy blocks, the next free one is given out as before, rather than none.
      if (tries >= 50 || (!holdsReserved(start) && !(await anyInUse(start, PORT_BLOCK)))) return { start, count: PORT_BLOCK };
      start += PORT_BLOCK;
    }
  }

  /** The port Catervas itself listens on, or null before it has one. */
  private ownPort(): number | null {
    try {
      const url = new URL(this.baseUrl());
      const port = Number(url.port || (url.protocol === "https:" ? 443 : 80));
      return Number.isInteger(port) && port > 0 ? port : null;
    } catch {
      return null;
    }
  }

  /** What the agent is serving right now, each with the address to open it at. */
  async previews(agentId: string): Promise<{ port: number; url: string }[]> {
    const record = this.record(agentId);
    if (record.state !== "running") return [];
    // An agent made before its block was kept clear of Catervas's own port may still hold it; that one is not the agent's.
    const own = this.ownPort();
    const ports = (await this.runtime(record.spec).listeningPorts(record.spec)).filter((port) => port !== own);
    return ports.map((port) => ({ port, url: `http://localhost:${port}` }));
  }

  // ---- the harness's own files --------------------------------------------

  /**
   * Check that a harness file really is inside the agent's own home folder.
   * An agent can change what is in that folder, so a file there that leads
   * somewhere else must never be read or written on the agent's behalf.
   */
  private harnessFileProblem(home: string, file: string): string | null {
    const inside = (child: string, parent: string) =>
      child === parent || child.startsWith(parent + path.sep);
    if (!inside(path.resolve(file), path.resolve(home))) {
      return "This file is outside the agent's own folder.";
    }
    // The nearest folder that exists must still be inside the agent's home once
    // every link on the way has been followed.
    let folder = path.dirname(path.resolve(file));
    while (!fs.existsSync(folder)) folder = path.dirname(folder);
    if (!inside(fs.realpathSync(folder), fs.realpathSync(home))) {
      return "This file's folder leads outside the agent's own folder.";
    }
    let found: fs.Stats | null;
    try {
      found = agentPlace(home, file);
    } catch {
      return "This file's folder leads outside the agent's own folder.";
    }
    if (found && !found.isFile()) return "This is not an ordinary file, so it is not shown here.";
    if (found && found.size > HARNESS_FILE_LIMIT) {
      return "This file is too large to edit here. Use the Terminal tab.";
    }
    return null;
  }

  /** The text of a harness file, `none` when there is none, and null when the agent changed it into something else since the check. */
  private harnessFileText(home: string, file: string, none: string | null): string | null {
    try {
      return readAgentText(home, file, HARNESS_FILE_LIMIT) ?? none;
    } catch {
      return null;
    }
  }

  /** The harness's own instructions and settings files for an agent, with their text. */
  harnessFiles(agentId: string): HarnessFileView[] {
    const { spec } = this.record(agentId);
    const paths = agentPaths(spec.id, this.catervasHome);
    const files = getAdapter(spec.harness.id)?.files?.(paths) ?? [];
    const own = files.flatMap((file) => {
      const problem = this.harnessFileProblem(paths.home, file.path);
      const content = problem === null ? this.harnessFileText(paths.home, file.path, "") : null;
      if (file.onlyIfThere && content === "") return [];
      const { id, label, description, format, form } = file;
      return [{ id, label, description, format, ...(form && { form }), content, problem }];
    });
    const added = this.extraFiles(agentId).map((file) => {
      const problem = this.harnessFileProblem(paths.home, file.path);
      const content = problem === null ? this.harnessFileText(paths.home, file.path, null) : null;
      const { id, label, description, format } = file;
      return { id, label, description, format, extra: true as const, content, problem };
    });
    return [...own, ...added];
  }

  /**
   * The Markdown files in the harness's folder of extra instructions, such as
   * Claude Code's .claude/rules, as harness files. Files with other names, and
   * anything that is not a plain file, are left out.
   */
  private extraFiles(agentId: string): HarnessFile[] {
    const { spec } = this.record(agentId);
    const paths = agentPaths(spec.id, this.catervasHome);
    const folder = getAdapter(spec.harness.id)?.extraFilesDir?.(paths);
    if (!folder) return [];
    // The folder itself must be inside the agent's home before it is even listed.
    if (this.harnessFileProblem(paths.home, path.join(folder, "x.md")) !== null) return [];
    let names: string[];
    try {
      names = listAgentFolder(paths.home, folder)
        .filter((entry) => !entry.isDirectory() && EXTRA_FILE_NAME.test(entry.name))
        .map((entry) => entry.name);
    } catch {
      return [];
    }
    return names
      .sort((a, b) => a.localeCompare(b))
      .slice(0, EXTRA_FILE_COUNT)
      .map((name) => this.extraFile(folder, name));
  }

  private extraFile(folder: string, name: string): HarnessFile {
    return {
      id: `${EXTRA_FILE_PREFIX}${name}`,
      label: name,
      description: "Read as more instructions at the start of every conversation.",
      path: path.join(folder, name),
      format: "text",
    };
  }

  /** A file the person is adding or changing in the folder of extra instructions, or undefined when it cannot be one. */
  private extraFileFor(agentId: string, fileId: string): HarnessFile | undefined {
    if (!fileId.startsWith(EXTRA_FILE_PREFIX)) return undefined;
    const { spec } = this.record(agentId);
    const folder = getAdapter(spec.harness.id)?.extraFilesDir?.(agentPaths(spec.id, this.catervasHome));
    if (!folder) throw new CatervasError(400, "This agent's program reads no added files, so none can be saved for it.");
    const name = fileId.slice(EXTRA_FILE_PREFIX.length);
    if (!EXTRA_FILE_NAME.test(name)) {
      throw new CatervasError(
        400,
        "A file's name must end in .md and use only letters, digits, spaces, dots, dashes and underscores, such as RULES.md.",
      );
    }
    const existing = this.extraFiles(agentId);
    const taken = existing.some((file) => file.id === fileId);
    if (!taken && existing.length >= EXTRA_FILE_COUNT) {
      throw new CatervasError(400, `An agent can have at most ${EXTRA_FILE_COUNT} added files.`);
    }
    return this.extraFile(folder, name);
  }

  /**
   * The harness's files that have text, for a copy or a saved file of the
   * agent. Catervas's note is left out: it names this agent, and the agent that
   * gets the files is given a note of its own when it starts.
   */
  private ownHarnessFiles(agentId: string): { id: string; content: string }[] {
    return this.harnessFiles(agentId).flatMap((file) => {
      const content = file.content ? withoutBriefing(file.content) : "";
      return content.trim() === "" ? [] : [{ id: file.id, content }];
    });
  }

  /**
   * The harness's files as the person edits them. Catervas's own note, which a
   * harness without a system prompt reads at the top of its instructions file,
   * is left out: it is written again at every start, and is not the person's.
   */
  personHarnessFiles(agentId: string): HarnessFileView[] {
    return this.harnessFiles(agentId).map((file) => {
      if (file.content === null) return file;
      const content = withoutBriefing(file.content).replace(/^\n+/, "");
      if (file.id !== "instructions" || !hasDefaultInstructions(content)) return { ...file, content };
      // The text that Catervas put there is named, so that a page can show the person's own words apart from it. One
      // that somebody changed is the person's.
      const builtIn = fs.readFileSync(DEFAULT_INSTRUCTIONS_PATH, "utf8");
      return { ...file, content, ...(content.includes(builtIn) && { builtIn }) };
    });
  }

  // ---- what the agent's program keeps for itself (program-settings.ts) ---------------------

  /** Reads a file by its place in the agent's home folder, or by its whole path in the project folder. */
  private homeReader(agentId: string): (place: string) => string | null {
    const paths = agentPaths(agentId, this.catervasHome);
    return (place) => this.harnessFileText(path.isAbsolute(place) ? paths.workspace : paths.home, path.isAbsolute(place) ? place : path.join(paths.home, place), null);
  }

  /** The services that the agent connected with its own program: names and places, never a key. */
  services(agentId: string): ConnectedService[] {
    const { spec } = this.record(agentId);
    const { workspace } = agentPaths(spec.id, this.catervasHome);
    const read = this.homeReader(agentId);
    // In a container the program sees its project folder elsewhere, and names it so in its own file.
    const seen = this.runtime(spec).view(spec).workspace;
    return connectedServices(spec.harness.id, (place) => read(place.startsWith(seen) ? path.join(workspace, path.relative(seen, place)) : place), seen);
  }

  private savedPermissionsFile(agentId: string): { root: string; file: string; program: string; content: unknown } | null {
    const program = this.record(agentId).spec.harness.id;
    const kept = SAVED_PERMISSIONS[program];
    if (!kept) return null;
    const root = agentPaths(agentId, this.catervasHome)[kept.in];
    const file = path.join(root, kept.place);
    const text = this.harnessFileText(root, file, null);
    return { root, file, program, content: text !== null && file.endsWith(".json") ? readSettings(text) : text };
  }

  /** What the person allowed the agent's program for good, with "do not ask again", as the program wrote it down. */
  allowedForGood(agentId: string): string[] {
    const kept = this.savedPermissionsFile(agentId);
    return kept ? savedPermissions(kept.program, kept.content) : [];
  }

  /** Take one of these permissions away. A running program possibly read them at its start, so the change waits for the next one. */
  askAgainFor(agentId: string, rule: string): string[] {
    const kept = this.savedPermissionsFile(agentId);
    const without = kept && withoutPermission(kept.program, kept.content, rule);
    if (!kept || without === null) throw new CatervasError(404, "The agent has no such permission any more.");
    try {
      writeAgentFile(kept.root, kept.file, typeof without === "string" ? without : `${JSON.stringify(without, null, 2)}\n`, 0o600);
    } catch (error) {
      if (!(error instanceof UnsafePlace)) throw error;
      throw new CatervasError(400, "This file's folder leads outside the agent's own folder.");
    }
    this.waitForRestart(agentId);
    return this.allowedForGood(agentId);
  }

  /** The agents whose own settings name a model address, as far as somebody looked. Read again at a start and at a save. */
  private readonly ownAddress = new Map<string, boolean>();

  private usesOwnAddress(spec: AgentSpec): boolean {
    let own = this.ownAddress.get(spec.id);
    if (own === undefined) this.ownAddress.set(spec.id, (own = usesOwnAddress(spec.harness.id, this.homeReader(spec.id))));
    return own;
  }

  /** Save a file the person edited, keeping Catervas's note at its top where there was one. */
  writePersonHarnessFile(agentId: string, fileId: string, content: string): HarnessFileView[] {
    const before = this.harnessFiles(agentId).find((file) => file.id === fileId)?.content ?? null;
    const note = before === null ? null : briefingIn(before);
    const next = note === null || content.trim() === "" ? content : withBriefing(content, note);
    this.writeHarnessFile(agentId, fileId, next);
    return this.personHarnessFiles(agentId);
  }

  /** Replace the text of one of the harness's files. Empty text removes the file. */
  writeHarnessFile(agentId: string, fileId: string, content: string): HarnessFileView[] {
    const { spec } = this.record(agentId);
    const paths = agentPaths(spec.id, this.catervasHome);
    const file =
      getAdapter(spec.harness.id)
        ?.files?.(paths)
        .find((each) => each.id === fileId) ?? this.extraFileFor(agentId, fileId);
    if (!file) throw new CatervasError(404, "This agent's program has no such file.");
    const problem = this.harnessFileProblem(paths.home, file.path);
    if (problem !== null) throw new CatervasError(400, problem);
    if (Buffer.byteLength(content) > HARNESS_FILE_LIMIT) {
      throw new CatervasError(400, "That is too much text for this file.");
    }
    if (content.trim() === "") {
      this.ownAddress.delete(agentId);
      removeAgentPlace(paths.home, file.path);
      return this.harnessFiles(agentId);
    }
    if (file.format === "json") {
      let value: unknown;
      try {
        value = JSON.parse(content);
      } catch (error) {
        throw new CatervasError(
          400,
          `${file.label} was not saved, because the text is not valid JSON: ${(error as Error).message}`,
        );
      }
      if (value === null || typeof value !== "object" || Array.isArray(value)) {
        throw new CatervasError(
          400,
          `${file.label} was not saved, because it must be one set of settings between { and }.`,
        );
      }
    }
    if (file.format === "toml" || file.format === "yaml") {
      const problem = file.format === "toml" ? tomlProblem(content) : yamlProblem(content);
      if (problem !== null) throw new CatervasError(400, `${file.label} was not saved, because ${problem}`);
    }
    this.ownAddress.delete(agentId);
    // Written beside the file and then moved into place, so the harness never
    // reads half a file and a link put there in the meantime is not followed.
    try {
      writeAgentFile(paths.home, file.path, content, 0o600);
    } catch (error) {
      if (!(error instanceof UnsafePlace)) throw error;
      throw new CatervasError(400, "This file's folder leads outside the agent's own folder.");
    }
    return this.harnessFiles(agentId);
  }

  /** What a running agent is using of the machine, where its runtime can tell. */
  async usage(agentId: string): Promise<AgentUsage | null> {
    const record = this.record(agentId);
    if (record.state !== "running") return null;
    return this.runtime(record.spec).usage(record.spec);
  }

  // ---- GitHub --------------------------------------------------------------

  /** What an agent needs in its environment to reach the daemon as itself. */
  private agentEnv(spec: AgentSpec): Record<string, string> {
    return {
      CATERVAS_DAEMON_URL: this.daemonUrlFor(spec),
      CATERVAS_AGENT_SECRET: this.proxySecret(spec.id),
      // Most dev servers listen on PORT when it is set. The agent may use any port in its range.
      ...(spec.ports && {
        PORT: String(spec.ports.start),
        CATERVAS_PORTS: `${spec.ports.start}-${spec.ports.start + spec.ports.count - 1}`,
      }),
      // Git must never stop to ask a question nobody can see.
      GIT_TERMINAL_PROMPT: "0",
    };
  }

  /**
   * Make the agent's git act as its GitHub account: commits carry that
   * account's name and address, and git asks the daemon for the sign-in at the
   * moment it needs one. The sign-in itself is not written into the file.
   *
   * The file is written for every agent, with or without an account. Its first
   * lines clear every credential helper set in an earlier place, so that git
   * never uses a helper that is not the agent's own, such as the keychain of a
   * Mac. An agent with no account is left with no helper at all.
   */
  private writeGitIdentity(spec: AgentSpec): void {
    try {
      this.writeGitFiles(spec);
    } catch (error) {
      // The agent put something else in the place of one of its files. That is this agent's loss alone, and stops
      // neither its start nor the same work for the other agents.
      // An agent can also make its home folder read-only.
      const refused = (error as NodeJS.ErrnoException).code;
      if (!(error instanceof UnsafePlace) && refused !== "EACCES" && refused !== "EPERM") throw error;
      console.warn(`catervas: ${spec.name} did not get its Git settings: ${(error as Error).message}`);
    }
  }

  private writeGitFiles(spec: AgentSpec): void {
    const { home } = agentPaths(spec.id, this.catervasHome);
    const file = path.join(home, ".gitconfig");
    const marker = WRITTEN_MARK;
    const end = "# Anything below this line is the agent's own, and is kept.";
    const existing = readAgentText(home, file);
    // A file that someone other than Catervas wrote is left as it is.
    if (existing !== null && !existing.startsWith(marker)) return;
    // What the agent added itself, for example with `git config --global`, is carried over.
    const kept = existing !== null && existing.includes(`${end}\n`) ? existing.slice(existing.indexOf(`${end}\n`) + end.length + 1) : "";
    const { github } = this.uses(spec);
    const account = github ? this.github.accounts().find((a) => a.id === github.accountId) : undefined;
    const quote = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;
    writeAgentFile(
      home,
      file,
      [
        marker,
        "[credential]",
        "\thelper =",
        ...(account
          ? [
              "[user]",
              `\tname = ${account.name}`,
              `\temail = ${account.email}`,
              `[credential "${new URL(this.cloneUrl).origin}"]`,
              // Git then tells the helper which repository it is for, so that Catervas can hand the sign-in only for a
              // repository the workspace chose.
              "\tuseHttpPath = true",
              "\thelper =",
              // In a container the Node.js program is simply "node", and the helper is
              // handed in at the same path it has on this machine.
              `\thelper = !${spec.runtime.type === "docker" ? "node" : quote(process.execPath)} ${quote(this.credentialHelper)}`,
            ]
          : [
              // With no GitHub account the agent still commits under a name of its own, so that a
              // commit in a repository on this computer does not fail for want of one, and so that
              // the work of several agents in one repository can be told apart. The address ends in
              // a name that is kept for addresses that lead nowhere.
              "[user]",
              `\tname = ${spec.name}`,
              `\temail = ${spec.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "agent"}@agents.catervas.invalid`,
            ]),
        end,
        "",
      ].join("\n") + kept,
    );
    this.writeGhProgram(spec, account !== undefined);
  }

  /**
   * Sign in the GitHub command-line tool `gh` as the agent's GitHub account, so
   * that the agent can open pull requests, not only push.
   *
   * `gh` does not ask a helper for a sign-in the way git does; it reads a login
   * file or the `GH_TOKEN` setting. So an agent with an account gets its own
   * `gh` program, in the folder that comes first on its path. Each time it is
   * run, it asks the daemon for the sign-in through git's helper and starts the
   * real `gh` with it. The sign-in is never written into a file, and an agent
   * taken off GitHub loses it at once. An agent with no account has the program
   * removed, so that its own `gh auth login`, if it made one, is used.
   */
  private writeGhProgram(spec: AgentSpec, signedIn: boolean): void {
    const { home } = agentPaths(spec.id, this.catervasHome);
    const file = path.join(home, ".catervas", "bin", "gh");
    const marker = WRITTEN_MARK;
    const existing = readAgentText(home, file);
    // A program that someone other than Catervas put there is left as it is.
    if (existing !== null && !existing.includes(marker)) return;
    if (!signedIn) {
      removeAgentPlace(home, file);
      return;
    }
    const quote = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;
    const node = spec.runtime.type === "docker" ? "node" : quote(process.execPath);
    const host = new URL(this.cloneUrl).host;
    // gh takes GH_TOKEN for github.com, and GH_HOST with GH_ENTERPRISE_TOKEN for any other address.
    const exports =
      host === "github.com"
        ? ['  export GH_TOKEN="$token"']
        : [`  export GH_HOST=${quote(host)}`, '  export GH_ENTERPRISE_TOKEN="$token"'];
    writeAgentFile(
      home,
      file,
      [
        "#!/bin/sh",
        marker,
        // The real gh is the first one on the path that is not this program.
        "real=",
        "old=$IFS",
        "IFS=:",
        "for dir in $PATH; do",
        '  if [ -n "$dir" ] && [ -x "$dir/gh" ] && [ ! -d "$dir/gh" ] && [ ! "$dir/gh" -ef "$0" ]; then',
        '    real="$dir/gh"',
        "    break",
        "  fi",
        "done",
        "IFS=$old",
        'if [ -z "$real" ]; then',
        '  echo "The gh program is not installed where this agent runs." >&2',
        "  exit 127",
        "fi",
        // The repository gh works on is the one named after -R or --repo, or after "gh repo clone", "view" or
        // "fork", such as "gh repo clone catervas/site" run in a folder that is no checkout yet. Otherwise it is the
        // one gh is run in, as its remote "origin" names it, or the one in the address of "gh api". Catervas hands the
        // sign-in only when that repository is one the workspace chose, or when the workspace has not chosen.
        "repo=",
        "prev=",
        'for arg in "$@"; do',
        '  case "$prev" in -R|--repo) repo=$arg; break ;; esac',
        '  case "$arg" in --repo=*) repo=${arg#--repo=}; break ;; esac',
        "  prev=$arg",
        "done",
        'if [ -z "$repo" ] && [ "$1" = repo ]; then',
        '  case "$2" in clone|view|fork) case "$3" in -*) ;; */*) repo=$3 ;; esac ;; esac',
        "fi",
        'if [ -z "$repo" ]; then',
        "  repo=$(git remote get-url origin 2>/dev/null)",
        "fi",
        // Outside a checkout, "gh api repos/catervas/site/pulls" names the repository in its address. A name in braces
        // is one that gh fills in from a checkout.
        'if [ -z "$repo" ] && [ "$1" = api ]; then',
        '  for arg in "$@"; do',
        '    case "$arg" in',
        "      *{*) ;;",
        "      repos/*/*|/repos/*/*)",
        "        rest=${arg#/}",
        "        rest=${rest#repos/}",
        "        name=${rest#*/}",
        "        repo=${rest%%/*}/${name%%[/?]*}",
        "        break ;;",
        "    esac",
        "  done",
        "fi",
        // An address such as https://github.com/catervas/site or git@github.com:catervas/site.git, or HOST/OWNER/REPO as gh
        // also accepts it, leaves only catervas/site.
        `repo=$(printf '%s' "$repo" | sed 's#^[a-z+]*://[^/]*/##; s#^[^@/]*@[^:/]*:##; s#^[^/]*/\\([^/][^/]*/[^/][^/]*\\)$#\\1#')`,
        `answer=$(printf 'protocol=https\\nhost=%s\\npath=%s\\n\\n' ${quote(host)} "$repo" | ${node} ${quote(this.credentialHelper)} get 2>&1)`,
        `token=$(printf '%s\\n' "$answer" | sed -n 's/^password=//p')`,
        'if [ -n "$token" ]; then',
        ...exports,
        "else",
        // Refused, the helper says why, such as a repository the workspace did not connect. gh by itself would add "run
        // gh auth login", which sends the agent the wrong way. So it runs only for what needs no sign-in, or when the
        // agent signed it in by itself.
        `  refused=$(printf '%s\\n' "$answer" | grep '^Catervas:')`,
        "  open=",
        '  case "$1 $2" in " "|version*|help*|completion*|config*|alias*|"auth login"|"auth logout") open=1 ;; esac',
        '  for arg in "$@"; do case "$arg" in --help|-h|--version) open=1 ;; esac; done',
        `  if [ -n "$refused" ] && [ -z "$open" ] && ! "$real" auth token --hostname ${quote(host)} >/dev/null 2>&1; then`,
        `    printf '%s\\n' "$refused" >&2`,
        "    exit 1",
        "  fi",
        "fi",
        'exec "$real" "$@"',
        "",
      ].join("\n"),
      0o755,
    );
  }

  /** Called by git inside an agent: the sign-in for the agent's GitHub account. */
  async gitCredential(
    agentId: string,
    presentedSecret: string | undefined,
    host: string,
    repoPath = "",
  ): Promise<{ username: string; password: string }> {
    const expected = this.vault.get(proxySecretKey(agentId));
    if (expected === undefined || !sameToken(presentedSecret, expected)) {
      throw new CatervasError(401, "This request did not come from the agent it claims to be.");
    }
    const { github } = this.uses(this.record(agentId).spec);
    if (!github || host !== new URL(this.cloneUrl).host) {
      throw new CatervasError(404, "This agent has no sign-in for that address.");
    }
    if (github.repositories !== null) {
      const repo = repositoryFromPath(repoPath);
      if (!repo || !github.repositories.some((each) => each.toLowerCase() === repo.toLowerCase())) {
        throw new CatervasError(
          403,
          repo
            ? `${repo} is not one of the repositories connected to this workspace. Ask the person to connect it in Catervas.`
            : github.repositories.length === 0
              ? "This workspace has no connected repositories yet. Ask the person to connect one in Catervas."
              : `This workspace lets its agents work only on the repositories connected to it: ${github.repositories.join(", ")}. The command did not say which repository it is for. For gh, run it inside a copy of the repository or name it with --repo.`,
        );
      }
    }
    // Asked for only once the repository is allowed, so that a refused request never renews a sign-in.
    const token = await this.github.token(github.accountId);
    if (!token) throw new CatervasError(404, "This agent has no sign-in for that address.");
    return { username: this.github.account(github.accountId).login, password: token };
  }

  /** Forget a GitHub account, and take it away from every agent and group that was acting as it. */
  removeGitHubAccount(accountId: string): void {
    this.github.remove(accountId);
    for (const { spec } of this.store.listGroups()) {
      if (spec.github?.accountId !== accountId) continue;
      this.store.saveGroup({ ...spec, github: null });
      for (const member of this.workspaces.members(spec.id)) this.writeGitIdentity(member);
      this.workspaces.groupChanged(spec.id);
    }
    for (const { spec } of this.store.listAgents()) {
      if (spec.github?.accountId !== accountId) continue;
      const updated = { ...spec, github: null };
      this.store.updateSpec(updated);
      this.writeGitIdentity(updated);
      this.changed(spec.id);
    }
  }

  /**
   * Run a job's Run code step: a shell runs the code in the agent's project folder, in the agent's own environment
   * (its own process on this computer, or a short-lived container with the same folders for an agent in Docker),
   * with the same settings an agent's own commands have. No harness is started and no model is called, so the code
   * runs even when the person has no model credit left.
   */
  async runJobCode(
    agentId: string,
    code: string,
    options: { timeoutMs: number; outputLimit: number; signal: AbortSignal },
  ): Promise<{ code: number | null; output: string; timedOut?: boolean }> {
    const { spec } = this.record(agentId);
    const paths = agentPaths(agentId, this.catervasHome);
    fs.mkdirSync(paths.workspace, { recursive: true });
    this.writeGitIdentity(spec);
    return this.runtime(spec).run(spec, "sh", ["-c", code], { cwd: paths.workspace, env: this.agentEnv(spec), ...options });
  }

  /** Clone one of the agent's GitHub repositories into its workspace. */
  async cloneRepository(agentId: string, fullName: string): Promise<AgentView> {
    const { spec } = this.record(agentId);
    if (!/^[\w.-]+\/[\w.-]+$/.test(fullName)) {
      throw new CatervasError(400, "That does not look like a repository name.");
    }
    const { github } = this.uses(spec);
    if (!github) {
      throw new CatervasError(409, `${spec.name} has to be connected to GitHub first.`);
    }
    if (github.repositories !== null && !github.repositories.some((each) => each.toLowerCase() === fullName.toLowerCase())) {
      throw new CatervasError(409, `${fullName} is not one of the repositories connected to this workspace. Connect it first.`);
    }
    const paths = agentPaths(agentId, this.catervasHome);
    const folder = fullName.split("/")[1]!;
    if (fs.existsSync(path.join(paths.workspace, folder))) {
      throw new CatervasError(409, `${spec.name} already has a folder named "${folder}".`);
    }
    this.proxySecret(agentId);
    this.writeGitIdentity(spec);
    const result = await this.runtime(spec).run(
      spec,
      "git",
      ["clone", "--quiet", `${this.cloneUrl}/${fullName}.git`, folder],
      { cwd: paths.workspace, env: this.agentEnv(spec) },
    );
    if (result.code !== 0) {
      const reason = result.output.trim().split("\n").pop() ?? "";
      throw new CatervasError(502, `The repository could not be copied. ${reason}`);
    }
    return this.changed(agentId);
  }

  /** Put one of the workspace's repositories into the empty project folder of an agent, because the person chose it. */
  chooseProjectRepository(agentId: string, fullName: string): AgentView {
    this.projectRepositories.choose(agentId, fullName, this.record(agentId).spec.name);
    return this.get(agentId);
  }

  /** Copy a repository into the empty project folder, as the agent (project-repository.ts). */
  private copyIntoProject(agentId: string, fullName: string, into: string, signal: AbortSignal): Promise<{ code: number | null; output: string; timedOut?: boolean }> {
    const { spec } = this.record(agentId);
    this.proxySecret(agentId);
    this.writeGitIdentity(spec);
    return this.runtime(spec).run(spec, "sh", ["-c", COPY_SCRIPT, "catervas", `${this.cloneUrl}/${fullName}.git`, into], {
      cwd: agentPaths(agentId, this.catervasHome).workspace,
      env: this.agentEnv(spec),
      timeoutMs: COPY_LIMIT_MS,
      signal,
      outputLimit: 4_000,
    });
  }

  /** What a pull request of a thread changes, as GitHub has it now. Only the thread's own ones can be asked for. */
  async pullRequestChanges(agentId: string, sessionId: string, url: string): Promise<PullRequestChanges> {
    const { pull, accountId, login } = this.pullOfThread(agentId, sessionId, url);
    return readPullRequestChanges((route) => this.github.apiGet(accountId, route), pull, login);
  }

  /**
   * Merge a pull request of a thread, as the person asked in the view of its changes. Two presses at the same time are
   * one merge. The thread says "merged" before this answers, and the requests that waited for the merge follow.
   */
  mergePullRequest(agentId: string, sessionId: string, { url, commit, into }: { url: string; commit: string; into: string }): Promise<{ state: "merged" }> {
    const { pull, accountId, login } = this.pullOfThread(agentId, sessionId, url);
    const key = `${pull.url.toLowerCase()} ${commit} ${into}`;
    const running = this.merges.get(key);
    if (running) return running;
    const merge = (async () => {
      const get = (route: string) => this.github.apiGet(accountId, route);
      await mergePullRequest(get, (route, body) => this.github.apiPut(accountId, route, body), { ...pull, commit, into, login });
      // It is merged. Trouble with the news about it must not say something else. A question from before the merge ends first.
      await this.pullRequestChecks.get(`${agentId} ${sessionId} ${pull.url.toLowerCase()}`)?.catch(() => undefined);
      await this.refreshPullRequest(agentId, sessionId, pull.url).catch(() => undefined);
      void this.threadPullRequests.lookSoon();
      return { state: "merged" as const };
    })().finally(() => this.merges.delete(key));
    this.merges.set(key, merge);
    return merge;
  }

  /** A pull request that a thread opened, and the GitHub account that reads and merges it. */
  private pullOfThread(agentId: string, sessionId: string, url: string) {
    const { spec } = this.record(agentId);
    const session = this.store.getSession(agentId, sessionId);
    if (!session) throw new CatervasError(404, "There is no conversation with that id.");
    const pulls = [...pullsOf(session.remote), ...this.store.threadRequests(agentId, sessionId).flatMap((request) => request.pullRequests)];
    const pull = pulls.find((each) => samePull(each.url, url));
    if (!pull) throw new CatervasError(404, "This thread has no such pull request.");
    const { github } = this.uses(spec);
    if (!github) throw new CatervasError(409, "Connect a GitHub account first, so that Catervas can read the pull request.");
    if (!mayAsk(github.repositories, pull.repo)) throw new CatervasError(409, `${pull.repo} is not one of the repositories connected to this workspace, so Catervas does not read it.`);
    return { pull: { url: pull.url, repo: pull.repo, number: pull.number }, accountId: github.accountId, login: this.github.account(github.accountId).login };
  }

  /** The secret an agent presents to the daemon to prove a request is its own. */
  private proxySecret(agentId: string): string {
    const key = proxySecretKey(agentId);
    let secret = this.vault.get(key);
    if (secret === undefined) {
      secret = randomBytes(24).toString("hex");
      this.vault.set(key, secret);
    }
    return secret;
  }

  /**
   * Called by the workspace connector inside an agent: check that the request
   * is the agent's own, and say which workspace's pages it may reach.
   */
  workspaceCaller(agentId: string, presentedSecret: string | undefined, conversation?: string): WorkspaceCaller {
    const expected = this.vault.get(proxySecretKey(agentId));
    if (expected === undefined || !sameToken(presentedSecret, expected)) {
      throw new CatervasError(401, "This request did not come from the agent it claims to be.");
    }
    const { spec } = this.record(agentId);
    if (!spec.group) throw new CatervasError(404, `${spec.name} is in no workspace, so it has no workspace pages.`);
    const groupId = spec.group.groupId;
    return {
      groupId,
      agentId,
      agentName: spec.name,
      folder: this.projectFolder(spec),
      handOver: this.handOver(agentId, conversation),
      others: this.workspaces.members(groupId).some((member) => member.id !== agentId && !member.jobsOnly),
      handToAgent: (to, words) => this.handToAgent(agentId, conversation, to, words),
      askInChat: this.chatAsker(agentId, conversation),
      askPerson: (question) => this.askPerson(agentId, conversation, question),
      addSkill: this.skillAdder(agentId),
      showItemChanged: this.itemChangeShower(agentId, conversation),
      showItem: this.itemShower(agentId, conversation),
      book: this.jobBook,
      newJob: () => this.newJobOf(agentId, conversation),
      jobMade: () => this.wasMade(agentId, conversation, "job"),
      // "Allow everything" is the owner giving the agent full access; anything less asks first.
      fullAccess: spec.approvals === "auto-all",
      ask: (question, kind, timeout) => this.askOwner(agentId, question, kind, timeout, conversation),
      conversation: conversation ?? null,
      thread: this.currentConversation(agentId, conversation),
      projectContext: () => this.projectContext(spec, groupId),
      github: () => [...githubLines(this.gitHubFacts(spec)), this.projectRepositories.line(agentId)].filter(Boolean),
      guideReads: this.contextSession(agentId, this.currentConversation(agentId, conversation) ?? "").guides,
      inRun: conversation !== undefined && this.store.runSession(agentId, conversation) !== null,
      // propose_context_change: a thread with a code request, or a plain one whose newest message asks to remember something.
      proposalOrigin: () =>
        proposalOrigin({
          conversation: conversation ?? null,
          inRun: conversation !== undefined && this.store.runSession(agentId, conversation) !== null,
          codeThread: conversation !== undefined && this.store.threadRequests(agentId, conversation).some((request) => request.code),
          lastMessage: async () => (conversation === undefined ? null : this.store.lastUserMessage(agentId, conversation)),
          contextJob: conversation === undefined ? null : this.context.contextJobOfRun(groupId, this.store.runSession(agentId, conversation)?.runId),
        }),
      unsettledThreads: () => this.unsettledThreads(groupId),
    };
  }

  /**
   * How give_file shows a file in the conversation its call came from, which the call's header names. That
   * conversation must be one of this agent's, opened or picked up in its current run, because only such a one
   * was given its id by this Catervas. Otherwise the sentence that says why the file cannot be given.
   */
  private handOver(agentId: string, conversation: string | undefined): WorkspaceCaller["handOver"] {
    const record = this.record(agentId);
    const session = conversation ? this.store.getSession(agentId, conversation) : undefined;
    if (!session || session.epoch !== record.epoch) {
      return (
        "Catervas cannot tell which conversation this call came from, so it cannot show the file to the person. " +
        "This happens when you were started before Catervas could hand files over. Tell the person in your reply " +
        "where the file is in your project folder, and ask them to restart you in Catervas so that you can give files."
      );
    }
    return (file, note) =>
      this.append(agentId, session.id, {
        type: "file.given",
        groupId: file.groupId,
        fileId: file.id,
        name: file.name,
        bytes: file.bytes,
        fileType: file.type,
        note,
      });
  }

  /**
   * How ask_in_chat shows a card of questions in the conversation its call came from, checked as for give_file:
   * the wrong conversation would put the questions to the wrong person. Otherwise the sentence that says why.
   */
  private chatAsker(agentId: string, conversation: string | undefined): WorkspaceCaller["askInChat"] {
    const record = this.record(agentId);
    const session = conversation ? this.store.getSession(agentId, conversation) : undefined;
    if (!session || session.epoch !== record.epoch) {
      return (
        "Catervas cannot tell which conversation this call came from, so it cannot show the questions in the chat. " +
        "Ask them with ask_the_person instead."
      );
    }
    // Nobody reads a run of a job as it goes, so a card there would only make the run wait.
    if (this.store.runSession(agentId, session.id) !== null) {
      return "This conversation is a run of a job, which nobody reads as it goes. Ask with ask_the_person instead, or go on without asking.";
    }
    return (questions) => {
      const id = `${CHAT_QUESTION}${randomBytes(8).toString("hex")}`;
      this.append(agentId, session.id, { type: "question.asked", id, questions });
      return id;
    };
  }

  /**
   * How a page or spreadsheet the agent made or changed is shown in a conversation, as a card that
   * opens it and a line in the panel beside the chat (owner, 11 December 2026: every change an agent makes shows there,
   * whatever way it made it). It is the conversation the call came from, checked as for give_file. A call that names
   * none, such as one an agent's own script sends over HTTP, goes to the conversation the agent is replying in now
   * (`busyConversation`). Nothing is shown when the agent is replying in none.
   */
  private itemChangeShower(agentId: string, conversation: string | undefined): WorkspaceCaller["showItemChanged"] {
    const named = this.currentConversation(agentId, conversation);
    return (change) => {
      const sessionId = named ?? this.busyConversation(agentId);
      if (sessionId !== null) this.append(agentId, sessionId, { type: "item.changed", ...change });
    };
  }

  /**
   * How show_in_chat shows a page or spreadsheet in the conversation its call came from, as a card
   * that opens it. That conversation is checked as for give_file, and never guessed: the person asked in it.
   */
  private itemShower(agentId: string, conversation: string | undefined): WorkspaceCaller["showItem"] {
    const sessionId = this.currentConversation(agentId, conversation);
    if (sessionId === null) return "Catervas cannot tell which conversation this call came from, so it cannot show a card in the chat. Name the item in your reply instead.";
    return (item) => this.append(agentId, sessionId, { type: "item.shown", ...item });
  }

  /** The conversation a call named, when it is one of this agent's, opened or picked up in its current run. */
  private currentConversation(agentId: string, conversation: string | undefined): string | null {
    if (!conversation) return null;
    const session = this.store.getSession(agentId, conversation);
    return session && session.epoch === this.record(agentId).epoch ? session.id : null;
  }

  /**
   * The conversation an agent is most likely working in now, for a change that came without one: of the conversations
   * of its current run whose reply is going, the one whose latest tool call began last, because the script that made
   * the change runs inside such a call. With one such conversation, that one. Null when no reply is going.
   */
  private busyConversation(agentId: string): string | null {
    if (this.store.getAgent(agentId)?.state !== "running") return null;
    const live = this.liveState(agentId);
    const epoch = this.record(agentId).epoch;
    let best: string | null = null;
    for (const sessionId of live.busy) {
      if (this.store.getSession(agentId, sessionId)?.epoch !== epoch) continue;
      if (best === null || (live.lastToolCall.get(sessionId) ?? 0) > (live.lastToolCall.get(best) ?? 0)) best = sessionId;
    }
    return best;
  }

  /** Cards of questions being answered right now, so that a second press cannot send the answers twice. */
  private answering = new Set<string>();
  /** Answers, and words beside a no, that wait for the agent to finish its reply in their conversation, by agent and conversation. */
  private waitingAnswers = new Map<string, { text: string }[]>();
  /** The conversations to which such answers and words are on their way, which can take a while when memory is short. */
  private readonly answersGo = new Set<string>();

  /**
   * The person answered a card of questions the agent asked in its chat with ask_in_chat. The answers go to the
   * agent as the person's next message in that conversation; while the agent is still replying there, they wait
   * until it has finished. The card then shows what was picked, and cannot be answered again.
   */
  async answerChatQuestion(agentId: string, sessionId: string, questionId: string, given: unknown): Promise<void> {
    this.record(agentId);
    if (!this.store.getSession(agentId, sessionId)) throw new CatervasError(404, "There is no conversation with that id.");
    const inSession = (type: "question.asked" | "question.answered") =>
      this.store.recentEventsOfType(agentId, type, 1000).find((stored) => stored.sessionId === sessionId && "id" in stored.event && stored.event.id === questionId);
    const asked = inSession("question.asked")?.event;
    if (!asked || asked.type !== "question.asked") throw new CatervasError(404, "That question is no longer waiting.");
    const key = `${agentId} ${questionId}`;
    if (inSession("question.answered") || this.answering.has(key)) throw new CatervasError(409, "That question has already been answered.");
    let answers: ChatAnswer[];
    try {
      answers = readChatAnswers(asked.questions, given);
    } catch (error) {
      throw new CatervasError(400, (error as Error).message);
    }
    const text = answersMessage(asked.questions, answers);
    const answered = () => {
      this.append(agentId, sessionId, { type: "question.answered", id: questionId, answers, personId: OWNER.id, name: null });
      this.afterThreadAnswer(agentId, sessionId, questionId, asked, answers);
    };
    this.answering.add(key);
    try {
      if (this.busyIn(agentId, sessionId)) {
        const waiting = `${agentId} ${sessionId}`;
        this.waitingAnswers.set(waiting, [...(this.waitingAnswers.get(waiting) ?? []), { text }]);
        answered();
        return;
      }
      // A question of ask_the_person can be answered long after the agent stopped: the answer starts it again.
      if (asked.record && this.store.getAgent(agentId)?.state !== "running") await this.start(agentId);
      await this.promptBeside(agentId, sessionId, text);
      answered();
    } finally {
      this.answering.delete(key);
    }
  }

  /** What an answered question of ask_the_person changes besides the conversation: the Decisions page and its request. */
  private afterThreadAnswer(
    agentId: string,
    sessionId: string,
    questionId: string,
    asked: Extract<AgentEvent, { type: "question.asked" }>,
    answers: ChatAnswer[],
  ): void {
    const groupId = this.store.getAgent(agentId)?.spec.group?.groupId;
    const question = asked.questions[0];
    const answer = answers[0];
    if (!question || !answer) return;
    if (asked.record && groupId) {
      this.decisions.answeredInThread(groupId, { id: questionId, question: question.question, kind: question.kind }, { choices: answer.picked, text: answer.own ?? "" });
    }
    if (asked.request) this.threads.settleByAnswer(agentId, sessionId, asked.request, answerWords(answer));
  }

  /**
   * A question of ask_the_person (threads, 19 December 2026): it waits in the thread the call came from, on Waiting on
   * you and in the chat, also in a run of a job. A call that names no thread of this agent opens a thread of its own,
   * with the question as its one request, which the answer settles. Gives the question's id.
   */
  private async askPerson(agentId: string, conversation: string | undefined, question: ChatQuestion): Promise<{ id: string; thread: "this" | "new" }> {
    const id = `${CHAT_QUESTION}${randomBytes(8).toString("hex")}`;
    const sessionId = this.currentConversation(agentId, conversation);
    if (sessionId !== null) {
      this.append(agentId, sessionId, { type: "question.asked", id, questions: [question], record: true });
      return { id, thread: "this" };
    }
    const session = await this.newSession(agentId, {});
    this.store.setSessionTitle(agentId, session.id, shortTitle(`Question: ${question.question}`));
    const request = this.threads.add(agentId, session.id, `Answer: ${question.question}`.slice(0, 300), false);
    this.append(agentId, session.id, { type: "question.asked", id, questions: [question], record: true, request: request.id });
    return { id, thread: "new" };
  }

  /** Send the answers that waited for the agent to finish its reply in this conversation. */
  private sendWaitingAnswers(agentId: string, sessionId: string): void {
    const key = `${agentId} ${sessionId}`;
    const waiting = this.waitingAnswers.get(key);
    if (!waiting || waiting.length === 0) return;
    this.waitingAnswers.delete(key);
    this.answersGo.add(key);
    const text = waiting.map((each) => each.text).join("\n\n");
    void this.whenMemory(() => this.promptBeside(agentId, sessionId, text), () => this.store.getSession(agentId, sessionId) !== null).catch((error: unknown) => {
      this.append(agentId, sessionId, {
        type: "error",
        message: `Your answers could not be sent: ${(error as Error).message} Write them in the chat instead.`,
      });
    }).finally(() => {
      this.answersGo.delete(key);
      // What the person wrote in the chat waited for them.
      if (!this.detaching) this.waitingMessages.look(agentId, sessionId);
    });
  }

  /** Check that a request to the jobs connector is the agent's own, and give back the agent's id. */
  jobsCaller(agentId: string, presentedSecret: string | undefined, conversation?: string): JobsCaller {
    const expected = this.vault.get(proxySecretKey(agentId));
    if (expected === undefined || !sameToken(presentedSecret, expected)) {
      throw new CatervasError(401, "This request did not come from the agent it claims to be.");
    }
    return { agentId: this.record(agentId).spec.id, loopSaved: () => this.wasMade(agentId, conversation, "loop") };
  }

  /**
   * The job or the loop that an agent wrote from the person's words is made, so its thread does not say any more that it
   * is still to come. A call that names no conversation is of an agent that got its connectors before they named it.
   */
  private wasMade(agentId: string, conversation: string | undefined, kind: Making["kind"]): void {
    const named = this.currentConversation(agentId, conversation);
    for (const [sessionId, making] of this.store.makings(agentId)) {
      if (making.kind !== kind || (conversation !== undefined && sessionId !== named)) continue;
      this.store.setMaking(agentId, sessionId, null);
      this.tellThreads(agentId, sessionId);
    }
  }

  /** What the person chose on New job for the job that this conversation is about, until that job is made. */
  private newJobOf(agentId: string, conversation: string | undefined): AskedNewJob | null {
    const sessionId = this.currentConversation(agentId, conversation);
    const settings = sessionId === null ? null : this.store.makings(agentId).get(sessionId)?.settings;
    if (!settings) return null;
    return { settings, saidMore: this.store.lastUserMessage(agentId, sessionId!)?.startsWith(NEW_JOB_OPENING) !== true };
  }

  /**
   * Ask the owner to approve something an agent wants Catervas itself to do, such
   * as deleting a workspace page. The question is an approval request like
   * any the harness makes, so it shows in the chat, the Inbox, Discord and
   * Slack, and is answered the same way. Resolves true when the owner allows it,
   * false when they refuse or the question is withdrawn.
   */
  private askOwner(agentId: string, question: string, kind: ToolKind, timeout?: number, conversation?: string): Promise<boolean> {
    return this.askOwnerChoice(agentId, conversation ?? null, question, kind, [
      { id: "allow", label: "Yes", kind: "allow_once" },
      { id: "reject", label: "No", kind: "reject_once" },
    ], timeout).then((choice) => choice === "allow");
  }

  /**
   * Ask the owner a question of Catervas's own with these answers. Resolves with the chosen answer's id, or null
   * when the question is withdrawn. The question shows in the conversation
   * named, or the one that is working right now.
   */
  private askOwnerChoice(
    agentId: string,
    conversation: string | null,
    question: string,
    kind: ToolKind,
    options: PermissionOption[],
    timeout?: number,
  ): Promise<string | null> {
    const id = `${OWNER_QUESTION}${randomBytes(6).toString("hex")}`;
    const live = this.liveState(agentId);
    const sessionId =
      conversation !== null && this.store.getSession(agentId, conversation) ? conversation : ([...live.busy].pop() ?? null);
    const answer = new Promise<string | null>((resolve) => {
      this.ownerQuestions.set(id, { agentId, sessionId, resolve });
    });
    this.append(agentId, sessionId, { type: "permission.request", id, tool: withMarksShown(question), toolKind: kind, options });
    if (timeout === undefined) return answer;
    const timer = setTimeout(() => this.settleOwnerQuestion(id, null), timeout).unref();
    return answer.finally(() => clearTimeout(timer));
  }

  /** The agent asks that another program may write to it (outside-chat.ts). Only the person can say yes. */
  async askOwnerAboutChat(agentId: string, program: string): Promise<boolean> {
    return this.askOwner(agentId, `let "${program}" send messages to this agent in your name, and read the answers`, "other");
  }

  /** Close a question Catervas asked, with the owner's choice or null when it was withdrawn. */
  private settleOwnerQuestion(id: string, choice: string | null): void {
    const question = this.ownerQuestions.get(id);
    if (!question) return;
    this.ownerQuestions.delete(id);
    this.append(question.agentId, question.sessionId, { type: "permission.resolved", id, choice });
    question.resolve(choice);
  }

  /** Questions Catervas itself is waiting on the owner to answer, by id. */
  private readonly ownerQuestions = new Map<
    string,
    { agentId: string; sessionId: string | null; resolve: (choice: string | null) => void }
  >();

  /** Catervas's own tools in the form a harness is given: the workspace and the jobs. */
  private mcpServers(spec: AgentSpec): McpServerSpec[] {
    // Every agent in a workspace can reach that workspace's pages, board of cards and jobs.
    const workspace: McpServerSpec[] = spec.group
      ? [
          {
            type: "http",
            name: WORKSPACE_CONNECTOR,
            url: `${this.daemonUrlFor(spec)}/agent/${spec.id}/workspace`,
            headers: [
              { name: "Authorization", value: `Bearer ${this.proxySecret(spec.id)}` },
              // Each conversation is given its own id here, so that give_file knows exactly where to show a file.
              { name: "X-Catervas-Conversation", value: CONVERSATION_PLACEHOLDER },
            ],
          },
        ]
      : [];
    // Every agent can report a step of a job that Catervas is running with it.
    const jobs: McpServerSpec = {
      type: "http",
      name: JOBS_CONNECTOR,
      url: `${this.daemonUrlFor(spec)}/agent/${spec.id}/jobs`,
      headers: [
        { name: "Authorization", value: `Bearer ${this.proxySecret(spec.id)}` },
        // So that Catervas knows in which conversation a loop was saved.
        { name: "X-Catervas-Conversation", value: CONVERSATION_PLACEHOLDER },
      ],
    };
    // An agent that the person does not let make agents is not given the tools for it, so that they cost it no token.
    const agents: McpServerSpec[] =
      spec.group && spec.makesAgents
        ? [{ ...workspace[0]!, name: AGENTS_CONNECTOR, url: `${this.daemonUrlFor(spec)}/agent/${spec.id}/agents` } as McpServerSpec]
        : [];
    return [...workspace, jobs, ...agents];
  }

  // ---- agents that an agent makes ------------------------------------------------

  /** Check that a call to catervas-agents is the agent's own and allowed, and say what it can do. */
  agentsCaller(agentId: string, presentedSecret: string | undefined, conversation: string | undefined): AgentsCaller {
    this.checkAgentSecret(agentId, presentedSecret);
    return this.agentMaker.caller(agentId, conversation);
  }

  private makerHost(): AgentMakerHost {
    const programOf = (program: string) => this.store.listAgents().filter(({ spec }) => spec.harness.id === program);
    return {
      spec: (id) => this.store.getAgent(id)?.spec ?? null,
      members: (groupId) => this.workspaces.members(groupId),
      named: (name) => this.store.listAgents().find(({ spec }) => spec.name === name)?.spec ?? null,
      standing: (id) => {
        const { state, activity } = this.get(id);
        return { state, idle: activity === "idle" && !["starting", "stopping", "provisioning"].includes(state) };
      },
      programs: () => this.harnesses(),
      models: (program) => programOf(program).map(({ spec }) => this.modelChoices(spec.id)).find((each) => each !== null) ?? null,
      shelf: (groupId) => {
        const open = this.library.shownTo(this.workspaces.members(groupId).map((member) => member.id));
        return this.jobShelf().skills.filter((each) => open.includes(each.name));
      },
      place: (id, conversation) => {
        const session = this.currentConversation(id, conversation);
        if (session === null) return null;
        const kind = this.store.runSession(id, session) !== null ? "run" : this.store.threadMarks(id, session).from ? "handed" : "thread";
        return { kind, session };
      },
      create: async (maker, { name, program, approvals, settings }, madeAs) => {
        // It runs where its maker runs: an agent in a container never makes one that reaches this computer.
        const made = await this.create(
          { name, harness: { id: program }, runtime: maker.runtime, toolchains: maker.toolchains, approvals, settings, groupId: maker.group!.groupId },
          { defaultInstructions: false, ownerId: maker.ownerId, made: madeAs },
        );
        return made.id;
      },
      destroy: (id) => this.destroy(id),
      update: (id, change) => void this.update(id, change),
      setMade: (id, made) => {
        this.store.updateSpec({ ...this.record(id).spec, made });
        this.changed(id);
      },
      setSkills: (id, names) => {
        for (const name of this.record(id).spec.skills.filter((each) => !names.includes(each))) this.detachSkillFrom(this.own(id), name);
        const shelf = new Set(this.jobShelf().skills.map((each) => each.name));
        for (const name of names.filter((each) => !this.record(id).spec.skills.includes(each))) {
          const holder = this.own(id);
          if (shelf.has(name)) this.library.copySkill(name, path.join(holder.skillsDir, name));
          else this.library.copyCatalogSkill(name, path.join(holder.skillsDir, name));
          holder.save({ skills: [...holder.skills, name] });
        }
        this.changed(id);
      },
      addEcosystem: async (id, ecosystem) => void (await this.addEcosystem(id, ecosystem, { skills: [] })),
      read: (id, place) => {
        const { home } = agentPaths(id, this.catervasHome);
        const problem = this.harnessFileProblem(home, path.join(home, place));
        if (problem !== null) throw new ProfileProblem(problem);
        return readAgentText(home, path.join(home, place), HARNESS_FILE_LIMIT);
      },
      write: (id, files) => {
        const { home } = agentPaths(id, this.catervasHome);
        // Every place is checked before the first file is written.
        for (const { place, text } of files) {
          const problem = this.harnessFileProblem(home, path.join(home, place)) ?? (place.endsWith(".toml") ? tomlProblem(text) : null);
          if (problem !== null) throw new ProfileProblem(problem);
        }
        try {
          for (const { place, text } of files) writeAgentFile(home, path.join(home, place), text, 0o600);
        } catch (error) {
          throw error instanceof UnsafePlace ? new ProfileProblem(error.message) : error;
        }
      },
      start: async (id) => void (await this.start(id)),
      stop: async (id) => void (await this.stopAgent(id, "catervas")),
      loops: this.loops,
      ask: async (id, session, question) =>
        (await this.askOwnerChoice(id, session, question, "other", [
          { id: "allow", label: "Yes", kind: "allow_once" },
          { id: "reject", label: "No", kind: "reject_once" },
        ])) as "allow" | "reject" | null,
      tell: (id, session, text) => {
        if (this.store.getAgent(id) && this.store.getSession(id, session)) this.tellThread(id, session, text);
      },
    };
  }

  /** Throws unless the secret is the agent's own. */
  checkAgentSecret(agentId: string, presentedSecret: string | undefined): void {
    const expected = this.vault.get(proxySecretKey(agentId));
    if (expected === undefined || !sameToken(presentedSecret, expected)) {
      throw new CatervasError(401, "This request did not come from the agent it claims to be.");
    }
  }

  // ---- what a job adds to its agent for its runs alone -------------------------

  /** The models the agent's program offers, as its last conversation said, or null while none has said. */
  modelChoices(agentId: string): { value: string; label: string }[] | null {
    const record = this.store.getAgent(agentId);
    const option = record?.options.find((each) => each.category === "model");
    if (!option || option.choices.length === 0) return null;
    return option.choices.map((choice) => ({ value: choice.value, label: choice.name || choice.value }));
  }

  /** The skills on the shelf, which a job can be given. */
  jobShelf(): { skills: { name: string; description: string }[] } {
    return {
      skills: this.library.listSkills().map(({ name, description }) => ({ name, description })),
    };
  }

  /** The folder, inside the agent's project folder, where a run's own skills are lent to it. */
  private lentSkillsDir(agentId: string, runId: string): string {
    return path.join(agentPaths(agentId, this.catervasHome).workspace, ".catervas", "job-skills", path.basename(runId));
  }

  /**
   * Copy a run's own skills into the agent's project folder, where the agent can read them whether it runs on this
   * computer or in a container, and say where each is, relative to that folder. They are taken back when the run ends.
   */
  lendJobSkills(agentId: string, runId: string, names: string[]): { name: string; path: string; description: string }[] {
    const { workspace } = agentPaths(agentId, this.catervasHome);
    const dir = this.lentSkillsDir(agentId, runId);
    const shelf = this.library.listSkills();
    const lent: { name: string; path: string; description: string }[] = [];
    for (const name of names) {
      const found = shelf.find((each) => each.name === name);
      if (!found) continue;
      try {
        this.library.lendSkill(name, workspace, path.join(dir, path.basename(name)));
      } catch {
        continue;
      }
      lent.push({ name, path: path.posix.join(".catervas", "job-skills", path.basename(runId), path.basename(name), "SKILL.md"), description: found.description });
    }
    return lent;
  }

  /** Take back the skills lent to a run. */
  takeBackJobSkills(agentId: string, runId: string): void {
    try {
      removeAgentPlace(agentPaths(agentId, this.catervasHome).workspace, this.lentSkillsDir(agentId, runId));
    } catch (error) {
      // The agent changed the folder for something else, so there is nothing of Catervas's to take back.
      if (!(error instanceof UnsafePlace)) throw error;
    }
  }

  update(id: string, input: UpdateAgentInput): AgentView {
    if (ownModelCredentialIn(input) !== null) throw new CatervasError(400, OWN_MODEL_ACCOUNT_REFUSAL);
    const record = this.record(id);
    if (input.name !== undefined && input.name !== record.spec.name) {
      const taken = this.store.listAgents().some((other) => other.spec.name === input.name);
      if (taken) throw new CatervasError(409, `An agent named "${input.name}" already exists.`);
    }
    if (input.limits !== undefined && record.spec.runtime.type !== "docker") {
      throw new CatervasError(400, "Limits can only be set for an agent that runs in a container.");
    }
    const runtime = { ...record.spec.runtime };
    if (input.limits?.cpus !== undefined) {
      if (input.limits.cpus === null) delete runtime.cpus;
      else runtime.cpus = input.limits.cpus;
    }
    if (input.limits?.memory !== undefined) {
      if (input.limits.memory === null) delete runtime.memory;
      else runtime.memory = input.limits.memory;
    }
    const spec: AgentSpec = {
      ...record.spec,
      runtime,
      ...(input.name !== undefined && { name: input.name }),
      ...(input.settings !== undefined && { settings: input.settings }),
      ...(input.toolchains !== undefined && { toolchains: input.toolchains }),
      ...(input.approvals !== undefined && { approvals: input.approvals }),
      ...(input.autostart !== undefined && { autostart: input.autostart }),
      ...(input.jobsOnly !== undefined && { jobsOnly: input.jobsOnly }),
      ...(input.makesAgents !== undefined && { makesAgents: input.makesAgents }),
      // A template saved exactly as Catervas's own is kept as Catervas's, so it follows later changes to it.
      ...(input.prTemplate !== undefined && {
        prTemplate: input.prTemplate === DEFAULT_PR_TEMPLATE ? null : input.prTemplate,
      }),
      ...(input.githubAccountId !== undefined && {
        github:
          input.githubAccountId === null
            ? null
            : { accountId: this.github.account(input.githubAccountId).id },
      }),
    };
    // A mode set here is a person's choice as much as one picked in the chat, and it is one for new threads.
    const modes = record.options.filter(isModeOption);
    if (modes.some((option) => spec.settings[option.id] !== record.spec.settings[option.id])) this.modeChosen(record);
    this.store.updateSpec(spec);
    if (takenAtStart(spec) !== takenAtStart(record.spec)) this.noteForRestart(record, { began: takenAtStart(record.spec) });
    // The name on its commits follows the account, or, with no account, the agent's own name.
    if (input.githubAccountId !== undefined || spec.name !== record.spec.name) this.writeGitIdentity(spec);
    // The workspace's page names the agent the goal is handed to.
    if (spec.group && (spec.name !== record.spec.name || spec.jobsOnly !== record.spec.jobsOnly)) this.notices.refresh(spec.group.groupId);
    // An agent that now only runs jobs is stopped, unless one of its runs is going; the run stops it when it ends.
    if (spec.jobsOnly && !record.spec.jobsOnly && this.store.getAgent(id)?.state === "running" && !this.jobs.runsFor(id)) {
      void this.stop(id).catch(() => undefined);
    }
    return this.changed(id);
  }

  /**
   * An agent that only runs jobs has no chat of its own: a person may write only in the conversation of a run that
   * is going, to answer what it asks. `sessionId` null asks about opening a new conversation.
   */
  refuseChatOfJobsOnly(agentId: string, sessionId: string | null): void {
    const record = this.record(agentId);
    if (!record.spec.jobsOnly) return;
    if (sessionId !== null && this.jobs.owns(agentId, sessionId)) return;
    throw new CatervasError(
      409,
      `${record.spec.name} only runs jobs, so it has no chat of its own. While one of its jobs runs, that run's conversation opens here so that you can answer it. To chat with it, switch off "Runs jobs only" in its settings.`,
    );
  }

  /**
   * A person is about to change the agent's mode, which is the one that new threads open in. Each thread that has none
   * of its own yet is first given the one it has now, so that a freer mode of the agent never reaches it. `record` is
   * the agent as it was before the change.
   */
  private modeChosen(record: AgentRecord): void {
    const { id } = record.spec;
    const mode = modeIn(record.options);
    const askMode = getAdapter(record.spec.harness.id)?.askMode;
    if (!mode) return;
    const agents = this.sessionSettings(record)[mode.id] ?? (askMode?.option === mode.id ? askMode.value : undefined);
    // Threads from before each kept its mode: what the harness moved them to stands only in the history.
    const left = new Map<string | null, string>();
    for (const { sessionId, ts, event } of this.store.recentEventsOfType(id, "options.update", 200)) {
      const to = event.type === "options.update" ? modeIn(event.options)?.value : undefined;
      if (to && ts > (record.modeChosenAt ?? 0) && !left.has(sessionId)) left.set(sessionId, to);
    }
    const kept = this.store.allSessionChoices(id);
    for (const session of this.store.listSessions(id)) {
      const now = left.get(session.id) ?? agents;
      if (now !== undefined && kept.get(session.id)?.[mode.id] === undefined) this.store.setSessionChoice(id, session.id, mode.id, now);
    }
    this.store.setModeChosenAt(id, Date.now());
  }

  /** The running agents, by id, with a changed skill that waits: the memory of `skillsLaterKey`, which is read at each event. */
  private readonly skillsLater = new Set<string>();

  private setSkillsLater(id: string, later: boolean): void {
    if (later) this.skillsLater.add(id);
    else this.skillsLater.delete(id);
    if ((this.store.hostSetting(skillsLaterKey(id)) === "yes") !== later) this.store.setHostSetting(skillsLaterKey(id), later ? "yes" : "");
  }

  /**
   * The skills that an agent can use changed. A stopped agent gets them at its next start. A running one gets them now,
   * where its program reads them while it runs, and otherwise the change waits for a restart, as it does when the copying fails.
   */
  private skillsChanged(id: string): void {
    const record = this.store.getAgent(id);
    if (!record) return;
    const adapter = getAdapter(record.spec.harness.id);
    if (!adapter?.skillsDir || !adapter.readsNewSkills) return this.waitForRestart(id);
    // This start possibly copied the skills before the change, so they are looked at again when it ends.
    if (record.state === "starting") return this.setSkillsLater(id, true);
    if (record.state !== "running") return;
    const paths = agentPaths(id, this.catervasHome);
    try {
      const came = syncSkillsLive(this.uses(record.spec).skills, adapter.skillsDir(paths), paths.home, path.join(paths.kept, "skills.json"), !this.isQuiet(id));
      this.setSkillsLater(id, came === "later");
      if (came === "refused") this.waitForRestart(id);
    } catch (error) {
      console.error(`Could not give ${record.spec.name} a changed skill while it runs: ${(error as Error).message}`);
      this.setSkillsLater(id, false);
      this.waitForRestart(id);
    }
  }

  /** A change of a running agent that it takes only at its next start. Kept until then, so that every page can say so. */
  waitForRestart(id: string): void {
    const record = this.store.getAgent(id);
    if (!record) return;
    this.noteForRestart(record, { other: true });
    this.changed(id);
  }

  /** Note a change that a run takes only at the next start. `began` counts only at the first change of a choice in this run. */
  private noteForRestart(record: AgentRecord, change: Pick<RestartNote, "began" | "other" | "closed">): void {
    if (record.state !== "running" && record.state !== "starting") return;
    const { closed: _closed, ...before } = this.restartNote(record) ?? { epoch: record.epoch };
    this.store.setHostSetting(restartWaitingKey(record.spec.id), JSON.stringify({ ...change, ...before } satisfies RestartNote));
  }

  /** What waits for the next start of the agent's current run. */
  private restartNote({ spec, epoch }: AgentRecord): RestartNote | null {
    const kept = JSON.parse(this.store.hostSetting(restartWaitingKey(spec.id)) || "null") as RestartNote | number | null;
    const note = typeof kept === "number" ? { epoch: kept, other: true as const } : kept;
    return note?.epoch === epoch ? note : null;
  }

  /** The person closes the notice that changes wait. The changes stay, and the next one that waits says so again. */
  closeRestartNotice(id: string): AgentView {
    const note = this.restartNote(this.record(id));
    if (!note) return this.get(id);
    const { other: _other, ...rest } = note;
    this.store.setHostSetting(restartWaitingKey(id), JSON.stringify({ ...rest, closed: true } satisfies RestartNote));
    return this.changed(id);
  }

  /** Whether a running agent has a change that waits for its next start, and whether Catervas starts it again itself. */
  restartWaiting(record: AgentRecord, idle: boolean): { itself: boolean } | undefined {
    const { spec, state } = record;
    if (state !== "running") return undefined;
    // A quiet agent is started again a moment later, which nobody has to read about.
    if (this.restartWhenIdle.has(spec.id) || (!idle && this.accountRestarts.has(spec.id))) return { itself: true };
    const note = this.restartNote(record);
    if (!note || note.closed) return undefined;
    // A choice that is back to what the run began with waits for nothing.
    return note.other || (note.began !== undefined && note.began !== takenAtStart(spec)) ? { itself: false } : undefined;
  }

  /**
   * Every agent that a person made can make agents, unless the person switches that off (owner, 30 December 2026). It was
   * off for each agent before, so it is switched on once. An agent that another agent made stays without it. One that
   * runs now gets the tools at its next start, and no notice asks for a restart that the person did not cause.
   */
  private letAgentsMakeAgents(): void {
    if (this.store.hostSetting(AGENTS_MAKE_AGENTS_KEY)) return;
    for (const record of this.store.listAgents()) {
      const { spec } = record;
      if (spec.made || spec.makesAgents) continue;
      const waits = this.restartNote(record);
      this.noteForRestart(record, { began: takenAtStart(spec), ...(!waits && { closed: true }) });
      this.store.updateSpec({ ...spec, makesAgents: true });
    }
    this.store.setHostSetting(AGENTS_MAKE_AGENTS_KEY, "1");
  }

  /**
   * The most recent change of mode the harness made by itself, in one
   * conversation or in any, if no person has picked a mode since.
   */
  private modeLeftByHarness(agentId: string, sessionId?: string): HarnessOption[] | null {
    const chosenAt = this.store.getAgent(agentId)?.modeChosenAt ?? 0;
    const latest = this.store
      .recentEventsOfType(agentId, "options.update", 200)
      .find((stored) => sessionId === undefined || stored.sessionId === sessionId);
    if (!latest || latest.event.type !== "options.update" || latest.ts <= chosenAt) return null;
    return latest.event.options;
  }

  /**
   * Change one of the harness's options for the agent. It becomes the agent's
   * choice for new conversations. A model, an effort and a mode reach no thread
   * that is there already: each keeps its own (owner, 19 and 29 December 2026),
   * and a thread changes it with `setSessionOption`. Any other option is also
   * applied at once to every conversation open in the agent's current run.
   */
  async setOption(id: string, optionId: string, value: string): Promise<AgentView> {
    const record = this.record(id);
    const option = record.options.find((each) => each.id === optionId);
    if (!option || !option.choices.some((choice) => choice.value === value)) {
      throw new CatervasError(400, "That choice is not one this agent's program offers.");
    }
    if (isModeOption(option)) this.modeChosen(record);
    this.store.updateSpec({ ...record.spec, settings: { ...record.spec.settings, [optionId]: value } });
    if (isThreadOption(option)) {
      // What the agent shows for a new conversation follows the new choice at once.
      this.store.setOptions(id, record.options.map((each) => (each.id === optionId ? { ...each, value } : each)));
      return this.changed(id);
    }
    const live = this.live.get(id);
    if (record.state === "running" && live?.client) {
      for (const [sessionId, thread] of [...live.sessions]) {
        // A thread at rest is not open in the program. It gets the choice when its next message opens it.
        if (thread !== null) await this.goingToRest.get(`${id}/${thread}`);
        if (thread !== null && this.store.getSession(id, thread)?.epoch === -record.epoch) continue;
        try {
          const reply = (await live.client.request("session.setOption", {
            sessionId,
            configId: optionId,
            value,
          })) as { options?: HarnessOption[] };
          // Another choice can depend on this one: the effort levels on offer follow the model.
          if (Array.isArray(reply.options) && reply.options.length > 0) this.store.setOptions(id, reply.options);
        } catch (error) {
          throw new CatervasError(
            502,
            `The agent program did not accept the new ${option.name.toLowerCase()}: ${(error as Error).message}`,
          );
        }
      }
    }
    return this.changed(id);
  }

  private readonly checkingModel = new Set<string>();

  private holdModel(agentId: string, sessionId: string, reported?: string): void {
    this.store.setSessionChoice(agentId, sessionId, MODEL_CHECK, reported ? "reported:" + reported : UNKNOWN);
    this.changed(agentId);
  }

  private requireModel(record: AgentRecord, sessionId: string) {
    const id = record.spec.id;
    const choices = this.store.sessionChoices(id, sessionId);
    const option = this.live.get(id)?.threadOptions.get(sessionId)?.find(isModelOption) ?? record.options.find(isModelOption);
    // A thread from before the check has nothing to check where its program offers no model.
    if (!choices[MODEL_CHECK] && !option) return;
    const pause = modelPause(choices, option);
    if (pause) {
      const reason = pause.reported ? `The program reported ${pause.reported}.` : "The program did not confirm the model.";
      throw new CatervasError(412, `Message paused. ${reason} Choose a model before you continue.`);
    }
    const configId = option?.id ?? "model";
    const value = choices[configId];
    if (value) return { configId, value };
    if (choices[MODEL_CHECK]) throw new CatervasError(412, "Choose a model for this thread.");
  }

  /** Whether a thread goes on only after the person chooses its model. */
  private modelMustBeChosen(agentId: string, sessionId: string): boolean {
    try {
      this.requireModel(this.record(agentId), sessionId);
      return false;
    } catch {
      return true;
    }
  }

  /** Ask the program again. Its earlier menu is not proof of the selection for this message. */
  private async checkModel(record: AgentRecord, session: SessionRecord): Promise<void> {
    const { id, agentId } = session;
    const choice = this.requireModel(record, id);
    if (!choice) return;
    if (this.checkingModel.has(id)) throw new CatervasError(STILL_WORKING_STATUS, "Wait for the model check to finish.");
    if (record.epoch !== session.epoch || this.record(agentId).epoch !== session.epoch) {
      throw new CatervasError(412, "The thread changed. Send the message again.");
    }
    const offered = this.live.get(agentId)?.threadOptions.get(id)?.find(isModelOption);
    if (offered && !offered.choices.some(item => item.value === choice.value)) {
      this.holdModel(agentId, id, offered.value);
      throw new CatervasError(412, "The program no longer offers this model. Choose a model to continue.");
    }
    this.checkingModel.add(id);
    try {
      await this.giveThreadOption(record, session, choice.configId, choice.value, true);
      const current = this.requireModel(this.record(agentId), id);
      if (current?.value !== choice.value || this.record(agentId).epoch !== session.epoch) {
        throw new CatervasError(412, "The thread changed. Send the message again.");
      }
      // The program confirmed the saved model of a thread from before the check, so the thread is watched from now on.
      if (!this.store.sessionChoices(agentId, id)[MODEL_CHECK]) this.store.setSessionChoice(agentId, id, MODEL_CHECK, READY);
    } finally {
      this.checkingModel.delete(id);
    }
  }

  /**
   * Before each message: the thread is in the mode that holds for it, or in a stricter one. A program that stays in a
   * freer mode gets no message, because it would do without a question what the person wants to be asked about.
   */
  private async checkMode({ agentId, id, harnessSessionId }: SessionRecord): Promise<void> {
    const record = this.record(agentId);
    const reported = modeIn(this.liveState(agentId).threadOptions.get(id));
    const known = reported ?? modeIn(record.options);
    if (!known) return;
    const own = this.threadSettings(record, id)[known.id];
    const wanted = own ?? this.sessionSettings(record, this.store.getSession(agentId, id) ?? undefined)[known.id];
    if (wanted === undefined || reported?.value === wanted) return;
    // The mode that asks is Catervas's own word for every thread. A program without one of that name asks in its own way.
    if (own === undefined && record.spec.settings[known.id] === undefined && !known.choices.some((choice) => choice.value === wanted)) return;
    const now = (await this.giveMode(record, id, harnessSessionId, known.id, wanted)) ?? reported?.value;
    if (now === wanted) return;
    if (now !== undefined && isNoFreer(getAdapter(record.spec.harness.id)?.askMode, wanted, now)) {
      // A model can have fewer modes. The thread then shows the stricter one that it is in.
      if (own !== undefined) this.store.setSessionChoice(agentId, id, known.id, now);
      return;
    }
    const stays = now === undefined ? "did not say which mode it is in" : `stays in the mode “${modeName(known, now)}”`;
    throw new ModeNotTaken(`Message paused. The mode of this thread is “${modeName(known, wanted)}”, but the program of ${record.spec.name} ${stays}. Choose a mode before you continue.`);
  }

  /** Give a mode to a thread that is open, and answer the one that the program then says it is in. */
  private async giveMode(record: AgentRecord, sessionId: string, harnessSessionId: string, configId: string, value: string): Promise<string | undefined> {
    const reply = (await this.client(record.spec.id)
      .request("session.setOption", { sessionId: harnessSessionId, configId, value })
      .catch(() => null)) as { options?: HarnessOption[] } | null;
    this.noteThreadChoices(record, sessionId, reply?.options);
    return modeIn(reply?.options)?.value;
  }

  /**
   * Change the mode of one thread alone. It reaches an open thread at once, also in the middle of a reply, because a
   * person who wants to be asked does not want to wait for the end of the work. When the program does not take it, a
   * stricter one is kept all the same, and `checkMode` holds the next message back until the thread is in it.
   */
  private async setThreadMode(agentId: string, sessionId: string, option: HarnessOption, value: string): Promise<SessionView> {
    this.modeChanges.set(sessionId, (this.modeChanges.get(sessionId) ?? 0) + 1);
    try {
      return await this.changeThreadMode(agentId, sessionId, option, value);
    } finally {
      const left = this.modeChanges.get(sessionId)! - 1;
      if (left > 0) this.modeChanges.set(sessionId, left);
      else {
        this.modeChanges.delete(sessionId);
        // A message that waited for the mode can go.
        this.waitingMessages.retry(agentId, sessionId);
      }
    }
  }

  /** How many changes of its mode are on their way to each thread. A waiting message goes after them. */
  private readonly modeChanges = new Map<string, number>();

  private async changeThreadMode(agentId: string, sessionId: string, option: HarnessOption, value: string): Promise<SessionView> {
    const key = `${agentId}/${sessionId}`;
    // A thread that opens or closes at this moment was given its mode already, so the new one comes after that.
    await this.reaching.get(agentId)?.catch(() => undefined);
    await this.resuming.get(key)?.catch(() => undefined);
    await this.goingToRest.get(key);
    const record = this.record(agentId);
    const session = this.store.getSession(agentId, sessionId);
    if (!session) throw new CatervasError(404, "There is no conversation with that id.");
    if (record.state === "running" && this.live.get(agentId)?.client && session.epoch === record.epoch) {
      const before = modeIn(this.liveState(agentId).threadOptions.get(sessionId))?.value ?? this.sessionSettings(record, session)[option.id];
      const now = (await this.giveMode(record, sessionId, session.harnessSessionId, option.id, value)) ?? before;
      if (now !== value) {
        if (now !== undefined && isNoFreer(getAdapter(record.spec.harness.id)?.askMode, now, value)) this.store.setSessionChoice(agentId, sessionId, option.id, value);
        this.changed(agentId);
        throw new CatervasError(409, `The program of ${record.spec.name} did not take the mode “${modeName(option, value)}”${now === undefined ? "" : ` and stays in “${modeName(option, now)}”`}. Choose a mode again before your next message.`);
      }
    }
    this.store.setSessionChoice(agentId, sessionId, option.id, value);
    this.changed(agentId);
    return this.views.sessionView(this.record(agentId), session);
  }

  /** The harness moved a thread to another mode by itself, such as out of plan mode once the person approved its plan. */
  private noteModeOfHarness(record: AgentRecord, sessionId: string, options: readonly HarnessOption[]): void {
    const mode = modeIn(options);
    // While a thread is picked up, its program goes from a mode of its own to the thread's.
    if (!mode?.value || this.resuming.has(`${record.spec.id}/${sessionId}`)) return;
    const before = modeIn(this.live.get(record.spec.id)?.threadOptions.get(sessionId))?.value
      ?? this.threadSettings(record, sessionId)[mode.id]
      ?? this.sessionSettings(record)[mode.id];
    // A list that comes for another reason holds the mode too, and is no change of it.
    if (before !== undefined && before !== mode.value) this.store.setSessionChoice(record.spec.id, sessionId, mode.id, mode.value);
  }

  /**
   * Change the model or the effort of one thread alone (owner, 19 December 2026: one thread on Opus while another
   * runs on Sonnet). The choice is kept with the thread, so that it opens on it again after a restart, and an open
   * thread gets it at once. No other thread changes and nothing restarts. A thread whose reply is still being written
   * is refused, so that the reply is not cut.
   */
  async setSessionOption(agentId: string, sessionId: string, optionId: string, value: string): Promise<SessionView> {
    const record = this.record(agentId);
    const session = this.store.getSession(agentId, sessionId);
    if (!session) throw new CatervasError(404, "There is no conversation with that id.");
    // An open thread offers what its own model offers, such as an effort level the agent's model has not.
    // One at rest shows the same choices as an open one.
    const offered = (Math.abs(session.epoch) === record.epoch && this.live.get(agentId)?.threadOptions.get(sessionId)) || record.options;
    const option = offered.find((each) => each.id === optionId);
    if (!option || !isThreadOption(option) || !option.choices.some((choice) => choice.value === value)) {
      throw new CatervasError(400, "That choice is not a mode, a model or an effort this agent's program offers.");
    }
    if (isModeOption(option)) {
      const view = await this.setThreadMode(agentId, sessionId, option, value);
      // New threads open in it too, so that nobody chooses it again in each one. A plan is for one piece of work. The
      // threads that are there already keep theirs.
      const again = value !== "plan" && !this.questions.view().modePerThread && this.record(agentId).options.some((each) => each.id === optionId && each.choices.some((choice) => choice.value === value));
      if (again) await this.setOption(agentId, optionId, value);
      return view;
    }
    this.refuseWhileWriting(record, sessionId);
    if (this.checkingModel.has(sessionId)) throw new CatervasError(412, "Wait for the model check to finish.");
    const model = isModelOption(option);
    if (model) this.checkingModel.add(sessionId);
    try {
      await this.giveThreadOption(record, session, optionId, value, model);
    } finally {
      if (model) this.checkingModel.delete(sessionId);
    }
    this.store.setSessionChoice(agentId, sessionId, optionId, value);
    if (model) this.store.setSessionChoice(agentId, sessionId, MODEL_CHECK, READY);
    this.changed(agentId);
    // A message that waited for a model can go.
    this.waitingMessages.look(agentId, sessionId);
    return this.views.sessionView(this.record(agentId), session);
  }

  /** Refuse a change to a thread while its reply is still being written. */
  private refuseWhileWriting(record: AgentRecord, sessionId: string): void {
    if (record.state === "running" && this.live.get(record.spec.id)?.busy.has(sessionId)) {
      throw new CatervasError(409, `${record.spec.name} is still writing a reply in this thread. Choose again when it has finished.`);
    }
  }

  /**
   * Give one harness option to a thread that is open in the agent's current run. A thread that is not open gets it
   * when it is picked up again (`sessionSettings`).
   */
  private async giveThreadOption(record: AgentRecord, session: SessionRecord, configId: string, value: string, verify = false): Promise<void> {
    const live = this.live.get(record.spec.id);
    if (record.state !== "running" || !live?.client || session.epoch !== record.epoch) return;
    let reply: { options?: HarnessOption[] };
    try {
      reply = (await live.client.request("session.setOption", { sessionId: session.harnessSessionId, configId, value })) as { options?: HarnessOption[] };
    } catch (error) {
      if (verify) this.holdModel(record.spec.id, session.id);
      throw new CatervasError(502, `The agent program did not accept the change for this thread: ${(error as Error).message}`);
    }
    if (verify) {
      const reported = reply?.options?.find(option => option.id === configId)?.value;
      if (reported !== value) {
        this.holdModel(record.spec.id, session.id, reported);
        throw new CatervasError(412, `The program did not confirm ${value}. Choose a model to continue.`);
      }
    }
    this.noteThreadChoices(record, session.id, reply.options);
  }

  /**
   * Keep the model and the effort that a thread runs on, as its harness reports them, so that each thread shows and
   * keeps its own. A mode is not kept here: it can be one that nobody chose, and would then hold against a later
   * choice for the agent. The model that a program reports while it runs on a key of the Model center is not kept, because the
   * same name possibly means nothing on another key.
   */
  private noteThreadChoices(record: AgentRecord, sessionId: string, options: readonly HarnessOption[] | undefined): void {
    if (!Array.isArray(options) || options.length === 0) return;
    this.liveState(record.spec.id).threadOptions.set(sessionId, [...options]);
    const saved = this.store.sessionChoices(record.spec.id, sessionId);
    for (const option of options) {
      if (!isThreadOption(option) || isModeOption(option) || typeof option.value !== "string" || option.value === "") continue;
      if (isModelOption(option) && (saved[MODEL_CHECK] || this.modelInUse.has(record.spec.id) ||
        ["claude-code", "codex"].includes(record.spec.harness.id))) continue;
      this.store.setSessionChoice(record.spec.id, sessionId, option.id, option.value);
    }
  }

  /**
   * The harness options a thread's own choices add when it is picked up again. The notes that Catervas keeps beside
   * them are left out: the model check, and `catervas.model` of a thread from before 28 December 2026.
   */
  private threadSettings(record: AgentRecord, sessionId: string): Record<string, string> {
    return Object.fromEntries(Object.entries(this.store.sessionChoices(record.spec.id, sessionId)).filter(([optionId]) => !optionId.startsWith("catervas.")));
  }

  start(id: string): Promise<AgentView> {
    return this.startOnSource(id);
  }

  /**
   * Claude Code's setting that keeps the instructions in the folders above the agent's own away from it. In a
   * container there is nothing above them.
   */
  private withoutInstructionsAbove(spec: AgentSpec): { claudeMdExcludes?: string[] } {
    if (spec.runtime.type !== "local") return {};
    const { workspace } = agentPaths(spec.id, this.catervasHome);
    let real = workspace;
    try {
      real = fs.realpathSync(workspace);
    } catch {
      // The start makes the folder when it is not there.
    }
    return { claudeMdExcludes: [...new Set([workspace, real].flatMap(instructionsAbove))] };
  }

  /** A fingerprint of the connections that an agent gets at a start, to tell whether a later choice changed them. It holds no secret. */
  private connectionsOf(spec: AgentSpec, planId: string | null, version: string | null): string {
    const all = [
      this.mcpServers(spec),
      this.offersClaudeConnectors(spec) ? this.claudeConnectors.launch(spec.id) : null,
      this.offersChatGptConnectors(spec) ? this.chatgptConnectors.overrides(spec.id, planId, version) : null,
    ];
    return createHash("sha256").update(JSON.stringify(all)).digest("hex");
  }

  /**
   * What each conversation of an agent is given when it opens or is picked up again. The start of the agent and a
   * change while it runs (`applyLive`) both take it from here, so that the two cannot differ. The hash holds no secret.
   */
  private liveConfigOf(spec: AgentSpec, note = this.briefingFor(spec, this.runtime(spec).view(spec))): LiveConfig {
    const claude = this.offersClaudeConnectors(spec) ? this.claudeConnectors.launch(spec.id) : null;
    const env = this.keysForOpening(spec);
    const config = {
      mcpServers: this.mcpServers(spec),
      ...(getAdapter(spec.harness.id)?.briefing === "session" && { systemPrompt: note }),
      ...((claude || env) && {
        programSettings: { ...claude?.settings, ...(claude && this.withoutInstructionsAbove(spec)), ...(env && { env }) },
        programServers: claude?.servers ?? {},
      }),
    };
    return { ...config, hash: createHash("sha256").update(JSON.stringify(config)).digest("hex") };
  }

  /**
   * What the agent's program reads only when it starts, among the things that a change of connectors can alter: the
   * switches for the connectors and plugins of a ChatGPT account, which Codex gets on its command line.
   */
  private startBoundOf(spec: AgentSpec, planId: string | null, version: string | null): string {
    return this.offersChatGptConnectors(spec) ? JSON.stringify(this.chatgptConnectors.overrides(spec.id, planId, version)) : "";
  }

  /** Whether a running agent can take the change as it runs: nothing that its program reads only at its start differs. */
  private takesLive(spec: AgentSpec): boolean {
    // Connectors of an account work only while the agent thinks with that account, and its program is given the
    // account when it starts.
    const needed = this.neededClaudeSource(spec) ?? this.neededChatGptSource(spec);
    if (needed !== undefined && this.modelInUse.get(spec.id)?.sourceId !== needed) return false;
    let started: { version?: unknown; planId?: unknown; bound?: unknown } = {};
    try {
      started = JSON.parse(this.store.hostSetting(startBoundKey(spec.id)) || "{}") as typeof started;
    } catch {
      // Not written by this Catervas.
    }
    // An agent that an older Catervas started has no such note, and only matters where something binds at the start.
    if (typeof started.bound !== "string") return !this.offersChatGptConnectors(spec);
    const text = (value: unknown) => (typeof value === "string" ? value : null);
    return started.bound === this.startBoundOf(spec, text(started.planId), text(started.version));
  }

  /** Changes that are on their way to an agent's runner. A thread that opens or gets a message waits for them. */
  private readonly liveChanges = new Map<string, Promise<void>>();

  /**
   * Give a running agent what changed in the things its conversations open with, such as its connectors, without a
   * new start of its program (owner, 30 December 2026). The runner takes the new values, and a conversation that opens
   * from then on gets them. Each open thread that holds older ones goes to rest once nothing goes on in it, and its
   * next message picks it up with the new ones. No turn is cut, and a command left running goes on. Where the program
   * reads the change only when it starts, or the runner is from before this request, the agent is restarted once it
   * is quiet, as before.
   */
  private applyLive(id: string, what: string[]): Promise<void> {
    const before = this.liveChanges.get(id);
    // A change that waits behind this one is still owed when this one is given.
    const work: Promise<void> = (before ?? Promise.resolve()).catch(() => undefined).then(() => this.applyLiveNow(id, what, () => this.liveChanges.get(id) === work)).finally(() => {
      if (this.liveChanges.get(id) === work) this.liveChanges.delete(id);
    });
    this.liveChanges.set(id, work);
    return work;
  }

  private async applyLiveNow(id: string, what: string[], last: () => boolean): Promise<void> {
    // Catervas stops. What it wrote down of the change stays, and its next start gives the change.
    if (this.detaching) return;
    // A restart that waits for the end of the agent's work, or goes on now, has the change too. It stays owed.
    if (this.restartWhenIdle.has(id) || this.connectionRestarts.has(id)) return this.restartToConnect(id, what);
    const from = this.moveToNeededSource(id);
    let given: Awaited<ReturnType<AgentManager["configure"]>>;
    try {
      given = await this.configure(id, false);
    } finally {
      if (from !== undefined) this.modelMovingFrom.delete(id);
    }
    if (from !== undefined && given === "cannot") {
      // The program keeps the key that it has until its new start, which chooses the source again.
      if (from) this.rememberModelInUse(id, from);
      else this.forgetModelInUse(id);
    }
    if (given === "cannot") return this.restartToConnect(id, what);
    // The agent was stopped or started again meanwhile: that start has the change.
    if (given === "gone") return;
    if (from !== undefined) {
      this.holdKeys(id, from);
      this.emitModelCenter(id);
    }
    // A restart that was asked for meanwhile is not touched: it waits for the end of the agent's work.
    if (last()) this.changeGiven(id);
    this.changed(id);
    this.restStale(id);
  }

  /**
   * Give the runner of an agent the configuration of now. "cannot" when the agent's program must start again for it,
   * and "gone" when the agent was stopped or started again meanwhile. A move to another model key (`modelMove`) does
   * not ask `takesLive`: what binds at a start there is checked by `moveModelLive`.
   */
  private async configure(id: string, modelMove: boolean): Promise<"given" | "cannot" | "gone"> {
    const record = this.store.getAgent(id);
    const live = this.live.get(id);
    // A thread takes the change by a rest and a pick-up, so the program must know both.
    const can = record?.state === "running" && live?.client && live.canRest && live.canResume && (modelMove || this.takesLive(record.spec));
    if (!record || !live?.client || !can) return "cannot";
    const answer = (await live.client.request("connection.configure", this.liveConfigOf(record.spec)).catch(() => null)) as { stale?: unknown } | null;
    if (this.live.get(id) !== live || this.detaching) return "gone";
    // A runner from before this request answers it with nothing.
    if (!Array.isArray(answer?.stale)) return "cannot";
    live.stale = new Set(answer.stale.filter((each): each is string => typeof each === "string"));
    for (const held of live.keyOf.keys()) if (!live.stale.has(held)) live.keyOf.delete(held);
    return "given";
  }

  /**
   * Give a running agent the key that it moved to, in line with the other changes on their way. False when its
   * program must start again for it. The caller then starts it again at once, because the message that was refused
   * goes again right after, and must not go with the key before.
   */
  private giveLive(id: string, from: ModelInUse | null): Promise<boolean> {
    const before = this.liveChanges.get(id);
    let given = false;
    const work: Promise<void> = (before ?? Promise.resolve())
      .catch(() => undefined)
      .then(async () => {
        if (this.detaching) return;
        const answer = await this.configure(id, true);
        given = answer !== "cannot";
        if (!given) return;
        if (answer === "given") this.holdKeys(id, from);
        if (this.liveChanges.get(id) === work) this.changeGiven(id);
        this.restStale(id);
      })
      .finally(() => {
        if (this.liveChanges.get(id) === work) this.liveChanges.delete(id);
      });
    this.liveChanges.set(id, work);
    return work.then(() => given);
  }

  /** Each conversation that was open at a move still holds the key that it was opened with, until it rests. */
  private holdKeys(id: string, from: ModelInUse | null): void {
    const live = this.live.get(id);
    if (live) for (const held of live.stale) if (!live.keyOf.has(held)) live.keyOf.set(held, from);
  }

  /**
   * Whether a thread still holds the model key from before a move and cannot take the key of now, because a command
   * of it still runs and a rest would end that command.
   */
  private async keepsOlderKey(agentId: string, sessionId: string): Promise<boolean> {
    await this.goingToRest.get(`${agentId}/${sessionId}`)?.catch(() => undefined);
    if (this.heldKey(agentId, sessionId) === undefined) return false;
    await this.restThread(agentId, sessionId, false);
    return this.heldKey(agentId, sessionId) !== undefined;
  }

  /**
   * The key that a thread's open conversation was opened with, when the agent moved to another one since and the
   * thread did not take it yet. Null for a conversation that was opened with no key. Undefined when the thread
   * thinks with the key in use. A thread that is only stale for another change, such as a connector, is not held.
   */
  private heldKey(agentId: string, sessionId: string | null): ModelInUse | null | undefined {
    const live = this.live.get(agentId);
    const record = this.store.getAgent(agentId);
    const session = sessionId === null ? null : this.store.getSession(agentId, sessionId);
    // A thread on its way to rest has the minus of the run's number, and its conversation is still open with the key
    // that it held: a refusal of a turn that the program began itself can arrive before the program answers the rest.
    // Once it rests, it is no longer in `stale`.
    if (!live || !record || !session || Math.abs(session.epoch) !== record.epoch || !live.stale.has(session.harnessSessionId)) return undefined;
    return live.keyOf.get(session.harnessSessionId);
  }

  /**
   * A change that came while the agent started, and that this start did not read. The agent runs now, so it takes the
   * change as it runs. The change is written down as one to look at, no longer as a restart that waits.
   */
  private applyLate(id: string, changed: string[]): void {
    this.restartWhenIdle.delete(id);
    // A restart that begins in a moment keeps its own note.
    if (!this.accountRestarts.has(id)) this.store.setHostSetting(accountRestartKey(id), JSON.stringify(changed));
    void this.applyLive(id, changed).catch(() => undefined);
  }

  /** Let each thread rest that holds an older configuration and in which nothing goes on. See `applyLive`. */
  private restStale(id: string): void {
    const live = this.live.get(id);
    const record = this.store.getAgent(id);
    if (!live || live.stale.size === 0 || !record || record.state !== "running" || this.detaching) return;
    for (const harnessSessionId of live.stale) {
      // One that is not found is at rest already, was deleted, or is still on its way into the list of threads.
      const session = this.store.findSessionByHarnessId(id, record.epoch, harnessSessionId);
      if (session && !live.busy.has(session.id)) void this.restThread(id, session.id, false);
    }
  }

  /**
   * Before a message: a thread that still holds an older configuration takes the new one first, where nothing is lost
   * by that. One with a command left running keeps its conversation, and the message goes to it as it is.
   */
  private async freshen(agentId: string, sessionId: string): Promise<void> {
    const live = this.live.get(agentId);
    if (!live || live.stale.size === 0) return;
    const record = this.record(agentId);
    const session = this.store.getSession(agentId, sessionId);
    if (!session || session.epoch !== record.epoch || !live.stale.has(session.harnessSessionId) || live.busy.has(sessionId)) return;
    if (this.store.hasUserMessage(agentId, sessionId)) await this.restThread(agentId, sessionId, false, true);
    // A command to the program, such as /code-review, can leave work in its conversation that Catervas does not see.
    // Such a thread keeps its conversation, and takes the change after its first message that is no command.
    else if (!this.store.hasAnyUserMessage(agentId, sessionId)) await this.reopenEmpty(record, session, live);
  }

  /**
   * A thread in which nobody wrote yet has nothing to pick up: the program keeps no record of such a conversation. It
   * gets a new conversation in place of the old one, which has the configuration of now.
   */
  private async reopenEmpty(record: AgentRecord, session: SessionRecord, live: Live): Promise<void> {
    const agentId = record.spec.id;
    const client = this.client(agentId);
    let opened: { sessionId: string; options?: HarnessOption[]; stale?: boolean };
    try {
      opened = await this.threadRest.open(() => client.request("session.new", { settings: this.sessionSettings(record, session), conversation: session.id }));
    } catch {
      // The thread keeps the conversation that it has.
      return;
    }
    if (this.live.get(agentId) !== live) return;
    const old = session.harnessSessionId;
    const now = this.store.getSession(agentId, session.id);
    if (now?.harnessSessionId !== old || now.epoch !== session.epoch) {
      // The thread was deleted meanwhile, or picked up by another message. The new conversation belongs to no thread.
      live.deleted.add(opened.sessionId);
      if (live.canRest) void client.request("session.rest", { sessionId: opened.sessionId }, REST_TIMEOUT_MS).catch(() => undefined);
      return;
    }
    // What the program still says in the old one belongs to no thread.
    live.deleted.add(old);
    live.stale.delete(old);
    live.keyOf.delete(old);
    live.sessions.delete(old);
    live.sessions.set(opened.sessionId, session.id);
    if (opened.stale === true) live.stale.add(opened.sessionId);
    this.store.setSessionHarnessId(agentId, session.id, opened.sessionId);
    this.noteThreadChoices(record, session.id, opened.options);
    if (live.canRest) void client.request("session.rest", { sessionId: old }, REST_TIMEOUT_MS).catch(() => undefined);
  }

  private startOnSource(id: string, preferSource?: string): Promise<AgentView> {
    return this.locked(id, async () => {
      const record = this.record(id);
      // A person can stop an agent while an automatic source change waits for the agent lock.
      if (preferSource !== undefined && record.stoppedBy === "person") return this.get(id);
      let { spec } = record;
      const runtime = this.runtime(spec);
      if (record.state === "running" && this.live.get(id)?.client) return this.get(id);
      if (spec.ports === null) {
        // An agent made before port ranges existed is given one now.
        spec = { ...spec, ports: await this.allocatePorts(spec.runtime.type) };
        this.store.updateSpec(spec);
      }

      const { adapter, detected } = await this.usable(spec.harness.id, spec.runtime.type);
      if (adapter.id === "gemini") {
        if (!this.modelCenterSource(spec, adapter, true, preferSource)) {
          throw new CatervasError(409, "Add a Gemini API key in this agent’s Model center before you start Gemini.");
        }
        const settings = this.harnessFiles(id).find(file => file.id === "settings")?.content;
        let provider: unknown;
        try {
          provider = JSON.parse(settings || "{}").modelProvider;
        } catch {
          throw new CatervasError(409, "Check the JSON in Gemini settings.");
        }
        if (settings == null || (provider !== undefined && provider !== "gemini")) {
          throw new CatervasError(409, "Set modelProvider to gemini in the agent’s settings.");
        }
        if (!await answersYes(detected.path, ["acp", "--help"], { home: agentPaths(id, this.catervasHome).home, env: this.host.env })) {
          throw new CatervasError(409, "Update Antigravity CLI to a version that supports ACP.");
        }
      }
      this.setState(id, "starting");
      try {
        await runtime.prepare(spec);
        this.collectLeftovers(record);
        const epoch = this.store.bumpEpoch(id);
        this.live.delete(id);
        this.ownAddress.delete(id);
        const paths = agentPaths(id, this.catervasHome);
        const view = runtime.view(spec);
        const launch = await adapter.materialize({
          agent: spec,
          paths,
          catervasHome: this.catervasHome,
          detected,
          // In a container the harness sees its home and its own program elsewhere.
          ...(spec.runtime.type === "docker" && {
            target: { ...view, bin: adapter.docker?.bin ?? detected.path },
          }),
        });
        this.setSkillsLater(id, false);
        if (adapter.skillsDir) syncSkills(this.uses(spec).skills, adapter.skillsDir(paths), paths.home, path.join(paths.kept, "skills.json"));
        this.writeGitIdentity(spec);
        keepAttachmentsOutOfGit(paths.workspace);
        this.updateDefaultInstructions(spec.id);
        const note = this.briefingFor(spec, view);
        if (adapter.briefing !== "session") this.writeBriefing(spec.id, note);
        this.writeContext(spec);
        launch.env = { ...launch.env, ...this.agentEnv(spec) };
        // Every model access is the workspace's (owner, 13 December 2026): an agent has no key, saved account or
        // sign-in of its own, and thinks only with its workspace's Model center.
        if (adapter.id === "codex" && spec.runtime.type === "local") codexPlan(view.home, null);
        // When every source it can use rests at its limit, it starts on the one whose rest ends first rather than
        // with no key at all (owner's fault of 19 December 2026).
        const fromCenter = this.modelCenterSource(spec, adapter, true, preferSource);
        if (adapter.id === "gemini" && !fromCenter) {
          throw new CatervasError(409, "Add a Gemini API key in this agent’s Model center before you start Gemini.");
        }
        if (fromCenter) await this.launchWithModelSource(spec, adapter, launch, view, fromCenter);
        else this.forgetModelInUse(id);
        // A harness that only picks a key up when its "key" way of signing in is chosen is told so below.
        const keyGiven = fromCenter !== null && fromCenter.source.kind !== "chatgpt";
        const claude = this.offersClaudeConnectors(spec) ? this.claudeConnectors.launch(id) : null;
        const planId = fromCenter?.source.kind === "chatgpt" ? fromCenter.source.id : null;
        const given = this.connectionsOf(spec, planId, detected.version);
        if (claude) Object.assign(launch.env, claude.env);
        if (adapter.chatgptAccount && spec.runtime.type === "local") {
          // Codex would load every connector and plugin of the ChatGPT account it runs on.
          const start = this.codexStart(id);
          writeCodexStart(start, detected.path, this.chatgptConnectors.overrides(id, planId, detected.version));
          launch.env[adapter.chatgptAccount.program] = start;
        }
        // Read at the same moment as the file above: a switch that is pressed while the program starts must differ from it.
        this.store.setHostSetting(startBoundKey(id), JSON.stringify({ version: detected.version, planId, bound: this.startBoundOf(spec, planId, detected.version), ...(this.keysGoAtOpening(adapter, fromCenter?.source ?? null) && { keys: "opening" }) }));
        // The new runner numbers its events on from the last one in the history.
        this.store.setSeqOffset(id, 0);
        const config = this.liveConfigOf(spec, note);
        await runtime.start(spec, launch, {
          harnessId: adapter.id,
          protocol: adapter.protocol,
          startSeq: this.store.maxSeq(id),
          mcpServers: config.mcpServers,
          ...(config.systemPrompt !== undefined && { systemPrompt: config.systemPrompt }),
          ...(config.programSettings !== undefined && { programSettings: config.programSettings, programServers: config.programServers ?? {} }),
          configHash: config.hash,
          install: adapter.docker?.install(detected.version) ?? [],
        });

        // This start was given the tool a job's run reports through.
        this.store.setJobsEpoch(id, epoch);
        const client = await this.attach(this.record(id));
        const status = await client.request("status", {});
        if (!status.ready) {
          const reason = this.store.recentEventsOfType(id, "error", 1)[0]?.event;
          throw new Error(
            reason?.type === "error" ? reason.message : "The agent program did not start.",
          );
        }
        const methods: SignInMethod[] = Array.isArray(status.signInMethods)
          ? status.signInMethods
          : [];
        this.liveState(id).signInMethods = methods;
        this.liveState(id).canResume = status.canResume === true;
        this.liveState(id).canSteer = status.canSteer === true;
        this.liveState(id).canRest = status.canRest === true;
        // A harness given a key still has to be told to use it: some only pick
        // the key up when their "key" way of signing in is chosen.
        const keyMethod = methods.find((method) => /key/i.test(method.id));
        if (keyGiven && keyMethod) {
          await client.request("harness.signIn", { methodId: keyMethod.id }).catch(() => undefined);
        }
        this.store.setStoppedBy(id, null);
        this.setState(id, "running");
        if (this.skillsLater.has(id)) this.skillsChanged(id);
        this.carryOn(id);
        this.jobs.onStarted(id);
        this.notices.onStarted(id);
        // A connector changed while it started. Most often this start has the change already, and another start would
        // only cut off a message on its way. The restart comes after this start, because it waits for the same lock.
        const changed = this.restartWhenIdle.get(id);
        if (changed && this.connectionsOf(this.record(id).spec, planId, detected.version) !== given) this.applyLate(id, changed);
        else this.restartDone(id);
      } catch (error) {
        this.restartWhenIdle.delete(id);
        this.live.get(id)?.client?.close();
        await runtime.stop(spec).catch(() => undefined);
        this.collectLeftovers(this.record(id));
        this.setState(id, "error", (error as Error).message);
        throw new CatervasError(500, `${spec.name} could not be started: ${(error as Error).message}`);
      }
      return this.get(id);
    });
  }

  /** What the messages that wait for an agent need of the rest of Catervas. */
  private waitingHost(): WaitingHost {
    return {
      held: (agentId, sessionId) => this.holdsMessages(agentId, sessionId),
      busy: (agentId, sessionId) => this.store.getAgent(agentId)?.state === "running" && this.live.get(agentId)?.busy.has(sessionId) === true,
      caughtUp: (agentId) => {
        const state = this.store.getAgent(agentId)?.state;
        return !this.detaching && !this.locks.has(agentId) && (state === "stopped" || state === "error" || (state === "running" && !this.isLost(agentId)));
      },
      lost: (agentId) => this.isLost(agentId),
      start: async (agentId) => void (await this.start(agentId)),
      prompt: async ({ agentId, sessionId, text, files }) => {
        this.refuseChatOfJobsOnly(agentId, sessionId);
        this.notePersonMessage(agentId, sessionId, text);
        await this.prompt(agentId, sessionId, text, files.map((file) => file.id));
      },
      steer: async ({ agentId, sessionId, text, files }) => {
        this.notePersonMessage(agentId, sessionId, text);
        return this.steer(agentId, sessionId, text, files.map((file) => file.id));
      },
      choose: async (agentId, sessionId, { option, value }) => void (await this.setSessionOption(agentId, sessionId, option, value)),
      claimFiles: (agentId, ids) => this.uploads.claim(agentId, ids).map(({ name, bytes }, at) => ({ id: ids[at]!, name, bytes, group: attachmentKind(name)?.group ?? "document" })),
      renewFiles: (ids) => this.uploads.renew(ids),
      forgetFiles: (ids) => this.uploads.forget(ids),
      problem: (agentId, sessionId, message) => this.noteProblem(agentId, sessionId, message),
      changed: (agentId) => void (this.store.getAgent(agentId) && this.changed(agentId)),
      name: (agentId) => this.store.getAgent(agentId)?.spec.name ?? "The agent",
    };
  }

  /** Whether Catervas has no connection to the agent's program. */
  private isLost(agentId: string): boolean {
    return this.detaching || this.live.get(agentId)?.client?.isClosed !== false;
  }

  /** Why a message that waits cannot go now. Work that Catervas itself owes a thread goes before what the person wrote after it. */
  private holdsMessages(agentId: string, sessionId: string): "wait" | "limit" | null {
    if (this.store.getAgent(agentId)?.state !== "running" || this.isLost(agentId) || this.locks.has(agentId)) return "wait";
    const key = `${agentId}/${sessionId}`;
    if (this.liveState(agentId).busy.has(sessionId) || this.delivering.has(key) || this.deletingOld.has(key)) return "wait";
    if (this.waitingAnswers.has(`${agentId} ${sessionId}`) || this.answersGo.has(`${agentId} ${sessionId}`)) return "wait";
    if (this.modelMoving.has(agentId) || this.modelMoves.has(agentId) || this.checkingModel.has(sessionId) || this.modelMustBeChosen(agentId, sessionId)) return "wait";
    if (this.modeChanges.has(sessionId) || this.limitResumes.isPending(sessionId) || this.continuingAfterLimit.has(sessionId)) return "wait";
    if (this.store.interruptedTurns(agentId, "catervas").some((turn) => turn.sessionId === sessionId)) return "wait";
    const start = this.store.lastTurnStart(agentId, sessionId);
    const limited = this.store
      .recentEventsOfType(agentId, "error", 20)
      .some((stored) => stored.sessionId === sessionId && stored.seq > start && stored.event.type === "error" && saysUsageLimit(stored.event.message));
    return limited ? "limit" : null;
  }

  private waitingThread(agentId: string, sessionId: string): void {
    this.record(agentId);
    if (!this.store.getSession(agentId, sessionId)) throw new CatervasError(404, "There is no conversation with that id.");
  }

  /** Keep what the person wrote until the agent is free. It goes at once when nothing holds it. */
  waitWithMessage(agentId: string, sessionId: string, message: { id: string; text: string; uploads: readonly string[]; choices: WaitingChoice[] }): void {
    this.waitingThread(agentId, sessionId);
    if (this.deletingOld.has(`${agentId}/${sessionId}`)) throw new CatervasError(409, "This conversation is old, and Catervas deletes it now. Start a new one.");
    this.waitingMessages.add(agentId, sessionId, message);
  }

  /** The person takes a waiting message back, to change it or to let it go. */
  takeWaitingMessageBack(agentId: string, sessionId: string, id: string): ReturnType<WaitingMessages["takeBack"]> {
    this.waitingThread(agentId, sessionId);
    const back = this.waitingMessages.takeBack(agentId, sessionId, id);
    this.whenQuiet(agentId);
    return back;
  }

  /** The person sends a waiting message without waiting for the end of the work. */
  sendWaitingMessageNow(agentId: string, sessionId: string, id: string): Promise<"steered" | "sent"> {
    this.waitingThread(agentId, sessionId);
    return this.waitingMessages.sendNow(agentId, sessionId, id);
  }

  /** A model or an effort for the message that goes next. */
  chooseForWaitingMessage(agentId: string, sessionId: string, choice: WaitingChoice): void {
    this.waitingThread(agentId, sessionId);
    this.waitingMessages.choose(agentId, sessionId, choice);
  }

  /**
   * Stop an agent because the person asked. It stays stopped, and no task of its is carried on. Threads that wait for
   * the end of a usage limit still wait, and continue once the person starts the agent again. With `closing`, the
   * person closes Catervas and did not mean to end the work: each thread that was in the middle of something then
   * waits under Needs you, and goes on when the person says so (`goOn`).
   */
  stop(id: string, closing = false): Promise<AgentView> {
    return this.stopAgent(id, closing ? "closing" : "person");
  }

  /**
   * Stop an agent, and write down who is stopping it. When it is Catervas, the
   * agent is owed a new start, and that is still known if Catervas itself goes down
   * before it has given one.
   */
  private stopAgent(id: string, by: InterruptSource): Promise<AgentView> {
    return this.locked(id, async () => {
      const record = this.record(id);
      if (by === "person") {
        this.store.setStoppedBy(id, "person");
        this.forgetInterrupted(id);
      }
      if (record.state === "stopped") return this.get(id);
      if (by !== "person") this.store.setStoppedBy(id, by);
      const open = [...this.liveState(id).busy];
      const waits = this.waitingAfterReply(id);
      const asks = this.askingAfterReply(id);
      const cancelled = new Set(this.store.interruptedTurns(id, "person").map((turn) => turn.sessionId));
      const owed = this.store.interruptedTurns(id, "catervas").map((turn) => turn.sessionId);
      this.setState(id, "stopping");
      await this.projectRepositories.stopped(id, record.spec.name);
      await this.runtime(record.spec).stop(record.spec);
      this.live.get(id)?.client?.close();
      this.collectLeftovers(this.record(id));
      if (by !== "catervas") this.forgetInterrupted(id);
      if (by === "closing") {
        // A reply that still came to its end, and one that the person had stopped, did not break off.
        const cut = open.filter((sessionId) => {
          const last = this.store.lastTurnEnd(id, sessionId)?.event;
          return !cancelled.has(sessionId) && last?.type === "turn.end" && last.reason !== "done";
        });
        this.leaveToPerson(id, [...cut, ...owed], waits, asks);
      }
      this.setState(id, "stopped");
      if (record.spec.harness.id === "codex" && record.spec.runtime.type === "local") codexPlan(agentPaths(id, this.catervasHome).home, null);
      return this.get(id);
    });
  }

  /**
   * Restart an agent because the person asked. The person wants the agent
   * back, so the tasks it was in the middle of were cut short by Catervas, not by
   * the person, and are carried on once it has started.
   */
  async restart(id: string): Promise<AgentView> {
    const record = this.store.getAgent(id);
    if (record?.state === "running") {
      const live = this.liveState(id);
      const open = live.canResume ? [...live.busy] : [];
      const waits = live.canResume ? this.waitingAfterReply(id) : [];
      this.interruptedByCatervas(id, open, carryOnAfterStopMessage(true));
      this.interruptedByCatervas(id, waits, carryOnWaitingMessage("asked"));
      await this.endTurns(id, open);
    }
    await this.stopAgent(id, "catervas");
    return this.start(id);
  }

  /** A new plan reached an agent. It starts on it, once a task that goes on has ended. */
  async startOnNewPlan(id: string): Promise<void> {
    if (this.store.getAgent(id)?.state === "running") await this.restartToConnect(id, ["new-plan"]);
    else await this.start(id);
  }

  /**
   * The conversations whose reply has ended but that still wait on a command the agent left running in the
   * background, or on a wake-up it set. The harness would take each up again by itself when that comes, but a
   * restart stops it, so a restart has to note them as well as the replies still being written.
   */
  private waitingAfterReply(id: string): string[] {
    const live = this.liveState(id);
    return waitingSessions(live, Date.now()).filter((sessionId) => !live.busy.has(sessionId));
  }

  /** The conversations whose reply has ended while a question that Catervas asked for the agent is still open. */
  private askingAfterReply(id: string): string[] {
    const live = this.liveState(id);
    return [...live.permissions.values()].flatMap(({ id: question, sessionId }) =>
      question.startsWith(OWNER_QUESTION) && sessionId !== null && !live.busy.has(sessionId) ? [sessionId] : [],
    );
  }

  /** Forget the turns that were cut short, except those that wait for the person since Catervas was closed. */
  private forgetInterrupted(id: string): void {
    this.store.clearInterrupted(id, { source: "person" });
    this.store.clearInterrupted(id, { source: "catervas" });
  }

  /**
   * Work that broke off and that Catervas does not take up by itself: each thread waits under Needs you until the
   * person presses Go on, writes in it or settles it. A run of a job repeats its step by itself, and a thread at a
   * usage limit goes on after the limit, so neither waits for the person.
   */
  private leaveToPerson(id: string, cutShort: string[], waits: string[], asks: string[] = []): void {
    const running = new Set(this.store.activeRuns().flatMap((run) => (run.agentId === id ? run.progress.sessionIds : [])));
    const note = (sessionId: string, message: string) => {
      if (!running.has(sessionId) && !this.limitResumes.isPending(sessionId)) this.store.noteInterrupted(id, sessionId, "closing", message);
    };
    for (const sessionId of cutShort) note(sessionId, carryOnAfterStopMessage(true));
    for (const sessionId of waits) note(sessionId, carryOnWaitingMessage("asked"));
    for (const sessionId of asks) note(sessionId, carryOnQuestionMessage());
  }

  /** The person says to go on with a thread whose work broke off when Catervas was closed. A stopped agent starts first. */
  async goOn(agentId: string, sessionId: string): Promise<ThreadView> {
    if (!this.store.getSession(agentId, sessionId)) throw new CatervasError(404, "There is no conversation with that id.");
    const cut = this.store.interruptedTurn(agentId, sessionId);
    if (!cut || cut.source === "person") throw new CatervasError(409, "This thread goes on already, or nothing in it was cut short.");
    if (this.record(agentId).state !== "running") await this.start(agentId);
    // A start goes on by itself with what Catervas owes. The turn's beginning takes the note away.
    if (cut.source === "closing") await this.promptBeside(agentId, sessionId, cut.message ?? carryOnAfterStopMessage(true));
    return this.threads.view(agentId, sessionId);
  }

  /** Write down that Catervas is cutting these turns short, and what it will tell the agent afterwards. */
  private interruptedByCatervas(id: string, sessionIds: string[], message: string): void {
    for (const sessionId of sessionIds) this.store.noteInterrupted(id, sessionId, "catervas", message);
  }

  /**
   * Write in each conversation whose turn Catervas cut short, so that the agent
   * goes on with the task. Called whenever the agent has started. A turn the
   * person stopped is not in that list, and neither is any turn of an agent
   * the person stopped.
   */
  private carryOn(id: string): void {
    const owed = this.store.interruptedTurns(id, "catervas");
    const epoch = this.store.getAgent(id)?.epoch;
    if (!this.liveState(id).canResume) {
      // The harness would open an empty conversation and not know what task was meant. The person decides what to do.
      this.store.clearInterrupted(id, { source: "catervas" });
      this.leaveToPerson(id, owed.map((turn) => turn.sessionId), []);
      for (const { sessionId } of owed) this.tellThreads(id, sessionId);
      return;
    }
    for (const { sessionId, message } of owed) {
      // A conversation that a job's run opened is carried on by the run itself,
      // which knows which step it was on.
      if (this.jobs.owns(id, sessionId)) {
        this.store.clearInterrupted(id, { sessionId });
        continue;
      }
      // The note is removed when the new turn starts, so a message is written once.
      // It waits as long as other threads use the memory, unless something else takes the thread up meanwhile.
      const still = () => this.store.getAgent(id)?.epoch === epoch && this.store.interruptedTurns(id, "catervas").some((each) => each.sessionId === sessionId);
      this.whenMemory(() => this.promptBeside(id, sessionId, message ?? carryOnAfterStopMessage(false)), still).catch((error: Error) => {
        this.store.clearInterrupted(id, { sessionId });
        // It goes on already, such as with the message that is sent again after a limit.
        if (!this.store.getSession(id, sessionId) || this.live.get(id)?.busy.has(sessionId)) return;
        this.leaveToPerson(id, [sessionId], []);
        this.append(id, sessionId, {
          type: "error",
          message: `The task could not be carried on after the restart: ${error.message}`,
        });
        this.tellThreads(id, sessionId);
      });
    }
  }

  /**
   * Restart a running agent so that it picks up changed connections. A restart
   * stops every program that the agent started, so one that nobody asked for
   * waits until no turn is open, no question is, no message is on its way, and
   * no conversation waits on a command left running or a wake-up (owner, 29
   * December 2026). The person can restart the agent before that. What waits is
   * written down, because Catervas itself can start again before the end of a
   * long task. A message that comes while the agent stops is carried on after it.
   */
  private restartToConnect(id: string, connectors: string[]): Promise<void> {
    const running = this.connectionRestarts.get(id);
    if (running) {
      running.again.push(...connectors);
      return running.done;
    }
    const record = this.store.getAgent(id);
    if (record?.state === "starting") {
      // This start possibly read its connectors before the change, so the agent starts again once it runs.
      this.restartWhenIdle.set(id, [...new Set([...(this.restartWhenIdle.get(id) ?? []), ...connectors])]);
      return Promise.resolve();
    }
    if (!record || record.state !== "running") {
      // Its next start has the change.
      this.restartDone(id);
      return Promise.resolve();
    }
    const waiting = [...new Set([...(this.restartWhenIdle.get(id) ?? []), ...connectors])];
    if (!this.isQuiet(id)) {
      this.restartWhenIdle.set(id, waiting);
      // As an object: this change needs a restart. A list is a change that Catervas still has to look at (`applyLive`).
      this.store.setHostSetting(accountRestartKey(id), JSON.stringify({ restart: waiting }));
      this.changed(id);
      return Promise.resolve();
    }
    this.restartDone(id);
    const state = { again: [] as string[], done: Promise.resolve() };
    state.done = this.restartNow(id, waiting, state.again);
    this.connectionRestarts.set(id, state);
    return state.done;
  }

  /**
   * Ask the harness to stop the turns that are open, and wait a little for
   * them to end. A turn stopped this way ends as stopped rather than failed,
   * and the harness gets to save the conversation before it is shut down.
   * A turn that does not end in time is ended by the stop that follows.
   */
  private async endTurns(id: string, sessionIds: string[]): Promise<void> {
    const live = this.liveState(id);
    for (const sessionId of sessionIds) {
      if (!live.busy.has(sessionId)) continue;
      await this.endTurn(id, sessionId).catch(() => undefined);
    }
    const deadline = Date.now() + TURN_END_WAIT_MS;
    while (sessionIds.some((sessionId) => live.busy.has(sessionId)) && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }

  /** Whether nothing goes on in a running agent that a restart would cut off. */
  private isQuiet(id: string): boolean {
    if (this.liveState(id).busy.size > 0 || this.waitingAfterReply(id).length > 0 || this.askingAfterReply(id).length > 0) return false;
    // After the restart, the thread of a waiting message could not be picked up any more. So the message goes first.
    if (!this.liveState(id).canResume && this.waitingMessages.goes(id)) return false;
    return ![...this.delivering.keys()].some((key) => key.startsWith(`${id}/`));
  }

  /** The changed skills and the restart that waited for the end of the agent's work, once nothing goes on in it any more. */
  private whenQuiet(id: string): void {
    if (this.skillsLater.has(id) && !this.detaching && this.isQuiet(id)) this.skillsChanged(id);
    const waiting = this.restartWhenIdle.get(id);
    if (waiting && !this.detaching && this.isQuiet(id)) void this.restartToConnect(id, waiting).catch(() => undefined);
  }

  /** No restart waits for the end of the agent's work any more. */
  private restartDone(id: string): void {
    this.restartWhenIdle.delete(id);
    // One that begins a moment from now keeps its note.
    if (!this.accountRestarts.has(id) && this.store.hostSetting(accountRestartKey(id))) this.store.setHostSetting(accountRestartKey(id), "");
  }

  private async restartNow(id: string, waiting: string[], again: string[]): Promise<void> {
    try {
      // Read again at the last moment: a message can have come in since the look that found the agent quiet.
      const open = [...this.liveState(id).busy];
      const waits = this.waitingAfterReply(id);
      this.interruptedByCatervas(id, open, carryOnMessage(waiting));
      this.interruptedByCatervas(id, waits, carryOnWaitingMessage("connect", waiting));
      await this.endTurns(id, open);
      await this.stopAgent(id, "catervas");
      await this.start(id);
    } finally {
      this.connectionRestarts.delete(id);
    }
    if (again.length > 0) await this.restartToConnect(id, again);
  }

  /** Delete an agent and its whole folder, the files it was working on included. */
  destroy(id: string): Promise<void> {
    this.limitResumes.clearAgent(id);
    this.planSignIns.get(id)?.stop.abort();
    this.waitingMessages.forget(id);
    return this.locked(id, async () => {
      const record = this.record(id);
      this.setState(id, "stopping");
      // Whoever waits for an answer that nobody can give any more hears it.
      for (const [question, { agentId }] of [...this.ownerQuestions]) if (agentId === id) this.settleOwnerQuestion(question, null);
      this.live.get(id)?.client?.close();
      await this.projectRepositories.forget(id);
      // A long history goes first, in parts, so that nobody waits for it. The folder goes only after it, and with
      // everything else in one step, so that nothing that others write in between stays behind.
      const runtime = this.runtime(record.spec);
      await runtime.stop(record.spec);
      this.callCheck.leaving.add(id);
      try {
        while (this.store.deleteOldestEvents(id, 1_000)) await new Promise((resolve) => setImmediate(resolve));
        await runtime.destroy(record.spec);
      } finally {
        this.callCheck.leaving.delete(id);
      }
      this.vault.removePrefix(`agent/${id}/`);
      this.modelCenter.removeCenter(id);
      this.claudeConnectors.forget(id);
      this.skillsLater.delete(id);
      for (const key of [accountRestartKey(id), startBoundKey(id), restartWaitingKey(id), skillsLaterKey(id), heardPersonKey(id)]) if (this.store.hostSetting(key)) this.store.setHostSetting(key, "");
      this.chatgptConnectors.forget(id);
      // The account ids that an agent from before 28 December 2026 kept of a ChatGPT plan it lost.
      if (this.store.hostSetting(`model-center-reopen/${id}`) !== null) this.store.setHostSetting(`model-center-reopen/${id}`, "[]");
      this.live.delete(id);
      this.ownAddress.delete(id);
      this.store.deleteAgent(id);
      this.emptyJournalSoon();
      this.jobs.onRemoved(id);
      // Its loops go with it, those kept by its workspace too.
      this.store.deleteLoopsOf(id);
      this.notices.onRemoved(record.spec);
      this.emit("removed", id);
      if (record.spec.group) this.emit("groups", this.views.groups());
    });
  }

  /**
   * Personal email left Catervas (owner, 27 December 2026). Its sign-ins and the emails that waited are forgotten, and
   * each question about an email that is still open closes, so that nothing waits for an answer nobody can give. Only a
   * running agent, or one whose drafts were noted, can have such a question, so no other history is read here.
   */
  private closePersonalMail(): void {
    for (const { spec, state } of this.store.listAgents()) {
      forgetPersonalMail(this.vault, spec.id);
      const drafts = this.store.hostSetting(mailDraftsKey(spec.id));
      if (!drafts && state !== "running") continue;
      for (const permission of [...this.liveState(spec.id).permissions.values()]) {
        if (permission.review) this.append(spec.id, permission.sessionId, { type: "permission.resolved", id: permission.id, choice: null });
      }
      if (drafts) this.store.setHostSetting(mailDraftsKey(spec.id), "");
    }
  }

  /**
   * Called when the daemon starts. Agents whose runner kept going while the
   * daemon was away are picked up again where they are; the rest are tidied up.
   *
   * One that hangs takes 15 seconds to be given up. After one that takes longer than `waitMs`, Catervas waits for none any
   * more, and the rest goes on after this has ended: see `agentsReached`. The answer is whether all were reached. With
   * null it waits for all.
   */
  async boot(waitMs: number | null = null): Promise<boolean> {
    this.uploads.start();
    this.splitWorkspaceModelCenters();
    this.letAgentsMakeAgents();
    this.moveOwnModelAccess();
    // Jobs that belonged to Visibility, which left Catervas, go to their workspace's first agent, switched off, with a note.
    const handed = handOverJobsFromVisibility(this.store, this.jobBook, (groupId) => this.workspaces.members(groupId));
    if (handed > 0) console.log(`Catervas gave ${handed === 1 ? "1 job" : `${handed} jobs`} that belonged to Visibility to their workspace's first agent, switched off.`);
    for (const { spec } of this.store.listGroups()) forgetVisibilitySecrets(this.vault, spec.id);
    // Jobs that woke when an email arrived, which left Catervas, stay switched off, with no time to wake and a note.
    const noted = noteJobsFromEmail(this.store, this.jobBook);
    if (noted > 0) console.log(`Catervas switched off ${noted === 1 ? "1 job" : `${noted} jobs`} that woke when an email arrived, because email left Catervas.`);
    for (const { spec } of this.store.listGroups()) forgetEmailSecrets(this.vault, spec.id);
    this.closePersonalMail();
    // The board, its cards and epics left Catervas with threads: each workspace keeps its board on a page, and the
    // jobs that woke for a card or ran a health check are switched off with a note.
    const archived = archiveBoards(this.store, this.items, (_groupId, assignee) =>
      assignee === null ? "nobody"
      : assignee === "owner" ? "the person"
      : assignee.startsWith("person:") ? OWNER.name
      : (this.store.getAgent(assignee)?.spec.name ?? "an agent that is gone"),
    );
    if (archived > 0) console.log(`Catervas kept the board of ${archived === 1 ? "1 workspace" : `${archived} workspaces`} on a page "Board archive", because the board left Catervas.`);
    // Agent-facing pages go to the Context center (owner, 20 December 2026): each page whose first line starts with
    // "Use when:" moves there once, with the pages inside it, keeping its id, text and versions.
    for (const { spec } of this.store.listGroups()) {
      try {
        const moved = this.items.moveKnowledgePagesOnce(spec.id);
        if (moved.length > 0) console.log(`Catervas moved ${moved.length === 1 ? "1 page" : `${moved.length} pages`} for agents into the Context center of "${spec.name}".`);
      } catch (error) {
        console.error(`Could not move the pages for agents of "${spec.name}" into the Context center: ${(error as Error).message}`);
      }
    }
    const fromBoard = noteJobsFromBoard(this.store, this.jobBook);
    if (fromBoard > 0) console.log(`Catervas switched off ${fromBoard === 1 ? "1 job" : `${fromBoard} jobs`} that woke for a card or ran a health check.`);
    // A new workspace whose first agent could not be made, such as with no agent program installed, gets it now, once.
    for (const { spec } of this.store.listGroups()) {
      if (spec.firstAgent !== "pending") continue;
      await this.ensureFirstAgent(spec.id).catch((error) => console.error(`Could not make the first agent of "${spec.name}": ${(error as Error).message}`));
    }
    // Agents made before Catervas gave every agent the skills for attached files get them now, once.
    for (const record of this.store.listAgents()) this.giveFileSkills(record.spec.id);
    const connectorsLeft = this.store.hostSetting(CONNECTORS_LEFT_KEY) === "1";
    this.store.setHostSetting(CONNECTORS_LEFT_KEY, "1");
    let late = false;
    const startAgain = (id: string) => {
      if (late) this.toStart.push(id);
      else void this.start(id).catch(() => undefined);
    };
    /** Reach one agent, or tidy it up when its runner is gone or does not answer. */
    const reach = async (record: AgentRecord): Promise<void> => {
      const { spec } = record;
      if (spec.runtime.type === "docker" && !this.runtimes.docker) {
        this.recallModelInUse(spec.id);
        await this.dockerKnown;
      }
      const runtime = this.runtimes[spec.runtime.type];
      if (!runtime) {
        if (this.store.getAgent(spec.id)?.state !== record.state) this.setState(spec.id, record.state);
        return;
      }
      if (retiredProgram(spec.harness.id) !== null) {
        // Its program left Catervas while this agent still ran: it stops for good, and its conversations stay to read.
        if (await runtime.isRunning(spec)) await runtime.stop(spec).catch(() => undefined);
        this.collectLeftovers(record);
        this.setState(spec.id, "stopped");
        this.store.setStoppedBy(spec.id, "person");
        return;
      }
      // The key it was started with, which a Catervas that went down meanwhile no longer held in memory. It is read
      // first: what the agent did meanwhile comes in next, and can hold a refusal of that key.
      this.recallModelInUse(spec.id);
      if (await runtime.isRunning(spec)) {
        try {
          const client = await this.attach(record);
          if (this.detaching) return client.close();
          const status = await client.request("status", {});
          this.liveState(spec.id).signInMethods = Array.isArray(status.signInMethods)
            ? status.signInMethods
            : [];
          this.liveState(spec.id).canResume = status.canResume === true;
          this.liveState(spec.id).canSteer = status.canSteer === true;
          this.liveState(spec.id).canRest = status.canRest === true;
          // A change that the runner took before Catervas went down, and that some threads have not taken yet.
          this.liveState(spec.id).stale = new Set(Array.isArray(status.stale) ? status.stale : []);
          this.setState(spec.id, "running");
          this.restStale(spec.id);
          // Read before anything below writes a note of its own, or lets a restart wait in the same place.
          const owed = this.owedChange(spec.id);
          // A connection that the person changed before the agent was reached.
          const changed = late ? this.restartWhenIdle.get(spec.id) : undefined;
          // A message Catervas still owed when it went down, in the middle of a restart.
          this.carryOn(spec.id);
          // One that an older Catervas started has every connector and plugin of its ChatGPT account until it starts again.
          if (this.offersChatGptConnectors(spec) && this.modelInUse.get(spec.id)?.kind === "chatgpt" && !fs.existsSync(this.codexStart(spec.id))) {
            this.restartForAccount(spec.id, "the connectors and skills of the person's ChatGPT account", "needs-start");
          }
          // One that an older Catervas started still holds the connectors of Catervas, which no longer answer. And one
          // without any would send the person to a page for connectors that is gone, because it was told of it.
          if (!connectorsLeft) this.restartForAccount(spec.id, "services through your own program", "needs-start");
          // A skill that was to leave after the work, or that came during a start.
          if (this.store.hostSetting(skillsLaterKey(spec.id))) this.skillsChanged(spec.id);
          // A restart that waited for the end of the agent's work goes on waiting, and a change that Catervas had not
          // given yet is given now. Together with a restart from above, it is one restart.
          if (owed?.restart && !this.accountRestarts.has(spec.id)) void this.restartToConnect(spec.id, owed.what).catch(() => undefined);
          else if (owed) this.restartForAccount(spec.id, owed.what, owed.restart ? "needs-start" : undefined);
          // The restart that is owed has it too.
          if (changed && !owed?.restart) this.applyLate(spec.id, changed);
          return;
        } catch {
          // Catervas stops. The runner stays for the next start.
          if (this.detaching) return;
          await runtime.stop(spec).catch(() => undefined);
          if (this.detaching) return;
        }
      }
      // The agent is not there. Whether to bring it back depends on who took it
      // down. The person: it stays stopped. Nobody, because it went down with
      // the computer or died while the daemon was away, or Catervas itself, in the
      // middle of a restart: it is started again.
      const takenDown =
        record.stoppedBy === "person" || record.state === "stopped" || record.state === "error"
          ? record.stoppedBy
          : "catervas";
      const stoppedByPerson = new Set(
        this.store.interruptedTurns(spec.id, "person").map((turn) => turn.sessionId),
      );
      const { cutShort, waiting } = this.collectLeftovers(record);
      this.store.clearInterrupted(spec.id, { source: "person" });
      if (record.state !== "stopped" && record.state !== "error") {
        this.setState(spec.id, "stopped");
      }
      // The service ended while it was being closed: what broke off waits for the person, as after a whole close.
      if (record.stoppedByClosing) this.leaveToPerson(spec.id, cutShort.filter((sessionId) => !stoppedByPerson.has(sessionId)), waiting);
      if (takenDown === "catervas" && record.state !== "error") {
        this.store.setStoppedBy(spec.id, "catervas");
        this.interruptedByCatervas(
          spec.id,
          // A reply that a usage limit ended continues after the limit, not at once.
          cutShort.filter((sessionId) => !stoppedByPerson.has(sessionId) && !this.limitResumes.isPending(sessionId)),
          carryOnAfterStopMessage(false),
        );
        this.interruptedByCatervas(
          spec.id,
          waiting.filter((sessionId) => !stoppedByPerson.has(sessionId)),
          carryOnWaitingMessage("unexpected"),
        );
        startAgain(spec.id);
      } else if (spec.autostart && !spec.jobsOnly) {
        startAgain(spec.id);
      }
    };
    const found = this.store.listAgents();
    // One after the other, until one takes too long. The rest is then reached together.
    for (const record of found) {
      const { id } = record.spec;
      const reached = this.locked(id, () => reach(record)).then(() => void this.reaching.delete(id));
      this.reaching.set(id, reached);
      if (waitMs === null) await reached;
      else if (!late) late = await Promise.race([reached.then(() => false), delay(waitMs, true)]);
    }
    this.allReached = Promise.all(this.reaching.values()).then(() => {
      if (!this.detaching) this.upgradeClaudeConnectors();
    });
    if (!late) {
      await this.allReached;
      return true;
    }
    // Whoever waits for it hears of a failure, which can come before anyone does.
    this.allReached.catch(() => undefined);
    // Until Catervas has reached it, nobody can say that it runs. Whatever wants an agent that is starting waits for it.
    for (const { spec, state } of found) if (this.reaching.has(spec.id) && (state === "running" || state === "stopping")) this.setState(spec.id, "starting");
    return false;
  }

  /** Resolves when the agents that Catervas found at its start are reached, or are given up and tidied. */
  agentsReached(): Promise<void> {
    return this.allReached;
  }

  /** The same for one agent, and whether it runs then. A start or a stop of it that goes on ends first. */
  async agentReached(id: string): Promise<boolean> {
    await this.reaching.get(id);
    await this.locks.get(id);
    return this.store.getAgent(id)?.state === "running";
  }

  /**
   * Start the agents again that went down with the computer or with Catervas and were found late. Called when all are
   * reached and just before the jobs begin, so that a started agent finds its jobs' runs known, and does not carry one on
   * beside them.
   */
  startAgents(): void {
    for (const id of this.toStart.splice(0)) void this.start(id).catch(() => undefined);
  }

  private upgradeClaudeConnectors(): void {
    // One agent after the other, so that a connection that two workspaces had on under one name goes to one of them.
    void (async () => {
      for (const { spec } of this.store.listAgents()) if (this.offersClaudeConnectors(spec)) await this.claudeConnectors.upgrade(spec.id);
    })().catch((error: unknown) => console.error(`Could not bring the Claude connectors up to date: ${(error as Error).message}`));
  }

  /** Called when the daemon stops. Disconnects from every agent and leaves them running. */
  shutdown(): void {
    clearInterval(this.planRenewal);
    for (const timer of this.toTell.values()) clearTimeout(timer);
    this.threadNews.close();
    for (const { timer } of this.accountRestarts.values()) clearTimeout(timer);
    this.claudeConnectors.close();
    this.uploads.close();
    this.jobs.close();
    this.exports.close();
    this.workspaces.pullRequestComments.close();
    this.historyTrim.close();
    this.threadRest.close();
    this.threadPullRequests.close();
    this.threads.stop();
    clearTimeout(this.journalTimer);
    this.contextLearn.close();
    this.contextCleanup.close();
    this.codemapCheck.close();
    this.notices.close();
    this.detaching = true;
    for (const live of this.live.values()) live.client?.close();
    this.live.clear();
  }

  // ---- conversations ----------------------------------------------------

  /** The harness options a conversation of this agent is opened with. */
  private sessionSettings(record: AgentRecord, session?: SessionRecord): Record<string, string> {
    // Only choices made as plain text are options a harness can be given.
    const settings = Object.fromEntries(
      Object.entries(record.spec.settings).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string",
      ),
    );
    // An agent that is meant to ask before acting has its harness told to ask,
    // unless the person has chosen the harness's mode themselves. Without this,
    // a harness that decides by itself would never ask anything.
    const askMode = getAdapter(record.spec.harness.id)?.askMode;
    if (
      askMode &&
      record.spec.approvals !== "auto-all" &&
      settings[askMode.option] === undefined
    ) {
      settings[askMode.option] = askMode.value;
    }
    // A conversation being picked up again keeps a mode its harness moved it to
    // by itself, such as out of plan mode once the plan was approved, unless the
    // agent's mode has been chosen again since. Otherwise a restart in the middle
    // of carrying out a plan would put the conversation back into plan mode.
    for (const option of session ? (this.modeLeftByHarness(record.spec.id, session.id) ?? []) : []) {
      if (option.category === "mode" && option.value !== "") settings[option.id] = option.value;
    }
    // A job's run keeps the effort it was opened with when it is picked up again.
    const ofRun = session ? this.store.runSession(record.spec.id, session.id) : null;
    if (ofRun) {
      // A run from before efforts could be chosen was run at low effort; one with none noted runs as the agent is set.
      const effort = ofRun.effort === undefined ? JOB_RUN_EFFORT : ofRun.effort;
      if (effort !== null) this.withEffort(record, settings, effort);
    }
    // Each thread opens again on its own model and effort, chosen in it or kept from when it opened.
    if (session) Object.assign(settings, this.threadSettings(record, session.id));
    return settings;
  }

  /** Put a choice of this category, such as a model, in a new conversation's settings, where the harness offers it. */
  private withChoice(record: AgentRecord, settings: Record<string, string>, category: string, value: string): boolean {
    const option = record.options.find((each) => each.category === category && each.choices.some((choice) => choice.value === value));
    if (option) settings[option.id] = value;
    return option !== undefined;
  }

  /**
   * Set the harness's own effort choice to this level, where it offers one
   * with it. Claude Code's is the option of the kind "thought_level".
   */
  private withEffort(record: AgentRecord, settings: Record<string, string>, effort: string): boolean {
    const option = record.options.find(
      (each) => each.category === "thought_level" && each.choices.some((choice) => choice.value === effort),
    );
    if (option) settings[option.id] = effort;
    return option !== undefined;
  }

  /**
   * Open a conversation with the agent's own choices. `effort` overrides the
   * agent's effort for this conversation alone, where the harness offers that
   * level: a job's run is opened at low effort.
   */
  async newSession(agentId: string, choices: SessionChoices = {}): Promise<SessionView> {
    // A change of connectors that is on its way to the agent: the thread opens with it.
    await this.liveChanges.get(agentId)?.catch(() => undefined);
    const record = this.record(agentId);
    const client = this.client(agentId);
    const settings = this.sessionSettings(record);
    // A mode that somebody chose stays with the thread. The one that Catervas or the program starts in is not noted.
    const modeId = modeIn(record.options)?.id ?? getAdapter(record.spec.harness.id)?.askMode?.option;
    let chosenMode = modeId === undefined ? undefined : typeof record.spec.settings[modeId] === "string" ? settings[modeId] : undefined;
    const replaced = choices.inPlaceOf === undefined ? null : this.store.getSession(agentId, choices.inPlaceOf);
    if (replaced && modeId !== undefined) {
      const mode = this.threadSettings(record, replaced.id)[modeId] ?? this.modeLeftByHarness(agentId, replaced.id)?.find((option) => option.id === modeId)?.value;
      if (mode) settings[modeId] = chosenMode = mode;
    }
    // The options are learnt from the harness, so the very first conversation may not know them yet.
    if (choices.effort !== undefined) this.withEffort(record, settings, choices.effort);
    const modelKnown = choices.model !== undefined && this.withChoice(record, settings, "model", choices.model);
    let opened: { sessionId: string; options?: HarnessOption[]; stale?: boolean };
    // The id is chosen first, so that Catervas's own tools are told it when the conversation opens.
    const id = newId("ses");
    // The workspace's context as it is now, so that a change since the agent started reaches this conversation.
    this.writeContext(record.spec);
    // The model that the thread starts on goes with the opening, so that the conversation is never on another one.
    const named = namedModel(record.spec.harness.id, this.homeReader(agentId));
    const opening = openingSettings(record.spec.harness.id, settings, record.options.find(isModelOption), named, choices.model);
    try {
      opened = await this.threadRest.open(() => client.request("session.new", { settings: opening, conversation: id }));
    } catch (error) {
      const harness = getAdapter(record.spec.harness.id)?.displayName ?? "The harness";
      const said = (error as Error).message;
      if (/auth|sign.?in|log.?in/i.test(said)) {
        throw new CatervasError(
          401,
          `${harness} is not signed in for ${record.spec.name}. Sign it in from this agent's own settings, under Agent program, then try again.`,
        );
      }
      if (error instanceof RequestRefused) {
        // A harness that is set up in a terminal does not say that it is not
        // signed in. A program with no model chosen can answer only "Internal error:
        // storage_unavailable". So when such a harness refuses to open a
        // conversation, the person is pointed to its setup, and told what it said.
        if (this.live.get(agentId)?.signInMethods.some((method) => method.terminal)) {
          throw new CatervasError(
            401,
            `${harness} could not open a conversation for ${record.spec.name}, most likely because it has not been set up yet. Set it up from this agent's own settings, under Agent program, then try again. (${harness} said: ${said})`,
          );
        }
        throw new CatervasError(502, `${harness} could not open a conversation: ${said}`);
      }
      throw error;
    }
    const harnessSessionId = opened.sessionId;
    // A change came while the program opened it, so it has the values from before. See `applyLive`.
    if (opened.stale === true) this.liveState(agentId).stale.add(harnessSessionId);
    let options = opened.options;
    const initial = options?.find(isModelOption);
    const saved = settings[initial?.id ?? "model"];
    const requested = choices.model ?? startingModel(record.spec.harness.id, initial?.choices ?? [], saved, named);
    if (!modelKnown && requested !== undefined && requested !== initial?.value && initial?.choices.some(item => item.value === requested)) {
      const reply = (await client
        .request("session.setOption", { sessionId: harnessSessionId, configId: initial.id, value: requested })
        .catch(() => null)) as { options?: HarnessOption[] } | null;
      if (Array.isArray(reply?.options) && reply.options.length > 0) options = reply.options;
    }
    const effort = options?.find(each => each.category === "thought_level" || (each.category == null && each.id === "effort"));
    if (effort) {
      // An agent that another agent made has an effort that fits its one job, so the starting effort is not put over it.
      const own = record.spec.made ? settings[effort.id] : undefined;
      const value = startingEffort(record.spec.harness.id, options?.find(isModelOption)?.value, effort.choices, choices.effort ?? own);
      if (value !== undefined && effort.value !== value) {
        const reply = (await client
          .request("session.setOption", { sessionId: harnessSessionId, configId: effort.id, value })
          .catch(() => null)) as { options?: HarnessOption[] } | null;
        if (Array.isArray(reply?.options) && reply.options.length > 0) options = reply.options;
      }
    }
    // The newest conversation opens with the agent's own choices. One opened with
    // an effort of its own leaves the options shown for the agent as they were,
    // so that the agent does not seem to have been set to that effort.
    if (Array.isArray(options) && options.length > 0 && ((choices.effort === undefined && choices.model === undefined && !replaced) || record.options.length === 0)) {
      this.store.setOptions(agentId, options);
      this.changed(agentId);
    }
    const session: SessionRecord = {
      id,
      agentId,
      harnessSessionId,
      title: null,
      epoch: record.epoch,
      createdAt: Date.now(),
    };
    this.store.insertSession(session, record.spec.ownerId);
    const model = options?.find(isModelOption) ?? record.options.find(isModelOption);
    if (model || choices.model || settings.model) {
      const key = model?.id ?? "model";
      // A job keeps its model when it goes to an agent whose program does not offer it. Its runs then open with that
      // agent's own model: nobody reads along to choose one, and a thread that waits for a choice takes no message.
      const offered = initial?.choices.some(item => item.value === requested) ?? model?.choices.some(item => item.value === requested);
      const wanted = (offered ? requested : undefined) ?? settings[key] ?? model?.value;
      if (wanted) {
        this.store.setSessionChoice(agentId, id, key, wanted);
        const current = options?.find(isModelOption);
        const confirmed = current?.value === wanted && current.choices.some(item => item.value === wanted);
        const status = confirmed ? READY : current?.value ? "reported:" + current.value : UNKNOWN;
        this.store.setSessionChoice(agentId, id, MODEL_CHECK, status);
      }
    }
    this.noteThreadChoices(record, session.id, options);
    if (modeId !== undefined && chosenMode !== undefined) this.store.setSessionChoice(agentId, id, modeId, chosenMode);
    this.liveState(agentId).sessions.set(harnessSessionId, session.id);
    this.liveState(agentId).awake.set(session.id, Date.now());
    this.threadNews.add(agentId, session.id);
    return this.views.sessionView(record, session);
  }

  private readonly learning = new Map<string, Promise<AgentView>>();

  /**
   * Learn the modes, the models and the efforts of a running agent that opened no thread yet, so that the person can
   * choose before the first message. The program says them only when a conversation opens, so one is opened and
   * closed at once. It is no thread: nobody wrote in it, and the program keeps no record of it.
   */
  learnOptions(agentId: string): Promise<AgentView> {
    const going = this.learning.get(agentId);
    if (going) return going;
    const learn = (async () => {
      const record = this.record(agentId);
      const live = this.live.get(agentId);
      if (record.state !== "running" || !live?.client || record.options.length > 0) return this.get(agentId);
      const client = live.client;
      let opened: { sessionId: string; options?: HarnessOption[] };
      try {
        opened = await this.threadRest.open(() => client.request("session.new", { settings: this.sessionSettings(record), conversation: newId("ses") }));
      } catch {
        // The first thread meets the same fault, and says it to the person.
        return this.get(agentId);
      }
      live.deleted.add(opened.sessionId);
      if (live.canRest) void client.request("session.rest", { sessionId: opened.sessionId }, REST_TIMEOUT_MS).catch(() => undefined);
      // A thread that opened in the meantime said the same.
      if (this.record(agentId).options.length === 0 && Array.isArray(opened.options) && opened.options.length > 0) {
        const { id: program } = record.spec.harness;
        this.store.setOptions(agentId, opened.options.map((option) => {
          if (!isModelOption(option)) return option;
          const saved = record.spec.settings[option.id];
          const model = startingModel(program, option.choices, typeof saved === "string" ? saved : undefined, namedModel(program, this.homeReader(agentId)));
          return option.choices.some((choice) => choice.value === model) ? { ...option, value: model! } : option;
        }));
      }
      return this.changed(agentId);
    })().finally(() => this.learning.delete(agentId));
    this.learning.set(agentId, learn);
    return learn;
  }

  /**
   * A conversation that ended when the agent was stopped, picked up again
   * where the harness still holds it. From then on it is an ordinary open
   * conversation of the agent's current run.
   */
  private resume(record: AgentRecord, session: SessionRecord): Promise<SessionRecord> {
    const agentId = record.spec.id;
    const key = `${agentId}/${session.id}`;
    const already = this.resuming.get(key);
    if (already) return already;
    const attempt = (async () => {
      await this.goingToRest.get(key);
      const client = this.client(agentId);
      if (!this.liveState(agentId).canResume) {
        throw new CatervasError(409, "This conversation ended when the agent was stopped. Start a new one.");
      }
      let loaded: { options?: HarnessOption[]; ownTitle?: boolean; stale?: boolean };
      try {
        loaded = await this.threadRest.open(() => client.request(
          "session.load",
          {
            sessionId: session.harnessSessionId,
            settings: this.sessionSettings(record, session),
            conversation: session.id,
            ...(this.store.hasOwnTitle(agentId, session.id) && { titled: true }),
          },
          this.loadTimeoutMs,
        ));
      } catch (error) {
        if (error instanceof CatervasError) throw error;
        // Only a refusal by the harness means the conversation is gone. A slow
        // or broken link says nothing about it, so the message fails and the
        // conversation is left for another try.
        if (error instanceof RequestRefused) {
          throw new CatervasError(
            409,
            "This conversation could not be picked up again after the agent was stopped. Start a new one.",
          );
        }
        throw new CatervasError(
          502,
          `This conversation could not be picked up just now: ${(error as Error).message} Your message was not sent. Try again in a moment.`,
        );
      }
      // A job's run has an effort of its own, which is not shown as the agent's.
      const ofRun = this.store.runSession(agentId, session.id) !== null && record.options.length > 0;
      if (Array.isArray(loaded.options) && loaded.options.length > 0 && !ofRun) {
        this.store.setOptions(agentId, this.keepAgentChoices(record, loaded.options));
      }
      this.noteThreadChoices(record, session.id, loaded.options);
      if (loaded.stale === true) this.liveState(agentId).stale.add(session.harnessSessionId);
      else this.liveState(agentId).stale.delete(session.harnessSessionId);
      // The pick-up gave the conversation the key of now.
      this.liveState(agentId).keyOf.delete(session.harnessSessionId);
      this.store.setSessionEpoch(agentId, session.id, record.epoch);
      this.liveState(agentId).sessions.set(session.harnessSessionId, session.id);
      this.liveState(agentId).awake.set(session.id, Date.now());
      // Noted with the title that is shown, so that a load still renames no thread.
      const shown = this.store.getSession(agentId, session.id)?.title;
      if (loaded.ownTitle === true && shown && !this.store.hasOwnTitle(agentId, session.id)) {
        this.append(agentId, session.id, { type: "title.update", title: shown, own: true });
      }
      this.changed(agentId);
      return { ...session, epoch: record.epoch };
    })();
    this.resuming.set(key, attempt);
    void attempt.catch(() => undefined).then(() => this.resuming.delete(key));
    return attempt;
  }

  /** Send a message in a conversation. */
  async prompt(
    agentId: string,
    sessionId: string,
    text: string,
    uploads: readonly string[] = [],
    automatic?: AutomaticMessage,
    keepsQuestions = false,
  ): Promise<void> {
    this.keptSession(agentId, sessionId);
    // This message goes on with the thread in place of the continuation after a limit, if it arrives.
    const waited = this.limitResumes.take(sessionId);
    try {
      await this.deliverPrompt(agentId, sessionId, text, uploads, automatic, keepsQuestions);
    } catch (error) {
      if (waited && this.store.getSession(agentId, sessionId) && !this.live.get(agentId)?.busy.has(sessionId)) this.limitResumes.restore(waited);
      throw error;
    }
  }

  /** A conversation that a message can still go to. */
  private keptSession(agentId: string, sessionId: string): SessionRecord {
    const session = this.store.getSession(agentId, sessionId);
    if (!session) throw new CatervasError(404, "There is no conversation with that id.");
    if (this.deletingOld.has(`${agentId}/${sessionId}`)) throw new CatervasError(409, "This conversation is old, and Catervas deletes it now. Start a new one.");
    return session;
  }

  /**
   * Send a message that the person did not write in the chat, such as the answers from a card or a notice of
   * Catervas. The other cards of questions in the conversation stay open; what the person writes closes them.
   */
  private promptBeside(agentId: string, sessionId: string, text: string): Promise<void> {
    return this.prompt(agentId, sessionId, text, [], undefined, true);
  }

  /**
   * Mark the message that `send` gives to the agent's runner as one that keeps the open cards of questions. The
   * runner makes the message's event, and one from before this mark cannot carry it, so `ingest` adds it.
   */
  private async keepingOpenQuestions<T>(agentId: string, sessionId: string, send: () => Promise<T>): Promise<T> {
    const key = `${agentId} ${sessionId}`;
    this.keepingQuestions.add(key);
    try {
      return await send();
    } catch (error) {
      // The message did not go, so the mark must not stay for the next one, which the person can write.
      this.keepingQuestions.delete(key);
      throw error;
    }
  }

  /**
   * Send a message that nobody would send again, such as the note to go on after a restart. While other threads use
   * the computer's memory, it waits and tries again for up to an hour, as long as `still` says that it is wanted.
   */
  private async whenMemory(send: () => Promise<void>, still: () => boolean): Promise<void> {
    const until = Date.now() + MEMORY_WAIT_MS;
    for (;;) {
      try {
        return await send();
      } catch (error) {
        if (!(error instanceof TooLittleMemory) || Date.now() >= until) throw error;
        await new Promise((resolve) => setTimeout(resolve, this.threadRest.times.retryMs).unref());
        if (this.detaching || !still()) return;
      }
    }
  }

  private async deliverPrompt(...message: Parameters<AgentManager["deliverNow"]>): Promise<void> {
    const key = `${message[0]}/${message[1]}`;
    // A thread with a message on its way does not go to rest.
    this.delivering.set(key, (this.delivering.get(key) ?? 0) + 1);
    try {
      await this.deliverNow(...message);
    } finally {
      const left = this.delivering.get(key)! - 1;
      if (left > 0) this.delivering.set(key, left);
      else {
        this.delivering.delete(key);
        this.whenQuiet(message[0]);
      }
    }
  }

  /** Threads that a message is on its way to, and threads that are being closed for a rest, by agent and thread. */
  private readonly delivering = new Map<string, number>();
  private readonly goingToRest = new Map<string, Promise<boolean>>();

  /** The threads open in an agent program in which nothing goes on, for the rest (thread-rest.ts). */
  private quietThreads(): OpenThread[] {
    const quiet: OpenThread[] = [];
    for (const [agentId, live] of this.live) {
      if (!live.canRest || !live.canResume || !live.client || live.client.isClosed || live.awake.size === 0) continue;
      const waiting = new Set(waitingSessions(live, Date.now()));
      const asked = new Set([...live.permissions.values()].map((permission) => permission.sessionId));
      for (const [sessionId, lastUsed] of live.awake) {
        if (live.busy.has(sessionId) || waiting.has(sessionId) || asked.has(sessionId) || this.delivering.has(`${agentId}/${sessionId}`)) continue;
        quiet.push({ agentId, sessionId, lastUsed, job: this.store.runSession(agentId, sessionId) !== null });
      }
    }
    return quiet;
  }

  /** Close a quiet thread in its agent program. Its next message picks it up again. */
  private restThread(agentId: string, sessionId: string, gently: boolean, forMessage = false): Promise<boolean> {
    const key = `${agentId}/${sessionId}`;
    const record = this.store.getAgent(agentId);
    const session = this.store.getSession(agentId, sessionId);
    const live = this.live.get(agentId);
    if (!record || !session || !live?.client || session.epoch !== record.epoch) {
      live?.awake.delete(sessionId);
      return Promise.resolve(false);
    }
    const client = live.client;
    // A message that is on its way keeps a thread awake. `forMessage` is that message itself, which asks for the rest.
    if (live.busy.has(sessionId) || (this.delivering.has(key) && !forMessage) || this.goingToRest.has(key)) return Promise.resolve(false);
    // The program has no record of a thread without a message, so it could not be picked up again.
    if (!this.store.hasUserMessage(agentId, sessionId)) {
      live.awake.set(sessionId, Date.now());
      return Promise.resolve(false);
    }
    // The number of the agent's run with a minus says "at rest in this run". After a restart it is a past run like any other.
    this.store.setSessionEpoch(agentId, sessionId, -record.epoch);
    const lastUsed = live.awake.get(sessionId) ?? Date.now();
    live.awake.delete(sessionId);
    let holding = false;
    const work = client
      .request("session.rest", { sessionId: session.harnessSessionId, gently }, REST_TIMEOUT_MS)
      .then((answer: { outcome?: string }) => {
        if (answer?.outcome === "unsupported") live.canRest = false;
        holding = answer?.outcome === "holding";
        return answer?.outcome === "rested";
      })
      .catch((error: Error) => {
        // No answer in time: the program still closes the thread. The runner lets its next message wait for that end.
        return !(error instanceof RequestRefused) && !client.isClosed;
      })
      .then((rested) => {
        if (!rested && this.store.getSession(agentId, sessionId)?.epoch === -record.epoch) {
          this.store.setSessionEpoch(agentId, sessionId, record.epoch);
          // One in which something goes on is looked at again only after the whole time.
          live.awake.set(sessionId, holding ? lastUsed : Date.now());
        }
        // Its next message picks it up with the configuration of then.
        if (rested) live.stale.delete(session.harnessSessionId);
        if (rested) live.keyOf.delete(session.harnessSessionId);
        return rested;
      })
      .finally(() => this.goingToRest.delete(key));
    this.goingToRest.set(key, work);
    return work;
  }

  /** The message with its files, which are saved in the agent's project folder. It says where they are. */
  private async withFiles(spec: AgentSpec, text: string, files: AttachmentFile[]): Promise<string> {
    if (files.length === 0) return text;
    const saved = await this.attachments.save(spec.id, files);
    const seen = this.runtime(spec).view(spec).workspace;
    // An agent in a workspace gives a changed file back with give_file; one in none has no such tool.
    return `${text.trim()}${text.trim() === "" ? "" : "\n\n"}${attachmentNote(saved, seen, Boolean(spec.group))}`;
  }

  /**
   * Wait for the repository of an empty project folder, which can take minutes. A message that the agent would refuse
   * in any case, because it does not run or still writes in this thread, starts no copy. The files of a message are
   * saved in the project folder later: a folder that holds a file gets no repository.
   */
  private async waitForRepository(agentId: string, sessionId: string): Promise<void> {
    const live = this.live.get(agentId);
    const takes = live?.client?.isClosed === false && !live.busy.has(sessionId) && this.store.getAgent(agentId)?.state !== "stopping";
    if (takes || this.modelMoves.has(agentId)) await this.projectRepositories.beforeMessage(agentId);
  }

  /** Threads whose message is past the check below and has not reached the agent's program yet. */
  private readonly handing = new Set<string>();

  private async deliverNow(...message: Parameters<AgentManager["handToProgram"]>): Promise<void> {
    const [agentId, sessionId] = message;
    // First of all, because the agent can stop, start again or be deleted meanwhile. Everything below is read after it.
    await this.waitForRepository(agentId, sessionId);
    await this.takeBetterModelSource(agentId);
    await this.liveChanges.get(agentId)?.catch(() => undefined);
    await this.goingToRest.get(`${agentId}/${sessionId}`);
    const { spec } = this.record(agentId);
    const key = `${agentId}/${sessionId}`;
    // Two messages that waited for the same copy go on at the same moment. The second one changes nothing.
    if (this.handing.has(key)) throw new CatervasError(STILL_WORKING_STATUS, `${spec.name} still works on the last message of this thread.`);
    this.handing.add(key);
    try {
      // After the check, so that one message alone gives the thread its changed configuration.
      await this.freshen(agentId, sessionId);
      await this.handToProgram(...message);
    } finally {
      this.handing.delete(key);
    }
  }

  private async handToProgram(agentId: string, sessionId: string, text: string, uploads: readonly string[] = [], automatic?: AutomaticMessage, keepsQuestions = false): Promise<void> {
    const record = this.record(agentId);
    const stored = this.keptSession(agentId, sessionId);
    this.requireModel(record, sessionId);
    // Before anything is written into the project folder of an agent that cannot take it. An agent that stops still
    // has its program for a moment, and a message given to it then would be cut off.
    if (record.state === "stopping") throw new CatervasError(409, NOT_RUNNING);
    this.client(agentId);
    // Writing in a conversation from before a restart picks it up again, where the harness can.
    const session = stored.epoch === record.epoch ? stored : await this.resume(record, stored);
    if (this.live.get(agentId)?.busy.has(sessionId)) {
      throw new CatervasError(STILL_WORKING_STATUS, `${record.spec.name} still works on the last message of this thread.`);
    }
    const files = this.uploads.claim(agentId, uploads);
    let sent = await this.withFiles(record.spec, text, files);
    const first = !this.store.hasUserMessage(agentId, sessionId);
    // The first message of a conversation in a workspace also says what is going on there now, and which pages hold
    // the workspace's knowledge, so that the agent does not start blind. A run of a job or a loop gets only the project
    // description, the memory and the start of a few lessons (owner, 22 December 2026): its steps say what to do, and it must do exactly that, but
    // without the memory a daily job met faults that the workspace already knew.
    // A command to the agent's program, such as /compact, is left as it is too: what follows its name are its arguments.
    const delivery = this.contextSession(agentId, sessionId);
    let stamp: typeof delivery.stamp;
    let given = new Map<string, number>();
    if (record.spec.group && takesWorkspaceNote(text)) {
      if (this.store.runSession(agentId, sessionId) !== null) {
        if (first) sent = withWorkspaceNote(sent, this.runNoteFor(record.spec, sessionId, record.spec.group.groupId, text));
      } else {
        const current = this.workspaceNoteFor(record.spec, sessionId, record.spec.group.groupId, text, delivery.stamp);
        // Only what the person writes needs an answer in the list of requests, not an answer card or a notice of Catervas.
        const answer = !first && !automatic && !keepsQuestions ? this.threads.answerNote(agentId, sessionId) : "";
        sent = withWorkspaceNote(sent, [current.note, answer].filter((each) => each.trim() !== "").join("\n\n"));
        stamp = current.stamp;
        given = current.read;
      }
    } else if (!record.spec.group && takesWorkspaceNote(text)) {
      const { note, github } = this.looseGitHubNote(record.spec, delivery.stamp?.github);
      sent = withWorkspaceNote(sent, note);
      stamp = { github };
    }
    if (automatic && !this.automaticEnabled(agentId, automatic)) return;
    await this.checkModel(record, session);
    await this.checkMode(session);
    this.lastPrompts.set(`${agentId} ${sessionId}`, { text, ...(automatic && { automatic }), ...(keepsQuestions && { keepsQuestions }) });
    // Before the message goes, because the agent can call a tool at once.
    const readBefore = new Map([...given.keys()].map((id) => [id, delivery.guides.get(id)]));
    for (const [id, version] of given) delivery.guides.set(id, version);
    const send = () => this.sendToRunner(agentId, session.harnessSessionId, sent, automatic);
    await (keepsQuestions || automatic ? this.keepingOpenQuestions(agentId, sessionId, send) : send())
      .catch((error: Error) => {
        for (const [id, version] of readBefore) version === undefined ? delivery.guides.delete(id) : delivery.guides.set(id, version);
        // Two windows can send at the same moment. The later message waits in its window for the end of this reply.
        if (error.message === STILL_WORKING) throw new CatervasError(STILL_WORKING_STATUS, `${record.spec.name} still works on the last message of this thread.`);
        throw error;
      });
    if (stamp !== undefined) delivery.stamp = stamp;
    if (text.trimStart().startsWith("/compact")) {
      delivery.guides.clear();
      delete delivery.stamp;
    }
    // The files are the agent's now; the copies waiting for this message are not needed again.
    this.uploads.forget(uploads);
    // Read again: the harness may have named the conversation while the message was on its way.
    if (session.title === null && this.store.getSession(agentId, sessionId)?.title === null) {
      // Until the harness names the conversation, it goes by the start of the first message.
      this.store.setSessionTitle(agentId, sessionId, shortTitle(text.trim() === "" ? files[0]?.name ?? text : titleOfMessage(text)));
      this.threadNews.add(agentId, sessionId);
    }
  }

  /**
   * Give a message to the agent's turn that is going in a conversation, which it reads at its next pause, such as
   * after a tool has finished, and works on without stopping (owner, 5 December 2026). The turn stays one turn: the
   * conversation is busy until the steered work is over too, so a waiting message, a job's next step or a notice
   * still waits for its end. When the turn ended on the way, the message is sent as an ordinary one, and the answer
   * says "sent". A harness that cannot steer is refused, and the dashboard keeps the message waiting instead.
   */
  async steer(agentId: string, sessionId: string, text: string, uploads: readonly string[] = []): Promise<"steered" | "sent"> {
    const record = this.record(agentId);
    const stored = this.store.getSession(agentId, sessionId);
    if (!stored) throw new CatervasError(404, "There is no conversation with that id.");
    const live = this.liveState(agentId);
    if (record.state !== "running" || stored.epoch !== record.epoch || !live.busy.has(sessionId)) {
      // Nothing is going in it, so the message starts the next reply as any message does.
      await this.prompt(agentId, sessionId, text, uploads);
      return "sent";
    }
    if (!live.canSteer) {
      throw new CatervasError(409, `${record.spec.name}'s agent program cannot read a message in the middle of its work. The message waits until it has finished.`);
    }
    if (text.trim() === "" && uploads.length === 0) throw new CatervasError(400, "Write a message to send.");
    const sent = await this.withFiles(record.spec, text, this.uploads.claim(agentId, uploads));
    await this.checkModel(record, stored);
    await this.checkMode(stored);
    let answer: { outcome?: SteerOutcome } | undefined;
    try {
      answer = await this.client(agentId).request("session.steer", { sessionId: stored.harnessSessionId, text: sent });
    } catch (error) {
      // The program refused the message, such as in the moment before it knows which turn is going.
      if (error instanceof RequestRefused) throw new CatervasError(409, `The message did not reach ${record.spec.name}: ${(error as Error).message}`);
      throw error;
    }
    if (answer?.outcome === "injected") {
      this.limitResumes.clear(sessionId);
      this.uploads.forget(uploads);
      return "steered";
    }
    if (answer?.outcome === "idle") {
      // The turn ended while the message was on its way, so nothing was sent: it starts the next reply instead.
      await this.prompt(agentId, sessionId, text, uploads);
      return "sent";
    }
    // "unsupported", or a runner from before steering, which answers nothing for a request it does not know.
    live.canSteer = false;
    this.changed(agentId);
    throw new CatervasError(409, `${record.spec.name}'s agent program cannot read a message in the middle of its work. The message waits until it has finished.`);
  }

  /**
   * Hand the agent Catervas's notices as one message, and note their numbers as accepted once the agent's runner
   * has taken it. A hand-over of only numbers accepted before is ignored, so that a notice engine that went down
   * after the agent took the message, and before it wrote that down, can safely hand it over again. A message
   * that could not be sent is not noted, so it is never lost by being taken for a repeat.
   */
  async promptNotices(agentId: string, sessionId: string, text: string, messageIds: number[]): Promise<"accepted" | "repeat"> {
    const seen = this.store.acceptedTeamMessages(agentId, messageIds);
    if (messageIds.length > 0 && messageIds.every((id) => seen.has(id))) return "repeat";
    await this.promptBeside(agentId, sessionId, text);
    this.store.acceptTeamMessages(agentId, messageIds, sessionId, Date.now());
    return "accepted";
  }

  /** Stop a reply because the person asked. The turn is theirs to start again, so it is never carried on. */
  async cancel(agentId: string, sessionId: string): Promise<void> {
    if (this.store.getSession(agentId, sessionId)) this.limitResumes.clear(sessionId);
    // Nothing goes on in a thread at rest, so there is nothing to stop.
    if (this.liveSession(agentId, sessionId).epoch < 0) return;
    if (this.liveState(agentId).busy.has(sessionId)) {
      this.store.noteInterrupted(agentId, sessionId, "person", null);
    }
    // Stopping the reply of a job's run ends the run, or it would send the step again.
    this.jobs.onCancelled(agentId, sessionId);
    await this.endTurn(agentId, sessionId);
  }

  /** Ask the harness to end the turn that is open in a conversation. */
  private async endTurn(agentId: string, sessionId: string): Promise<void> {
    const session = this.liveSession(agentId, sessionId);
    await this.client(agentId).request("session.cancel", {
      sessionId: session.harnessSessionId,
    });
  }

  /**
   * Delete a conversation and everything said in it. A reply still being
   * written in it is stopped first, and anything the harness says in it
   * afterwards is not kept.
   */
  async deleteSession(agentId: string, sessionId: string): Promise<void> {
    const record = this.record(agentId);
    const session = this.store.getSession(agentId, sessionId);
    if (!session) throw new CatervasError(404, "There is no conversation with that id.");
    const live = this.liveState(agentId);
    this.limitResumes.clear(sessionId);
    // Before the reply is stopped, because its end sends what waits.
    this.waitingMessages.forget(agentId, sessionId);
    // A run that was using this conversation ends, before the reply in it is stopped.
    this.jobs.onSessionDeleted(agentId, sessionId);
    this.notices.onSessionDeleted(agentId, sessionId);
    const running = this.live.get(agentId)?.client?.isClosed === false;
    if (running && session.epoch === record.epoch) await this.endTurns(agentId, [sessionId]);
    // Note the harness's id before the conversation goes, so that a late reply
    // in it is dropped instead of being kept without a conversation.
    if (Math.abs(session.epoch) === record.epoch) {
      live.deleted.add(session.harnessSessionId);
      live.sessions.delete(session.harnessSessionId);
    }
    // The program closes it as well, which gives its memory back. One that cannot close stays until the agent stops.
    if (running && session.epoch === record.epoch && live.canRest) {
      void live.client!.request("session.rest", { sessionId: session.harnessSessionId }, REST_TIMEOUT_MS).catch(() => undefined);
    }
    live.busy.delete(sessionId);
    live.contextSessions.delete(sessionId);
    live.awake.delete(sessionId);
    for (const [id, permission] of live.permissions) {
      if (permission.sessionId === sessionId) live.permissions.delete(id);
    }
    this.store.deleteSession(agentId, sessionId);
    this.emptyJournalSoon();
    // The Schedule leads to the conversations of runs, so it must hear that this one is gone.
    this.jobs.refresh();
    this.openChatQuestions.delete(agentId);
    this.changed(agentId);
    this.threadNews.add(agentId, sessionId);
  }

  /**
   * The conversations that nobody used since a moment, for the deletion of old data (storage.ts). One that waits for
   * the person, works, waits for a merge, or has an open request stays, however old it is.
   */
  async oldConversations(before: number): Promise<{ old: OldConversation[]; kept: number }> {
    const old: OldConversation[] = [];
    let kept = 0;
    for (const { spec } of this.store.listAgents()) {
      let looked = 0;
      for (const session of this.store.listSessions(spec.id)) {
        const lastActiveAt = session.lastActiveAt ?? session.createdAt;
        if (lastActiveAt >= before) continue;
        if (this.mayGo(spec, session.id)) old.push({ agentId: spec.id, sessionId: session.id, programId: session.harnessSessionId, lastActiveAt });
        else kept += 1;
        if (++looked % 50 === 0) await new Promise((resolve) => setImmediate(resolve));
      }
    }
    return { old, kept };
  }

  private mayGo(spec: AgentSpec, sessionId: string): boolean {
    // A message on its way leaves no mark in the conversation until the agent's program takes it.
    if (this.delivering.has(`${spec.id}/${sessionId}`) || this.waitingMessages.has(spec.id, sessionId)) return false;
    const requests = this.store.threadRequests(spec.id, sessionId);
    if (requests.some(requestIsOpen)) return false;
    const state = this.threads.stateOf(spec.id, sessionId, requests);
    if (!state.settled && state.reason !== "idle") return false;
    return ![...this.liveState(spec.id).permissions.values()].some((permission) => permission.sessionId === sessionId);
  }

  /** How many bytes each conversation holds in the database, by agent and conversation id. */
  async conversationBytes(): Promise<Map<string, number>> {
    const all = new Map<string, number>();
    for (const { spec } of this.store.listAgents()) {
      for (let after: number | null = -1; after !== null; ) {
        const part = this.store.conversationBytes(spec.id, after, 5_000);
        for (const { sessionId, bytes } of part.bytes) {
          const key = conversationKey(spec.id, sessionId);
          all.set(key, (all.get(key) ?? 0) + bytes);
        }
        after = part.next;
        await new Promise((resolve) => setImmediate(resolve));
      }
    }
    return all;
  }

  /** Old conversations that are being deleted now. A message to one is refused, so that it never lands in half of it. */
  private readonly deletingOld = new Set<string>();

  /**
   * Delete an old conversation, and give way to everybody else afterwards. Refused when somebody used it meanwhile.
   * It goes in one step, so that it is there whole or not at all. Only a very long one goes in parts that give way.
   */
  async deleteOldConversation({ agentId, sessionId, lastActiveAt }: OldConversation): Promise<void> {
    const record = this.store.getAgent(agentId);
    const session = this.store.getSession(agentId, sessionId);
    if (!record || !session) return;
    if ((this.store.lastActiveAt(agentId, sessionId) ?? session.createdAt) !== lastActiveAt || !this.mayGo(record.spec, sessionId)) {
      throw new CatervasError(409, "Somebody used this conversation in the meantime, so it stays.");
    }
    const giveWay = () => new Promise((resolve) => setImmediate(resolve));
    const key = `${agentId}/${sessionId}`;
    this.deletingOld.add(key);
    try {
      if (this.store.hasMoreEvents(agentId, sessionId, LONG_CONVERSATION)) {
        while (this.store.deleteSomeEvents(agentId, sessionId, 1_000) === 1_000) await giveWay();
      }
      await this.deleteSession(agentId, sessionId);
    } finally {
      this.deletingOld.delete(key);
    }
    await giveWay();
  }

  private journalTimer: NodeJS.Timeout | undefined;

  /**
   * The words of a deleted thread stay in the journal beside the database until the journal is written into it. That
   * happens a moment after the last of several deletions, once for all of them.
   */
  private emptyJournalSoon(after = JOURNAL_AFTER_MS): void {
    clearTimeout(this.journalTimer);
    // A deletion can end while Catervas closes.
    if (this.detaching) return;
    this.journalTimer = setTimeout(() => {
      let done = false;
      try {
        done = this.store.emptyJournalNow();
      } catch {
        // The disk is full, for example. An error in a timer would end Catervas.
      }
      // Another program can read the database now, too. So it is tried again later.
      if (!done) this.emptyJournalSoon(JOURNAL_AGAIN_MS);
    }, after);
    this.journalTimer.unref();
  }

  /** Give the room of deleted rows back to the disk, in small steps. Answers how many bytes stay free in the database. */
  async giveBackRoom(): Promise<number> {
    for (;;) {
      const { free, more } = this.store.giveBackRoom(500);
      if (!more) {
        this.store.emptyJournal();
        return free;
      }
      await new Promise((resolve) => setImmediate(resolve));
    }
  }

  async resolvePermission(
    agentId: string,
    permissionId: string,
    optionId: string | null,
    /** For a job's question answered with Ask for changes: what to change. Beside a no to a step: what to do instead. */
    note?: string,
  ): Promise<void> {
    this.record(agentId);
    // A question from a job's Ask a person step is answered by the run.
    if (permissionId.startsWith(JOB_QUESTION)) {
      this.jobs.answer(agentId, permissionId, optionId, note);
      return;
    }
    const words = note?.trim() ?? "";
    const asked = this.liveState(agentId).permissions.get(permissionId);
    const chosen = asked?.options.find((option) => option.id === optionId);
    // Beside a yes, the agent can be done with the step before it reads the words.
    if (words !== "" && asked && !chosen?.kind.startsWith("reject")) throw new CatervasError(400, "Words for the agent go only with a no. To say more beside a yes, send a message.");
    const instead = async () => {
      if (words !== "" && asked?.sessionId) await this.sayInstead(agentId, asked.sessionId, words, asked.toolKind === "switch_mode" || /\btell\b/i.test(chosen!.label));
    };
    // A question Catervas itself asked is answered here, not by the harness.
    if (permissionId.startsWith(OWNER_QUESTION)) {
      if (!this.ownerQuestions.has(permissionId)) {
        throw new CatervasError(404, "That approval request is no longer waiting.");
      }
      this.settleOwnerQuestion(permissionId, optionId);
      await instead();
      return;
    }
    const { resolved } = await this.client(agentId).request("permission.resolve", {
      id: permissionId,
      optionId,
    });
    if (!resolved) throw new CatervasError(404, "That approval request is no longer waiting.");
    await instead();
  }

  /**
   * Give the agent what the person wrote beside a no. An agent that goes on after the no reads it in its work. A no
   * that ends the reply, such as one to a plan, and a program that reads nothing while it works, get it as the next message.
   */
  private async sayInstead(agentId: string, sessionId: string, text: string, ends: boolean): Promise<void> {
    if (!ends) {
      const before = this.store.maxSeq(agentId);
      try {
        await this.steer(agentId, sessionId, text);
        return;
      } catch (error) {
        // Without an answer the program possibly has the words, and given again it can read them twice.
        if (!(error instanceof CatervasError)) {
          if (!this.store.personWordsAfter(agentId, sessionId, before).some((said) => said.trim() === text)) {
            this.noteProblem(agentId, sessionId, `Catervas does not know whether the words beside your no arrived: “${text}” Read the end of the thread, then send them again if the agent does not have them.`);
          }
          return;
        }
        // The no counts already, so the words are not lost: they wait for the end of the reply.
      }
    }
    const key = `${agentId} ${sessionId}`;
    this.waitingAnswers.set(key, [...(this.waitingAnswers.get(key) ?? []), { text }]);
    if (!this.busyIn(agentId, sessionId)) this.sendWaitingAnswers(agentId, sessionId);
  }

  // ---- internals --------------------------------------------------------

  private record(id: string): AgentRecord {
    const record = this.store.getAgent(id);
    if (!record) throw new CatervasError(404, "There is no agent with that id.");
    return record;
  }

  private async detect(adapter: HarnessAdapter, refresh = false): Promise<DetectedHarness | null> {
    const cached = this.detections.get(adapter.id);
    if (!refresh && cached && Date.now() - cached.at < DETECTION_TTL_MS) return cached.found;
    const found = await adapter.detect(this.host);
    this.detections.set(adapter.id, { at: Date.now(), found });
    return found;
  }

  /** The adapter for a harness and where it is installed, or a plain reason why it cannot be used. */
  private async usable(
    harnessId: string,
    runtime: AgentSpec["runtime"]["type"],
  ): Promise<{ adapter: HarnessAdapter; detected: DetectedHarness }> {
    const adapter = getAdapter(harnessId);
    const left = retiredProgram(harnessId);
    if (left !== null) throw new CatervasError(400, retiredProgramWords(left));
    if (!adapter) throw new CatervasError(400, `Catervas does not know an agent program called "${harnessId}".`);
    if (adapter.unsupported !== undefined) throw new CatervasError(400, adapter.unsupported);
    // One press can ask for the same program several times: for the workspace, for its agent and for the sign-in. Each
    // look starts the program, so one that was found a moment ago is not looked for again.
    const last = this.detections.get(adapter.id);
    const detected = last?.found && Date.now() - last.at < JUST_FOUND_MS ? last.found : await this.detect(adapter, true);
    if (runtime === "docker") {
      // In a container the harness is installed into the agent's own image, so
      // it need not be on this machine. If it is, the same version is used.
      if (!adapter.docker) {
        throw new CatervasError(400, `${adapter.displayName} cannot run in a container yet.`);
      }
      return { adapter, detected: { path: adapter.docker.bin, version: detected?.version ?? null } };
    }
    if (detected === null) {
      throw new CatervasError(400, `${adapter.displayName} is not installed on this machine.`);
    }
    return { adapter, detected };
  }

  private runtime(spec: AgentSpec): RuntimeDriver {
    const runtime = this.runtimes[spec.runtime.type];
    if (!runtime) {
      throw new CatervasError(
        400,
        spec.runtime.type === "docker"
          ? "Docker was not found, or it is not running, so this agent cannot run in a container. Install and start Docker, then try again. An agent that runs on this computer needs no Docker."
          : `Catervas cannot run an agent in the place "${spec.runtime.type as string}".`,
      );
    }
    return runtime;
  }

  private client(agentId: string): RunnerClient {
    const client = this.live.get(agentId)?.client;
    if (!client || client.isClosed) {
      throw new CatervasError(409, NOT_RUNNING);
    }
    return client;
  }

  private liveSession(agentId: string, sessionId: string): SessionRecord {
    const record = this.record(agentId);
    const session = this.store.getSession(agentId, sessionId);
    if (!session) throw new CatervasError(404, "There is no conversation with that id.");
    if (session.epoch !== record.epoch && session.epoch !== -record.epoch) {
      throw new CatervasError(
        409,
        "This conversation ended when the agent was stopped. Start a new one.",
      );
    }
    return session;
  }

  /** Run one lifecycle operation at a time per agent. */
  private locked<T>(id: string, operation: () => Promise<T>): Promise<T> {
    const previous = this.locks.get(id) ?? Promise.resolve();
    const next = previous.then(operation, operation);
    const settled = next.catch(() => undefined);
    this.locks.set(id, settled);
    void settled.then(() => {
      if (this.locks.get(id) === settled) this.locks.delete(id);
    });
    return next;
  }

  /** The folders in an agent's workspace that are git repositories. */
  private repositories(agentId: string): string[] {
    return this.repositoryFolders.in(agentPaths(agentId, this.catervasHome).workspace);
  }

  /** What waits on the person while the agent is not running: the questions of a job's run. */
  private jobQuestions(agentId: string): PendingPermission[] {
    if (!this.jobs.asks(agentId)) return [];
    return [...this.liveState(agentId).permissions.values()].filter((permission) => permission.id.startsWith(JOB_QUESTION));
  }

  /** The questions each agent asked inside its chats that still wait, worked out again after each change to them. */
  // ---- threads (design "Threads: settled and unsettled work") ----

  /** What goes on in a conversation now, for the state of its thread. */
  private threadLiveFacts(agentId: string, sessionId: string, record = this.store.getAgent(agentId), withEnd = true): ThreadLiveFacts {
    if (!record) return { asking: false, busy: false, waitsOnStarted: false, helpersWorking: false, lastEnd: null, agentFailed: false };
    const live = record.state === "running" ? this.liveState(agentId) : null;
    const asking =
      (live !== null && [...live.permissions.values()].some((permission) => permission.sessionId === sessionId)) ||
      this.chatQuestions(agentId).some((question) => question.sessionId === sessionId);
    const waiting = live !== null && live.waiting.has(sessionId) && waitsOnResult(live, sessionId, Date.now()) ? live.waiting.get(sessionId)! : [];
    const lastEnd = withEnd ? this.store.lastTurnEnd(agentId, sessionId) : null;
    // Catervas goes on by itself with what it owes, unless the agent's program could not start.
    const cut = this.store.interruptedTurn(agentId, sessionId)?.source;
    return {
      asking,
      stoppedByRestart: cut === "closing" || (cut === "catervas" && record.state === "error" && !this.jobs.owns(agentId, sessionId)),
      busy: live !== null && live.busy.has(sessionId),
      waitsOnStarted: waiting.some((item) => item.kind !== "agent"),
      helpersWorking: waiting.some((item) => item.kind === "agent"),
      lastEnd: lastEnd?.event.type === "turn.end" ? lastEnd.event.reason : null,
      agentFailed: record.state === "error",
    };
  }

  /** The kinds of event that can change whether a thread is settled. */
  private static readonly THREAD_EVENTS = new Set(["turn.start", "turn.end", "permission.request", "permission.resolved", "question.asked", "question.answered", "waiting.update", "card.asked"]);

  /**
   * What changed in the threads, for the open dashboards (thread-news.ts). Each change to a value of `threadRow` or of
   * `sessionView` comes here, or tells of the whole agent with `changed`. One that does not shows after `checkThreads`.
   */
  private readonly threadNews = new ThreadNews((agentId, sessionId, whole) => {
    const groupId = this.store.getAgent(agentId)?.spec.group?.groupId;
    if (!groupId || this.listenerCount("threads") === 0) return;
    let text: string | undefined;
    const news = () => {
      try {
        return whole ? {} : this.newsOf(agentId, sessionId);
      } catch (error) {
        // Without the thread in the news, the dashboards read the lists whole.
        console.error(`Thread ${sessionId} could not be read for its news: ${(error as Error).message}`);
        return {};
      }
    };
    this.emit("threads", groupId, agentId, sessionId, () => (text ??= JSON.stringify({ type: "threads", groupId, agentId, sessionId, ...news() })));
    if ((this.pullRequestsAt.get(agentId) ?? 0) <= Date.now()) this.askPullRequestsAgain(agentId);
  }, () => void this.checkThreads());

  /**
   * Tell the dashboards what a read of each list would give now, as a short mark (thread-news.ts). A dashboard that missed
   * a change, for whatever reason, sees another mark and reads the list again.
   */
  async checkThreads(): Promise<void> {
    if (this.listenerCount("threads-check") === 0) return;
    for (const { spec } of this.store.listAgents()) {
      if (this.detaching) return;
      try {
        this.checkThreadsOf(spec.id);
      } catch (error) {
        console.error(`The lists of threads could not be compared: ${(error as Error).message}`);
      }
      // One agent can have thousands of threads. Other work goes between two agents.
      await new Promise((resolve) => setImmediate(resolve));
    }
  }

  private checkThreadsOf(agentId: string): void {
    // A reply that is written now moves the time of its thread with each word, which gives no news of its own.
    for (const sessionId of this.live.get(agentId)?.busy ?? []) this.threadNews.add(agentId, sessionId);
    this.threadNews.send();
    const record = this.store.getAgent(agentId);
    const groupId = record?.spec.group?.groupId;
    if (!record || !groupId) return;
    let text: string | undefined;
    const marks = () => ({ threads: listMark(this.agentThreads(record)), sessions: listMark(this.sessionRows(record, this.store.listSessions(agentId))) });
    this.emit("threads-check", groupId, agentId, () => (text ??= JSON.stringify({ type: "threadsCheck", groupId, agentId, at: ++this.threadNews.newest, ...marks() })));
  }

  /** The number of the newest news of a thread. A list of threads read now is as new as that (thread-news.ts). */
  get newestThreadNews(): number {
    return this.threadNews.newest;
  }

  /** One thread as both lists of threads hold it now, or null for one that was deleted. */
  private newsOf(agentId: string, sessionId: string): { at: number; thread: WorkspaceThread | null; session: SessionView | null } {
    const record = this.store.getAgent(agentId);
    const session = record && this.store.listedSession(agentId, sessionId);
    const row = record && session && {
      thread: this.threadRow(record, session, this.store.threadRequests(agentId, sessionId), this.store.threadMarks(agentId, sessionId), true, this.store.threadsHandedBy(agentId)),
      session: this.views.sessionView(record, session),
    };
    return { at: ++this.threadNews.newest, ...(row || { thread: null, session: null }) };
  }

  /** A thread's requests or state may have changed. */
  private tellThreads(agentId: string, sessionId: string): void {
    this.threadNews.add(agentId, sessionId);
    this.reportHandedThread(agentId, sessionId);
  }

  /** Each thread with a pull request that Catervas cannot see has another state now. */
  private tellUnseenThreads(): void {
    for (const { spec } of this.store.listAgents()) {
      for (const { id } of this.store.listSessions(spec.id)) {
        const { requests, otherPullRequests } = this.threads.view(spec.id, id);
        if ([...requests.flatMap((request) => request.pullRequests), ...otherPullRequests].some((pull) => pull.unseen)) this.tellThreads(spec.id, id);
      }
    }
  }

  /** The most threads opened with hand_to_agent that may be unsettled in one workspace at the same time. */
  static readonly MAX_HANDED_OPEN = 5;

  /**
   * hand_to_agent (gap 1 of "Threads: plan for the four gaps before the merge"; owner, 19 December 2026): an agent gives
   * work to another agent of its workspace. Catervas opens a new thread in that agent with the request recorded, and
   * tells the sender's thread the result once the new thread settles. A handed thread cannot hand work on again, and at
   * most five of them may be open in a workspace at once. Gives the new thread's id and the other agent's name.
   *
   * An agent in a container that hands work to one on this computer would reach the person's files through it. So the
   * person is asked first, whatever the approval setting, and the call answers at once with `asked`: the thread opens
   * when they say yes.
   */
  async handToAgent(fromAgentId: string, conversation: string | undefined, to: string, words: string): Promise<HandedOver> {
    const fromSession = this.currentConversation(fromAgentId, conversation);
    if (fromSession === null) throw new CatervasError(409, "Catervas cannot tell which thread this call came from, so it cannot hand work over.");
    const from = this.record(fromAgentId).spec;
    const groupId = from.group?.groupId;
    if (!groupId) throw new CatervasError(404, `${from.name} is in no workspace, so it has no other agents.`);
    const trimmed = words.trim();
    if (trimmed === "") throw new CatervasError(400, "Say what the other agent is to do.");
    if (trimmed.length > 4000) throw new CatervasError(400, "Keep the request to 4,000 characters; put the rest in a page and name it.");
    const members = this.workspaces.members(groupId);
    const wanted = to.trim().toLowerCase();
    const target = members.find((member) => member.id === to.trim() || member.name.toLowerCase() === wanted);
    if (!target) throw new CatervasError(404, `This workspace has no agent "${to}". Its agents: ${members.filter((member) => !member.jobsOnly && member.id !== fromAgentId).map((member) => member.name).join(", ") || "none besides you"}.`);
    if (target.id === fromAgentId) throw new CatervasError(400, "An agent cannot hand work to itself. Do it in this thread.");
    if (target.jobsOnly) throw new CatervasError(400, `${target.name} only runs jobs, so it takes no work handed over.`);
    if (this.store.threadMarks(fromAgentId, fromSession).from) {
      throw new CatervasError(409, "This thread came from hand_to_agent, so it cannot hand work on again. Do the work here, or tell the agent that handed it to you what you need.");
    }
    this.checkHandedOpen(groupId);
    if (from.runtime.type === "docker" && target.runtime.type !== "docker") {
      this.handOversAsked.set(groupId, (this.handOversAsked.get(groupId) ?? 0) + 1);
      void this.askToHandOver(from, fromSession, target, trimmed)
        .catch((error: Error) => this.tellThread(fromAgentId, fromSession, `From Catervas: the work was not handed to ${target.name}. ${error.message}`))
        .finally(() => this.handOversAsked.set(groupId, (this.handOversAsked.get(groupId) ?? 1) - 1));
      return { asked: true, agentName: target.name };
    }
    return this.openHandedThread(from, fromSession, target, trimmed);
  }

  /** Hand-overs that wait for the person's yes, by workspace. They count among the most that may be open. */
  private readonly handOversAsked = new Map<string, number>();

  /** Refuse one more hand-over in a workspace that has as many open as it may have. `mine` of them is the one that is checked. */
  private checkHandedOpen(groupId: string, mine = 0): void {
    const open = this.store
      .handedThreads(this.workspaces.members(groupId).map((member) => member.id))
      .filter((thread) => !thread.reported && this.store.getSession(thread.agentId, thread.sessionId) && !this.threads.stateOf(thread.agentId, thread.sessionId).settled);
    if (open.length + (this.handOversAsked.get(groupId) ?? 0) - mine >= AgentManager.MAX_HANDED_OPEN) {
      throw new CatervasError(409, `${AgentManager.MAX_HANDED_OPEN} threads handed between agents are open in this workspace already. Wait for one of them to settle, or do the work here.`);
    }
  }

  /** Ask the person whether work may go from a container to an agent on this computer, and do what they say. */
  private async askToHandOver(from: AgentSpec, fromSession: string, target: AgentSpec, words: string): Promise<void> {
    const choice = await this.askOwnerChoice(
      from.id,
      fromSession,
      `hand work to ${target.name}, which runs on this computer and not in a container. The work: ${words}`,
      "other",
      [
        { id: "allow", label: "Yes", kind: "allow_once" },
        { id: "reject", label: "No", kind: "reject_once" },
      ],
    );
    // Withdrawn, because the agent stopped or the thread is gone: nobody waits for it any more.
    if (choice === null) return;
    if (choice !== "allow") {
      this.tellThread(from.id, fromSession, `From Catervas: the person said no, so ${target.name} did not get the work you wanted to hand over with hand_to_agent. Do not ask for it again. Go on without it, or tell the person what is missing.`);
      return;
    }
    // The person can answer much later, when one of the two agents is in the workspace no more.
    const groupId = from.group!.groupId;
    const now = this.workspaces.members(groupId);
    const receiver = now.find((member) => member.id === target.id);
    if (!receiver || !now.some((member) => member.id === from.id)) throw new CatervasError(409, `${target.name} is not in this workspace any more.`);
    this.checkHandedOpen(groupId, 1);
    await this.openHandedThread(from, fromSession, receiver, words);
  }

  /** Open the thread that takes the work, with its request recorded. */
  private async openHandedThread(from: AgentSpec, fromSession: string, target: AgentSpec, trimmed: string): Promise<{ sessionId: string; agentName: string }> {
    if (this.store.getAgent(target.id)?.state !== "running") await this.start(target.id);
    const session = await this.newSession(target.id, {});
    this.store.setSessionTitle(target.id, session.id, shortTitle(`From ${from.name}: ${trimmed}`));
    this.threads.add(target.id, session.id, trimmed.split("\n")[0]!.slice(0, 300), false);
    this.store.setThreadMarks(target.id, session.id, { from: { agentId: from.id, sessionId: fromSession } });
    await this.prompt(
      target.id,
      session.id,
      [
        `${from.name}, another agent of this workspace, hands you this work with hand_to_agent. Catervas recorded it as this thread's request.`,
        "",
        trimmed,
        "",
        `Do it, and settle the request with settle_request and its result when it is finished. Catervas then gives the result to ${from.name}. If you need the person, ask them with ask_the_person.`,
      ].join("\n"),
    );
    return { sessionId: session.id, agentName: target.name };
  }

  /** A thread that another agent handed over has settled: its result goes to the sender's thread, once. */
  private reportHandedThread(agentId: string, sessionId: string): void {
    const marks = this.store.threadMarks(agentId, sessionId);
    if (!marks.from) return;
    // The sender's thread shows how this one stands.
    this.threadNews.add(marks.from.agentId, marks.from.sessionId);
    if (marks.reported) return;
    if (!this.threads.stateOf(agentId, sessionId).settled) return;
    this.store.setThreadMarks(agentId, sessionId, { reported: true });
    const { agentId: toAgent, sessionId: toSession } = marks.from;
    if (!this.store.getSession(toAgent, toSession)) return;
    const name = this.store.getAgent(agentId)?.spec.name ?? "The other agent";
    const results = this.store
      .threadRequests(agentId, sessionId)
      .map((request) => `- ${request.words}: ${request.state === "closed" ? "closed by the person" : (request.result ?? "settled")}`)
      .join("\n");
    const text = `From Catervas: ${name} finished the work you handed over with hand_to_agent.\n${results}\nGo on with your own request, and settle it when it is finished.`;
    this.tellThread(toAgent, toSession, text);
  }

  /** Give a thread news of the work it handed over, after its reply when the agent is busy in it. */
  private tellThread(toAgent: string, toSession: string, text: string): void {
    void (async () => {
      if (this.store.getAgent(toAgent)?.state !== "running") await this.start(toAgent);
      if (this.busyIn(toAgent, toSession)) {
        const key = `${toAgent} ${toSession}`;
        this.waitingAnswers.set(key, [...(this.waitingAnswers.get(key) ?? []), { text }]);
        return;
      }
      await this.whenMemory(() => this.promptBeside(toAgent, toSession, text), () => this.store.getSession(toAgent, toSession) !== null);
    })().catch((error: Error) => console.error(`News of a handed thread could not be given back: ${error.message}`));
  }

  /** Show in a conversation that something of Catervas's own went wrong. */
  noteProblem(agentId: string, sessionId: string, message: string): void {
    if (this.store.getSession(agentId, sessionId)) this.append(agentId, sessionId, { type: "error", message });
  }

  /**
   * The person sent a message in a conversation, in the chat or through Discord or Slack. A command such as /compact
   * asks for no work, and the agent cannot answer it with a request tool, so it changes nothing in the thread.
   */
  notePersonMessage(agentId: string, sessionId: string, text = ""): void {
    if (isUpkeepCommand(text)) return;
    if (!this.store.getSession(agentId, sessionId)) return;
    const settings = this.record(agentId).spec.group ? newJobSettings(text) : null;
    if (settings) this.store.setMaking(agentId, sessionId, { kind: "job", settings });
    this.threads.personMessage(agentId, sessionId);
  }

  /** The workspace's threads that are not settled, for the workspace's overview, newest change first, but `except`. */
  private unsettledThreads(groupId: string, except?: string): OverviewThread[] {
    return this.workspaceThreads(groupId, false).flatMap((thread) =>
      thread.state.settled || thread.sessionId === except
        ? []
        : [{ agentId: thread.agentId, agentName: thread.agentName, title: thread.title, reason: thread.state.reason, open: thread.requests.filter((request) => request.state === "open" || request.state === "merge").map((request) => request.words) }],
    );
  }

  /**
   * Open a new thread with an agent, named, and send it its first message as Catervas, starting a stopped agent first.
   * Gives the thread's id. The Design System sends a person's request to the workspace's agent this way.
   */
  async startThread(agentId: string, title: string, text: string): Promise<string> {
    if (this.store.getAgent(agentId)?.state !== "running") await this.start(agentId);
    const session = await this.newSession(agentId, {});
    this.store.setSessionTitle(agentId, session.id, shortTitle(title));
    await this.prompt(agentId, session.id, text);
    return session.id;
  }

  /** A workspace's notices from Catervas, which Waiting on you lists under "From Catervas". */
  workspaceNotices(groupId: string): WorkspaceNotice[] {
    return this.store.workspaceNotices(groupId);
  }

  /** The person dismisses a notice from Catervas. */
  dismissNotice(groupId: string, noticeId: string): void {
    if (!this.store.removeWorkspaceNotice(groupId, noticeId)) throw new CatervasError(404, "That notice is no longer there.");
    this.emit("notices", groupId);
  }

  /** The person closes a request of a thread that they no longer want. */
  closeRequest(agentId: string, sessionId: string, requestId: string): ThreadView["requests"][number] {
    if (!this.store.getSession(agentId, sessionId)) throw new CatervasError(404, "There is no conversation with that id.");
    return this.threads.close(agentId, sessionId, requestId);
  }

  /**
   * The person settles a thread by hand from Waiting on you (owner, 20 December 2026). A continue after a usage limit
   * that waits for this thread is dropped, so that a settled thread does not start again by itself.
   */
  settleThread(agentId: string, sessionId: string, quiet = false): ThreadView {
    if (!this.store.getSession(agentId, sessionId)) throw new CatervasError(404, "There is no conversation with that id.");
    // "Settle all" is for quiet threads only, and a thread can change between the list and the press.
    const now = quiet ? this.threads.view(agentId, sessionId).state : null;
    if (now && !now.settled && now.reason !== "idle") throw new CatervasError(409, "This thread is not quiet any more, so it was not settled.");
    // The message would open the thread again by itself.
    if (this.waitingMessages.has(agentId, sessionId)) throw new CatervasError(409, `A message still waits for ${this.record(agentId).spec.name} in this thread. Take it back first, or let it go.`);
    this.threads.settleByPerson(agentId, sessionId);
    this.limitResumes.clear(sessionId);
    // Work that a restart cut short is no longer wanted.
    this.store.clearInterrupted(agentId, { sessionId });
    // A job or a loop that the agent did not make in it is not wanted either.
    this.store.setMaking(agentId, sessionId, null);
    this.tellThreads(agentId, sessionId);
    return this.threads.view(agentId, sessionId);
  }

  /**
   * Every thread of a workspace's agents that the person sees, each with its state and requests, newest change first.
   * Without `details`, a state does not say what went wrong. The note on a message needs no such words, and reads all threads.
   */
  workspaceThreads(groupId: string, details = true): WorkspaceThread[] {
    return this.store
      .listAgents()
      .filter((record) => record.spec.group?.groupId === groupId)
      .flatMap((record) => this.agentThreads(record, details))
      .sort((a, b) => b.lastActiveAt - a.lastActiveAt);
  }

  private agentThreads(record: AgentRecord, details = true): WorkspaceThread[] {
    const agentId = record.spec.id;
    const bySession = new Map<string, ThreadView["requests"]>();
    for (const request of this.store.threadRequests(agentId)) {
      const own = bySession.get(request.sessionId);
      if (own) own.push(request);
      else bySession.set(request.sessionId, [request]);
    }
    const marks = this.store.allThreadMarks(agentId);
    const given = details ? this.store.threadsHandedBy(agentId) : [];
    return this.store.listSessions(agentId).map((session) => this.threadRow(record, session, bySession.get(session.id) ?? [], marks.get(session.id)!, details, given));
  }

  /** The work that a thread gave to other agents, and how each of their threads stands. */
  private handedFrom(sessionId: string, given: readonly { fromSession: string; agentId: string; sessionId: string }[]): HandedWork[] {
    return given.flatMap((each) => {
      const receiver = each.fromSession === sessionId ? this.store.getAgent(each.agentId) : undefined;
      if (!receiver) return [];
      const requests = this.threads.seen(each.agentId, this.store.threadRequests(each.agentId, each.sessionId));
      const state = this.threads.stateOf(each.agentId, each.sessionId, requests);
      const results = requests.flatMap((request) => (request.state === "closed" ? ["You closed this request."] : request.result ? [request.result] : []));
      return [{ agentId: each.agentId, agentName: receiver.spec.name, sessionId: each.sessionId, words: requests[0]?.words ?? "", state: state.settled ? "settled" : state.reason, result: state.settled && results.length > 0 ? results.join(" ") : null }];
    });
  }

  private threadRow(record: AgentRecord, session: SessionRecord, kept: ThreadView["requests"], marks: ThreadMarks, details: boolean, given: ReturnType<Store["threadsHandedBy"]>): WorkspaceThread {
    const agentId = record.spec.id;
    const own = this.threads.seen(agentId, kept);
    const pulls = pullsOf(session.remote);
    const stateWith = (end: boolean) => this.threads.stateOf(agentId, session.id, own, this.threadLiveFacts(agentId, session.id, record, end), marks, pulls);
    // How the last reply ended changes only the words for a thread in which nothing happens.
    let state = stateWith(false);
    if (details && !state.settled && state.reason === "idle") state = stateWith(true);
    const sender = marks.from && this.store.getAgent(marks.from.agentId);
    const handed = this.handedFrom(session.id, given);
    return {
      agentId,
      agentName: record.spec.name,
      sessionId: session.id,
      title: session.title,
      createdAt: session.createdAt,
      lastActiveAt: session.lastActiveAt ?? session.createdAt,
      requests: own,
      otherPullRequests: this.threads.otherPullRequests(agentId, own, pulls),
      state,
      ...(marks.personSettledAt > 0 && { settledByPersonAt: marks.personSettledAt }),
      ...(sender && { handedFrom: { agentId: sender.spec.id, agentName: sender.spec.name, sessionId: marks.from!.sessionId } }),
      ...(handed.length > 0 && { handed }),
    };
  }

  private openChatQuestions = new Map<string, OpenChatQuestion[]>();

  /**
   * The cards of questions an agent asked in its chats with ask_in_chat that still wait for the person, oldest
   * first: not answered, in a conversation that still exists, and not passed by with a message the person wrote in the chat
   * after them, which the chat shows as "You replied in the chat instead". Waiting on you lists the same ones.
   */
  private chatQuestions(agentId: string): OpenChatQuestion[] {
    const known = this.openChatQuestions.get(agentId);
    if (known) return known;
    const answered = new Set(
      this.store.recentEventsOfType(agentId, "question.answered", 1000).flatMap((stored) => (stored.event.type === "question.answered" ? [stored.event.id] : [])),
    );
    const open = this.store
      .recentEventsOfType(agentId, "question.asked", 200)
      .flatMap((stored): OpenChatQuestion[] => {
        const { event, sessionId } = stored;
        if (event.type !== "question.asked" || sessionId === null || answered.has(event.id)) return [];
        if (!this.store.getSession(agentId, sessionId) || this.store.userMessageAfter(agentId, sessionId, stored.seq)) return [];
        return [{ id: event.id, sessionId, questions: event.questions, askedAt: stored.ts }];
      })
      .reverse();
    this.openChatQuestions.set(agentId, open);
    return open;
  }

  /** Whether an event may change which questions in the chat wait, so that they are worked out again. */
  private touchesChatQuestions(agentId: string, stored: StoredEvent): boolean {
    const { event } = stored;
    if (event.type === "question.asked" || event.type === "question.answered") return true;
    if (event.type !== "message.delta" || event.role !== "user" || stored.sessionId === null) return false;
    return (this.openChatQuestions.get(agentId) ?? []).some((question) => question.sessionId === stored.sessionId);
  }

  /** When each agent was last told of, and the news that waits. */
  private readonly toldAt = new Map<string, number>();
  private readonly toTell = new Map<string, NodeJS.Timeout>();
  /** Those of them where more than single threads changed. */
  private readonly toTellWhole = new Set<string>();

  /**
   * An event changed what an agent is in the middle of. The first change goes out at once. More of them in the same
   * tenth of a second go out as one, because each holds the whole agent and hundreds of threads can start together.
   * With `newsFollows`, the change is one of a thread that `threadNews` has.
   */
  private changedSoon(id: string, newsFollows: boolean): void {
    if (!newsFollows) this.toTellWhole.add(id);
    if (this.toTell.has(id)) return;
    const wait = (this.toldAt.get(id) ?? 0) + TOLD_EVERY_MS - Date.now();
    if (wait <= 0) return void this.changed(id, !this.toTellWhole.has(id));
    const timer = setTimeout(() => {
      this.toTell.delete(id);
      if (this.store.getAgent(id)) this.changed(id, !this.toTellWhole.has(id));
    }, wait);
    timer.unref();
    this.toTell.set(id, timer);
  }

  private changed(id: string, newsFollows = false): AgentView {
    clearTimeout(this.toTell.get(id));
    this.toTell.delete(id);
    this.toTellWhole.delete(id);
    this.toldAt.set(id, Date.now());
    const view = this.get(id);
    this.emit("agent", view, newsFollows && view.group !== null);
    return view;
  }

  private setState(id: string, state: AgentState, error: string | null = null): void {
    this.store.setState(id, state, error);
    if (state === "running" || state === "stopped" || state === "error") this.waitingMessages.retry(id);
    this.changed(id);
  }

  /** Rebuild what an agent is in the middle of from its stored events. */
  private liveState(agentId: string): Live {
    let live = this.live.get(agentId);
    if (live) return live;
    live = {
      client: null,
      contextSessions: new Map(),
      busy: new Set(this.store.openTurns(agentId)),
      waiting: new Map(),
      permissions: new Map(),
      signInMethods: [],
      canResume: false,
      canSteer: false,
      canRest: false,
      awake: new Map(),
      sessions: new Map(),
      deleted: new Set(),
      ackPending: false,
      commands: [],
      threadOptions: new Map(),
      remoteCommands: new RemoteCommands((id) => this.eventsOfCall(agentId, id)),
      lastToolCall: new Map(),
      stale: new Set(),
      keyOf: new Map(),
    };
    // Replay recent approval requests and answers in order. Permission ids
    // restart with each run of the agent, so order is what tells which are open.
    const history = [
      ...this.store.recentEventsOfType(agentId, "permission.request", 500),
      ...this.store.recentEventsOfType(agentId, "permission.resolved", 500),
    ].sort((a, b) => a.seq - b.seq);
    for (const stored of history) this.track(agentId, live, stored);
    // What each conversation was last said to wait on. A conversation's newest list is the one that holds.
    for (const stored of this.store.recentEventsOfType(agentId, "waiting.update", 500).sort((a, b) => a.seq - b.seq)) {
      this.track(agentId, live, stored);
    }
    // The harness's commands as it last listed them, until it lists them again.
    for (const stored of this.store.recentEventsOfType(agentId, "commands.update", 1)) {
      this.track(agentId, live, stored);
    }
    const record = this.store.getAgent(agentId);
    // An agent that went on while Catervas was away still has its threads open.
    if (record?.epoch) for (const session of this.store.listSessions(agentId)) if (session.epoch === record.epoch) live.awake.set(session.id, session.lastActiveAt ?? session.createdAt);
    this.live.set(agentId, live);
    // A question Catervas asked before it last stopped can no longer be answered:
    // whoever was waiting for the answer is gone. It is closed, unanswered. An agent
    // still in its reply sees that; for one that had ended its reply, the person says to go on.
    this.leaveToPerson(agentId, [], [], this.askingAfterReply(agentId));
    for (const permission of [...live.permissions.values()]) {
      if (permission.id.startsWith(OWNER_QUESTION) && !this.ownerQuestions.has(permission.id)) {
        this.append(agentId, permission.sessionId, { type: "permission.resolved", id: permission.id, choice: null });
      }
    }
    return live;
  }

  private track(agentId: string, live: Live, stored: StoredEvent): boolean {
    const { event, sessionId } = stored;
    switch (event.type) {
      case "turn.start":
        if (sessionId !== null) live.busy.add(sessionId);
        return true;
      case "turn.end":
        if (sessionId !== null) {
          live.busy.delete(sessionId);
          // Answers to questions in the chat that came while the agent was replying go now, once it is free.
          if (this.waitingAnswers.has(`${agentId} ${sessionId}`)) queueMicrotask(() => this.sendWaitingAnswers(agentId, sessionId));
          // What the person wrote meanwhile goes after them.
          this.waitingMessages.retry(agentId, sessionId);
        }
        return true;
      case "waiting.update":
        if (sessionId === null) return false;
        if (event.items.length === 0) live.waiting.delete(sessionId);
        else live.waiting.set(sessionId, event.items);
        return true;
      case "permission.request":
        live.permissions.set(event.id, {
          id: event.id,
          sessionId,
          tool: event.tool,
          toolKind: event.toolKind,
          ...askedInput(event),
          ...(event.warnings && { warnings: event.warnings }),
          options: event.options,
          ...(event.askedBy !== undefined && { askedBy: event.askedBy }),
          ...(event.review && { review: event.review }),
          ...(event.auto && { auto: true }),
          askedAt: stored.ts,
        });
        return true;
      case "permission.resolved":
        live.permissions.delete(event.id);
        return true;
      case "commands.update":
        live.commands = event.commands;
        return true;
      case "tool.call":
        // Which conversation began a tool call last, for a change to an item that names no conversation.
        if (sessionId !== null) live.lastToolCall.set(sessionId, stored.seq);
        return false;
      default:
        return false;
    }
  }

  /**
   * Whether an event is one that only Catervas makes, such as the answer of a person or one of its own questions. A
   * runner sends none. An agent in a container that writes one tries to show something that did not happen.
   */
  private onlyFromCatervas(event: AgentEvent): boolean {
    if (MADE_BY_CATERVAS.has(event.type)) return true;
    if (event.type !== "permission.request" && event.type !== "permission.resolved") return false;
    if (typeof event.id !== "string" || [JOB_QUESTION, OWNER_QUESTION].some((start) => event.id.startsWith(start))) return true;
    return event.type === "permission.request" && event.review !== undefined;
  }

  /** The places of an agent that decide whether a step is dangerous. */
  private askedPlaces(spec: AgentSpec): { folder: string; home: string; also: string[]; contained: boolean } {
    const { workspace: folder, home } = this.runtime(spec).view(spec);
    const contained = spec.runtime.type === "docker";
    // A program names a file by the place that a link leads to, when the folder of Catervas is a link.
    const also = contained ? [] : [folder, home].flatMap((each) => (fs.existsSync(each) ? [fs.realpathSync(each)] : []));
    return { folder, home, also, contained };
  }

  /** A question as the person reads it: in plain words, with a warning for each danger that Catervas knows in its step. */
  private forPerson(spec: AgentSpec, { warnings: _said, inWords: _told, ...asked }: Extract<AgentEvent, { type: "permission.request" }>): AgentEvent {
    if (asked.auto) return asked;
    const places = this.askedPlaces(spec);
    const { folder, also } = places;
    const warnings = dangersOf(asked, places);
    const job = asked.toolKind === "execute" || !spec.group ? null : askedJob(asked.toolName ?? asked.tool, asked.input, spec.group.groupId, this.jobBook);
    const options = plainAnswers(asked.options, asked);
    const plain = { ...asked, tool: placeInProject(asked, [folder, ...also.slice(0, 1)]), options, ...(job !== null && { inWords: job }) };
    if (warnings.length === 0) return plain;
    if (!this.questions.view().dangers) return { ...plain, warnings };
    // The person wants to read each dangerous step, so a yes counts for this one only.
    const once = options.some((option) => option.kind === "allow_once");
    return { ...plain, warnings, options: once ? options.filter((option) => option.kind !== "allow_always") : options };
  }

  private ingest(record: AgentRecord, raw: StoredEvent): void {
    const agentId = record.spec.id;
    const live = this.liveState(agentId);
    if (this.onlyFromCatervas(raw.event)) return;
    let sessionId: string | null = null;
    if (raw.sessionId !== null) {
      if (live.deleted.has(raw.sessionId)) return;
      if (!live.sessions.has(raw.sessionId)) {
        const session = this.store.findSessionByHarnessId(agentId, record.epoch, raw.sessionId);
        live.sessions.set(raw.sessionId, session?.id ?? null);
      }
      sessionId = live.sessions.get(raw.sessionId) ?? null;
    }
    // The runner numbers its events by itself. Each one is moved up by the
    // number of events Catervas has added to the history since the runner
    // started, so that the two never claim the same number.
    let event: AgentEvent = raw.event.type === "permission.request" && (this.answerOfCatervas(agentId, sessionId, raw.event) ?? this.jobs.answerToFinishStep(agentId, sessionId, raw.event)) ? { ...raw.event, auto: true } : raw.event;
    // The person must read a step in the order in which it runs. The check above reads the name as the program sent it.
    if (event.type === "permission.request") event = this.forPerson(record.spec, { ...event, tool: withMarksShown(event.tool) });
    if (event.type === "message.delta" && event.role === "user" && event.parent === undefined && this.keepingQuestions.delete(`${agentId} ${sessionId}`)) {
      event = { ...event, keepsQuestions: true };
    }
    this.commit(agentId, live, { ...raw, event, seq: raw.seq + this.store.seqOffset(agentId), sessionId });
    // A reply that worked shows that its key works.
    if (raw.event.type === "turn.end" && raw.event.reason === "done" && this.modelInUse.has(agentId)) this.noteKey(this.modelInUse.get(agentId)!, null);
    // A refusal may mean that a key of the workspace's Model center reached its limit. The reply's last words carry
    // the maker's reason, which the error alone often does not (such as only "Authentication required").
    const refusedKey = raw.event.type === "error" ? this.refusedSource(agentId, sessionId) : null;
    if (raw.event.type === "error" && refusedKey) {
      const previousEnd = sessionId ? this.store.lastTurnEnd(agentId, sessionId)?.seq ?? 0 : 0;
      const said = this.store
        .recentEventsOfType(agentId, "message.delta", 20)
        .filter((stored) => stored.seq > previousEnd && stored.sessionId === sessionId && stored.event.type === "message.delta" && stored.event.role === "assistant" && stored.event.parent === undefined)
        .sort((a, b) => a.seq - b.seq)
        .slice(-6)
        .map((stored) => (stored.event.type === "message.delta" ? stored.event.text : ""));
      // The reset time is read from the error itself first, then from the newest words back: the words before may
      // hold an earlier refusal of the same conversation, with an older reset time.
      void this.onModelRefusal(agentId, {
        sessionId,
        message: `${said.join("")} ${raw.event.message}`,
        timeWords: [raw.event.message, ...said.reverse()],
        at: raw.ts,
        seq: raw.seq + this.store.seqOffset(agentId),
        ownTurn: sessionId !== null && !live.busy.has(sessionId),
        inUse: refusedKey,
      });
    }
  }

  /** The number of the last event the agent's runner sent, in the runner's own numbering. */
  private runnerSeq(agentId: string): number {
    return this.store.maxSeq(agentId) - this.store.seqOffset(agentId);
  }

  /**
   * A thread's options as the harness reports them, with the agent's own mode, model and effort kept in place of the
   * thread's: the agent's choice, or else the value the agent showed before. What one thread runs on is not what a
   * new thread opens with.
   */
  private keepAgentChoices(record: AgentRecord, options: HarnessOption[]): HarnessOption[] {
    return options.map((option) => {
      if (!isThreadOption(option)) return option;
      const chosen = record.spec.settings[option.id];
      const before = record.options.find((each) => each.id === option.id)?.value;
      const kept = typeof chosen === "string" ? chosen : before;
      if (typeof kept !== "string" || !option.choices.some((choice) => choice.value === kept)) return option;
      return { ...option, value: kept };
    });
  }

  private commit(agentId: string, live: Live, stored: StoredEvent): void {
    if (!this.store.insertEvent(agentId, stored)) return;
    // The harness changed an option by itself. The agent's own choice stays what
    // new conversations open with; the dashboard shows what is in effect now.
    if (stored.event.type === "options.update" && stored.sessionId !== null) {
      const record = this.store.getAgent(agentId);
      if (record) {
        // A thread's mode, model and effort are that thread's own, so the agent keeps showing its own for new threads.
        this.store.setOptions(agentId, this.keepAgentChoices(record, stored.event.options));
        if (this.store.getSession(agentId, stored.sessionId)) {
          this.noteModeOfHarness(record, stored.sessionId, stored.event.options);
          this.noteThreadChoices(record, stored.sessionId, stored.event.options);
        }
      }
    }
    const report = stored.event.type === "model.report" ? stored.event.model :
      stored.event.type === "message.delta" && stored.event.role === "assistant" && !stored.event.parent
        ? stored.event.replyModel : undefined;
    if (stored.sessionId && report) {
      const choices = this.store.sessionChoices(agentId, stored.sessionId);
      const key = live.threadOptions.get(stored.sessionId)?.find(isModelOption)?.id ?? "model";
      const wanted = choices[key];
      if (wanted && choices[MODEL_CHECK] === READY && !matchesReply(wanted, report)) {
        this.holdModel(agentId, stored.sessionId, report);
      }
    }
    if (stored.event.type === "cost.total" && stored.sessionId !== null) this.noteSpending(agentId, stored.sessionId, stored.event.usd);
    this.noteActivity(agentId, stored);
    const marked = this.trackRemote(agentId, live, stored) || this.takeTitle(agentId, stored);
    const questionsChanged = this.touchesChatQuestions(agentId, stored);
    if (questionsChanged) this.openChatQuestions.delete(agentId);
    const activityChanged = this.track(agentId, live, stored) || stored.event.type === "options.update" || marked || questionsChanged;
    if (stored.sessionId !== null) {
      if (live.awake.has(stored.sessionId)) live.awake.set(stored.sessionId, stored.ts);
      // A new turn settles whatever was noted about the one before it. A turn
      // the person stopped needs no note once it has ended.
      if (stored.event.type === "turn.start") {
        this.store.clearInterrupted(agentId, { sessionId: stored.sessionId });
      } else if (stored.event.type === "turn.end") {
        if (stored.event.reason === "done") this.limitResumes.clear(stored.sessionId);
        this.store.clearInterrupted(agentId, { sessionId: stored.sessionId, source: "person" });
      }
    }
    this.emit("event", agentId, stored);
    // Options that the program changed can be the agent's own, which count for each of its threads.
    if (activityChanged) this.changedSoon(agentId, stored.event.type !== "options.update");
    if (activityChanged && stored.sessionId !== null) this.threadNews.add(agentId, stored.sessionId);
    this.jobs.onEvent(agentId, stored);
    if (stored.sessionId !== null && AgentManager.THREAD_EVENTS.has(stored.event.type)) this.tellThreads(agentId, stored.sessionId);
    if (stored.sessionId !== null && stored.event.type === "turn.end") this.threads.onTurnEnd(agentId, stored.sessionId);
    if (stored.sessionId !== null && stored.event.type === "plan.update") this.threads.onProgress(agentId, stored.sessionId);
    const news = turnNews(stored);
    if (news) this.notices.onEvent(agentId, news);
    this.allowCatervasTool(agentId, stored);
    // A thread that waited with a change of connectors for the end of its turn, or of a command left running.
    if (stored.event.type === "turn.end" || stored.event.type === "waiting.update") this.restStale(agentId);
    // A restart that was waiting for the agent's task to end can happen now.
    this.whenQuiet(agentId);
  }

  /**
   * A harness that is set to ask does so before it uses one of Catervas's own
   * tools that change nothing outside Catervas, such as report_goal, give_file,
   * ask_in_chat and the Design System's tools. Catervas answers yes itself, as it does for a job's
   * finish_step, or each would wait on Waiting on you for the person. A harness
   * that does not give a tool's own name gets no such answer, and the person is
   * asked, which is the safe side to err on.
   */
  private allowCatervasTool(agentId: string, stored: StoredEvent): void {
    if (stored.event.type !== "permission.request") return;
    const allow = this.answerOfCatervas(agentId, stored.sessionId, stored.event);
    if (allow) void this.resolvePermission(agentId, stored.event.id, allow.id).catch(() => undefined);
  }

  /** The answer Catervas itself gives to a harness's question, or null when the person is asked. */
  private answerOfCatervas(agentId: string, sessionId: string | null, event: Extract<AgentEvent, { type: "permission.request" }>): PermissionOption | null {
    // Once only: an answer that holds for good is the person's to give.
    const allow = event.options.find((option) => option.kind === "allow_once") ?? null;
    const spec = this.store.getAgent(agentId)?.spec;
    if (!spec) return null;
    if (allow && this.runNeedsNoYes(spec, sessionId, event)) return allow;
    if (!spec.group) return null;
    // Only the tool's own name counts, which the harness gives apart from the words it shows.
    // The words shown are no proof: for a shell command they are the command itself, so a
    // command that merely contained the tool's name would otherwise be allowed without the person.
    const own = isGoalToolName(event.toolName) || isGiveFileToolName(event.toolName) || isAskInChatToolName(event.toolName) || isDesignSystemToolName(event.toolName) || isThreadToolName(event.toolName);
    // Codex and Antigravity CLI call every tool of a service a command, so the kind says nothing here.
    if (spec.makesAgents && isAgentsCall({ ...event, input: this.inputOfCall(agentId, event.toolCallId, event.input) })) return allow;
    if (!own && !this.artifactCallForDesignSystem(agentId, event.toolName, event.toolCallId, event.input) && !this.runMayUse(agentId, sessionId, event)) return null;
    // Such a tool changes no file and runs no command, so a request of such a kind is not one.
    if (event.toolKind !== undefined && ["execute", "edit", "delete", "move"].includes(event.toolKind)) return null;
    return allow;
  }

  /**
   * Whether a permission request is for an artifact tool's call about a design system, which asks nobody, as the
   * Design System's own tools do. The call's input is the one the harness sent with its question, or else the one of
   * the call it began before it asked; without it, or for a document, the person is asked, as for the page tools.
   */
  private artifactCallForDesignSystem(agentId: string, toolName: string | undefined, toolCallId: string | undefined, input: unknown): boolean {
    const tool = artifactToolOf(toolName);
    const groupId = this.store.getAgent(agentId)?.spec.group?.groupId;
    if (tool === null || !groupId) return false;
    return artifactCallIsForDesignSystem(this.items, groupId, tool, this.inputOfCall(agentId, toolCallId, input));
  }

  /** The input of a tool call: the one the harness sent with its question, or else the one of the call it began before. */
  private inputOfCall(agentId: string, toolCallId: string | undefined, input: unknown): unknown {
    if (input !== undefined && input !== null) return input;
    if (!toolCallId) return undefined;
    const call = this.store.recentEventsOfType(agentId, "tool.call", 50).find((stored) => stored.event.type === "tool.call" && stored.event.id === toolCallId);
    return call?.event.type === "tool.call" ? call.event.input : undefined;
  }

  /**
   * Whether a run of a job or a loop goes on without the person's yes to this step, as Settings say (owner, 29 December
   * 2026). A question with several answers that allow is a real choice, and the person's to make.
   */
  private runNeedsNoYes(spec: AgentSpec, sessionId: string | null, event: Extract<AgentEvent, { type: "permission.request" }>): boolean {
    const { runs } = this.questions.view();
    if (runs === "always" || sessionId === null || this.onlyFromCatervas(event)) return false;
    if (event.options.filter((option) => option.kind === "allow_once").length !== 1) return false;
    if (!this.jobs.goesOnAlone(spec.id, sessionId)) return false;
    return runs === "never" || dangersOf({ ...event, tool: withMarksShown(event.tool) }, this.askedPlaces(spec)).length === 0;
  }

  /** Whether a question comes from a run of a job or a loop, about a tool of the workspace a run uses alone (run-tools.ts). */
  private runMayUse(agentId: string, sessionId: string | null, event: Extract<AgentEvent, { type: "permission.request" }>): boolean {
    const tool = workspaceToolOf(event.toolName);
    const groupId = this.store.getAgent(agentId)?.spec.group?.groupId;
    if (tool === null || !groupId || sessionId === null || !this.jobs.owns(agentId, sessionId)) return false;
    return runMayUse(tool, this.inputOfCall(agentId, event.toolCallId, event.input), (named, pageTool) =>
      this.items.isGuide((pageTool ? this.items.resolve(groupId, named, "page") : this.items.resolveArtifact(groupId, named)).id),
    );
  }

  /** Add an event of the daemon's own making to an agent's history. */
  private append(agentId: string, sessionId: string | null, event: AgentEvent): void {
    const stored: StoredEvent = {
      seq: this.store.maxSeq(agentId) + 1,
      sessionId,
      ts: Date.now(),
      event,
    };
    // From here on the runner's own numbers are one further behind the history's.
    this.store.setSeqOffset(agentId, this.store.seqOffset(agentId) + 1);
    this.commit(agentId, this.liveState(agentId), stored);
  }

  /**
   * Take in what the agent left behind and close what it had open. Gives the
   * conversations whose turn was cut short: the ones closed here, and the ones
   * the agent closed itself as failed on its way down, which it does when it
   * is told to stop in the middle of a turn. Also gives the conversations
   * whose turn had ended but that still waited on a command left running in
   * the background or on a wake-up, which went with the agent.
   */
  private collectLeftovers(record: AgentRecord): { cutShort: string[]; waiting: string[] } {
    const agentId = record.spec.id;
    const before = this.store.maxSeq(agentId);
    const runtime = this.runtimes[record.spec.runtime.type];
    if (runtime) {
      const journal = runtime.journalPath(record.spec);
      // An agent in a container can put anything in the journal's place, and this runs when Catervas starts. So nothing
      // here waits, and nothing in it stops Catervas: what is no journal is put away.
      const { run } = agentPaths(agentId, this.catervasHome);
      let lines: Iterable<Buffer> = [];
      let opened: number | null = null;
      let large = false;
      const unreadable = (error: unknown) => console.warn(`catervas: the last events of ${record.spec.name} could not be read: ${(error as Error).message}`);
      try {
        opened = openAgentFile(run, journal);
        large = opened !== null && fs.fstatSync(opened).size > LARGE_JOURNAL;
        lines = large ? journalLines(opened!) : linesOf(readAgentFile(run, journal, LARGE_JOURNAL));
      } catch (error) {
        unreadable(error);
      }
      // Written together, because one write for each event is slow. An agent in a container can also write a journal
      // of millions of events, so this ends after a time that no real journal needs.
      const until = Date.now() + JOURNAL_MS;
      try {
        this.store.saveTogether(() => {
          const tooLate = () => {
            if (Date.now() <= until) return false;
            console.warn(`catervas: the last events of ${record.spec.name} are too many, so the rest is left out.`);
            return true;
          };
          try {
            for (const stored of missingEvents(lines, () => this.runnerSeq(agentId), tooLate)) {
              try {
                this.ingest(record, stored);
              } catch (error) {
                console.warn(`catervas: an event of ${record.spec.name} could not be read: ${(error as Error).message}`);
              }
            }
          } catch (error) {
            // A large journal is read here, and what came before the fault is kept.
            if (!large) throw error;
            unreadable(error);
          }
        });
      } finally {
        if (opened !== null) fs.closeSync(opened);
      }
      try {
        if (agentPlace(run, journal) !== null) {
          removeAgentPlace(run, journal);
          writeAgentFile(run, journal, "", 0o600);
        }
      } catch (error) {
        console.warn(`catervas: the journal of ${record.spec.name} could not be emptied: ${(error as Error).message}`);
      }
    }
    const live = this.liveState(agentId);
    for (const permission of [...live.permissions.values()]) {
      // A question Catervas asked for the agent is withdrawn with it; nothing it asked about happens.
      if (this.ownerQuestions.has(permission.id)) {
        this.settleOwnerQuestion(permission.id, null);
        continue;
      }
      // A job's question to the person outlives the agent: the run is still
      // waiting for the answer, and starts the agent again when it comes.
      if (permission.id.startsWith(JOB_QUESTION)) continue;
      // The drafts of a chat outlive the agent too: the person sends them without it.
      this.append(agentId, permission.sessionId, {
        type: "permission.resolved",
        id: permission.id,
        choice: null,
      });
    }
    // The conversations whose reply had ended but that still waited on a command left running or a wake-up. What
    // the journal held is in by now, and nothing will take them up again by itself.
    const waiting = waitingSessions(live, Date.now()).filter((sessionId) => !live.busy.has(sessionId));
    for (const sessionId of [...live.busy]) {
      this.append(agentId, sessionId, {
        type: "error",
        message: "The agent stopped before this turn finished.",
      });
      this.append(agentId, sessionId, { type: "turn.end", reason: "error" });
    }
    // Whatever a conversation waited on ended with the agent's program.
    for (const [sessionId, items] of [...live.waiting]) {
      const unfinished = items.flatMap((item) => (item.kind === "agent" ? [item.id] : []));
      this.append(agentId, sessionId, { type: "waiting.update", items: [], ...(unfinished.length > 0 && { unfinished }) });
    }
    // Newest first, so the first turn end met for a conversation is its last.
    const last = new Map<string, boolean>();
    for (const stored of this.store.recentEventsOfType(agentId, "turn.end", 200)) {
      if (stored.seq <= before || stored.sessionId === null || last.has(stored.sessionId)) continue;
      last.set(stored.sessionId, stored.event.type === "turn.end" && stored.event.reason === "error");
    }
    return { cutShort: [...last].filter(([, failed]) => failed).map(([sessionId]) => sessionId), waiting };
  }

  private async attach(record: AgentRecord): Promise<RunnerClient> {
    const agentId = record.spec.id;
    const runtime = this.runtime(record.spec);
    const live = this.liveState(agentId);
    const client = await RunnerClient.connect(
      runtime.address(record.spec),
      this.runnerSeq(agentId),
      (connected) => {
        connected.on("event", (sent) => {
          // An agent in a container is not trusted, and an event that cannot be read must not stop Catervas.
          const stored = storedEvent(sent);
          if (stored === null) return;
          try {
            this.ingest(record, stored);
          } catch (error) {
            console.warn(`catervas: an event of ${record.spec.name} could not be read: ${(error as Error).message}`);
          }
          if (!live.ackPending) {
            live.ackPending = true;
            setImmediate(() => {
              live.ackPending = false;
              if (!connected.isClosed) connected.ack(this.runnerSeq(agentId));
            });
          }
        });
        connected.on("close", () => this.onRunnerGone(agentId, connected));
      },
      // One that answers while Catervas stops keeps its events for the next start.
      (work) => (this.detaching ? undefined : this.store.saveTogether(work)),
      agentId,
    );
    live.client = client;
    return client;
  }

  /** The link to a runner closed. If nobody asked for that, the agent has stopped by itself. */
  private onRunnerGone(agentId: string, client: RunnerClient): void {
    if (this.detaching) return;
    const live = this.live.get(agentId);
    if (!live || live.client !== client) return;
    live.client = null;
    const record = this.store.getAgent(agentId);
    if (!record || record.state !== "running") return;
    void this.locked(agentId, async () => {
      const current = this.store.getAgent(agentId);
      if (!current || current.state !== "running") return;
      await this.runtime(current.spec).stop(current.spec).catch(() => undefined);
      this.collectLeftovers(current);
      this.setState(agentId, "error", "The agent program stopped unexpectedly.");
    });
  }
}

/** The most events that a runner can be ahead of the history by. */
const JOURNAL_EVENTS = 10_000_000;
/** The most time that the events of one journal take when an agent has stopped. */
const JOURNAL_MS = 5_000;

/** The lines of a file that hold something, one at a time, so that a file of nothing but line ends costs no memory. */
export function* linesOf(bytes: Buffer | null): Generator<Buffer> {
  for (let from = 0; bytes !== null && from < bytes.length; ) {
    if (bytes[from] === 10) {
      from += 1;
      continue;
    }
    const next = bytes.indexOf(10, from);
    const end = next === -1 ? bytes.length : next;
    yield bytes.subarray(from, end);
    from = end + 1;
  }
}

/**
 * The events of a runner's journal that are not in the history. `saved` gives the number of the last event there. Nearly
 * every event of a long journal is saved already, so for those only the number at the start of the line is read, and
 * `saved` is asked again only after an event was given, because nothing else changes its answer meanwhile.
 */
export function* missingEvents(lines: Iterable<Buffer>, saved: () => number, tooLate: () => boolean): Generator<StoredEvent> {
  let last = saved();
  for (const line of lines) {
    if (tooLate()) return;
    // What the runner had already sent is in the history, perhaps under a
    // number further on than the one it would be given now.
    const number = numberOfLine(line);
    if (number !== null && number <= last) continue;
    const stored = eventOfLine(line.toString("utf8"));
    if (!stored || stored.seq <= last || stored.seq > last + JOURNAL_EVENTS) continue;
    yield stored;
    last = saved();
  }
}

/** An event of a runner's journal, or null for a line that is none, such as a last one the runner died while writing. */
function eventOfLine(line: string): StoredEvent | null {
  if (line.trim() === "") return null;
  try {
    return storedEvent(JSON.parse(line));
  } catch {
    return null;
  }
}

/** What a runner sent or wrote as an event, or null when it does not have the shape of one. */
function storedEvent(sent: unknown): StoredEvent | null {
  const stored = sent as Partial<StoredEvent> | null;
  if (typeof stored !== "object" || stored === null || !Number.isSafeInteger(stored.seq)) return null;
  if (typeof stored.event !== "object" || stored.event === null || typeof stored.event.type !== "string") return null;
  if (stored.sessionId !== null && typeof stored.sessionId !== "string") return null;
  return stored as StoredEvent;
}

/** The events that only Catervas makes. */
const MADE_BY_CATERVAS: ReadonlySet<string> = new Set(["question.asked", "question.answered", "file.given", "card.asked"]);

/** Whether any port of a block is in use on this machine, found by trying to listen on each one for a moment. */
async function anyInUse(start: number, count: number): Promise<boolean> {
  const busy = await Promise.all(
    Array.from({ length: count }, (_, index) =>
      new Promise<boolean>((resolve) => {
        const probe = net.createServer();
        probe.once("error", () => resolve(true));
        probe.listen(start + index, "127.0.0.1", () => probe.close(() => resolve(false)));
      }),
    ),
  );
  return busy.some(Boolean);
}

/**
 * The repository, as "owner/name", in the path git gives a credential helper, such as "catervas/billing.git". Nothing for
 * a path that names no repository.
 */
export function repositoryFromPath(repoPath: string): string | null {
  // git asks GitHub for the address without its "..", which is then another repository than the one read here.
  if (/(^|\/)(\.|%2e){2}(\/|$)/i.test(repoPath.trim())) return null;
  const match = /^\/?([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\/.*)?$/.exec(repoPath.trim());
  return match ? `${match[1]}/${match[2]}` : null;
}

/** How many months of a workspace's spending its page shows. */
const SPENDING_MONTHS = 6;

/** The computer's local month of a moment, as "YYYY-MM". */
function monthOf(ms: number): string {
  const date = new Date(ms);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

/** What a workspace's agents spent on model use, by month, as the agent programs reported it. */
export interface WorkspaceSpending {
  /** This month, as "YYYY-MM". */
  month: string;
  /** This month and the ones before it that hold spending, newest first, each with its agents, the most spent first. */
  months: { month: string; usd: number; agents: { id: string; name: string; usd: number }[] }[];
}

/** How many entries of a workspace's record one read gives. */
const ACTIVITY_PAGE = 100;

/** A thread as Waiting on you and Settled list it. */
export interface WorkspaceThread extends ThreadView {
  agentName: string;
  title: string | null;
  createdAt: number;
  lastActiveAt: number;
  /** When the person settled the thread by hand from Waiting on you, until their next message; left out otherwise. */
  settledByPersonAt?: number;
  /** The thread that opened this one with hand_to_agent. */
  handedFrom?: { agentId: string; agentName: string; sessionId: string };
  /** The work that this thread gave to other agents with hand_to_agent, oldest first. */
  handed?: HandedWork[];
}

/** Work that one thread gave to another agent, and how that agent's thread stands. */
export interface HandedWork {
  agentId: string;
  agentName: string;
  sessionId: string;
  /** The request in a short line. */
  words: string;
  state: ThreadReason | "settled";
  /** What came of it, once it is settled. */
  result: string | null;
}

/**
 * What the first message of a thread tells the agent about the thread itself: to record the person's requests, and
 * where code work goes, so that Catervas finds its pull request by the branch (design "Threads: settled and unsettled work").
 */
export function threadNote(sessionId: string): string {
  return [
    "Review each task before completion. Save new workspace facts with add_knowledge. Use propose_context_change for code lessons. Report updated, proposed or unchanged in settle_request. Before a merge use review_request. Check read_requests for pending reviews.",
    "This conversation is a thread. Record each request of the person with add_request before you start it, and settle it with settle_request when it is finished.",
    `For a change to code, work in a new git worktree on the branch \`${threadBranch(sessionId)}\` and open the pull request from it. For another pull request of this thread, add an ending to that name, such as \`-docs\`. Catervas links that pull request to the request and settles the request when the pull request is merged.`,
  ].join(" ");
}

