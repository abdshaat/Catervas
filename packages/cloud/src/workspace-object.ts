import type { CardPack, CardsReceived, Mover } from "../../daemon/src/kanban-moves.js";
import { DurableObject } from "cloudflare:workers";
import type { GroupSpec, HttpFetch, ModelAtLimit, ModelCapability, ModelCenterView, ModelSource } from "@catervas/core";
import { runCapabilityChecks, untestedResults } from "@catervas/core";
import { workspaceFactoryTools } from "../../daemon/src/factory/tools.js";
import { recordFailedAttempt, type ContextLearn } from "../../daemon/src/context/learn.js";
import { FixedSteps } from "../../daemon/src/context/fixed-steps.js";
import { IN_BOX } from "./cloudflare-driver.js";
import { FactoryRunner } from "../../daemon/src/factory/execute.js";
import { deliver, reportWriter, type GitHubGet } from "../../daemon/src/factory/deliver.js";
import { giveRepairCard, RepairTools } from "../../daemon/src/factory/repair.js";
import { ImprovementTools, syncAllImprovements } from "../../daemon/src/factory/improvement.js";
import { DeploymentTools } from "../../daemon/src/factory/deployment.js";
import { adapterOf, nodeHttp } from "../../daemon/src/model-checks.js";
import type { PickSource } from "./model-picks.js";
import { MAX_FILE_BYTES, tooLarge } from "../../daemon/src/files.js";
import type { KanbanPerson } from "../../daemon/src/kanban.js";
import type { GroupView } from "../../daemon/src/manager-shared.js";
import { answerFetch } from "../../daemon/src/routes-fetch.js";
import { RouteTable } from "../../daemon/src/routes.js";
import { overviewSources, registerWorkspaceMcp } from "../../daemon/src/workspace-mcp.js";
import { ContextCenter } from "../../daemon/src/context/context-center.js";
import { cardPeer, proposalOrigin } from "../../daemon/src/context/proposals.js";
import { conversationCards } from "../../daemon/src/context/card-progress-tools.js";
import { workspaceNote } from "../../daemon/src/workspace-context.js";
import { clientExport, exportSourceOf } from "../../daemon/src/workspace-export.js";
import { registerWhiteboardMcp, type WhiteboardHost } from "../../daemon/src/whiteboard-mcp.js";
import { registerJobsMcp } from "../../daemon/src/jobs-mcp.js";
import { JOB_QUESTION, type JobStatus } from "../../daemon/src/job-runs.js";
import { UnreachableProjectFolder, type ProjectFolder } from "../../daemon/src/project-folder.js";
import type { HarnessOption, StoredEvent, ToolKind, WorkspaceActivity } from "@catervas/core";
import { BoardDoc, EMPTY_BOARD, MAX_ATTACHMENT_BYTES } from "@catervas/core";
import { CatervasError } from "../../daemon/src/errors.js";
import type { Usage, Verdict } from "../../daemon/src/sockets.js";
import { holderOf, type ConversationBoxObject } from "./conversation-box.js";
import type { GoalView, TurnNews } from "../../daemon/src/notices.js";
import { Accounts, type PlaceKind } from "./accounts.js";
import { agentsFromMirror, mirrorSpec, type AgentMirror, type AgentsDoor } from "./agents-door.js";
import type { AgentObject, Answer, CloudAgentView } from "./agent-object.js";
import { withFirstReaders, type AnsweredApproval } from "./inbox.js";
import { TOLD_OF_A_PLACE, type ContainerCountObject } from "./container-count.js";
import { AlarmWakeups } from "./alarm-wakeups.js";
import { cloudJobHost, jobClock, type LentConnector } from "./job-host.js";
import { cloudJobConnector, cloudJobShelf } from "./ecosystems.js";
import { isModelOption } from "./model-choices.js";
import { R2FileBytes } from "./file-bytes.js";
import { LoggedUsageLine, type CloudLimits } from "./sockets.js";
import { costOf, dollars, freshSpending, mayCall, monthOf, WARN_SHARE, type ModelUse, type PriceTable, type SpendingState } from "./spending.js";
import { objectSql } from "./sql-object.js";
import { ObjectVault, type VaultEntry } from "./vault.js";
import { AgentConnections, gitHubConfigOf, type Send } from "./agent-connections.js";
import { Workspace, type WorkspaceNews } from "./workspace.js";
import { BlockerVerifier, hostChecks } from "../../daemon/src/factory/blockers.js";
import { centerHasUsableSource, CENTER_WORDS, CloudModelCenter, cloudModelKeyFrom, type CenterRoute, type CenterSignIn, type ModelCredential, type ModelKeyKind, type ModelWay, type NoCredential } from "./model-center-cloud.js";
import { chatGptAccountName, ChatGptRenewalError, needsRenewal, parseChatGptTokens, renewChatGpt, type ChatGptTokens } from "../../daemon/src/chatgpt-pass.js";
import { workspaceRoutes } from "./workspace-routes.js";
import { cardsTouched, cloudCardWork, cloudCardWorkMarks, type CardWorkSource, type KeptEnd } from "./card-work-cloud.js";
import { ConnectorSignIn, type PendingSignIn, type PendingSignIns } from "../../daemon/src/oauth.js";
import { respond } from "../../daemon/src/mcp-server.js";
import { SEARCH_CONSOLE, SEARCH_CONSOLE_INSTRUCTIONS, SEARCH_CONSOLE_TOOLS, SEARCH_CONSOLE_URL, VISIBILITY_SIGN_IN, callSearchConsoleTool, keepVisibilitySignIn, searchConsoleRequest } from "../../daemon/src/search-console.js";
import { forgetVisibilitySecrets, handOverJobsFromVisibility } from "../../daemon/src/jobs-from-visibility.js";
import { SEARCH_CONSOLE_SCOPE } from "../../daemon/src/sign-in-limits.js";
import { SIGN_IN_RELAY_URL, SignInRelay } from "../../daemon/src/sign-in-relay.js";
import { GoogleApp } from "../../daemon/src/google.js";
import { DomainMail } from "../../daemon/src/domain-mail.js";
import { registerDomainMailRoutes } from "../../daemon/src/domain-mail-routes.js";
import { DesignSystem } from "../../daemon/src/design-system.js";
import { registerDesignSystemRoutes } from "../../daemon/src/design-system-routes.js";
import { registerCloudContext } from "./context.js";
import { registerCloudCodemap } from "./codemap.js";
import { registerCatoSeesRoutes } from "../../daemon/src/context/sees.js";
import { contextHomeFiles, type ContextHome } from "../../daemon/src/context/delivery.js";
import { chatAgentOf } from "../../daemon/src/notices.js";
import type { Wakeups } from "../../daemon/src/wakeups.js";
import { ObjectSecrets, vaultKeyBytes } from "./vault.js";
import { WELCOME_PAGE_EMOJI, WELCOME_PAGE_NAME, welcomePageMarkdown } from "../../daemon/src/welcome-page.js";
import { createKnowledgeBase } from "../../daemon/src/knowledge-base.js";
import { layOutSpace, readyMadeSpace, type ReadyMadeSpaceId } from "../../daemon/src/ready-made-spaces.js";
import { parseJobSave } from "../../daemon/src/job-book.js";
import type { ItemChange, ShownItem } from "../../daemon/src/workspace-mcp.js";

/** What the cloud host's Worker and objects are given by Cloudflare, under these names. */
export interface CloudEnv {
  /** The account database, on D1. */
  ACCOUNTS: D1Database;
  /** Workspaces' pictures, and later agents' saved files, in R2. */
  FILES: R2Bucket;
  /** One object for each workspace. */
  WORKSPACES: DurableObjectNamespace<WorkspaceObject>;
  /** One object for each agent, with its container. A deployment without agents leaves it out. */
  AGENTS?: DurableObjectNamespace<AgentObject>;
  /**
   * One object for each conversation that has a container of its own, and "on" to give every new conversation one
   * (owner, 9 December 2026). Left out, an agent's conversations share the container of its object, as before.
   */
  CONVERSATION_BOXES?: DurableObjectNamespace<ConversationBoxObject>;
  CHAT_CONTAINERS?: string;
  /** The one count of awake containers for the whole deployment, and the most that may be awake at once. */
  CONTAINER_COUNT?: DurableObjectNamespace<ContainerCountObject>;
  CONTAINER_CEILING?: string;
  /** The largest size an agent moves itself up to after running out of memory. Left out, standard-2 (gap 1). */
  AGENT_SIZE_CAP?: string;
  /** The most agents one workspace may have. Left out, 10 (production plan, gap 11 of the cloud audit). */
  AGENTS_PER_WORKSPACE?: string;
  /**
   * The most containers that may be awake at once in one workspace, and in one organisation across its workspaces,
   * so that one busy workspace or company cannot make every other one wait. Left out, there is no such cap. The
   * numbers are the deployment's to give (the owner chose 5 and 15 for the cloud, 4 December 2026).
   */
  WORKSPACE_CONTAINER_CEILING?: string;
  ORGANISATION_CONTAINER_CEILING?: string;
  /** The key that locks every object's vault: 32 random bytes in base64, as a secret of the deployment. */
  VAULT_KEY?: string | { get(): Promise<string> };
  /**
   * Catervas's own app on GitHub, for an agent's GitHub sign-in: its public client ID, and its secret, a secret of the
   * deployment, which renews a sign-in when GitHub ends it after some hours. GitHub's addresses, which the tests change.
   */
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string | { get(): Promise<string> };
  GITHUB_WEB_URL?: string;
  GITHUB_API_URL?: string;
  /** "on" where a person may use their own Claude subscription, signed in inside an agent's container. */
  CLAUDE_SUBSCRIPTIONS?: string;
  /** The most invitations one person may send in a day, in every workspace. Left out, 20 (production plan, gap 2). */
  INVITATIONS_PER_DAY?: string;
  /**
   * "on" where the workspace's model key may be a Claude subscription token, made with `claude setup-token`, in place
   * of an API key. On staging for the owner's own testing (owner, 2026-11-21), and on production for invited testers,
   * for a limited time (owner, 2026-12-08).
   */
  CLAUDE_SUBSCRIPTION_TOKENS?: string;
  /**
   * The model and effort every Claude Code agent of the deployment starts on, unless a person chooses another for
   * the agent. The test copies set the cheapest, "haiku" and "low", by the owner's rule of 2026-11-21 that every
   * test on the cloud runs on the cheapest model at the lowest effort.
   */
  AGENT_MODEL?: string;
  AGENT_EFFORT?: string;
  /** Catervas's sign-in relay, through which a workspace signs in to Google and Cloudflare. Left out, auth.catervas.com. */
  SIGN_IN_RELAY_URL?: string;
  /** The Catervas mail Worker, which keeps the email of a workspace's own domains. Left out, mail.catervas.com. */
  CATERVAS_MAIL_URL?: string;
}

/** The pieces a deployment plugs into a workspace's object. Each has a built-in piece. */
export interface WorkspacePieces {
  limits: CloudLimits;
  usage: Usage;
  /** The workspace's agents, as Catervas's notices reach them. */
  agents: AgentsDoor;
  /** The prices of the models, which turn the tokens a call used into money. The deployment gives them. */
  prices: PriceTable;
  /**
   * The most containers awake at once in this workspace, and in its organisation. The built-in piece reads
   * `WORKSPACE_CONTAINER_CEILING` and `ORGANISATION_CONTAINER_CEILING`; a cap left out does not apply.
   */
  containerCaps: { workspace?: number; organisation?: number };
  /**
   * The organisation a workspace belongs to, whose containers are counted together. The cloud has no organisations
   * yet (their plan waits), so the built-in piece answers null and the organisation's cap does not apply.
   */
  organisationOf(groupId: string): Promise<string | null>;
  /** How a call leaves for a service on the internet, such as GitHub's sign-in. The tests give a stand-in. */
  send?: Send;
}

/** A positive whole number from a deployment's setting, or nothing. */
function settingNumber(value: string | undefined): number | undefined {
  const number = Number(value);
  return value !== undefined && value !== "" && Number.isInteger(number) && number > 0 ? number : undefined;
}

/**
 * What a person reads when a waking is refused for a cap. `wakeRefusal` in `agent-object.ts` adds what happens next:
 * that a message waits and the agent wakes by itself, or, for a waking that nothing waits on, to try again later.
 */
export const CAP_WORDS = {
  workspace: (most: number) => `This workspace already has ${most} agents awake, which is as many as it may have at once.`,
  organisation: (most: number) => `Your organisation already has ${most} agents awake across its workspaces, which is as many as it may have at once.`,
  deployment: "Catervas in the cloud has as many agents awake as it may have at once just now.",
};

/** A notice for one person, shown in their Inbox, such as the warning that most of the spending limit is used. */
export interface Notice {
  id: string;
  personId: string;
  kind: "spending.warning" | "spending.reached";
  text: string;
  at: number;
}

/** The workspace's spending as the dashboard is told it. Money is in US dollars. */
export interface SpendingView {
  month: string;
  limitUsd: number | null;
  usedUsd: number;
  calls: number;
  tokens: SpendingState["tokens"];
  /** True once the month's spending has reached the limit, so that model calls are refused. */
  reached: boolean;
  /** Whether the deployment has prices to count in money. */
  priced: boolean;
}

/** A piece of work whose refusal travels back to the Worker with its status, as the agents' objects answer. */
async function guarded<T>(work: () => Promise<T>): Promise<Answer<T>> {
  try {
    return { value: await work() };
  } catch (error) {
    return { refused: { status: error instanceof CatervasError ? error.status : 502, message: (error as Error).message } };
  }
}

/** The repositories every agent of the workspace may work on, set on the workspace's GitHub panel. */
const GITHUB_REPOSITORIES = "github.repositories";
/** When the agents of a workspace that was signed in for Visibility were given the Search Console connector. */
const SEARCH_CONSOLE_GIVEN_KEY = "search-console.given";

/** The key under which the time of each agent's last finished reply is kept, followed by the agent's id. */
const REPLIED = "onboarding.replied.";

export type { ModelKeyKind };

/** One change an Owner makes to the Model center, as the Worker passes it on after checking it. */
export type ModelCenterChange =
  | { do: "add"; key: string; kind: "anthropic" | "claude" | "openrouter"; label?: string }
  | { do: "rename"; source: string; label: string }
  | { do: "try-again"; source: string }
  | { do: "remove"; source: string }
  | { do: "order"; order: string[] }
  | { do: "at-limit"; atLimit: ModelAtLimit }
  | { do: "test"; source: string };

/** Why an agent's model call is refused when the only key kept is a subscription token that the deployment no longer takes. */
export const TOKEN_NOT_TAKEN =
  "This workspace's Model center holds only Claude subscription tokens, and this Catervas no longer takes those. An Owner must add an Anthropic API key in the Model center, in the workspace's Settings.";

/** Which kind a model key is, from how Anthropic begins each kind. */
export function modelKeyKind(key: string): ModelKeyKind {
  return key.startsWith("sk-ant-oat") ? "subscription-token" : "api-key";
}

export const MODEL_KEY_WORDS = { tokensOff: CENTER_WORDS.tokensOff, neither: CENTER_WORDS.unknown } as const;

/**
 * A model key as a person pasted it, checked. The Worker checks it before passing it on, because a refusal thrown
 * inside an object reaches the Worker only as a failure, without its words. The cloud sends model calls only to
 * Anthropic, so it takes an Anthropic API key (any key that begins with sk-ant-, such as sk-ant-api or sk-ant-usr)
 * or, where the deployment takes them, a Claude subscription token.
 */
export function modelKeyFrom(key: unknown, tokens = false): string {
  return cloudModelKeyFrom(key, tokens).key;
}

