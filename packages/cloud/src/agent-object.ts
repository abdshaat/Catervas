import { catoHelperLines, catoNameLines, WORKSPACE_KNOWLEDGE_GUIDE, workspaceToolGuide } from "../../daemon/src/briefing.js";
import type { CardConversationFacts } from "./card-work-cloud.js";
import type { AgentMirror } from "./agents-door.js";
import { ActivityNotes, type ActivityDraft } from "../../daemon/src/activity-notes.js";
import { DurableObject } from "cloudflare:workers";
import type { AgentEvent, AgentSpec, GroupSpec, HarnessOption, McpServerSpec, PermissionOption, SlashCommand, StoredEvent, ToolKind } from "@catervas/core";
import { attachmentBytesProblem, attachmentKind, CONVERSATION_PLACEHOLDER, DEFAULT_PR_TEMPLATE, MAX_ATTACHMENTS, PR_SIGNATURE, MAX_ATTACHMENT_BYTES, SOUL, safeAttachmentName, tooManySentence, UpdateAgentInput } from "@catervas/core";
import { ATTACHMENTS_FOLDER, attachmentNote, UPLOAD_LIFETIME_MS, type SavedAttachment, type UploadView } from "../../daemon/src/attachments.js";
import type { HarnessFileView, OpenChatQuestion } from "../../daemon/src/manager-shared.js";
import { answersMessage, conversationOverview, readChatAnswers, signInQuestion, takesWorkspaceNote, withWorkspaceNote, writesNotion, type ChatQuestion } from "@catervas/core";
import type { ItemChange, ShownItem } from "../../daemon/src/workspace-mcp.js";
import { CatervasError, WAITS_TO_WAKE, waitsToWake } from "../../daemon/src/errors.js";
import { tooLarge } from "../../daemon/src/files.js";
import { newId } from "../../daemon/src/names.js";
import { answerFetch } from "../../daemon/src/routes-fetch.js";
import { RouteTable } from "../../daemon/src/routes.js";
import type { SessionRecord } from "../../daemon/src/store.js";
import { Store } from "../../daemon/src/store.js";
import { turnNews } from "../../daemon/src/notices.js";
import { isFinishStep, JOBS_CONNECTOR, toolNamesOf } from "../../daemon/src/job-runs.js";
import { DESIGN_SYSTEM_TOOL_NAMES, WORKSPACE_CONNECTOR } from "../../daemon/src/workspace-mcp.js";
import { WHITEBOARD_CONNECTOR } from "../../daemon/src/whiteboard-mcp.js";
import { BOX_KEY_ENV, CloudflareBox, nextSize, SIZES, START_SIZE, type AgentBox, type BoxSize } from "./agent-box.js";
import { AgentSaves, type SaveKind } from "./agent-files.js";
import { CloudflareDriver, IN_BOX, MEMORY_FULL_SHARE, type BoxStats } from "./cloudflare-driver.js";
import { cappedNextSize } from "./agent-box.js";
import { RunnerLink, RunnerRefused } from "./runner-link.js";
import { backgroundWords, commandOutOfMemoryWords, saveBeforeSleep, sleepProblemWords } from "./sleep-room.js";
import { applyOutbound, chatContainersOn, conversationContainerId, RemoteBox, type ConversationLook, type ConversationWake, type OutboundRoute } from "./conversation-box.js";
import type { CloudLimits } from "./sockets.js";
import { modelHeaders, PROXIED, STAND_INS, standInFor, TOOLS_HOST, type ProxyProps } from "./proxy.js";
import { agentChatGptFile } from "../../daemon/src/chatgpt-pass.js";
import { CONTEXT_HOME, CONTEXT_WRITE_SCRIPT, contextRuns, withGooseMemoryOff } from "../../daemon/src/context/delivery.js";
import { objectSql } from "./sql-object.js";
import { isModelOption, MODELS_LIST, modelIdsFrom, onlyUsableModels, PROVIDER_VERSION } from "./model-choices.js";
import { CATO_MODEL_LISTS, cloudModelPicks } from "./model-picks.js";
import { readModelPick, type ModelPicks } from "@catervas/core";
import { OWN_MODEL_ACCOUNT_REFUSAL, ownModelCredentialIn } from "@catervas/core";
import { ObjectVault, vaultKeyBytes, type VaultEntry } from "./vault.js";
import { AgentConnections, type CloudConnector, type ConnectorView, type GitHubSignInConfig, type WorkspaceConnectors } from "./agent-connections.js";
import type { CloudEnv } from "./workspace-object.js";
import { answeredFrom, withFirstReaders, type AnsweredApproval } from "./inbox.js";
import { newTurnId, trace, TURN_HEADER, turnIdFrom } from "./trace.js";
import { chosenEcosystem, ECOSYSTEMS, ecosystemHeading } from "../../daemon/src/ecosystems.js";
import { withDeploymentEffort } from "./deployment-choices.js";
import { CATALOG, addableBySignIn } from "../../daemon/src/catalog.js";
import { CLOUD_SKILL_CATALOG, cloudConnectorOf, cloudPartsOf } from "./ecosystems.js";
import { ConnectorGate, refusalAnswer, rpcMessages, toolCallOf, withTools, withToolsInStream, type GateAnswer, type GateQuestion, type ListedTool } from "../../daemon/src/connector-gate.js";
import { AccessChange, applyAccessChange, categoriesOf, ConnectorAccess, connectorAccessView, decide, EMPTY_ACCESS, levelFor, type AccessView } from "@catervas/core";

/** How a harness is started inside the shared image. */
export interface CloudHarness {
  id: string;
  command: string;
  args: string[];
  env: Record<string, string>;
  /**
   * The harness's own option and choice that make it ask before acting, as its adapter's `askMode`. An agent
   * that is meant to ask has its conversations opened with it, unless its own settings choose the option.
   */
  askMode?: { option: string; value: string };
  /** The harness's instructions file, which a person changes in the agent's Details, from the home folder (~). Left out, Claude Code's. */
  instructionsFile?: string;
  /**
   * Where Catervas writes its note to the agent at each start, for a harness that takes no note when a conversation
   * opens (Goose). Left out, the note goes with each conversation, as Claude Code's helper takes it.
   */
  briefingFile?: string;
}

/** Claude Code, as the shared image holds it, through its ACP helper. */
export const CLAUDE_CODE_IN_BOX: CloudHarness = {
  id: "claude-code",
  command: "node",
  args: ["/opt/catervas/bridges/claude-agent-acp/node_modules/@agentclientprotocol/claude-agent-acp/dist/index.js"],
  // MCP_TIMEOUT: how long Claude Code waits for a connector's program to start. Its own half minute is too short
  // for a program fetched with npx or uvx the first time it runs on a small computer, which then went missing.
  env: { CLAUDE_CONFIG_DIR: `${IN_BOX.home}/.claude`, CLAUDE_CODE_EXECUTABLE: "/usr/local/bin/claude", MCP_TIMEOUT: "120000" },
  // As the daemon's adapter says: in its "default" mode Claude Code asks before it writes or runs anything.
  askMode: { option: "mode", value: "default" },
  instructionsFile: "~/.claude/CLAUDE.md",
};

/**
 * Goose, the default agent program (owner, 5 December 2026), as the shared image holds it: its ACP build, which speaks
 * ACP on its input and output. Every file Goose keeps goes under its own folder in the agent's home, its keys out of
 * the computer's keyring. Goose reads every file named in CONTEXT_FILE_NAMES from that folder at the start of a
 * conversation, so Catervas's note goes in a file of its own, CATERVAS.md, beside the person's AGENTS.md.
 */
export const GOOSE_IN_BOX: CloudHarness = {
  id: "goose",
  command: "/usr/local/bin/goose-acp",
  args: [],
  env: {
    GOOSE_PATH_ROOT: `${IN_BOX.home}/.goose`,
    GOOSE_DISABLE_KEYRING: "1",
    // Goose sends no usage data unless its settings turn it on; this keeps it off whatever they say.
    GOOSE_TELEMETRY_OFF: "1",
    // PROJECT.md, MEMORY.md and CODEMAP.md are the workspace's context, written before each conversation
    // (`deliverContext`). The same list as GOOSE_CONTEXT_FILE_NAMES in packages/adapters/src/builtin.ts.
    CONTEXT_FILE_NAMES: JSON.stringify([".goosehints", "AGENTS.md", "CATERVAS.md", "PROJECT.md", "MEMORY.md", "CODEMAP.md"]),
    // Goose opens a sign-in page through this program, which the box writes; the page reaches the dashboard.
    BROWSER: "/catervas/run/browser-open",
  },
  // Goose acts without asking in its default mode, "auto"; "approve" asks before every tool call.
  askMode: { option: "mode", value: "approve" },
  instructionsFile: "~/.goose/config/AGENTS.md",
  briefingFile: "~/.goose/config/CATERVAS.md",
};

/** The model names Goose needs for the deployment's short ones, which Claude Code understands by themselves. */
const GOOSE_MODELS: Record<string, string> = { haiku: "claude-haiku-5-5", sonnet: "claude-sonnet-5-5", opus: "claude-opus-5-5" };
/**
 * The model Goose starts on for each service. Goose 1.62.0 refuses to open a conversation without GOOSE_MODEL when
 * the service comes from GOOSE_PROVIDER, and its sign-ins do not save one. The OpenRouter name is Goose's own
 * default. Goose's ChatGPT default, gpt-5.5, is refused by OpenAI on a ChatGPT plan, so the ChatGPT name is
 * gpt-6.2-sol, OpenAI's model for everyday work (owner, 12 December 2026; CHATGPT_PLAN_MODEL in
 * packages/adapters/src/acp.ts).
 * A model a person chose is still given to each conversation as it opens.
 */
export const GOOSE_DEFAULT_MODELS = { chatgpt_codex: "gpt-6.2-sol", openrouter: "anthropic/claude-sonnet-5.5", anthropic: "claude-sonnet-5-5" } as const;

/**
 * Cato on a Claude token (Cato build 4): Goose's service `claude-acp` runs the helper `claude-agent-acp`, which the
 * image puts on the PATH, and the helper runs the image's Claude Code. Claude Code keeps its files in the agent's
 * home, as Claude Code on its own does. The helper takes Claude Code's short model names, and "default" for the
 * subscription's own choice.
 */
export const CATO_ON_CLAUDE_TOKEN = {
  GOOSE_PROVIDER: "claude-acp",
  CLAUDE_CONFIG_DIR: `${IN_BOX.home}/.claude`,
  CLAUDE_CODE_EXECUTABLE: "/usr/local/bin/claude",
  // As for Claude Code on its own: its half minute is too short for a connector's program fetched the first time.
  MCP_TIMEOUT: "120000",
} as const;
const CLAUDE_ACP_MODELS = new Set(["haiku", "sonnet", "opus"]);

/**
 * The skill every Cato agent gets (Cato build 2): which of Catervas's own tools fits which request. The image holds
 * it beside the ready-made skills. A mark among the agent's values says it was given, so that a person who switches
 * it off does not get it back, as on a person's own computer.
 */
export const CATO_GUIDE_SKILL = "catervas-guide";

/** Where an agent's OpenRouter key is kept in its vault, and the address the proxy puts it in for. */
const OPENROUTER_SECRET = "openrouter-key";
const OPENROUTER_HOST = "openrouter.ai";
/** Where Goose's ChatGPT plan sends its calls, and where Goose keeps its sign-in in the container. */
const CHATGPT_HOST = "chatgpt.com";
const CHATGPT_TOKENS_FILE = `${IN_BOX.home}/.goose/config/chatgpt_codex/tokens.json`;

/** The times an agent's object works to. Each has a default from the hosting plan. */
export interface AgentTimings {
  /** How often the object asks the container how it stands while it is awake; this is what keeps it awake. */
  lookMs: number;
  /** How long an agent is idle before its container sleeps, when the limits socket names no other time. */
  idleMs: number;
  /** How often the project folder is saved while it changes. */
  projectSaveMs: number;
  /**
   * How long an agent signed in to a person's Claude subscription is idle before it sleeps, at the least. Its
   * sign-in ends with each sleep, so it is kept awake longer than an agent on the workspace's key.
   */
  signedInIdleMs: number;
  /** How long the program in a container may take to answer once it is started. */
  bootMs: number;
  /**
   * How long Cloudflare's stop of a container may take before the object looks for itself whether the container
   * has ended. The stop was seen never to answer after a program inside ran out of memory (23 November 2026).
   */
  stopMs: number;
  /**
   * While the agent waits for a place to wake, how often it tries again by itself, beside being told when a place
   * frees. A place can also free with nobody told, as when a count heals or a cap is raised. One minute if left out.
   */
  waitRetryMs?: number;
  /** How long the agent waits for a place before what waited for it is given up. One hour if left out. */
  waitLimitMs?: number;
  /**
   * The longest an agent stays awake after the last message it was given, whatever runs inside, an open terminal
   * too. Four hours if left out. Without it, a program left running in the background kept an agent awake for ever
   * (gap 1 of the cloud audit).
   */
  longestAwakeMs?: number;
  /**
   * The longest a short call to the container may take, such as its stats or the link to its runner, before the
   * object gives up on it. 20 seconds if left out.
   */
  boxCallMs?: number;
  /** The longest a save of the agent's files may take before the object gives up on it. Three minutes if left out. */
  boxSaveMs?: number;
  /**
   * The longest the saves before a sleep may take together, a second try included. Seven minutes if left out. After
   * it, the container stops even if its files could not be saved, so that it never stays awake because it is too
   * full to save (card kcard_20487e4db8).
   */
  sleepSavesMs?: number;
  /**
   * How long a command may keep the agent awake with no reply going and no message waiting. 30 minutes if left out.
   * Before it, a program left running after a reply kept a container awake for the whole longest awake time.
   */
  backgroundMs?: number;
  /**
   * How long the programs in the container may hold nearly all its memory before the agent moves up a size, with no
   * program killed. Two minutes if left out.
   */
  memoryFullMs?: number;
}

/** The longest awake time after the last message, where the timings name none. */
export const LONGEST_AWAKE_MS = 4 * 60 * 60 * 1000;

/**
 * The time limits on calls to the container, where the timings name none. Before them a container that stopped
 * answering held the object's queue for good: on 9 December 2026 one look waited until Cloudflare's 15-minute limit
 * reset the object, and every new object waited on the container past its 30-second start limit.
 */
export const BOX_CALL_MS = 20_000;
export const BOX_SAVE_MS = 180_000;
/** The saves before a sleep, together, where the timings name no time. Inside the look's limit, with room to stop. */
export const SLEEP_SAVES_MS = 420_000;
/** How long a command may keep a container awake with no reply and no message, where the timings name no time. */
export const BACKGROUND_MS = 30 * 60_000;
export { MEMORY_FULL_SHARE };
export const MEMORY_FULL_MS = 120_000;
/** The longest one look may take, saves included, so that a look never holds the queue until the object is reset. */
const LOOK_MS = 600_000;

/** The work, or an error once it has taken longer than `ms`. The work itself is not stopped, only no longer waited for. */
export function withLimit<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`The agent's container did not answer ${what} within ${Math.round(ms / 1000)} seconds.`)), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

export const AGENT_TIMINGS: AgentTimings = { lookMs: 30_000, idleMs: 900_000, projectSaveMs: 600_000, bootMs: 90_000, stopMs: 30_000, signedInIdleMs: 1_800_000 };

/**
 * Which model account an agent thinks with. Most use the workspace's model key, which the proxy adds outside the
 * container. An agent that runs Claude Code may instead use one person's own Claude subscription: that person
 * signs in to Claude Code inside the agent's container, on Anthropic's own page. Catervas never sees, keeps or
 * passes on that sign-in, as Anthropic's terms require: the agent's calls to Anthropic then go straight out of
 * the container, not through the proxy, and the sign-in is left out of every save, so it ends when the agent sleeps.
 */
export type ModelAccount =
  | { uses: "workspace-key" }
  | { uses: "subscription"; personId: string; name: string; since: number }
  // A person's own OpenRouter account, for an agent on Goose: its key is kept in the agent's vault, and the proxy puts
  // it in place of a stand-in on each call to OpenRouter (owner, 5 December 2026).
  | { uses: "openrouter"; personId: string; name: string; since: number }
  // A person's own ChatGPT plan, for an agent on Goose: Goose signs in itself inside the container and keeps its
  // sign-in in the agent's home folder; its calls to OpenAI go straight out of the container.
  | { uses: "chatgpt"; personId: string; name: string; since: number };


/** Only an agent that runs Claude Code can use a person's Claude subscription. */
const SUBSCRIPTION_HARNESS = "claude-code";

/** What a conversation from before an agent moved to Cato says when someone writes in it (owner, 12 December 2026). */
export const MOVED_TO_CATO_WORDS = "This conversation was with Claude Code, which Catervas Cloud no longer runs. Your agent now runs Cato. Start a new conversation.";

/** The plain sentences an agent on a person's Claude subscription says. */
export const SUBSCRIPTION_WORDS = {
  signInAgain: (agent: string, person: string) =>
    `${agent} uses ${person}'s Claude subscription, and that sign-in ends each time ${agent} goes to sleep. ${person} signs ${agent} in again from its Settings, under Agent program, with "Sign in to Claude". Your message is kept, and ${agent} answers it once it is signed in.`,
  notFinished: (agent: string) => `The sign-in to Claude was not finished, so ${agent} is still not signed in. Open "Sign in to Claude" again and follow the steps to the end.`,
  onlyThePerson: (person: string) => `This agent uses ${person}'s own Claude subscription, so only ${person} can sign it in. To use your own subscription instead, choose it under Agent program first.`,
  locked: "A locked agent reaches only the addresses an Owner lets it reach, and a Claude subscription needs Anthropic's own addresses. Open the agent's internet first, then choose the subscription.",
  notClaudeCode: "Only an agent that runs Claude Code can use a Claude subscription.",
  notOffered: "Agents in Catervas Cloud run Cato, which cannot sign in to Claude itself. To use a Claude subscription, save its token as the workspace's model key.",
  noSignInHere: "This agent uses the workspace's model key, so there is nothing to sign in to here. To use your own Claude subscription instead, choose it under Agent program.",
} as const;

/** The pieces a deployment plugs into an agent's object. */
export interface AgentPieces {
  /** The agent's container. Null where there are none, which leaves the agent unable to wake. */
  box: AgentBox | null;
  /** Which harness runs, and how. */
  harness: CloudHarness;
  /** What the container is started with beside Catervas's own, such as stand-in keys. */
  env: (spec: AgentSpec) => Record<string, string>;
  /** Hand some of the container's outgoing calls to code outside it, such as the code that adds the model key. */
  outbound: (agent: { agentId: string; groupId: string | null }) => Promise<void>;
  /** The limits socket, asked for the idle time. */
  limits: CloudLimits;
  /**
   * Whether the proxy adds the keys outside the container: its calls to the model, GitHub and Catervas's own tools
   * are handed to it, and it is started with stand-ins. Left out, it is so where the deployment exports
   * `AgentProxy` and the object has a container.
   */
  keysOutside?: boolean;
  /** How the object reaches GitHub and connectors' services, for their sign-ins. The tests put stand-ins here. */
  send?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
  /** The version of the shared image, which a snapshot must have been taken on to be used. */
  imageVersion: string;
  /** Whether a snapshot of the disk is taken before sleep and used to wake, between releases of the image. */
  snapshots: boolean;
  /**
   * Whether a person may use their own Claude subscription here. Left out, it is so where the deployment sets
   * `CLAUDE_SUBSCRIPTIONS` to "on": off until the owner has accepted Anthropic's terms for a hosting platform.
   */
  subscriptions?: boolean;
  /** How many saves of each kind are kept. */
  keepSaves: number;
  timings: AgentTimings;
}

/** A message for the agent, saved before anything else is done with it. */
interface Waiting {
  id: string;
  sessionId: string;
  text: string;
  author: { personId: string; name: string } | null;
  at: number;
  /** The id of the turn this message begins, for the logs. */
  turn?: string;
  /** The files the person attached, by their uploads' ids, written into the project folder when it is given. */
  uploads?: string[];
}

/** A file uploaded for a message not sent yet, kept in the storage bucket until its message is given. */
interface UploadRecord {
  name: string;
  bytes: number;
  createdAt: number;
}

const UPLOAD_ID = /^[0-9a-f]{24}$/;
/** Where an upload's bytes wait in the storage bucket. */
const uploadKey = (agentId: string, id: string) => `uploads/${agentId}/${id}`;

/** What the box program says when a file the agent named cannot be read, in the daemon's words (project-folder.ts). */
function unreadable(problem: string, file: string, what: string): CatervasError {
  const where = `"${file}"`;
  switch (problem) {
    case "outside":
      return new CatervasError(403, `${where} is not inside your project folder. ${what.charAt(0).toUpperCase() + what.slice(1)} can only come from a file inside your project folder.`);
    case "folder":
      return new CatervasError(400, `${where} is a folder. Name the file inside it.`);
    case "not-a-file":
      return new CatervasError(400, `${where} is not an ordinary file, so it cannot be used as ${what}.`);
    case "asleep":
      return new CatervasError(409, "The agent is asleep, so its files cannot be read now. They can be read while it is awake.");
    default:
      return new CatervasError(404, `There is no file at ${where} in your project folder.`);
  }
}

/** An approval request still waiting for a person. */
interface OpenRequest {
  id: string;
  sessionId: string | null;
  tool: string;
  toolName: string | null;
  toolKind: ToolKind | null;
  options: PermissionOption[];
  /** A fingerprint of the tool's name and exactly what it was given. */
  fingerprint: string;
  /** The run of the container it was asked in. An answer reaches only that run's runner. */
  epoch: number;
  at: number;
  /** True for a question Catervas itself put for the agent, which is answered to the workspace's object, not the harness. */
  own?: boolean;
  /** The person whose message the agent was answering when it asked, who is asked first. */
  askedOf?: string | null;
}

/**
 * An agent as the cloud host answers for it: every field the dashboard reads of an agent on a self-hosted Catervas
 * (`AgentView` in `packages/daemon/src/manager-shared.ts`), with what the cloud does not have yet left empty, and
 * the cloud's own fields beside them.
 */
/**
 * A refused waking's reason, as the person who caused it reads it. A refusal for a cap (`full`) says what happens
 * next. When something waits for the agent (`waits`), the agent wakes by itself, and a person's message says that the
 * message waits. A pressed Wake up, an opened terminal or a new conversation waits for nothing, so it says to try
 * again later. Any other refusal is passed on as it is.
 */
export function wakeRefusal(reason: string, why: string, full = false, waits = false): string {
  if (!full) return reason;
  if (waits && why === "a message") return `${reason} Your message waits, and the agent wakes by itself to answer it when a place frees.`;
  if (waits) return `${reason} The agent wakes by itself when a place frees.`;
  return `${reason} Try again in a few minutes.`;
}

/** Why the agent waits for a place to wake, kept until it wakes. */
interface WantsWake {
  /** When it was first refused, in milliseconds since 1970. */
  since: number;
  /** True when Catervas wants it awake too, for a notice or a job's run, not only for a person's message. */
  catervas: boolean;
}

/** How often an agent that waits for a place tries again by itself, where its timings name no other time. */
const WAIT_RETRY_MS = 60_000;
/** How long an agent waits for a place before what waited for it is given up, where its timings name no other time. */
const WAIT_LIMIT_MS = 60 * 60_000;

/** The longest instructions file the cloud keeps for an agent, in characters. */
const INSTRUCTIONS_MAX = 100_000;

interface KeptInstructions {
  content: string;
  /** True while a person's save waits to be written into the container at the agent's next start. */
  pending: boolean;
}

/** What adding an ecosystem gave a cloud agent, in the daemon's `EcosystemAdded` form. */
export interface EcosystemAddedView {
  agent: CloudAgentView;
  connectors: string[];
  skills: string[];
  instructions: "written" | "already";
  nextWaking?: boolean;
}

/** What a job lends one conversation of its run: its own model, and its connectors with the keys the job holds. */
export interface Lent {
  model?: string;
  connectors?: { connector: CloudConnector; env?: Record<string, string> }[];
}

export interface CloudAgentView {
  id: string;
  name: string;
  harness: AgentSpec["harness"];
  runtime: AgentSpec["runtime"];
  /** The harness options chosen for the agent, as text: an RPC answer carries no value of unknown kind. */
  settings: Record<string, string | number | boolean | null>;
  toolchains: AgentSpec["toolchains"];
  approvals: AgentSpec["approvals"];
  autostart: boolean;
  group: { id: string; name: string } | null;
  /** Whether it only runs jobs: asleep between runs, with no chat of its own but the conversation of a run that is going. */
  jobsOnly: boolean;
  /** The agent's connectors are listed by `GET /api/agents/:id/connectors`; none are given here. */
  connectors: Record<string, string>[];
  skills: string[];
  inheritedSkills: string[];
  /** The ready-made ecosystems given to it, by id. */
  ecosystems: string[];
  /** How many connectors it has, which the cloud lists on their own tab rather than in this view. */
  connectorCount: number;
  github: null;
  githubInherited: boolean;
  repositories: string[];
  /** The project folder as the agent sees it inside its container. */
  workspacePath: string;
  prTemplate: string | null;
  /** The harness's own choices, such as its model, effort and mode, as it last reported them. */
  options: HarnessOption[];
  /**
   * For Cato: the chat's model list, with every model of every key and plan of the workspace's Model center that it
   * can use. Its place is the harness's own model choice, which is then left out of `options`.
   */
  modelPicks?: ModelPicks;
  /** The commands the harness last listed, offered in the message box after a "/". */
  commands: SlashCommand[];
  state: string;
  /** True while its container sleeps; it wakes with its next message. */
  asleep: boolean;
  activity: "idle" | "busy" | "awaiting-approval";
  /** Whether the agent's program, awake now, can read a message in the middle of its work (Send now in the chat). */
  canSteer: boolean;
  error: string | null;
  size: BoxSize;
  /** What waits for a person. `askedOf` is turned into the daemon's `askFirst` by whoever knows the workspace's people. */
  pendingPermissions: { id: string; sessionId: string | null; tool: string; toolKind: ToolKind | null; options: PermissionOption[]; askedOf?: string | null; askedAt?: number }[];
  /** The cards of questions the agent asked in its chats with ask_in_chat that still wait, as Waiting on you lists them. */
  chatQuestions: OpenChatQuestion[];
  /** Messages saved that the agent has not been given yet, because it is waking. */
  waiting: number;
  /** The number of the agent's newest event, which a dashboard with no live connection reads to know there is more. */
  lastEvent: number;
  saved: { home: number | null; project: number | null };
  usage: { memoryBytes: number | null; memoryLimitBytes: number | null; diskBytes: number | null; diskTotalBytes: number | null; commands: number; programs?: string[] } | null;
  createdAt: number;
  updatedAt: number;
}