/**
 * The headers the Worker passes a call on with, once it has found the person and checked the call. The people header
 * holds only the caller, with their name and role, as a list of one. The object keeps the workspace's whole list
 * itself (`setPeople`), so that a call's size and cost do not grow with the number of people.
 */
export const PERSON_HEADER = "x-catervas-person";
export const PEOPLE_HEADER = "x-catervas-people";

/** Where among the object's own values the people of the workspace, and the containers running, are kept. */
const PEOPLE_KEY = "catervas.people";
/** The address people last reached the workspace at, such as https://app.catervas.com. */
const ORIGIN_KEY = "catervas.origin";
const RUNNING_KEY = "catervas.containers-running";
/** The agents refused a waking for the workspace's cap, oldest first. Each is told when a place frees. */
const WAITING_KEY = "catervas.containers-waiting";
const AGENTS_KEY = "catervas.agents";
/** The requests people answered lately, by agent, which each agent sends with its view, for the Inbox. */
const ANSWERED_KEY = "catervas.answered.";
/**
 * Where each agent's last view is kept, one key per agent, so that the list of agents is answered from here in one
 * call however many agents there are (scaling step 3, 3 December 2026). A key each, because the views of 1000 agents
 * in one value would pass what one stored value may hold.
 */
const VIEW_KEY = "catervas.agent-view:";
/** How the newest reply ended in each card conversation of an agent, one key per agent, for the cards' work (card kcard_0ca36d0a96). */
const CARD_ENDS_KEY = "catervas.card-ends:";
const PLACE_KEY = (id: string) => `catervas.place.${id}`;
/** Why a workspace's notices are held when its spending limit is reached, so that raising the limit lets only that hold go. Kept as it was worded before, so that a hold made then is still known. */
const LIMIT_HOLD = "The workspace has used its spending limit for the month. An Owner can raise it.";
const SPENDING_KEY = "catervas.spending";
/** The notices each agent accepted. The name is the one these were kept under before workspaces held one agent. */
const ACCEPTED_KEY = "catervas.team-accepted";
const NOTICES_KEY = "catervas.notices";
/** The choices each agent program of this workspace last listed, by the program's id; see `harnessChoices`. */
const CHOICES_KEY = "catervas.harness-choices";

/** Where in the workspace's vault a job keeps one key of one of its connectors. */
const jobKey = (jobId: string, connector: string, key: string) => `job/${jobId}/${connector}/${key}`;

/** The choices an agent program listed, with the value of each that no agent had chosen: the program's own. */
export interface HarnessChoices {
  options: HarnessOption[];
  defaults: Record<string, string>;
}
/** How the id of an approval request begins when Catervas itself asks it, and not the harness, as on the daemon. */
export const OWNER_QUESTION = "catervas-ask-";

/**
 * Where the Catervas mail Worker sends its notice of each new email for one workspace, with the workspace's push token,
 * a secret only the workspace and its mailbox know. The Worker answers it before any sign-in, and the workspace's
 * object checks the token. Cloudflare Access lets this path through without a sign-in.
 */
export const MAIL_PUSH_PREFIX = "/api/mail-in/";
export function mailPushPath(groupId: string, token: string): string {
  return `${MAIL_PUSH_PREFIX}${encodeURIComponent(groupId)}/${encodeURIComponent(token)}`;
}
/** Catervas's own tools for agents, by the last part of their address at `http://catervas.internal`. */
export const AGENT_TOOLS = ["workspace", "whiteboard", "jobs"] as const;

/** What an open dashboard's connection keeps with it, through the object being put away: whose it is, and the agents whose chat it follows. */
interface StreamAttachment {
  personId?: string;
  following?: string[];
}

/** The most agents one dashboard follows at once. */
const MOST_FOLLOWED = 4;

/**
 * One workspace's Durable Object: a small program with its own SQLite database, which costs nothing while it is
 * put away. It keeps the workspace part of the store, and over it the daemon's own board of cards, pages,
 * spreadsheets, whiteboards, pictures, notices and goal (see `Workspace`). The Worker passes it the calls
 * for its workspace, already checked, with the person who made each one.
 *
 * - Its one alarm serves every wake-up the notices and the job scheduler ask for.
 * - Each open dashboard has one WebSocket to it, accepted so that Cloudflare can put the object away while the
 *   connection is idle and wake it for the next message: an idle connection is not charged. A "ping" is answered
 *   "pong" by Cloudflare itself, without waking the object.
 * - It counts its workspace's running containers, and asks the limits socket, with that count, before one wakes.
 *
 * A deployment gives the pieces of its own by extending this class and overriding `pieces`.
 */
/** How long after a job's hourly limit frees a place the alarm looks again for the emails that wait. */
const EMAIL_JOB_LOOK_LATER_MS = 1_000;

export class WorkspaceObject extends DurableObject<CloudEnv> {
  private readonly workspace: Workspace;
  private readonly wakeups: AlarmWakeups;
  private readonly routes: RouteTable;
  private readonly accounts: Accounts;
  private readonly limits: CloudLimits;
  private readonly prices: PriceTable;
  private readonly caps: WorkspacePieces["containerCaps"];
  private readonly organisationOf: WorkspacePieces["organisationOf"];
  /** The workspace's secrets, sealed under the deployment's vault key. */
  private readonly vault: ObjectVault;
  /** The Model center, made when first used. */
  private models: CloudModelCenter | null = null;
  /** The routes of Catervas's own tools for agents, made the first time an agent calls one. */
  private agentTools: RouteTable | null = null;
  /** Notes to the account database not yet written, waited for before a call is answered. */
  private readonly notes: Promise<unknown>[] = [];
  /**
   * Questions Catervas put to a person for an agent, such as whether to delete a spreadsheet, waiting for the
   * answer. Kept while the object is awake only: a question whose object was put away meanwhile is answered "no".
   */
  private readonly ownerQuestions = new Map<string, (allowed: boolean) => void>();
  /** The workspace's sealed vault, read and written at once, once the deployment's key is read. */
  private secretsMade: ObjectSecrets | null = null;
  /** The workspace's own sign-ins to services through Catervas's sign-in relay, made once the vault opens. */
  private signInMade: ConnectorSignIn | null = null;
  /** The Design System app: the workspace's library of design systems, which people and agents read and change. */
  private readonly designSystem: DesignSystem;
  private readonly context: ContextCenter;
  private readonly contextLearn: ContextLearn;
  /** The fixed steps around Cato's work on a card (daemon context/fixed-steps.ts), run in the agent's container. */
  private readonly fixedSteps: FixedSteps;
  /** The mail of the workspace's own domains, made the first time it is asked for, once the vault opens. */
  private domainMailMade: Promise<DomainMail> | null = null;
  /** The alarm's wake-up that looks again when the hourly limit of a job that wakes for each email frees a place. */
  private readonly emailJobWakeups: Wakeups;

  constructor(ctx: DurableObjectState, env: CloudEnv) {
    super(ctx, env);
    const pieces = this.pieces();
    this.limits = pieces.limits;
    this.prices = pieces.prices;
    this.caps = pieces.containerCaps;
    this.organisationOf = pieces.organisationOf;
    this.vault = new ObjectVault(ctx.storage.kv, () => env.VAULT_KEY);
    this.accounts = new Accounts(env.ACCOUNTS);
    this.wakeups = new AlarmWakeups(() => this.workspace.store, {
      set: (at) => void ctx.storage.setAlarm(at),
      clear: () => void ctx.storage.deleteAlarm(),
    });
    const clock = jobClock(this.wakeups.wakeupsFor, () => this.workspace.store);
    this.workspace = new Workspace({
      db: objectSql(ctx.storage),
      bytes: new R2FileBytes(env.FILES),
      limits: pieces.limits,
      usage: pieces.usage,
      agents: pieces.agents,
      jobHost: cloudJobHost(() => this.mirrors(), env.AGENTS, (work) => ctx.waitUntil(work), (jobId, names) => this.lendJobConnectors(jobId, names)),
      wakeups: clock.wakeupsFor,
      jobsChanged: () => clock.again(),
      jobExtras: {
        models: (agentId) => this.modelsOf(agentId),
        heldKeys: (jobId, connector) => this.vault.names(jobKey(jobId, connector, "")).map((name) => name.slice(jobKey(jobId, connector, "").length)),
        setKey: async (jobId, connector, key, value) => {
          if (value === "") this.vault.remove(jobKey(jobId, connector, key));
          else await this.vault.set(jobKey(jobId, connector, key), value, null);
        },
        forget: (jobId) => {
          for (const name of this.vault.names(`job/${jobId}/`)) this.vault.remove(name);
        },
      },
      people: () => ctx.storage.kv.get<KanbanPerson[]>(PEOPLE_KEY) ?? [],
      // The categories runs of the job asked about, as far as its agent's object last said they are still at Ask.
      accessNeeds: (jobId, runnerId) => {
        const atAsk = this.mirrors()[runnerId]?.atAsk ?? [];
        return this.workspace.store
          .jobAccessAsks(jobId)
          .flatMap(({ connector, category }) => atAsk.filter((each) => each.connector === connector && each.category === category));
      },
      tell: (news) => this.tell(news),
      made: (places) => this.note(places),
      keepAlive: (work) => ctx.waitUntil(work),
    });
    // Each software factory run follows its epic's board (card kcard_4f38e34dcf). Catervas Cloud keeps no spending
    // per agent yet, so a run's budget cannot be measured here and is not enforced.
    this.factoryRunner = new FactoryRunner(this.workspace.store, () => this.workspace.kanban);
    this.workspace.kanban.setRunHooks(this.factoryRunner.hooks());
    this.routes = workspaceRoutes(this.workspace, {
      factoryRunner: this.factoryRunner,
      marks: (groupId) => cloudCardWorkMarks(this.cardSource(), groupId, this.workspace.kanban.finishedColumnId(groupId)),
      work: (groupId, card) =>
        cloudCardWork(
          this.cardSource(),
          card,
          this.workspace.kanban.isFinishedColumn(groupId, card.columnId),
          async (agentId, sessionId) => (env.AGENTS ? env.AGENTS.get(env.AGENTS.idFromName(agentId)).cardConversationFacts(sessionId) : null),
          (agentId, sessionId, end) => this.keepCardEnd(agentId, sessionId, end),
        ),
      // Every agent of a Cloud workspace works with the workspace's own GitHub sign-in; none listed means every one.
      factoryReadiness: async () => {
        const github = await this.gitHubStatus();
        const center = await this.modelCenterView();
        return {
          github: { signedIn: github.signedIn, repositories: github.repositories.length > 0 ? github.repositories : null },
          models: center.order
            .flatMap((id) => center.sources.filter((each) => each.id === id))
            .map((each) => ({ label: each.label, usable: each.capability?.usable ?? null, testable: adapterOf(each.kind, this.modelHttp) !== null })),
        };
      },
    });
    // A blocker the person says is done is checked, and its agent told once (card kcard_2924ec8328).
    new BlockerVerifier({
      kanban: this.workspace.kanban,
      tell: (groupId, agentId, words, shown, about) => this.workspace.notices.tellAboutCard(groupId, agentId, words, shown, about),
      checks: hostChecks({
        modelReady: () => centerHasUsableSource(this.ctx.storage.kv),
        githubConnected: (groupId) => this.workspace.spec().id === groupId && this.workspace.spec().github != null,
      }),
    });
    // The Design System app (design-system.ts), in the workspace's own database. A suggestion goes to the workspace's
    // agent you talk to, as a card given to it.
    this.designSystem = new DesignSystem(this.workspace.store, this.workspace.kanban, (groupId) => {
      const agent = chatAgentOf(pieces.agents.members(groupId));
      return agent ? { id: agent.id, name: agent.name } : null;
    });
    // The Design System's routes, the same as a person's own computer serves (design-system-routes.ts), with the same
    // closed frame and its own protective headers for each mockup (card kcard_aa0d84a057).
    registerDesignSystemRoutes(this.routes, {
      designSystem: (id) => {
        this.workspace.mustBe(id);
        return this.designSystem;
      },
      whoAsks: (request) => {
        const id = request.person?.id;
        if (!id) throw new CatervasError(401, "Not signed in.");
        const known = (ctx.storage.kv.get<KanbanPerson[]>(PEOPLE_KEY) ?? []).find((person) => person.id === id);
        return { id, name: known?.name ?? "Owner" };
      },
    });
    // The Context center (context.ts): the same store and routes as a person's own computer, in this object's storage.
    ({ context: this.context, learn: this.contextLearn } = registerCloudContext(this.routes, {
      workspace: this.workspace,
      people: () => ctx.storage.kv.get<KanbanPerson[]>(PEOPLE_KEY) ?? [],
      wakeupsFor: this.wakeups.wakeupsFor,
    }));
    // A saved or approved change reaches each awake Cato of the workspace at its next step, as on a person's own
    // computer: Goose reads its instruction files again before every call to the model. A sleeping container is
    // never woken for it; it gets the files when its next conversation opens.
    this.context.onChanged(() => {
      const agents = env.AGENTS;
      const spec = this.workspace.specOrNull();
      if (!agents || !spec) return;
      for (const member of this.workspace.members(spec.id).filter((each) => each.harness.id === "goose")) {
        ctx.waitUntil(agents.get(agents.idFromName(member.id)).refreshContext().catch(() => undefined));
      }
    });
    // The fixed steps around Cato's work on a card: verify, the finish refusal, the forgotten pull request and the
    // repair limit (daemon context/fixed-steps.ts). Their commands run in the container of the card's conversation.
    this.fixedSteps = new FixedSteps(
      {
        groupOf: (agentId) => {
          const spec = this.workspace.specOrNull();
          return spec && this.workspace.members(spec.id).some((member) => member.id === agentId) ? spec.id : null;
        },
        isCato: (agentId) => {
          const spec = this.workspace.specOrNull();
          return Boolean(spec && this.workspace.members(spec.id).some((member) => member.id === agentId && member.harness.id === "goose"));
        },
        members: (groupId) => this.workspace.members(groupId).map(({ id, name }) => ({ id, name })),
        cardsOf: (agentId, sessionId) => (this.workspace.specOrNull() ? this.workspace.store.cardsOfConversation(agentId, sessionId) : []),
        lastMessage: async (agentId, sessionId) => (env.AGENTS ? env.AGENTS.get(env.AGENTS.idFromName(agentId)).lastMessage(sessionId) : null),
        project: () => IN_BOX.project,
        run: async (agentId, command, args, options) => {
          const agents = env.AGENTS;
          if (!agents) return { code: null, output: "This deployment gives agents no containers.", notRun: true };
          return agents.get(agents.idFromName(agentId)).runForCard(options.conversation, command, args, options.cwd, options.timeoutMs);
        },
        // The judge and the evaluator run as Catervas's own jobs (core second-check.ts), as on a person's own computer.
        jobs: { book: this.workspace.jobBook, going: (jobId) => this.workspace.jobs.isGoing(jobId) },
      },
      this.context,
      this.workspace.kanban,
      this.workspace.notices,
    );
    this.fixedSteps.guardFinish();
    this.workspace.jobs.on("jobs", () => this.fixedSteps.onJobsChanged());
    // A health check opened an incident: its repair goes to the agent of the run that built the application.
    this.workspace.jobs.on("incident", ({ groupId, incident }) => giveRepairCard(this.workspace.store, this.workspace.kanban, groupId, incident, this.workspace.jobs.membersOf(groupId)));
    // What Cato sees (daemon context/sees.ts): this workspace's Cato agents only, and only conversations whose container
    // is awake. The Worker already refused anyone who is not in the workspace.
    const catoOf = (groupId: string, agentId: string) => this.workspace.members(groupId).some((member) => member.id === agentId && member.harness.id === "goose");
    registerCatoSeesRoutes(this.routes, {
      conversations: async (groupId) => {
        this.workspace.mustBe(groupId);
        const agents = env.AGENTS;
        if (!agents) return [];
        const catos = this.workspace.members(groupId).filter((member) => member.harness.id === "goose");
        const lists = await Promise.all(
          catos.map(async (member) => {
            const open = await agents.get(agents.idFromName(member.id)).openConversations().catch(() => []);
            return open.map((each) => ({ agentId: member.id, agentName: member.name, ...each }));
          }),
        );
        return lists.flat();
      },
      report: async (groupId, agentId, sessionId) => {
        this.workspace.mustBe(groupId);
        const agents = env.AGENTS;
        if (!agents || !catoOf(groupId, agentId)) return null;
        return agents.get(agents.idFromName(agentId)).contextReport(sessionId);
      },
      delivered: (groupId) => contextHomeFiles(this.context, groupId),
    });
    // "Build the code map" (codemap.ts): built and saved here, read in a container of one of the workspace's agents.
    registerCloudCodemap(this.routes, {
      workspace: this.workspace,
      context: this.context,
      gitHub: () => ({ signedIn: this.vault.entry("github-token") !== null, repositories: ctx.storage.kv.get<string[]>(GITHUB_REPOSITORIES) ?? [] }),
      gitHubToken: async () => this.gitHubSignIn().gitHubToken(await gitHubConfigOf(env)),
      gitHubApiUrl: async () => (await gitHubConfigOf(env)).apiUrl,
      send: (input, init) => (this.pieces().send ?? ((each, options) => fetch(each, options)))(input, init),
      // An agent whose container already runs reads first, so that a build wakes no container when one is awake.
      readers: (groupId) => {
        const running = new Set(this.running());
        const catos = this.workspace.members(groupId).filter((member) => member.harness.id === "goose").map((member) => member.id);
        return [...catos.filter((id) => running.has(id)), ...catos.filter((id) => !running.has(id))];
      },
      readyIn: async (agentId) => {
        const agents = env.AGENTS;
        if (!agents) throw new CatervasError(503, "This deployment gives agents no containers, so Catervas cannot build a code map here.");
        return agents.get(agents.idFromName(agentId)).readyForCodemap();
      },
      readIn: async (agentId, tarball) => {
        const agents = env.AGENTS;
        if (!agents) throw new CatervasError(503, "This deployment gives agents no containers, so Catervas cannot build a code map here.");
        return agents.get(agents.idFromName(agentId)).readCodemap(tarball);
      },
    });
    // Email with the workspace's own domains (domain-mail-routes.ts). The cloud offers no Outlook mailbox, so the short
    // view of the Outlook part says that it is not offered here, and the Email section of Settings shows only the domains.
    registerDomainMailRoutes(this.routes, {
      domainMail: async (id) => {
        this.workspace.mustBe(id);
        return this.domainMail();
      },
    });
    this.routes.get<{ Params: { id: string } }>("/api/groups/:id/email", async (request) => ({
      groupId: this.workspace.mustBe(request.params.id),
      offered: false,
      signedIn: false,
      ended: false,
      account: null,
      canSend: false,
      note: null,
      settings: { off: [], level: "draft", folders: "main" },
      folders: [],
      counts: { agentDrafts: 0, waiting: 0 },
    }));
    this.emailJobWakeups = this.wakeups.wakeupsFor("email-jobs", () => void this.lookForEmailJobs(), Date.now);
    this.emailJobWakeups.start();
    // When a run ends, the next email that waits for the job starts its run, as the minute look does on a computer.
    this.workspace.jobs.on("jobs", () => {
      if (this.holdsWorkspace() && this.workspace.emailJobs.waiting()) void this.lookForEmailJobs();
    });
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    if (this.workspace.specOrNull()) this.afterVisibilityLeft();
    // An object woken for any reason carries on with what its notices and jobs were doing.
    if (this.workspace.specOrNull()) {
      this.workspace.boot();
      // Every policy's targets have their improvement and card (card kcard_9871f621fb), also after a stop in between.
      syncAllImprovements(this.workspace.store, this.workspace.kanban, (groupId) => this.workspace.jobs.membersOf(groupId));
      // context-learn's weekly look, a wake-up of this object's alarm (daemon context/learn.ts).
      this.contextLearn.start();
      // Judges and evaluators that waited or ran when the object was put away go on (daemon context/fixed-steps.ts).
      this.fixedSteps.onJobsChanged();
    }
  }

  /** The pieces plugged in. The built-in ones allow everything, write usage to the log and reach no agent. */
  protected pieces(): WorkspacePieces {
    return {
      limits: { check: async () => ({ allowed: true }) },
      usage: new LoggedUsageLine(),
      agents: agentsFromMirror(
        () => this.ctx.storage.kv.get<Record<string, AgentMirror>>(AGENTS_KEY) ?? {},
        () => this.workspace?.specOrNull() ?? null,
        this.env.AGENTS && {
          agents: this.env.AGENTS,
          accepted: (agentId) => this.ctx.storage.kv.get<Record<string, [number, string][]>>(ACCEPTED_KEY)?.[agentId] ?? [],
          keepAccepted: (agentId, accepted) => void this.noticesAccepted(agentId, accepted),
          waitUntil: (work) => this.ctx.waitUntil(work),
        },
      ),
      prices: {},
      containerCaps: { workspace: settingNumber(this.env.WORKSPACE_CONTAINER_CEILING), organisation: settingNumber(this.env.ORGANISATION_CONTAINER_CEILING) },
      organisationOf: async () => null,
    };
  }

  // The workspace's own GitHub sign-in, which every agent of the workspace uses when it has none of its own, as the
  // GitHub button at the top of a workspace does on a person's own computer (owner, 6 December 2026). It is signed in
  // the same way as one agent: a short code that an Owner confirms on github.com.

  private gitHubSignIn(): AgentConnections {
    const send = this.pieces().send ?? ((input, init) => fetch(input, init));
    return new AgentConnections(this.ctx.storage.kv, this.vault, async () => null, () => this.workspace.spec().id, send);
  }

  async beginGitHub(): Promise<Answer<unknown>> {
    return guarded(async () => this.gitHubSignIn().beginGitHub(await gitHubConfigOf(this.env)));
  }

  async gitHubAttempt(attemptId: string): Promise<Answer<unknown>> {
    return guarded(async () => this.gitHubSignIn().gitHubAttempt(attemptId, await gitHubConfigOf(this.env)));
  }

  /** The account the workspace is signed in as, and the repositories its agents may work on. */
  async gitHubStatus(): Promise<{ signedIn: boolean; login: string | null; at: number | null; repositories: string[] }> {
    const account = this.gitHubSignIn().gitHubAccount();
    return {
      signedIn: this.vault.entry("github-token") !== null,
      login: account?.login ?? null,
      at: account?.at ?? null,
      repositories: this.ctx.storage.kv.get<string[]>(GITHUB_REPOSITORIES) ?? [],
    };
  }

  async forgetGitHub(): Promise<void> {
    this.vault.remove("github-token");
    this.gitHubSignIn().forgetGitHubAccount();
  }

  /** The repositories every agent of the workspace may work on, as "owner/name"; none means every one. */
  async setGitHubRepositories(repositories: string[]): Promise<string[]> {
    const clean = [...new Set(repositories.map((each) => each.trim().toLowerCase()))].filter((each) => /^[\w.-]+\/[\w.-]+$/.test(each));
    if (clean.length > 0) this.ctx.storage.kv.put(GITHUB_REPOSITORIES, clean);
    else this.ctx.storage.kv.delete(GITHUB_REPOSITORIES);
    return clean;
  }

  /**
   * The repositories the workspace's GitHub account can reach, for the dropdown on its GitHub panel (owner, 6 December
   * 2026), most recently changed first, as a person's own computer lists them: GitHub's /user/repos, up to ten pages.
   * A sign-in through Catervas's GitHub app reaches only the repositories the app was given, so the place on GitHub
   * where the person gives it more is named too.
   */
  async gitHubRepositoryChoices(): Promise<Answer<{ repositories: { fullName: string; private: boolean }[]; moreOnGitHub: string | null }>> {
    return guarded(async () => {
      const config = await gitHubConfigOf(this.env);
      const token = await this.gitHubSignIn().gitHubToken(config);
      if (!token) throw new CatervasError(409, "Sign the workspace in to GitHub first.");
      const send = this.pieces().send ?? ((input, init) => fetch(input, init));
      const headers = { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "user-agent": "Catervas" };
      const repositories: { fullName: string; private: boolean }[] = [];
      for (let page = 1; page <= 10; page++) {
        const answer = await send(`${config.apiUrl}/user/repos?per_page=100&sort=pushed&page=${page}`, { headers });
        const list = (await answer.json().catch(() => null)) as { full_name?: string; private?: boolean }[] | { message?: string } | null;
        if (!Array.isArray(list)) throw new CatervasError(502, `GitHub did not list the repositories.${list && "message" in list && list.message ? ` GitHub said: ${list.message}` : ""}`);
        repositories.push(...list.filter((repo) => typeof repo.full_name === "string").map((repo) => ({ fullName: repo.full_name!.toLowerCase(), private: repo.private === true })));
        if (list.length < 100) break;
      }
      let moreOnGitHub: string | null = null;
      if (token.startsWith("ghu_")) {
        const answer = await send(`${config.apiUrl}/user/installations`, { headers }).catch(() => null);
        const body = (await answer?.json().catch(() => null)) as { installations?: { app_slug?: string }[] } | null;
        const slug = body?.installations?.find((each) => typeof each.app_slug === "string")?.app_slug;
        if (slug) moreOnGitHub = `${config.webUrl}/apps/${encodeURIComponent(slug)}/installations/new`;
      }
      return { repositories, moreOnGitHub };
    });
  }

  /** For an agent of this workspace only: the workspace's GitHub sign-in, renewed when GitHub is about to end it. */
  async gitHubTokenFor(agentId: string): Promise<string | undefined> {
    if (!this.isAgent(agentId)) return undefined;
    return this.gitHubSignIn().gitHubToken(await gitHubConfigOf(this.env));
  }

  /** For an agent of this workspace only: the repositories the workspace allows. */
  async gitHubRepositoriesFor(agentId: string): Promise<string[]> {
    return this.isAgent(agentId) ? (this.ctx.storage.kv.get<string[]>(GITHUB_REPOSITORIES) ?? []) : [];
  }

  // Called by the Worker.

  /** Make the workspace in this object. */
  async setUp(spec: GroupSpec, people: KanbanPerson[]): Promise<GroupView> {
    this.ctx.storage.kv.put(PEOPLE_KEY, people);
    const view = this.workspace.setUp(spec);
    this.workspace.boot();
    this.contextLearn.start();
    this.workspace.changed();
    await this.settle();
    return view;
  }

  /**
   * Give the new workspace its page called Welcome, as Catervas on a person's computer does, naming its first agent
   * when it has one. The account database is told where the page is, as for any page.
   */
  async addWelcomePage(agentName: string | null): Promise<GroupView> {
    const spec = this.workspace.spec();
    this.workspace.items.createPage(spec.id, WELCOME_PAGE_NAME, null, welcomePageMarkdown(spec.name, agentName), null, WELCOME_PAGE_EMOJI);
    // And its knowledge base, which the Welcome page explains and its agents add to, as on a person's own computer.
    createKnowledgeBase(this.workspace.items, spec.id, spec.name);
    this.workspace.changed();
    await this.settle();
    return this.workspace.view();
  }

  /**
   * Give the new workspace a ready-made space's board columns and starter pages, as Catervas on a person's computer
   * does (card kcard_f85a081cd1), and its jobs, saved switched off and run by the workspace's first agent (card
   * kcard_6da2991e81). Without a first agent the jobs are left out. A job that is refused is only logged.
   */
  async layOutSpace(spaceId: ReadyMadeSpaceId, runnerId: string | null = null): Promise<GroupView> {
    const spec = this.workspace.spec();
    const space = readyMadeSpace(spaceId);
    layOutSpace(this.workspace.items, this.workspace.kanban, spec.id, space);
    if (runnerId !== null) {
      for (const job of space.jobs) {
        try {
          this.workspace.jobBook.create({ groupId: spec.id }, parseJobSave({ ...job, runner: runnerId }), { on: false });
        } catch (error) {
          console.error(JSON.stringify({ workspace: "space-job-not-saved", job: job.name, message: String(error) }));
        }
      }
    }
    this.workspace.changed();
    await this.settle();
    return this.workspace.view();
  }

  async spec(): Promise<GroupSpec> {
    return this.workspace.spec();
  }

  async view(): Promise<GroupView> {
    return this.workspace.view();
  }

  /**
   * The workspace for the list of every workspace, or null when this object holds none. A delete or a close empties
   * the object before the account database forgets the workspace, so when one stops between the two, the account
   * database still names a workspace that is gone. The list leaves it out, rather than failing for every person in
   * it, until the delete or the close is asked again (card kcard_5d718d3e25).
   */
  async listedView(): Promise<GroupView | null> {
    return this.holdsWorkspace() ? this.workspace.view() : null;
  }

  /** The workspace's goal for the list of every workspace's goal, or null when this object holds no workspace. */
  async listedGoal(): Promise<GoalView | null> {
    return this.holdsWorkspace() ? this.goalView() : null;
  }

  /**
   * Does this object hold a workspace? Not when it was emptied: in a new run its tables are made again and hold no
   * workspace, and in the run that emptied it the tables are gone.
   */
  private holdsWorkspace(): boolean {
    try {
      return this.workspace.specOrNull() !== null;
    } catch (error) {
      if (/no such table/.test(String(error))) return false;
      throw error;
    }
  }

  /** How each of the workspace's jobs stands, for the Jobs screen. */
  async jobStatuses(): Promise<JobStatus[]> {
    return this.holdsWorkspace() ? this.workspace.jobs.statuses() : [];
  }

  /** The workspace's goal and how it stands, for the list of every workspace's goal. */
  async goalView(): Promise<GoalView> {
    return this.workspace.notices.goal(this.workspace.spec().id);
  }

  /**
   * The people of the workspace changed. Open dashboards of anyone no longer in it are closed at once. A person
   * removed has their cards given back to nobody, each with a comment, as on Node.
   */
  async setPeople(people: KanbanPerson[], removed?: { personId: string; name: string; by: string }): Promise<void> {
    this.keepPeople(people);
    if (removed) this.workspace.kanban.forgetPerson(this.workspace.spec().id, removed.personId, removed.name, removed.by);
  }

  /** The workspace's people, for an agent's object, which needs their names and roles. */
  async peopleList(): Promise<KanbanPerson[]> {
    return this.ctx.storage.kv.get<KanbanPerson[]>(PEOPLE_KEY) ?? [];
  }

  /*
   * Moving board cards to another workspace, in three steps the Worker runs once it has checked that the person is
   * an Owner of both: this workspace packs the cards, the other receives them, and this one removes the originals
   * once the other holds every card. Running the steps again after they stopped halfway makes no second copy.
   */

  /** Pack cards of this workspace's board, with everything kept about them, to move them. */
  async packCardsForMove(cardIds: string[], wholeBoard: boolean): Promise<Answer<CardPack>> {
    try {
      const spec = this.workspace.spec();
      return { value: this.workspace.cardMoves.pack(spec.id, spec.name, cardIds, wholeBoard) };
    } catch (error) {
      return { refused: { status: error instanceof CatervasError ? error.status : 500, message: (error as Error).message } };
    }
  }