/** A new key for the program that holds an agent's container: 32 random bytes in hex. */
function newBoxKey(): string {
  return [...crypto.getRandomValues(new Uint8Array(32))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** A ChatGPT sign-in with a device code under way, as the agent's object keeps it. */
interface ChatGptDevice {
  userCode: string;
  verificationUrl: string;
  expiresAt: number;
  person: { id: string; name: string };
}

/** Why the device-code sign-in did not start: OpenAI offers it only where the person switched it on. */
export const CHATGPT_DEVICE_OFF =
  "OpenAI did not start the sign-in with a code. Switch on device code sign-in in ChatGPT's settings, under Security, then try again. You can also sign in with the browser instead.";

/** A ChatGPT browser sign-in under way, as the agent's object keeps it: the page Goose gave, and which attempt it is. */
interface ChatGptSignIn {
  page: string | null;
  /** Each start gets a new one, so that the late answer of a cancelled attempt never ends a newer one. */
  attempt?: string;
}

/** The return address that makes Goose stop waiting at once, when the person cancels a browser sign-in. */
const CHATGPT_CANCEL_RETURN = "/auth/callback?error=cancelled&error_description=The%20sign-in%20was%20cancelled.";


/**
 * Why a ChatGPT sign-in did not finish, in words a person can act on. Goose waits 300 seconds for the address
 * (OAUTH_TIMEOUT_SECS in its chatgpt_codex provider), and OpenAI takes each code once.
 */
export function chatGptFailureWords(error: string): string {
  if (/timed? ?out|timeout|elapsed/i.test(error)) {
    return "The ChatGPT sign-in ended, because Goose waits only 5 minutes for the address. Start it again, and paste the new address within 5 minutes.";
  }
  if (/401|403|unauthori[sz]ed|invalid_grant|validate your token|exchange failed/i.test(error)) {
    return "OpenAI did not accept this sign-in. Each address works only once, and only for the sign-in page that was opened last. Start the sign-in again, and paste the new address within 5 minutes.";
  }
  return `The ChatGPT sign-in did not finish: ${error.slice(0, 300)} Start it again.`;
}

/** The header in which the agent program gives the conversation a connector call comes from. */
const CONVERSATION_HEADER = "x-catervas-conversation";
/** How the id of a question about one connector tool call begins. */
const GATE_QUESTION = "catervas-gate-";

/** A connector's title for the person, from Catervas's list, or its own name. */
function connectorTitle(name: string): string {
  return CATALOG.find((entry) => entry.name === name)?.title ?? name;
}

const K = {
  inbox: "agent.inbox",
  /** What a job lent each of its run's conversations: the job's model and connectors, by Catervas's id for it. */
  lent: "agent.lent",
  requests: "agent.requests",
  grant: "agent.grant",
  size: "agent.size",
  token: "agent.token",
  canResume: "agent.can-resume",
  /** Whether the harness said at its start that it can read a message in the middle of a turn. */
  canSteer: "agent.can-steer",
  stats: "agent.stats",
  /** Set once the Catervas guide skill was given to this Cato agent, so that switching it off holds. */
  catoGuide: "agent.cato-guide",
  /**
   * When an agent made on another program (Claude Code) was moved to Cato at its first start after the cloud began to
   * hold Cato agents only (owner, 12 December 2026). Its conversations from before cannot be picked up again.
   */
  movedToCato: "agent.moved-to-cato",
  /** Since when the container has not said how it stands, while it runs. */
  unanswered: "agent.unanswered",
  /** Since when the container's programs have held nearly all its memory. */
  memoryFull: "agent.memory-full",
  oomSeen: "agent.oom-seen",
  raise: "agent.raise",
  snapshot: "agent.snapshot",
  idleSince: "agent.idle-since",
  lastEvent: "agent.last-event",
  projectSaved: "agent.project-saved",
  homeSaved: "agent.home-saved",
  awakeSince: "agent.awake-since",
  /** When the agent was last given a message, by a person, a job or a loop. */
  lastMessage: "agent.last-message",
  destroying: "agent.destroying",
  /** Since when a command has run with no reply going and no message waiting. */
  backgroundSince: "agent.background-since",
  /** The container's count of commands the kernel stopped in the work group, as last seen. */
  workOomSeen: "agent.work-oom-seen",
  diskWarned: "agent.disk-warned",
  groupId: "agent.group",
  startedOn: "agent.started-on",
  jobsTools: "agent.jobs-tools",
  turns: "agent.turns",
  internet: "agent.internet",
  githubRepos: "agent.github-repositories",
  /** The ecosystems the agent was given, by id, whose instructions go into its briefing at each start. */
  ecosystems: "agent.ecosystems",
  /** Files uploaded for messages not sent yet, by id. Their bytes wait in the storage bucket. */
  uploads: "agent.uploads",
  models: "agent.usable-models",
  /**
   * The harness's instructions file as last read from the agent's container or saved by a person, with whether a
   * person's save still has to be written into the container at its next start.
   */
  instructions: "agent.instructions",
  modelAccount: "agent.model-account",
  /** The entry a person chose in the chat's model list: a source of the Model center and a model, "sourceId model". */
  modelPick: "agent.model-pick",
  /** The way in to a model the agent's containers last started on, so that a conversation gets only a model of it. */
  modelWay: "agent.model-way",
  claudeSignIn: "agent.claude-sign-in",
  /** The key the program holding the running container asks for (gap 12 of the cloud audit). */
  boxKey: "agent.box-key",
  /** An OpenRouter sign-in under way: its state, the secret behind its challenge, and when it ends. */
  openRouterSignIn: "agent.openrouter-sign-in",
  /** A ChatGPT sign-in under way inside the container: the page Goose gave, and who started it. */
  chatgptSignIn: "agent.chatgpt-sign-in",
  /** How the last ChatGPT sign-in ended, so that a pasted address can be answered with the real result. */
  chatgptOutcome: "agent.chatgpt-outcome",
  /** A ChatGPT sign-in with a device code under way, run inside the container, and the person it is for. */
  chatgptDevice: "agent.chatgpt-device",
  heldForSignIn: "agent.held-for-sign-in",
  /** Set while the agent waits for a place to wake after a cap refused it (`WantsWake`). */
  wantsWake: "agent.wants-wake",
  /** The conversations already told that the agent waits for a place, so that each is told once. */
  waitLines: "agent.wait-lines",
  /**
   * Whether an open dashboard follows the agent's chat over its workspace's live connection, and a number that grows
   * each time one starts to follow. New events go to the workspace only while one follows (scaling study, step 3).
   */
  watched: "agent.watched",
  /** The conversations that were given a container of their own (`CHAT_CONTAINERS`), so that deleting the agent stops and forgets each. */
  chatBoxes: "agent.chat-boxes",
  /** What the agent's object keeps of each conversation's own runner (`ChatState`), by Catervas's id for the conversation. */
  chats: "agent.chats",
  /** What the looks at each conversation's own container keep (`ChatLooks`), by Catervas's id for the conversation. */
  chatLooks: "agent.chat-looks",
  /**
   * The answer a person gave to each conversation's request while its own container slept, as the request's
   * fingerprint, used once for exactly the same request in that conversation. `grant` holds the agent's own.
   */
  chatGrants: "agent.chat-grants",
  /**
   * The conversations whose own container waits for a place to wake after a cap refused it (`ChatWait`), by
   * Catervas's id for the conversation. `wantsWake` and `waitLines` hold the same for the agent's own container.
   */
  chatWaits: "agent.chat-waits",
  /**
   * The conversations whose own runner this object connected to and has not seen go since, so that an object started
   * again connects to those still awake at once, and does not show the agent asleep until their next look.
   */
  chatsUp: "agent.chats-up",
  watchedTimes: "agent.watched-times",
} as const;

/**
 * What the agent's object keeps of the runner in a conversation's own container: the secret it was started with, the
 * epoch of its start, and the last of its own event numbers taken, which the runner is asked to send events after.
 */
interface ChatState {
  token: string;
  epoch: number;
  cursor: number;
}

/**
 * What the agent's object keeps between the looks at a conversation's own container (`conversationLooked`): the
 * rules of `look` for one conversation. Kept apart from `ChatState`, which exists only once a runner started there.
 */
interface ChatLooks {
  /** Since when the conversation's container has been idle. */
  idleSince?: number | null;
  /** When the conversation was last given a message, for the longest awake time. */
  lastMessage?: number;
  /** The conversation's own size, once it moved up from the agent's. */
  size?: BoxSize;
  /** A move up a size waiting for the conversation's reply to end, or at once when its memory stayed full. */
  raise?: { to: BoxSize; why?: "memory-full" };
  /** Since when a command has run in the conversation's container with no reply going and no message waiting. */
  backgroundSince?: number | null;
}

/** A conversation's own container as the agent's object holds it while it runs: the box, its driver and its runner. */
/**
 * Why a conversation's own container waits for a place to wake, kept until it wakes, as `WantsWake` is for the agent's
 * own container. `told` is set once the conversation was told that its message waits, so that it is told once.
 */
interface ChatWait extends WantsWake {
  told?: boolean;
}

interface Chat {
  box: RemoteBox;
  driver: CloudflareDriver;
  link: RunnerLink | null;
}

/** What the agent is told after its container moved up a size: because its memory stayed full, or after a kill. */
function raisedWords(full: boolean): string {
  return full
    ? "Your container's memory stayed full, so it became too slow to work, and what was running in it stopped. Your container now has more memory. If a command you ran is still needed, run it again, then carry on with your task."
    : "A command you ran was stopped because your container ran out of memory. Your container now has more memory. If that command is still needed, run it again, then carry on with your task.";
}

/** How long the agent gathers new events before it sends them to its workspace together, in milliseconds. */
export const FORWARD_MS = 80;

/** How long the list of models the workspace's key can use is kept before the provider is asked again. */
const MODELS_KEPT_MS = 6 * 60 * 60 * 1000;

/** A mark that tells one key from another without keeping the key itself. */
async function keyMark(key: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key)));
  return Array.from(digest.slice(0, 12), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Whether an agent's container may reach the internet, and, when it may not, the addresses it may still reach. */
export interface AgentInternet {
  locked: boolean;
  allow: string[];
}

/** Cloudflare lets a container be handed at most this many addresses; Catervas's own take some of them. */
export const MOST_ADDRESSES = 128;

/** An answer to the Worker: the value, or a refusal with its status and words. */
export type Answer<T> = { value: T } | { refused: { status: number; message: string } };

async function guarded<T>(work: () => Promise<T>): Promise<Answer<T>> {
  try {
    return { value: await work() };
  } catch (error) {
    return { refused: { status: error instanceof CatervasError ? error.status : 502, message: (error as Error).message } };
  }
}

/** The addresses Catervas itself hands to code outside every container. */
function ownAddresses(): string[] {
  return ["files.internal", TOOLS_HOST, ...PROXIED.model, ...PROXIED.github];
}

/** An address a person may let a locked agent reach: a host name, with no scheme, path or port. */
const HOST = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/**
 * An Owner's choice for an agent's internet, checked: the addresses are host names, at most as many as Cloudflare
 * lets a container be handed beside Catervas's own. Throws a refusal in plain words.
 */
export function internetFrom(body: unknown): AgentInternet {
  const { locked, allow } = (body ?? {}) as { locked?: unknown; allow?: unknown };
  if (typeof locked !== "boolean") throw new CatervasError(400, 'Say whether the agent is locked, as "locked": true or false.');
  if (allow !== undefined && (!Array.isArray(allow) || allow.some((host) => typeof host !== "string"))) throw new CatervasError(400, 'Give the addresses it may reach as a list, in "allow".');
  const clean = [...new Set(((allow as string[] | undefined) ?? []).map((host) => host.trim().toLowerCase()))];
  const wrong = clean.find((host) => !HOST.test(host));
  if (wrong !== undefined) throw new CatervasError(400, `"${wrong}" is not an address an agent can be let reach. Give host names only, such as registry.npmjs.org.`);
  const room = MOST_ADDRESSES - ownAddresses().length;
  if (clean.length > room) throw new CatervasError(400, `A locked agent can be let reach at most ${room} addresses.`);
  return { locked, allow: clean };
}

/** The secrets an agent's vault may keep, by name: its GitHub token, and the keys of its connectors. */
const SECRET_NAME = /^(github-token|openrouter-key|connector\/[a-z0-9-]{1,64}\/[a-z0-9_-]{1,64})$/;

/**
 * What a container is started with where the proxy adds the keys outside it: a stand-in in place of each key, and
 * git told to send the stand-in to GitHub over https, where the proxy swaps it for the agent's own token.
 */
/** The runner's words when a conversation is still busy with the message before. */
const STILL_WORKING = /still working on its last message/;

/**
 * A request's id with a container for each conversation: the epoch of the runner that asked, then the runner's own
 * id. Each harness numbers its requests from the start, so two containers can give the same id; epochs are the
 * agent's own and never repeat, so this id names one request of the whole agent.
 */
function chatRequestId(epoch: number, id: string): string {
  return `c${epoch}-${id}`;
}
const CHAT_REQUEST_PREFIX = /^c\d+-/;

export function standInEnv(): Record<string, string> {
  return {
    ANTHROPIC_API_KEY: STAND_INS.model,
    GH_TOKEN: STAND_INS.github,
    GIT_CONFIG_COUNT: "2",
    GIT_CONFIG_KEY_0: "credential.https://github.com.helper",
    GIT_CONFIG_VALUE_0: `!f() { echo username=x-access-token; echo password=${STAND_INS.github}; }; f`,
    // ssh cannot be handed to the proxy, so a GitHub address written for ssh is reached over https.
    GIT_CONFIG_KEY_1: "url.https://github.com/.insteadOf",
    GIT_CONFIG_VALUE_1: "git@github.com:",
  };
}

/**
 * Whether a tool's own name, as the harness gives it, is read_goal or report_goal of the workspace connection, as
 * `isGoalToolName` on the daemon says: Claude Code writes "mcp__catervas-workspace__report_goal". The Design System's
 * tools count too, as `isDesignSystemToolName` on the daemon: they only read and change the design the person sees.
 */
function isGoalTool(name: string | undefined): boolean {
  const match = typeof name === "string" ? /^(?:mcp__)?([a-z0-9-]+)(?:__|[.:/])([a-z_]+)$/.exec(name) : null;
  return match !== null && match[1] === WORKSPACE_CONNECTOR && (match[2] === "read_goal" || match[2] === "report_goal" || DESIGN_SYSTEM_TOOL_NAMES.has(match[2]!));
}

/** A fingerprint of a tool's name and exactly what it was given. */
async function fingerprint(tool: string, input: unknown): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${tool}\n${JSON.stringify(input ?? null)}`));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function randomToken(): string {
  return [...crypto.getRandomValues(new Uint8Array(24))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** A conversation's title as the list shows it: one line, at most 80 characters. */
function shortTitle(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > 80 ? `${line.slice(0, 79)}…` : line;
}

/**
 * One agent's Durable Object: the agent part of the store, its chat record and its container. Every event the
 * runner sends is kept here as it arrives, numbered for the agent as a whole, so that each new container carries
 * on from the last number kept. The object holds the WebSocket to the runner itself, and asks the container how
 * it stands every half minute while it is awake, which is what keeps it awake; when the agent has been idle for
 * the idle time, it saves the files and lets the container sleep. A message to a sleeping agent is saved first,
 * and the agent woken for it.
 *
 * A deployment gives the pieces of its own by extending this class and overriding `pieces`.
 */
export class AgentObject extends DurableObject<CloudEnv> {
  protected readonly store: Store;
  private readonly box: AgentBox | null;
  private readonly driver: CloudflareDriver | null;
  private readonly made: AgentPieces;
  private link: RunnerLink | null = null;
  /** Each conversation's own container, where it has one (`perConversation`), by Catervas's id for the conversation. */
  private readonly chats = new Map<string, Chat>();
  /** The harness's ids of conversations deleted since this object started, whose late events are dropped. */
  private readonly deletedHarnessIds = new Set<string>();
  /** How many times in a row a message was refused because the harness had not yet let go of the reply before. */
  private stillWorkingTries = 0;
  /** The same, for each conversation with a container of its own. */
  private readonly chatStillWorking = new Map<string, number>();
  /**
   * One change of the container at a time: waking, sleeping, delivering. With a container for each conversation it
   * holds only work for the agent as a whole, and each conversation's own work is in its queue (`chatSerial`).
   */
  private queue: Promise<unknown> = Promise.resolve();
  /** Each conversation's own queue, with a container for each conversation, while work waits in it (`chatSerial`). */
  private readonly chatQueues = new Map<string, Promise<unknown>>();
  /** The notices from Catervas being handed to a conversation now, by their numbers (`promptFromCatervas`). */
  private readonly handing = new Map<number, Promise<unknown>>();
  /** The conversations whose runner an object started again connects to now, which count as awake meanwhile. */
  private readonly chatsReaching = new Set<string>();
  private routes: RouteTable;
  /** The agent's own secrets, such as its GitHub token, sealed under the deployment's vault key. */
  private readonly vault: ObjectVault;
  private readonly connections: AgentConnections;
  /** How a call leaves for a service on the internet. */
  private readonly sendOut: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

  constructor(ctx: DurableObjectState, env: CloudEnv) {
    super(ctx, env);
    this.store = new Store(objectSql(ctx.storage));
    this.made = this.pieces();
    this.box = this.made.box;
    // An object started again while its container runs needs the key that container was given.
    this.box?.useKey(this.get<string>(K.boxKey) ?? null);
    this.driver = this.box ? new CloudflareDriver(this.box, this.made.timings.bootMs) : null;
    this.routes = this.agentRoutes();
    this.vault = new ObjectVault(ctx.storage.kv, () => env.VAULT_KEY);
    const send = this.made.send ?? ((input, init) => fetch(input, init));
    this.sendOut = send;
    // A connector answered with the workspace's own sign-in, Google Search Console, is passed to the workspace's object.
    const workspaceConnectors: WorkspaceConnectors = {
      signedIn: async (name) => (await this.workspace()?.workspaceConnectorSignedIn(name)) ?? false,
      beginSignIn: async (name, origin) => {
        const stub = this.workspace();
        if (!stub) throw new CatervasError(409, `${name} signs in for a whole workspace, and this agent is in none.`);
        const answer = await stub.beginWorkspaceConnectorSignIn(name, origin);
        if ("refused" in answer) throw new CatervasError(answer.refused.status, answer.refused.message);
        return answer.value.url;
      },
      signOut: async (name) => {
        const stub = this.workspace();
        if (!stub) throw new CatervasError(409, `${name} signs in for a whole workspace, and this agent is in none.`);
        const answer = await stub.signOutWorkspaceConnector(name);
        if ("refused" in answer) throw new CatervasError(answer.refused.status, answer.refused.message);
      },
      call: async (name, method, headers, body) => {
        const stub = this.workspace();
        if (!stub) return Response.json({ error: `${name} signs in for a whole workspace, and this agent is in none.` }, { status: 409 });
        return stub.workspaceConnectorCall(this.agentId(), name, method, headers, body);
      },
    };
    this.connections = new AgentConnections(ctx.storage.kv, this.vault, () => vaultKeyBytes(env.VAULT_KEY), () => this.agentId(), send, workspaceConnectors);
    // An object started again while its container runs, as after a release, connects to the runner again and
    // asks it for every event after the last one kept. It hands the container's calls to the proxy again, so that
    // they reach this release's proxy.
    // "starting" and "stopping" belong to work of an object that is gone, so an object started again corrects them.
    const left = this.agentIdOrNull() ? this.store.getAgent(this.agentId())?.state : undefined;
    if (this.box && !this.box.running && (left === "starting" || left === "stopping")) this.store.setState(this.agentId(), "stopped");
    if (this.box && !this.box.running && left !== undefined && left !== "stopped") ctx.waitUntil(this.giveBackPlace());
    // Questions about tool calls left by an object that is gone wait for nobody: their calls ended with it.
    if (left !== undefined) ctx.waitUntil(Promise.resolve().then(() => this.withdrawGateQuestions(undefined)).catch(() => undefined));
    // A reply left going by a container that stopped while no object watched it is ended, or the conversation shows
    // as working for good and takes no message (production, 9 December 2026).
    if (this.box && !this.box.running && this.agentIdOrNull()) {
      ctx.waitUntil(
        this.serial(async () => {
          if (this.box?.running) return;
          this.endTurnsOfGoneBox();
          if (this.store.getAgent(this.agentId())?.state !== "stopped") {
            this.store.setState(this.agentId(), "stopped");
            await this.tellWorkspace();
          }
        }).catch(() => undefined),
      );
    }
    if (this.box?.running && this.agentIdOrNull()) {
      ctx.blockConcurrencyWhile(async () => {
        try {
          // Cloudflare resets an object whose start waits more than 30 seconds, and the next one waited again.
          await withLimit(
            (async () => {
              await this.handOutbound().catch((error) => this.note("raw", { harness: "catervas", payload: { kind: "outbound-not-handed", message: String(error) } }));
              await this.reach();
            })(),
            this.boxCallMs(),
            "when its object started again",
          );
          this.watch();
          if (left === "starting" || left === "stopping") this.store.setState(this.agentId(), "running");
          this.arm(Date.now() + 1_000);
        } catch (error) {
          this.link?.close();
          this.link = null;
          this.note("error", { message: `The agent's object could not reach its container again: ${(error as Error).message}` });
          // The next look tries again, and puts a container that never answers to sleep.
          this.arm(Date.now() + this.made.timings.lookMs);
        }
      });
    }
    // With a container for each conversation, an object started again connects at once to each conversation's runner
    // that it held, where that container is still awake, each in its conversation's queue. Until then the
    // conversation counts as awake, so that the agent does not show as asleep until the next look.
    if (this.agentIdOrNull() && this.perConversation()) {
      for (const sessionId of this.get<string[]>(K.chatsUp) ?? []) {
        this.chatsReaching.add(sessionId);
        ctx.waitUntil(
          this.chatSerial(sessionId, () => this.reachChatAgain(sessionId))
            .catch(() => undefined)
            .finally(() => this.chatsReaching.delete(sessionId)),
        );
      }
    }
  }

  /**
   * A container that stopped while the object was gone, as during a release, still holds its place in the counts of
   * containers awake, the workspace's and the deployment's. An object started again that finds its container stopped
   * gives the place back (scaling step 4, 4 December 2026). Until then such a place was taken for good.
   */
  async giveBackPlace(): Promise<void> {
    if (this.box?.running || !this.agentIdOrNull()) return;
    await this.workspace()
      ?.containerSlept(this.agentId())
      .catch(() => undefined);
  }

  /** Whether the agent's container runs now, asked by the count of containers awake when it is full. */
  async containerAwake(): Promise<boolean> {
    return this.box?.running === true;
  }

  /** The pieces plugged in. The built-in ones run Cato (Goose) in the object's own container, with nothing added. */
  protected pieces(): AgentPieces {
    const container = this.ctx.container;
    return {
      box: container ? new CloudflareBox(container) : null,
      harness: GOOSE_IN_BOX,
      env: () => (this.proxy() ? standInEnv() : {}),
      outbound: async () => undefined,
      limits: { check: async () => ({ allowed: true }) },
      imageVersion: "dev",
      snapshots: false,
      keepSaves: 3,
      timings: AGENT_TIMINGS,
    };
  }

  // ---- Called by the Worker ---------------------------------------------

  /** Make the agent in this object, in its workspace. It starts asleep, with an empty disk, and wakes when needed. */
  async create(spec: AgentSpec, group: GroupSpec | null): Promise<CloudAgentView> {
    if (this.agentIdOrNull()) throw new CatervasError(409, "This agent is made already.");
    // The agent's record names its workspace, which is kept in its own object; the copy here is only for that.
    if (group) this.store.saveGroup(group);
    this.store.insertAgent(spec, "stopped");
    this.kv(K.groupId, group?.id ?? null);
    // A new agent starts at the starting size (standard-1 since 9 December 2026, "small" before).
    this.kv<BoxSize>(K.size, START_SIZE);
    this.giveCatoGuide();
    await this.tellWorkspace();
    return this.view();
  }

  /**
   * The cloud holds Cato agents only (owner, 12 December 2026). An agent made earlier on another program (Claude
   * Code) runs Cato from its next start: its program becomes Goose, its program's own choices are cleared, and the
   * instructions last kept for it are written into Cato's instructions file. Its conversations from before stay
   * readable, but Cato cannot pick them up again (`resume`).
   */
  private moveToCato(): void {
    const record = this.record();
    if (record.spec.harness.id === GOOSE_IN_BOX.id) return;
    this.store.updateSpec({ ...record.spec, harness: { id: GOOSE_IN_BOX.id }, settings: {} });
    // Claude Code's model, effort and mode choices are not Cato's; Cato lists its own when a conversation opens.
    this.store.setOptions(record.spec.id, []);
    const kept = this.get<KeptInstructions>(K.instructions);
    if (kept !== undefined) this.kv(K.instructions, { content: kept.content, pending: true });
    // Claude Code's own sign-in inside the container means nothing to Cato, which uses the workspace's model access.
    if (this.get<ModelAccount>(K.modelAccount)?.uses === "subscription") this.kv<ModelAccount>(K.modelAccount, null);
    this.kv(K.movedToCato, Date.now());
    console.log(JSON.stringify({ agent: "moved-to-cato", agentId: record.spec.id, from: record.spec.harness.id }));
  }

  /**
   * Give a Cato agent (an agent on Goose) the Catervas guide skill, once: when it is made, or at its first start after
   * Catervas gave it, for an agent made before. The image copies it into the agent's skills folder at each start, with
   * Catervas's current words. Agents on other programs never get it.
   */
  private giveCatoGuide(): void {
    this.moveToCato();
    const record = this.record();
    if (record.spec.harness.id !== GOOSE_IN_BOX.id || this.get<boolean>(K.catoGuide) === true) return;
    const had = record.spec.skills ?? [];
    if (!had.includes(CATO_GUIDE_SKILL)) this.store.updateSpec({ ...record.spec, skills: [...had, CATO_GUIDE_SKILL] });
    this.kv(K.catoGuide, true);
  }

  async view(): Promise<CloudAgentView> {
    const record = this.record();
    const requests = this.requests();
    const busy = this.busy();
    const stats = this.get<BoxStats>(K.stats);
    const awake = this.box?.running === true;
    // With a container for each conversation, the agent's own never starts. It takes messages, so it is "running",
    // and only an agent-wide problem shows as "error"; it is asleep only while no conversation's container is awake.
    const perConversation = this.perConversation();
    const chatsAwake = perConversation && (this.chatsReaching.size > 0 || [...this.chats.keys()].some((sessionId) => this.chatLinked(sessionId)));
    return {
      id: record.spec.id,
      name: record.spec.name,
      harness: record.spec.harness,
      runtime: record.spec.runtime,
      settings: record.spec.settings as Record<string, string | number | boolean | null>,
      toolchains: record.spec.toolchains,
      approvals: record.spec.approvals,
      autostart: false,
      // The agent's own workspace, by its id, whatever else the object's store keeps.
      group: record.spec.group ? { id: record.spec.group.groupId, name: this.store.listGroups().find((each) => each.spec.id === record.spec.group!.groupId)?.spec.name ?? "" } : null,
      jobsOnly: record.spec.jobsOnly === true,
      connectors: [],
      skills: record.spec.skills ?? [],
      inheritedSkills: [],
      ecosystems: this.get<string[]>(K.ecosystems) ?? [],
      connectorCount: this.connections.list().length,
      github: null,
      githubInherited: false,
      repositories: [],
      workspacePath: IN_BOX.project,
      prTemplate: record.spec.prTemplate ?? null,
      ...(await this.choicesWithModelPicks()),
      commands: this.commands(record.spec.id),
      state: perConversation ? (record.state === "error" ? "error" : "running") : record.state,
      asleep: perConversation ? !chatsAwake : !awake && record.state === "stopped",
      activity: requests.length > 0 ? "awaiting-approval" : busy.length > 0 ? "busy" : "idle",
      canSteer: (perConversation ? chatsAwake : awake) && this.get<boolean>(K.canSteer) === true,
      error: record.error,
      size: this.size(),
      pendingPermissions: requests.map(({ id, sessionId, tool, toolKind, options, askedOf, at }) => ({ id, sessionId, tool, toolKind, options, askedOf: askedOf ?? null, askedAt: at })),
      chatQuestions: this.chatQuestions(),
      waiting: this.inbox().length,
      lastEvent: this.store.maxSeq(record.spec.id),
      saved: { home: this.get<number>(K.homeSaved) ?? null, project: this.get<number>(K.projectSaved) ?? null },
      usage:
        stats && awake
          ? {
              memoryBytes: stats.memory.programsBytes ?? stats.memory.usedBytes,
              memoryLimitBytes: stats.memory.limitBytes,
              diskBytes: stats.disk.usedBytes,
              diskTotalBytes: stats.disk.totalBytes,
              commands: stats.commands.length,
              programs: stats.commands.slice(0, 3).map((each) => each.cmd.slice(0, 120)),
            }
          : null,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    };
  }

  /**
   * Delete the agent: its container, its saves and its record. Asked again, as a workspace's close that stopped
   * halfway does, it finds its tables already gone and only makes sure the container and the alarm are too.
   */
  async forget(): Promise<void> {
    let id: string | null = null;
    try {
      id = this.agentIdOrNull();
    } catch {
      // Emptied already by an earlier forget, in this same run of the object.
    }
    this.link?.close();
    for (const chat of this.chats.values()) chat.link?.close();
    this.kv(K.destroying, true);
    await this.endBox();
    for (const sessionId of this.get<string[]>(K.chatBoxes) ?? []) {
      const stub = id ? this.conversationBoxOf(id, sessionId) : null;
      await stub?.forget().catch(() => undefined);
    }
    if (id) await new AgentSaves(this.env.FILES, id).forget();
    if (id) await this.workspace()?.containerSlept(id).catch(() => undefined);
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }

  /** For trials: stop the container at once, with no warning and no save, as if it had died. */
  async kill(): Promise<void> {
    this.box?.signal(9);
    await this.box?.destroy().catch(() => undefined);
  }

  /** For trials: put the agent to sleep now, as its idle time would. */
  async sleepNow(): Promise<{ slept: boolean }> {
    return { slept: await this.serial(() => this.sleep("asked")) };
  }

  // ---- The agent's secrets: only code outside the containers reads them --

  /** The secret kept under a name, for the proxy, at the moment it adds it to a call on its way out. */
  async secretFor(name: string): Promise<string | undefined> {
    if (!SECRET_NAME.test(name)) return undefined;
    return this.vault.get(name);
  }

  async saveSecret(name: string, value: string, by: string | null): Promise<VaultEntry> {
    if (!SECRET_NAME.test(name)) throw new Error(`An agent keeps no secret called ${name}.`);
    return this.vault.set(name, value, by);
  }

  async forgetSecret(name: string): Promise<void> {
    this.vault.remove(name);
    if (name === "github-token") this.connections.forgetGitHubAccount();
  }

  /** Which secrets are kept, when and by whom. Never their values. */
  async secrets(): Promise<Record<string, VaultEntry>> {
    return Object.fromEntries(this.vault.names().map((name) => [name, this.vault.entry(name)!]));
  }

  /** Whether the agent's container reaches the internet. A change holds from its next waking. */
  async internet(): Promise<AgentInternet> {
    return this.get<AgentInternet>(K.internet) ?? { locked: false, allow: [] };
  }

  /** Lock or open the agent's internet, with the addresses it may still reach; checked first with `internetFrom`. */
  async setInternet(chosen: AgentInternet): Promise<AgentInternet> {
    const checked = internetFrom(chosen);
    this.kv(K.internet, checked);
    return checked;
  }

  // ---- Connectors and GitHub, called by the Worker and the proxy ---------
  //
  // A refusal thrown in an object reaches the Worker without its words, so these give it back as an answer.

  async connectorViews(): Promise<Answer<ConnectorView[]>> {
    return guarded(() => this.connections.views());
  }

  /**
   * Give the agent the parts of an ecosystem the person ticked, in one step, as the daemon's `addEcosystem` does on
   * a person's own computer. Its connectors become the cloud's own kinds; a part it already has, by name, is left
   * as it is, with its sign-in. Its skills are kept by name and copied into the agent's skills folder from the
   * image at each start. Its instructions go into the agent's briefing, once. An agent that is awake takes all of
   * it when it next wakes, because its program was started with what it had.
   */
  async addEcosystem(body: unknown, by: string): Promise<Answer<EcosystemAddedView>> {
    return guarded(() =>
      this.serial(async () => {
        const given = (body ?? {}) as { id?: unknown; connectors?: unknown; skills?: unknown };
        const names = (value: unknown) => (Array.isArray(value) && value.length <= 100 && value.every((each) => typeof each === "string") ? (value as string[]) : null);
        const chosen = { connectors: names(given.connectors ?? []), skills: names(given.skills ?? []) };
        if (typeof given.id !== "string" || !chosen.connectors || !chosen.skills) {
          throw new CatervasError(400, "Say which ecosystem to add, with the connectors and skills chosen from it.");
        }
        const ecosystem = chosenEcosystem(given.id, { connectors: chosen.connectors, skills: chosen.skills });
        const had = new Set(this.connections.list().map((each) => each.name));
        const parts = cloudPartsOf(ecosystem, {
          connectors: chosen.connectors.filter((name) => !had.has(name)),
          skills: chosen.skills,
        });
        for (const given of parts.connectors) await this.connections.add(given, by);
        const record = this.record();
        const skills = parts.skills.filter((name) => !(record.spec.skills ?? []).includes(name));
        if (skills.length > 0) this.store.updateSpec({ ...record.spec, skills: [...(record.spec.skills ?? []), ...skills] });
        const kept = this.get<string[]>(K.ecosystems) ?? [];
        const already = kept.includes(ecosystem.id);
        if (!already) this.kv(K.ecosystems, [...kept, ecosystem.id]);
        await this.tellWorkspace();
        return {
          agent: await this.view(),
          connectors: parts.connectors.map((each) => each.connector.name),
          skills,
          instructions: already ? "already" : "written",
          ...(this.box?.running === true && { nextWaking: true }),
        };
      }),
    );
  }

  /**
   * Give the agent one connector from the ready-made library, by its name there, as the agent's Connectors tab does
   * on a person's own computer. A program that needs keys is given with the keys the Owner typed. An agent that is
   * awake uses it from its next waking.
   */
  async addLibraryConnector(body: unknown, by: string): Promise<Answer<{ connectors: ConnectorView[]; nextWaking?: boolean }>> {
    return guarded(() =>
      this.serial(async () => {
        const given = (body ?? {}) as { name?: unknown; keys?: unknown };
        const entry = CATALOG.find((each) => each.name === given.name);
        if (!entry) throw new CatervasError(404, "There is no such connector in the library.");
        const keys = given.keys ?? {};
        if (typeof keys !== "object" || Array.isArray(keys) || Object.values(keys as object).some((each) => typeof each !== "string")) {
          throw new CatervasError(400, 'Give the connector\'s keys in "keys", each by its name.');
        }
        if (this.connections.list().some((each) => each.name === entry.name)) throw new CatervasError(409, `This agent already has ${entry.title}.`);
        const made = cloudConnectorOf(entry, keys as Record<string, string>);
        if ("why" in made) throw new CatervasError(400, `${entry.title} cannot be given to an agent in the cloud yet. ${made.why}`);
        const connectors = await this.connections.add(made, by);
        await this.tellWorkspace();
        return { connectors, ...(this.box?.running === true && { nextWaking: true }) };
      }),
    );
  }

  /**
   * Give the agent one ready-made skill, or take one away. The skills are kept by name; the agent's computer copies
   * those it has into its skills folder at each start and removes the ones it no longer has, so a change holds from
   * the agent's next waking.
   */
  async addSkill(body: unknown): Promise<Answer<{ agent: CloudAgentView; nextWaking?: boolean }>> {
    return guarded(() =>
      this.serial(async () => {
        const name = (body as { name?: unknown } | null)?.name;
        if (typeof name !== "string" || !CLOUD_SKILL_CATALOG.some((each) => each.name === name)) throw new CatervasError(404, "There is no such skill in the library.");
        const record = this.record();
        const had = record.spec.skills ?? [];
        if (!had.includes(name)) this.store.updateSpec({ ...record.spec, skills: [...had, name] });
        await this.tellWorkspace();
        return { agent: await this.view(), ...(this.box?.running === true && { nextWaking: true }) };
      }),
    );
  }

  async removeSkill(name: string): Promise<Answer<{ agent: CloudAgentView; nextWaking?: boolean }>> {
    return guarded(() =>
      this.serial(async () => {
        const record = this.record();
        const had = record.spec.skills ?? [];
        if (!had.includes(name)) throw new CatervasError(404, "This agent does not have that skill.");
        this.store.updateSpec({ ...record.spec, skills: had.filter((each) => each !== name) });
        await this.tellWorkspace();
        return { agent: await this.view(), ...(this.box?.running === true && { nextWaking: true }) };
      }),
    );
  }

  // ---- Files into and out of the agent's container ----------------------
  //
  // The agent's project folder is inside its container, which code outside it cannot reach. These carry a file's
  // bytes in and out through the box program, for attachments and give_file.

  /** Check a file a person attached and keep it, in the storage bucket, for the message that will name it. */
  private async takeUpload(name: string, bytes: Uint8Array): Promise<UploadView> {
    const problem = attachmentBytesProblem(name, bytes);
    if (problem) throw new CatervasError(400, problem);
    const agentId = this.agentId();
    await this.sweepUploads();
    const id = [...crypto.getRandomValues(new Uint8Array(12))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    await this.env.FILES.put(uploadKey(agentId, id), bytes);
    this.kv(K.uploads, { ...this.uploadRecords(), [id]: { name, bytes: bytes.byteLength, createdAt: Date.now() } satisfies UploadRecord });
    return { id, name, bytes: bytes.byteLength, group: attachmentKind(name)!.group };
  }

  private uploadRecords(): Record<string, UploadRecord> {
    return this.get<Record<string, UploadRecord>>(K.uploads) ?? {};
  }

  /** The ids a message names must all be uploads of this agent still waiting, or none of the files is given. */
  private checkUploads(ids: string[]): void {
    if (ids.length > MAX_ATTACHMENTS) throw new CatervasError(400, tooManySentence());
    const kept = this.uploadRecords();
    if (ids.some((id) => !UPLOAD_ID.test(id) || !kept[id])) {
      throw new CatervasError(400, "One of the attached files is no longer waiting to be sent. Remove it and attach it again.");
    }
  }

  /** Remove the uploads that no message used within a day. */
  private async sweepUploads(): Promise<void> {
    const kept = this.uploadRecords();
    const oldest = Date.now() - UPLOAD_LIFETIME_MS;
    const old = Object.entries(kept).filter(([, record]) => record.createdAt < oldest).map(([id]) => id);
    if (old.length === 0) return;
    await this.env.FILES.delete(old.map((id) => uploadKey(this.agentId(), id))).catch(() => undefined);
    this.kv(K.uploads, Object.fromEntries(Object.entries(kept).filter(([id]) => !old.includes(id))));
  }

  /** Write a message's attached files into the project folder, and give the message with the note that names them. */
  private async withAttachments(sessionId: string, text: string, ids: string[]): Promise<string> {
    const agentId = this.agentId();
    const kept = this.uploadRecords();
    const saved: SavedAttachment[] = [];
    for (const id of ids) {
      const record = kept[id];
      const found = record ? await this.env.FILES.get(uploadKey(agentId, id)) : null;
      if (!record || !found) throw new CatervasError(400, "One of the attached files is no longer waiting to be sent. Attach it again.");
      const bytes = new Uint8Array(await found.arrayBuffer());
      const folder = [...crypto.getRandomValues(new Uint8Array(4))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
      const relative = `${ATTACHMENTS_FOLDER}/${folder}/${safeAttachmentName(record.name)}`;
      const written = await this.driverFor(sessionId)!.attachFile(relative, bytes);
      if (written.problem) throw new CatervasError(400, "The agent's attachments folder leads outside its project folder, so nothing was saved.");
      saved.push({ name: record.name, relative, bytes: bytes.byteLength });
    }
    // The files are the agent's now; the copies waiting for this message are not needed again.
    await this.env.FILES.delete(ids.map((id) => uploadKey(agentId, id))).catch(() => undefined);
    this.kv(K.uploads, Object.fromEntries(Object.entries(this.uploadRecords()).filter(([id]) => !ids.includes(id))));
    const note = attachmentNote(saved, IN_BOX.project, Boolean(this.get<string | null>(K.groupId)));
    return `${text.trim()}${text.trim() === "" ? "" : "\n\n"}${note}`;
  }

  /**
   * A file the agent named in its project folder, for give_file, which the agent calls while it
   * is awake. Refused in the daemon's words when the file cannot be given; a sleeping agent's files cannot be read.
   * With a container for each conversation, the file is read in the container of the conversation the call came
   * from, which the runner names; a call that names none cannot be read.
   */
  async projectFile(file: string, most: number, what: string, conversation?: string): Promise<Answer<{ name: string; bytes: Uint8Array } | { tooLarge: true }>> {
    return guarded(async () => {
      const driver = this.perConversation()
        ? conversation !== undefined && this.chatLinked(conversation)
          ? this.driverFor(conversation)
          : null
        : this.box?.running === true
          ? this.driver
          : null;
      if (!driver) throw unreadable("asleep", file, what);
      const read = await driver.readProjectFile(file, most);
      if ("problem" in read) {
        if (read.problem === "too-large") return { tooLarge: true as const };
        throw unreadable(read.problem, file, what);
      }
      return read;
    });
  }

  /**
   * Show a file given with give_file in one of this agent's conversations, as a card under its reply. Refused when
   * the conversation is not this agent's, so that a file is never shown to the wrong person.
   */
  /**
   * Show a card of questions the agent asked with ask_in_chat in one of its conversations, called by the workspace's
   * object, which checked that the call came from that conversation. The person answers it on the card, or on
   * Waiting on you.
   */
  async questionsAsked(sessionId: string, id: string, questions: ChatQuestion[]): Promise<Answer<{ ok: true }>> {
    return guarded(async () => {
      if (!this.store.getSession(this.agentId(), sessionId)) throw new CatervasError(404, "There is no conversation with that id.");
      this.append(sessionId, { type: "question.asked", id, questions });
      await this.tellWorkspace();
      return { ok: true as const };
    });
  }

  /**
   * Show a card with a Sign in button for one of the agent's connectors in one of its conversations, asked with
   * ask_to_sign_in (owner, 8 December 2026) and called by the workspace's object, which checked the conversation.
   * Refused, with words for the agent, when the agent holds no such connector or it has no sign-in page. Gives the
   * connector's title for the person.
   */
  async signInAsked(sessionId: string, id: string, name: string, reason: unknown): Promise<Answer<{ title: string }>> {
    return guarded(async () => {
      if (!this.store.getSession(this.agentId(), sessionId)) throw new CatervasError(404, "There is no conversation with that id.");
      const views = await this.connections.views();
      const held = views.find((each) => each.name === name);
      if (!held) {
        // A library service that signs in through the browser, needs no key and can run in the cloud: the card adds
        // it, then signs in (card kcard_8d973d82e8). Anything else still goes through the Connectors tab.
        const entry = addableBySignIn(name);
        if (!entry || "why" in cloudConnectorOf(entry, {})) {
          const names = views.map((each) => each.name);
          throw new CatervasError(
            404,
            `You hold no connector named "${name}"${names.length > 0 ? `; yours are ${names.join(", ")}` : ""}, and the library has no service of that name that signs in through the browser without a key. To use it, ask the person to add it in your Connectors tab.`,
          );
        }
        let question: ChatQuestion;
        try {
          question = signInQuestion({ name, title: entry.title, workspace: false, add: true }, reason);
        } catch (error) {
          throw new CatervasError(400, (error as Error).message);
        }
        this.append(sessionId, { type: "question.asked", id, questions: [question] });
        await this.tellWorkspace();
        return { title: entry.title };
      }
      const title = CATALOG.find((entry) => entry.name === name)?.title ?? name;
      if (held.kind !== "web" || held.open || held.keyed) {
        throw new CatervasError(409, `${title} has no sign-in page: it uses a key or needs none. If it lacks a key, ask the person to give it in your Connectors tab.`);
      }
      let question: ChatQuestion;
      try {
        question = signInQuestion({ name, title, workspace: false }, reason);
      } catch (error) {
        throw new CatervasError(400, (error as Error).message);
      }
      this.append(sessionId, { type: "question.asked", id, questions: [question] });
      await this.tellWorkspace();
      return { title };
    });
  }

  /**
   * Show in a conversation a card for a page or spreadsheet the agent made or changed there with
   * the workspace's tools, called by the workspace's object, which checked the conversation, as on a person's computer.
   */
  async itemChanged(sessionId: string | null, change: ItemChange): Promise<Answer<{ ok: true }>> {
    return guarded(async () => {
      // A change that names no conversation, such as one from the agent's own script, goes to the one it replies in now.
      const session = sessionId === null ? this.questionSession(undefined) : sessionId;
      if (session === null) return { ok: true as const };
      if (!this.store.getSession(this.agentId(), session)) throw new CatervasError(404, "There is no conversation with that id.");
      this.append(session, { type: "item.changed", ...change });
      return { ok: true as const };
    });
  }

  /** Show in a conversation a page or spreadsheet the agent showed the person with show_in_chat. */
  async itemShown(sessionId: string, item: ShownItem): Promise<Answer<{ ok: true }>> {
    return guarded(async () => {
      if (!this.store.getSession(this.agentId(), sessionId)) throw new CatervasError(404, "There is no conversation with that id.");
      this.append(sessionId, { type: "item.shown", ...item });
      return { ok: true as const };
    });
  }

  /** Show in a conversation the card of a question the agent put on Waiting on you with ask_the_person. */
  async cardAsked(sessionId: string, groupId: string, cardId: string): Promise<Answer<{ ok: true }>> {
    return guarded(async () => {
      if (!this.store.getSession(this.agentId(), sessionId)) throw new CatervasError(404, "There is no conversation with that id.");
      this.append(sessionId, { type: "card.asked", groupId, cardId });
      return { ok: true as const };
    });
  }

  /**
   * The cards of questions the agent asked in its chats that still wait for the person, oldest first: not answered,
   * in a conversation that still exists, and not passed by with a message written after them, as on a person's own
   * computer (`manager.ts`, `chatQuestions`).
   */
  private chatQuestions(): OpenChatQuestion[] {
    const agentId = this.agentId();
    const answered = new Set(
      this.store.recentEventsOfType(agentId, "question.answered", 1000).flatMap((stored) => (stored.event.type === "question.answered" ? [stored.event.id] : [])),
    );
    return this.store
      .recentEventsOfType(agentId, "question.asked", 200)
      .flatMap((stored): OpenChatQuestion[] => {
        const { event, sessionId } = stored;
        if (event.type !== "question.asked" || sessionId === null || answered.has(event.id)) return [];
        if (!this.store.getSession(agentId, sessionId) || this.store.userMessageAfter(agentId, sessionId, stored.seq)) return [];
        return [{ id: event.id, sessionId, questions: event.questions, askedAt: stored.ts }];
      })
      .reverse();
  }

  /**
   * The person answered a card of questions the agent asked in its chat. The answers go to the agent as the person's
   * next message in that conversation, kept until a reply under way there has ended, as every message is here. The
   * card then shows what was picked, and cannot be answered again.
   */
  private async answerChatQuestion(sessionId: string, questionId: string, given: unknown, person: { id: string; name?: string | null; email?: string | null }): Promise<void> {
    const agentId = this.agentId();
    if (!this.store.getSession(agentId, sessionId)) throw new CatervasError(404, "There is no conversation with that id.");
    const inSession = (type: "question.asked" | "question.answered") =>
      this.store.recentEventsOfType(agentId, type, 1000).find((stored) => stored.sessionId === sessionId && "id" in stored.event && stored.event.id === questionId);
    const asked = inSession("question.asked")?.event;
    if (!asked || asked.type !== "question.asked") throw new CatervasError(404, "That question is no longer waiting.");
    if (inSession("question.answered")) throw new CatervasError(409, "That question has already been answered.");
    let answers;
    try {
      answers = readChatAnswers(asked.questions, given);
    } catch (error) {
      throw new CatervasError(400, (error as Error).message);
    }
    const name = person.name ?? person.email ?? "Someone";
    // Written first, in the same step, so that a second press finds it answered.
    this.append(sessionId, { type: "question.answered", id: questionId, answers, personId: person.id, name });
    await this.prompt(sessionId, answersMessage(asked.questions, answers), { personId: person.id, name });
    await this.tellWorkspace();
  }

  /** The newest message written to this agent in one of its conversations, as it was sent, for propose_context_change. */
  async lastMessage(sessionId: string): Promise<string | null> {
    return this.store.lastUserMessage(this.agentId(), sessionId);
  }

  async fileGiven(sessionId: string, given: { groupId: string; fileId: string; name: string; bytes: number; fileType: string; note: string | null }): Promise<Answer<{ ok: true }>> {
    return guarded(async () => {
      if (!this.store.getSession(this.agentId(), sessionId)) throw new CatervasError(404, "There is no conversation with that id.");
      this.append(sessionId, { type: "file.given", ...given });
      return { ok: true as const };
    });
  }

  /**
   * The harness's own instructions file for this agent (Claude Code's CLAUDE.md), as the agent's Details show it on
   * a person's own computer. The file lives in the agent's home folder in its container. While the agent is awake
   * it is read from there, so that what the agent itself wrote into it shows. While it sleeps there is no
   * container, so the text kept when it went to sleep is given.
   */
  async harnessFiles(): Promise<Answer<HarnessFileView[]>> {
    return guarded(async () => [await this.instructionsView()]);
  }

  /**
   * Save the instructions file. Awake, it is written into the container at once, and Claude Code reads it when a
   * conversation next starts. Asleep, it is kept and written into the container at the agent's next start.
   */
  async writeHarnessFile(name: string, content: unknown): Promise<Answer<HarnessFileView[]>> {
    return guarded(() =>
      this.serial(async () => {
        if (name !== "instructions") throw new CatervasError(404, "This agent has no such file.");
        if (typeof content !== "string") throw new CatervasError(400, "Give the file's text.");
        if (content.length > INSTRUCTIONS_MAX) throw new CatervasError(400, `The instructions are too long. Keep them under ${INSTRUCTIONS_MAX.toLocaleString("en")} characters.`);
        if (this.box?.running === true) {
          await this.driver!.writeInstructions(content, this.harness().instructionsFile);
          this.kv(K.instructions, { content, pending: false });
        } else this.kv(K.instructions, { content, pending: true });
        return [await this.instructionsView()];
      }),
    );
  }

  private async instructionsView(): Promise<HarnessFileView> {
    const kept = this.get<KeptInstructions>(K.instructions);
    let content = kept?.content ?? "";
    // A person's save that is still waiting for the next start is newer than what the container holds.
    if (this.box?.running === true && kept?.pending !== true) {
      try {
        content = await this.driver!.readInstructions(this.harness().instructionsFile);
        this.kv(K.instructions, { content, pending: false });
      } catch {
        // The container is busy starting or stopping: the kept text is shown.
      }
    }
    return {
      id: "instructions",
      label: "Instructions",
      description: "What this agent is told at the start of every conversation: who it is, how it should work, and what to remember. The agent can add to it itself.",
      format: "text",
      content,
      problem: null,
    };
  }

  /** Keep the instructions as they stand in the container, before the container is stopped. */
  private async keepInstructions(): Promise<void> {
    if (this.get<KeptInstructions>(K.instructions)?.pending === true) return;
    try {
      this.kv(K.instructions, { content: await withLimit(this.driver!.readInstructions(this.harness().instructionsFile), this.boxCallMs(), "when its instructions were read"), pending: false });
    } catch {
      // Not read: the text kept earlier stays.
    }
  }

  /**
   * Give the agent a connector an Owner described, by its address or by the command that starts it. A name the agent
   * already uses is refused, so that a connector of its own never silently takes the place of another.
   */
  async addConnector(given: { connector: CloudConnector; key?: string; env?: Record<string, string> }, by: string): Promise<Answer<ConnectorView[]>> {
    return guarded(() =>
      this.serial(async () => {
        if (this.connections.list().some((each) => each.name === given.connector.name)) {
          throw new CatervasError(409, `This agent already has a connector named ${given.connector.name}. Choose another name, or remove that one first.`);
        }
        const connectors = await this.connections.add(given, by);
        await this.tellWorkspace();
        return connectors;
      }),
    );
  }

  async removeConnector(name: string): Promise<Answer<ConnectorView[]>> {
    const done = await guarded(() => this.connections.remove(name));
    if (!("refused" in done)) this.tellIfAtAskChanged();
    return done;
  }

  async signOutConnector(name: string): Promise<Answer<ConnectorView[]>> {
    return guarded(() => this.connections.signOut(name));
  }

  async beginConnectorSignIn(name: string, origin: string): Promise<Answer<{ url: string }>> {
    return guarded(async () => ({ url: await this.connections.beginSignIn(name, origin) }));
  }

  async completeConnectorSignIn(state: string, code: string, iss?: string): Promise<Answer<{ connector: string }>> {
    return guarded(() => this.connections.completeSignIn(state, code, iss));
  }

  /** A call from the container to a web connector, passed on by the proxy. */
  async connectorCall(name: string, method: string, headers: Record<string, string>, body: string | null): Promise<Response> {
    const conversation = headers[CONVERSATION_HEADER];
    // The conversation's id is Catervas's own and never reaches the service.
    const outgoing = Object.fromEntries(Object.entries(headers).filter(([each]) => each.toLowerCase() !== CONVERSATION_HEADER));
    // A service that needs no sign-in, lent by a job to one of its run's conversations, is called as it is.
    const own = this.connections.list().some((each) => each.name === name);
    const lent = own ? null : this.lentWeb(name);
    if (lent?.open) return this.sendOut(lent.url, { method, headers: { "user-agent": "Catervas", ...outgoing }, body });
    if (!own) return this.connections.call(name, method, outgoing, body);
    // Every tool call is checked against the person's levels of access before it is passed on, as on a person's own computer.
    const messages = method === "POST" ? rpcMessages(body ?? undefined) : null;
    const calls = (messages ?? []).map(toolCallOf).filter((call) => call !== null);
    if (calls.length > 0) {
      if (messages!.length > 1) return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Catervas passes on one tool call at a time." } }, { status: 400 });
      const call = calls[0]!;
      const checked = await this.gate.call(this.agentId(), name, call.name, call.args, { conversation });
      if (!checked.allowed) return Response.json(refusalAnswer(call.id, checked.message));
    }
    const answer = await this.connections.call(name, method, outgoing, body);
    // A list of tools is read whole, so that Catervas keeps it and leaves out the tools of a Denied category.
    if (!(messages?.length === 1 && messages[0]!.method === "tools/list") || !answer.ok || !answer.body) return answer;
    const text = await answer.text();
    const change = (tools: ListedTool[]) => this.gate.list(this.agentId(), name, tools);
    const kept = new Headers(answer.headers);
    kept.delete("content-length");
    kept.delete("content-encoding");
    let changed = text;
    if ((answer.headers.get("content-type") ?? "").includes("text/event-stream")) changed = withToolsInStream(text, change);
    else {
      try {
        changed = JSON.stringify(withTools(JSON.parse(text), change));
      } catch {
        // Not JSON: passed on as it came.
      }
    }
    return new Response(changed, { status: answer.status, headers: kept });
  }

  /**
   * A connector's program inside the container asks, through connector-gate.mjs, whether one tool call may go on, or
   * tells Catervas the tools it lists and is given those to show. Answered as the daemon's gate route answers.
   */
  async connectorGateAsk(name: string, body: string): Promise<Response> {
    if (!this.connections.list().some((each) => each.name === name)) return Response.json({ error: `This agent has no connector named "${name}".` }, { status: 404 });
    const [message] = rpcMessages(body) ?? [];
    const asked = message as { call?: { name?: unknown; arguments?: unknown }; list?: { tools?: unknown } } | undefined;
    if (asked?.call && typeof asked.call.name === "string") {
      const checked = await this.gate.call(this.agentId(), name, asked.call.name, asked.call.arguments);
      return Response.json(checked.allowed ? { allow: true } : { allow: false, message: checked.message });
    }
    if (asked?.list && Array.isArray(asked.list.tools)) return Response.json({ tools: this.gate.list(this.agentId(), name, asked.list.tools as ListedTool[]) });
    return Response.json({ error: "Catervas expected a tool call or a list of tools." }, { status: 400 });
  }

  // ---- Levels of access to connectors -----------------------------------

  /** Catervas's own check of every connector tool call, the same as on a person's own computer. */
  private gateMade: ConnectorGate | null = null;
  /** Questions about one tool call waiting for a person's answer, by request id. Lost when the object starts again. */
  private readonly gateWaits = new Map<string, (choice: string | null) => void>();

  private get gate(): ConnectorGate {
    this.gateMade ??= new ConnectorGate({
      subject: (_agentId, connector) => {
        if (!this.connections.list().some((each) => each.name === connector)) return null;
        const spec = this.record().spec;
        const own = spec.access[connector];
        // In the cloud each connector is the agent's own: there are no workspace connectors to inherit.
        return { spec, connector, title: connectorTitle(connector), own, workspace: undefined, held: own ?? EMPTY_ACCESS };
      },
      saveTools: (_agentId, connector, tools) => this.saveAccess(connector, (access) => ({ ...access, tools })),
      setOwnLevel: (_agentId, connector, category, level) => this.saveAccess(connector, (access) => ({ ...access, levels: { ...access.levels, [category]: level } })),
      ask: (question) => this.askAboutTool(question),
      refused: (_agentId, conversation, line) => this.append(this.questionSession(conversation), { type: "access.refused", ...line }),
    });
    return this.gateMade;
  }

  private saveAccess(connector: string, change: (access: ConnectorAccess) => ConnectorAccess): void {
    const spec = this.record().spec;
    this.store.updateSpec({ ...spec, access: { ...spec.access, [connector]: ConnectorAccess.parse(change(spec.access[connector] ?? EMPTY_ACCESS)) } });
    this.tellIfAtAskChanged();
  }

  /** The categories of its connectors the agent would ask a person about now, for the line on a job's screen. */
  private categoriesAtAsk(): NonNullable<AgentMirror["atAsk"]> {
    const spec = this.record().spec;
    return this.connections.list().flatMap(({ name }) => {
      const own = spec.access[name];
      return categoriesOf(name, own ?? EMPTY_ACCESS).flatMap((category) =>
        decide(levelFor(category, own, undefined).level, spec.approvals) === "ask" ? [{ connector: name, title: connectorTitle(name), category: category.name }] : [],
      );
    });
  }

  /** The categories at Ask the workspace's object was last told of, so that it is told again only when they change. */
  private atAskTold: string | null = null;

  /** Tell the workspace's object how the agent stands when its categories at Ask changed. */
  private tellIfAtAskChanged(): void {
    if (JSON.stringify(this.categoriesAtAsk()) === this.atAskTold) return;
    this.ctx.waitUntil(this.tellWorkspace().catch(() => undefined));
  }

  /** The conversation a question goes in: the one the call named, or else the one the agent is replying in now. */
  private questionSession(conversation: string | undefined): string | null {
    if (conversation && this.store.getSession(this.agentId(), conversation)) return conversation;
    return this.busy().at(-1) ?? null;
  }

  /** Ask the person about one tool call at Ask, in the chat and the Inbox, and wait for the answer. */
  private async askAboutTool(question: GateQuestion): Promise<GateAnswer> {
    const name = this.record().spec.name;
    const id = `${GATE_QUESTION}${newId("gate")}`;
    const answered = new Promise<string | null>((resolve) => this.gateWaits.set(id, resolve));
    const sessionId = this.questionSession(question.conversation);
    // A question from a run of a job is kept with the job, for the line on its screen. It never stops the question.
    if (sessionId !== null) await this.workspace()?.jobAccessAsk(this.agentId(), sessionId, question.connector, question.category).catch(() => undefined);
    await this.askPerson({
      id,
      sessionId,
      question: [`${name} wants to use "${question.tool}" (${question.category}) in ${question.title}.`, ...(question.details ? [question.details] : [])].join("\n"),
      kind: question.kind,
      options: [
        { id: "allow", label: "Allow once", kind: "allow_once" },
        { id: "reject", label: "Refuse", kind: "reject_once" },
        { id: "always", label: `Always allow ${question.category} for ${name}`, kind: "allow_always" },
      ],
    });
    const choice = await answered;
    if (choice === null) return "withdrawn";
    return choice === "always" ? "always" : choice === "allow" ? "once" : "refuse";
  }

  /**
   * Whether a service that needs no sign-in is reached directly, unchecked, by an agent whose internet is open: only
   * while Catervas knows none of its tools. Some such services, Exa among them, turn away calls that come through
   * Cloudflare's Workers, so their tools are never seen through the proxy. With no tool known, the Access screen
   * shows no level for them, and none is promised. Once a tool is known, every call goes through Catervas's check.
   */
  private async goesDirect(name: string): Promise<boolean> {
    const connector = this.connections.list().find((each) => each.name === name);
    if (connector?.kind !== "web" || !connector.open) return false;
    if (categoriesOf(name, this.record().spec.access[name] ?? EMPTY_ACCESS).length > 0) return false;
    return !(await this.internet()).locked;
  }

  /** Give up the questions about tool calls of one conversation, or of all, so that no call goes on after the person answers. */
  private withdrawGateQuestions(sessionId: string | null | undefined): void {
    const left = this.requests().filter((each) => each.id.startsWith(GATE_QUESTION) && (sessionId === undefined || each.sessionId === sessionId));
    if (left.length === 0) return;
    this.kv(K.requests, this.requests().filter((each) => !left.includes(each)));
    for (const open of left) {
      this.gateWaits.get(open.id)?.(null);
      this.gateWaits.delete(open.id);
      this.append(open.sessionId, { type: "permission.resolved", id: open.id, choice: null });
    }
  }

  /** The Access screen of the agent: each of its connectors with its categories and their levels. */
  async accessView(): Promise<Answer<AccessView>> {
    return guarded(async () => {
      const spec = this.record().spec;
      return {
        allowsEverything: spec.approvals === "auto-all",
        connectors: this.connections.list().map((connector) =>
          connectorAccessView({
            connector: connector.name,
            title: connectorTitle(connector.name),
            inherited: false,
            held: spec.access[connector.name] ?? EMPTY_ACCESS,
            own: spec.access[connector.name],
            workspace: undefined,
          }),
        ),
      };
    });
  }

  /** Change the levels, moved tools or looked-at tools of one connector. A change counts on the next tool call. */
  async setAccess(connector: string, body: unknown): Promise<Answer<AccessView>> {
    const done = await guarded(async () => {
      if (!this.connections.list().some((each) => each.name === connector)) throw new CatervasError(404, `${this.record().spec.name} has no connector named "${connector}".`);
      const parsed = AccessChange.safeParse(body);
      if (!parsed.success) throw new CatervasError(400, "Catervas did not understand that change of the levels of access.");
      this.saveAccess(connector, (access) => applyAccessChange(access, parsed.data));
      return true;
    });
    return "refused" in done ? done : this.accessView();
  }

  async beginGitHub(): Promise<Answer<unknown>> {
    return guarded(async () => this.connections.beginGitHub(await this.gitHubConfig()));
  }

  async gitHubAttempt(id: string): Promise<Answer<unknown>> {
    return guarded(async () => this.connections.gitHubAttempt(id, await this.gitHubConfig()));
  }

  /** The agent's GitHub sign-in for the proxy, renewed first when GitHub is about to end it. */
  async gitHubToken(): Promise<string | undefined> {
    const own = await this.connections.gitHubToken(await this.gitHubConfig());
    if (own) return own;
    // An agent with no GitHub sign-in of its own uses its workspace's, as on a person's own computer.
    return (await this.workspace()?.gitHubTokenFor(this.agentId()).catch(() => undefined)) ?? undefined;
  }

  /**
   * The repositories the agent's GitHub sign-in may reach, as "owner/name"; none listed means all it can. An agent
   * on its workspace's sign-in follows the workspace's list, unless an Owner gave the agent a list of its own.
   */
  async gitHubRepositories(): Promise<string[]> {
    const own = this.get<string[]>(K.githubRepos) ?? [];
    if (own.length > 0 || this.vault.entry("github-token")) return own;
    return (await this.workspace()?.gitHubRepositoriesFor(this.agentId()).catch(() => [])) ?? [];
  }

  async setGitHubRepositories(repositories: string[]): Promise<string[]> {
    const clean = [...new Set(repositories.map((each) => each.trim().toLowerCase()))].filter((each) => /^[a-z0-9_.-]+\/[a-z0-9_.-]+$/.test(each));
    this.kv(K.githubRepos, clean.length > 0 ? clean : null);
    return clean;
  }

  /** Catervas's own app on GitHub, as the deployment gives it. */
  private async gitHubConfig(): Promise<GitHubSignInConfig> {
    const secret = this.env.GITHUB_CLIENT_SECRET;
    return {
      clientId: this.env.GITHUB_CLIENT_ID?.trim() || null,
      clientSecret: (typeof secret === "string" ? secret : await secret?.get().catch(() => undefined))?.trim() || null,
      webUrl: this.env.GITHUB_WEB_URL || "https://github.com",
      apiUrl: this.env.GITHUB_API_URL || "https://api.github.com",
    };
  }

  async gitHubAccount(): Promise<{ login: string | null; at: number } | null> {
    return this.connections.gitHubAccount();
  }

  // ---- Called by the workspace's notices and job runner ----------------

  /**
   * Wake the agent for a notice from Catervas or a job's run. A refusal comes back as an answer with its status, as
   * from `promptFromCatervas`, so that the caller can tell an agent that waits for a place from one refused for good.
   */
  async wakeForCatervas(): Promise<{ woke: true } | { refused: { status: number; message: string } }> {
    // With a container for each conversation, the agent's own never starts: the conversation's wakes when it is given the
    // work. The workspace is told first, so that a copy it keeps from before the switch no longer says "asleep".
    if (this.perConversation()) {
      await this.tellWorkspace();
      return { woke: true };
    }
    try {
      await this.serial(() => this.wake("a notice from Catervas", true));
      return { woke: true };
    } catch (error) {
      return { refused: { status: error instanceof CatervasError ? error.status : 502, message: (error as Error).message } };
    }
  }

  /**
   * Told by a count of awake containers that a place freed. The agent tries to wake, if it waits for a place, after
   * this answer, so that the sleep that freed the place never waits for this agent's whole waking.
   */
  async placeFreed(): Promise<void> {
    // Not checked here: a waking refused a moment ago writes that it waits only once the refusal reaches it, and
    // `tryWaiting` runs after that waking, in turn, so a place freed between the two is not missed.
    this.ctx.waitUntil(this.serial(() => this.tryWaiting()).catch(() => undefined));
  }

  // ---- A container for each conversation (CHAT_CONTAINERS) -----------------------------------------------
  //
  // Card 1 of "A computer for each conversation": the conversation's own object starts, sleeps and stops its
  // container and keeps its places in the counts. A conversation's messages, and a job's steps, go to its own
  // container (`wakeChat`), for an agent on the workspace's key or OpenRouter (`perConversation`). The conversation's
  // object looks at its container, and `conversationLooked` puts it to sleep when idle. Steering, cancelling,
  // approvals, option changes, files and the terminal reach the conversation's own container too. Request ids from a
  // conversation's runner carry its epoch (`chatRequestId`), because each harness numbers its own.
  //
  // Each conversation's wake, launch, delivery, look, sleep, wait and terminal run in that conversation's own queue
  // (`chatSerial`), so that a slow start in one conversation does not hold up another. Work for the agent as a whole,
  // such as its settings, stays in the agent's queue (`serial`). The order between the two is fixed: work in the
  // agent's queue may wait for a conversation's queue, and work in a conversation's queue never waits for the agent's
  // queue or for another conversation's queue. It only adds work there without waiting, so neither can wait on the other.

  /**
   * Run a conversation's own work after the work queued before it in that conversation. Never awaited from inside a
   * conversation's queue, its own or another's: the work in it calls the unqueued steps directly.
   */
  private chatSerial<T>(sessionId: string, work: () => Promise<T>): Promise<T> {
    const run = (this.chatQueues.get(sessionId) ?? Promise.resolve()).then(work, work);
    const tail = run.catch(() => undefined);
    this.chatQueues.set(sessionId, tail);
    // Forgotten once nothing waits behind it, so that the map does not keep every conversation ever used.
    void tail.then(() => {
      if (this.chatQueues.get(sessionId) === tail) this.chatQueues.delete(sessionId);
    });
    return run;
  }

  /** Whether this deployment gives each conversation a container of its own. Off unless it binds and switches it on. */
  protected chatContainers(): boolean {
    return chatContainersOn(this.env);
  }

  /**
   * Whether this agent's conversations each run in a container of their own. An agent on a person's Claude
   * subscription or ChatGPT plan keeps the shared container, because those sign-ins live in its one home folder.
   */
  private perConversation(): boolean {
    return this.chatContainers() && !this.subscription() && !this.chatgpt();
  }

  /** The link to the runner a conversation's messages go to: its own container's, or the agent's. */
  private linkFor(sessionId: string): RunnerLink | null {
    return this.perConversation() ? (this.chats.get(sessionId)?.link ?? null) : this.link;
  }

  /** The driver of the container a conversation runs in: its own, or the agent's. */
  private driverFor(sessionId: string): CloudflareDriver | null {
    return this.perConversation() ? (this.chats.get(sessionId)?.driver ?? null) : this.driver;
  }

  /**
   * The epoch a conversation's harness id belongs to: the start of its own container's runner, or the agent's. A
   * conversation whose epoch is not this one is picked up again (`resume`) before it is given a message.
   */
  private epochOf(sessionId: string | null): number {
    if (sessionId === null || !this.perConversation()) return this.record().epoch;
    return this.chatState(sessionId)?.epoch ?? -1;
  }

  private chatState(sessionId: string): ChatState | null {
    return this.get<Record<string, ChatState>>(K.chats)?.[sessionId] ?? null;
  }

  private keepChatState(sessionId: string, state: ChatState): void {
    this.kv(K.chats, { ...(this.get<Record<string, ChatState>>(K.chats) ?? {}), [sessionId]: state });
  }

  /** Whether a conversation's own runner is connected now. */
  private chatLinked(sessionId: string): boolean {
    const link = this.chats.get(sessionId)?.link;
    return link !== null && link !== undefined && !link.isClosed;
  }

  private dropChatLink(sessionId: string): void {
    this.keepChatUp(sessionId, false);
    const chat = this.chats.get(sessionId);
    if (!chat) return;
    chat.link?.close();
    chat.link = null;
  }

  /**
   * Make sure a conversation's own container runs and its runner is connected. A container already running is
   * connected to again; a new one starts from the conversation's saves and gets a runner of its own. A refusal or
   * a failure is thrown for this conversation alone: the agent's state is not changed, so its other conversations
   * go on (trap 5 of the build plan).
   */
  private async wakeChat(sessionId: string, why: string, wait = false): Promise<Chat> {
    let chat = this.chats.get(sessionId);
    if (chat?.link && !chat.link.isClosed) return chat;
    this.moveToCato();
    if (!chat) {
      const stub = this.conversationBoxOf(this.agentId(), sessionId)!;
      const box = new RemoteBox(stub, () => this.wakeConversation(sessionId));
      chat = { box, driver: new CloudflareDriver(box, this.made.timings.bootMs), link: null };
      this.chats.set(sessionId, chat);
    }
    const began = Date.now();
    let woke: ConversationWake;
    try {
      // A container that waits already stays on the lists of those waiting, also when this waking would not wait.
      woke = await this.wakeConversation(sessionId, wait || this.chatWait(sessionId) !== null);
    } catch (error) {
      throw new CatervasError(error instanceof CatervasError ? error.status : 502, `This conversation's container could not be woken: ${(error as Error).message}`);
    }
    if ("refused" in woke) {
      // Refused only because a cap is full: what wanted the container awake waits, and it wakes when the count that
      // refused it tells it a place is free (`conversationPlaceFreed`), or when the agent next tries by itself.
      if (woke.refused.full !== undefined && wait) {
        const before = this.chatWait(sessionId);
        // Its own next try ("a place freed") keeps the reason it had: only a notice or a job's step is Catervas's own.
        const forCatervas = why !== "a message" && why !== "a place freed";
        this.keepChatWait(sessionId, { since: before?.since ?? Date.now(), catervas: (before?.catervas ?? false) || forCatervas, ...(before?.told && { told: true }) });
        await this.armBy(Date.now() + (this.made.timings.waitRetryMs ?? WAIT_RETRY_MS));
        throw new CatervasError(WAITS_TO_WAKE, wakeRefusal(woke.refused.reason, why, true, true));
      }
      throw new CatervasError(403, wakeRefusal(woke.refused.reason, why, woke.refused.full !== undefined));
    }
    await chat.box.refresh();
    if (woke.from === "running" && this.chatState(sessionId)) {
      await this.reachChat(sessionId, chat);
      await this.chatWoke(sessionId);
      return chat;
    }
    // A new container runs no reply yet, so a reply the record still holds as going in this conversation is ended.
    if (woke.from !== "running") this.endTurnsOfGoneChat(sessionId);
    try {
      await this.launchChat(sessionId, chat);
      await this.reachChat(sessionId, chat);
    } catch (error) {
      this.dropChatLink(sessionId);
      // A container this waking started, whose runner did not start, is stopped, so that it holds no place.
      if (woke.from !== "running") await this.conversationBoxOf(this.agentId(), sessionId)?.stop().catch(() => undefined);
      await chat.box.refresh().catch(() => false);
      throw new CatervasError(502, `This conversation's container could not be woken: ${(error as Error).message}`);
    }
    this.note("raw", { harness: "catervas", payload: { kind: "woke", why, ms: Date.now() - began, from: woke.from, size: this.chatSize(sessionId) } }, sessionId);
    await this.chatWoke(sessionId);
    return chat;
  }

  /**
   * A conversation's own container woke and its runner is connected. When it waited for a place, it waits no more, and
   * what else waited with it, notices and job steps, goes now, as `wake` does for the agent's own container. Open
   * dashboards are told, because the agent is awake while any conversation's container is.
   */
  private async chatWoke(sessionId: string): Promise<void> {
    this.keepChatUp(sessionId, true);
    const waited = this.chatWait(sessionId);
    if (waited) {
      this.keepChatWait(sessionId, null);
      const stub = this.workspace();
      // Not waited for: the workspace's object calls this object again, in its queue, to hand over what waited.
      if (waited.catervas && stub) this.ctx.waitUntil(stub.agentWokeAfterWaiting(this.agentId()).catch(() => undefined));
    }
    await this.tellWorkspace();
  }

  private keepChatUp(sessionId: string, up: boolean): void {
    const all = this.get<string[]>(K.chatsUp) ?? [];
    if (up === all.includes(sessionId)) return;
    this.kv(K.chatsUp, up ? [...all, sessionId] : all.filter((each) => each !== sessionId));
  }

  /**
   * Connect again to the runner of a conversation's container that runs, as after this object started again, in the
   * conversation's queue. False when the container no longer runs, so that nothing wakes it.
   */
  private async reachChatAgain(sessionId: string): Promise<boolean> {
    const agentId = this.agentIdOrNull();
    if (!agentId || !this.perConversation()) return false;
    if (this.chatLinked(sessionId)) return true;
    // Asked again, because a container that slept since must not be woken by this.
    if (!this.chatState(sessionId) || !this.store.getSession(agentId, sessionId) || !(await this.conversationBoxOf(agentId, sessionId)?.containerAwake().catch(() => false))) {
      this.keepChatUp(sessionId, false);
      return false;
    }
    try {
      await withLimit(this.wakeChat(sessionId, "its runner was reached again"), this.boxCallMs(), "when its runner was reached again");
    } catch (error) {
      this.note("raw", { harness: "catervas", payload: { kind: "runner-not-reached", message: (error as Error).message } }, sessionId);
    }
    return true;
  }

  private chatWait(sessionId: string): ChatWait | null {
    return this.get<Record<string, ChatWait>>(K.chatWaits)?.[sessionId] ?? null;
  }

  private keepChatWait(sessionId: string, wait: ChatWait | null): void {
    const { [sessionId]: _old, ...rest } = this.get<Record<string, ChatWait>>(K.chatWaits) ?? {};
    this.kv(K.chatWaits, wait === null ? rest : { ...rest, [sessionId]: wait });
  }

  /** The conversations whose own container waits for a place to wake. */
  private chatsWaiting(): string[] {
    return Object.keys(this.get<Record<string, ChatWait>>(K.chatWaits) ?? {});
  }

  /** Leave the lists of those waiting for a place, for a conversation's own container. */
  private async stopChatWaiting(sessionId: string): Promise<void> {
    this.keepChatWait(sessionId, null);
    await this.workspace()
      ?.stopWaiting(conversationContainerId(this.agentId(), sessionId))
      .catch(() => undefined);
  }

  /** Tell a conversation once that its message waits for a place, as `tellWaiting` does for the agent's own container. */
  private tellChatWaiting(sessionId: string, message: string): void {
    const wait = this.chatWait(sessionId);
    if (!wait || wait.told) return;
    this.append(sessionId, { type: "error", message });
    this.keepChatWait(sessionId, { ...wait, told: true });
  }

  /**
   * A conversation's own container waits for a place to wake, and a place may be free: told so by a count, or at the
   * agent's own next try. It wakes, and the messages saved for it are given. Still refused, it waits on. After
   * `waitLimitMs` it gives up, as `tryWaiting` does for the agent's own container.
   */
  private async tryChatWaiting(sessionId: string): Promise<void> {
    if (!this.agentIdOrNull()) return;
    const wants = this.chatWait(sessionId);
    if (!wants) {
      // Told of a place it does not want: it leaves the lists, and the next containers are told in its stead.
      await this.stopChatWaiting(sessionId);
      return;
    }
    if (this.chatLinked(sessionId)) {
      this.keepChatWait(sessionId, null);
      return;
    }
    if (Date.now() - wants.since >= (this.made.timings.waitLimitMs ?? WAIT_LIMIT_MS)) return this.giveUpChatWaiting(sessionId);
    if (await this.stopChatWaitingIfNothingWaits(sessionId)) return;
    try {
      await this.wakeChat(sessionId, "a place freed", true);
    } catch (error) {
      if (waitsToWake(error)) return;
      // Refused for another reason, or the waking failed: the saved messages are given, or said not to be, below.
      await this.stopChatWaiting(sessionId);
    }
    // Already in the conversation's queue, so its messages are given here, not queued behind this.
    await this.deliverChat(sessionId);
  }

  /**
   * Nothing waits for a conversation's own container any more: no message is saved for it and Catervas does not want
   * it awake. It stops waiting, and the next container on each list is told of the place in its stead.
   */
  private async stopChatWaitingIfNothingWaits(sessionId: string): Promise<boolean> {
    const wants = this.chatWait(sessionId);
    if (!wants || wants.catervas || this.inbox().some((each) => each.sessionId === sessionId)) return false;
    await this.stopChatWaiting(sessionId);
    return true;
  }

  /** A conversation's own container waited for a place for as long as it may. Its saved messages are said not to be given. */
  private async giveUpChatWaiting(sessionId: string): Promise<void> {
    const hours = Math.round((this.made.timings.waitLimitMs ?? WAIT_LIMIT_MS) / 3_600_000);
    if (this.inbox().some((each) => each.sessionId === sessionId)) {
      this.append(sessionId, { type: "error", message: `Your message could not be given to the agent: no place freed for this conversation to wake within ${hours === 1 ? "an hour" : `${hours} hours`}. Send it again.` });
    }
    this.kv(K.inbox, this.inbox().filter((each) => each.sessionId !== sessionId));
    await this.stopChatWaiting(sessionId);
  }

  /** Each conversation whose own container waits for a place tries again, at the agent's alarm. */
  private async tryChatsWaiting(): Promise<void> {
    // Each in its own conversation's queue, at the same time, so that one slow start does not hold up the others.
    await Promise.all(
      this.chatsWaiting().map((sessionId) =>
        this.chatSerial(sessionId, () => this.tryChatWaiting(sessionId)).catch((error) => this.note("raw", { harness: "catervas", payload: { kind: "wait-try-failed", message: String(error) } }, sessionId)),
      ),
    );
    // A conversation still waiting tries again by itself, beside being told when a place frees.
    if (this.chatsWaiting().length > 0) await this.armBy(Date.now() + (this.made.timings.waitRetryMs ?? WAIT_RETRY_MS));
  }

  /** Set the alarm for `at`, unless it is set for earlier already. */
  private async armBy(at: number): Promise<void> {
    const set = await this.ctx.storage.getAlarm();
    if (set === null || set > at) await this.ctx.storage.setAlarm(at);
  }

  /**
   * Start the runner in a conversation's own container. Its events are numbered from nought, because the journal is
   * new in each container; `ingestChat` gives them the agent's own numbers. Each start takes a new epoch.
   */
  private async launchChat(sessionId: string, chat: Chat): Promise<void> {
    this.giveCatoGuide();
    const record = this.record();
    const token = randomToken();
    // The start's variables first: they settle the way in to the model (K.modelWay), which Cato's note names models for.
    const env = await this.startEnv(record.spec);
    const { harness, servers, files } = await this.launchSettings(true);
    await chat.driver.start(
      record.spec,
      { command: harness.command, args: harness.args, env: harness.env, cwd: IN_BOX.project },
      {
        harnessId: harness.id,
        protocol: "acp",
        startSeq: 0,
        mcpServers: servers,
        ...(!harness.briefingFile && { systemPrompt: this.briefing(record.spec) }),
        skills: record.spec.skills ?? [],
        token,
        env,
        ...(files.length > 0 && { files }),
      },
    );
    const epoch = this.store.bumpEpoch(record.spec.id);
    this.keepChatState(sessionId, { token, epoch, cursor: 0 });
    this.kv(K.jobsTools, servers.some((server) => server.name === JOBS_CONNECTOR));
  }

  /** Connect to a conversation's own runner and ask for every event after the last one taken. */
  private async reachChat(sessionId: string, chat: Chat): Promise<void> {
    const state = this.chatState(sessionId);
    if (!state) throw new Error("The conversation's runner was started without a secret this object knows.");
    chat.link?.close();
    const socket = await chat.box.openRunner(IN_BOX.runnerPort);
    const link = await RunnerLink.connect(socket, state.token, state.cursor, {
      event: (stored) => {
        if (chat.link === link) this.ingestChat(sessionId, link, stored);
      },
      gone: () => {
        if (chat.link === link) chat.link = null;
      },
    });
    chat.link = link;
    const status = (await link.request("status", {})) as { ready: boolean; canResume?: boolean; canSteer?: boolean };
    this.kv(K.canResume, status.canResume === true);
    this.kv(K.canSteer, status.canSteer === true);
    if (!status.ready) throw new Error("The agent's harness did not start.");
  }

  /**
   * Keep one event from a conversation's own runner, under that conversation, with the next number of the agent as
   * a whole. Each container numbers its events from nought, so they would collide with the other containers' (trap 1
   * of the build plan); an event at or below the conversation's cursor was taken already, and is skipped.
   */
  private ingestChat(sessionId: string, link: RunnerLink, raw: StoredEvent): void {
    const state = this.chatState(sessionId);
    if (!state || raw.seq <= state.cursor) {
      link.ack(raw.seq);
      return;
    }
    this.keepChatState(sessionId, { ...state, cursor: raw.seq });
    // An event of the conversation ends its idle time, as `after` does for the agent's own.
    if (this.chatLooks(sessionId).idleSince != null) this.keepChatLooks(sessionId, { idleSince: null });
    if (raw.event.type === "permission.answered") {
      link.ack(raw.seq);
      this.note("raw", { harness: "catervas", payload: { kind: "made-up-answer-refused", id: raw.event.id } });
      return;
    }
    const agentId = this.agentId();
    // Each harness numbers its own requests, so two containers can both ask "perm-1": the id is made the agent's own.
    const event = raw.event.type === "permission.request" || raw.event.type === "permission.resolved" ? { ...raw.event, id: chatRequestId(state.epoch, raw.event.id) } : raw.event;
    const stored: StoredEvent = { ...raw, event, seq: this.store.maxSeq(agentId) + 1, sessionId };
    if (!this.store.insertEvent(agentId, stored)) return;
    link.ack(raw.seq);
    this.after(stored);
  }

  /**
   * The id a runner knows a request by. With a container for each conversation, Catervas puts the epoch of the
   * conversation's runner before it (`chatRequestId`), and takes it off again for the runner.
   */
  private runnerRequestId(sessionId: string | null, id: string): string {
    return sessionId !== null && this.perConversation() ? id.replace(CHAT_REQUEST_PREFIX, "") : id;
  }

  /** The answer a person gave while a conversation's container slept, kept for that conversation alone. */
  private chatGrant(sessionId: string): string | null {
    return this.get<Record<string, string>>(K.chatGrants)?.[sessionId] ?? null;
  }

  private keepChatGrant(sessionId: string, print: string | null): void {
    const { [sessionId]: _old, ...rest } = this.get<Record<string, string>>(K.chatGrants) ?? {};
    this.kv(K.chatGrants, print === null ? rest : { ...rest, [sessionId]: print });
  }

  /** Replies a conversation's record still holds as going while its container did not run are ended, with a line. */
  private endTurnsOfGoneChat(sessionId: string): void {
    if (!this.busy().includes(sessionId)) return;
    this.append(sessionId, { type: "error", message: "This conversation's container stopped while it was working, so this reply ended. Send a message to carry on." });
    this.append(sessionId, { type: "turn.end", reason: "error" });
  }

  /**
   * Wake up, with a container for each conversation, starts nothing, but clears a problem kept from the agent's own
   * container, such as a failed ChatGPT sign-in, so that the person can write to the agent again.
   */
  private async clearProblem(): Promise<void> {
    if (this.record().state !== "error") return;
    this.store.setState(this.agentId(), "stopped");
    await this.tellWorkspace();
  }

  /** Put each conversation's container to sleep that is not in the middle of a reply, as Sleep does for the agent. */
  private async sleepChats(): Promise<void> {
    // Each in its conversation's queue, so that a message given there a moment before is not cut off: whether the
    // conversation is busy is read once its earlier work is done.
    await Promise.all(
      (this.get<string[]>(K.chatBoxes) ?? []).map((sessionId) =>
        this.chatSerial(sessionId, async () => {
          if (this.busy().includes(sessionId)) return;
          const slept = await this.sleepChatBox(sessionId);
          if (!slept.slept) this.note("error", { message: slept.problem ?? "This conversation's container could not be put to sleep." }, sessionId);
        }),
      ),
    );
  }

  /** The object of a conversation's own container, where the deployment has them. */
  private conversationBoxOf(agentId: string, sessionId: string) {
    const boxes = this.env.CONVERSATION_BOXES;
    return boxes ? boxes.get(boxes.idFromName(conversationContainerId(agentId, sessionId))) : null;
  }

  /**
   * Start the conversation's own container, from its own saves, with the agent's settings and its calls handed out
   * as for the agent's own container. A cap that refuses is given back as `refused`.
   */
  async wakeConversation(sessionId: string, wait = false): Promise<ConversationWake> {
    if (!this.chatContainers()) throw new CatervasError(409, "This deployment gives conversations no containers of their own.");
    const record = this.record();
    const agentId = record.spec.id;
    if (!this.store.getSession(agentId, sessionId)) throw new CatervasError(404, "There is no such conversation.");
    const stub = this.conversationBoxOf(agentId, sessionId)!;
    const known = this.get<string[]>(K.chatBoxes) ?? [];
    if (!known.includes(sessionId)) this.kv(K.chatBoxes, [...known, sessionId]);
    // Awaited and copied here: an RPC result handed straight on keeps the call open in the caller until disposed.
    const woke = await stub.wake({
      agentId,
      sessionId,
      groupId: this.get<string | null>(K.groupId) ?? null,
      size: this.chatSize(sessionId),
      env: { ...(await this.startEnv(record.spec)), CATERVAS_IMAGE: this.made.imageVersion },
      internet: !(await this.internet()).locked,
      outbound: await this.outboundRoutes(),
    }, { wait });
    return "refused" in woke ? { refused: { ...woke.refused } } : { woke: true, from: woke.from, ms: woke.ms };
  }

  /**
   * Save the conversation's container into its own saves and stop it. A reply left going, as one that waits only for
   * a person, is ended in the record, as `sleep` ends the agent's own; the request stays open.
   */
  async sleepConversation(sessionId: string, saveMs?: number): Promise<{ slept: boolean; problem?: string }> {
    return this.chatSerial(sessionId, () => this.sleepChatBox(sessionId, saveMs));
  }

  /** `sleepConversation`, for work already in the conversation's queue. */
  private async sleepChatBox(sessionId: string, saveMs?: number): Promise<{ slept: boolean; problem?: string }> {
    const stub = this.conversationBoxOf(this.agentId(), sessionId);
    if (!stub) return { slept: true };
    const slept = await stub.sleep(saveMs);
    if (slept.slept && slept.problem !== undefined) this.note("error", { message: sleepProblemWords("This conversation's", slept.problem) }, sessionId);
    if (slept.slept) {
      // Its runner is gone: the link is dropped now, not when the other object's close arrives, so the next message wakes it.
      this.dropChatLink(sessionId);
      this.closeChatTurns(sessionId, "cancelled");
      // Open dashboards see the agent asleep once no conversation's container is awake.
      await this.tellWorkspace();
    }
    return { slept: slept.slept, ...(slept.problem !== undefined && { problem: slept.problem }) };
  }

  /** A reply the record holds as going in a conversation whose container is gone is ended there. */
  private closeChatTurns(sessionId: string, reason: "cancelled" | "error"): void {
    if (this.busy().includes(sessionId)) this.append(sessionId, { type: "turn.end", reason });
  }

  private chatLooks(sessionId: string): ChatLooks {
    return this.get<Record<string, ChatLooks>>(K.chatLooks)?.[sessionId] ?? {};
  }

  private keepChatLooks(sessionId: string, change: Partial<ChatLooks>): void {
    const all = this.get<Record<string, ChatLooks>>(K.chatLooks) ?? {};
    this.kv(K.chatLooks, { ...all, [sessionId]: { ...all[sessionId], ...change } });
  }

  /** The size a conversation's own container starts at: its own, once it moved up, or else the agent's. */
  private chatSize(sessionId: string): BoxSize {
    return this.chatLooks(sessionId).size ?? this.size();
  }

  /** The conversations whose look is queued or running, so that looks do not pile up behind a slow one. */
  private readonly chatsLooked = new Set<string>();

  /**
   * A conversation's own container was looked at (`ConversationBoxObject.alarm`). The rules of `look`, for that
   * conversation alone: it sleeps once it has been idle for the idle time, or was given no message for the longest
   * awake time, or stopped answering; it moves up a size, alone, after a program inside ran out of memory or while its
   * memory stays full.
   */
  async conversationLooked(sessionId: string, facts: ConversationLook): Promise<void> {
    if (!this.agentIdOrNull() || this.chatsLooked.has(sessionId)) return;
    this.chatsLooked.add(sessionId);
    try {
      // In the conversation's own queue: a look at one conversation never waits for another's slow start.
      await this.chatSerial(sessionId, () => withLimit(this.lookAtChat(sessionId, facts), LOOK_MS, "while it was looked at"));
    } catch (error) {
      this.note("error", { message: (error as Error).message }, sessionId);
    } finally {
      this.chatsLooked.delete(sessionId);
    }
  }

  private async lookAtChat(sessionId: string, facts: ConversationLook): Promise<void> {
    const agentId = this.agentIdOrNull();
    if (!agentId) return;
    // A conversation that is gone, or a container the conversation no longer uses (the agent changed to a sign-in
    // that keeps one container), only sleeps.
    if (!this.store.getSession(agentId, sessionId)) {
      await this.sleepChatBox(sessionId);
      return;
    }
    const now = Date.now();
    const { stats } = facts;
    if (facts.saveProblem) this.note("error", { message: `The project folder could not be saved: ${facts.saveProblem}` }, sessionId);
    if (!stats) {
      // A container that does not answer is looked at again next time. One whose memory was full when it last
      // answered moves up a size once its memory has been full for the memory time; one that has not answered for
      // the idle time is put to sleep, since nothing inside can be reached or given a message.
      const since = facts.unansweredSince ?? now;
      const next = cappedNextSize(this.chatSize(sessionId), this.env.AGENT_SIZE_CAP);
      if (facts.memoryFullSince != null && next && now - Math.min(facts.memoryFullSince, since) >= this.memoryFullMs()) {
        this.keepChatLooks(sessionId, { raise: { to: next, why: "memory-full" } });
        await this.raiseChat(sessionId, this.boxCallMs());
        return;
      }
      if (now - since >= Math.max(await this.idleTime(), this.made.timings.lookMs * 3)) {
        this.note("error", { message: "Catervas put this conversation's container to sleep, because it stopped answering. What was running inside stopped. A new message wakes it." }, sessionId);
        await this.sleepChat(sessionId, "its container stopped answering", this.boxCallMs());
        return;
      }
    }
    // The link to the runner was lost, as when this object started again while the container ran.
    if (stats?.runner && this.perConversation() && this.chatState(sessionId) && !this.chatLinked(sessionId)) {
      if (!(await this.reachChatAgain(sessionId))) return;
    }
    const busy = this.busy().includes(sessionId);
    const asking = this.requests().some((each) => each.sessionId === sessionId && each.epoch === this.epochOf(sessionId));
    const onlyWaiting = busy && asking && this.get<boolean>(K.canResume) === true;
    const waitingMessages = this.inbox().some((each) => each.sessionId === sessionId);
    if (stats) {
      const next = cappedNextSize(this.chatSize(sessionId), this.env.AGENT_SIZE_CAP);
      if (facts.ranOutOfMemory) {
        this.note("raw", { harness: "catervas", payload: { kind: "ran-out-of-memory", size: this.chatSize(sessionId), next, during: sessionId } }, sessionId);
        if (next) this.keepChatLooks(sessionId, { raise: { to: next } });
      }
      if (facts.memoryFullSince != null && next && now - facts.memoryFullSince >= this.memoryFullMs() && !this.chatLooks(sessionId).raise) {
        this.note("raw", { harness: "catervas", payload: { kind: "memory-full", size: this.chatSize(sessionId), next, ...stats.memory } }, sessionId);
        this.keepChatLooks(sessionId, { raise: { to: next, why: "memory-full" } });
      }
    }
    // A command running, or a container that did not say how it stands, keeps it awake.
    const idle = stats !== null && !waitingMessages && !this.chatTerminals.has(sessionId) && stats.commands.length === 0 && (!busy || onlyWaiting);
    const raise = this.chatLooks(sessionId).raise;
    // After a kill, it moves up once its reply has ended; with its memory full, it moves up now.
    if (raise && (raise.why === "memory-full" || (!busy && !waitingMessages))) {
      await this.raiseChat(sessionId);
      return;
    }
    // However busy, it sleeps once its conversation was given no message for the longest awake time.
    const longest = this.made.timings.longestAwakeMs ?? LONGEST_AWAKE_MS;
    const asked = Math.max(this.chatLooks(sessionId).lastMessage ?? 0, facts.awakeSince ?? now);
    if (!waitingMessages && now - asked >= longest) {
      const hours = Math.round((longest / 3_600_000) * 10) / 10;
      this.note("error", { message: `Catervas put this conversation's container to sleep, because nobody gave it a message for ${hours} hours. What was running inside stopped. A new message wakes it.` }, sessionId);
      await this.sleepChat(sessionId, "longest awake time");
      return;
    }
    // As for the agent's own container: a command with no reply going and no message waiting keeps it awake for the
    // background time at most.
    const background = stats !== null && stats.commands.length > 0 && !this.chatTerminals.has(sessionId) && !waitingMessages && (!busy || onlyWaiting);
    if (!background) {
      if (this.chatLooks(sessionId).backgroundSince != null) this.keepChatLooks(sessionId, { backgroundSince: null });
    } else {
      const since = this.chatLooks(sessionId).backgroundSince ?? now;
      if (since === now) this.keepChatLooks(sessionId, { backgroundSince: now });
      const backgroundMs = this.made.timings.backgroundMs ?? BACKGROUND_MS;
      if (now - since >= backgroundMs) {
        this.note("error", { message: backgroundWords("this conversation's container", stats!.commands, backgroundMs) }, sessionId);
        await this.sleepChat(sessionId, "a command ran with no reply");
        return;
      }
    }
    if (facts.commandOutOfMemory && stats) this.note("error", { message: commandOutOfMemoryWords(stats) }, sessionId);
    const idleSince = this.chatLooks(sessionId).idleSince ?? null;
    if (!idle) {
      if (idleSince !== null) this.keepChatLooks(sessionId, { idleSince: null });
      return;
    }
    if (idleSince === null) {
      this.keepChatLooks(sessionId, { idleSince: now });
      return;
    }
    if (now - idleSince >= (await this.idleTime())) await this.sleepChat(sessionId, onlyWaiting ? "waiting for a person" : "idle");
  }

  /**
   * Put a conversation's container to sleep for a look. A container whose files cannot be saved is kept awake,
   * rather than lose them, a few times at most, as `sleep` does for the agent's own; then it is stopped. Says whether
   * it no longer runs.
   */
  private async sleepChat(sessionId: string, why: string, saveMs?: number): Promise<boolean> {
    const started = Date.now();
    const slept = await this.sleepChatBox(sessionId, saveMs);
    if (!slept.slept) throw new Error(slept.problem ?? "This conversation's container could not be put to sleep.");
    this.keepChatLooks(sessionId, { idleSince: null, backgroundSince: null });
    this.note("raw", { harness: "catervas", payload: { kind: "slept", why, saveMs: Date.now() - started, saved: slept.problem === undefined } }, sessionId);
    return true;
  }

  /** Move one conversation's container up a size: save, sleep, and wake it at the next size with a message to carry on. */
  private async raiseChat(sessionId: string, saveMs?: number): Promise<void> {
    const raise = this.chatLooks(sessionId).raise;
    if (!raise) return;
    const from = this.chatSize(sessionId);
    const full = raise.why === "memory-full";
    this.keepChatLooks(sessionId, { raise: undefined });
    try {
      await this.sleepChat(sessionId, "moving up a size", saveMs);
    } catch (error) {
      // Kept, so that the next look tries the move again.
      this.keepChatLooks(sessionId, { raise });
      throw error;
    }
    this.keepChatLooks(sessionId, { size: raise.to });
    this.note("raw", { harness: "catervas", payload: { kind: "size-raised", from, to: raise.to, why: full ? "the container's memory stayed full" : "a program in the container ran out of memory" } }, sessionId);
    this.kv(K.inbox, [...this.inbox(), { id: newId("msg"), sessionId, text: raisedWords(full), author: null, at: Date.now() } satisfies Waiting]);
    // Already in the conversation's queue, so its messages are given here, not queued behind this.
    await this.deliverChat(sessionId);
  }

  /** The conversations with a container of their own, and whether each is awake now. */
  async conversationBoxes(): Promise<{ sessionId: string; awake: boolean }[]> {
    const agentId = this.agentIdOrNull();
    if (!agentId) return [];
    return Promise.all(
      (this.get<string[]>(K.chatBoxes) ?? []).map(async (sessionId) => ({ sessionId, awake: (await this.conversationBoxOf(agentId, sessionId)?.containerAwake().catch(() => false)) ?? false })),
    );
  }

  /**
   * A count that refused a conversation's container freed a place. The container tries to wake, if it waits for one,
   * after this answer, so that the sleep that freed the place never waits for this conversation's whole waking.
   */
  async conversationPlaceFreed(sessionId: string): Promise<void> {
    this.ctx.waitUntil(this.chatSerial(sessionId, () => this.tryChatWaiting(sessionId)).catch(() => undefined));
  }

  /** A conversation's container stopped without being asked: the conversation is told, as the agent's own would be. */
  async conversationBoxEnded(sessionId: string, how: { exitCode: number | null; error: string | null }): Promise<void> {
    if (!this.agentIdOrNull()) return;
    this.dropChatLink(sessionId);
    this.note(
      "error",
      {
        message: `This conversation's container stopped without warning${how.exitCode === null ? "" : ` (exit code ${how.exitCode})`}${how.error ? `: ${how.error}` : ""}. It is woken with its files as they were last saved when it is next needed.`,
      },
      sessionId,
    );
    // Its reply ended with it, so the conversation takes messages again.
    this.closeChatTurns(sessionId, "error");
    await this.tellWorkspace();
  }

  /** A container started before it had Catervas's own tools sleeps and wakes with them. */
  async restartWithTools(): Promise<void> {
    // Each conversation's container is given the tools when its runner starts; the agent's own never starts.
    if (this.perConversation()) return;
    await this.serial(async () => {
      await this.sleep("given Catervas's tools");
      await this.wake("given Catervas's tools");
    });
  }

  /**
   * Open a conversation for the workspace's job runner. A run's conversation can be opened with its job's own model
   * and connectors, which are kept for that conversation alone, also when it is picked up again after a sleep.
   */
  async openSession(lent: Lent = {}): Promise<{ id: string }> {
    return this.newSession(lent);
  }

  async titleSession(sessionId: string, title: string): Promise<void> {
    this.store.setSessionTitle(this.agentId(), sessionId, title);
  }

  /**
   * Hand the agent notices from Catervas, or a job's step, as one message, and note the notices' numbers as
   * accepted once its runner has taken it. A hand-over of only numbers accepted before sends nothing and says
   * "repeat", as the daemon does. A refusal comes back as an answer with its status, because a refusal thrown here
   * would reach the workspace's object without it, and the notices open a new conversation when the old one is gone.
   */
  async promptFromCatervas(sessionId: string, text: string, messageIds: number[], turnId?: string): Promise<{ taken: "accepted" | "repeat"; accepted: [number, string][] } | { refused: { status: number; message: string } }> {
    const hand = async () => {
      const agentId = this.agentId();
      const seen = this.store.acceptedTeamMessages(agentId, messageIds);
      if (messageIds.length > 0 && messageIds.every((id) => seen.has(id))) return { taken: "repeat" as const, accepted: [...seen] };
      const stored = this.store.getSession(agentId, sessionId);
      if (!stored) throw new CatervasError(404, "There is no conversation with that id.");
      const turn = turnIdFrom(turnId) ?? newTurnId();
      const began = Date.now();
      if (this.perConversation()) await this.wakeChat(sessionId, "a notice from Catervas", true);
      else await this.wake("a notice from Catervas", true);
      const session = await this.resume(stored);
      await this.giveTurn(sessionId, turn, { wokeMs: Date.now() - began, why: messageIds.length > 0 ? "notice" : "job" });
      await this.linkFor(sessionId)!.request("session.prompt", { sessionId: session.harnessSessionId, text: await this.withWorkspaceNote(sessionId, text) });
      if (this.store.getSession(agentId, sessionId)?.title === null) this.store.setSessionTitle(agentId, sessionId, shortTitle(text));
      this.store.acceptTeamMessages(agentId, messageIds, sessionId, Date.now());
      return { taken: "accepted" as const, accepted: messageIds.map((id) => [id, sessionId] as [number, string]) };
    };
    try {
      if (!this.perConversation()) return await this.serial(hand);
      // In the conversation's own queue. The agent's queue made sure before that notices with the same numbers were
      // accepted once, so a hand-over of the same numbers to another conversation at this moment is waited for first,
      // outside any queue, and this one then says "repeat".
      const before = [...new Set(messageIds.flatMap((id) => this.handing.get(id) ?? []))];
      const run = Promise.allSettled(before).then(() => this.chatSerial(sessionId, hand));
      for (const id of messageIds) this.handing.set(id, run);
      try {
        return await run;
      } finally {
        for (const id of messageIds) if (this.handing.get(id) === run) this.handing.delete(id);
      }
    } catch (error) {
      return { refused: { status: error instanceof CatervasError ? error.status : 502, message: (error as Error).message } };
    }
  }

  /** End the reply going on in a conversation, as a job's run does when its step runs out of time. */
  async cancelTurn(sessionId: string): Promise<void> {
    await this.cancel(sessionId);
  }

  /** The turns the agent is in the middle of, for the proxy's lines in the logs. */
  async turnsNow(): Promise<string[]> {
    return Object.values(this.get<Record<string, string>>(K.turns) ?? {});
  }

  // ---- Questions Catervas puts to a person for the agent ------------------

  /**
   * Put a question of Catervas's own to a person, such as a job's Ask a person step or whether to delete a
   * spreadsheet. It shows in the chat and the Inbox like an approval request, and the answer goes to the
   * workspace's object. Without a conversation named, it goes in the one the agent is replying in now.
   */
  async askPerson(question: { id: string; sessionId: string | null | undefined; question: string; kind: ToolKind; options: PermissionOption[] }): Promise<void> {
    const sessionId = question.sessionId === undefined ? (this.busy().at(-1) ?? null) : question.sessionId;
    const open: OpenRequest = {
      id: question.id,
      sessionId,
      tool: question.question,
      toolName: null,
      toolKind: question.kind,
      options: question.options,
      fingerprint: "",
      epoch: this.record().epoch,
      at: Date.now(),
      own: true,
      askedOf: this.askedOf(sessionId),
    };
    this.kv(K.requests, [...this.requests().filter((each) => each.id !== open.id), open]);
    this.append(sessionId, { type: "permission.request", id: open.id, tool: open.tool, toolKind: open.toolKind ?? undefined, options: open.options });
    await this.tellWorkspace();
  }

  /** Close a question of Catervas's own that is no longer waiting, with the choice made, if any. */
  async closeQuestion(id: string, choice: string | null): Promise<void> {
    const open = this.requests().find((each) => each.id === id && each.own);
    if (!open) return;
    this.kv(K.requests, this.requests().filter((each) => each.id !== id));
    this.append(open.sessionId, { type: "permission.resolved", id, choice });
    await this.tellWorkspace();
  }

  /** Write a line of Catervas's own in a conversation, such as why a job's run failed. */
  async say(sessionId: string | null, message: string): Promise<void> {
    this.note("error", { message }, sessionId);
  }

  /** What waits for a person, and what people answered lately, for the Inbox. */
  async approvals(): Promise<{ waiting: CloudAgentView["pendingPermissions"]; answered: AnsweredApproval[] }> {
    const agentId = this.agentIdOrNull();
    if (!agentId) return { waiting: [], answered: [] };
    const view = await this.view();
    const answered = answeredFrom(
      { id: agentId, name: view.name },
      this.store.recentEventsOfType(agentId, "permission.request", 500),
      this.store.recentEventsOfType(agentId, "permission.answered", 50),
    );
    return { waiting: view.pendingPermissions, answered };
  }

  // ---- Called by Cloudflare ---------------------------------------------

  override async fetch(request: Request): Promise<Response> {
    const person = JSON.parse(request.headers.get("x-catervas-person") ?? "null") as { id: string; name?: string | null; email?: string | null } | null;
    if (!person) return Response.json({ error: "Not signed in." }, { status: 401 });
    if (/^\/api\/agents\/[^/]+\/terminal$/.test(new URL(request.url).pathname)) return this.terminal(request, person);
    return answerFetch(this.routes, request, {
      tooLarge,
      // A file attached to a message comes as its own bytes, up to the attachments' limit.
      bodyLimits: [{ type: /^application\/octet-stream/, bytes: MAX_ATTACHMENT_BYTES + 1024 }],
      before: async (call) => {
        call.person = person;
        return undefined;
      },
    });
  }

  override async alarm(): Promise<void> {
    // Each conversation whose own container waits for a place tries again.
    if (this.chatsWaiting().length > 0) await this.tryChatsWaiting().catch(() => undefined);
    // A sleeping agent that waits for a place tries again; an awake one is looked at as before.
    if (this.get<WantsWake>(K.wantsWake) && !this.box?.running) await this.serial(() => this.tryWaiting());
    else await this.serial(() => withLimit(this.look(), LOOK_MS, "while it was looked at")).catch((error) => {
      this.note("error", { message: (error as Error).message });
      this.arm(Date.now() + this.made.timings.lookMs);
    });
  }

  // ---- The agent's routes -----------------------------------------------

  private agentRoutes(): RouteTable {
    const table = new RouteTable();
    type P = { Params: { id: string; session?: string; permission?: string; question?: string } };
    const personOf = (call: { person?: unknown }) => call.person as { id: string; name?: string | null; email?: string | null };
    // Each waiting request names who it is put to first, from the workspace's people the Worker passed on.
    table.get<P>("/api/agents/:id", async () => {
      const view = await this.view();
      // Who each waiting request is put to first needs the workspace's people, which its object keeps. They are
      // asked for only when a request is waiting, since the Worker sends only the caller with each call.
      const people = view.pendingPermissions.length > 0 ? ((await this.workspace()?.peopleList()) ?? []) : [];
      return withFirstReaders(view, people);
    });
    table.get<P>("/api/agents/:id/sessions", async () => this.sessions());
    table.post<P>("/api/agents/:id/sessions", async (_call, reply) => {
      await this.refuseChatOfJobsOnly(null);
      return reply.code(201).send(await this.newSession());
    });
    table.post<P>("/api/agents/:id/sessions/:session/prompt", async (call, reply) => {
      const given = (call.body ?? {}) as { text?: unknown; uploads?: unknown };
      const text = typeof given.text === "string" ? given.text : null;
      const uploads = given.uploads === undefined ? [] : Array.isArray(given.uploads) && given.uploads.every((each) => typeof each === "string") ? (given.uploads as string[]) : null;
      if (text === null || uploads === null) throw new CatervasError(400, "Write a message first.");
      if (text.trim() === "" && uploads.length === 0) throw new CatervasError(400, "Write a message first.");
      this.checkUploads(uploads);
      await this.refuseChatOfJobsOnly(call.params.session!);
      const person = personOf(call);
      const turn = turnIdFrom((call.headers as Record<string, string | undefined>)[TURN_HEADER]) ?? undefined;
      await this.prompt(call.params.session!, text, { personId: person.id, name: person.name ?? person.email ?? "Someone" }, turn, uploads);
      return reply.code(202).send({ ok: true });
    });
    // A message for the agent's turn that is going, which it reads at its next pause and works on without stopping, as
    // on a person's own computer. The answer says "steered", or "sent" when no turn was going and the message was saved
    // to start the next reply.
    table.post<P>("/api/agents/:id/sessions/:session/steer", async (call, reply) => {
      const given = (call.body ?? {}) as { text?: unknown };
      if (typeof given.text !== "string" || given.text.trim() === "") throw new CatervasError(400, "Write a message to send.");
      await this.refuseChatOfJobsOnly(call.params.session!);
      const person = personOf(call);
      const outcome = await this.steer(call.params.session!, given.text, { personId: person.id, name: person.name ?? person.email ?? "Someone" });
      return reply.code(202).send({ ok: true, outcome });
    });
    // A file for a message the person is writing, sent on its own as raw bytes, as on a person's own computer.
    table.post<P>("/api/agents/:id/uploads", { bodyLimit: MAX_ATTACHMENT_BYTES + 1024 }, async (call, reply) => {
      const name = (call.query as Record<string, string> | undefined)?.name ?? "";
      if (!(call.body instanceof Uint8Array)) throw new CatervasError(415, "Send the file itself, as raw bytes.");
      return reply.code(201).send(await this.takeUpload(name, call.body));
    });
    table.post<P>("/api/agents/:id/sessions/:session/questions/:question", async (call) => {
      const body = (call.body ?? {}) as { answers?: unknown };
      await this.refuseChatOfJobsOnly(call.params.session!);
      await this.serial(() => this.answerChatQuestion(call.params.session!, call.params.question!, body.answers, personOf(call)));
      return { ok: true };
    });
    table.post<P>("/api/agents/:id/sessions/:session/cancel", async (call) => {
      await this.cancel(call.params.session!);
      return { ok: true };
    });
    // Delete a conversation and everything said in it, as on a person's own computer. Until 12 December 2026 the cloud
    // had no such route, so the dashboard's Delete was answered "There is nothing at this address."
    table.delete<P>("/api/agents/:id/sessions/:session", async (call, reply) => {
      await this.deleteSession(call.params.session!);
      return reply.code(204).send();
    });
    // What the panel beside the chat lists for a conversation, worked out from its whole record as on a person's
    // computer, not only from the turns the browser has loaded.
    table.get<P>("/api/agents/:id/sessions/:session/overview", async (call) => {
      if (!this.store.getSession(this.agentId(), call.params.session!)) throw new CatervasError(404, "There is no conversation with that id.");
      return conversationOverview(this.store.overviewEvents(this.agentId(), call.params.session!, writesNotion));
    });
    table.get<P>("/api/agents/:id/sessions/:session/history", async (call) => {
      const before = Number((call.query as Record<string, string> | undefined)?.before ?? NaN);
      return this.store.historyBefore(this.agentId(), call.params.session!, Number.isFinite(before) ? before : null, 10, 1_500);
    });
    table.get<P>("/api/agents/:id/events", async (call) => {
      const query = (call.query ?? {}) as Record<string, string>;
      const after = Number(query.after ?? 0);
      const limit = Math.min(Number(query.limit ?? 500) || 500, 2_000);
      return this.store.eventsAfter(this.agentId(), Number.isFinite(after) ? after : 0, limit, query.session);
    });
    table.post<P>("/api/agents/:id/permissions/:permission", async (call) => {
      const body = (call.body ?? {}) as { optionId?: string | null };
      const person = personOf(call);
      await this.answer(call.params.permission!, body.optionId ?? null, { personId: person.id, name: person.name ?? person.email ?? "Someone" });
      return { ok: true };
    });
    // With a container for each conversation, Wake up starts nothing (each wakes for its own message), and Sleep puts
    // every idle conversation's container to sleep.
    table.post<P>("/api/agents/:id/start", async () => {
      if (!this.perConversation()) await this.serial(() => this.wake("asked"));
      else await this.serial(() => this.clearProblem());
      return this.view();
    });
    table.post<P>("/api/agents/:id/stop", async () => {
      // Each conversation's container sleeps in its own queue, so a slow start elsewhere does not hold up Sleep.
      if (this.perConversation()) await this.sleepChats();
      else await this.serial(() => this.sleep("asked"));
      return this.view();
    });
    table.patch<P>("/api/agents/:id", async (call) => this.update(call.body));
    // The harness's own instructions file, read here; the Worker checks who may save it (`worker.ts`).
    table.get<P>("/api/agents/:id/files", async () => [await this.instructionsView()]);
    table.put<P>("/api/agents/:id/model-pick", async (call) => {
      const value = (call.body as { value?: unknown } | undefined)?.value;
      if (typeof value !== "string") throw new CatervasError(400, "Say which model to choose.");
      return this.pickModel(value);
    });
    table.put<{ Params: { id: string; option: string } }>("/api/agents/:id/options/:option", async (call) => {
      const value = (call.body as { value?: unknown } | undefined)?.value;
      if (typeof value !== "string") throw new CatervasError(400, "Say which choice to make.");
      return this.setOption(call.params.option, value);
    });
    table.get<P>("/api/agents/:id/usage", async () => ({ usage: (await this.view()).usage }));
    // Previews of what the agent serves on its ports are not offered in the cloud yet: none are listed.
    table.get<P>("/api/agents/:id/previews", async () => []);
    return table;
  }

  // ---- The terminal -----------------------------------------------------

  /** The terminals open now. While one is open the agent is not put to sleep, as a command running keeps it awake. */
  private terminals = 0;
  /** The terminals open now in each conversation's own container, which keep that container awake (`lookAtChat`). */
  private readonly chatTerminals = new Map<string, number>();

  /**
   * The conversation whose own container a terminal opens in: the one the address names (`?session=`), or else the
   * one used most recently. When there is none, the words for the person.
   */
  private terminalConversation(asked: string | null): { sessionId: string } | { problem: string } {
    const agentId = this.agentId();
    if (asked) return this.store.getSession(agentId, asked) ? { sessionId: asked } : { problem: "There is no conversation with that id." };
    const newest = this.store.listSessions(agentId).reduce<SessionRecord | null>((best, each) => {
      const at = (session: SessionRecord) => session.lastActiveAt ?? session.createdAt;
      return best === null || at(each) >= at(best) ? each : best;
    }, null);
    return newest ? { sessionId: newest.id } : { problem: "Start a conversation first. Each conversation has its own computer, and the terminal opens in it." };
  }

  /**
   * A command line in the agent's container, for an Owner, whom the Worker has checked. The container is woken for
   * it. The object passes the messages between the browser and the box program, which runs the command line on a
   * terminal device in the project folder. The one sign-in offered in a terminal is Claude Code's own, for an agent
   * that uses a person's Claude subscription, and only for that person: the box runs `claude auth login`, which
   * the person finishes on Anthropic's own page. Once it ends, the harness is started again inside the container,
   * which keeps the sign-in, so that it reads it.
   */
  private async terminal(request: Request, person: { id: string }): Promise<Response> {
    if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") return Response.json({ error: "This address takes a WebSocket." }, { status: 426 });
    const url = new URL(request.url);
    const pair = new WebSocketPair();
    const [client, browser] = [pair[0], pair[1]];
    browser.accept();
    const fail = (message: string) => {
      browser.send(JSON.stringify({ type: "error", error: message }));
      browser.close(1011, "No terminal.");
    };
    const signIn = url.searchParams.get("signIn");
    if (signIn) {
      const mine = this.subscription();
      const refused =
        signIn !== "claude-subscription" || !mine ? SUBSCRIPTION_WORDS.noSignInHere : mine.personId !== person.id ? SUBSCRIPTION_WORDS.onlyThePerson(mine.name) : null;
      if (refused) {
        fail(refused);
        return new Response(null, { status: 101, webSocket: client });
      }
    }
    const size = (value: string | null, fallback: number) => Math.min(Math.max(Number(value) || fallback, 2), 1000);
    // With a container for each conversation, the terminal opens in one conversation's own container.
    let sessionId: string | null = null;
    if (this.perConversation()) {
      const chosen = this.terminalConversation(url.searchParams.get("session"));
      if ("problem" in chosen) {
        fail(chosen.problem);
        return new Response(null, { status: 101, webSocket: client });
      }
      sessionId = chosen.sessionId;
    }
    // An open terminal ends the idle time of the container it runs in.
    const counted = (change: number) => {
      if (sessionId === null) {
        this.terminals += change;
        this.kv(K.idleSince, null);
        return;
      }
      this.chatTerminals.set(sessionId, (this.chatTerminals.get(sessionId) ?? 0) + change);
      if (this.chatTerminals.get(sessionId)! <= 0) this.chatTerminals.delete(sessionId);
      this.keepChatLooks(sessionId, { idleSince: null });
    };
    this.ctx.waitUntil(
      (async () => {
        let box: WebSocket;
        try {
          const cols = size(url.searchParams.get("cols"), 80);
          const rows = size(url.searchParams.get("rows"), 24);
          if (sessionId !== null) {
            const chat = await this.chatSerial(sessionId, () => this.wakeChat(sessionId!, "a terminal"));
            box = await chat.box.openTerminal(cols, rows);
          } else {
            await this.serial(() => this.wake("a terminal"));
            box = await this.box!.openTerminal(cols, rows, signIn ? "claude" : undefined);
          }
        } catch (error) {
          fail(`The terminal could not be opened: ${(error as Error).message}`);
          return;
        }
        box.accept();
        counted(1);
        trace("agent", "terminal opened", { agent: this.agentId(), ...(sessionId !== null && { session: sessionId }) });
        let closed = false;
        const close = () => {
          if (closed) return;
          closed = true;
          counted(-1);
          for (const socket of [box, browser]) {
            try {
              socket.close(1000, "The terminal was closed.");
            } catch {
              // Already closed.
            }
          }
        };
        box.addEventListener("message", (message) => browser.send(message.data as string));
        browser.addEventListener("message", (message) => {
          try {
            box.send(message.data as string);
          } catch {
            close();
          }
        });
        box.addEventListener("close", close);
        browser.addEventListener("close", close);
        box.addEventListener("error", close);
        browser.addEventListener("error", close);
        await new Promise<void>((resolve) => {
          box.addEventListener("close", () => resolve());
          browser.addEventListener("close", () => resolve());
        });
        if (signIn) await this.serial(() => this.afterSignIn()).catch((error) => this.note("error", { message: `The agent could not be started again after its sign-in: ${(error as Error).message}` }));
      })(),
    );
    return new Response(null, { status: 101, webSocket: client });
  }

  // ---- Conversations ----------------------------------------------------

  /** The agent's conversations, with the fields of the daemon's `SessionView` that the dashboard reads. */
  private sessions() {
    const record = this.record();
    const busy = new Set(this.busy());
    const asking = new Set(this.requests().map((each) => each.sessionId));
    const awake = this.box?.running === true && record.state === "running";
    const perConversation = this.perConversation();
    // Each conversation's epoch, as `epochOf` gives it, read once for the whole list.
    const chats = perConversation ? (this.get<Record<string, ChatState>>(K.chats) ?? {}) : {};
    // Conversations from before the agent moved to Cato stay readable, but cannot go on (`moveToCato`).
    const moved = this.get<number>(K.movedToCato);
    return this.store.listSessions(record.spec.id).map((session) => {
      const current = session.epoch === (perConversation ? (chats[session.id]?.epoch ?? -1) : record.epoch);
      // With a container for each conversation, awake means that conversation's own runner is connected.
      const up = perConversation ? this.chatLinked(session.id) : awake;
      const working = busy.has(session.id);
      return {
        id: session.id,
        title: session.title,
        createdAt: session.createdAt,
        lastActiveAt: session.lastActiveAt ?? session.createdAt,
        busy: working,
        status: asking.has(session.id) ? ("waiting" as const) : working ? ("working" as const) : session.title !== null ? ("done" as const) : null,
        // A conversation of an earlier waking, or of this one while the agent sleeps, is picked up again when it
        // is written in, where the harness can. Until 2026-11-21 a sleeping agent's latest conversation was
        // neither live nor resumable, so the dashboard said it had ended.
        live: up && current,
        resumable: (!current || !up) && this.get<boolean>(K.canResume) !== false && !(moved !== undefined && session.createdAt < moved),
        pushed: false,
        pullRequest: null,
        job: null,
        fromCatervas: false,
      };
    });
  }

  /**
   * The harness's own choices, such as its model, effort and mode, as it last reported them when a conversation
   * opened or one of them changed. The dashboard offers them under the message box, as on a person's own computer.
   * A report with none leaves the last ones in place.
   */
  private async keepOptions(options: HarnessOption[] | undefined): Promise<void> {
    if (!Array.isArray(options) || options.length === 0) return;
    // Shown as in force: the deployment's own effort, where the person chose none (`deployment-choices.ts`).
    const effort = this.record().spec.harness.id === SUBSCRIPTION_HARNESS ? (this.env as { AGENT_EFFORT?: string }).AGENT_EFFORT : undefined;
    const kept = withDeploymentEffort(onlyUsableModels(options, await this.usableModels()), this.settings(), effort);
    const before = this.record().options;
    this.store.setOptions(this.agentId(), kept);
    // The workspace keeps the list for its agents of the same program that have not woken yet, with the value of
    // each choice this agent did not make, which is the program's own.
    const settings = this.settings();
    const defaults = Object.fromEntries(kept.filter((each) => settings[each.id] === undefined).map((each) => [each.id, each.value]));
    await this.workspace()?.keepHarnessChoices(this.record().spec.harness.id, kept, defaults).catch(() => undefined);
    // Open dashboards are told at once, so the choices show as soon as a conversation opens, and follow a change.
    if (JSON.stringify(before) !== JSON.stringify(kept)) this.ctx.waitUntil(this.tellWorkspace());
  }

  /**
   * The choices of an agent that has not woken yet, from the list its workspace keeps of another agent of the same
   * program, each with the value this agent will open with: its own choice, or else the program's. Without this a
   * new agent offered no model, effort or mode until its first conversation had begun, so its first reply always
   * used the program's own model. None while no agent of the program in the workspace has woken.
   */
  /**
   * The harness's choices and, for Cato in a workspace, the chat's model list from the workspace's Model center. With
   * the list, the harness's own model choice is left out: it lists one service's models only, as "Default model"
   * did for a Claude token in production (owner, 13 December 2026).
   */
  private async choicesWithModelPicks(): Promise<{ options: HarnessOption[]; modelPicks?: ModelPicks }> {
    const options = await this.choicesBeforeWake();
    const modelPicks = await this.modelPicks();
    return modelPicks ? { options: options.filter((option) => !isModelOption(option)), modelPicks } : { options };
  }

  /** The chat's model list for Cato in a workspace, or undefined for another program, no workspace or no source. */
  private async modelPicks(): Promise<ModelPicks | undefined> {
    const record = this.record();
    if (record.spec.harness.id !== GOOSE_IN_BOX.id || !this.get<string | null>(K.groupId)) return undefined;
    const found = await this.workspace()?.modelPickSources(this.agentId()).catch(() => null);
    if (!found) return undefined;
    const picks = cloudModelPicks(found.sources, this.get<string>(K.modelPick) ?? null, found.inUse);
    // The Anthropic key in use offers only the models Anthropic lists for it, as Goose's own choice did. The list is
    // kept for a few hours; when Anthropic cannot be asked, nothing is taken away.
    const inUse = found.sources.find((each) => each.id === found.inUse);
    if (!picks || inUse?.kind !== "anthropic") return picks;
    const usable = await this.usableModels().catch(() => null);
    if (!usable) return picks;
    const choices = picks.choices.filter((each) => !each.value.startsWith(`${inUse.id} `) || usable.includes(each.value.slice(inUse.id.length + 1)));
    if (choices.length === 0) return picks;
    const value = choices.some((each) => each.value === picks.value) ? picks.value : (choices[0]?.value ?? "");
    return { value, choices };
  }

  /**
   * A person chose a model from the chat's model list. The choice is kept for the agent, and the workspace's Model
   * center takes its source first for this agent. On the same way in as now, the model is set in each open
   * conversation at once. On another way in, such as from a Claude token to a ChatGPT plan, the containers sleep and
   * start on the new way at the next message. A reply still being written is not cut: the choice is refused then.
   */
  async pickModel(value: string): Promise<CloudAgentView> {
    return this.serial(async () => {
      const record = this.record();
      const picks = await this.modelPicks();
      const chosen = readModelPick(value);
      if (!picks || !chosen || !picks.choices.some((each) => each.value === value)) {
        throw new CatervasError(400, "That model is not one of this workspace's Model center.");
      }
      if (this.busy().length > 0) {
        throw new CatervasError(409, `${record.spec.name} is still writing a reply. Choose the model again when it has finished.`);
      }
      const answer = await this.workspace()?.chooseModelSource(this.agentId(), chosen.sourceId);
      if (!answer) throw new CatervasError(400, "That model is not one of this workspace's Model center.");
      this.kv(K.modelPick, value);
      const optionId = record.options.find(isModelOption)?.id ?? "model";
      // The program's own model choice names one service's model, which would not fit another service: each
      // conversation is given the chosen model as it opens instead (`opening`), while it belongs to the way in.
      const settings = { ...record.spec.settings };
      delete settings[optionId];
      this.store.updateSpec({ ...record.spec, settings });
      const restart = async () => {
        if (this.perConversation()) await this.sleepChats();
        else await this.sleep("another model was chosen");
      };
      if (answer.started !== null && answer.started !== answer.way) {
        await restart();
      } else {
        const open = this.perConversation()
          ? this.store.listSessions(record.spec.id).filter((each) => this.chatLinked(each.id) && each.epoch === this.epochOf(each.id))
          : this.link
            ? this.store.listSessions(record.spec.id).filter((each) => each.epoch === record.epoch)
            : [];
        let refused = false;
        for (const session of open) {
          await this.linkFor(session.id)
            ?.request("session.setOption", { sessionId: session.harnessSessionId, configId: optionId, value: chosen.model })
            .catch((error: Error) => {
              refused = true;
              console.log(JSON.stringify({ agent: "model-pick-not-set", agentId: this.agentId(), why: error.message }));
            });
        }
        // A conversation that did not take the model starts again on it, so that the list never shows a model the
        // conversation does not use.
        if (refused) await restart();
      }
      await this.tellWorkspace();
      return this.view();
    });
  }

  /** The model a person chose in the chat, when it belongs to the way in the agent starts on. */
  /** The models Cato may give a helper: those of the way in it starts on, and the one it runs on itself. */
  private helperModels(): { models: string[]; current: string | null } {
    const way = this.get<string | null>(K.modelWay) ?? null;
    // Only an Anthropic key is proven with a model for each helper (wire capture, 17 December 2026); on another way
    // in, the note names no model, and a helper runs on Cato's.
    const models = (way === "api-key" ? (CATO_MODEL_LISTS.anthropic ?? []) : []).map((each) => each.value);
    // Without a pick, the deployment may start it on a model of its own, so none is named.
    return { models, current: this.pickedModelFor(way) };
  }

  private pickedModelFor(way: string | null | undefined): string | null {
    const picked = readModelPick(this.get<string>(K.modelPick));
    if (!picked || !way) return null;
    const kinds = { "api-key": "anthropic", "subscription-token": "claude", openrouter: "openrouter", chatgpt: "chatgpt" } as const;
    const kind = kinds[way as keyof typeof kinds];
    return kind && CATO_MODEL_LISTS[kind]?.some((each) => each.value === picked.model) ? picked.model : null;
  }

  private async choicesBeforeWake(): Promise<HarnessOption[]> {
    const record = this.record();
    if (record.options.length > 0) return record.options;
    const shared = await this.workspace()?.harnessChoices(record.spec.harness.id).catch(() => null);
    if (!shared) return [];
    const settings = this.settings();
    return shared.options.map((option) => {
      const wanted = settings[option.id] ?? shared.defaults[option.id];
      return wanted !== undefined && option.choices.some((choice) => choice.value === wanted) ? { ...option, value: wanted } : option;
    });
  }

  /**
   * The models the workspace's key can use, as the model provider lists them, kept for a few hours for each key.
   * Null when there is no key or the provider could not be asked, so that no choice is taken away for it.
   */
  private async usableModels(): Promise<string[] | null> {
    const kept = await this.workspace()?.modelCredentialFor(this.agentId()).catch(() => null);
    if (!kept) return null;
    const { key } = kept;
    const mark = await keyMark(key);
    const listed = this.get<{ mark: string; at: number; ids: string[] }>(K.models);
    if (listed && listed.mark === mark && Date.now() - listed.at < MODELS_KEPT_MS) return listed.ids;
    const send = this.made.send ?? ((input, init) => fetch(input, init));
    try {
      // Asked the way the provider takes this kind of key: an API key, or a Claude subscription token.
      const headers = modelHeaders(new Headers({ "anthropic-version": PROVIDER_VERSION }), key, kept.kind);
      const answer = await send(MODELS_LIST, { headers });
      const ids = answer.ok ? modelIdsFrom(await answer.json()) : null;
      if (!ids) return null;
      this.kv(K.models, { mark, at: Date.now(), ids });
      return ids;
    } catch {
      return null;
    }
  }

  /**
   * An Owner picks one of the harness's choices, such as another model. It is kept with the agent, so every
   * conversation it opens from now on uses it, and the conversations open now are changed too while it is awake.
   * A sleeping agent is not woken for it: the choice is given to the harness when it next wakes.
   */
  private async setOption(optionId: string, value: string): Promise<CloudAgentView> {
    return this.serial(async () => {
      const record = this.record();
      const offered = await this.choicesBeforeWake();
      if (offered.length === 0) {
        throw new CatervasError(409, `${record.spec.name}'s program lists its choices when an agent of this workspace first wakes. Send ${record.spec.name} a message, and they appear under the message box.`);
      }
      const option = offered.find((each) => each.id === optionId);
      if (!option || !option.choices.some((choice) => choice.value === value)) {
        throw new CatervasError(400, "That choice is not one this agent's program offers.");
      }
      this.store.updateSpec({ ...record.spec, settings: { ...record.spec.settings, [optionId]: value } });
      // What is shown changes at once; a harness that answers below may correct it.
      this.store.setOptions(record.spec.id, record.options.map((each) => (each.id === optionId ? { ...each, value } : each)));
      // Each conversation open in a runner now, which with a container for each conversation is its own container's.
      const open = this.perConversation()
        ? this.store.listSessions(record.spec.id).filter((each) => this.chatLinked(each.id) && each.epoch === this.epochOf(each.id))
        : this.link
          ? this.store.listSessions(record.spec.id).filter((each) => each.epoch === record.epoch)
          : [];
      for (const session of open) {
        try {
          const reply = (await this.linkFor(session.id)!.request("session.setOption", { sessionId: session.harnessSessionId, configId: optionId, value })) as { options?: HarnessOption[] } | null;
          await this.keepOptions(reply?.options);
        } catch (error) {
          this.ctx.waitUntil(this.tellWorkspace());
          throw new CatervasError(502, `The agent program did not accept the new ${option.name.toLowerCase()}: ${(error as Error).message}`);
        }
      }
      // Every open dashboard shows the choice, not only the one it was made from.
      await this.tellWorkspace();
      return this.view();
    });
  }

  /**
   * An Owner changes the agent's setup from its Settings: its name, its harness's options, whether it asks before
   * acting, whether it only runs jobs, and its pull request template. These are kept with the agent and used from
   * its next conversation or waking. What the cloud chooses by itself is refused in plain words: the computer's
   * size and toolchains, starting with Catervas, and accounts, which come from the workspace.
   */
  private async update(body: unknown): Promise<CloudAgentView> {
    if (ownModelCredentialIn(body) !== null) throw new CatervasError(400, OWN_MODEL_ACCOUNT_REFUSAL);
    const input = UpdateAgentInput.parse(body ?? {});
    const offered: Record<string, string> = {
      toolchains: "Toolchains are part of every agent's computer in the cloud, so they cannot be chosen.",
      autostart: "An agent in the cloud wakes when it is needed, so it has no start with Catervas.",
      githubAccountId: "An agent in the cloud signs in to GitHub from its Connectors tab.",
      harnessAccountId: "An agent in the cloud uses its workspace's model key, so it has no account of its own.",
      limits: "The cloud sizes an agent's computer by itself, and moves it up a size when it runs out of memory.",
    };
    const refused = Object.keys(offered).find((key) => input[key as keyof UpdateAgentInput] !== undefined);
    if (refused) throw new CatervasError(400, offered[refused]!);
    return this.serial(async () => {
      const record = this.record();
      if (input.name !== undefined && input.name !== record.spec.name && (await this.workspace()?.agentNameTaken(record.spec.id, input.name))) {
        throw new CatervasError(409, `An agent named "${input.name}" is already in this workspace.`);
      }
      this.store.updateSpec({
        ...record.spec,
        ...(input.name !== undefined && { name: input.name }),
        ...(input.settings !== undefined && { settings: input.settings }),
        ...(input.approvals !== undefined && { approvals: input.approvals }),
        ...(input.jobsOnly !== undefined && { jobsOnly: input.jobsOnly }),
        // A template saved exactly as Catervas's own is kept as Catervas's, so it follows later changes to it.
        ...(input.prTemplate !== undefined && { prTemplate: input.prTemplate === DEFAULT_PR_TEMPLATE ? null : input.prTemplate }),
      });
      // An agent that now only runs jobs is put to sleep, unless one of its runs is going; the run does it when it ends.
      if (input.jobsOnly === true && !record.spec.jobsOnly && this.box?.running === true && !(await this.workspace()?.runGoing(record.spec.id).catch(() => false))) {
        await this.sleep("only runs jobs");
      } else if (input.jobsOnly === true && !record.spec.jobsOnly && this.perConversation() && !(await this.workspace()?.runGoing(record.spec.id).catch(() => false))) {
        // With a container for each conversation, each idle conversation's container goes to sleep instead.
        await this.sleepChats();
      }
      await this.tellWorkspace();
      return this.view();
    });
  }

  /**
   * Open a new conversation. The agent is woken for it, because the harness names it. With a container for each
   * conversation nothing is woken: the conversation is kept with no harness id, and its first message opens it in
   * its own container (`resume`, trap 6 of the build plan).
   */
  private async newSession(lent: Lent = {}) {
    return this.serial(async () => {
      if (this.perConversation()) {
        const record = this.record();
        const id = newId("ses");
        if (lent.model || (lent.connectors?.length ?? 0) > 0) await this.keepLent(id, lent);
        const session: SessionRecord = { id, agentId: record.spec.id, harnessSessionId: "", title: null, epoch: record.epoch, createdAt: Date.now() };
        this.store.insertSession(session, record.spec.ownerId);
        // The workspace learns of the conversation at once, so that Catervas's notices can go into it while it waits
        // for a place to wake, before its container ever starts.
        await this.tellWorkspace();
        return { id: session.id, title: null, createdAt: session.createdAt, lastActiveAt: session.createdAt, busy: false };
      }
      await this.wake("a new conversation");
      const record = this.record();
      // The conversation's id is made first, so that the runner can name it to Catervas's own connectors.
      const id = newId("ses");
      if (lent.model || (lent.connectors?.length ?? 0) > 0) await this.keepLent(id, lent);
      let opened: { sessionId: string; options?: HarnessOption[] };
      try {
        await this.deliverContext(id);
        opened = await this.link!.request("session.new", await this.opening(id));
      } catch (error) {
        throw new CatervasError(error instanceof RunnerRefused ? 502 : 503, `The harness could not open a conversation: ${(error as Error).message}`);
      }
      opened = { ...opened, options: await this.withLentModel(id, opened.sessionId, opened.options) };
      // A conversation opened with a job's own model leaves the choices shown for the agent as they were, so that the
      // agent does not seem to have been set to that model; the first ever conversation still teaches them.
      if (!this.lentOf(id)?.model || record.options.length === 0) await this.keepOptions(opened.options);
      const session: SessionRecord = { id, agentId: record.spec.id, harnessSessionId: opened.sessionId, title: null, epoch: record.epoch, createdAt: Date.now() };
      this.store.insertSession(session, record.spec.ownerId);
      return { id: session.id, title: null, createdAt: session.createdAt, lastActiveAt: session.createdAt, busy: false };
    });
  }

  /** A person's message. It is saved before anything else, then given to the agent, which is woken for it. */
  private async prompt(sessionId: string, text: string, author: Waiting["author"], turn?: string, uploads: string[] = []): Promise<void> {
    const agentId = this.agentId();
    if (!this.store.getSession(agentId, sessionId)) throw new CatervasError(404, "There is no conversation with that id.");
    this.kv(K.inbox, [
      ...this.inbox(),
      { id: newId("msg"), sessionId, text, author, at: Date.now(), turn: turn ?? newTurnId(), ...(uploads.length > 0 && { uploads }) } satisfies Waiting,
    ]);
    this.deliverSoon();
  }

  /**
   * Give a message to the agent's turn that is going in a conversation, as `manager.steer` does on a person's own
   * computer (owner, 5 December 2026). The turn stays one turn, so the conversation stays busy until the steered work
   * is over, and saved messages still wait for its end. When no turn is going, or it ended on the way, the message is
   * saved as an ordinary one and the answer says "sent". A harness that cannot steer is refused, and the dashboard
   * keeps the message waiting instead.
   */
  private async steer(sessionId: string, text: string, author: NonNullable<Waiting["author"]>): Promise<"steered" | "sent"> {
    const record = this.record();
    const stored = this.store.getSession(record.spec.id, sessionId);
    if (!stored) throw new CatervasError(404, "There is no conversation with that id.");
    // The runner the conversation runs in: its own container's, with a container for each conversation.
    const link = this.perConversation() ? (this.chatLinked(sessionId) ? this.linkFor(sessionId) : null) : this.box?.running === true ? this.link : null;
    if (!link || stored.epoch !== this.epochOf(sessionId) || !this.busy().includes(sessionId)) {
      await this.prompt(sessionId, text, author);
      return "sent";
    }
    if (this.get<boolean>(K.canSteer) !== true) {
      throw new CatervasError(409, `${record.spec.name}'s agent program cannot read a message in the middle of its work. The message waits until it has finished.`);
    }
    this.append(sessionId, { type: "message.author", personId: author.personId, name: author.name });
    let answer: { outcome?: string } | undefined;
    try {
      answer = (await link.request("session.steer", { sessionId: stored.harnessSessionId, text })) as { outcome?: string } | undefined;
    } catch (error) {
      // The program refused the message, such as Goose in the moment before it tells which turn is going.
      if (error instanceof RunnerRefused) throw new CatervasError(409, `The message did not reach ${record.spec.name}: ${(error as Error).message}`);
      throw error;
    }
    if (answer?.outcome === "injected") return "steered";
    if (answer?.outcome === "idle") {
      // The turn ended while the message was on its way, so nothing was sent: it starts the next reply instead.
      await this.prompt(sessionId, text, author);
      return "sent";
    }
    // "unsupported", or a runner from before steering, which answers nothing for a request it does not know.
    this.kv(K.canSteer, false);
    throw new CatervasError(409, `${record.spec.name}'s agent program cannot read a message in the middle of its work. The message waits until it has finished.`);
  }

  /**
   * Delete a conversation and everything said in it, as `manager.deleteSession` does on a person's own computer. A reply
   * still going in it is stopped first and a message still waiting for it is taken back (`cancel`). Its own container,
   * with a container for each conversation, stops and forgets its saves. What the harness says in it afterwards is
   * dropped, not kept without a conversation.
   */
  private async deleteSession(sessionId: string): Promise<void> {
    const agentId = this.agentId();
    const session = this.store.getSession(agentId, sessionId);
    if (!session) throw new CatervasError(404, "There is no conversation with that id.");
    await this.cancel(sessionId).catch(() => undefined);
    this.deletedHarnessIds.add(session.harnessSessionId);
    if (this.chats.has(sessionId) || this.chatState(sessionId)) {
      this.dropChatLink(sessionId);
      this.chats.delete(sessionId);
      await this.stopChatWaiting(sessionId).catch(() => undefined);
      await this.conversationBoxOf(agentId, sessionId)?.forget().catch(() => undefined);
      const { [sessionId]: _chat, ...chats } = this.get<Record<string, ChatState>>(K.chats) ?? {};
      this.kv(K.chats, chats);
    }
    // What a job lent the conversation, and the keys it sealed for it, go with it.
    if (this.lentOf(sessionId)) {
      for (const name of this.vault.names(`lent/${sessionId}/`)) this.vault.remove(name);
      const { [sessionId]: _lent, ...lent } = this.get<Record<string, unknown>>(K.lent) ?? {};
      this.kv(K.lent, lent);
    }
    this.kv(K.inbox, this.inbox().filter((each) => each.sessionId !== sessionId));
    this.kv(K.requests, this.requests().filter((each) => each.sessionId !== sessionId));
    this.store.deleteSession(agentId, sessionId);
    await this.tellWorkspace();
  }

  private async cancel(sessionId: string): Promise<void> {
    const session = this.store.getSession(this.agentId(), sessionId);
    if (!session) throw new CatervasError(404, "There is no conversation with that id.");
    // A message still waiting for the agent to wake is taken back.
    this.kv(K.inbox, this.inbox().filter((each) => each.sessionId !== sessionId));
    await this.stopWaitingIfNothingWaits();
    // A conversation's own container that waited only for this message leaves the lists of those waiting.
    await this.stopChatWaitingIfNothingWaits(sessionId);
    // The runner the conversation runs in: its own container's, with a container for each conversation.
    const up = () => (this.perConversation() ? this.chatLinked(sessionId) : Boolean(this.link && this.box?.running));
    if (up() && session.epoch === this.epochOf(sessionId)) await this.linkFor(sessionId)!.request("session.cancel", { sessionId: session.harnessSessionId }).catch(() => undefined);
    // No container to stop it: the reply is ended in the record, so that the conversation takes messages again.
    else if (this.busy().includes(sessionId)) {
      const end = async () => {
        if (this.busy().includes(sessionId) && !up()) this.append(sessionId, { type: "turn.end", reason: "cancelled" });
      };
      // After the conversation's own work queued before, such as a waking, with a container for each conversation.
      await (this.perConversation() ? this.chatSerial(sessionId, end) : this.serial(end));
    }
  }

  /**
   * Give the saved messages to the agent soon, after the work queued before. With a container for each conversation,
   * each conversation with a saved message gets them in its own queue (`deliverChat`), so that a slow start in one
   * conversation does not hold up another's message. Otherwise in the agent's queue (`deliver`).
   */
  private deliverSoon(): void {
    if (!this.perConversation()) {
      this.ctx.waitUntil(this.serial(() => this.deliver()).catch(() => undefined));
      return;
    }
    for (const sessionId of new Set(this.inbox().map((each) => each.sessionId))) {
      this.ctx.waitUntil(this.chatSerial(sessionId, () => this.deliverChat(sessionId)).catch(() => undefined));
    }
  }

  /**
   * Give the agent every message saved for it, waking it first. A message that cannot be given is said so in the chat.
   * The harness takes one message at a time in a conversation, so a message for a conversation in the middle of a
   * reply stays saved, and is given when that reply ends: two people, or two browsers, may write at the same moment.
   * With a container for each conversation, each conversation's messages go in its own queue instead (`deliverSoon`).
   */
  private async deliver(): Promise<void> {
    if (this.perConversation()) {
      this.deliverSoon();
      return;
    }
    this.endTurnsOfGoneBox();
    for (;;) {
      const busy = new Set(this.busy());
      const next = this.inbox().find((each) => !busy.has(each.sessionId));
      if (!next) return;
      try {
        const began = Date.now();
        const agentId = this.agentId();
        await this.wake("a message", true);
        // On a person's subscription, a message waits, kept, until that person has signed the agent in again.
        const mine = this.subscription();
        if (mine && !(await this.signedIn())) {
          if (!this.get<boolean>(K.heldForSignIn)) {
            this.kv(K.heldForSignIn, true);
            this.append(next.sessionId, { type: "error", message: SUBSCRIPTION_WORDS.signInAgain(this.record().spec.name, mine.name) });
          }
          return;
        }
        const stored = this.store.getSession(agentId, next.sessionId);
        if (stored) await this.giveMessage(stored, next, began);
      } catch (error) {
        // Too many agents are awake for a cap: every message stays saved, each conversation is told once that the
        // agent waits, and the agent wakes by itself when a place frees (`tryWaiting`).
        if (waitsToWake(error)) {
          this.tellWaiting((error as Error).message);
          return;
        }
        // The harness is still busy with the message before. If that reply is still going, its end gives this one;
        // if its end was recorded a moment before the harness let go of it, this one is tried again shortly.
        if (STILL_WORKING.test((error as Error).message)) {
          if (this.busy().includes(next.sessionId)) return;
          if (++this.stillWorkingTries <= 20) {
            this.ctx.waitUntil(new Promise((resolve) => setTimeout(resolve, 500)).then(() => this.serial(() => this.deliver())).catch(() => undefined));
            return;
          }
        }
        this.stillWorkingTries = 0;
        this.append(next.sessionId, { type: "error", message: `Your message could not be given to the agent: ${(error as Error).message}` });
      }
      this.stillWorkingTries = 0;
      this.kv(K.inbox, this.inbox().filter((each) => each.id !== next.id));
      this.kv(K.lastMessage, Date.now());
    }
  }

  /**
   * Give one conversation the messages saved for it, in order, waking its own container first, as `deliver` does for
   * the agent's own. Runs in the conversation's queue (`chatSerial`), never in the agent's, so another conversation's
   * slow start does not hold it up. A conversation in the middle of a reply, or whose container waits for a place,
   * keeps its messages: the reply's end, or the place, gives them.
   */
  private async deliverChat(sessionId: string): Promise<void> {
    for (;;) {
      if (this.busy().includes(sessionId) || this.chatWait(sessionId)) return;
      const next = this.inbox().find((each) => each.sessionId === sessionId);
      if (!next) return;
      try {
        const began = Date.now();
        const stored = this.store.getSession(this.agentId(), sessionId);
        if (stored) {
          await this.wakeChat(sessionId, "a message", true);
          await this.giveMessage(stored, next, began);
        }
      } catch (error) {
        // A cap is full: the message stays saved, the conversation is told once, and it wakes when a place frees.
        if (waitsToWake(error)) {
          if (this.chatWait(sessionId)) this.tellChatWaiting(sessionId, (error as Error).message);
          return;
        }
        // The harness is still busy with the message before, as in `deliver`.
        if (STILL_WORKING.test((error as Error).message)) {
          if (this.busy().includes(sessionId)) return;
          const tries = (this.chatStillWorking.get(sessionId) ?? 0) + 1;
          this.chatStillWorking.set(sessionId, tries);
          if (tries <= 20) {
            this.ctx.waitUntil(new Promise((resolve) => setTimeout(resolve, 500)).then(() => this.chatSerial(sessionId, () => this.deliverChat(sessionId))).catch(() => undefined));
            return;
          }
        }
        this.chatStillWorking.delete(sessionId);
        this.append(sessionId, { type: "error", message: `Your message could not be given to the agent: ${(error as Error).message}` });
      }
      this.chatStillWorking.delete(sessionId);
      this.kv(K.inbox, this.inbox().filter((each) => each.id !== next.id));
      this.kv(K.lastMessage, Date.now());
      this.keepChatLooks(sessionId, { lastMessage: Date.now() });
    }
  }

  /** Give one saved message to the runner its conversation runs in, which is awake: picked up again first, where needed. */
  private async giveMessage(stored: SessionRecord, next: Waiting, began: number): Promise<void> {
    const agentId = this.agentId();
    const session = await this.resume(stored);
    await this.giveTurn(next.sessionId, next.turn ?? newTurnId(), { wokeMs: Date.now() - began, waitedMs: Date.now() - next.at, why: next.author ? "person" : "catervas" });
    if (next.author) this.append(next.sessionId, { type: "message.author", personId: next.author.personId, name: next.author.name });
    // Files the person attached go into the project folder now that the container is awake, and the message
    // says where they are, as on a person's own computer.
    const typed = next.uploads && next.uploads.length > 0 ? await this.withAttachments(next.sessionId, next.text, next.uploads) : next.text;
    const text = await this.withWorkspaceNote(next.sessionId, typed);
    await this.linkFor(next.sessionId)!.request("session.prompt", { sessionId: session.harnessSessionId, text });
    if (this.store.getSession(agentId, next.sessionId)?.title === null && next.author) this.store.setSessionTitle(agentId, next.sessionId, shortTitle(next.text));
  }

  /** Tell each conversation with a message saved for it, once, that the agent waits for a place to wake. */
  private tellWaiting(message: string): void {
    const told = new Set(this.get<string[]>(K.waitLines) ?? []);
    for (const sessionId of new Set(this.inbox().map((each) => each.sessionId))) {
      if (told.has(sessionId)) continue;
      this.append(sessionId, { type: "error", message });
      told.add(sessionId);
    }
    this.kv(K.waitLines, [...told]);
  }

  /**
   * The agent waits for a place to wake, and a place may be free: told so by a count, or at its own next try. It
   * wakes, and gives the messages saved for it. Still refused, it waits on. After `waitLimitMs` it gives up.
   */
  private async tryWaiting(): Promise<void> {
    const wants = this.get<WantsWake>(K.wantsWake);
    if (!this.agentIdOrNull()) return;
    if (!wants) {
      // Told of a place it does not want: it leaves the lists, and the next agents are told in its stead.
      await this.workspace()?.stopWaiting(this.agentId()).catch(() => undefined);
      return;
    }
    if (this.box?.running && this.link && !this.link.isClosed) {
      this.kv(K.wantsWake, null);
      return;
    }
    if (Date.now() - wants.since >= (this.made.timings.waitLimitMs ?? WAIT_LIMIT_MS)) return this.giveUpWaiting();
    if (await this.stopWaitingIfNothingWaits()) return;
    try {
      await this.wake("a place freed", true);
    } catch (error) {
      if (waitsToWake(error)) return;
      // Refused for another reason, or the waking failed: the saved messages are given, or said not to be, below.
      this.kv(K.wantsWake, null);
      this.kv(K.waitLines, null);
      await this.workspace()?.stopWaiting(this.agentId()).catch(() => undefined);
    }
    if (this.inbox().length > 0) await this.deliver();
  }

  /**
   * Nothing waits for the agent any more: no message is saved for it and Catervas does not want it awake. It stops
   * waiting, and the next agent on each list is told of the place in its stead. True when it stopped.
   */
  private async stopWaitingIfNothingWaits(): Promise<boolean> {
    const wants = this.get<WantsWake>(K.wantsWake);
    if (!wants || wants.catervas || this.inbox().length > 0) return false;
    this.kv(K.wantsWake, null);
    this.kv(K.waitLines, null);
    await this.workspace()?.stopWaiting(this.agentId()).catch(() => undefined);
    return true;
  }

  /** The agent waited for a place for as long as it may. Each message saved for it is said not to be given. */
  private async giveUpWaiting(): Promise<void> {
    const hours = Math.round((this.made.timings.waitLimitMs ?? WAIT_LIMIT_MS) / 3_600_000);
    const sessions = new Set(this.inbox().map((each) => each.sessionId));
    for (const sessionId of sessions) {
      this.append(sessionId, { type: "error", message: `Your message could not be given to the agent: no place freed for it to wake within ${hours === 1 ? "an hour" : `${hours} hours`}. Send it again.` });
    }
    this.kv(K.inbox, []);
    this.kv(K.wantsWake, null);
    this.kv(K.waitLines, null);
    await this.workspace()?.stopWaiting(this.agentId()).catch(() => undefined);
  }

  /** A conversation from an earlier run of the container is picked up again by the harness, where it can. */
  private async resume(session: SessionRecord): Promise<SessionRecord> {
    const record = this.record();
    const epoch = this.epochOf(session.id);
    const link = this.linkFor(session.id);
    if (session.epoch === epoch) return session;
    // A conversation in which nothing was said yet was never kept by the harness, so there is nothing to pick up:
    // Claude Code answers "Resource not found". It is opened afresh in the harness, under the same id. With a
    // container for each conversation, every new conversation is opened this way, so it needs no picking up.
    const said = this.store.recentEventsOfType(record.spec.id, "turn.start", 2_000).some((each) => each.sessionId === session.id);
    const moved = this.get<number>(K.movedToCato);
    if (said && moved !== undefined && session.createdAt < moved) throw new CatervasError(409, MOVED_TO_CATO_WORDS);
    if (!this.get<boolean>(K.canResume) && (said || !this.perConversation())) {
      throw new CatervasError(409, "This conversation ended when the agent went to sleep, and its harness cannot pick it up again. Start a new one.");
    }
    if (!said) {
      await this.deliverContext(session.id);
      let opened = (await link!.request("session.new", await this.opening(session.id))) as { sessionId: string; options?: HarnessOption[] };
      // A job's own model, chosen here as `newSession` chooses it where the conversation opens at once.
      if (this.perConversation()) opened = { ...opened, options: await this.withLentModel(session.id, opened.sessionId, opened.options) };
      if (!this.lentOf(session.id)?.model) await this.keepOptions(opened.options);
      this.store.setSessionHarness(record.spec.id, session.id, opened.sessionId, epoch);
      return { ...session, harnessSessionId: opened.sessionId, epoch };
    }
    try {
      const loaded = (await link!.request("session.load", { sessionId: session.harnessSessionId, ...(await this.opening(session.id)) }, 120_000)) as { options?: HarnessOption[] } | null;
      if (!this.lentOf(session.id)?.model) await this.keepOptions(loaded?.options);
    } catch (error) {
      throw new CatervasError(error instanceof RunnerRefused ? 409 : 502, `This conversation could not be picked up again: ${(error as Error).message}`);
    }
    this.store.setSessionEpoch(record.spec.id, session.id, epoch);
    return { ...session, epoch };
  }

  // ---- Approvals --------------------------------------------------------

  /**
   * A person answers an approval request. While the runner that asked is still there, the answer goes to it.
   * After the container slept, the answer is written down with the request's fingerprint, the request is closed,
   * and the agent is woken and told to carry on; when it asks again for exactly the same thing, it is given this
   * answer once.
   */
  private async answer(requestId: string, optionId: string | null, by: { personId: string; name: string }): Promise<void> {
    const open = this.requests().find((each) => each.id === requestId);
    if (!open) throw new CatervasError(404, "That request has been answered already, or there is no such request.");
    const option = optionId === null ? null : (open.options.find((each) => each.id === optionId) ?? null);
    if (optionId !== null && !option) throw new CatervasError(400, "That is not one of the request's choices.");
    this.append(open.sessionId, { type: "permission.answered", id: open.id, personId: by.personId, name: by.name, choice: optionId });
    if (open.own) {
      // Catervas's own question: the workspace's object acts on the answer, whether or not the agent is awake.
      this.kv(K.requests, this.requests().filter((each) => each.id !== open.id));
      this.append(open.sessionId, { type: "permission.resolved", id: open.id, choice: optionId });
      // A question about a connector tool call is waited for here, by the call itself.
      if (open.id.startsWith(GATE_QUESTION)) {
        const waiting = this.gateWaits.get(open.id);
        this.gateWaits.delete(open.id);
        if (waiting) waiting(optionId);
        else this.note("error", { message: "That question was no longer waiting, so the answer changed nothing. Ask the agent again if it is still needed." }, open.sessionId);
        await this.tellWorkspace();
        return;
      }
      const told = await this.workspace()?.questionAnswered(this.agentId(), open.id, optionId).catch(() => ({ known: false }));
      if (!told?.known) this.note("error", { message: "That question was no longer waiting, so the answer changed nothing. Ask the agent again if it is still needed." }, open.sessionId);
      await this.tellWorkspace();
      return;
    }
    const link = open.sessionId === null ? this.link : this.linkFor(open.sessionId);
    if (link && !link.isClosed && open.epoch === this.epochOf(open.sessionId)) {
      await link.request("permission.resolve", { id: this.runnerRequestId(open.sessionId, open.id), optionId });
      return;
    }
    const allowed = option !== null && option.kind.startsWith("allow");
    // With a container for each conversation, several may sleep with a request open, so each keeps its own answer.
    if (open.sessionId !== null && this.perConversation()) this.keepChatGrant(open.sessionId, allowed ? open.fingerprint : null);
    else this.kv(K.grant, allowed ? { fingerprint: open.fingerprint, sessionId: open.sessionId } : null);
    this.append(open.sessionId, { type: "permission.resolved", id: open.id, choice: optionId });
    if (open.sessionId === null) return;
    const words = allowed
      ? `While you were waiting, the person allowed what you asked for (${open.tool}). Carry on with what you were doing, and ask for it again in the same way.`
      : `While you were waiting, the person refused what you asked for (${open.tool}). Carry on without it.`;
    this.kv(K.inbox, [...this.inbox(), { id: newId("msg"), sessionId: open.sessionId, text: words, author: null, at: Date.now() } satisfies Waiting]);
    this.deliverSoon();
  }

  private async onRequest(stored: StoredEvent, event: Extract<AgentEvent, { type: "permission.request" }>): Promise<void> {
    // A question Catervas itself put is kept as it was put, and answered to the workspace's object.
    if (this.requests().some((each) => each.id === event.id && each.own)) return;
    const agentId = this.agentId();
    const perChat = stored.sessionId !== null && this.perConversation();
    // The id the runner that asked knows the request by.
    const asked = this.runnerRequestId(stored.sessionId, event.id);
    // What exactly the tool was given: the call's input, and what the harness said of the call before asking.
    // Claude Code opens a call with an empty input and gives the file and its new text in later updates, so the
    // updates count too, and so does the title shown, which names the file or the command.
    const given: unknown[] = [];
    // The name of the tool call this request is about, as the call gave it: Goose 1.62.0 gives a connector's tool only
    // there and in the request's words, as a title such as "catervas-jobs: finish step", and no toolName.
    let calledName: string | undefined;
    if (event.toolCallId) {
      // A harness's call ids may start again with each container, so only the newest call of that id counts.
      // With a container for each conversation, each harness numbers its calls apart, so only the asking conversation's count.
      const mine = (each: StoredEvent) => !perChat || each.sessionId === stored.sessionId;
      const call = this.store.recentEventsOfType(agentId, "tool.call", 200).find((each) => each.event.type === "tool.call" && each.event.id === event.toolCallId && each.seq < stored.seq && mine(each));
      if (call?.event.type === "tool.call") {
        calledName = call.event.name;
        given.push(call.event.input ?? null);
        for (const update of this.store.recentEventsOfType(agentId, "tool.update", 400).reverse()) {
          if (update.event.type === "tool.update" && update.event.id === event.toolCallId && update.seq > call.seq && update.seq < stored.seq && mine(update)) given.push(update.event.name ?? null, update.event.output ?? null);
        }
      }
    }
    // The goal's tools, and the report of a job's step, are allowed by Catervas itself, once, as on the daemon: they
    // change no file and run no command, and every report on the goal or step of a job would otherwise wait for a
    // person. Only the tool's own name counts, never the words shown, which for a command are the command itself.
    // So are the one tool of Catervas's judge and of its evaluator, which refuse any call but their own run's.
    const ownTool =
      isGoalTool(event.toolName) ||
      isFinishStep(event.toolName, calledName) ||
      toolNamesOf(event.toolName, calledName).some((name) => /^(?:mcp__)?catervas-workspace(?:__|[.:/])(?:judge_change|mark_acceptance_check)$/.test(name));
    const harmless = event.toolKind === undefined || !["execute", "edit", "delete", "move"].includes(event.toolKind);
    const once = event.options.find((option) => option.kind === "allow_once");
    // The runner that asked: the conversation's own, with a container for each conversation.
    const link = stored.sessionId === null ? this.link : this.linkFor(stored.sessionId);
    if (ownTool && harmless && once && link && this.get<string | null>(K.groupId)) {
      await link.request("permission.resolve", { id: asked, optionId: once.id }).catch(() => undefined);
      return;
    }
    // A harness set to ask does so before it uses a connector's tool. Catervas checks that same call against the
    // person's levels of access, and asks there when the level says Ask, so the harness's own question is answered
    // yes here, once, and the person is asked at most once. Only the tool's own name counts, and only for a
    // connector this agent has: each of them reaches the agent program through Catervas's check.
    const connectorTool = typeof event.toolName === "string" ? /^mcp__([a-z0-9-]+)__([A-Za-z0-9_.-]+)$/.exec(event.toolName) : null;
    if (connectorTool && once && link && this.connections.list().some((each) => each.name === connectorTool[1]) && !(await this.goesDirect(connectorTool[1]!))) {
      await link.request("permission.resolve", { id: asked, optionId: once.id }).catch(() => undefined);
      return;
    }
    const print = await fingerprint(`${event.toolName ?? ""}\n${event.tool}`, given);
    // The answer given while this conversation's own container slept: used once, and only for exactly the same request.
    const kept = perChat ? this.chatGrant(stored.sessionId!) : null;
    if (kept !== null) {
      this.keepChatGrant(stored.sessionId!, null);
      const allow = event.options.find((option) => option.kind === "allow_once") ?? event.options.find((option) => option.kind === "allow_always");
      if (kept === print && allow && link) {
        this.note("raw", { harness: "catervas", payload: { kind: "approval-reused", tool: event.tool } }, stored.sessionId);
        await link.request("permission.resolve", { id: asked, optionId: allow.id }).catch(() => undefined);
        return;
      }
    }
    const grant = perChat ? null : this.get<{ fingerprint: string; sessionId: string | null } | null>(K.grant);
    if (grant) {
      // An answer given while the agent slept is used once, and only for exactly the same request.
      this.kv(K.grant, null);
      const allow = event.options.find((option) => option.kind === "allow_once") ?? event.options.find((option) => option.kind === "allow_always");
      if (grant.fingerprint === print && grant.sessionId === stored.sessionId && allow && link) {
        this.note("raw", { harness: "catervas", payload: { kind: "approval-reused", tool: event.tool } }, stored.sessionId);
        await link.request("permission.resolve", { id: event.id, optionId: allow.id }).catch(() => undefined);
        return;
      }
    }
    const open: OpenRequest = {
      id: event.id,
      sessionId: stored.sessionId,
      tool: event.tool,
      toolName: event.toolName ?? null,
      toolKind: event.toolKind ?? null,
      options: event.options,
      fingerprint: print,
      epoch: this.epochOf(stored.sessionId),
      at: stored.ts,
      askedOf: this.askedOf(stored.sessionId),
    };
    // A request a conversation's new runner asks again under the same id of its own takes the place of the old one,
    // as the same id does for the agent's own container.
    const replaced = (each: OpenRequest) =>
      each.id === open.id || (perChat && !each.own && each.sessionId === stored.sessionId && this.runnerRequestId(each.sessionId, each.id) === asked);
    this.kv(K.requests, [...this.requests().filter((each) => !replaced(each)), open]);
    await this.tellWorkspace();
  }

  // ---- Events from the runner -------------------------------------------

  /** Keep one event from the runner under Catervas's own conversation id, numbered for the agent as a whole. */
  private ingest(raw: StoredEvent): void {
    // Who answered an approval is written only by Catervas, from a person's answer through the Worker. The runner
    // never sends it, so one that comes from the container was made up there, to show a person's approval that was
    // never given, and is not kept (gap 4 of the cloud audit).
    if (raw.event.type === "permission.answered") {
      this.link?.ack(raw.seq);
      this.note("raw", { harness: "catervas", payload: { kind: "made-up-answer-refused", id: raw.event.id } });
      return;
    }
    // A late event of a deleted conversation has no conversation to go to.
    if (raw.sessionId !== null && this.deletedHarnessIds.has(raw.sessionId)) {
      this.link?.ack(raw.seq);
      return;
    }
    const record = this.record();
    let sessionId: string | null = null;
    if (raw.sessionId !== null) sessionId = this.store.findSessionByHarnessId(record.spec.id, record.epoch, raw.sessionId)?.id ?? null;
    const stored: StoredEvent = { ...raw, seq: raw.seq + this.store.seqOffset(record.spec.id), sessionId };
    if (!this.store.insertEvent(record.spec.id, stored)) return;
    this.link?.ack(raw.seq);
    this.after(stored);
  }

  /**
   * The commands the harness last listed, such as /compact or /model, which the message box offers after a "/". Unlike
   * on a person's own computer, the list stays while the agent sleeps, because a message wakes it and the commands
   * then work as before. An agent's harness never changes, so a list from an earlier container still holds. Until
   * 2026-12-09 the view always said there were none, so "/" offered nothing in the cloud.
   */
  private commands(agentId: string): SlashCommand[] {
    const last = this.store.recentEventsOfType(agentId, "commands.update", 1)[0]?.event;
    return last?.type === "commands.update" ? last.commands : [];
  }

  /** Add an event of Catervas's own making to the record, ahead of the runner's own numbers. */
  private append(sessionId: string | null, event: AgentEvent): void {
    const agentId = this.agentId();
    const stored: StoredEvent = { seq: this.store.maxSeq(agentId) + 1, sessionId, ts: Date.now(), event };
    this.store.setSeqOffset(agentId, this.store.seqOffset(agentId) + 1);
    if (this.store.insertEvent(agentId, stored)) this.after(stored);
  }

  private note(type: "error" | "raw", body: Record<string, unknown>, sessionId: string | null = null): void {
    try {
      this.append(sessionId, type === "error" ? { type: "error", message: String(body.message) } : ({ type: "raw", harness: String(body.harness ?? "catervas"), payload: body.payload } as AgentEvent));
    } catch {
      // An agent not made yet has no record to write in.
    }
  }

  /** What follows an event kept: approvals, the notices, saving the home folder at the end of a reply. */
  private after(stored: StoredEvent): void {
    const { event } = stored;
    this.forward(stored);
    this.kv(K.lastEvent, stored.ts);
    this.kv(K.idleSince, null);
    if (event.type === "permission.request") this.ctx.waitUntil(this.onRequest(stored, event));
    // The harness listed the commands it understands, so the message box offers them from now on.
    if (event.type === "commands.update") this.ctx.waitUntil(this.tellWorkspace());
    // The harness changed an option by itself, such as the effort levels on offer after a model change.
    if (event.type === "options.update" && stored.sessionId !== null) this.ctx.waitUntil(this.keepOptions(event.options as HarnessOption[]));
    if (event.type === "permission.resolved") {
      this.kv(K.requests, this.requests().filter((each) => each.id !== event.id));
      this.ctx.waitUntil(this.tellWorkspace());
    }
    const news = turnNews(stored);
    const groupId = this.get<string | null>(K.groupId);
    // A job's run also reads a reply's error line, to tell a refused model call from a reply that was cut short.
    if (event.type === "error" && groupId) this.ctx.waitUntil(this.workspace()!.jobNews(this.agentId(), stored).catch(() => undefined));
    if (news && groupId) this.ctx.waitUntil(this.workspace()!.agentTurnNews(this.agentId(), news).catch(() => undefined));
    // What the agent did goes in its workspace's record of its agents' actions (card kcard_d62c7a2659).
    const did = groupId ? this.activityNotes.read(stored) : null;
    if (did) this.ctx.waitUntil(this.tellActivity(did, stored.sessionId).catch(() => undefined));
    // New steps in a conversation: if it is a card's, an open card shows them (card kcard_0ca36d0a96).
    if (event.type === "plan.update" && stored.sessionId !== null && groupId) {
      this.ctx.waitUntil(this.workspace()!.agentStepsChanged(this.agentId(), stored.sessionId).catch(() => undefined));
    }
    // A tool call still waiting for the person when its reply ends was given up: it is never passed on.
    if (event.type === "turn.end") this.withdrawGateQuestions(stored.sessionId);
    if (event.type === "turn.start" || event.type === "turn.end") {
      const turns = this.get<Record<string, string>>(K.turns) ?? {};
      const turn = stored.sessionId ? turns[stored.sessionId] : undefined;
      trace("agent", event.type, { turn: turn ?? null, agent: this.agentId(), session: stored.sessionId, ...(event.type === "turn.end" && { reason: event.reason }) });
      if (event.type === "turn.end" && stored.sessionId && turn) {
        const { [stored.sessionId]: _ended, ...left } = turns;
        this.kv(K.turns, left);
      }
      const told = this.tellWorkspace();
      this.ctx.waitUntil(told);
      // A job's run sends its next step when the reply to the last one has ended. It is told after the workspace
      // has the agent's new state, because it reads from that state whether the agent is still busy in the run's
      // conversation: told first, it held the next step back for a reply that had already ended, and the run waited
      // for good (found with a loop's second step, 27 November 2026).
      if (groupId) this.ctx.waitUntil(told.catch(() => undefined).then(() => this.workspace()!.jobNews(this.agentId(), stored)).catch(() => undefined));
    }
    // A message that waited for this reply to end is given now.
    if (event.type === "turn.end" && this.inbox().length > 0) this.deliverSoon();
    if (event.type === "turn.end" && this.box?.running) {
      // The home folder holds the harness's own history and memory; it is small, and saved after every reply.
      this.ctx.waitUntil(this.serial(() => this.save("home")).catch(() => undefined));
    } else if (event.type === "turn.end" && stored.sessionId && this.perConversation() && this.chatLinked(stored.sessionId)) {
      // In a conversation's own container, into that conversation's own saves, in its own queue, as its sleep is.
      const sessionId = stored.sessionId;
      this.ctx.waitUntil(this.chatSerial(sessionId, () => this.save("home", false, undefined, sessionId)).catch(() => undefined));
    }
  }

  // ---- Waking and sleeping ----------------------------------------------

  /**
   * Wake the agent: ask whether its container may wake, start it at its size, from a snapshot taken on the same
   * image or else from the shared image with its saves brought back, start the runner, and connect to it.
   */
  private async wake(why: string, wait = false): Promise<void> {
    if (this.box?.running && this.link && !this.link.isClosed) return;
    if (!this.box) throw new CatervasError(503, "Agents cannot be woken here: this deployment gives them no containers.");
    if (this.box.running) {
      // The container runs, but the link to its runner was lost.
      await this.reach();
      this.watch();
      return;
    }
    // Before anything about its start is chosen, such as where its calls go, an agent made on Claude Code becomes Cato.
    // A container that still runs Claude Code keeps it until it sleeps.
    this.moveToCato();
    const record = this.record();
    const agentId = record.spec.id;
    // A new container runs no reply yet, so a reply the record still holds as going belongs to one that is gone,
    // as when a terminal woke the agent after its container stopped where nobody saw it (production, 9 December 2026).
    this.endTurnsOfGoneBox();
    const started = Date.now();
    const verdict = (await this.workspace()?.mayWake(agentId)) ?? (await this.made.limits.check({ kind: "container.wake", agentId, groupId: "", running: 0 }));
    if (!verdict.allowed) {
      // Refused only because as many agents are awake as a cap allows: what wanted the agent awake waits, and the
      // agent wakes when the count that refused it tells it a place is free, or when it next tries by itself.
      if (verdict.full && wait) {
        const before = this.get<WantsWake>(K.wantsWake);
        // Its own next try ("a place freed") keeps the reason it had: only a notice or a job's run is Catervas's own.
        const forCatervas = why !== "a message" && why !== "a place freed";
        this.kv(K.wantsWake, { since: before?.since ?? Date.now(), catervas: (before?.catervas ?? false) || forCatervas } satisfies WantsWake);
        this.arm(Date.now() + (this.made.timings.waitRetryMs ?? WAIT_RETRY_MS));
        throw new CatervasError(WAITS_TO_WAKE, wakeRefusal(verdict.reason, why, true, true));
      }
      // Nothing waits for this waking, as for a pressed Wake up, so the agent leaves the list the refusal put it on,
      // unless something else waits for it already. Otherwise it would hold a place in the list it never takes.
      if (verdict.full && !this.get<WantsWake>(K.wantsWake)) await this.workspace()?.stopWaiting(agentId).catch(() => undefined);
      throw new CatervasError(403, wakeRefusal(verdict.reason, why, verdict.full !== undefined));
    }
    this.store.setState(agentId, "starting");
    try {
      const snapshot = this.made.snapshots ? this.get<{ id: string; image: string } | null>(K.snapshot) : null;
      // A snapshot brings back the image it was taken on, so after a release of the image the agent wakes from
      // its saves instead, onto the new image.
      const fromSnapshot = snapshot && snapshot.image === this.made.imageVersion ? snapshot : null;
      // A snapshot is the disk as it was at one sleep, so it is used for the waking after that sleep only. Saved
      // later, as by a timed save before a death, the files in R2 are newer.
      this.kv(K.snapshot, null);
      this.kv(K.destroying, false);
      // A new container counts its programs that ran out of memory from nought.
      this.kv(K.oomSeen, 0);
      this.kv(K.workOomSeen, 0);
      // A sign-in to Claude lives only in the container, so a new container starts signed out.
      this.kv(K.claudeSignIn, null);
      // A new key for each start, so that nothing but this object can command the program that holds the container,
      // not even another agent's container that could reach its port.
      const boxKey = newBoxKey();
      this.kv(K.boxKey, boxKey);
      this.box.useKey(boxKey);
      await this.box.start({
        size: this.size(),
        // The image's version is given at start, because Cloudflare builds an image with no settings of its own.
        env: { ...(await this.startEnv(record.spec)), CATERVAS_AGENT: agentId, CATERVAS_IMAGE: this.made.imageVersion, [BOX_KEY_ENV]: boxKey },
        labels: { "catervas-agent": agentId },
        snapshot: fromSnapshot,
        internet: !(await this.internet()).locked,
      });
      await this.handOutbound();
      await this.driver!.boot({ size: this.size(), env: {}, labels: {} });
      let restored: string[] = [];
      if (!fromSnapshot) {
        restored = await new AgentSaves(this.env.FILES, agentId).toRestore();
        if (restored.length > 0) await this.boxCall("/restore", { names: restored });
      }
      await this.launch();
      await this.reach();
      this.watch();
      this.kv(K.awakeSince, Date.now());
      this.kv(K.unanswered, null);
      this.kv(K.memoryFull, null);
      this.kv(K.startedOn, fromSnapshot ? fromSnapshot.image : this.made.imageVersion);
      this.kv(K.projectSaved, this.get<number>(K.projectSaved) ?? Date.now());
      this.store.setState(agentId, "running");
      this.note("raw", { harness: "catervas", payload: { kind: "woke", why, ms: Date.now() - started, from: fromSnapshot ? "snapshot" : restored.length > 0 ? "saves" : "empty", size: this.size() } });
      this.arm(Date.now() + this.made.timings.lookMs);
      await this.tellWorkspace();
      // It waited for a place: what else waited with it, notices and job runs, goes now.
      if (this.get<WantsWake>(K.wantsWake)) {
        this.kv(K.wantsWake, null);
        this.kv(K.waitLines, null);
        const stub = this.workspace();
        if (stub) this.ctx.waitUntil(stub.agentWokeAfterWaiting(agentId).catch(() => undefined));
      }
    } catch (error) {
      this.link?.close();
      this.link = null;
      this.kv(K.destroying, true);
      await this.box.destroy().catch(() => undefined);
      await this.workspace()?.containerSlept(agentId).catch(() => undefined);
      this.store.setState(agentId, "error", (error as Error).message);
      await this.tellWorkspace();
      throw error instanceof CatervasError ? error : new CatervasError(502, `The agent could not be woken: ${(error as Error).message}`);
    }
  }

  /**
   * Hand some of the container's outgoing calls to code outside it: its saves to the files code, and, where the
   * deployment has the proxy, the model provider, GitHub and Catervas's own tools to the proxy, which adds each
   * key there. A locked agent's container has no internet, but for these and the addresses an Owner let it reach.
   * Then whatever else the deployment hands out.
   */
  private async handOutbound(): Promise<void> {
    const agentId = this.agentId();
    const groupId = this.get<string | null>(K.groupId) ?? null;
    await applyOutbound(this.ctx.container, this.exports(), await this.outboundRoutes());
    await this.made.outbound({ agentId, groupId });
  }

  /**
   * The hand-overs of a container's outgoing calls, as data, so that a conversation's own container is given the
   * same ones by its object (`conversation-box.ts`). Saves go first, to the files code; then, where the deployment
   * has the proxy, the model provider, GitHub, OpenRouter, Catervas's own tools, each connector program's service, and
   * the addresses an Owner let a locked agent reach.
   */
  private async outboundRoutes(): Promise<OutboundRoute[]> {
    const exports = this.exports();
    const agentId = this.agentId();
    const groupId = this.get<string | null>(K.groupId) ?? null;
    const routes: OutboundRoute[] = [];
    if (exports?.AgentFiles) routes.push({ host: "files.internal", scheme: "http", to: { entry: "AgentFiles", props: { agentId } } });
    if (exports?.AgentProxy) {
      const to = (route: ProxyProps["to"], secret?: string): OutboundRoute["to"] => ({ entry: "AgentProxy", props: { agentId, groupId, to: route, ...(secret && { secret }) } satisfies ProxyProps });
      // An agent on a person's own Claude subscription calls Anthropic straight from its container: Catervas does
      // not see, add or pass on that sign-in.
      if (!this.subscription()) for (const host of PROXIED.model) routes.push({ host, scheme: "https", to: to("model") });
      for (const host of PROXIED.github) routes.push({ host, scheme: "https", to: to("github") });
      // A person's OpenRouter account: its key goes in on the way out, as a connector program's does.
      if (this.openRouter()) routes.push({ host: OPENROUTER_HOST, scheme: "https", to: to("keyed", OPENROUTER_SECRET) });
      // The workspace's Model center: an OpenRouter key, or a shared ChatGPT plan, put in on the way out. An agent
      // signed in to ChatGPT on its own calls OpenAI straight from its container, as before.
      else routes.push({ host: OPENROUTER_HOST, scheme: "https", to: to("openrouter") });
      if (!this.chatgpt()) routes.push({ host: CHATGPT_HOST, scheme: "https", to: to("chatgpt") });
      routes.push({ host: TOOLS_HOST, scheme: "http", to: to("tools") });
      // A connector program's service: its stand-in key is swapped for the real one on the way out.
      for (const { host, secret } of this.connections.keyed()) routes.push({ host, scheme: "https", to: to("keyed", secret) });
      const internet = await this.internet();
      if (internet.locked) for (const host of internet.allow) routes.push({ host, scheme: "https", to: to("open") });
    }
    return routes;
  }

  private exports() {
    return (this.ctx as unknown as { exports?: Record<string, ((options: { props: unknown }) => Fetcher) | undefined> }).exports;
  }

  /**
   * How this agent's harness runs in the container: Goose for an agent on Goose, otherwise the pieces' own harness.
   * Every agent runs Goose since the cloud holds Cato agents only (`moveToCato`); tests plug in a stand-in.
   */
  private harness(): CloudHarness & { instructionsFile: string } {
    const harness = this.record().spec.harness.id === GOOSE_IN_BOX.id ? GOOSE_IN_BOX : this.made.harness;
    return { ...harness, instructionsFile: harness.instructionsFile ?? "~/.claude/CLAUDE.md" };
  }

  /** Whether this deployment has the proxy, which adds keys outside the containers. */
  private proxy(): boolean {
    return this.made?.keysOutside ?? (this.exports()?.AgentProxy !== undefined && this.ctx.container !== undefined);
  }

  /** Start the runner inside the container, numbering its events on from the last one kept. */
  private async launch(): Promise<void> {
    this.giveCatoGuide();
    const record = this.record();
    const agentId = record.spec.id;
    const token = randomToken();
    this.store.setSeqOffset(agentId, 0);
    // The start's variables first: they settle the way in to the model (K.modelWay), which Cato's note names models for.
    const env = await this.startEnv(record.spec);
    const { harness, servers, waiting, files } = await this.launchSettings(false);
    await this.driver!.start(
      record.spec,
      { command: harness.command, args: harness.args, env: harness.env, cwd: IN_BOX.project },
      {
        harnessId: harness.id,
        protocol: "acp",
        startSeq: this.store.maxSeq(agentId),
        mcpServers: servers,
        ...(!harness.briefingFile && { systemPrompt: this.briefing(record.spec) }),
        skills: record.spec.skills ?? [],
        token,
        env,
        ...(files.length > 0 && { files }),
      },
    );
    if (waiting?.pending === true) this.kv(K.instructions, { content: waiting.content, pending: false });
    this.store.bumpEpoch(agentId);
    this.kv(K.token, token);
    this.kv(K.jobsTools, servers.some((server) => server.name === JOBS_CONNECTOR));
  }

  /**
   * What a runner is started with, beside its numbers and secret: the harness, Catervas's tools and the connectors,
   * and the files written first. A conversation's own container (`ofConversation`) always gets the kept instructions,
   * because its home folder comes back from its own saves, which may hold an older copy.
   */
  private async launchSettings(ofConversation: boolean) {
    const record = this.record();
    const harness = this.harness();
    const servers = await this.toolServers();
    const waiting = this.get<KeptInstructions>(K.instructions);
    const files = [
      // Instructions a person saved while the agent slept, written over the file its saved home folder brought back.
      ...(waiting !== undefined && (ofConversation || waiting.pending === true) ? [{ path: harness.instructionsFile, content: waiting.content }] : []),
      // A harness that takes no note when a conversation opens reads it from its own file, written fresh each start.
      ...(harness.briefingFile ? [{ path: harness.briefingFile, content: this.briefing(record.spec) }] : []),
    ];
    // Goose on the workspace's shared ChatGPT plan reads a sign-in file whose access token is a stand-in and whose
    // expiry lies far off, so that it never renews the plan itself (`chatgpt-pass.ts`).
    if (record.spec.harness.id === GOOSE_IN_BOX.id) {
      const start = await this.centerStart();
      if (start?.way === "chatgpt") {
        const file = agentChatGptFile({ access_token: STAND_INS.chatgpt, refresh_token: "", expires_at: "", account_id: start.account }, STAND_INS.chatgpt);
        files.push({ path: CHATGPT_TOKENS_FILE, content: file });
      }
    }
    return { harness, servers, waiting, files };
  }

  /**
   * Catervas's own tools for the agent, at an address inside the container that the proxy takes to the workspace's
   * object. The proxy knows the agent from its container, so the calls carry no secret. None without the proxy.
   */
  private async toolServers(): Promise<McpServerSpec[]> {
    if (!this.proxy()) return [];
    // The workspace's pages, spreadsheets, board, jobs and goal, its whiteboards, and the report of a job's step.
    const own: [string, string][] = [
      [WORKSPACE_CONNECTOR, "workspace"],
      [WHITEBOARD_CONNECTOR, "whiteboard"],
      [JOBS_CONNECTOR, "jobs"],
    ];
    const catervas: McpServerSpec[] = this.get<string | null>(K.groupId)
      ? own.map(([name, path]) => ({
          type: "http",
          name,
          url: `http://${TOOLS_HOST}/${path}`,
          // The runner puts the conversation's own id here, so that give_file shows its card in the right one.
          headers: [{ name: "X-Catervas-Conversation", value: CONVERSATION_PLACEHOLDER }],
        }))
      : [];
    // A service that needs no sign-in is reached directly only by an agent whose internet is open, and only while
    // Catervas knows none of its tools.
    const direct = new Set<string>();
    for (const connector of this.connections.list()) if (await this.goesDirect(connector.name)) direct.add(connector.name);
    return [...(await this.connections.servers((name) => direct.has(name))), ...catervas];
  }

  /** Connect to the runner and ask for every event after the last one kept, as after the object started again. */
  private async reach(): Promise<void> {
    const agentId = this.agentId();
    const token = this.get<string>(K.token);
    if (!token) throw new Error("The agent's runner was started without a secret this object knows.");
    this.link?.close();
    const socket = await this.box!.openRunner(IN_BOX.runnerPort);
    const after = this.store.maxSeq(agentId) - this.store.seqOffset(agentId);
    const link = await RunnerLink.connect(socket, token, after, {
      event: (stored) => this.ingest(stored),
      gone: () => {
        if (this.link === link) this.link = null;
      },
    });
    this.link = link;
    const status = (await link.request("status", {})) as { ready: boolean; canResume?: boolean; canSteer?: boolean };
    this.kv(K.canResume, status.canResume === true);
    this.kv(K.canSteer, status.canSteer === true);
    if (!status.ready) throw new Error("The agent's harness did not start.");
  }

  /** Notice when the container ends that this object did not end itself, as when it dies with no warning. */
  private watch(): void {
    const box = this.box!;
    this.ctx.waitUntil(
      box.ended().then(async ({ exitCode, error }) => {
        if (this.get<boolean>(K.destroying)) return;
        await this.serial(async () => {
          if (box.running || this.get<boolean>(K.destroying)) return;
          this.link?.close();
          this.link = null;
          this.closeTurns("error");
          this.note("error", {
            message: `The agent's container stopped without warning${exitCode === null ? "" : ` (exit code ${exitCode})`}${error ? `: ${error}` : ""}. It is woken with its files as they were last saved when it is next needed.`,
          });
          this.store.setState(this.agentId(), "stopped");
          await this.workspace()?.containerSlept(this.agentId()).catch(() => undefined);
          await this.tellWorkspace();
        });
      }),
    );
  }

  /**
   * Put the agent to sleep: save the home folder and the whole project, take a snapshot where that is used, then
   * stop the container. A request waiting for a person stays open, in the chat and the Inbox.
   */
  private async sleep(why: string, saveMs?: number): Promise<boolean> {
    if (!this.box?.running) {
      if (this.agentIdOrNull()) {
        this.endTurnsOfGoneBox();
        this.store.setState(this.agentId(), "stopped");
      }
      return false;
    }
    const agentId = this.agentId();
    const started = Date.now();
    this.store.setState(agentId, "stopping");
    await this.keepInstructions();
    const deadline = started + (saveMs !== undefined ? saveMs * 2 : (this.made.timings.sleepSavesMs ?? SLEEP_SAVES_MS));
    const problem = await saveBeforeSleep({
      call: (path, ms) => withLimit(this.boxCall(path), ms, path.startsWith("/work") ? "while its commands were paused or ended" : `the save of ${path.split("kind=")[1]}`),
      save: (kind, ms) => this.save(kind, false, ms),
      deadline,
      eachMs: saveMs ?? this.made.timings.boxSaveMs ?? BOX_SAVE_MS,
      callMs: this.boxCallMs(),
    });
    // The container stops even so: kept awake, it would stay full and awake for hours (card kcard_20487e4db8).
    if (problem) this.note("error", { message: sleepProblemWords("The agent's", problem) });
    let snapshot: { id: string; image: string } | null = null;
    // A snapshot is the whole disk, so an agent that may hold a sign-in to Claude takes none.
    // The snapshot gets what is left of the saves' time and one minute more, so that the whole sleep stays inside a look.
    const leftMs = deadline + 60_000 - Date.now();
    const snapshotMs = Math.min(this.made.timings.boxSaveMs ?? BOX_SAVE_MS, leftMs);
    if (this.made.snapshots && !this.subscription() && leftMs > 5_000) {
      try {
        const taken = await withLimit(this.box.snapshot(`${agentId}-${Date.now()}`), snapshotMs, "while its snapshot was taken");
        if (taken) snapshot = { id: taken.id, image: this.get<string>(K.startedOn) ?? this.made.imageVersion };
      } catch (error) {
        this.note("raw", { harness: "catervas", payload: { kind: "snapshot-failed", message: (error as Error).message } });
      }
    }
    this.kv(K.snapshot, snapshot);
    this.kv(K.destroying, true);
    this.link?.close();
    this.link = null;
    if (!(await this.endBox())) {
      // Still running, and so still paid for: it is not written down as stopped. The next look tries again.
      this.kv(K.destroying, false);
      this.store.setState(agentId, "running");
      this.note("error", { message: "The agent's container did not stop when asked. It is kept awake and asked to stop again shortly." });
      this.arm(Date.now() + this.made.timings.lookMs);
      await this.tellWorkspace();
      throw new CatervasError(502, "The agent's container did not stop when asked. Catervas asks it again shortly.");
    }
    this.closeTurns("cancelled");
    this.store.setState(agentId, "stopped");
    this.kv(K.idleSince, null);
    const awake = Date.now() - (this.get<number>(K.awakeSince) ?? started);
    this.note("raw", { harness: "catervas", payload: { kind: "slept", why, saveMs: Date.now() - started, awakeMs: awake, snapshot: snapshot !== null } });
    await this.workspace()?.containerSlept(agentId).catch(() => undefined);
    await this.ctx.storage.deleteAlarm();
    await this.tellWorkspace();
    return true;
  }

  /**
   * Stop the container, and say whether it has ended. Cloudflare's stop was seen never to answer after a program
   * inside ran out of memory, while the container had in fact ended, which left the agent "stopping" for good and
   * held up every later call to it. So the object waits for the stop, or for the container's end, at most
   * `stopMs`, and then looks for itself.
   */
  private async endBox(): Promise<boolean> {
    const box = this.box;
    if (!box) return true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const how = await Promise.race([
      box.destroy().then(
        () => "stopped",
        (error: Error) => `failed: ${error?.message ?? error}`,
      ),
      box.ended().then(() => "ended"),
      new Promise<string>((resolve) => (timer = setTimeout(() => resolve("no answer"), this.made.timings.stopMs))),
    ]);
    clearTimeout(timer);
    if (how !== "stopped" && how !== "ended") this.note("raw", { harness: "catervas", payload: { kind: "stop-unanswered", how, running: box.running } });
    return !box.running;
  }

  /** A turn left open by a container that is gone is closed in the record, so that nothing shows as working. */
  private closeTurns(reason: "cancelled" | "error"): void {
    // With a container for each conversation, the replies go on in the conversations' containers, not the agent's.
    if (this.perConversation()) return;
    for (const sessionId of this.busy()) this.append(sessionId, { type: "turn.end", reason });
  }

  /**
   * Replies still going in the record while no container runs: the container stopped where no object saw it, as
   * when Cloudflare reset the object first. They are ended, with a line that says so, so that the conversations show
   * as stopped and take messages again. Before this, Sleep, Stop and Send now did nothing for such a conversation.
   */
  private endTurnsOfGoneBox(): void {
    // With a container for each conversation, the agent's own never runs, and each conversation's replies are its
    // own container's (trap 3 of the build plan): a waking of that container ends its own (`endTurnsOfGoneChat`).
    if (this.box?.running || !this.agentIdOrNull() || this.perConversation()) return;
    const left = this.busy();
    if (left.length === 0) return;
    for (const sessionId of left) {
      this.append(sessionId, { type: "error", message: "The agent's container stopped while it was working, so this reply ended. Send a message to carry on." });
      this.append(sessionId, { type: "turn.end", reason: "error" });
    }
  }

  private boxCallMs(): number {
    return this.made.timings.boxCallMs ?? BOX_CALL_MS;
  }

  private async save(kind: SaveKind, ifChanged = false, ms = this.made.timings.boxSaveMs ?? BOX_SAVE_MS, sessionId?: string): Promise<void> {
    if (sessionId !== undefined) {
      // A conversation's own container saves into that conversation's saves (`AgentFiles` is told whose they are).
      const driver = this.chatLinked(sessionId) ? this.driverFor(sessionId) : null;
      if (!driver) return;
      await withLimit(driver.post(`/save?kind=${kind}${ifChanged ? "&ifChanged=1" : ""}`), ms, `the save of ${kind}`);
      await new AgentSaves(this.env.FILES, this.agentId(), sessionId).prune(this.made.keepSaves).catch(() => undefined);
      return;
    }
    if (!this.box?.running) return;
    const answer = (await withLimit(this.boxCall(`/save?kind=${kind}${ifChanged ? "&ifChanged=1" : ""}`), ms, `the save of ${kind}`)) as { skipped?: boolean };
    if (answer.skipped) return;
    this.kv(kind === "home" ? K.homeSaved : K.projectSaved, Date.now());
    await new AgentSaves(this.env.FILES, this.agentId()).prune(this.made.keepSaves).catch(() => undefined);
  }

  /**
   * Every half minute while awake: how the container stands, which keeps it awake. A rise of the out-of-memory
   * counter moves the agent up a size once its reply has ended; the project is saved on a timer while it
   * changes; and an agent idle for the idle time is put to sleep. Idle means no reply, no message waiting and no
   * command running. A reply that waits only for a person counts as idle, where the harness can pick the
   * conversation up again.
   */
  private async look(): Promise<void> {
    if (!this.agentIdOrNull() || !this.box?.running) return;
    const now = Date.now();
    let stats: BoxStats | null = null;
    try {
      stats = await withLimit(this.driver!.stats(), this.boxCallMs(), "when asked how it stands");
      this.kv(K.stats, stats);
      this.kv(K.unanswered, null);
    } catch {
      // A container that does not answer is looked at again next time; its end is noticed by the watch. One that
      // has not answered for the idle time is put to sleep, since nothing inside can be reached or given a message.
      const since = this.get<number>(K.unanswered) ?? now;
      this.kv(K.unanswered, since);
      // A container whose memory was full when it last answered is moved up a size, as soon as its memory has been
      // full for the memory time: it is too slow to answer because its memory is full.
      const wasFull = this.get<number>(K.memoryFull);
      const next = cappedNextSize(this.size(), this.env.AGENT_SIZE_CAP);
      if (wasFull != null && next && now - Math.min(wasFull, since) >= this.memoryFullMs()) {
        this.raiseFor("memory-full", next);
        await this.raiseSize(this.boxCallMs());
        return;
      }
      if (now - since >= Math.max(await this.idleTime(), this.made.timings.lookMs * 3)) {
        this.note("error", { message: "Catervas put the agent to sleep, because its container stopped answering. What was running inside stopped. A new message wakes it." });
        await this.sleep("its container stopped answering", this.boxCallMs());
        return;
      }
    }
    // The link to the runner was lost, as when the object could not reach the container when it started again.
    if (stats && (!this.link || this.link.isClosed)) {
      try {
        await withLimit(this.reach(), this.boxCallMs(), "when its runner was reached again");
        this.watch();
      } catch (error) {
        this.note("raw", { harness: "catervas", payload: { kind: "runner-not-reached", message: (error as Error).message } });
      }
    }
    if (stats) this.memory(stats);
    const busy = this.busy();
    const waiting = new Set(this.requests().filter((each) => each.epoch === this.record().epoch).map((each) => each.sessionId));
    const onlyWaiting = busy.length > 0 && busy.every((sessionId) => waiting.has(sessionId)) && this.get<boolean>(K.canResume) === true;
    // Messages kept until a person signs the agent in again do not keep it awake.
    const waitingMessages = this.inbox().length > 0 && !this.get<boolean>(K.heldForSignIn);
    // A ChatGPT sign-in under way waits for the person's browser inside the container, so the agent stays awake.
    const signingIn = this.get(K.chatgptSignIn) != null || this.get(K.chatgptDevice) != null;
    // A code that waits is looked at here too, so that the sign-in finishes, or ends when its code expires, even
    // when nobody has the agent's settings open. It runs after this look, since it needs the queue this look holds.
    if (this.get(K.chatgptDevice) != null) this.ctx.waitUntil(this.chatGptDeviceStatus().then(() => undefined));
    // A container that did not say how it stands may be running a command, so it is not counted as idle.
    const idle = stats !== null && !signingIn && this.terminals === 0 && !waitingMessages && stats.commands.length === 0 && (busy.length === 0 || onlyWaiting);

    const raise = this.get<{ why?: string } | boolean>(K.raise);
    // After a kill, the agent moves up once its reply has ended. With its memory full, it moves up now, because a
    // reply in a container that is full may never end.
    if (raise && ((typeof raise === "object" && raise.why === "memory-full") || (busy.length === 0 && this.inbox().length === 0))) {
      await this.raiseSize();
      return;
    }
    // However busy, an agent sleeps once it was given no message for the longest awake time.
    const longest = this.made.timings.longestAwakeMs ?? LONGEST_AWAKE_MS;
    const asked = Math.max(this.get<number>(K.lastMessage) ?? 0, this.get<number>(K.awakeSince) ?? now);
    if (!waitingMessages && now - asked >= longest) {
      const hours = Math.round((longest / 3_600_000) * 10) / 10;
      this.note("error", { message: `Catervas put the agent to sleep, because nobody gave it a message for ${hours} hours. What was running inside stopped. A new message wakes it.` });
      await this.sleep("longest awake time");
      return;
    }
    // A command that runs with no reply going and no message waiting, such as a server left behind, keeps the agent
    // awake for the background time at most. A terminal a person has open keeps it awake as before.
    const background = stats !== null && stats.commands.length > 0 && this.terminals === 0 && !waitingMessages && (busy.length === 0 || onlyWaiting);
    if (!background) this.kv(K.backgroundSince, null);
    else {
      const since = this.get<number>(K.backgroundSince) ?? now;
      this.kv(K.backgroundSince, since);
      const backgroundMs = this.made.timings.backgroundMs ?? BACKGROUND_MS;
      if (now - since >= backgroundMs) {
        this.note("error", { message: backgroundWords("the agent", stats!.commands, backgroundMs) });
        await this.sleep("a command ran with no reply");
        return;
      }
    }
    if (!idle) this.kv(K.idleSince, null);
    else if (this.get<number | null>(K.idleSince) == null) this.kv(K.idleSince, Math.max(now, this.get<number>(K.lastEvent) ?? 0));
    const idleMs = await this.idleTime();
    const idleSince = this.get<number | null>(K.idleSince);
    if (idle && idleSince != null && now - idleSince >= idleMs) {
      await this.sleep(onlyWaiting ? "waiting for a person" : "idle");
      return;
    }
    if (now - (this.get<number>(K.projectSaved) ?? now) >= this.made.timings.projectSaveMs) {
      await this.save("project-light", true).catch((error) => this.note("error", { message: `The project folder could not be saved: ${(error as Error).message}` }));
      this.kv(K.projectSaved, Date.now());
    }
    this.arm(now + this.made.timings.lookMs);
  }

  private async idleTime(): Promise<number> {
    const least = this.subscription() ? this.made.timings.signedInIdleMs : 0;
    try {
      const groupId = this.get<string | null>(K.groupId);
      const said = await this.made.limits.idleTime?.(groupId ?? null);
      if (typeof said === "number" && said > 0) return Math.max(said, least);
    } catch {
      // The limits piece did not answer; the plan's time holds.
    }
    return Math.max(this.made.timings.idleMs, least);
  }

  // ---- The model account: always the workspace's Model center ------------------------

  // Every model access is the workspace's (owner, 13 December 2026): no agent thinks with a person's own Claude
  // subscription, ChatGPT plan or OpenRouter account any more. These three answer null, so that every branch for an
  // account of the agent's own is never taken; an old one moves to the Model center at the next start
  // (`moveOwnModelAccount`).
  private subscription(): { personId: string; name: string } | null {
    return null;
  }

  private chatgpt(): { personId: string; name: string } | null {
    return null;
  }

  private openRouter(): { personId: string; name: string } | null {
    return null;
  }

  /**
   * An agent of before 13 December 2026 could keep a person's own OpenRouter account or ChatGPT plan. At its next start
   * an OpenRouter key moves into the workspace's Model center, where every agent shares it. A ChatGPT plan lived only
   * inside the agent's container, which starts afresh, so it is forgotten: a person adds it once to the Model center.
   */
  private async moveOwnModelAccount(): Promise<void> {
    const account = this.get<ModelAccount>(K.modelAccount);
    if (!account) return;
    if (account.uses === "openrouter") {
      const key = await this.vault.get(OPENROUTER_SECRET);
      const workspace = this.get<string | null>(K.groupId) ? this.workspace() : null;
      if (key && workspace) {
        // The same key already in the Model center counts as moved. Any other refusal keeps the key, unused, for later.
        const shared = await workspace.addSharedAccount(this.agentId(), "openrouter", key, account.personId).catch(() => null);
        if (!shared || "refused" in shared) {
          console.log(JSON.stringify({ agent: "own-openrouter-not-moved", agentId: this.agentId(), why: shared && "refused" in shared ? shared.refused.message : "no answer" }));
          return;
        }
      }
      this.vault.remove(OPENROUTER_SECRET);
    }
    this.kv<ModelAccount>(K.modelAccount, null);
    console.log(JSON.stringify({ agent: "own-model-account-moved", agentId: this.agentId(), uses: account.uses }));
  }


  /**
   * What the container is started with: on a subscription signed in inside the container, no model key at all, not
   * even a stand-in, which Claude Code would prefer. Where the workspace keeps a Claude subscription token, Claude Code
   * is started on its token way in, with a stand-in token the proxy swaps for the real one.
   */
  private async startEnv(spec: AgentSpec): Promise<Record<string, string>> {
    await this.moveOwnModelAccount();
    const env = { ...this.made.env(spec) };
    if (this.subscription()) {
      delete env.ANTHROPIC_API_KEY;
      delete env.ANTHROPIC_AUTH_TOKEN;
      delete env.CLAUDE_CODE_OAUTH_TOKEN;
    }
    // The way the workspace's Model center starts the agent on, written down there so that each call takes a source
    // of that way: an API key, a Claude token, an OpenRouter key or a shared ChatGPT plan.
    const start = !this.subscription() && "ANTHROPIC_API_KEY" in env ? await this.centerStart() : null;
    if (start?.way === "subscription-token") {
      delete env.ANTHROPIC_API_KEY;
      env.CLAUDE_CODE_OAUTH_TOKEN = STAND_INS.token;
    }
    // The deployment's own model and effort, which Claude Code reads at start. A model or effort a person chose for
    // the agent is given to each conversation as it opens, and wins over these.
    const chosen = this.env as { AGENT_MODEL?: string; AGENT_EFFORT?: string };
    if (spec.harness.id === SUBSCRIPTION_HARNESS) {
      if (chosen.AGENT_MODEL && env.ANTHROPIC_MODEL === undefined) env.ANTHROPIC_MODEL = chosen.AGENT_MODEL;
      if (chosen.AGENT_EFFORT && env.CLAUDE_CODE_EFFORT_LEVEL === undefined) env.CLAUDE_CODE_EFFORT_LEVEL = chosen.AGENT_EFFORT;
    }
    if (spec.harness.id === GOOSE_IN_BOX.id && this.chatgpt()) {
      // Goose on a person's ChatGPT plan, signed in inside the container: no model key at all.
      delete env.ANTHROPIC_API_KEY;
      delete env.CLAUDE_CODE_OAUTH_TOKEN;
      env.GOOSE_PROVIDER = "chatgpt_codex";
      env.GOOSE_MODEL = GOOSE_DEFAULT_MODELS.chatgpt_codex;
    } else if (spec.harness.id === GOOSE_IN_BOX.id && this.openRouter()) {
      // Goose on a person's OpenRouter account: a stand-in key, which the proxy swaps for the one in the vault.
      delete env.ANTHROPIC_API_KEY;
      delete env.CLAUDE_CODE_OAUTH_TOKEN;
      env.GOOSE_PROVIDER = "openrouter";
      env.OPENROUTER_API_KEY = standInFor(OPENROUTER_SECRET);
      env.GOOSE_MODEL = GOOSE_DEFAULT_MODELS.openrouter;
    } else if (spec.harness.id === GOOSE_IN_BOX.id && start?.way === "chatgpt") {
      // Goose on the workspace's shared ChatGPT plan: its sign-in file holds a stand-in (`launchSettings`), and the
      // proxy puts the plan's real access token on each call to chatgpt.com.
      delete env.ANTHROPIC_API_KEY;
      delete env.CLAUDE_CODE_OAUTH_TOKEN;
      env.GOOSE_PROVIDER = "chatgpt_codex";
      env.GOOSE_MODEL = GOOSE_DEFAULT_MODELS.chatgpt_codex;
    } else if (spec.harness.id === GOOSE_IN_BOX.id && start?.way === "openrouter") {
      // Goose on an OpenRouter key of the workspace's Model center: a stand-in key, swapped by the proxy.
      delete env.ANTHROPIC_API_KEY;
      delete env.CLAUDE_CODE_OAUTH_TOKEN;
      env.GOOSE_PROVIDER = "openrouter";
      env.OPENROUTER_API_KEY = STAND_INS.openrouter;
      env.GOOSE_MODEL = GOOSE_DEFAULT_MODELS.openrouter;
    } else if (spec.harness.id === GOOSE_IN_BOX.id && "CLAUDE_CODE_OAUTH_TOKEN" in env) {
      // Cato on the workspace's Claude token: Goose hands the work to Claude Code, which sends the stand-in token the
      // proxy swaps for the real one, as Claude Code on its own does. The deployment's short model name, or the
      // subscription's own default.
      Object.assign(env, CATO_ON_CLAUDE_TOKEN);
      env.GOOSE_MODEL = chosen.AGENT_MODEL && CLAUDE_ACP_MODELS.has(chosen.AGENT_MODEL) ? chosen.AGENT_MODEL : "default";
    } else if (spec.harness.id === GOOSE_IN_BOX.id && "ANTHROPIC_API_KEY" in env) {
      // Goose on the workspace's model key: Anthropic, whose calls the proxy takes and puts the key in, with the
      // deployment's model, or Goose's default where the deployment names none. Goose needs a model's full name, not
      // the short one Claude Code understands.
      env.GOOSE_PROVIDER = "anthropic";
      env.GOOSE_MODEL = chosen.AGENT_MODEL ? (GOOSE_MODELS[chosen.AGENT_MODEL] ?? chosen.AGENT_MODEL) : GOOSE_DEFAULT_MODELS.anthropic;
    }
    // The model a person chose in the chat's model list wins, when it belongs to the way in the agent starts on.
    const way = start?.way ?? ("CLAUDE_CODE_OAUTH_TOKEN" in env ? "subscription-token" : "ANTHROPIC_API_KEY" in env ? "api-key" : undefined);
    const picked = spec.harness.id === GOOSE_IN_BOX.id ? this.pickedModelFor(way) : null;
    if (picked) env.GOOSE_MODEL = picked;
    this.kv(K.modelWay, way ?? null);
    return env;
  }

  /**
   * The way the workspace's Model center starts this agent on, or null where the agent uses an account of its own,
   * is in no workspace, or the workspace has no source its program takes.
   */
  private async centerStart(): Promise<{ way: string; account: string | null } | null> {
    if (this.subscription() || this.chatgpt() || this.openRouter()) return null;
    const workspace = this.get<string | null>(K.groupId) ? this.workspace() : null;
    if (!workspace) return null;
    return ((await workspace.modelStartFor(this.agentId()).catch(() => null)) as { way: string; account: string | null } | null) ?? null;
  }

  /**
   * Start a person's ChatGPT sign-in for an agent on Goose. The agent is woken, Goose is sent its own sign-in request,
   * and the sign-in page it opens through its BROWSER program is given to the dashboard. ChatGPT then sends the
   * person's browser to localhost:1455, which in the cloud is the person's own computer, so the person pastes that
   * address into Catervas (`returnChatGptSignIn`), which passes it on to Goose. Only a page on auth.openai.com is shown.
   */
  /**
   * Start a person's ChatGPT sign-in with a device code (owner, 6 December 2026). The browser sign-in sends the
   * person's browser to localhost:1455, which in the cloud is the person's own computer; OpenAI recommends the device
   * code for remote computers instead. The program holding the container asks OpenAI for a short code, which the
   * person types on OpenAI's page, and writes Goose's own sign-in file once they did. The sign-in never leaves the
   * agent's computer: Catervas sees only the short code.
   */
  async beginChatGptDevice(person: { id: string; name?: string | null; email?: string | null }): Promise<Answer<{ userCode: string; verificationUrl: string; expiresAt: number }>> {
    return guarded(async () => {
      if (this.record().spec.harness.id !== GOOSE_IN_BOX.id) throw new CatervasError(400, "Only an agent on Goose signs in with ChatGPT.");
      if ((await this.internet()).locked) throw new CatervasError(409, "A locked agent reaches only the addresses an Owner lets it reach, and a ChatGPT plan needs OpenAI's own addresses. Open the agent's internet first.");
      return this.serial(async () => {
        // A sign-in started before, in either way, ends first: a new start is how a person leaves a stuck one.
        await this.endChatGptAttempts();
        if (!this.box?.running || !this.link) await this.wake("a ChatGPT sign-in");
        const answer = (await this.boxCall("/chatgpt-device", {})) as { userCode?: string; verificationUrl?: string; expiresAt?: number; error?: string; off?: boolean };
        if (answer.error || !answer.userCode || !answer.verificationUrl) {
          // Until 8 December 2026 every refusal read as "switch on device code sign-in", which hid the real cause.
          const why = answer.off || !answer.error ? CHATGPT_DEVICE_OFF : `${answer.error} Try again in a moment, or sign in with the browser instead.`;
          this.note("error", { message: `The ChatGPT sign-in with a code did not start: ${answer.error ?? "no code was given"}` });
          throw new CatervasError(502, why);
        }
        const started: ChatGptDevice = {
          userCode: answer.userCode,
          verificationUrl: answer.verificationUrl,
          expiresAt: answer.expiresAt ?? Date.now() + 15 * 60_000,
          person: { id: person.id, name: person.name ?? person.email ?? "Someone" },
        };
        this.kv(K.chatgptDevice, started);
        await this.tellWorkspace();
        return { userCode: started.userCode, verificationUrl: started.verificationUrl, expiresAt: started.expiresAt };
      });
    });
  }

  /** How a ChatGPT sign-in with a device code stands. Once it is done, the agent starts again on the person's plan. */
  async chatGptDeviceStatus(): Promise<Answer<{ status: "none" | "waiting" | "done" | "failed"; error?: string }>> {
    return guarded(async () => {
      const kept = this.get<ChatGptDevice>(K.chatgptDevice);
      if (!kept) return { status: "none" as const };
      if (!this.box?.running) {
        this.kv(K.chatgptDevice, null);
        return { status: "failed" as const, error: "The agent's computer stopped before the sign-in finished. Start it again." };
      }
      const answer = (await (await this.box.call("/chatgpt-device")).json().catch(() => ({}))) as { status?: string; error?: string };
      // The answer is acted on once, inside the queue, and only for the code it was asked about. Several callers ask
      // (each open panel every few seconds, and the half-minute look), and a cancel or a new code can come between the
      // question and the answer: the box then answers "none" for a code that was ended on purpose.
      return this.serial(async () => {
        const now = this.get<ChatGptDevice>(K.chatgptDevice);
        if (!now || now.userCode !== kept.userCode) return { status: "none" as const };
        if (answer.status === "done") {
          this.kv(K.chatgptDevice, null);
          // As after the browser sign-in: the plan joins the workspace's Model center, and the agent sleeps and wakes
          // again so that it starts on the order of the Model center.
          this.ctx.waitUntil(
            this.serial(async () => {
              await this.keepChatGpt(kept.person);
              await this.sleep("signed in to a ChatGPT plan");
              await this.wake("signed in to a ChatGPT plan");
              await this.tellWorkspace();
            }).catch((error) => this.note("error", { message: `The agent did not start again on the ChatGPT plan: ${(error as Error).message}` })),
          );
          return { status: "done" as const };
        }
        if (answer.status === "failed" || answer.status === "none" || Date.now() > kept.expiresAt) {
          this.kv(K.chatgptDevice, null);
          await this.workspace()?.centerSignIn(null, this.agentId()).catch(() => undefined);
          const why = answer.status === "none" ? "The agent's computer lost the code, because it restarted." : (answer.error ?? "The code expired.");
          this.note("error", { message: `The ChatGPT sign-in with a code did not finish: ${why}` });
          await this.tellWorkspace();
          return { status: "failed" as const, error: `${why} Start the sign-in again.` };
        }
        return { status: "waiting" as const };
      });
    });
  }

  /**
   * A ChatGPT sign-in that ended well. Goose's sign-in file goes to the workspace's Model center, which every agent
   * there shares (owner, 12 December 2026), and leaves the container: from then on only the workspace's object holds
   * and renews it, and agents get a stand-in. An agent never keeps the plan for itself (owner, 13 December 2026), so a
   * plan that cannot join the Model center is said as an error and forgotten. Called inside serial.
   */
  private async keepChatGpt(person: { id: string; name: string }): Promise<void> {
    const workspace = this.get<string | null>(K.groupId) ? this.workspace() : null;
    const read = workspace && this.box?.running ? ((await this.boxCall("/run", { command: "cat", args: [CHATGPT_TOKENS_FILE] }).catch(() => null)) as { code?: number; output?: string } | null) : null;
    let why = workspace ? "Goose saved no sign-in." : "This agent is in no workspace, so it has no Model center.";
    if (workspace && read?.code === 0 && read.output) {
      const shared = await workspace.addSharedAccount(this.agentId(), "chatgpt", read.output.trim(), person.id);
      if (!("refused" in shared)) why = "";
      else why = shared.refused.message;
    }
    if (this.box?.running) await this.boxCall("/run", { command: "rm", args: ["-f", CHATGPT_TOKENS_FILE] }).catch(() => undefined);
    this.kv<ModelAccount>(K.modelAccount, null);
    if (why !== "") this.note("error", { message: `The ChatGPT plan did not join the workspace's Model center: ${why}` });
  }

  /** The person cancelled a ChatGPT sign-in under way, in either way. The agent keeps the account it had. */
  async cancelChatGptSignIn(): Promise<Answer<{ cancelled: boolean }>> {
    return guarded(async () =>
      this.serial(async () => {
        const cancelled = await this.endChatGptAttempts();
        await this.workspace()?.centerSignIn(null, this.agentId()).catch(() => undefined);
        if (cancelled) await this.tellWorkspace();
        return { cancelled };
      }),
    );
  }

  /**
   * End every ChatGPT sign-in under way, without a word to the person: a browser sign-in is forgotten and Goose is
   * told to stop waiting for its address, and a device code is forgotten in the container too. Called inside serial.
   * Says whether anything was under way.
   */
  private async endChatGptAttempts(): Promise<boolean> {
    const browser = this.get<ChatGptSignIn>(K.chatgptSignIn) != null;
    const device = this.get<ChatGptDevice>(K.chatgptDevice) != null;
    if (browser) {
      this.kv(K.chatgptSignIn, null);
      // Goose waits up to 5 minutes for the address, and a second sign-in waits behind the first. An error in the
      // return address ends its wait at once (chatgpt_codex's callback route sends the error on).
      if (this.box?.running) await this.boxCall("/sign-in-return", { path: CHATGPT_CANCEL_RETURN }).catch(() => undefined);
    }
    if (device) {
      this.kv(K.chatgptDevice, null);
      if (this.box?.running) await this.boxCall("/chatgpt-device-cancel", {}).catch(() => undefined);
    }
    return browser || device;
  }

  /** Whether Claude Code inside the container is signed in, as `claude auth status` says. Only a yes is remembered. */
  private async signedIn(): Promise<boolean> {
    if (this.get<{ loggedIn: boolean }>(K.claudeSignIn)?.loggedIn) return true;
    const status = (await this.boxCall("/claude-sign-in")) as { loggedIn?: boolean; email?: string | null };
    const loggedIn = status.loggedIn === true;
    this.kv(K.claudeSignIn, { loggedIn, email: typeof status.email === "string" ? status.email : null });
    return loggedIn;
  }

  /**
   * After the sign-in terminal closes: where Claude Code is now signed in, its harness is started again inside the
   * same container, which keeps the sign-in, and the messages kept for it are given to it.
   */
  private async afterSignIn(): Promise<void> {
    if (!this.subscription() || !this.box?.running) return;
    this.kv(K.claudeSignIn, null);
    if (!(await this.signedIn())) {
      this.note("error", { message: SUBSCRIPTION_WORDS.notFinished(this.record().spec.name) });
      await this.tellWorkspace();
      return;
    }
    await this.boxCall("/stop-runner");
    this.link?.close();
    this.link = null;
    await this.launch();
    await this.reach();
    this.kv(K.heldForSignIn, null);
    this.kv(K.idleSince, null);
    await this.tellWorkspace();
    if (this.inbox().length > 0) this.deliverSoon();
  }

  /** The out-of-memory counter and the disk, from the container's own figures. */
  private memory(stats: BoxStats): void {
    const seen = this.get<number>(K.oomSeen);
    if (seen === undefined || stats.oomKills < seen) this.kv(K.oomSeen, stats.oomKills);
    else if (stats.oomKills > seen) {
      this.kv(K.oomSeen, stats.oomKills);
      // The conversation to tell is the one in the middle of a reply, or else the last one the agent worked in.
      const during = this.busy()[0] ?? this.store.recentEventsOfType(this.agentId(), "turn.end", 1)[0]?.sessionId ?? null;
      // The agent moves itself up only as far as the deployment's cap, so that using memory on purpose cannot take it
      // to the largest size (gap 1 of the cloud audit).
      const next = cappedNextSize(this.size(), this.env.AGENT_SIZE_CAP);
      this.note("raw", { harness: "catervas", payload: { kind: "ran-out-of-memory", size: this.size(), next, during } });
      if (next) this.kv(K.raise, { to: next, sessionId: during });
    }
    const workSeen = this.get<number>(K.workOomSeen);
    const workKills = stats.workOomKills ?? 0;
    if (workSeen === undefined || workKills < workSeen) this.kv(K.workOomSeen, workKills);
    else if (workKills > workSeen) {
      this.kv(K.workOomSeen, workKills);
      const during = this.busy()[0] ?? this.store.recentEventsOfType(this.agentId(), "turn.end", 1)[0]?.sessionId ?? undefined;
      this.note("error", { message: commandOutOfMemoryWords(stats) }, during);
    }
    // Only the memory of Catervas's own programs moves the agent up a size: the commands have a limit of their own.
    const { limitBytes } = stats.memory;
    const programsBytes = stats.memory.catervasBytes ?? stats.memory.programsBytes;
    if (programsBytes !== null && limitBytes && programsBytes / limitBytes >= MEMORY_FULL_SHARE) {
      const since = this.get<number>(K.memoryFull) ?? Date.now();
      this.kv(K.memoryFull, since);
      const next = cappedNextSize(this.size(), this.env.AGENT_SIZE_CAP);
      if (next && Date.now() - since >= this.memoryFullMs() && !this.get(K.raise)) {
        this.note("raw", { harness: "catervas", payload: { kind: "memory-full", size: this.size(), next, programsBytes, limitBytes } });
        this.raiseFor("memory-full", next);
      }
    } else this.kv(K.memoryFull, null);
    const { usedBytes, totalBytes } = stats.disk;
    if (usedBytes !== null && totalBytes) {
      const full = usedBytes / totalBytes > 0.9;
      if (full && !this.get<boolean>(K.diskWarned)) this.note("error", { message: `The agent's disk is nearly full: ${Math.round(usedBytes / 1e9)} GB of ${Math.round(totalBytes / 1e9)} GB is used. A full disk stops the agent.` });
      this.kv(K.diskWarned, full);
    }
  }

  /** Ask for a move up a size because the memory stayed full, for the conversation in the middle of a reply. */
  private raiseFor(why: "memory-full", to: BoxSize): void {
    const during = this.busy()[0] ?? this.store.recentEventsOfType(this.agentId(), "turn.end", 1)[0]?.sessionId ?? null;
    this.kv(K.raise, { to, sessionId: during, why });
  }

  private memoryFullMs(): number {
    return this.made.timings.memoryFullMs ?? MEMORY_FULL_MS;
  }

  /** Move the agent up a size after it ran out of memory: save, sleep, wake at the next size, and carry on. */
  private async raiseSize(saveMs?: number): Promise<void> {
    const raise = this.get<{ to: BoxSize; sessionId: string | null; why?: string } | boolean>(K.raise);
    this.kv(K.raise, null);
    if (!raise || typeof raise !== "object") return;
    const from = this.size();
    const full = raise.why === "memory-full";
    try {
      await this.sleep("moving up a size", saveMs);
    } catch (error) {
      // Kept, so that the next look tries the move again.
      this.kv(K.raise, raise);
      throw error;
    }
    this.kv<BoxSize>(K.size, raise.to);
    // The snapshot was taken at the old size, and is of no use at the new one.
    this.kv(K.snapshot, null);
    this.kv(K.memoryFull, null);
    this.note("raw", { harness: "catervas", payload: { kind: "size-raised", from, to: raise.to, why: full ? "the container's memory stayed full" : "a program in the container ran out of memory" } });
    if (raise.sessionId) {
      this.kv(K.inbox, [
        ...this.inbox(),
        {
          id: newId("msg"),
          sessionId: raise.sessionId,
          text: raisedWords(full),
          author: null,
          at: Date.now(),
        } satisfies Waiting,
      ]);
    }
    await this.wake("moving up a size");
    await this.deliver();
  }

  // ---- Inside -----------------------------------------------------------

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.then(work, work);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private arm(at: number): void {
    void this.ctx.storage.setAlarm(at);
  }

  private boxCall(path: string, body?: unknown): Promise<unknown> {
    return this.driver!.post(path, body);
  }

  private get<T>(key: string): T | undefined {
    return this.ctx.storage.kv.get<T>(key);
  }

  private kv<T>(key: string, value: T | null): void {
    if (value === null) this.ctx.storage.kv.delete(key);
    else this.ctx.storage.kv.put(key, value);
  }

  private inbox(): Waiting[] {
    return this.get<Waiting[]>(K.inbox) ?? [];
  }

  private requests(): OpenRequest[] {
    return this.get<OpenRequest[]>(K.requests) ?? [];
  }

  private size(): BoxSize {
    const kept = this.get<BoxSize>(K.size);
    // An agent kept at a size below the starting size, as "small" before 9 December 2026, runs at the starting size.
    return kept === undefined || SIZES.indexOf(kept) < SIZES.indexOf(START_SIZE) ? START_SIZE : kept;
  }

  /** The conversations in the middle of a reply, by the record. */
  private busy(): string[] {
    const agentId = this.agentIdOrNull();
    return agentId ? this.store.openTurns(agentId) : [];
  }

  private agentIdOrNull(): string | null {
    return this.store.listAgents()[0]?.spec.id ?? null;
  }

  private agentId(): string {
    const id = this.agentIdOrNull();
    if (!id) throw new CatervasError(404, "There is no such agent.");
    return id;
  }

  private record() {
    const record = this.store.getAgent(this.agentId());
    if (!record) throw new CatervasError(404, "There is no such agent.");
    return record;
  }

  /** The options a conversation is opened with: the agent's own, and the harness's asking mode for an agent that asks. */
  /**
   * An agent that only runs jobs has no chat of its own: a person may write only in the conversation of a run that
   * is going, to answer what it asks. `sessionId` null asks about opening a new conversation.
   */
  private async refuseChatOfJobsOnly(sessionId: string | null): Promise<void> {
    const spec = this.record().spec;
    if (!spec.jobsOnly) return;
    if (sessionId !== null && (await this.workspace()?.runGoing(spec.id, sessionId).catch(() => false))) return;
    throw new CatervasError(
      409,
      `${spec.name} only runs jobs, so it has no chat of its own. While one of its jobs runs, that run's conversation opens here so that you can answer it. To chat with it, switch off "Runs jobs only" in its settings.`,
    );
  }

  /** What a job lent one conversation, or null for an ordinary one. */
  private lentOf(sessionId: string): { model?: string; connectors: CloudConnector[] } | null {
    return this.get<Record<string, { model?: string; connectors: CloudConnector[] }>>(K.lent)?.[sessionId] ?? null;
  }

  /** Keep what a job lends a conversation: its model, its connectors, and their keys sealed in the agent's vault. */
  private async keepLent(sessionId: string, lent: Lent): Promise<void> {
    const connectors = (lent.connectors ?? []).map((each) => each.connector);
    for (const each of lent.connectors ?? []) {
      if (each.env && Object.keys(each.env).length > 0) await this.vault.set(`lent/${sessionId}/${each.connector.name}`, JSON.stringify(each.env), null);
    }
    this.kv(K.lent, { ...(this.get<Record<string, unknown>>(K.lent) ?? {}), [sessionId]: { ...(lent.model && { model: lent.model }), connectors } });
  }

  /**
   * How the harness opens or picks up a conversation: the agent's settings, with a job's own model where the
   * harness offers it, and a job's connectors for that conversation alone, on top of the agent's own.
   */
  /**
   * Write the workspace's context files into the home folder of the container that holds a conversation, just before
   * the conversation opens (Context center spec, "Delivery to Cato"; daemon context/delivery.ts): PROJECT.md, MEMORY.md
   * and CODEMAP.md in Goose's settings folder, the code map notes and the layout of Goose's summary. It also turns
   * Goose's memory extension off in the Goose settings file of the container. The box program writes files only when
   * it starts the runner, which already runs for a second conversation, so the files go through its /run, as a small
   * Node program that writes only what changed. A failure is only logged: the conversation opens without the newest
   * context.
   */
  private async deliverContext(sessionId: string): Promise<void> {
    const record = this.record();
    const stub = record.spec.harness.id === GOOSE_IN_BOX.id ? this.workspace() : null;
    const driver = this.driverFor(sessionId);
    if (!stub || !driver) return;
    try {
      const wanted = await stub.contextHomeFor(this.agentId());
      if (!wanted) return;
      const settings = await driver.run(record.spec, "cat", [`${IN_BOX.home}/${CONTEXT_HOME.gooseSettings}`], { cwd: IN_BOX.home });
      // The box keeps at most 64,000 characters of what a command prints, so a longer settings file is left alone.
      const memoryOff = settings.code === 0 && settings.output.length < 60_000 ? withGooseMemoryOff(settings.output) : null;
      if (memoryOff !== null) wanted.write.push({ path: CONTEXT_HOME.gooseSettings, content: memoryOff });
      for (const run of contextRuns(wanted)) {
        const done = await driver.run(record.spec, "node", ["-e", CONTEXT_WRITE_SCRIPT], { cwd: IN_BOX.home, env: { CATERVAS_CONTEXT: JSON.stringify(run) } });
        if (done.code !== 0) throw new Error(done.output.slice(-400));
      }
    } catch (error) {
      console.log(JSON.stringify({ agent: "context-not-written", agentId: this.agentId(), sessionId, why: String(error) }));
    }
  }

  private async opening(sessionId: string): Promise<{ cwd: string; settings: Record<string, string>; conversation: string; extraServers?: McpServerSpec[] }> {
    const settings = this.settings();
    const lent = this.lentOf(sessionId);
    // The model chosen in the chat's list, when it belongs to the way in the containers started on.
    const picked = this.record().spec.harness.id === GOOSE_IN_BOX.id ? this.pickedModelFor(this.get<string>(K.modelWay)) : null;
    if (picked && !lent?.model) settings[this.record().options.find(isModelOption)?.id ?? "model"] = picked;
    if (lent?.model) {
      const option = this.record().options.find((each) => isModelOption(each) && each.choices.some((choice) => choice.value === lent.model));
      if (option) settings[option.id] = lent.model;
    }
    const extraServers: McpServerSpec[] = [];
    const direct = lent && lent.connectors.length > 0 ? !(await this.internet()).locked : false;
    for (const connector of lent?.connectors ?? []) {
      if (connector.kind === "web") {
        // A service that needs no sign-in: called straight, or through the proxy for an agent whose internet is locked.
        extraServers.push({ type: "http", name: connector.name, url: direct ? connector.url : `http://${TOOLS_HOST}/mcp/${connector.name}`, headers: [] });
      } else if (connector.kind === "inside") {
        const env = JSON.parse((await this.vault.get(`lent/${sessionId}/${connector.name}`)) ?? "{}") as Record<string, string>;
        extraServers.push({ name: connector.name, command: connector.command, args: connector.args, env: Object.entries(env).map(([name, value]) => ({ name, value })) });
      }
    }
    return { cwd: IN_BOX.project, settings, conversation: sessionId, ...(extraServers.length > 0 && { extraServers }) };
  }

  /**
   * A job's model that the harness did not know of when the conversation opened, because the agent had not had one
   * before, is chosen in the open conversation, as on a person's own computer. Gives the options as they now are.
   */
  private async withLentModel(sessionId: string, harnessSessionId: string, options: HarnessOption[] | undefined): Promise<HarnessOption[] | undefined> {
    const model = this.lentOf(sessionId)?.model;
    const option = model && Array.isArray(options) ? options.find((each) => isModelOption(each) && each.choices.some((choice) => choice.value === model)) : undefined;
    if (!model || !option || option.value === model) return options;
    const reply = (await this.linkFor(sessionId)!.request("session.setOption", { sessionId: harnessSessionId, configId: option.id, value: model }).catch(() => null)) as { options?: HarnessOption[] } | null;
    return Array.isArray(reply?.options) && reply.options.length > 0 ? reply.options : options;
  }

  /** A web connector a job lent one of this agent's conversations, by its name, for a call through the proxy. */
  private lentWeb(name: string): (CloudConnector & { kind: "web" }) | null {
    for (const lent of Object.values(this.get<Record<string, { connectors: CloudConnector[] }>>(K.lent) ?? {})) {
      const found = lent.connectors.find((each) => each.name === name && each.kind === "web");
      if (found) return found as CloudConnector & { kind: "web" };
    }
    return null;
  }

  private settings(): Record<string, string> {
    const spec = this.record().spec;
    const settings: Record<string, string> = {};
    for (const [key, value] of Object.entries(spec.settings)) if (typeof value === "string") settings[key] = value;
    // Without this, a harness that decides by itself what is safe would never ask anything.
    const ask = this.made.harness.askMode;
    if (ask && spec.approvals !== "auto-all" && settings[ask.option] === undefined) settings[ask.option] = ask.value;
    return settings;
  }

  private briefing(spec: AgentSpec): string {
    // What each ecosystem the agent was given says it is for, under the same heading as on a person's own computer.
    const ecosystems = (this.get<string[]>(K.ecosystems) ?? []).flatMap((id) => {
      const ecosystem = ECOSYSTEMS.find((each) => each.id === id);
      return ecosystem ? [`${ecosystemHeading(ecosystem)}\n\n${ecosystem.instructions}`] : [];
    });
    return [
      `You are ${spec.name}, an agent run by Catervas in the cloud, in a container of your own.`,
      // An agent on Goose is Cato, and says so when asked what it is, as on a person's own computer (Cato build 2).
      ...(spec.harness.id === GOOSE_IN_BOX.id ? [catoNameLines(spec.name).join(" ")] : []),
      // How every agent carries itself, and the writing rules it obeys, under the same heading as on a person's own computer.
      ["## How you carry yourself", "", SOUL].join("\n"),
      // Cato's helpers: the models of the way in it starts on, as `delegate` takes them (card kcard_f47c6ac7d5).
      ...(spec.harness.id === GOOSE_IN_BOX.id ? [catoHelperLines(this.helperModels()).join("\n")] : []),
      `Your project folder is ${IN_BOX.project} and your home folder is ${IN_BOX.home}. Both are kept for you between conversations.`,
      "Your container sleeps when you have been idle for a few minutes and wakes with your next message. A command still running counts as work, so it is not cut short by sleep. What you push to GitHub is always safe; files in the project folder are saved every few minutes and before sleep.",
      // Which of Catervas's own tools goes with which request, and how to find what the workspace knows, as on a person's
      // own computer: the connector's instructions repeat it in fewer words, and each tool's description says the rest.
      ...(this.get<string | null>(K.groupId)
        ? [
            ["## Catervas's own tools for the person's work", "", ...workspaceToolGuide({ designSystem: true })].join("\n"),
            ["## What the workspace knows", "", ...WORKSPACE_KNOWLEDGE_GUIDE].join("\n"),
          ]
        : []),
      // The same signature as on a person's own computer, so that every pull request shows Catervas made it.
      `End the description of every pull request you open with this line, copied exactly, after an empty line, and put no other "Generated with" or "Generated by" line:\n\n${PR_SIGNATURE}`,
      ...ecosystems,
    ].join("\n\n");
  }

  /** The person whose message the agent is answering in a conversation, as the record says; none in a job's run. */
  private askedOf(sessionId: string | null): string | null {
    if (sessionId === null) return null;
    try {
      return this.store.lastPromptAuthor(this.agentId(), sessionId);
    } catch {
      return null;
    }
  }

  /**
   * A turn begins in a conversation: its id is kept until the reply ends, written in the logs with how long the
   * waking took, and told to the box program in the container, which writes it in its own lines from then on.
   */
  private async giveTurn(sessionId: string, turn: string, fields: Record<string, unknown>): Promise<void> {
    this.kv(K.turns, { ...(this.get<Record<string, string>>(K.turns) ?? {}), [sessionId]: turn });
    trace("agent", "given", { turn, agent: this.agentId(), session: sessionId, size: this.size(), ...fields });
    // A box program from before turn ids has no such address, which loses nothing but its lines' ids.
    await (this.driverFor(sessionId)?.post("/turn", { turn }) ?? Promise.resolve()).catch(() => undefined);
  }

  /**
   * A message with the note on what is going on in the workspace at its end, when it is the first message of a
   * conversation of an agent in a workspace, as on a person's own computer (manager.prompt). The workspace's object
   * writes the note, and leaves it empty for a run of a job.
   */
  private async withWorkspaceNote(sessionId: string, text: string): Promise<string> {
    const stub = this.workspace();
    // A command to the agent's program, such as /compact, is left as it is: what follows its name are its arguments.
    if (!stub || !takesWorkspaceNote(text) || this.store.hasUserMessage(this.agentId(), sessionId)) return text;
    const note = await stub.workspaceNoteFor(this.agentId(), sessionId).catch(() => "");
    return withWorkspaceNote(text, note);
  }

  private workspace() {
    const groupId = this.get<string | null>(K.groupId);
    return groupId ? this.env.WORKSPACES.get(this.env.WORKSPACES.idFromName(groupId)) : null;
  }

  /**
   * An open dashboard starts to follow the agent's chat over its workspace's live connection. From now on each new
   * event goes to the workspace, which sends it to the dashboards that follow. Gives the number of the last event
   * kept: everything after it will come over the connection.
   */
  async followChat(): Promise<number> {
    const agentId = this.agentIdOrNull();
    this.kv(K.watched, true);
    this.kv(K.watchedTimes, (this.get<number>(K.watchedTimes) ?? 0) + 1);
    return agentId ? this.store.maxSeq(agentId) : 0;
  }

  /** New events waiting to go to the workspace, and the sending of them under way. */
  private outgoing: StoredEvent[] = [];
  private forwarding: Promise<void> | null = null;

  /**
   * Send a new event to the workspace's object, for the dashboards that follow the agent's chat. Events are gathered
   * for a moment and sent together, one batch after another, so that they arrive in order. Nothing is sent while no
   * dashboard follows: the workspace answers how many follow, and at none the agent stops until one starts again.
   */
  private forward(stored: StoredEvent): void {
    if (this.get<boolean>(K.watched) !== true) return;
    this.outgoing.push(stored);
    if (this.forwarding) return;
    const sending = (async () => {
      while (this.outgoing.length > 0) {
        await new Promise((done) => setTimeout(done, FORWARD_MS));
        const batch = this.outgoing.splice(0);
        const stub = this.workspace();
        if (!stub) return;
        const times = this.get<number>(K.watchedTimes) ?? 0;
        const followers = await stub.agentEvents(this.agentId(), batch).catch(() => null);
        // A dashboard that started to follow while the batch was on its way is not forgotten.
        if (followers === 0 && (this.get<number>(K.watchedTimes) ?? 0) === times) {
          this.kv(K.watched, null);
          this.outgoing = [];
        }
      }
    })().finally(() => {
      this.forwarding = null;
    });
    this.forwarding = sending;
    this.ctx.waitUntil(sending);
  }

  /**
   * What one conversation says about the work on a card, for the opened card (card kcard_0ca36d0a96): its newest steps,
   * how its newest reply ended, when it last changed, and the texts that name a pull request. Read from the chat record
   * alone, so the agent's container is never woken for it. Null for a conversation the agent does not have.
   */
  /**
   * "What Cato sees" (daemon context/sees.ts), called by the workspace's object: the conversations whose runner is
   * connected now, and Goose's report of one of them. Neither wakes a sleeping container: a conversation whose
   * container sleeps is not running, and gives no numbers. Nothing is kept.
   */
  async openConversations(): Promise<{ sessionId: string; title: string | null; busy: boolean }[]> {
    if (this.agentIdOrNull() === null) return [];
    return this.sessions()
      .filter((session) => session.live)
      .sort((a, b) => Number(b.busy) - Number(a.busy) || b.lastActiveAt - a.lastActiveAt)
      .map((session) => ({ sessionId: session.id, title: session.title, busy: session.busy }));
  }

  /**
   * Wake this agent's container for the code map's read (card kcard_4822908a4a; codemap.ts), before the workspace's
   * object asks GitHub for the tarball, so that no download waits while the container starts and brings its saves
   * back. The wake starts the agent's program with no message, so it asks no model. If the agent waited for a place,
   * the notices and job runs that waited with it go now, as at any wake, and those can start replies.
   */
  async readyForCodemap(): Promise<Answer<true>> {
    return guarded(async () => {
      // With a container for each conversation, the agent's own never starts, and no conversation is this work's.
      if (this.perConversation()) throw new CatervasError(409, "This deployment gives each conversation its own container, and Catervas cannot build a code map there yet.");
      if (!this.box) throw new CatervasError(503, "This deployment gives agents no containers, so Catervas cannot build a code map here.");
      await this.serial(() => this.wake("the code map"));
      return true as const;
    });
  }

  /**
   * Read one commit of a repository for the code map in this agent's container, after `readyForCodemap`. The tarball
   * goes through as it arrives, so neither object holds the repository. The container unpacks and parses it with
   * tree-sitter, which a Worker cannot run, and calls no model.
   */
  async readCodemap(tarball: ReadableStream<Uint8Array>): Promise<Answer<unknown>> {
    return guarded(async () => {
      if (this.perConversation() || !this.driver) throw new CatervasError(409, "This agent's container cannot read for the code map.");
      // Woken a moment ago; a container that stopped since is woken again.
      await this.serial(() => this.wake("the code map"));
      return this.driver.codemap(tarball);
    }).finally(() => tarball.cancel().catch(() => undefined));
  }

  /**
   * Run a command for the fixed steps around Cato's work on a card (daemon context/fixed-steps.ts), in the container
   * that holds the card's conversation, as the agent's own commands run there: with its GitHub sign-in through the
   * proxy, in its home folder. A container that does not run is not woken: the steps run after a reply or during a tool
   * call, when it runs. The box keeps no time limit of its own, so `timeout` stops a command that runs too long.
   */
  async runForCard(sessionId: string | null, command: string, args: string[], cwd: string, timeoutMs: number): Promise<{ code: number | null; output: string; notRun?: boolean }> {
    const record = this.record();
    const driver = sessionId !== null ? this.driverFor(sessionId) : this.perConversation() ? null : this.driver;
    if (!driver || (!this.perConversation() && this.box?.running !== true)) return { code: null, output: "The agent's container does not run.", notRun: true };
    const own = Object.fromEntries(Object.entries(this.made.env(record.spec)).filter(([name]) => name.startsWith("GH_") || name.startsWith("GIT_")));
    return driver.run(record.spec, "timeout", [String(Math.max(1, Math.ceil(timeoutMs / 1000))), command, ...args], { cwd, env: { ...own, HOME: IN_BOX.home } });
  }

  /**
   * Write the workspace's context files again into each awake container of this Cato, after a file of the Context
   * center changed, so that a running conversation follows the change at its next step. Nothing is woken: a container
   * that sleeps gets the files when its next conversation opens (deliverContext).
   */
  async refreshContext(): Promise<void> {
    const agentId = this.agentIdOrNull();
    if (agentId === null || this.record().spec.harness.id !== GOOSE_IN_BOX.id) return;
    for (const session of this.sessions().filter((each) => each.live)) {
      const awake = this.perConversation() ? this.chatLinked(session.id) : this.box?.running === true;
      if (!awake) continue;
      await this.deliverContext(session.id);
      // One container holds every conversation of the agent, so one write serves them all.
      if (!this.perConversation()) return;
    }
  }

  async contextReport(sessionId: string): Promise<unknown | null> {
    const agentId = this.agentIdOrNull();
    const stored = agentId === null ? null : this.store.getSession(agentId, sessionId);
    if (!stored) return null;
    const link = this.perConversation() ? (this.chatLinked(sessionId) ? this.linkFor(sessionId) : null) : this.box?.running === true ? this.link : null;
    if (!link || link.isClosed || stored.epoch !== this.epochOf(sessionId)) return null;
    const answer = (await link.request("session.contextReport", { sessionId: stored.harnessSessionId })) as { report?: unknown } | undefined;
    // A runner from before this request answers nothing for it.
    return answer?.report;
  }

  async cardConversationFacts(sessionId: string): Promise<CardConversationFacts | null> {
    const agentId = this.agentIdOrNull();
    if (agentId === null || !this.store.getSession(agentId, sessionId)) return null;
    const events = this.store.cardWorkEvents(agentId, sessionId);
    const end = events.lastEnd?.event.type === "turn.end" ? { reason: events.lastEnd.event.reason, at: events.lastEnd.ts } : null;
    return {
      steps: events.steps?.event.type === "plan.update" ? events.steps.event.steps : [],
      lastEnd: end,
      lastTs: events.lastTs,
      pullTexts: events.pullTexts,
    };
  }

  /** What the agent's events add to its workspace's record, with its tool calls under way between their start and end. */
  private readonly activityNotes = new ActivityNotes((callId) => {
    // The object may have been put away while the call ran, so its start is read from the newest calls kept.
    const found = this.store.recentEventsOfType(this.agentId(), "tool.call", 100).find((each) => each.event.type === "tool.call" && each.event.id === callId);
    return found?.event.type === "tool.call" ? { name: found.event.name, kind: found.event.kind, input: found.event.input } : null;
  }, { gitHub: true });

  /**
   * Send one entry of the record to the workspace's object, with the account of the outside service where the person's
   * sign-in named one. The record must never stop the agent's work, so a failure is only written in the log.
   */
  private async tellActivity(draft: ActivityDraft, sessionId: string | null): Promise<void> {
    const { connector, ...entry } = draft;
    const account = connector
      ? await this.connections.accountOf(connector).catch(() => null)
      : entry.kind === "github"
        ? await this.gitHubLogin().catch(() => null)
        : undefined;
    try {
      await this.workspace()!.agentActivity(this.agentId(), { ...entry, ...(account !== undefined && { account }), sessionId });
    } catch (error) {
      console.error(`The workspace's record could not be written: ${(error as Error).message}`);
    }
  }

  /**
   * The GitHub account the agent acts as, by its login: its own sign-in when it has one, otherwise its workspace's, as
   * `gitHubToken` chooses. Null when GitHub did not say who signed in.
   */
  private async gitHubLogin(): Promise<string | null> {
    if (this.vault.entry("github-token")) return this.connections.gitHubAccount()?.login ?? null;
    return (await this.workspace()?.gitHubStatus())?.login ?? null;
  }

  /** Tell the workspace's object how the agent stands, for its list of agents and its notices. */
  private async tellWorkspace(): Promise<void> {
    const stub = this.workspace();
    if (!stub) return;
    const view = await this.view();
    const atAsk = this.categoriesAtAsk();
    // The requests people answered lately go with the view, so that the Inbox reads them from the workspace.
    const answered = answeredFrom(
      { id: view.id, name: view.name },
      this.store.recentEventsOfType(view.id, "permission.request", 500),
      this.store.recentEventsOfType(view.id, "permission.answered", 50),
    );
    await stub
      .agentChanged(view.id, {
        id: view.id,
        name: view.name,
        state: view.state,
        // With a container for each conversation, Catervas's notices and job runs go to a conversation's container,
        // which wakes for them, so the workspace sees the agent as running, never as asleep (trap 4 of the build plan).
        asleep: this.perConversation() ? false : view.asleep,
        busy: this.busy(),
        asking: view.pendingPermissions.length > 0,
        askingIn: [...new Set(view.pendingPermissions.flatMap((each) => (each.sessionId ? [each.sessionId] : [])))],
        harness: view.harness,
        // A sleeping agent is woken with the tool a job's step is reported with, so only a running one can lack it.
        jobsTools: this.proxy() && (view.asleep || this.get<boolean>(K.jobsTools) === true),
        approvals: view.approvals,
        questions: this.requests().filter((each) => each.own).map((each) => each.id),
        sessions: this.store.listSessions(view.id).map((session) => session.id).slice(-200),
        jobsOnly: view.jobsOnly,
        atAsk,
      }, view, answered)
      .then(() => (this.atAskTold = JSON.stringify(atAsk)))
      .catch(() => undefined);
  }
}