  /** Receive cards moved here from another workspace. Cards already here are skipped. */
  async receiveMovedCards(pack: CardPack, mover: Mover): Promise<Answer<CardsReceived>> {
    try {
      const spec = this.workspace.spec();
      const received = await this.workspace.cardMoves.receive(spec.id, spec.name, pack, mover);
      await this.settle();
      return { value: received };
    } catch (error) {
      return { refused: { status: error instanceof CatervasError ? error.status : 500, message: (error as Error).message } };
    }
  }

  /** Remove the originals of cards moved away, once the other workspace holds every one. */
  async removeMovedCards(pack: CardPack, received: CardsReceived, toGroupId: string, toName: string, mover: Mover): Promise<Answer<null>> {
    try {
      this.workspace.cardMoves.remove(this.workspace.spec().id, pack, received, toGroupId, toName, mover);
      await this.settle();
      return { value: null };
    } catch (error) {
      return { refused: { status: error instanceof CatervasError ? error.status : 500, message: (error as Error).message } };
    }
  }

  /**
   * The whole workspace as one zip file for its client, when the work ends, as on a person's own computer: the same
   * files as the export, sent as the zip is made, so that the workspace's files are read one at a time and never all
   * held in this object's memory. The Worker gives the people, with their email addresses, from the account database.
   */
  async handoverExport(people: { name: string; email: string | null; role: string }[], textLimit?: number): Promise<Answer<{ name: string; body: ReadableStream<Uint8Array> }>> {
    try {
      const spec = this.workspace.spec();
      return { value: await clientExport(exportSourceOf(this.workspace, spec.id, spec.name, people), new Date(), textLimit) };
    } catch (error) {
      return { refused: { status: error instanceof CatervasError ? error.status : 500, message: (error as Error).message } };
    }
  }

  /** Forget the workspace: its rows, its pictures, its alarm and its open dashboards. */
  async forget(): Promise<void> {
    // Asked again, as a close that stopped halfway does, the object finds its tables already gone.
    let spec: GroupSpec | null = null;
    try {
      spec = this.workspace.specOrNull();
    } catch {
      // Emptied already by an earlier forget, in this same run of the object.
    }
    // context-learn's scope is closed too, so that a second forget, which finds no tables, has no scope left to read.
    this.contextLearn.close();
    this.emailJobWakeups.close();
    this.workspace.close();
    for (const socket of this.ctx.getWebSockets()) socket.close(1000, "This workspace was deleted.");
    if (spec) await this.workspace.bytes.removeGroup(spec.id);
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }

  /**
   * Called by an agent's object whenever how it stands changes, so that the workspace can answer at once what its
   * notices and its lists ask of its agents. Null when the agent was deleted. This only keeps a copy of an agent
   * that exists already, so it is never refused, even where a workspace made before the one-agent rule holds
   * several agents the person talks to.
   */
  async agentChanged(agentId: string, mirror: AgentMirror | null, view?: CloudAgentView, answered?: AnsweredApproval[]): Promise<void> {
    const all = { ...(this.ctx.storage.kv.get<Record<string, AgentMirror>>(AGENTS_KEY) ?? {}) };
    const before = all[agentId] ?? null;
    const chatBefore = this.chatAsking(agentId);
    if (mirror === null) delete all[agentId];
    else all[agentId] = mirror;
    this.ctx.storage.kv.put(AGENTS_KEY, all);
    // The cards whose work looks different now, worked out before the agent's row may go.
    const touched = this.workspace.specOrNull() ? cardsTouched(this.cardSource(), agentId, before, mirror, chatBefore, mirror && view ? chatSessions(view) : chatBefore) : [];
    if (mirror === null) {
      this.center().forgetAgent(agentId);
      this.ctx.storage.kv.delete(VIEW_KEY + agentId);
      this.ctx.storage.kv.delete(ANSWERED_KEY + agentId);
      this.ctx.storage.kv.delete(CARD_ENDS_KEY + agentId);
    } else if (view) this.ctx.storage.kv.put(VIEW_KEY + agentId, view);
    if (mirror !== null && answered) this.ctx.storage.kv.put(ANSWERED_KEY + agentId, answered);
    // The notices' own rows name the agent, so the workspace's database keeps a row for each agent too:
    // its id and name only. Everything else of the agent is kept in its own object.
    const there = this.workspace.store.getAgent(agentId);
    if (mirror === null && there) {
      this.workspace.store.deleteAgent(agentId);
    }
    if (mirror !== null && !there) this.workspace.store.insertAgent(mirrorSpec(mirror, this.workspace.specOrNull()), "stopped");
    // A renamed agent is named anew in the notices' rows.
    if (mirror !== null && there && there.spec.name !== mirror.name) this.workspace.store.updateSpec({ ...there.spec, name: mirror.name });
    if (this.workspace.specOrNull()) this.workspace.changed();
    // Open dashboards see the agent change at once: awake or asleep, and what it waits on, for the Inbox.
    if (view) this.tell({ type: "agent", agent: withFirstReaders(view, this.ctx.storage.kv.get<KanbanPerson[]>(PEOPLE_KEY) ?? []) });
    for (const cardId of touched) this.tellCardWork(cardId);
  }

  /** What the workspace knows of its agents, for what each does with its card (card kcard_0ca36d0a96). */
  private cardSource(): CardWorkSource {
    return {
      store: this.workspace.store,
      mirror: (agentId) => this.mirrors()[agentId] ?? null,
      chatAsking: (agentId) => this.chatAsking(agentId),
      ends: (agentId) => this.ctx.storage.kv.get<Record<string, KeptEnd>>(CARD_ENDS_KEY + agentId) ?? {},
    };
  }

  /** The conversations of an agent in which a question asked with ask_in_chat still waits, from its last view. */
  private chatAsking(agentId: string): string[] {
    const view = this.ctx.storage.kv.get<CloudAgentView>(VIEW_KEY + agentId);
    return view ? chatSessions(view) : [];
  }

  /** Keep how the newest reply in a card conversation ended. Only the agent's newest 200 card conversations are kept. */
  private keepCardEnd(agentId: string, sessionId: string, end: KeptEnd): void {
    const ends = { ...(this.ctx.storage.kv.get<Record<string, KeptEnd>>(CARD_ENDS_KEY + agentId) ?? {}), [sessionId]: end };
    const newest = Object.entries(ends)
      .sort(([, a], [, b]) => b.at - a.at)
      .slice(0, 200);
    this.ctx.storage.kv.put(CARD_ENDS_KEY + agentId, Object.fromEntries(newest));
  }

  /** The card a conversation of an agent belongs to, or null. */
  private cardOf(agentId: string, sessionId: string | null): string | null {
    if (sessionId === null || !this.workspace.specOrNull()) return null;
    const peer = this.workspace.store.teamPeerOf(agentId, sessionId);
    return peer !== null && peer.startsWith("card:") ? peer.slice("card:".length) : null;
  }

  /** Tell open dashboards that what an agent does with a card changed, so that an open card and the marks read it again. */
  private tellCardWork(cardId: string): void {
    const groupId = this.workspace.specOrNull()?.id;
    if (groupId) this.tell({ type: "cardWork", groupId, cardId });
  }

  /** Called by an agent's object when the agent listed its steps in a conversation anew, which an open card shows. */
  async agentStepsChanged(agentId: string, sessionId: string): Promise<void> {
    const cardId = this.cardOf(agentId, sessionId);
    if (cardId !== null) this.tellCardWork(cardId);
  }

  /**
   * The last view each agent of the workspace sent, with who each waiting request goes to first, for the list of
   * agents. An agent sends its view whenever how it stands changes, which is also what open dashboards are told.
   */
  /** Keep the view of an agent the workspace knows, read by the Worker when the workspace did not hold it yet. */
  async keepAgentView(view: CloudAgentView): Promise<void> {
    if (view.id in (this.ctx.storage.kv.get<Record<string, AgentMirror>>(AGENTS_KEY) ?? {})) this.ctx.storage.kv.put(VIEW_KEY + view.id, view);
  }

  /**
   * What the Inbox shows for this workspace, from what its agents sent: each agent's last view, with what it waits
   * on, and the requests people answered lately. The Worker then makes one call to each workspace, not one to each
   * agent, one after another (scaling study, step 3). `answered` lists the agents that sent their answers. Null
   * when this object holds no workspace, as after a close that stopped halfway, so that its agents are not asked.
   */
  async inbox(): Promise<{ views: CloudAgentView[]; answered: AnsweredApproval[]; answeredBy: string[] } | null> {
    const views = await this.agentViews();
    if (!views) return null;
    const kept = [...this.ctx.storage.kv.list<AnsweredApproval[]>({ prefix: ANSWERED_KEY })];
    return {
      views,
      answered: kept.flatMap(([, list]) => list),
      answeredBy: kept.map(([key]) => key.slice(ANSWERED_KEY.length)),
    };
  }

  /** Every agent's last view, or null when this object holds no workspace (card kcard_5d718d3e25). */
  async agentViews(): Promise<CloudAgentView[] | null> {
    if (!this.holdsWorkspace()) return null;
    const people = this.ctx.storage.kv.get<KanbanPerson[]>(PEOPLE_KEY) ?? [];
    return [...this.ctx.storage.kv.list<CloudAgentView>({ prefix: VIEW_KEY })].map(([, view]) => withFirstReaders(view, people));
  }

  /**
   * The model, effort and mode an agent program of this workspace last listed, for an agent of the same program
   * that has not woken yet: its program lists them only while it runs, and every agent of a program in the cloud
   * runs the same image, so the list is the same. Null until one agent of the program has opened a conversation.
   */
  async harnessChoices(harnessId: string): Promise<HarnessChoices | null> {
    return this.ctx.storage.kv.get<Record<string, HarnessChoices>>(CHOICES_KEY)?.[harnessId] ?? null;
  }

  /** Called by an agent's object when its program lists its choices; the program's own values are added to those known. */
  async keepHarnessChoices(harnessId: string, options: HarnessOption[], defaults: Record<string, string>): Promise<void> {
    const all = { ...(this.ctx.storage.kv.get<Record<string, HarnessChoices>>(CHOICES_KEY) ?? {}) };
    all[harnessId] = { options, defaults: { ...all[harnessId]?.defaults, ...defaults } };
    this.ctx.storage.kv.put(CHOICES_KEY, all);
  }

  /** Whether another agent of this workspace already has this name. */
  async agentNameTaken(agentId: string, name: string): Promise<boolean> {
    const all = this.ctx.storage.kv.get<Record<string, AgentMirror>>(AGENTS_KEY) ?? {};
    return Object.values(all).some((each) => each.id !== agentId && each.name === name);
  }

  /**
   * Called by an agent's object before it gives the agent the first message of a conversation: what is going on in
   * the workspace now, for the note at the end of that message, as on a person's own computer. Empty for a run of a
   * job or a loop, whose steps say what to do, and when there is nothing to tell. A fault gives an empty note: the agent can
   * still read the same with read_workspace_overview, and the message must go either way.
   */
  /**
   * The context files a Cato agent of this workspace must find in its home folder before a conversation (Context
   * center spec, "Delivery to Cato"; daemon context/delivery.ts). Null for an agent that is not this workspace's.
   */
  async contextHomeFor(agentId: string): Promise<ContextHome | null> {
    if (!this.isAgent(agentId)) return null;
    return contextHomeFiles(new ContextCenter(this.workspace.store.context), this.workspace.spec().id);
  }

  async workspaceNoteFor(agentId: string, sessionId: string): Promise<string> {
    try {
      // A run of a job or a loop is left as it is (owner, 29 November 2026): its steps say what to do.
      if (this.workspace.jobs.owns(agentId, sessionId)) return "";
      const reader = { groupId: this.workspace.spec().id, agentId };
      const sources = overviewSources(this.workspace.items, reader.groupId, this.workspace.kanban, this.workspace.jobBook, () => this.workspace.notices.readGoal(reader));
      return workspaceNote(sources, reader);
    } catch (error) {
      console.error(`Could not write the workspace note for ${agentId}: ${(error as Error).message}`);
      return "";
    }
  }

  /**
   * Called by an agent's object: the agent did something the workspace's record of its agents' actions keeps (card
   * kcard_d62c7a2659), as `ActivityNotes` read it from the agent's events. The agent's name is the one the workspace
   * knows now, and open dashboards read the record again.
   */
  async agentActivity(agentId: string, entry: Partial<Omit<WorkspaceActivity, "id" | "agent" | "at">> & Pick<WorkspaceActivity, "kind" | "what">): Promise<void> {
    const groupId = this.workspace.specOrNull()?.id;
    const agent = this.mirrors()[agentId];
    if (!groupId || !agent) return;
    this.workspace.store.addActivity(
      { at: Date.now(), agent: { id: agentId, name: agent.name }, service: null, account: null, itemId: null, versionBefore: null, link: null, sessionId: null, ...entry },
      groupId,
    );
    this.tell({ type: "activity", groupId });
  }

  /**
   * Called by an agent's object: it asks a person about a connector tool at Ask in this conversation. When the
   * conversation belongs to a run of a job, the connector and category are kept with the job, so that the job's
   * screen can say that a run waits for the person there. A loop is kept as a job too, but has no job screen.
   */
  async jobAccessAsk(agentId: string, sessionId: string, connector: string, category: string): Promise<void> {
    if (!this.workspace.specOrNull()) return;
    const jobId = this.workspace.jobs.jobOfSession(agentId, sessionId);
    if (jobId === null || this.workspace.store.getJob(jobId)?.loop !== null) return;
    this.workspace.store.noteJobAccessAsk(jobId, connector, category, Date.now());
  }

  /** Called by an agent's object: a reply began or ended, or the agent waits for a person. */
  async agentTurnNews(agentId: string, news: TurnNews): Promise<void> {
    this.workspace.notices.onEvent(agentId, news);
    // After a normal end of a reply in a card's conversation on Cato: verify and the forgotten pull request.
    const steps = this.fixedSteps.onTurnNews(agentId, news);
    if (steps) this.ctx.waitUntil(steps);
    // A card's conversation: its newest end is kept, and open cards and the marks read its work again.
    const cardId = this.cardOf(agentId, news.sessionId);
    if (cardId !== null) {
      if (news.kind === "ended") this.keepCardEnd(agentId, news.sessionId, { reason: news.reason, at: Date.now() });
      this.tellCardWork(cardId);
    }
    // The onboarding's checklist ticks a step when an agent finished a reply, as a person's own computer records it.
    if (news.kind === "ended" && news.reason === "done") this.ctx.storage.kv.put(`${REPLIED}${agentId}`, Date.now());
  }

  /** When each agent of this workspace last finished a reply, by the agent's id, for the onboarding's checklist. */
  async lastReplies(): Promise<Record<string, number>> {
    const replies: Record<string, number> = {};
    for (const [key, at] of this.ctx.storage.kv.list<number>({ prefix: REPLIED })) replies[key.slice(REPLIED.length)] = at;
    return replies;
  }

  /**
   * May this agent's container wake? The limits socket is asked with the number of the workspace's containers
   * running now; when it allows, the container is counted as running until `containerSlept`. Then come the caps, in
   * order: this workspace's, its organisation's and the deployment's. A place taken in one count is given back when
   * a later one refuses.
   *
   * A refusal for a cap is marked `full`, and the agent is put on the list of the count that refused, in the same
   * step: this workspace's here, the organisation's or the deployment's in their own objects. When a place frees in
   * that count, the agents on its list are told, and the agent wakes by itself (card kcard_63d1d7a386).
   */
  async mayWake(agentId: string): Promise<Verdict> {
    let running = this.running();
    if (running.includes(agentId)) return { allowed: true };
    const ask = () => this.limits.check({ kind: "container.wake", agentId, groupId: this.workspace.spec().id, running: running.length });
    const most = this.caps.workspace;
    const full = (list: string[]) => most !== undefined && list.length >= most;
    let verdict = await ask();
    // Refused for the number running: the count heals first, as the deployment's count does (container-count.ts),
    // since a container can have stopped without its place being given back.
    if ((!verdict.allowed || full(running)) && running.length > 0) {
      running = await this.healRunning(running);
      verdict = await ask();
    }
    if (!verdict.allowed) {
      if (verdict.full === "workspace") this.addWaiting(agentId);
      return verdict;
    }
    if (full(running)) return this.workspaceFull(agentId, most!);
    const organisation = await this.organisationCount();
    if (organisation) {
      const taken = await organisation.count.take(agentId, organisation.most);
      if (!taken.allowed) return { allowed: false, reason: CAP_WORDS.organisation(organisation.most), full: "organisation" };
    }
    const count = this.count();
    if (count) {
      const ceiling = Number(this.env.CONTAINER_CEILING);
      const taken = await count.take(agentId, Number.isFinite(ceiling) && ceiling > 0 ? ceiling : Number.POSITIVE_INFINITY);
      if (!taken.allowed) {
        // Given back quietly: no place was freed, so nobody waiting is told.
        await organisation?.count.give(agentId, true);
        return { allowed: false, reason: CAP_WORDS.deployment, full: "deployment" };
      }
    }
    // Read again after the waits: two agents of this workspace that asked at the same moment both passed the check
    // above, and only one of them may take the last place.
    const now = this.running();
    if (!now.includes(agentId) && full(now)) {
      await organisation?.count.give(agentId, true);
      await count?.give(agentId, true);
      return this.workspaceFull(agentId, most!);
    }
    this.ctx.storage.kv.put(RUNNING_KEY, [...new Set([...now, agentId])]);
    this.leaveWaiting(agentId);
    return verdict;
  }

  /** An agent's container went to sleep, stopped or died, or the agent was deleted. The agents waiting are told. */
  async containerSlept(agentId: string): Promise<void> {
    const was = this.running();
    this.ctx.storage.kv.put(RUNNING_KEY, was.filter((id) => id !== agentId));
    this.leaveWaiting(agentId);
    await this.count()?.give(agentId);
    await (await this.organisationCount())?.count.give(agentId);
    if (was.includes(agentId)) this.tellWaiting();
  }

  /**
   * The agent no longer waits for a place: what wanted it awake was taken back. It leaves every list it is on, and
   * the next agents waiting are told in its stead, since it may have been told of a place it now leaves unused.
   */
  async stopWaiting(agentId: string): Promise<void> {
    this.leaveWaiting(agentId);
    this.tellWaiting();
    await this.count()?.stopWaiting(agentId);
    await (await this.organisationCount())?.count.stopWaiting(agentId);
  }

  /** The agents waiting for a place in this workspace, oldest first. */
  async containersWaiting(): Promise<string[]> {
    return this.waitingList();
  }

  /**
   * Told by an agent's object that it woke after waiting for a place. What else waited for it, notices from Catervas
   * and job runs, goes now, as on a person's own computer when an agent has just started. The agent was asleep until
   * now, so no reply of a run can be open in it, and a run that lost its step is given it again.
   */
  async agentWokeAfterWaiting(agentId: string): Promise<void> {
    if (!this.isAgent(agentId) || !this.workspace.specOrNull()) return;
    this.workspace.notices.onStarted(agentId);
    this.workspace.jobs.onStarted(agentId);
  }

  private workspaceFull(agentId: string, most: number): Verdict {
    this.addWaiting(agentId);
    return { allowed: false, reason: CAP_WORDS.workspace(most), full: "workspace" };
  }

  private waitingList(): string[] {
    return this.ctx.storage.kv.get<string[]>(WAITING_KEY) ?? [];
  }

  private addWaiting(agentId: string): void {
    const waiting = this.waitingList();
    if (!waiting.includes(agentId)) this.ctx.storage.kv.put(WAITING_KEY, [...waiting, agentId]);
  }

  private leaveWaiting(agentId: string): void {
    const waiting = this.waitingList();
    if (waiting.includes(agentId)) this.ctx.storage.kv.put(WAITING_KEY, waiting.filter((id) => id !== agentId));
  }

  /** Tell the first agents waiting for a place in this workspace that one is free, without waiting for them to wake. */
  private tellWaiting(): void {
    for (const id of this.waitingList().slice(0, TOLD_OF_A_PLACE)) {
      const holder = holderOf(this.env, id);
      if (holder) this.ctx.waitUntil(holder.placeFreed().catch(() => undefined));
    }
  }

  /** Give back the place of each agent counted as running whose container does not run. One that cannot be asked keeps it. */
  private async healRunning(running: string[]): Promise<string[]> {
    const asleep = new Set<string>();
    await Promise.all(
      running.map(async (id) => {
        const holder = holderOf(this.env, id);
        if (holder && !(await holder.containerAwake().catch(() => true))) asleep.add(id);
      }),
    );
    if (asleep.size === 0) return running;
    const left = this.running().filter((id) => !asleep.has(id));
    this.ctx.storage.kv.put(RUNNING_KEY, left);
    return left;
  }

  /** The agents whose containers are counted as running. */
  async containersRunning(): Promise<string[]> {
    return this.running();
  }

  // The Model center: the workspace's keys and Claude tokens in an order of use, entered by an Owner, kept sealed,
  // and never given back to the dashboard (card kcard_2acfb4c71f). It took the place of the one model key.

  private center(): CloudModelCenter {
    this.models ??= new CloudModelCenter(this.ctx.storage.kv, this.vault, () => this.takesTokens());
    return this.models;
  }

  private tellModelCenter(): void {
    const groupId = this.workspace.specOrNull()?.id;
    if (groupId) this.tell({ type: "modelCenter", groupId });
  }

  /**
   * For an agent's chat model list: the sources its program can use, in the order of use with its chosen one, the
   * source it uses now, and the way in it started on.
   */
  async modelPickSources(agentId: string): Promise<{ sources: PickSource[]; inUse: string | null; started: ModelWay | null } | null> {
    if (!this.isAgent(agentId)) return null;
    const center = this.center();
    const saved = await center.read();
    const kinds = center.kinds(this.harnessOf(agentId));
    const now = Date.now();
    const sources = saved.order
      .map((id) => saved.sources.find((each) => each.id === id))
      .filter((each): each is ModelSource => each !== undefined && kinds.has(each.kind) && center.wayOf(each.kind) !== null)
      .map((each) => ({ id: each.id, kind: each.kind, label: each.label, resting: each.limitedUntil !== null && each.limitedUntil > now }));
    const started = center.startedOn(agentId);
    const using = await center.inUse(started, this.harnessOf(agentId), center.chosen(agentId));
    return { sources, inUse: using?.id ?? null, started };
  }

  /**
   * A person chose a model of this source in an agent's chat. The agent takes the source first from now on. Says the
   * way in of the source and the way the agent started on, so that the agent knows whether it must start again.
   */
  async chooseModelSource(agentId: string, sourceId: string): Promise<{ way: ModelWay; started: ModelWay | null } | null> {
    if (!this.isAgent(agentId)) return null;
    const center = this.center();
    const source = (await center.read()).sources.find((each) => each.id === sourceId);
    const way = source && center.kinds(this.harnessOf(agentId)).has(source.kind) ? center.wayOf(source.kind) : null;
    if (!source || !way) return null;
    center.choose(agentId, sourceId);
    this.tellModelCenter();
    return { way, started: center.startedOn(agentId) };
  }

  /** The Model center as the dashboard sees it, with the source each agent uses now. */
  async modelCenterView(): Promise<ModelCenterView> {
    const center = this.center();
    const agents: ModelCenterView["agents"] = [];
    for (const mirror of Object.values(this.mirrors())) {
      const using = await center.inUse(center.startedOn(mirror.id), mirror.harness.id, center.chosen(mirror.id));
      agents.push({ id: mirror.id, name: mirror.name, sourceId: using?.id ?? null, why: using ? null : "No key in the order can be used now." });
    }
    return center.view(agents);
  }

  /** A change an Owner makes to the Model center. The answer is the Model center as it is after it. */
  /** How a connection test reaches the maker. Tests replace it with a fixture. */
  modelHttp: HttpFetch = nodeHttp;

  /** Keeps each software factory run in line with its epic's board. */
  private factoryRunner!: FactoryRunner;

  async changeModelCenter(change: ModelCenterChange, personId: string): Promise<Answer<ModelCenterView>> {
    return guarded(async () => {
      const center = this.center();
      switch (change.do) {
        case "add":
          await center.addKey({ key: change.key, kind: change.kind, ...(change.label !== undefined && { label: change.label }) }, personId);
          break;
        case "rename":
          await center.rename(change.source, change.label);
          break;
        case "try-again":
          await center.clearLimit(change.source);
          break;
        case "remove":
          await center.remove(change.source);
          break;
        case "order":
          await center.setOrder(change.order);
          break;
        case "at-limit":
          await center.setAtLimit(change.atLimit);
          break;
        case "test": {
          const source = await center.sourceOf(change.source);
          const adapter = adapterOf(source.kind, this.modelHttp);
          const secret = (await center.secretOf(change.source)) ?? "";
          let found: ModelCapability;
          if (adapter === null) {
            const results = untestedResults();
            results.authentication = { check: "authentication", status: "unsupported", detail: "Catervas has no connection test for this kind of access yet, so it is not shown to work.", at: Date.now() };
            found = { version: 1, workspaceId: this.workspace.spec().id, sourceId: change.source, protocol: "oauth-subscription", results, usable: false };
          } else {
            found = await runCapabilityChecks(adapter, { workspaceId: this.workspace.spec().id, sourceId: change.source, secret });
            // Each workspace's keys are kept in its own vault, in its own object, so this is true by how Cloud is built.
            if (found.results.isolation.status === "passed") found.results.isolation.detail = "This workspace's keys are kept in its own vault, apart from every other workspace.";
          }
          await center.setCapability(change.source, found);
          break;
        }
      }
      this.tellModelCenter();
      return this.modelCenterView();
    });
  }

  /** Whether the agents have a model key, of which kind, when it was saved and by whom. Never the key. */
  async modelKeyStatus(): Promise<{ saved: boolean; kind?: ModelKeyKind; tokensOffered: boolean } & Partial<VaultEntry>> {
    return { ...(await this.center().status()), tokensOffered: this.takesTokens() };
  }

  /** The old way to save the workspace's one key: it becomes the main key of the Model center. */
  async saveModelKey(key: string, personId: string): Promise<{ saved: boolean; kind?: ModelKeyKind; tokensOffered: boolean } & Partial<VaultEntry>> {
    const checked = cloudModelKeyFrom(key, this.takesTokens());
    await this.center().addKey({ ...checked, first: true }, personId);
    this.tellModelCenter();
    return this.modelKeyStatus();
  }

  /** The old way to forget the workspace's one key: the main key of the Model center is removed. */
  async forgetModelKey(): Promise<{ saved: boolean; tokensOffered: boolean }> {
    await this.center().removeMain();
    this.tellModelCenter();
    return this.modelKeyStatus();
  }

  /**
   * The model key for the code outside an agent's container that adds it to the agent's call on its way out.
   * Only for an agent of this workspace. This is a call between Cloudflare's objects, which no route reaches.
   */
  async modelKeyFor(agentId: string): Promise<string | null> {
    return (await this.modelCredentialFor(agentId))?.key ?? null;
  }

  /** The key the agent's next call uses, with its kind, which says how the proxy sends it. */
  async modelCredentialFor(agentId: string): Promise<{ key: string; kind: ModelKeyKind } | null> {
    const found = await this.modelCallCredential(agentId);
    return "key" in found && (found.kind === "api-key" || found.kind === "subscription-token") ? { key: found.key, kind: found.kind } : null;
  }

  /**
   * The key for one model call, leaving out the sources in `skip`, which reached their limit during this same call,
   * or the plain words of why there is none. A Claude token is never given once the deployment stops taking them, so
   * that switching the setting off ends its use and not only new pastes (gap 7 of the cloud audit).
   */
  async modelCallCredential(agentId: string, skip: string[] = [], route: CenterRoute = "model"): Promise<(ModelCredential & { account?: string | null }) | NoCredential> {
    if (!this.isAgent(agentId)) return { why: "none", words: "This agent is no longer in the workspace." };
    const tried = new Set(skip);
    for (;;) {
      const found = await this.center().credentialFor(agentId, tried, this.harnessOf(agentId), route);
      if (!("key" in found) || found.kind !== "chatgpt") return found;
      // A ChatGPT plan: the proxy gets the current access token, renewed first by Catervas alone when it expires soon.
      const tokens = await this.freshChatGpt(found.sourceId, found.key);
      if (tokens) return { sourceId: found.sourceId, key: tokens.access_token, kind: "chatgpt", account: tokens.account_id ?? null };
      tried.add(found.sourceId);
    }
  }

  /** Renewals of shared ChatGPT plans under way, by source, so that each plan is renewed once at a time. */
  private readonly chatgptRenewals = new Map<string, Promise<ChatGptTokens | null>>();

  /**
   * A shared ChatGPT plan's sign-in, renewed first when it expires soon (`chatgpt-pass.ts`). Only this object holds
   * the real sign-in, so no agent ever renews it and signs another out. Null when it cannot be read or OpenAI refused
   * the renewal: the plan then rests, and the Model center says why.
   */
  private freshChatGpt(sourceId: string, secret: string): Promise<ChatGptTokens | null> {
    const tokens = parseChatGptTokens(secret);
    if (!tokens) return Promise.resolve(null);
    if (!needsRenewal(tokens, Date.now())) return Promise.resolve(tokens);
    const under = this.chatgptRenewals.get(sourceId);
    if (under) return under;
    const send = this.chatGptSend ?? ((url: string, init: RequestInit) => fetch(url, init));
    const work = (async () => {
      try {
        const renewed = await renewChatGpt(tokens, send);
        await this.center().updateSecret(sourceId, JSON.stringify(renewed));
        return renewed;
      } catch (error) {
        const ended = error instanceof ChatGptRenewalError && error.signedOut;
        await this.center().markLimited(sourceId, ended ? CENTER_WORDS.chatgptEnded : (error as Error).message, ended ? 365 * 24 * 3_600_000 : 5 * 60_000);
        this.tellModelCenter();
        return null;
      } finally {
        this.chatgptRenewals.delete(sourceId);
      }
    })();
    this.chatgptRenewals.set(sourceId, work);
    return work;
  }

  /** OpenAI's sign-in service in the tests; the internet otherwise. */
  chatGptSend: ((url: string, init: RequestInit) => Promise<Response>) | null = null;

  /**
   * An agent's container signed in to a ChatGPT plan, or a person signed in to OpenRouter from an agent: the account
   * joins the workspace's Model center, which every agent here shares (owner, 12 December 2026). The agent does not
   * keep it for itself. A call between Cloudflare's objects, which no route reaches.
   */
  async addSharedAccount(agentId: string, kind: "chatgpt" | "openrouter", secret: string, personId: string): Promise<Answer<{ sourceId: string }>> {
    return guarded(async () => {
      if (!this.isAgent(agentId)) throw new CatervasError(404, "This agent is no longer in the workspace.");
      const center = this.center();
      const source = kind === "chatgpt" ? await center.addChatGpt(secret, personId, chatGptAccountName(secret)) : await center.addKey({ key: secret, kind: "openrouter" }, personId).catch(async (error) => {
        // The same OpenRouter key again: it is there already.
        if (error instanceof CatervasError && error.status === 409) return (await center.read()).sources.find((each) => each.kind === "openrouter")!;
        throw error;
      });
      if (center.signIn()?.agentId === agentId) center.setSignIn(null);
      this.tellModelCenter();
      return { sourceId: source.id };
    });
  }

  /** A Cato agent of the workspace to run a ChatGPT sign-in for the Model center: an awake one first. Null when none. */
  async chatGptHelper(): Promise<string | null> {
    const goose = Object.values(this.mirrors()).filter((mirror) => mirror.harness.id === "goose" && !mirror.jobsOnly);
    return (goose.find((mirror) => !mirror.asleep) ?? goose[0])?.id ?? null;
  }

  /** The Model center's ChatGPT sign-in started, or ended without a plan: shown to every open Settings page. */
  async centerSignIn(signIn: CenterSignIn | null, agentId?: string): Promise<void> {
    const center = this.center();
    if (signIn === null && agentId !== undefined && center.signIn()?.agentId !== agentId) return;
    center.setSignIn(signIn);
    this.tellModelCenter();
  }

  /** The agent program an agent of this workspace runs, as its object last told. */
  private harnessOf(agentId: string): string | null {
    return this.mirrors()[agentId]?.harness.id ?? null;
  }

  /**
   * The proxy saw the maker refuse a call for a limit: the source rests, the Owners' Model center shows it, and the
   * answer says whether the call can go again on another source, at once.
   */
  async modelSourceLimited(agentId: string, sourceId: string, problem: string, restMs: number): Promise<void> {
    if (!this.isAgent(agentId)) return;
    await this.center().markLimited(sourceId, problem, restMs);
    this.tellModelCenter();
  }

  /** Whether this deployment takes a Claude subscription token as a workspace's model key. */
  private takesTokens(): boolean {
    return this.env.CLAUDE_SUBSCRIPTION_TOKENS === "on";
  }

  /**
   * An agent is about to start: the kind of the key it starts on, so that Claude Code and Cato start on the matching
   * way in. It is written down, so that each later call takes a key of the same kind.
   */
  async modelKeyKindFor(agentId: string): Promise<ModelKeyKind | null> {
    const start = await this.modelStartFor(agentId);
    return start?.way === "api-key" || start?.way === "subscription-token" ? start.way : null;
  }

  /**
   * An agent is about to start: the way it starts on, and for a ChatGPT plan the account its calls name, which is no
   * secret. The container gets only stand-ins; the proxy puts the real key or sign-in on each call.
   */
  async modelStartFor(agentId: string): Promise<{ way: ModelWay; account: string | null } | null> {
    if (!this.isAgent(agentId)) return null;
    const start = await this.center().startFor(agentId, this.harnessOf(agentId));
    if (!start) return null;
    if (start.way !== "chatgpt") return { way: start.way, account: null };
    const secret = await this.center().secretOf(start.source.id);
    return { way: "chatgpt", account: secret ? (parseChatGptTokens(secret)?.account_id ?? null) : null };
  }

  // The spending limit.
  //
  // At the limit the workspace's notices are held back too, so that a card or the goal does not wake an agent whose
  // every call to the model would be refused. Raising the limit lets them go.

  async spending(): Promise<SpendingView> {
    return this.spendingView(this.month());
  }

  /** An Owner sets or takes away the monthly limit. Model calls are let through again when it is raised above what is used. */
  async setSpendingLimit(limit: number | null, personId: string): Promise<SpendingView> {
    const state: SpendingState = { ...this.month(), limit, setBy: personId, setAt: Date.now() };
    if (state.limit === null || state.used < state.limit) {
      state.reached = false;
      if (state.limit === null || state.used < state.limit * WARN_SHARE) state.warned = false;
    }
    this.ctx.storage.kv.put(SPENDING_KEY, state);
    const spec = this.workspace.specOrNull();
    if (spec && !state.reached) this.workspace.notices.release(spec.id, LIMIT_HOLD);
    return this.spendingView(state);
  }

  /** Asked by the proxy before each model call: may this agent's call be made? */
  async mayCallModel(agentId: string): Promise<Verdict> {
    if (!this.isAgent(agentId)) return { allowed: false, reason: "This agent is no longer in the workspace." };
    // A subscription is limited by Anthropic, not by Catervas, which does not count what it uses. A token kept from
    // before the deployment stopped taking them is refused, and never let through without the spending limit.
    const center = this.center();
    const using = await center.inUse(center.startedOn(agentId), this.harnessOf(agentId), center.chosen(agentId));
    // A subscription, a ChatGPT plan or an OpenRouter account is limited by its maker, and Catervas does not count it.
    if (using && using.kind !== "anthropic") return { allowed: true };
    if (!using && !this.takesTokens() && (await center.read()).sources.some((each) => each.kind === "claude")) return { allowed: false, reason: TOKEN_NOT_TAKEN };
    return mayCall(this.month());
  }

  /**
   * Told by the proxy what a model call used. It is counted in money with the deployment's prices. At four fifths
   * of the limit each Owner gets a notice in their Inbox; at the limit each Owner is told, and model calls are refused.
   */
  async countModelUse(agentId: string, use: ModelUse): Promise<SpendingView> {
    const state = this.month();
    state.calls += 1;
    state.used += costOf(this.prices, use);
    state.tokens = {
      input: state.tokens.input + use.input,
      output: state.tokens.output + use.output,
      cacheWrite: state.tokens.cacheWrite + use.cacheWrite,
      cacheRead: state.tokens.cacheRead + use.cacheRead,
    };
    const name = this.workspace.specOrNull()?.name ?? "this workspace";
    if (state.limit !== null && !state.warned && state.used >= state.limit * WARN_SHARE && state.used < state.limit) {
      state.warned = true;
      this.noticeOwners(
        "spending.warning",
        `${name} has used ${dollars(state.used)} of its ${dollars(state.limit)} spending limit this month, which is four fifths of it. When it is all used, Catervas refuses the agents' calls to the model until an Owner raises the limit or the month ends.`,
      );
    }
    if (state.limit !== null && !state.reached && state.used >= state.limit) {
      state.reached = true;
      state.warned = true;
      this.noticeOwners(
        "spending.reached",
        `${name} has used all of its ${dollars(state.limit)} spending limit this month, so Catervas now refuses the agents' calls to the model, and holds back what it would tell them about cards and the goal. Raise the limit to let them carry on.`,
      );
      const spec = this.workspace.specOrNull();
      if (spec) this.workspace.notices.hold(spec.id, LIMIT_HOLD);
    }
    this.ctx.storage.kv.put(SPENDING_KEY, state);
    void agentId;
    return this.spendingView(state);
  }

  /** The notices for one person, newest first. */
  async notices(personId: string): Promise<Notice[]> {
    return this.allNotices().filter((notice) => notice.personId === personId).reverse();
  }

  /** A person has read a notice, which takes it out of their Inbox. */
  async dismissNotice(personId: string, noticeId: string): Promise<boolean> {
    const all = this.allNotices();
    const kept = all.filter((notice) => !(notice.id === noticeId && notice.personId === personId));
    this.ctx.storage.kv.put(NOTICES_KEY, kept);
    return kept.length < all.length;
  }

  // Catervas's own tools for agents, reached through the proxy.

  /**
   * A call from an agent's container to one of Catervas's own tools for agents, passed on by the proxy, which
   * knows the agent from the container the call came from: the workspace's pages, spreadsheets, board of
   * cards, jobs and goal, its whiteboards, and the report of a job's step.
   */
  async agentTool(agentId: string, tool: string, method: string, headers: Record<string, string>, body: string | null): Promise<Response> {
    if (!this.isAgent(agentId)) return Response.json({ error: "This agent is not in this workspace." }, { status: 403 });
    if (!(AGENT_TOOLS as readonly string[]).includes(tool)) return Response.json({ error: `Catervas in the cloud does not offer the tools "${tool}" yet.` }, { status: 404 });
    this.agentTools ??= await this.toolRoutes();
    const answer = await answerFetch(this.agentTools, new Request(`https://workspace/agent/${encodeURIComponent(agentId)}/${tool}`, { method, headers, body }), { tooLarge });
    return answer;
  }

  /**
   * Told by an agent's object of the events a job run follows: a reply beginning and ending, and its error lines.
   * The job runner sends the next step when the reply to the last one has ended.
   */
  async jobNews(agentId: string, stored: StoredEvent): Promise<void> {
    if (!this.isAgent(agentId) || !this.workspace.specOrNull()) return;
    this.workspace.jobs.onEvent(agentId, stored);
  }

  /** Told by an agent's object that a person answered a question Catervas asked for it, in the chat or the Inbox. */
  async questionAnswered(agentId: string, questionId: string, optionId: string | null): Promise<{ known: boolean }> {
    if (questionId.startsWith(JOB_QUESTION)) {
      try {
        this.workspace.jobs.answer(agentId, questionId, optionId);
        return { known: true };
      } catch {
        return { known: false };
      }
    }
    const waiting = this.ownerQuestions.get(questionId);
    if (!waiting) return { known: false };
    this.ownerQuestions.delete(questionId);
    waiting(optionId === "allow");
    return { known: true };
  }

  /** What an agent's notices are recorded as accepted, as its object answered the hand-over. */
  async noticesAccepted(agentId: string, accepted: [number, string][]): Promise<void> {
    if (accepted.length === 0) return;
    const all = { ...(this.ctx.storage.kv.get<Record<string, [number, string][]>>(ACCEPTED_KEY) ?? {}) };
    all[agentId] = [...(all[agentId] ?? []), ...accepted].slice(-500);
    this.ctx.storage.kv.put(ACCEPTED_KEY, all);
  }

  // The workspace's own sign-ins (owner, 6 December 2026: "take them to production").

  /** The workspace's sealed vault, read and written at once, as the daemon's code that keeps sign-ins needs. */
  private async secrets(): Promise<ObjectSecrets> {
    if (this.secretsMade) return this.secretsMade;
    const key = await vaultKeyBytes(this.env.VAULT_KEY);
    if (!key) throw new CatervasError(503, "This deployment has no vault key, so it cannot keep sign-ins.");
    this.secretsMade = new ObjectSecrets(this.ctx.storage.kv, key);
    return this.secretsMade;
  }

  /** The address people reach Catervas at, as the last call to this workspace came. */
  private origin(): string {
    return this.ctx.storage.kv.get<string>(ORIGIN_KEY) ?? "https://catervas.invalid";
  }

  /**
   * The workspace's own sign-ins to services, such as Google's Search Console, made through Catervas's
   * sign-in relay: the cloud offers no apps of a person's own. The browser comes back to an address inside the
   * workspace, which the Worker passes here. Sign-ins under way are kept sealed, because the object may be put away
   * before the browser is back.
   */
  async workspaceSignIn(): Promise<ConnectorSignIn> {
    if (this.signInMade) return this.signInMade;
    const secrets = await this.secrets();
    const prefix = "oauth-pending/";
    const pending: PendingSignIns = {
      get: (state) => {
        const kept = secrets.get(prefix + state);
        return kept ? (JSON.parse(kept) as PendingSignIn) : undefined;
      },
      set: (state, entry) => secrets.set(prefix + state, JSON.stringify(entry)),
      delete: (state) => secrets.removePrefix(prefix + state),
      entries: () =>
        this.vault.names(prefix).flatMap((name) => {
          const entry = pending.get(name.slice(prefix.length));
          return entry ? [[name.slice(prefix.length), entry] as [string, PendingSignIn]] : [];
        }),
    };
    const send = this.send();
    const relay = new SignInRelay(this.env.SIGN_IN_RELAY_URL || SIGN_IN_RELAY_URL, send);
    // No Google app of its own: a Google sign-in goes through the relay, and only ever to Google's services.
    this.signInMade = new ConnectorSignIn(secrets, () => `${this.origin()}/api/groups/${encodeURIComponent(this.workspace.spec().id)}/oauth/callback`, {
      pending,
      fetch: send,
      relay,
      google: new GoogleApp(null),
    });
    return this.signInMade;
  }

  /**
   * What is left to do after Visibility left Catervas (card kcard_ae315e4a67), each time the object wakes, before any
   * job can run: the jobs that belonged to it go to the workspace's first agent, switched off, with a note; and the
   * agents of a workspace that was signed in for Visibility get the Search Console connector with that sign-in.
   */
  private afterVisibilityLeft(): void {
    const groupId = this.workspace.spec().id;
    handOverJobsFromVisibility(this.workspace.store, this.workspace.jobBook, () => this.pieces().agents.members(groupId));
    this.ctx.waitUntil(this.giveSearchConsoleAfterVisibility().catch((error) => console.error(`Catervas could not give the Search Console connector after Visibility: ${(error as Error).message}`)));
  }

  /**
   * A workspace signed in to Search Console for Visibility, which left Catervas, keeps that sign-in for its Search
   * Console connector, so that nobody loses access (cards kcard_0366a13b5e and kcard_ae315e4a67). The sign-in is
   * copied once, never over a newer one, and each agent of the workspace then is given the connector. It is done
   * once: the mark is set only after every agent has it, so an agent that could not be reached is tried at the next
   * waking. An agent made later is given the connector by an Owner, from the library.
   */
  private async giveSearchConsoleAfterVisibility(): Promise<void> {
    if (this.ctx.storage.kv.get<number>(SEARCH_CONSOLE_GIVEN_KEY) !== undefined || !this.env.VAULT_KEY) return;
    const groupId = this.workspace.spec().id;
    const secrets = await this.secrets();
    // Visibility's own secrets, such as its OpenRouter key and WordPress passwords, go with its data.
    forgetVisibilitySecrets(secrets, groupId);
    if (!secrets.has(`agent/${groupId}/connector/${VISIBILITY_SIGN_IN}/oauth`)) {
      this.ctx.storage.kv.put(SEARCH_CONSOLE_GIVEN_KEY, Date.now());
      return;
    }
    keepVisibilitySignIn(secrets, groupId);
    const agents = this.env.AGENTS;
    if (!agents) return;
    for (const member of this.pieces().agents.members(groupId)) {
      const answer = await agents.get(agents.idFromName(member.id)).addLibraryConnector({ name: SEARCH_CONSOLE }, "catervas");
      // An agent that has the connector already is left as it is.
      if ("refused" in answer && answer.refused.status !== 409) throw new CatervasError(answer.refused.status, `${member.name}: ${answer.refused.message}`);
    }
    this.ctx.storage.kv.put(SEARCH_CONSOLE_GIVEN_KEY, Date.now());
  }

  /**
   * Sign the workspace out of one of the connectors it answers, which signs out every agent of the workspace that
   * holds it. Google is asked to end the sign-in, and the old copy Visibility kept goes too, so that it is never
   * copied again.
   */
  async signOutWorkspaceConnector(name: string): Promise<Answer<{ done: true }>> {
    return guarded(async () => {
      if (name !== SEARCH_CONSOLE) throw new CatervasError(404, `The workspace answers no connector named "${name}".`);
      const groupId = this.workspace.spec().id;
      await (await this.workspaceSignIn()).signOut(groupId, SEARCH_CONSOLE);
      (await this.secrets()).removePrefix(`agent/${groupId}/connector/${VISIBILITY_SIGN_IN}/`);
      return { done: true as const };
    });
  }

  // Connectors answered with the workspace's own sign-in, which every agent of the workspace shares: Google Search
  // Console. An agent's object passes its agent's calls here, after its own check of the levels of access.

  /** Whether the workspace is signed in to one of the connectors it answers. */
  async workspaceConnectorSignedIn(name: string): Promise<boolean> {
    if (name !== SEARCH_CONSOLE || !this.workspace.specOrNull()) return false;
    return (await this.workspaceSignIn()).isSignedIn(this.workspace.spec().id, name);
  }

  /** Begin the workspace's sign-in to one of the connectors it answers. Gives the page to open in the browser. */
  async beginWorkspaceConnectorSignIn(name: string, origin: string): Promise<Answer<{ url: string }>> {
    return guarded(async () => {
      if (name !== SEARCH_CONSOLE) throw new CatervasError(404, `The workspace answers no connector named "${name}".`);
      // The browser comes back to the address the person called from, as for the workspace's other sign-ins.
      if (/^https?:\/\/[^/]+$/.test(origin) && origin !== this.ctx.storage.kv.get<string>(ORIGIN_KEY)) this.ctx.storage.kv.put(ORIGIN_KEY, origin);
      const url = await (await this.workspaceSignIn()).begin(this.workspace.spec().id, SEARCH_CONSOLE, {
        url: SEARCH_CONSOLE_URL,
        google: { scopes: [SEARCH_CONSOLE_SCOPE] },
      });
      return { url };
    });
  }

  /**
   * A call from an agent's container to Google Search Console, passed on by its agent's object: Catervas answers the
   * tools itself (search-console.ts) with the workspace's sign-in, renewed once when Google refuses it.
   */
  async workspaceConnectorCall(agentId: string, name: string, method: string, _headers: Record<string, string>, body: string | null): Promise<Response> {
    if (!this.isAgent(agentId)) return Response.json({ error: "This agent is not in this workspace." }, { status: 403 });
    if (name !== SEARCH_CONSOLE) return Response.json({ error: `The workspace answers no connector named "${name}".` }, { status: 404 });
    if (method !== "POST") return new Response(null, { status: 405, headers: { allow: "POST" } });
    let message: unknown;
    try {
      message = body ? JSON.parse(body) : undefined;
    } catch {
      message = undefined;
    }
    const groupId = this.workspace.spec().id;
    const request = searchConsoleRequest({
      target: async (forceRenew) => {
        const token = await (await this.workspaceSignIn()).accessToken(groupId, SEARCH_CONSOLE, forceRenew);
        return token ? { url: SEARCH_CONSOLE_URL, accessToken: token } : null;
      },
      signedOut: "This workspace is not signed in to Google Search Console, or Google ended the sign-in. An Owner presses Connect for Google Search Console on the agent's connectors.",
      fetch: this.send(),
    });
    const { status, answer } = await respond(
      {
        name,
        title: "Google Search Console",
        instructions: SEARCH_CONSOLE_INSTRUCTIONS,
        // The tools only read, and say so.
        tools: () => SEARCH_CONSOLE_TOOLS.map((tool) => ({ ...tool, annotations: { readOnlyHint: true } })),
        call: (_caller: null, tool, args) => callSearchConsoleTool(request, tool, args),
      },
      null,
      message,
    );
    return answer === undefined ? new Response(null, { status }) : Response.json(answer, { status });
  }

  /** The browser came back from a service the workspace signs in to through the relay. */
  async completeWorkspaceSignIn(state: string, code: string, iss?: string): Promise<Answer<{ connector: string }>> {
    return guarded(async () => {
      const done = await (await this.workspaceSignIn()).complete(state, code, iss);
      if (done.connector === SEARCH_CONSOLE) return { connector: "Google Search Console" };
      if (DomainMail.isConnector(done.connector)) {
        (await this.domainMail()).completed(this.workspace.spec().id);
        return { connector: "Cloudflare" };
      }
      return { connector: done.connector };
    });
  }

  private send(): typeof fetch {
    return (this.pieces().send ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init))) as typeof fetch;
  }

  /**
   * The workspace's email with its own domains (domain-mail.ts). The cloud keeps no connection open to the receiving
   * program in the person's Cloudflare account: the program sends a notice of each new email to the push address
   * below, which the Worker passes to `mailPushed`, and the email is collected then (owner, 6 December 2026).
   */
  private domainMail(): Promise<DomainMail> {
    this.domainMailMade ??= (async () => {
      const secrets = await this.secrets();
      const signIn = await this.workspaceSignIn();
      const relay = new SignInRelay(this.env.SIGN_IN_RELAY_URL || SIGN_IN_RELAY_URL, this.send());
      const mail = new DomainMail({
        signIn,
        vault: secrets,
        store: this.workspace.store,
        offered: async () => (await relay.apps()).cloudflare,
        fetch: this.send(),
        push: (groupId, token) => `${this.origin()}${mailPushPath(groupId, token)}`,
        ...(this.env.CATERVAS_MAIL_URL && { mailUrl: this.env.CATERVAS_MAIL_URL }),
        keepAlive: (work) => this.ctx.waitUntil(work),
        // A cloud object's database takes rows of 2 MB at most.
        mostRowBytes: 1_800_000,
      });
      mail.on("changed", (groupId) => this.tell({ type: "email", groupId }));
      // New mail starts the jobs that watch its address (card kcard_41b154077c).
      mail.on("arrived", () => void this.lookForEmailJobs());
      return mail;
    })();
    this.domainMailMade.catch(() => {
      this.domainMailMade = null;
    });
    return this.domainMailMade;
  }

  /**
   * Called by the Worker: the mail Worker's notice of a new email, with the workspace's push token, which is checked
   * here. Answers whether the notice was taken; the email is collected before this answers.
   */
  async mailPushed(token: string): Promise<boolean> {
    const spec = this.workspace.specOrNull();
    if (!spec || !this.workspace.store.mailBox(spec.id)) return false;
    const taken = await (await this.domainMail()).pushed(spec.id, token);
    // The runs the email starts begin before the answer, so the object is not put away before them.
    if (taken) await this.lookForEmailJobs();
    await this.settle();
    return taken;
  }

  /**
   * Look at the jobs that wake for each email: start a run for an email that waits, and while the hour's limit of a job
   * holds emails back, look again by the alarm when the limit frees a place (card kcard_41b154077c). The alarm is not
   * set for a run that is going, whose end starts the next email, so a long run never wakes the object each minute.
   */
  private lookForEmailJobs(): Promise<void> {
    if (!this.holdsWorkspace()) return Promise.resolve();
    const look = this.workspace.emailJobs.check().then(() => {
      if (!this.holdsWorkspace()) return;
      const next = this.workspace.emailJobs.nextLook();
      if (next === null) this.emailJobWakeups.clear("look");
      // A little after the place frees, so that the look finds it free.
      else this.emailJobWakeups.set("look", next + EMAIL_JOB_LOOK_LATER_MS);
    });
    this.ctx.waitUntil(look);
    return look;
  }

  // Called by Cloudflare.

  async fetch(request: Request): Promise<Response> {
    const person = JSON.parse(request.headers.get(PERSON_HEADER) ?? "null") as { id: string; email?: string | null; name?: string | null } | null;
    if (!person) return Response.json({ error: "Not signed in." }, { status: 401 });
    const people = request.headers.get(PEOPLE_HEADER);
    if (people !== null) this.addPeople(JSON.parse(people) as KanbanPerson[]);
    const url = new URL(request.url);
    // The address people reach Catervas at, for the pages other sites send the browser back to.
    if (url.origin !== this.ctx.storage.kv.get<string>(ORIGIN_KEY)) this.ctx.storage.kv.put(ORIGIN_KEY, url.origin);
    if (/^\/api\/groups\/[^/]+\/stream$/.test(url.pathname)) return this.openStream(request, person.id);
    const answer = await answerFetch(this.routes, request, {
      tooLarge,
      // Pictures, and the files people attach to board cards, which come as plain bytes.
      bodyLimits: [
        { type: /^image\//, bytes: MAX_FILE_BYTES },
        { type: /^application\/octet-stream/, bytes: MAX_ATTACHMENT_BYTES + 1024 },
      ],
      before: async (call) => {
        call.person = person;
        return undefined;
      },
    });
    await this.settle();
    return answer;
  }

  async alarm(): Promise<void> {
    this.wakeups.ring();
    await this.settle();
  }

  /**
   * A dashboard's message on its live connection. "ping" is answered by Cloudflare itself and never comes here. The
   * one message that does is "subscribe": the dashboard follows an agent's chat, and from then on that agent's new
   * events come over the connection, in the daemon's own words, so that it no longer asks for them every 1.5 seconds
   * (scaling study, step 3). The dashboard reads once what came before, from the number in "subscribed".
   */
  async webSocketMessage(socket: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const reply = (words: Record<string, unknown>) => {
      try {
        socket.send(JSON.stringify(words));
      } catch {
        // That dashboard went away.
      }
    };
    let agentId: unknown;
    try {
      const parsed = JSON.parse(typeof message === "string" ? message : new TextDecoder().decode(message)) as { type?: unknown; agentId?: unknown };
      if (parsed?.type !== "subscribe") return;
      agentId = parsed.agentId;
    } catch {
      return;
    }
    const attachment = (socket.deserializeAttachment() ?? {}) as StreamAttachment;
    if (typeof agentId !== "string" || attachment.personId === undefined || !this.mayFollow(attachment.personId, agentId)) {
      reply({ type: "error", error: "There is no such agent in this workspace." });
      return;
    }
    // A few agents at once, the newest last: the open agent, and one a chat on the Schedule follows.
    const following = [...(attachment.following ?? []).filter((each) => each !== agentId), agentId].slice(-MOST_FOLLOWED);
    socket.serializeAttachment({ ...attachment, following } satisfies StreamAttachment);
    const agents = this.env.AGENTS;
    const from = agents ? await agents.get(agents.idFromName(agentId)).followChat().catch(() => null) : null;
    reply({ type: "subscribed", agentId, ...(from !== null && { from }) });
  }

  /**
   * New events of an agent, which its object sends while a dashboard follows its chat. Each goes only to the
   * dashboards that follow that agent. Gives how many follow, so that the agent stops sending at none.
   */
  async agentEvents(agentId: string, events: StoredEvent[]): Promise<number> {
    const followers = this.ctx.getWebSockets().filter((socket) => {
      const attachment = (socket.deserializeAttachment() ?? {}) as StreamAttachment;
      return attachment.personId !== undefined && (attachment.following ?? []).includes(agentId) && this.mayFollow(attachment.personId, agentId);
    });
    for (const socket of followers) {
      for (const stored of events) {
        try {
          socket.send(JSON.stringify({ type: "event", agentId, ...stored }));
        } catch {
          // That dashboard went away; Cloudflare closes its connection.
          break;
        }
      }
    }
    return followers.length;
  }

  async webSocketClose(socket: WebSocket, code: number): Promise<void> {
    try {
      socket.close(code === 1005 ? 1000 : code, "Closed.");
    } catch {
      // Already closed.
    }
  }

  // Inside.

  private async toolRoutes(): Promise<RouteTable> {
    const table = new RouteTable();
    // The proxy knows the agent from the container its call came from, so the call carries no secret to check.
    const mirror = (agentId: string) => {
      const found = this.mirrors()[agentId];
      if (!found) throw new CatervasError(401, "This request did not come from an agent of this workspace.");
      return found;
    };
    const groupId = () => this.workspace.spec().id;
    // An agent in the cloud names a file in its own container, which its object reads through the box program.
    const agents = this.env.AGENTS;
    // With a container for each conversation, the file is in the container of the conversation the call came from.
    const folderOf = (agentId: string, conversation?: string): ProjectFolder =>
      agents
        ? {
            read: async (file, { most, tooLarge: over, what }) => {
              const answer = await agents.get(agents.idFromName(agentId)).projectFile(file, most, what, conversation);
              if ("refused" in answer) throw new CatervasError(answer.refused.status, answer.refused.message);
              if ("tooLarge" in answer.value) throw over();
              return { name: answer.value.name, bytes: answer.value.bytes };
            },
          }
        : new UnreachableProjectFolder(() => "This deployment has no agents' containers, so no file can be read from one.");
    // The workspace connector also carries the goal's tools, and hands over with each answer what Catervas told the
    // agent while it was in the middle of a reply.
    // Pull requests are read with the workspace's own GitHub sign-in, as every agent of a Cloud workspace uses it,
    // through the workspace's way to the internet, which the tests replace with a stand-in GitHub.
    const githubGet = async (): Promise<GitHubGet | null> => {
      const token = await this.vault.get("github-token");
      const api = this.env.GITHUB_API_URL || "https://api.github.com";
      return token
        ? async (route: string) => {
            const answer = await this.send()(`${api}${route}`, { headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "user-agent": "Catervas" } }).catch(() => null);
            if (!answer) return { status: null, body: null };
            return { status: answer.status, body: await answer.json().catch(() => null) };
          }
        : null;
    };
    // A repair's pull request is read when it finishes; the sign-in is fetched from the vault for that call only.
    const repairGet: GitHubGet = async (route) => {
      const get = await githubGet();
      return get ? get(route) : { status: null, body: null };
    };
    const factory = workspaceFactoryTools(this.workspace.store, () => this.workspace.kanban, {
      // The cloud keeps no spending per agent yet, so a repair's budget is not measured here, as for runs.
      repairs: new RepairTools(this.workspace.store, {
        github: () => repairGet,
        writeReport: (caller, name, markdown) => reportWriter(this.workspace.items, caller.groupId, mirror(caller.agentId).name)(name, markdown),
      }),
      // Improvements against a policy's targets (card kcard_9871f621fb), read and reported as repairs are.
      improvements: new ImprovementTools(this.workspace.store, {
        github: () => repairGet,
        writeReport: (caller, name, markdown) => reportWriter(this.workspace.items, caller.groupId, mirror(caller.agentId).name)(name, markdown),
      }),
      // Rollouts to the test environment (card kcard_37a2fcc3ec): the test environment is asked through the workspace's
      // way to the internet, as GitHub is, so that the tests can stand in for it.
      deployments: new DeploymentTools(this.workspace.store, {
        fetch: (url, init) => this.send()(url, init),
        github: () => repairGet,
        writeReport: (caller, name, markdown) => reportWriter(this.workspace.items, caller.groupId, mirror(caller.agentId).name)(name, markdown),
      }),
      failedAttempt: (groupId, run, stepId) => this.factoryRunner.failAttempt(groupId, run, stepId),
      // A failed attempt is a fault of its conversation, for the count of faults that repeat and context-learn.
      failed: (groupId, failure) => recordFailedAttempt(this.context, groupId, failure, (agentId, conversation) => this.workspace.store.teamPeerOf(agentId, conversation)),
      // Delivery is checked with the workspace's own GitHub sign-in, as every agent of a Cloud workspace uses it.
      deliver: async (caller, run, input) => {
        const get = await githubGet();
        const title = this.workspace.store.getKanbanCard(run.applicationId)?.title ?? run.applicationId;
        const done = await deliver(this.workspace.store, caller.groupId, run, input, get, reportWriter(this.workspace.items, caller.groupId, mirror(caller.agentId).name), title, Date.now());
        return {
          message: `Delivered. The report is the page ${done.report}. Tell the person where it is, and write what a later run would need with add_knowledge.`,
          run: done.run.id,
          state: done.run.state,
          pullRequest: { number: done.pullRequest.number, state: done.pullRequest.state, checks: done.pullRequest.checks },
        };
      },
    });
    await registerWorkspaceMcp(table, this.workspace.items, this.workspace.files, this.workspace.kanban, (agentId, _secret, conversation) => {
      const found = mirror(agentId);
      // The card goes in the conversation the call came from, which the runner names. It is never guessed.
      const known = conversation !== undefined && (found.sessions ?? []).includes(conversation);
      return {
        groupId: groupId(),
        agentId,
        agentName: found.name,
        folder: folderOf(agentId, conversation),
        handOver:
          known && agents
            ? (file, note) => {
                this.ctx.waitUntil(
                  agents
                    .get(agents.idFromName(agentId))
                    .fileGiven(conversation, { groupId: file.groupId, fileId: file.id, name: file.name, bytes: file.bytes, fileType: file.type, note })
                    .catch(() => undefined),
                );
              }
            : "Catervas cannot tell which conversation this call came from, so it cannot show the file to the person. Tell the person in your reply where the file is in your project folder, and ask them to put you to sleep and wake you again so that you can give files.",
        book: this.workspace.jobBook,
        fullAccess: found.approvals === "auto-all",
        ask: (question, kind) => this.askOwner(agentId, question, kind),
        conversation: known ? conversation : null,
        inRun: known && this.workspace.jobs.owns(agentId, conversation),
        run: conversation === undefined ? null : (this.workspace.store.runSessions(agentId).get(conversation)?.runId ?? null),
        // propose_context_change, decided from the conversation the header names, even one older than the mirror's
        // newest 200: the card's link is kept here, and the person's words in the agent's own object.
        proposalOrigin: () =>
          proposalOrigin({
            conversation: conversation ?? null,
            inRun: conversation !== undefined && (this.workspace.jobs.owns(agentId, conversation) || this.workspace.store.runSessions(agentId).has(conversation)),
            peer: cardPeer(
              conversationCards(
                conversation ?? null,
                false,
                (session) => this.workspace.store.cardsOfConversation(agentId, session),
                (cardId) => this.workspace.store.getKanbanCard(cardId)?.assignee === agentId,
              ),
            ),
            lastMessage: async () => (conversation === undefined || !agents ? null : agents.get(agents.idFromName(agentId)).lastMessage(conversation)),
            contextJob: conversation === undefined ? null : this.context.contextJobOfRun(this.workspace.specOrNull()?.id ?? "", this.workspace.store.runSessions(agentId).get(conversation)?.runId),
          }),
        // The acceptance check and handover tools act on the card that opened this conversation, as the store records it.
        conversationCards: () =>
          conversationCards(
            conversation ?? null,
            conversation !== undefined && (this.workspace.jobs.owns(agentId, conversation) || this.workspace.store.runSessions(agentId).has(conversation)),
            (session) => this.workspace.store.cardsOfConversation(agentId, session),
            (cardId) => this.workspace.store.getKanbanCard(cardId)?.assignee === agentId,
          ),
        // Questions as a card in the chat the call came from, as on a person's own computer. Nobody reads a run of a
        // job as it goes, so a card there would only make the run wait.
        askInChat: !known || !agents
          ? "Catervas cannot tell which conversation this call came from, so it cannot show the questions in the chat. Ask them with ask_the_person instead."
          : this.workspace.jobs.owns(agentId, conversation)
            ? "This conversation is a run of a job, which nobody reads as it goes. Ask with ask_the_person instead, or go on without asking."
            : (questions) => {
                const id = `chatq-${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
                this.ctx.waitUntil(
                  agents
                    .get(agents.idFromName(agentId))
                    .questionsAsked(conversation, id, questions)
                    .catch(() => undefined),
                );
                return id;
              },
        // A card with a Sign in button for one of the agent's connectors, in the chat the call came from, checked as
        // for questions in the chat. The agent's own object checks that it holds the connector.
        askToSignIn: !known || !agents
          ? "Catervas cannot tell which conversation this call came from, so it cannot show a sign-in card in the chat. Ask with ask_the_person instead."
          : this.workspace.jobs.owns(agentId, conversation)
            ? "This conversation is a run of a job, which nobody reads as it goes. Ask the person with ask_the_person to sign in from your Connectors tab."
            : async (name, reason) => {
                const id = `chatq-${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
                const answer = await agents.get(agents.idFromName(agentId)).signInAsked(conversation, id, name, reason);
                if ("refused" in answer) throw new CatervasError(answer.refused.status, answer.refused.message);
                return answer.value.title;
              },
        // A question put on Waiting on you with ask_the_person shows as its card in the chat it was asked from too.
        ...(known &&
          agents && {
            showAskedCard: (groupId: string, cardId: string) => {
              this.ctx.waitUntil(agents.get(agents.idFromName(agentId)).cardAsked(conversation, groupId, cardId).catch(() => undefined));
            },
          }),
        // A page or spreadsheet the agent made or changed shows as a card that opens it, and in the
        // panel beside the chat, whatever way the agent made the change (owner, 11 December 2026): a call that names no
        // conversation, such as one from the agent's own script, goes to the conversation it is replying in now.
        ...(agents && {
          showItemChanged: (change: ItemChange) => {
            this.ctx.waitUntil(agents.get(agents.idFromName(agentId)).itemChanged(known ? conversation : null, change).catch(() => undefined));
          },
        }),
        // show_in_chat: a card that opens an item, in the chat the person asked from, never guessed.
        showItem:
          known && agents
            ? (item: ShownItem) => {
                this.ctx.waitUntil(agents.get(agents.idFromName(agentId)).itemShown(conversation, item).catch(() => undefined));
              }
            : "Catervas cannot tell which conversation this call came from, so it cannot show a card in the chat. Name the item in your reply instead.",
      };
      // The Design System's tools need no vault, so every workspace has them.
    }, this.workspace.notices, undefined, await this.domainMail().catch(() => undefined), this.designSystem, factory, this.context, this.fixedSteps);
    await registerWhiteboardMcp(table, this.whiteboardHost(), (agentId) => {
      const found = mirror(agentId);
      return { agentId, agentName: found.name, groupId: groupId(), fullAccess: found.approvals === "auto-all", ask: (question, kind) => this.askOwner(agentId, question, kind) };
    });
    await registerJobsMcp(table, this.workspace.jobs, (agentId) => mirror(agentId).id, this.workspace.loops);
    return table;
  }

  /** The workspace's whiteboards as the whiteboard tools reach them. A change is made to the newest version and saved in one step. */
  private whiteboardHost(): WhiteboardHost {
    const workspace = this.workspace;
    return {
      boards: () => workspace.store.listBoards(workspace.spec().id).map((entry) => ({ scope: { kind: "board" as const, id: entry.id }, name: entry.name })),
      doc: (scope) => workspace.store.getBoard(scope)?.doc ?? EMPTY_BOARD,
      change: (scope, change) => {
        const saved = workspace.store.getBoard(scope);
        const parsed = BoardDoc.safeParse(change(saved?.doc ?? EMPTY_BOARD));
        if (!parsed.success) {
          throw new CatervasError(400, `The whiteboard could not take this change: ${parsed.error.issues.map((issue) => issue.message).join(" ")}`);
        }
        workspace.saveBoard(scope, parsed.data, saved?.version ?? 0);
        workspace.jobs.refresh();
      },
      createBoard: (groupId, name) => {
        const made = workspace.createBoard(groupId, { name });
        return { scope: made.scope, name: made.title };
      },
      renameBoard: (boardId, name) => {
        const view = workspace.renameBoard(boardId, { name });
        return { scope: view.scope, name: view.title };
      },
    };
  }

  /**
   * Ask a person to approve something an agent wants Catervas itself to do, such as deleting a spreadsheet. The
   * question is put in the agent's chat and the Inbox like any approval request, by the agent's own object, which
   * tells this object the answer. Resolves true when the person allows it.
   */
  private askOwner(agentId: string, question: string, kind: ToolKind): Promise<boolean> {
    const id = `${OWNER_QUESTION}${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
    const answer = new Promise<boolean>((resolve) => this.ownerQuestions.set(id, resolve));
    const agents = this.env.AGENTS;
    if (!agents) {
      this.ownerQuestions.delete(id);
      return Promise.resolve(false);
    }
    const options = [
      { id: "allow", label: "Allow", kind: "allow_once" as const },
      { id: "reject", label: "Refuse", kind: "reject_once" as const },
    ];
    this.ctx.waitUntil(
      agents
        .get(agents.idFromName(agentId))
        .askPerson({ id, sessionId: undefined, question, kind, options })
        .catch(() => this.questionAnswered(agentId, id, null)),
    );
    return answer;
  }

  /** The models an agent's program offers, as the workspace last heard from an agent of that program, or null. */
  private modelsOf(agentId: string): { value: string; label: string }[] | null {
    const harness = this.mirrors()[agentId]?.harness.id;
    if (!harness) return null;
    const option = this.ctx.storage.kv.get<Record<string, HarnessChoices>>(CHOICES_KEY)?.[harness]?.options.find(isModelOption);
    if (!option || option.choices.length === 0) return null;
    return option.choices.map((choice) => ({ value: choice.value, label: choice.name || choice.value }));
  }

  /** A job's connectors, with the keys it holds, as one conversation of its run is lent them. */
  private async lendJobConnectors(jobId: string, names: string[]): Promise<LentConnector[]> {
    const shelf = cloudJobShelf().connectors;
    const lent: LentConnector[] = [];
    for (const name of names) {
      const keys: Record<string, string> = {};
      for (const key of shelf.find((each) => each.name === name)?.secrets ?? []) keys[key] = (await this.vault.get(jobKey(jobId, name, key))) ?? "";
      const made = cloudJobConnector(name, keys);
      if (made) lent.push(made);
    }
    return lent;
  }

  /** Whether one of the agent's runs is going, and, with a conversation, whether that conversation is a going run's. */
  async runGoing(agentId: string, sessionId?: string): Promise<boolean> {
    if (sessionId !== undefined) return this.workspace.jobs.owns(agentId, sessionId);
    return this.workspace.jobs.runsFor(agentId);
  }

  private mirrors(): Record<string, AgentMirror> {
    return this.ctx.storage.kv.get<Record<string, AgentMirror>>(AGENTS_KEY) ?? {};
  }

  /**
   * Whether a person may follow an agent's chat over the workspace's connection. Anyone the connection was opened
   * for may talk to the workspace's agents, as the rights table says for the chat's own route, so the agent need only
   * be one of this workspace. Private agents will narrow this to their own person.
   */
  private mayFollow(personId: string, agentId: string): boolean {
    const people = this.ctx.storage.kv.get<KanbanPerson[]>(PEOPLE_KEY) ?? [];
    return this.isAgent(agentId) && people.some((person) => person.id === personId);
  }

  private isAgent(agentId: string): boolean {
    return agentId in this.mirrors();
  }

  /** This month's spending, started afresh when the month has changed since the last call. */
  private month(): SpendingState {
    const now = Date.now();
    const kept = this.ctx.storage.kv.get<SpendingState>(SPENDING_KEY);
    if (kept && kept.month === monthOf(now)) return kept;
    const fresh = freshSpending(now, kept);
    this.ctx.storage.kv.put(SPENDING_KEY, fresh);
    // A new month lets go what the last month's limit held back.
    const spec = this.workspace.specOrNull();
    if (kept?.reached && spec) this.workspace.notices.release(spec.id, LIMIT_HOLD);
    return fresh;
  }

  private spendingView(state: SpendingState): SpendingView {
    return {
      month: state.month,
      limitUsd: state.limit === null ? null : state.limit / 1e6,
      usedUsd: state.used / 1e6,
      calls: state.calls,
      tokens: state.tokens,
      reached: state.limit !== null && state.used >= state.limit,
      priced: Object.keys(this.prices).length > 0,
    };
  }

  private allNotices(): Notice[] {
    return this.ctx.storage.kv.get<Notice[]>(NOTICES_KEY) ?? [];
  }

  /** A notice in the Inbox of each Owner of the workspace. The newest 100 are kept. */
  private noticeOwners(kind: Notice["kind"], text: string): void {
    const people = this.ctx.storage.kv.get<KanbanPerson[]>(PEOPLE_KEY) ?? [];
    const owners = people.filter((person) => person.role === "owner");
    const at = Date.now();
    const fresh = owners.map((owner) => ({ id: `ntc_${crypto.randomUUID().slice(0, 12)}`, personId: owner.id, kind, text, at }));
    this.ctx.storage.kv.put(NOTICES_KEY, [...this.allNotices(), ...fresh].slice(-100));
    // Each notice goes only to its own person's open dashboards.
    for (const notice of fresh) {
      for (const socket of this.ctx.getWebSockets(notice.personId)) {
        try {
          socket.send(JSON.stringify({ type: "notice", notice } satisfies WorkspaceNews));
        } catch {
          // That dashboard went away.
        }
      }
    }
  }

  private count() {
    const namespace = this.env.CONTAINER_COUNT;
    return namespace ? namespace.get(namespace.idFromName("all")) : null;
  }

  /**
   * The count of the awake containers of this workspace's organisation, kept in a count object of its own, and its
   * cap. Null where the deployment sets no cap, has no count objects, or the workspace belongs to no organisation.
   */
  private async organisationCount() {
    const namespace = this.env.CONTAINER_COUNT;
    const most = this.caps.organisation;
    if (!namespace || most === undefined) return null;
    const organisationId = await this.organisationOf(this.workspace.spec().id);
    return organisationId ? { count: namespace.get(namespace.idFromName(`organisation:${organisationId}`)), most } : null;
  }

  private running(): string[] {
    return this.ctx.storage.kv.get<string[]>(RUNNING_KEY) ?? [];
  }

  /**
   * People named on a call, as the Worker found them in the account database: each one is added to the workspace's
   * list, or has their name and role brought up to date. Nobody is taken out here; only `setPeople` does that.
   */
  private addPeople(given: KanbanPerson[]): void {
    const people = [...(this.ctx.storage.kv.get<KanbanPerson[]>(PEOPLE_KEY) ?? [])];
    for (const person of given) {
      const at = people.findIndex((each) => each.id === person.id);
      if (at < 0) people.push(person);
      else people[at] = { ...people[at]!, ...person };
    }
    this.keepPeople(people);
  }

  private keepPeople(people: KanbanPerson[]): void {
    const before = JSON.stringify(this.ctx.storage.kv.get(PEOPLE_KEY) ?? []);
    if (before === JSON.stringify(people)) return;
    this.ctx.storage.kv.put(PEOPLE_KEY, people);
    const still = new Set(people.map((each) => each.id));
    for (const socket of this.ctx.getWebSockets()) {
      const { personId } = (socket.deserializeAttachment() ?? {}) as { personId?: string };
      if (personId === undefined || !still.has(personId)) socket.close(4003, "You are no longer in this workspace.");
    }
    // Everyone still here is told, so that the Members tab and what each person may do follow at once.
    const spec = this.workspace.specOrNull();
    if (spec) this.tell({ type: "people", groupId: spec.id });
  }

  /** One open dashboard's live connection: everything that changes in the workspace from now on. */
  private openStream(request: Request, personId: string): Response {
    if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
      return Response.json({ error: "This address takes a WebSocket." }, { status: 426 });
    }
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    // Accepted by Cloudflare's hibernation API, so that the object can be put away while the connection waits.
    this.ctx.acceptWebSocket(server, [personId]);
    server.serializeAttachment({ personId });
    return new Response(null, { status: 101, webSocket: client });
  }

  private tell(news: WorkspaceNews): void {
    const words = JSON.stringify(news);
    for (const socket of this.ctx.getWebSockets()) {
      try {
        socket.send(words);
      } catch {
        // That dashboard went away; Cloudflare closes its connection.
      }
    }
  }

  /** Keep in the account database the workspace of what was made here, once each. */
  private note(places: { id: string; kind: PlaceKind }[]): void {
    const spec = this.workspace.specOrNull();
    if (!spec) return;
    const fresh = places.filter((place) => this.ctx.storage.kv.get(PLACE_KEY(place.id)) === undefined);
    if (fresh.length === 0) return;
    this.notes.push(
      this.accounts.notePlaces(spec.id, fresh).then(() => {
        for (const place of fresh) this.ctx.storage.kv.put(PLACE_KEY(place.id), place.kind);
      }),
    );
  }

  /** Wait for the notes to the account database, so that a call's answer never names what the Worker cannot find. */
  private async settle(): Promise<void> {
    while (this.notes.length > 0) await Promise.all(this.notes.splice(0));
  }
}

/** The conversations of an agent's view in which a question asked with ask_in_chat still waits. */
function chatSessions(view: CloudAgentView): string[] {
  return [...new Set((view.chatQuestions ?? []).map((question) => question.sessionId))];
}
