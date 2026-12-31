import { claudeOutcome, SIGN_IN_STOPPED } from "./quickStartLogic";
import { moveNewPage, startNewPage } from "./newPage";
import { hasSavedKey, isPanelClosed, needsModel } from "./connectModelLogic";
import { firstMessageAgents, takeFirstMessage, withFirstMessage } from "./firstMessage";
import { localThread, recoverLocal, recoverWaiting, rememberLocal, rememberWaiting } from "./localThreads";
import { request } from "./requestProgress";
import { chatDraftKey, keepChatDraft, readChatDraft } from "./chatDrafts";
import { restartQuestion, type RestartQuestion } from "./restartWords";
import { homeAfterDeleting, LOOSE_SPACE, placeOf as railPlaceOf, workspaceOnScreen, type Place as RailPlace } from "./space";
import { useSyncExternalStore } from "react";
import { joinSession, joinThread, ListNews, newsNumber } from "./threadNews";
import { listMark, QUESTIONS_AT_FIRST, type QuestionSettings, type ActivityPage, type ConversationOverview, type ChatAnswer, type ReadyMadeSpaceId, type StoredEvent, type UpdateAgentInput, type WorkspaceColour } from "@catervas/core";
import { artifactsOf, guidesOf, type Makeable, type WorkspaceItemSummary } from "./workspaceItems";
import { setArtifactKind, type ArtifactKindChoice } from "./placeLists";
import { cannotMoveInto, movedWords, placeOf, siblingsOf } from "./pageTree";
import { deletedWords, restoredWords } from "./pageVersions";
import type {
  AutostartView,
  DeviceNews,
  PhonesView,
  WorkspaceRepositories,
  Ecosystem,
  EcosystemAdded,
  FirstUseChoice,
  FirstUseView,
  JobDetail,
  JobRunEntry,
  JobSave,
  JobSummary,
  LoopSettings,
  LoopSymbol,
  LoopTemplateView,
  LoopView,
  JobStatus,
  PageTextHit,
  PageChange,
  PageVersion,
  GoalView,
  VersionInfo,
  WorkspaceItem,
  WorkspaceSpending,
  WorkspaceThread,
  WorkspaceNotice,
  WaitingMessageView,
} from "@catervas/daemon";
import type {
  AgentUsage,
  AgentView,
  BackupInfo,
  BackupState,
  OldDays,
  OldKind,
  StorageView,
  UsageDays,
  UsageThreadView,
  UsageView,
  DiscordStatus,
  Finding,
  GitHubAccount,
  GroupView,
  ListedRepository,
  HarnessFileView,
  HarnessView,
  HomeSkill,
  SessionView,
  SignInAttempt,
  SkillCatalogEntry,
  MissingFile,
  ProjectFileView,
  PullRequestChanges,
  SkillContents,
  SkillInfo,
  ChatKeyView,
  SlackStatus,
  VoiceStatus,
  UpdateNews,
} from "@catervas/daemon";
import type { GlobalSection } from "./globalSettingsLogic";
import { ArrivedEvents, isHeldAway, withoutAway, type ArrivedEvent } from "./arrivedEvents";
import type { ChatMark, MessageHit } from "@catervas/core";
import { historyKey, mergeEvents, type HistoryPart, type HistoryState } from "./history";
import type { Attached, UploadAnswer } from "./attach";
import { followConversation, freeFor, lastSeq, type WaitingCard, type WaitingMessage } from "./waitingLogic";
import { namedOrKept, placeToOpen, readPlace, shownPlace, writePlace, type Place } from "./place";
import { addsStep, placeAt, showAddress } from "./address";
import type { DesignSection } from "./designSystemApi";
import type { ChoiceRoute, ModelAtLimit, ModelCenterView, ClaudeConnectorsView, ChatGptConnectorsView, ModelSourceKind } from "@catervas/core";
import { keepPageKey, liveProtocols, provePage, shownAddress } from "./pageKey";
import { NOT_ANSWERING, readLink, retryDelay, startWith, whyNotReceived } from "./connection";
import { typesNow, updateRuns } from "./updateNoticeLogic";
import { afterSuccess, nameOf, raised } from "./problems";
import { Once } from "./once";
import { firstPage } from "./firstPage";
import { newDeviceWords, type AccountView } from "./catervasAccountLogic";
import { needsOwnApp, type AppProvider, type OwnAppView } from "./ownApps";
import { wantAgentTab, type AgentTab } from "./agentTabs";
import { previewAddress } from "./previewAddress";
import { comeBackToApp, inDesktopApp, newSignInTab, showSignInPage } from "./desktopApp";
import { checkedSignInPage } from "./signInPage";
import { forgetPin, readPins } from "./pins";

export interface Toolchain {
  id: string;
  name: string;
}

export interface State {
  phase: "loading" | "ready" | "signed-out" | "offline";
  /**
   * Whether the live connection to Catervas is open. "lost" once a try to open
   * it has failed, until one works. While it is lost the page says so, because
   * what it shows may be out of date.
   */
  connection: "live" | "lost";
  /** Whether a part the dashboard can do without, such as voice typing, could not be read at the start. */
  partsMissing: boolean;
  agents: AgentView[];
  harnesses: HarnessView[];
  toolchains: Toolchain[];
  /** The shared shelf of skills that agents get their own copies from. */
  skills: SkillInfo[];
  /** Ready-made skills that ship with Catervas. */
  skillCatalog: SkillCatalogEntry[];
  /** Whether agents can be run in containers on this machine. */
  containers: boolean;
  /** GitHub accounts that have been signed in to, and whether signing in is possible at all. */
  github: { available: boolean; accounts: GitHubAccount[] };
  /**
   * The apps the person registered with each service, where this Catervas asks for them, as on a person's own
   * computer. Null until read, and where it does not ask.
   */
  ownApps: OwnAppView[] | null;
  /** This copy's optional Catervas account, or null until Settings read it. */
  account: AccountView | null;
  /** The phones and browsers that reach this computer, or null until Settings read them. */
  phones: PhonesView | null;
  /** Whether who is here and their account were asked for, so that the first start does not change under the person. */
  accountRead: boolean;
  /** What Catervas last learned about a newer release of itself. Null until it is read. */
  update: UpdateNews | null;
  /** The version that ran when this page was opened, to see when another one runs. */
  updateFirst: string | null;
  /** When the person pressed Update in this page, until the update ended. */
  updatePressedAt: number | null;
  /** The service whose numbered steps for registering an app are shown, or null. */
  appSetup: { provider: AppProvider; signsIn: boolean } | null;
  /** The owner's Discord bot, as a second way to reach agents. */
  discord: DiscordStatus;
  /** Voice typing: which speech service turns the owner's recordings into text. */
  voice: VoiceStatus | null;
  /** The answer to the first-use question and how far its checklist has come, or null when it could not be read. */
  firstUse: FirstUseView | null;
  /** What Catervas asks the person beside the questions of an agent's own mode (Settings, Questions). */
  questions: QuestionSettings;
  /** True while the first-use question is shown again because the person asked for it. */
  askingFirstUse: boolean;
  /** True while the start page waits for a sign-in, over the chat of the agent that it made. */
  agentUnderStart: boolean;
  /** Groups of agents that use one set of connections. */
  groups: GroupView[];
  /** Each agent's own Model center, by agent, once read. */
  modelCenters: Record<string, ModelCenterView>;
  /** The Claude account of each agent and its connectors, by agent, once read. */
  claudeConnectors: Record<string, ClaudeConnectorsView>;
  /** A message that a search opened, until its chat shows it. */
  messageAsked: { agentId: string; sessionId: string; key: number; words: string } | null;
  /** The tab ChatGPT Connectors, by agent, once it was opened. */
  chatgptConnectors: Record<string, ChatGptConnectorsView>;
  /** The agent whose Model center each workspace's Settings show, by workspace. */
  modelCenterAgents: Record<string, string>;
  /** The group shown on the Groups page. */
  selectedGroupId: string | null;
  /**
   * The workspace on screen: a group's id, or LOOSE_SPACE for the agents in no workspace. The owner chose on
   * 2026-11-22 that one workspace fills the screen at a time; the switcher at the top left changes it.
   */
  space: string | null;
  /** The tab open on a workspace's page. */
  workspaceTab: WorkspaceTab;
  /** The job open on a workspace's Jobs tab: its id, "new" for a job being made in a chat, "new-steps" for one made step by step, or null for the list. */
  openJobId: string | null;
  /** The design system open on the tab "design-system" of a workspace, by its id, or null when none is open. */
  openDesignSystem: string | null;
  /** The section that the open design system shows, and the item open in it, or null when none is. */
  designSection: DesignSection;
  designItem: string | null;
  /** The job open on the Jobs tab of an agent in no workspace, in the same way, or null for its list. */
  openAgentJob: { agentId: string; jobId: string } | null;
  /** How many times each workspace's spending changed, so that the amount beside its name reads it again. */
  spendingChanges: Record<string, number>;
  /** How many times each workspace's record of its agents' actions changed, so that an open Activity tab reads it again. */
  activityChanges: Record<string, number>;
  /**
   * Every thread of a workspace's agents, by the workspace's id, once read: each conversation with the person's
   * requests and whether it is settled (threads, owner, 19 December 2026). Waiting on you, Settled and the panel
   * beside the chat read it.
   */
  threads: Record<string, WorkspaceThread[]>;
  /** Each workspace's notices from Catervas, which Waiting on you lists under "From Catervas", read with its threads. */
  notices: Record<string, WorkspaceNotice[]>;
  page: "home" | "waiting" | "agents" | "groups" | "library" | "discord" | "voice" | "settings" | "item" | "deleted";
  /** The tab of the open agent's page. Each agent opens on its chat, unless it was opened for another tab. */
  agentTab: AgentTab;
  /** The section the Settings page for the whole of Catervas shows. */
  globalSection: GlobalSection;
  /** How every job stands: whether it is switched on, its run that is going and the last that ended. */
  jobStatuses: JobStatus[];
  /** Each workspace's goal, by the workspace's id: what it says, the agent it is handed to and that agent's last report. */
  goals: Record<string, GoalView>;
  selectedAgentId: string | null;
  /** The page open on the "item" screen, and the workspace it is in. */
  selectedItem: { groupId: string; itemId: string } | null;
  /**
   * The place of the sidebar the open item was opened from, such as an agent, Home or Artifacts. The item stays in
   * that place instead of moving the person to Artifacts (owner, 9 December 2026). Null counts the item as Home's.
   */
  itemPlace: RailPlace | null;
  /**
   * An agent's settings, open in a panel over the page, and the section they open on. `confirmDelete` opens them with
   * the delete question already showing.
   */
  settingsPanel: { agentId: string; section: SettingsSection; confirmDelete?: boolean } | null;
  sessions: Record<string, SessionView[]>;
  selectedSession: Record<string, string | null>;
  /**
   * The events held for each agent, in order of their numbers: for each
   * conversation that has been opened, the turns fetched so far, and for every
   * conversation, what has happened since the agent was first looked at.
   */
  events: Record<string, StoredEvent[]>;
  /** How much of each opened conversation is held, by `historyKey`. */
  history: Record<string, HistoryState>;
  /**
   * Agents that are running and have been given a change that only takes effect
   * the next time they start, such as a connector or an approval rule.
   */
  /** Agents whose restart, which the person asked for, would stop work: what the question about it says. */
  askingRestart: ({ agentId: string; name: string } & RestartQuestion)[] | null;
  /**
   * The mode chosen for a thread that is not open yet: under the agent's id for its next new thread, and under the
   * key of a chat (chatDraftKey) for one that opens now.
   */
  nextMode: Record<string, string>;
  /**
   * Messages written while the agent was busy, by "<agent id> <conversation id>",
   * waiting to be sent once it is free. They are kept only while this page is open.
   */
  waiting: Record<string, WaitingMessage[]>;
  /** Choices for the next message, keyed like waiting messages so the menu can show them. */
  heldChoices: Record<string, { route: ChoiceRoute; value: string }[]>;
  submitting: Record<string, { text: string; after: number }>;
  failedThreads: Record<string, boolean>;
  /** The last thing that went wrong, in words fit to show. */
  problem: string | null;
  /**
   * A short notice of something that was done, such as where a page was moved, with a way to undo it. It is
   * announced politely and does not take the keyboard away from what the person is doing.
   */
  doneNotice: { id: number; text: string; undo?: () => void; dark?: boolean } | null;
  /** An earlier version of the open page, shown read-only in its place (connected pages, stage 4). */
  viewingVersion: { itemId: string; number: number } | null;
  /**
   * Set when the problem shown is an agent's harness not being signed in, so
   * that the banner can offer a way straight to that agent's sign-in. It holds
   * the problem's own words, and counts only while they are the ones shown.
   */
  problemSignIn: { agentId: string; message: string } | null;
  /** Something slow under way that the person started, said in words, such as "Making a Claude Code agent…". */
  working: string | null;
  /** Agents that are being deleted right now, so their Delete button can say so and not be pressed twice. */
  removing: Record<string, true>;
}

/** The sections of an agent's settings panel. */
export type SettingsSection = "details" | "general" | "instructions" | "access" | "safety" | "manage";

/** Where the daemon gives a page as a Word file or a PDF file. */
export function pageExportAddress(itemId: string, format: "docx" | "pdf"): string {
  return `/api/items/${encodeURIComponent(itemId)}/export?format=${format}`;
}

function projectFileAddress(agentId: string, sessionId: string, path: string): string {
  return `/api/agents/${agentId}/sessions/${encodeURIComponent(sessionId)}/file?path=${encodeURIComponent(path)}`;
}

/** The file name a download's header gives, in full with every letter where it says so, or `fallback`. */
export function fileNameOf(disposition: string | null, fallback: string): string {
  if (!disposition) return fallback;
  const full = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
  if (full) {
    try {
      return decodeURIComponent(full[1]!.trim());
    } catch {
      // A name that is not written correctly is read from the plain form instead.
    }
  }
  const plain = /filename="([^"]*)"/i.exec(disposition);
  return plain?.[1] || fallback;
}

/** The answer to a message for a conversation that works on another one, possibly from a second window. */
const STILL_WORKING = 423;
/** How long until the page asks again whether the service has a waiting message, after a lost answer. */
const HAND_AGAIN_MS = 3_000;
/** What the card of a message says that went out without an answer, or that Catervas did not take. */
const NOT_GONE = "This possibly did not go. Read the end of the thread, then send it now or take it back.";

/** Why an agent program could not be installed. */
export interface InstallProblem {
  /** In plain words, with what to do. */
  words: string;
  /** What the installer itself said, or null when it said nothing. */
  output: string | null;
  /** False when Catervas itself did not answer. A command for the program does not help then. */
  answered: boolean;
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** Catervas said that this browser is not signed in to it, rather than that something else is. */
    readonly signedOut = false,
    /** What another program said, such as an installer, for a person who wants to know more. */
    readonly output: string | null = null,
    /** When a refused GitHub sign-in can be tried again, in milliseconds. */
    readonly retryAt: number | null = null,
  ) {
    super(message);
  }
}

/**
 * Whether a failure means the dashboard has to be opened again from Catervas's link.
 * Catervas also refuses with 401 when an agent's harness is not signed in, and that
 * must be shown as a problem with the agent, so the status alone is not enough.
 */
function isSignedOut(error: unknown): boolean {
  return error instanceof HttpError && error.signedOut;
}

/** Whether Catervas answered that it did not do it. Without an answer (status 0), and after a fault, it possibly did. */
function isRefusal(error: unknown): error is HttpError {
  return error instanceof HttpError && error.status >= 400 && error.status < 500;
}

/** Where a skill's files are read from: the shelf, the ready-made ones, or an agent or a workspace that has it. */
export type SkillSource = "shelf" | "catalog" | { id: string };

/** Where an agent's or a group's own routes begin. A group's id starts with "grp_". */
function base(id: string): string {
  return id.startsWith("grp_") ? `/api/groups/${id}` : `/api/agents/${id}`;
}

export async function call<T>(method: string, route: string, body?: unknown): Promise<T> {
  return (await callForNews<T>(method, route, body)).value;
}

/** The same, with the number of the newest news that a list of threads holds, or null where Catervas gives none. */
async function callForNews<T>(method: string, route: string, body?: unknown): Promise<{ value: T; at: number | null }> {
  let response: Response;
  try {
    response = await request(route, {
      method,
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new HttpError(0, NOT_ANSWERING);
  }
  const text = await response.text();
  const data = text === "" ? undefined : JSON.parse(text);
  if (!response.ok) {
    throw new HttpError(response.status, data?.error ?? "Something went wrong.", data?.signedOut === true, typeof data?.output === "string" ? data.output : null, typeof data?.retryAt === "number" ? data.retryAt : null);
  }
  return { value: data as T, at: newsNumber(response) };
}

export { LOOSE_SPACE };

const SPACE_KEY = "catervas.space";
/** Two parts of the page that ask the same thing closer together than this share one question. */
const SAME_MOMENT_MS = 1000;
/** Presses of New thread closer together than this are one press: longer than a slow double click. */
const SAME_PRESS_MS = 1000;
/** After so long out of sight, the page reads its lists of threads again when it shows. */
const LONG_AWAY_MS = 5 * 60_000;

/** The workspace that was on screen last time, so that Catervas opens where the person left off. */
function readSpace(): string | null {
  try {
    return localStorage.getItem(SPACE_KEY);
  } catch {
    return null;
  }
}

function keepSpace(space: string | null): void {
  try {
    if (space === null) localStorage.removeItem(SPACE_KEY);
    else localStorage.setItem(SPACE_KEY, space);
  } catch {
    // The choice still holds for this visit.
  }
}

/** News of the threads, for the notices (notices.ts). */
export type ThreadSign =
  /** One or more threads of a workspace, as they are now. */
  | { kind: "threads"; groupId: string; threads: readonly WorkspaceThread[] }
  /** The live connection opened, or so much changed that the threads of a workspace are to be read again. */
  | { kind: "reread"; groupId: string | null }
  /** The person stopped the work of a thread, or with no conversation named, the agent and all its work. */
  | { kind: "stopped"; agentId: string; sessionId: string | null };

/** Everything the dashboard knows, and the actions that change it. */
class Store {
  constructor() {
    // Before the first chat box reads its draft.
    recoverWaiting();
    // Each change can be the one that connects the model that a first message waits for.
    this.subscribe(() => this.sendFirstMessages());
  }

  private state: State = {
    phase: "loading",
    connection: "live",
    partsMissing: false,
    agents: [],
    harnesses: [],
    toolchains: [],
    skills: [],
    skillCatalog: [],
    containers: false,
    github: { available: false, accounts: [] },
    ownApps: null,
    account: null,
    phones: null,
    accountRead: false,
    update: null,
    updateFirst: null,
    updatePressedAt: null,
    appSetup: null,
    groups: [],
    selectedGroupId: null,
    space: readSpace(),
    workspaceTab: "overview",
    openJobId: null,
    openDesignSystem: null,
    designSection: "overview",
    designItem: null,
    openAgentJob: null,
    spendingChanges: {},
    modelCenters: {},
    claudeConnectors: {},
    messageAsked: null,
    chatgptConnectors: {},
    modelCenterAgents: {},
    activityChanges: {},
    threads: {},
    notices: {},
    jobStatuses: [],
    goals: {},
    discord: { state: "off", botName: null, serverName: null, ownerId: null, ownerName: null, inviteUrl: null, problem: null },
    voice: null,
    firstUse: null,
    questions: QUESTIONS_AT_FIRST,
    askingFirstUse: false,
    agentUnderStart: false,
    page: "agents",
    agentTab: "chat",
    globalSection: "appearance",
    selectedAgentId: null,
    selectedItem: null,
    itemPlace: null,
    settingsPanel: null,
    sessions: {},
    selectedSession: {},
    events: {},
    history: {},
    askingRestart: null,
    nextMode: {},
    waiting: {},
    heldChoices: {},
    submitting: {},
    failedThreads: {},
    problem: null,
    doneNotice: null,
    viewingVersion: null,
    problemSignIn: null,
    working: null,
    removing: {},
  };
  private readonly listeners = new Set<() => void>();
  private socket: WebSocket | null = null;
  /** Agents whose new events are arriving over the connection that is open now. */
  private live = new Set<string>();
  /**
   * For each agent that has been followed, the event number its live events
   * started after. Every event after it has been received, or will be when
   * the connection is back.
   */
  private liveFrom = new Map<string, number>();
  private retry = 0;
  /** True while a workspace is being made, which can take a few seconds when its agent is made with it. */
  private makingGroup = false;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  // Live updates always enter state. The screen applies unconfirmed edits on top,
  // so a refused change never restores a stale copy of the whole workspace.
  private edits = new Set<(base: State) => Partial<State>>();
  private visible?: State;
  private tails = new Map<string, Promise<unknown>>();

  snapshot = (): State => {
    if (!this.edits.size) return this.state;
    if (!this.visible) {
      let result = this.state;
      for (const edit of this.edits) result = { ...result, ...edit(result) };
      this.visible = result;
    }
    return this.visible;
  };

  private async edit<T>(key: string, preview: (base: State) => Partial<State>, save: () => Promise<T>): Promise<T | undefined> {
    this.edits.add(preview);
    this.set({});
    const previous = this.tails.get(key);
    const apply = async () => {
      const ok = await this.attempt(async () => ({ value: await save() }), key);
      this.edits.delete(preview);
      this.set(ok ? preview(this.state) : {});
      return ok?.value;
    };
    const task = previous ? previous.then(apply) : apply();
    this.tails.set(key, task);
    try {
      return await task;
    } finally {
      if (this.tails.get(key) === task) this.tails.delete(key);
    }
  }

  // A single return point in this tab, never persisted or shared across workspaces.
  sheetReturn?: { groupId: string; itemId: string; kind: ArtifactKindChoice; query: string; top: number };

  private set(patch: Partial<State>): void {
    // Whatever opens a workspace, or an agent, also makes its workspace the one on screen.
    if (patch.space === undefined) {
      if (patch.selectedGroupId) patch = { ...patch, space: patch.selectedGroupId };
      else if (patch.selectedAgentId) {
        const agents = patch.agents ?? this.state.agents;
        const agent = agents.find((each) => each.id === patch.selectedAgentId);
        if (agent) patch = { ...patch, space: agent.group?.id ?? LOOSE_SPACE };
      }
    }
    if (patch.space !== undefined && patch.space !== this.state.space) keepSpace(patch.space);
    this.visible = undefined;
    const before = this.state;
    this.state = { ...before, ...patch };
    if (patch.waiting) rememberWaiting(this.state.waiting);
    if (patch.sessions || patch.waiting) {
      for (const [agent, rows] of Object.entries(this.state.sessions)) {
        if (rows === before.sessions[agent] && !patch.waiting) continue;
        if (rows.some(row => this.isLocal(row.id)) || before.sessions[agent]?.some(row => this.isLocal(row.id))) {
          rememberLocal(agent, rows, this.state.waiting);
        }
      }
    }
    if (this.sheetReturn) {
      const { page, selectedGroupId, workspaceTab, selectedItem } = this.state;
      const sameSheet = page === "item" && selectedItem?.itemId === this.sheetReturn.itemId;
      const list = page === "groups" && workspaceTab === "artifacts";
      if (selectedGroupId !== this.sheetReturn.groupId || (!sameSheet && !list)) this.sheetReturn = undefined;
    }
    for (const listener of this.listeners) listener();
    // Once the dashboard is shown, where the person is goes into this tab's storage, for the next reload, and into
    // the address bar. Only a change that moves the person adds a step to the browser's history; a change of what
    // Catervas knows, such as a first agent arriving while the Welcome page is open, only replaces the address.
    if (this.opened) this.keepPlace(MOVES.some((key) => key in patch));
  }

  /** The place last kept for this tab, so that it is written only when it changes. */
  private keptPlace = "";
  private placeBefore: Place | null = null;
  /**
   * More than zero while Catervas moves the person by itself: opening the dashboard, following Back or Forward, or
   * leaving something that is gone. Those moves change the address without adding a step to the browser's history,
   * so that Back always undoes what the person did, and never lands on a place that sends them on again.
   */
  private byItself = 0;

  private keepPlace(moved = false): void {
    const place = shownPlace(this.state);
    const text = JSON.stringify(place);
    if (text === this.keptPlace) return;
    this.keptPlace = text;
    writePlace(place);
    if (place) showAddress(place, moved && this.byItself === 0 && addsStep(this.placeBefore, place));
    this.placeBefore = place;
  }

  /** Make changes that Catervas makes by itself, which replace the address instead of adding a step of history. */
  private byItselfDo<T>(change: () => T): T {
    this.byItself += 1;
    try {
      return change();
    } finally {
      this.byItself -= 1;
    }
  }

  /**
   * Open a place, kept for a reload or named by the address. False when it can no longer be shown: the agent, the
   * workspace, or the page is gone, or the person may no longer see it.
   */
  private openPlace(place: Place | null): boolean {
    const back = placeToOpen(place, { agents: this.state.agents, groups: this.state.groups });
    if (!back || !place) return false;
    // Any place but the first-use question takes the question away, and closes an agent's settings.
    const leaving = { askingFirstUse: back.askingFirstUse === true, agentUnderStart: false, settingsPanel: null };
    if (place.page === "agents") {
      // The composer reads the draft on its first render. Restore queued words
      // before selecting a temporary URL, even if the session list is slow.
      if (place.sessionId && this.isLocal(place.sessionId) && !this.state.sessions[place.agentId]) {
        const rows = recoverLocal(place.agentId);
        this.set({ sessions: { ...this.state.sessions, [place.agentId]: rows } });
      }
      if (place.sessionId) this.set({ ...leaving, selectedSession: { ...this.state.selectedSession, [place.agentId]: place.sessionId } });
      else this.set(leaving);
      void this.selectAgent(place.agentId, back.agentTab ?? "chat");
    } else if (back.page === "groups" && back.selectedGroupId) {
      // A workspace's tab, or a design system, which an old address of the form /items/:id also names. One change of
      // the state, so that Back never stops on a step between the two.
      if (back.artifactKind) setArtifactKind(back.artifactKind);
      this.set(leaving);
      this.showGroup(back.selectedGroupId, back.workspaceTab as WorkspaceTab, back.openDesignSystem ?? null, { section: back.designSection ?? "overview", item: back.designItem ?? null });
    } else {
      const { askingFirstUse: _asking, ...rest } = back;
      // A page the person opens from a link, such as one in a chat, stays in the place they are in, as `showItem` does.
      const stays = this.byItself === 0 && (place.page === "item" || place.page === "deleted") ? { itemPlace: railPlaceOf(this.state) } : {};
      this.set({ ...leaving, ...(rest as Partial<State>), ...stays });
    }
    return true;
  }

  /**
   * Open the dashboard place an address names, such as a link an agent gave in chat. False when it names none, or a
   * place that can no longer be shown, so that the browser follows the link instead.
   */
  openAddress(href: string): boolean {
    const [pathname, search = ""] = href.split("?", 2);
    const place = placeAt(pathname!, search ? `?${search}` : "");
    return place !== null && this.openPlace(place);
  }

  private followingAddress = false;

  /** Back and Forward: show the place the address now names, or the first page where it names none any more. */
  private followAddress(): void {
    if (!this.opened || this.state.phase !== "ready") return;
    this.byItselfDo(() => {
      const place = placeAt(window.location.pathname, window.location.search) ?? { page: "home" as const };
      if (this.openPlace(place)) return;
      const first = firstPage(this.state.agents.length, workspaceOnScreen(this.state));
      this.set({ askingFirstUse: false, settingsPanel: null, page: first.page, ...(first.groupId !== undefined && { selectedGroupId: first.groupId, workspaceTab: "overview" as const }) });
    });
  }

  /** Actions that must not be started a second time while the first is under way. */
  private readonly once = new Once();

  /** Which action raised the notice that is shown, so that only that action's success takes it away. */
  private problemFrom: string | null = null;

  /** Show that something failed. The notice stays until it is dismissed or the same action works. */
  private raise(message: string, from: string): void {
    this.problemFrom = raised(message, from).from;
    this.set({ problem: message });
  }

  /** An action worked: its own notice, if it is the one shown, has been put right. */
  private settle(from: string): void {
    if (this.state.problem === null) return;
    const left = afterSuccess({ message: this.state.problem, from: this.problemFrom ?? "" }, from);
    if (left === null) this.dismissProblem();
  }

  /**
   * Run an action and show its failure, if any, instead of losing it. `from`
   * names the action; without it the action's own code is its name, which is
   * the same each time the person tries the same thing.
   */
  private async attempt<T>(action: () => Promise<T>, from: string = nameOf(action)): Promise<T | undefined> {
    try {
      const result = await action();
      this.settle(from);
      return result;
    } catch (error) {
      if (isSignedOut(error)) this.set({ phase: "signed-out" });
      else this.raise((error as Error).message, from);
      return undefined;
    }
  }

  /** Run a change, and say whether it worked. The service keeps that a change waits for the agent's next start. */
  private async attemptChange<T>(action: () => Promise<T>): Promise<boolean> {
    // Named after the change itself, not after this wrapper, which is the same for every change.
    const done = await this.attempt(async () => {
      await action();
      return true;
    }, nameOf(action));
    return done === true;
  }

  dismissProblem(): void {
    this.problemFrom = null;
    if (this.state.problem !== null) this.set({ problem: null });
  }

  /**
   * Trade the code or the secret in the address, if there is one, for a cookie and
   * the page's own key, and take it out of the address bar whether or not it could
   * be used. True when it was traded.
   */
  private async takeLink(): Promise<boolean> {
    const link = readLink(window.location.hash);
    if (!link.clear) return false;
    // Out of the address bar first, so that it is gone even if the trade fails.
    history.replaceState(null, "", window.location.pathname + window.location.search);
    if (link.given === null) return false;
    try {
      const { page } = await call<{ page?: string }>("POST", "/api/auth", link.given);
      if (page) await keepPageKey(page);
      return true;
    } catch {
      // The signed-out screen says what to do.
      return false;
    }
  }

  private watchingLink = false;

  async init(): Promise<void> {
    // Catervas opens the dashboard with a code after the "#". Trade it for a
    // cookie straight away and take it out of the address bar.
    await this.takeLink();
    // A link pasted into a tab that is already open changes only the part after
    // the "#", which loads nothing by itself. So the dashboard watches for it.
    if (!this.followingAddress) {
      this.followingAddress = true;
      window.addEventListener("popstate", () => this.followAddress());
    }
    if (!this.watchingLink) {
      this.watchingLink = true;
      window.addEventListener("hashchange", () => {
        void this.takeLink().then((traded) => {
          if (traded && this.state.phase !== "ready") void this.start();
        });
      });
    }
    await this.start();
  }

  private startup = 0;

  /** Read what the dashboard shows from Catervas and open the live connection. Also what "Try again" does. */
  async start(): Promise<void> {
    const startup = ++this.startup;
    if (this.state.phase !== "loading") this.set({ phase: "loading" });
    const read = async <T>(route: string): Promise<{ ok: true; value: T } | { ok: false; error: unknown }> => {
      try {
        return { ok: true, value: await call<T>("GET", route) };
      } catch (error) {
        return { ok: false, error };
      }
    };
    const [agents, harnesses, groups] = await Promise.all([
      read<AgentView[]>("/api/agents"),
      read<HarnessView[]>("/api/harnesses"),
      read<GroupView[]>("/api/groups"),
    ]);
    if (startup !== this.startup) return;
    const begun = startWith({ agents, harnesses, groups }, {});
    if ("failed" in begun) {
      this.set({ phase: isSignedOut(begun.failed) ? "signed-out" : "offline" });
      return;
    }
    const got = begun.values;
    this.set({ ...got, phase: "ready", connection: "live", partsMissing: false });

    // A slow optional panel cannot block Home or the other panels. A live
    // update or a local edit that arrived after this read takes precedence.
    const extra = async <K extends keyof State>(key: K, route: string, fallback: State[K]) => {
      const before = this.state[key];
      const answer = await read<State[K]>(route);
      if (startup !== this.startup || this.state.phase !== "ready") return;
      if (!answer.ok && isSignedOut(answer.error)) {
        this.set({ phase: "signed-out" });
        return;
      }
      if (this.state[key] !== before) return;
      const result = startWith({ part: answer }, { part: fallback }, []);
      if ("failed" in result) return;
      this.set({ [key]: result.values.part, ...(result.missing.length && { partsMissing: true }) });
    };
    void extra("toolchains", "/api/toolchains", []);
    void extra("skills", "/api/skills", []);
    void extra("skillCatalog", "/api/skill-catalog", []);
    void extra("github", "/api/github", { available: false, accounts: [] });
    void extra("discord", "/api/discord", { state: "off", botName: null, serverName: null, ownerId: null, ownerName: null, inviteUrl: null, problem: null });
    void extra("voice", "/api/voice", null);
    void extra("jobStatuses", "/api/jobs", []);
    void extra("firstUse", "/api/first-use", null);
    // An older Catervas has no such settings, which is no part that is missing.
    void read<QuestionSettings>("/api/question-settings").then((answer) => {
      if (answer.ok && startup === this.startup) this.set({ questions: answer.value });
    });
    void read<string[]>("/api/runtimes").then(answer => {
      if (startup !== this.startup || this.state.phase !== "ready") return;
      if (answer.ok) this.set({ containers: answer.value.includes("docker") });
      else if (isSignedOut(answer.error)) this.set({ phase: "signed-out" });
      else this.set({ partsMissing: true });
    });
    if (this.socket === null && !this.reconnecting) this.connect();
    void this.loadUpdate();
    // The workspaces' goals are not needed to show the dashboard.
    void this.loadGoals();
    // An account that is not linked is read from this computer alone: nothing is asked of catervas.com.
    // The answer of the account service comes later, because nothing may wait for catervas.com here.
    void this.readAccount().then((linked) => void (linked && this.refreshAccount())).finally(() => this.set({ accountRead: true }));
    // With agents the first page is Home; with none it is the first-run screen.
    // "Try again" on a dashboard that was already open leaves the person where they were.
    // After a reload the page that was open comes back, if it still exists and the person may still see it.
    // The address names the place first, as in a link or a bookmark; at `/`, the place kept for this tab's reload.
    if (!this.opened) {
      const named = window.location.pathname !== "/";
      const saved = named ? namedOrKept(placeAt(window.location.pathname, window.location.search), readPlace()) : readPlace();
      this.opened = true;
      const shown = this.byItselfDo(() => this.openPlace(saved));
      if (shown) return;
      const first = firstPage(got.agents.length, workspaceOnScreen({ space: this.state.space, groups: got.groups, agents: got.agents }));
      this.byItselfDo(() => this.set({ page: first.page, ...(first.groupId !== undefined && { selectedGroupId: first.groupId, workspaceTab: "overview" as const }) }));
    }
    this.opened = true;
    this.byItselfDo(() => this.keepPlace());
  }

  /** Whether the dashboard has been shown once since the page was loaded. */
  private opened = false;

  /** Whether a try to connect again is waiting for its turn. */
  private reconnecting = false;
  private nextTry: ReturnType<typeof setTimeout> | undefined;

  /** Try again now, without the rest of the wait: the computer is back online, or the desktop app started Catervas again. */
  private connectNow = (): void => {
    if (this.reconnecting) this.connect();
  };

  private connect(): void {
    clearTimeout(this.nextTry);
    window.addEventListener("online", this.connectNow);
    window.addEventListener("visibilitychange", this.shownAgain);
    this.reconnecting = false;
    const protocol = window.location.protocol === "https:" ? "wss" : "ws";
    const socket = new WebSocket(`${protocol}://${window.location.host}/api/stream`, liveProtocols());
    this.socket = socket;
    let opened = false;
    socket.onopen = () => {
      opened = true;
      this.cutNews();
      const wasCutOff = this.retry > 0;
      this.retry = 0;
      // The notice that Catervas was not answering is no longer true.
      if (this.state.problem === NOT_ANSWERING) this.dismissProblem();
      if (this.state.connection !== "live") this.set({ connection: "live" });
      if (this.state.phase === "offline") this.set({ phase: "ready" });
      const agentId = this.state.selectedAgentId;
      if (agentId) this.follow(agentId);
      this.threadSign({ kind: "reread", groupId: null });
      // Whatever changed while the page was cut off was never sent to it, so it is read again.
      if (wasCutOff) void this.catchUp().then(() => this.wakeAgain());
      // The agents were read before this connection was there, and one that began to run since then was no news for it.
      else void this.readAgentsAgain();
    };
    socket.onmessage = (message) => this.receive(JSON.parse(message.data as string));
    socket.onclose = () => {
      if (this.socket !== socket) return;
      this.socket = null;
      this.live.clear();
      this.cutNews();
      // A connection that was open and closed is tried again at once, quietly:
      // it is often back within a second. A try that itself fails means Catervas
      // is not there, and the person is told.
      if (!opened && this.state.connection !== "lost") this.set({ connection: "lost" });
      const wait = retryDelay(this.retry);
      this.retry += 1;
      this.reconnecting = true;
      // Catervas possibly started again, and then it wants a new proof of this page.
      this.nextTry = setTimeout(() => void provePage().then(() => this.connectNow()), wait);
    };
  }

  /** How often the live connection told something of each agent, to tell an answer that is older than the news. */
  private readonly agentNews = new Map<string, number>();

  /** Read the agents again, and take each one that changed as if the live connection had told of it. */
  private async readAgentsAgain(): Promise<void> {
    const before = new Map(this.agentNews);
    const agents = await call<AgentView[]>("GET", "/api/agents").catch(() => []);
    for (const agent of agents) {
      if (this.agentNews.get(agent.id) !== before.get(agent.id)) continue;
      const held = this.state.agents.find((each) => each.id === agent.id);
      if (JSON.stringify(held) !== JSON.stringify(agent)) this.receive({ type: "agent", agent });
    }
  }

  /**
   * Read again everything the live connection would have kept up to date, after
   * the connection was lost and has come back. Each part is read by itself, so
   * that one that fails leaves the others current.
   */
  private async catchUp(): Promise<void> {
    const quietly = <T>(route: string, keep: (value: T) => void): Promise<void> =>
      call<T>("GET", route).then(keep, () => undefined);
    await Promise.all([
      quietly<AgentView[]>("/api/agents", (agents) => {
        // An agent that is no longer running has no change waiting for its next start.
        const stillThere = new Set(agents.map((agent) => agent.id));
        const selected = this.state.selectedAgentId;
        this.set({
          agents,
          ...(selected !== null && !stillThere.has(selected) && { selectedAgentId: agents[0]?.id ?? null }),
        });
      }),
      quietly<GroupView[]>("/api/groups", (groups) => this.set({ groups })),
      quietly<JobStatus[]>("/api/jobs", (jobStatuses) => this.set({ jobStatuses })),
      quietly<GoalView[]>("/api/goals", (goals) => this.set({ goals: Object.fromEntries(goals.map((goal) => [goal.groupId, goal])) })),
      quietly<State["github"]>("/api/github", (github) => this.set({ github })),
      quietly<SkillInfo[]>("/api/skills", (skills) => this.set({ skills })),
      quietly<DiscordStatus>("/api/discord", (discord) => this.set({ discord })),
      // The connection is lost when Catervas is updated, so another version possibly runs now.
      this.loadUpdate(),
    ]);
    this.readListsAgain();
    const item = this.state.selectedItem;
    if (this.state.page === "item" && item && this.itemWatchers.has(item.itemId)) {
      await this.loadItem(item.itemId).then(
        (newest) => this.tellItem(newest),
        () => undefined,
      );
    }
  }

  /** Read the threads of each workspace and agent again whose list was read so far, so that no missed change stays. */
  private readListsAgain(): void {
    for (const groupId of Object.keys(this.state.threads)) void this.loadThreads(groupId, true);
    for (const agentId of Object.keys(this.state.sessions)) {
      if (this.state.agents.some((agent) => agent.id === agentId)) this.reloadSessionsSoon(agentId);
    }
  }

  private hiddenAt: number | null = null;

  /** The page was hidden or shows again. After a long time away its lists are read again. */
  private shownAgain = (): void => {
    if (document.visibilityState === "hidden") {
      this.hiddenAt = Date.now();
      return;
    }
    const away = this.hiddenAt === null ? 0 : Date.now() - this.hiddenAt;
    this.hiddenAt = null;
    // Without a connection, the next one reads them.
    if (away >= LONG_AWAY_MS && this.socket) this.readListsAgain();
  };

  /** The events of the live stream that the dashboard does not show yet. */
  private readonly arrived = new ArrivedEvents(
    (events) => this.showArrived(events),
    (agentId, sessionId) => sessionId === null || (agentId === this.state.selectedAgentId && sessionId === this.state.selectedSession[agentId]),
  );

  /** The events held of an agent, with those that arrived a moment ago. */
  private eventsOf(agentId: string): StoredEvent[] {
    this.arrived.flush();
    return this.state.events[agentId] ?? [];
  }

  /**
   * The last event of each agent that the live connection brought, also when it was not kept. The events that came with
   * a thread that was read do not count: they can be further than the live connection, which still brings those of
   * other threads.
   */
  private readonly arrivedTo = new Map<string, number>();

  /** The threads on the screen, by historyKey, and how many places show each. */
  private readonly onScreen = new Map<string, number>();

  /** A thread came on the screen. It holds its events until the function given back is called. */
  showThread(agentId: string, sessionId: string): () => void {
    const key = historyKey(agentId, sessionId);
    this.onScreen.set(key, (this.onScreen.get(key) ?? 0) + 1);
    void this.loadHistory(agentId, sessionId);
    return () => {
      const others = (this.onScreen.get(key) ?? 1) - 1;
      if (others > 0) this.onScreen.set(key, others);
      else this.onScreen.delete(key);
    };
  }

  /** Lets go of the threads that the person left, once they hold very many events. They are read again when opened. */
  private letGo(agentId: string): void {
    const gone = new Set<string>();
    const left = withoutAway(this.state.events[agentId] ?? [], (sessionId) => {
      const key = historyKey(agentId, sessionId);
      if (this.onScreen.has(key) || this.state.history[key]?.loading) return false;
      gone.add(key);
      return true;
    });
    if (left === null) return;
    this.set({
      events: { ...this.state.events, [agentId]: left },
      history: Object.fromEntries(Object.entries(this.state.history).filter(([key]) => !gone.has(key))),
    });
  }

  private showArrived(arrived: ArrivedEvent[]): void {
    const byAgent = new Map<string, StoredEvent[]>();
    for (const { agentId, stored } of arrived) {
      const own = byAgent.get(agentId);
      if (own) own.push(stored);
      else byAgent.set(agentId, [stored]);
    }
    const events = { ...this.state.events };
    const news: { agentId: string; stored: StoredEvent[] }[] = [];
    for (const [agentId, all] of byAgent) {
      const known = this.state.events[agentId] ?? [];
      let last = this.arrivedTo.get(agentId) ?? 0;
      const stored = all.filter((each) => each.seq > last && (last = each.seq) > 0);
      if (stored.length === 0) continue;
      this.arrivedTo.set(agentId, last);
      news.push({ agentId, stored });
      const listed = new Set(this.state.sessions[agentId]?.map((session) => session.id));
      // The words and steps of a thread that nobody opened are not kept: opening it reads its latest turns from Catervas.
      const unread = (sessionId: string | null) =>
        sessionId !== null && listed.has(sessionId) && this.state.selectedSession[agentId] !== sessionId && !this.state.history[historyKey(agentId, sessionId)];
      // The reader gets the turns before the part that was read whole when they go up.
      const isBefore = ({ sessionId, seq }: StoredEvent) => sessionId !== null && seq < (this.state.history[historyKey(agentId, sessionId)]?.oldest ?? 0);
      const kept = stored.filter((each) => (isHeldAway(each) || !unread(each.sessionId)) && !isBefore(each));
      if (kept.length > 0) events[agentId] = mergeEvents(known, kept);
    }
    if (news.some(({ agentId }) => events[agentId] !== this.state.events[agentId])) this.set({ events });
    for (const { agentId } of news) this.letGo(agentId);
    for (const { agentId, stored } of news) {
      for (const sessionId of new Set(stored.map((each) => each.sessionId))) if (sessionId !== null) this.sendWaiting(agentId, sessionId);
      // A conversation begun somewhere else, such as Slack or Discord, or one
      // that has just been given its title, is brought into the list.
      const sessions = this.state.sessions[agentId];
      if (!sessions) continue;
      const rows = new Map(sessions.map((session) => [session.id, session]));
      const changed = stored.some(({ event, sessionId }) => {
        if (sessionId === null) return false;
        const row = rows.get(sessionId);
        // A conversation listed as closed that gets new events has been picked
        // up again, for example to carry a task on after a restart.
        return !row || !row.live || (row.title === null && event.type === "message.delta" && event.role === "user");
      });
      if (changed) this.reloadSessionsSoon(agentId);
    }
  }

  private receive(message: any): void {
    if (message.type === "event") {
      const { type: _type, agentId, ...stored } = message as { type: string; agentId: string } & StoredEvent;
      this.arrived.add({ agentId, stored });
      return;
    }
    // Any other news can follow from an event that came before it.
    this.arrived.flush();
    const about = message.type === "agent" ? (message.agent as AgentView).id : message.type === "removed" ? (message.agentId as string) : null;
    if (about !== null) this.agentNews.set(about, (this.agentNews.get(about) ?? 0) + 1);
    if (message.type === "subscribed") {
      const agentId = message.agentId as string;
      if (!this.liveFrom.has(agentId)) this.liveFrom.set(agentId, (message.from as number | undefined) ?? 0);
      this.live.add(agentId);
      // From here on nothing new can be missed, so the open conversation's
      // latest turns can be fetched and will join up with what arrives live.
      const sessionId = this.state.selectedSession[agentId];
      if (sessionId) void this.loadHistory(agentId, sessionId);
    } else if (message.type === "agent") {
      const agent = message.agent as AgentView;
      const before = this.state.agents.find((other) => other.id === agent.id);
      const exists = before !== undefined;
      // A change waiting for the next start is over once the agent is no longer running.
      // An agent back from a restart, such as one Catervas made by itself to bring in
      // a new connection, has new conversation states to show.
      // The marks beside each conversation also follow the agent: which one it is
      // working in, and the pull request one of them opened.
      // When only some of its threads changed, `threads` gives those a moment later.
      const newsFollows = message.newsFollows === true && this.sessionNews.isWhole(agent.id);
      if (before && !newsFollows && this.state.sessions[agent.id] && (before.state !== "running" || agent.state === "running")) {
        this.reloadSessionsSoon(agent.id);
      }
      // The name and the state of an agent show in each of its threads.
      if (agent.group && (before?.name !== agent.name || before?.state !== agent.state)) this.threadsSoon(agent.group.id);
      // A message sent just before the agent stopped will never be answered, so
      // the next one need not wait for it.
      if (agent.state !== "running") this.clearSentAt(agent.id);
      this.set({
        agents: exists
          ? this.state.agents.map((other) => (other.id === agent.id ? agent : other))
          : [...this.state.agents, agent],
      });
      if (agent.state === "running") {
        const sendAll = () => this.sendAllWaiting(agent.id);
        // An agent that has just started again has new conversation states: one
        // from before may now be carried on, or may not. The list is read again
        // first, so that a waiting message goes where it can be carried on, and
        // does not start a new conversation because the list was out of date.
        const restarted = before !== undefined && before.state !== "running";
        if (restarted && Object.keys(this.state.waiting).some((key) => key.startsWith(`${agent.id} `))) {
          void this.readFreshSessions(agent.id).then(sendAll);
        } else sendAll();
      }
    } else if (message.type === "groups") {
      const groups = message.groups as GroupView[];
      // An agent came, went or moved, with its threads.
      for (const group of groups) {
        const before = this.state.groups.find((each) => each.id === group.id);
        if (before && String(before.members) !== String(group.members)) this.threadsSoon(group.id);
      }
      this.set({ groups });
    } else if (message.type === "first-use") {
      this.set({ firstUse: message.firstUse as FirstUseView });
    } else if (message.type === "questions") {
      this.set({ questions: message.questions as QuestionSettings });
    } else if (message.type === "new-device") {
      // It stays for a minute, because it can be a stranger's.
      this.tell(newDeviceWords(message.device as DeviceNews), undefined, { ms: 60_000 });
      if (this.state.phones) void this.loadPhones();
    } else if (message.type === "jobs") {
      this.set({ jobStatuses: message.jobs as JobStatus[] });
    } else if (message.type === "goal") {
      this.keepGoal(message.goal as GoalView);
    } else if (message.type === "notices") {
      void this.loadNotices(message.groupId as string);
    } else if (message.type === "threads") {
      // Where the news does not carry the thread, as from an older Catervas, the threads of its workspace are read again
      // a moment later, once for a burst of changes, and only where they were read already.
      if (message.at === undefined) {
        this.threadSign({ kind: "reread", groupId: message.groupId as string });
        this.threadsSoon(message.groupId as string);
        if (this.state.sessions[message.agentId as string]) this.reloadSessionsSoon(message.agentId as string);
      } else this.threadChanged(message);
    } else if (message.type === "threadsCheck") {
      this.compareLists(message);
    } else if (message.type === "modelCenter") {
      const agentId = message.agentId as string;
      if (this.state.modelCenters[agentId]) void this.loadModelCenter(agentId);
    } else if (message.type === "claudeConnectors") {
      const agentId = message.agentId as string;
      if (this.state.claudeConnectors[agentId]) void this.loadClaudeConnectors(agentId);
    } else if (message.type === "chatgptConnectors") {
      const agentId = message.agentId as string;
      if (this.state.chatgptConnectors[agentId]) void this.loadChatGptConnectors(agentId);
    } else if (message.type === "spending") {
      const groupId = message.groupId as string;
      this.set({ spendingChanges: { ...this.state.spendingChanges, [groupId]: (this.state.spendingChanges[groupId] ?? 0) + 1 } });
    } else if (message.type === "activity") {
      const groupId = message.groupId as string;
      this.set({ activityChanges: { ...this.state.activityChanges, [groupId]: (this.state.activityChanges[groupId] ?? 0) + 1 } });
    } else if (message.type === "itemChanged") {
      // The item's entry in the sidebar comes with the note, so that the list of the workspace is not sent again.
      const entry = message.entry as WorkspaceItemSummary | null | undefined;
      if (entry) {
        const groupId = message.groupId as string;
        this.set({
          groups: this.state.groups.map((group) =>
            group.id === groupId ? { ...group, items: group.items.map((each) => (each.id === entry.id ? entry : each)) } : group,
          ),
        });
      }
      // Only a dashboard that has the item open reads it again, and only when the revision is newer than it has.
      const id = message.id as string;
      if (this.itemWatchers.has(id) && (message.revision as number) > (this.itemRevisions.get(id) ?? 0)) {
        this.loadItem(id).then((newest) => this.tellItem(newest), () => undefined);
      }
    } else if (message.type === "removed") {
      const agents = this.state.agents.filter((agent) => agent.id !== message.agentId);
      // A page that showed the deleted agent goes to its workspace's Home, not to whichever agent comes first.
      const wasOpen = this.state.selectedAgentId === message.agentId;
      const home = homeAfterDeleting({ space: this.state.space, groups: this.state.groups, agents });
      const panel = this.state.settingsPanel?.agentId === message.agentId ? null : this.state.settingsPanel;
      this.set({
        agents,
        settingsPanel: panel,
        selectedAgentId: wasOpen ? null : this.state.selectedAgentId,
        ...(wasOpen && this.state.page === "agents" && (agents.length > 0 || home.page === "groups" ? home : { page: "agents" as const })),
      });
    }
  }

  /**
   * Ask for an agent's new events. The first time, only what happens from now
   * on is asked for: history is fetched a conversation at a time, by
   * `loadHistory`. After that, such as when the connection comes back,
   * everything since the last event held is asked for, so nothing is missed.
   */
  private follow(agentId: string): void {
    if (this.socket?.readyState !== WebSocket.OPEN) return;
    const from = this.liveFrom.get(agentId);
    this.arrived.flush();
    const after = from === undefined ? undefined : Math.max(from, this.arrivedTo.get(agentId) ?? 0);
    this.socket.send(JSON.stringify({ type: "subscribe", agentId, ...(after !== undefined && { after }) }));
  }

  /**
   * Fetch the latest turns of a conversation, the first time it is opened.
   * It waits until the agent's new events are arriving, so that no event can
   * fall between what is fetched and what arrives live.
   */
  async loadHistory(agentId: string, sessionId: string): Promise<void> {
    if (this.isLocal(sessionId)) return;
    const key = historyKey(agentId, sessionId);
    if (!this.live.has(agentId) || this.state.history[key]) return;
    await this.fetchHistory(agentId, sessionId, null);
  }

  /**
   * What a conversation made and used, over all of it, for the panel beside the chat. Null where it
   * could not be fetched; the panel then works from the turns held. Nothing is said to the person
   * when it fails, because the panel still shows what it can.
   */
  async conversationOverview(agentId: string, sessionId: string): Promise<ConversationOverview | null> {
    if (this.isLocal(sessionId)) return null;
    try {
      return await call<ConversationOverview>("GET", `/api/agents/${agentId}/sessions/${sessionId}/overview`);
    } catch {
      return null;
    }
  }

  /** Fetch the turns before the earliest ones held. Called when the reader goes up in a conversation. */
  async loadEarlier(agentId: string, sessionId: string): Promise<void> {
    const held = this.state.history[historyKey(agentId, sessionId)];
    if (!held || held.loading || !held.more || held.oldest === null) return;
    await this.fetchHistory(agentId, sessionId, held.oldest);
  }

  /** Fetch in one part everything from the message at `from` to the earliest turn held. The message tree asks for it. */
  async loadBack(agentId: string, sessionId: string, from: number): Promise<void> {
    const held = this.state.history[historyKey(agentId, sessionId)];
    if (!held || held.loading || !held.more || held.oldest === null || from >= held.oldest) return;
    await this.fetchHistory(agentId, sessionId, held.oldest, from);
  }

  /**
   * The important points of a conversation before event number `before` and all its pull requests, or the messages
   * before it that hold `words`, for the message tree. Null when they could not be fetched: the tree then shows what the dashboard holds, and says nothing.
   */
  async chatMarks(agentId: string, sessionId: string, before: number, words?: string): Promise<ChatMark[] | null> {
    try {
      const query = `?before=${before}${words === undefined ? "" : `&words=${encodeURIComponent(words)}`}`;
      return (await call<{ marks: ChatMark[] }>("GET", `/api/agents/${agentId}/sessions/${sessionId}/marks${query}`)).marks;
    } catch {
      return null;
    }
  }

  /** The threads of a workspace, or of one agent, whose messages hold the words. None when they could not be read. */
  async searchMessages(where: { groupId: string } | { agentId: string }, words: string, box: string): Promise<MessageHit[]> {
    try {
      const place = "groupId" in where ? `groups/${where.groupId}` : `agents/${where.agentId}`;
      return (await call<{ found: MessageHit[] }>("GET", `/api/${place}/messages/search?${new URLSearchParams({ words: words.slice(0, 200), box })}`)).found;
    } catch {
      return [];
    }
  }

  /** Open a thread at one of its messages, with the words of the search marked. The chat takes the message from here. */
  openMessage(hit: Pick<MessageHit, "agentId" | "sessionId" | "key">, words: string): void {
    this.set({ messageAsked: { agentId: hit.agentId, sessionId: hit.sessionId, key: hit.key, words } });
    this.selectSession(hit.agentId, hit.sessionId);
    void this.selectAgent(hit.agentId);
  }

  messageShown(): void {
    this.set({ messageAsked: null });
  }

  private async fetchHistory(agentId: string, sessionId: string, before: number | null, reach?: number): Promise<void> {
    const key = historyKey(agentId, sessionId);
    const held = this.state.history[key];
    this.set({
      history: { ...this.state.history, [key]: { more: held?.more ?? false, oldest: held?.oldest ?? null, loading: true } },
    });
    const part = await this.attempt(() =>
      call<HistoryPart>(
        "GET",
        `/api/agents/${agentId}/sessions/${sessionId}/history${before === null ? "" : `?before=${before}`}${reach === undefined ? "" : `&from=${reach}`}`,
      ),
    );
    // The conversation may have been deleted while its history was on the way.
    if (!this.state.history[key]) return;
    if (!part) {
      // Nothing came, so it is as it was, and can be asked for again.
      const { [key]: _failed, ...rest } = this.state.history;
      this.set({ history: held ? { ...rest, [key]: held } : rest });
      return;
    }
    // Of the turns before the first part, the dashboard possibly holds only some events (showArrived). The reader gets
    // them whole when they go up.
    const from = before === null ? part.events[0]?.seq : undefined;
    const known = this.eventsOf(agentId).filter((stored) => from === undefined || stored.sessionId !== sessionId || stored.seq >= from);
    this.set({
      events: { ...this.state.events, [agentId]: mergeEvents(known, part.events) },
      history: {
        ...this.state.history,
        [key]: { loading: false, more: part.more, oldest: part.events[0]?.seq ?? held?.oldest ?? null },
      },
    });
    this.sendWaiting(agentId, sessionId);
  }

  /** Open an agent's page: on the tab named, else on the tab it was on if it is the open agent, else on its chat. */
  async selectAgent(agentId: string, tab?: AgentTab): Promise<void> {
    localStorage.setItem("catervas.agent", agentId);
    // Another agent's settings close when this one opens.
    const panel = this.state.settingsPanel?.agentId === agentId ? this.state.settingsPanel : null;
    const agentTab = tab ?? (this.state.selectedAgentId === agentId ? this.state.agentTab : "chat");
    this.set({ selectedAgentId: agentId, page: "agents", settingsPanel: panel, agentTab });
    this.follow(agentId);
    await this.loadSessions(agentId);
  }

  private sessionReloads = new Map<string, ReturnType<typeof setTimeout>>();

  /** Look at an agent's conversations again shortly, once for a burst of events. */
  private reloadSessionsSoon(agentId: string): void {
    if (this.sessionReloads.has(agentId)) return;
    this.sessionReloads.set(
      agentId,
      setTimeout(() => {
        this.sessionReloads.delete(agentId);
        void this.loadSessions(agentId);
      }, 300),
    );
  }

  private sessionReads = new Map<string, number>();

  private nextRead(agentId: string): number {
    const read = (this.sessionReads.get(agentId) ?? 0) + 1;
    this.sessionReads.set(agentId, read);
    return read;
  }

  /** Read an agent's thread list again. True when this reading was kept, false when it failed or a newer one overtook it. */
  async loadSessions(agentId: string, quiet = false): Promise<boolean> {
    const read = this.nextRead(agentId);
    const ended = this.sessionNews.read(agentId);
    const get = () => callForNews<SessionView[]>("GET", `/api/agents/${agentId}/sessions`);
    const answer = quiet ? await get().catch(() => undefined) : await this.attempt(get);
    const kept = answer !== undefined && this.sessionReads.get(agentId) === read;
    const { news, again } = ended(kept, answer?.at ?? null);
    if (!kept) return false;
    const joined = news.reduce<SessionView[] | null>(joinSession, answer.value);
    if (again || !joined) this.reloadSessionsSoon(agentId);
    const list = joined ?? answer.value;
    const local = this.state.sessions[agentId]?.filter(row => this.isLocal(row.id)) ?? recoverLocal(agentId);
    const sessions = [...local, ...list.filter(row => !this.deleting.has(row.id))];
    if (quiet) {
      this.set({ sessions: { ...this.state.sessions, [agentId]: sessions } });
      return true;
    }
    const current = this.state.selectedSession[agentId];
    const keep = sessions.some((session) => session.id === current);
    this.set({
      sessions: { ...this.state.sessions, [agentId]: sessions },
      selectedSession: {
        ...this.state.selectedSession,
        [agentId]: keep ? current! : (sessions[0]?.id ?? null),
      },
    });
    return true;
  }

  /** Show one of the open agent's tabs. */
  showAgentTab(tab: AgentTab): void {
    if (tab !== this.state.agentTab) this.set({ agentTab: tab });
  }

  selectSession(agentId: string, sessionId: string): void {
    this.set({ selectedSession: { ...this.state.selectedSession, [agentId]: sessionId } });
  }

  /** Where the last agent was made to run. It only decides which choice is focused next time. */
  get lastWhere(): "local" | "docker" | null {
    try {
      const saved = localStorage.getItem("catervas.where");
      return saved === "local" || saved === "docker" ? saved : null;
    } catch {
      return null;
    }
  }

  async createAgent(
    harnessId: string,
    where: "local" | "docker",
    importContext: boolean,
    /** The group to make the agent in. It cannot be put in one later. */
    groupId: string | null = null,
    /** The name the person chose, or none for a name Catervas makes up. */
    agentName?: string,
    /** Make an agent that only runs jobs: it is not started now, and has no chat of its own. */
    jobsOnly = false,
  ): Promise<void> {
    localStorage.setItem("catervas.where", where);
    // The first agent on a harness can take several seconds while Catervas fetches
    // what it needs, so the person is told it is under way.
    const name = this.state.harnesses.find((harness) => harness.id === harnessId)?.name ?? "new";
    this.set({ working: `Making a ${name} agent…` });
    const agent = await this.attempt(() =>
      call<AgentView>("POST", "/api/agents", {
        harness: { id: harnessId },
        start: true,
        importContext,
        ...(groupId !== null && { groupId }),
        ...(agentName && { name: agentName }),
        ...(jobsOnly && { jobsOnly: true }),
        runtime: { type: where },
      }),
    ).finally(() => this.set({ working: null }));
    if (!agent) return;
    // With no live connection open, nothing else tells the dashboard of the new agent: it is kept here,
    // and the workspaces are read again so that it shows in its workspace, before it is opened.
    if (this.socket === null) await this.keepMadeAgent(agent);
    await this.selectAgent(agent.id);
  }

  private async keepMadeAgent(agent: AgentView): Promise<void> {
    this.receive({ type: "agent", agent });
    const groups = await call<GroupView[]>("GET", "/api/groups").catch(() => null);
    if (groups) this.receive({ type: "groups", groups });
  }

  /** Make a copy of an agent and open it. A second click while the copy is being made makes no second copy. */
  duplicate(agentId: string): Promise<void> {
    return this.once.run(`duplicate:${agentId}`, async () => {
      const agent = await this.attempt(() => call<AgentView>("POST", `/api/agents/${agentId}/duplicate`));
      if (!agent) return;
      if (this.socket === null) await this.keepMadeAgent(agent);
      await this.selectAgent(agent.id);
    });
  }

  async lifecycle(agentId: string, action: "start" | "stop" | "restart"): Promise<void> {
    if (action !== "start") this.threadSign({ kind: "stopped", agentId, sessionId: null });
    await this.attempt(() => call("POST", `/api/agents/${agentId}/${action}`));
    await this.loadSessions(agentId);
  }

  /**
   * The person asks for a restart of one or more agents. Each restarts at once, unless the person wants to read first
   * what stops (Settings, Questions). One that does nothing never asks.
   */
  askRestart(...agentIds: string[]): void {
    const asked = agentIds.flatMap((agentId) => {
      const agent = this.state.agents.find((each) => each.id === agentId);
      const question = agent && this.state.questions.restart ? restartQuestion(agent, this.state.sessions[agentId]) : null;
      if (agent && !question) void this.lifecycle(agentId, "restart");
      return agent && question ? [{ agentId, name: agent.name, ...question }] : [];
    });
    if (asked.length > 0) this.set({ askingRestart: asked });
  }

  /** Close the notice that changes wait for a restart of these agents. */
  async closeRestartNotice(...agentIds: string[]): Promise<void> {
    for (const agentId of agentIds) {
      const agent = await this.attempt(() => call<AgentView>("POST", `/api/agents/${agentId}/restart-waiting/close`));
      if (agent) this.receive({ type: "agent", agent });
    }
  }

  answerRestart(yes: boolean): void {
    const asked = this.state.askingRestart ?? [];
    this.set({ askingRestart: null });
    if (yes) for (const { agentId } of asked) void this.lifecycle(agentId, "restart");
  }

  /** The changes of a thread's mode that are on their way, by chat. A message waits for them, and does not go when one fails. */
  private readonly modeChanges = new Map<string, Promise<boolean>>();

  /** Change the mode, the model or the effort of one thread. True when the change was made. */
  async setSessionOption(agentId: string, sessionId: string, optionId: string, value: string): Promise<boolean> {
    const view = await this.edit("options:" + sessionId, state => ({
      sessions: { ...state.sessions, [agentId]: (state.sessions[agentId] ?? []).map(row =>
        row.id === sessionId ? { ...row, choices: { ...row.choices, [optionId]: value } } : row) },
    }), () =>
      call<SessionView>("PUT", `/api/agents/${agentId}/sessions/${sessionId}/options/${encodeURIComponent(optionId)}`, { value }),
    );
    if (view) {
      const list = this.state.sessions[agentId];
      if (list) this.set({ sessions: { ...this.state.sessions, [agentId]: list.map((each) => (each.id === sessionId ? view : each)) } });
    }
    if (view && !view.modelPause) this.sendWaiting(agentId, sessionId);
    if (!view) await this.loadSessions(agentId);
    return view !== undefined;
  }

  /** Change one of the harness's options, such as the model, at once and for new conversations too. */
  async setOption(agentId: string, optionId: string, value: string): Promise<boolean> {
    const done = await this.attempt(async () => {
      await call("PUT", `/api/agents/${agentId}/options/${encodeURIComponent(optionId)}`, { value });
      return true;
    });
    return done ?? false;
  }

  /** Learn what a running agent offers that opened no thread yet, so that its first message can go in a chosen mode. */
  learnOptions(agentId: string): Promise<void> {
    return this.once.run(`learn:${agentId}`, async () => {
      // The first thread meets the same fault, and says it.
      const agent = await call<AgentView>("POST", `/api/agents/${agentId}/options/learn`).catch(() => null);
      if (agent?.id === agentId && this.socket === null) this.receive({ type: "agent", agent });
    });
  }

  /** The mode chosen for a thread that is not open yet, or undefined. */
  nextModeOf(agentId: string, sessionId: string | null): string | undefined {
    return this.state.nextMode[sessionId === null ? agentId : chatDraftKey(agentId, sessionId)];
  }

  private setNextMode(key: string, value: string | undefined): void {
    const { [key]: _old, ...rest } = this.state.nextMode;
    this.set({ nextMode: value === undefined ? rest : { ...rest, [key]: value } });
  }

  private async changeMode(agentId: string, sessionId: string, route: ChoiceRoute, value: string): Promise<"done" | "failed"> {
    const key = chatDraftKey(agentId, sessionId);
    const change = (this.modeChanges.get(key) ?? Promise.resolve(true)).then(() => this.setSessionOption(agentId, sessionId, route.option, value));
    this.modeChanges.set(key, change);
    let done = false;
    try {
      done = await change;
    } finally {
      if (this.modeChanges.get(key) === change) this.modeChanges.delete(key);
    }
    if (done && this.state.waiting[key]) {
      // A message that waited for a mode goes on.
      this.setWaiting(key, this.triedAgain(key));
      this.sendWaiting(agentId, sessionId);
    }
    return done ? "done" : "failed";
  }

  /**
   * The menu and commands share one choice per option until the current reply ends. "next" says that the choice waits
   * for a thread that is not open yet.
   */
  async makeChoice(agentId: string, sessionId: string | null, route: ChoiceRoute, value: string): Promise<"done" | "held" | "next" | "failed"> {
    if (route.atOnce) {
      if (sessionId !== null && !this.isLocal(sessionId)) return this.changeMode(agentId, sessionId, route, value);
      this.setNextMode(sessionId === null ? agentId : chatDraftKey(agentId, sessionId), value);
      return "next";
    }
    if (sessionId !== null && route.kind !== "agent") {
      const key = `${agentId} ${sessionId}`;
      if (this.sending.has(key) || this.state.submitting[key] || !freeFor(this.eventsOf(agentId), sessionId, this.sentAt.get(key) ?? null)) {
        const held = this.state.heldChoices;
        const others = (held[key] ?? []).filter(each => each.route.option !== route.option);
        if (await this.chooseAtService(agentId, sessionId, route.option, value)) return "held";
        this.set({ heldChoices: { ...held, [key]: [...others, { route, value }] } });
        return "held";
      }
    }
    return (await this.giveChoice(agentId, sessionId, route, value)) ? "done" : "failed";
  }

  /** Give a choice to the message that waits at the service. False when none waits there any more. */
  private async chooseAtService(agentId: string, sessionId: string, option: string, value: string): Promise<boolean> {
    if (!this.atService(agentId, sessionId).some((message) => !message.sending)) return false;
    try {
      await call("PUT", `/api/agents/${agentId}/sessions/${sessionId}/waiting/choices`, { option, value });
      return true;
    } catch {
      return false;
    }
  }

  private giveChoice(agentId: string, sessionId: string | null, route: ChoiceRoute, value: string): Promise<boolean> {
    if (route.kind === "thread" && sessionId !== null) return this.setSessionOption(agentId, sessionId, route.option, value);
    return this.setOption(agentId, route.option, value);
  }

  /** The whole of a thread from its first message, for /export. The chat itself goes on with the turns it holds. */
  async wholeThread(agentId: string, sessionId: string): Promise<StoredEvent[] | null> {
    let events: StoredEvent[] = [];
    let before: number | null = null;
    for (;;) {
      const address: string = `/api/agents/${agentId}/sessions/${sessionId}/history${before === null ? "" : `?before=${before}`}`;
      const part = await this.attempt(() => call<HistoryPart>("GET", address), "export");
      if (!part) return null;
      events = mergeEvents(events, part.events);
      const oldest = part.events[0]?.seq;
      if (!part.more || oldest === undefined || oldest === before) return events;
      before = oldest;
    }
  }

  /** Give the person a text as a file. */
  saveText(name: string, text: string): void {
    const address = URL.createObjectURL(new Blob([text], { type: "text/markdown" }));
    const link = document.createElement("a");
    link.href = address;
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(address), 1000);
  }

  /** Change an agent's setup. True when the change was made. */
  async update(agentId: string, input: UpdateAgentInput): Promise<boolean> {
    const name = input.name;
    if (name !== undefined && Object.keys(input).length === 1) {
      return await this.edit("agent:" + agentId, state => ({
        agents: state.agents.map(agent => agent.id === agentId ? { ...agent, name } : agent),
      }), async () => {
        await call("PATCH", `/api/agents/${agentId}`, input);
        return true;
      }) ?? false;
    }
    const atNextStart =
      input.approvals !== undefined ||
      input.toolchains !== undefined ||
      input.limits !== undefined ||
      input.prTemplate !== undefined;
    if (atNextStart) return this.attemptChange(() => call("PATCH", `/api/agents/${agentId}`, input));
    const done = await this.attempt(async () => {
      await call("PATCH", `/api/agents/${agentId}`, input);
      return true;
    });
    return done === true;
  }

  /**
   * Delete an agent and its whole folder. Deleting can take several seconds,
   * so the page is told it is under way, and a second click does not ask again.
   */
  remove(agentId: string): Promise<void> {
    return this.once.run(`remove:${agentId}`, async () => {
      this.set({ removing: { ...this.state.removing, [agentId]: true } });
      try {
        const gone = await this.attempt(async () => {
          try {
            await call("DELETE", `/api/agents/${agentId}`);
          } catch (error) {
            // An agent that is already gone is what was asked for, not a failure.
            if (!(error instanceof HttpError && error.status === 404)) throw error;
          }
          return true;
        }, `remove:${agentId}`);
        // With no live connection open, the agent leaves the lists here.
        if (gone && this.socket === null) {
          const agents = this.state.agents.filter((agent) => agent.id !== agentId);
          const home = homeAfterDeleting({ space: this.state.space, groups: this.state.groups, agents });
          this.byItselfDo(() => this.set({ agents, ...(this.state.selectedAgentId === agentId && { selectedAgentId: null, ...home }) }));
          const groups = await call<GroupView[]>("GET", "/api/groups").catch(() => null);
          if (groups) this.receive({ type: "groups", groups });
        }
      } finally {
        const { [agentId]: _done, ...rest } = this.state.removing;
        this.set({ removing: rest });
      }
    });
  }

  private opening = new Map<string, Promise<string | undefined>>();
  private deleting = new Set<string>();
  private starts = new Map<string, Promise<AgentView | undefined>>();

  isLocal(id: string | null): boolean {
    return id?.startsWith("local-") ?? false;
  }

  private async ensureStarted(agentId: string): Promise<boolean> {
    const agent = this.state.agents.find(each => each.id === agentId);
    if (agent?.state === "running") return true;
    let start = this.starts.get(agentId);
    if (!start) {
      start = this.attempt(() => call<AgentView>("POST", `/api/agents/${agentId}/start`));
      this.starts.set(agentId, start);
    }
    const view = await start;
    if (this.starts.get(agentId) === start) {
      this.starts.delete(agentId);
      if (view) {
        this.set({ agents: this.state.agents.map(other => other.id === agentId ? { ...other, ...view } : other) });
      }
    }
    if (view && view.state !== "running") this.raise(view.error || "The agent did not start.", "start");
    return view?.state === "running";
  }

  /** Open a new thread. With `inPlaceOf`, it takes the place of a thread that cannot be picked up again, and its mode. */
  async newSession(agentId: string, inPlaceOf?: string): Promise<string | undefined> {
    const id = "local-" + crypto.randomUUID();
    if (inPlaceOf !== undefined) this.replacing.set(id, inPlaceOf);
    // The mode chosen for the next thread is for this one, and for no other that opens beside it.
    const mode = this.state.nextMode[agentId];
    if (mode !== undefined) {
      this.setNextMode(agentId, undefined);
      this.setNextMode(chatDraftKey(agentId, id), mode);
    }
    const row = localThread(id);
    const current = this.state.sessions[agentId] ?? recoverLocal(agentId);
    this.set({
      sessions: { ...this.state.sessions, [agentId]: [row, ...current] },
      selectedSession: { ...this.state.selectedSession, [agentId]: id },
    });
    return this.openLocal(agentId, id);
  }

  /** The threads that new ones take the place of, by the id of the new one while it opens. */
  private readonly replacing = new Map<string, string>();

  private openLocal(agentId: string, id: string): Promise<string | undefined> {
    const active = this.opening.get(id);
    if (active) return active;
    this.markFailed(id, false);
    const result = this.createRemote(agentId, id).then(saved => {
      if (!saved && !this.deleting.has(id)) this.markFailed(id, true);
      return saved;
    }).finally(() => this.opening.delete(id));
    this.opening.set(id, result);
    return result;
  }

  private markFailed(id: string, failed: boolean): void {
    if (Boolean(this.state.failedThreads[id]) === failed) return;
    const { [id]: _old, ...rest } = this.state.failedThreads;
    this.set({ failedThreads: failed ? { ...rest, [id]: true } : rest });
  }

  async retryThread(agentId: string, id: string): Promise<void> {
    if (this.isLocal(id) && this.state.sessions[agentId]?.some(row => row.id === id)) {
      await this.openLocal(agentId, id);
    }
  }

  private async createRemote(agentId: string, id: string): Promise<string | undefined> {
    if (!(await this.ensureStarted(agentId))) return undefined;
    const session = await this.attempt(async () => {
      try {
        const inPlaceOf = this.replacing.get(id);
        return await call<SessionView>("POST", `/api/agents/${agentId}/sessions`, inPlaceOf === undefined ? undefined : { inPlaceOf });
      } catch (error) {
        // The harness refused because it is not signed in. "Settings" alone would
        // send the person to Catervas's own settings, which have no sign-in for an
        // agent, so the banner is given a button that opens the right place.
        if (error instanceof HttpError && error.status === 401 && !error.signedOut) {
          this.set({ problemSignIn: { agentId, message: error.message } });
        }
        throw error;
      }
    });
    if (!session) return undefined;
    if (!(await this.giveNextMode(agentId, id, session))) {
      // In another mode than the chosen one, the first message could do more than the person wants. The thread shows as
      // failed with its words, and Try again opens another.
      await call("DELETE", `/api/agents/${agentId}/sessions/${session.id}`).catch(() => undefined);
      return undefined;
    }
    this.replacing.delete(id);
    this.nextRead(agentId);
    const rows = this.state.sessions[agentId] ?? [];
    if (this.deleting.has(id)) {
      // The person deleted the draft while the service opened it.
      await this.deleteSession(agentId, session.id, session);
      return undefined;
    }
    const draft = chatDraftKey(agentId, id);
    const words = readChatDraft(draft);
    if (words) {
      keepChatDraft(chatDraftKey(agentId, session.id), words);
      keepChatDraft(draft, "");
    }
    this.byItselfDo(() => this.set({
      sessions: { ...this.state.sessions, [agentId]: rows.filter(row => row.id !== session.id).map(row => row.id === id ? session : row) },
      ...(this.state.selectedSession[agentId] === id && {
        selectedSession: { ...this.state.selectedSession, [agentId]: session.id },
      }),
      waiting: followConversation(this.state.waiting, agentId, id, session.id),
    }));
    this.sendWaiting(agentId, session.id);
    return session.id;
  }

  /** Put a thread that just opened in the mode that the person chose while it was not open. True when it is in it. */
  private async giveNextMode(agentId: string, id: string, session: SessionView): Promise<boolean> {
    const key = chatDraftKey(agentId, id);
    for (;;) {
      const mode = this.state.nextMode[key];
      if (mode === undefined || this.deleting.has(id)) {
        if (mode !== undefined) this.setNextMode(key, undefined);
        return true;
      }
      const agent = this.state.agents.find((each) => each.id === agentId);
      const option = [...(session.options ?? []), ...(agent?.options ?? [])].find((each) => each.category === "mode")?.id ?? "mode";
      const view = await this.attempt(() => call<SessionView>("PUT", `/api/agents/${agentId}/sessions/${session.id}/options/${encodeURIComponent(option)}`, { value: mode }), "mode");
      if (!view) return false;
      session.choices = { ...session.choices, ...view.choices };
      // The person can choose again while this one is on its way.
      if (this.state.nextMode[key] === mode) this.setNextMode(key, undefined);
    }
  }

  /**
   * Send a message, opening a conversation first if there is none to send it in.
   * Says whether the message reached the agent, so a message that did not can be
   * given back to the person instead of being lost.
   */
  async send(
    agentId: string,
    text: string,
    sessionId: string | null = this.state.selectedSession[agentId] ?? null,
    attachments: Attached[] = [],
  ): Promise<boolean> {
    return (await this.deliver(agentId, text, sessionId, attachments)) !== null;
  }

  /**
   * New chat with an agent, from the sidebar and the agent's menu. A stopped agent is started first, as Home starts it
   * when a message is sent (owner, 19 December 2026), so that one press gives a new conversation. Pressing again at
   * once, as in a double click, shows the empty conversation of the first press (owner, 21 December 2026).
   */
  async newChat(agentId: string): Promise<void> {
    const agent = this.state.agents.find((each) => each.id === agentId);
    if (!agent || agent.jobsOnly || agent.retired !== undefined) return;
    void this.selectAgent(agentId, "chat");
    const last = this.newChats.get(agentId);
    if (last && this.isSamePress(agentId, last)) {
      last.at = Date.now();
      await last.opened;
      return;
    }
    const opened = this.newSession(agentId);
    const press = { id: this.state.selectedSession[agentId]!, at: Date.now(), opened };
    this.newChats.set(agentId, press);
    press.id = (await opened) ?? press.id;
  }

  /** The conversation each agent's last New thread press opened, and when it was last pressed. */
  private newChats = new Map<string, { id: string; at: number; opened: Promise<string | undefined> }>();

  /**
   * Whether New thread is pressed again for the conversation it has just opened: within SAME_PRESS_MS, or while that
   * conversation still opens. One that the person left, deleted or wrote in is theirs, so the press opens another.
   */
  private isSamePress(agentId: string, last: { id: string; at: number }): boolean {
    const key = chatDraftKey(agentId, last.id);
    return (
      (Date.now() - last.at < SAME_PRESS_MS || this.opening.has(last.id)) &&
      this.state.selectedSession[agentId] === last.id &&
      !this.state.waiting[key]?.length &&
      !readChatDraft(key)
    );
  }

  /** Home hands the message to the new conversation immediately, including its files. */
  async promptFromHome(agentId: string, text: string, onStarting?: () => void, attachments: Attached[] = []): Promise<string | null> {
    const agent = this.state.agents.find(each => each.id === agentId);
    if (!agent || agent.jobsOnly || agent.retired !== undefined) return "This agent cannot open a chat.";
    if (agent.state !== "running") onStarting?.();
    void this.selectAgent(agentId, "chat");
    const opened = this.newSession(agentId);
    this.wait(agentId, this.state.selectedSession[agentId]!, text, attachments);
    return await opened ? null : "The message is still in the new thread.";
  }

  /**
   * New job as a chat on the Schedule page (owner, 30 November 2026): start the agent when it is stopped, follow its
   * events, and send the message in a new conversation, without leaving the page. Gives the conversation, or what
   * went wrong in a sentence; the box then keeps what was typed.
   */
  async startJobChat(agentId: string, text: string): Promise<{ sessionId: string } | { problem: string }> {
    const agent = this.state.agents.find((each) => each.id === agentId);
    if (!agent) return { problem: "That agent is not here any more." };
    if (agent.state !== "running") {
      let view: AgentView;
      try {
        view = await call<AgentView>("POST", `/api/agents/${agentId}/start`);
      } catch (error) {
        if (isSignedOut(error)) this.set({ phase: "signed-out" });
        return { problem: `${agent.name} could not be started: ${(error as Error).message}` };
      }
      this.set({ agents: this.state.agents.map((other) => (other.id === agentId ? { ...other, ...view } : other)) });
      if (view.state !== "running") return { problem: view.error ? `${agent.name} could not be started: ${view.error}` : `${agent.name} did not start.` };
    }
    // Followed before the message goes, so that the reply's first events are not missed. It becomes the agent the
    // dashboard follows, without opening its page, so that a lost connection keeps the conversation shown here up to
    // date once it is back.
    localStorage.setItem("catervas.agent", agentId);
    this.set({ selectedAgentId: agentId });
    this.follow(agentId);
    const reached = await this.deliver(agentId, text, null);
    if (reached === null) return { problem: `The message did not reach ${agent.name}. It is still in the box.` };
    void this.loadSessions(agentId);
    return { sessionId: reached };
  }

  /** Send a message, and give the conversation it reached, or null when it reached none. */
  private async deliver(
    agentId: string,
    text: string,
    sessionId: string | null,
    attachments: Attached[] = [],
    /** Whether the message is one of the waiting ones, which can wait longer. */
    waits = false,
  ): Promise<string | null> {
    if (sessionId && this.isLocal(sessionId)) {
      if (this.deleting.has(sessionId) || !this.state.sessions[agentId]?.some(row => row.id === sessionId)) return null;
      const saved = await this.openLocal(agentId, sessionId);
      if (!saved) return null;
      sessionId = saved;
    }
    if (sessionId && this.deleting.has(sessionId)) return null;
    const sessions = this.state.sessions[agentId] ?? [];
    const selected = sessions.find((session) => session.id === sessionId);
    // A conversation from before a restart is carried on where the harness can pick it up again.
    if (selected?.modelPause) return null;
    const target =
      selected?.live || selected?.resumable ? selected.id : await this.newSession(agentId, selected?.id);
    if (!target) return null;
    // A mode that is on its way goes first. When it does not arrive, the person decides again.
    const changing = this.modeChanges.get(chatDraftKey(agentId, target));
    if (changing && !(await changing)) return null;
    // The files went ahead on their own; the message names them by the ids their uploads were given.
    const uploads = attachments.flatMap((each) => (each.id === null ? [] : [each.id]));
    const say = async (id: string) => {
      const key = chatDraftKey(agentId, id);
      const pending = { text, after: lastSeq(this.eventsOf(agentId)) };
      this.set({ submitting: { ...this.state.submitting, [key]: pending } });
      try {
        await call("POST", `/api/agents/${agentId}/sessions/${id}/prompt`, uploads.length > 0 ? { text, uploads } : { text });
        this.sentAt.set(key, pending.after);
      } finally {
        if (this.state.submitting[key] === pending) {
          const { [key]: _sent, ...submitting } = this.state.submitting;
          this.set({ submitting });
          // The turn can finish over the live connection before the POST replies.
          if (this.sentAt.get(key) === pending.after) this.sendWaiting(agentId, id);
        }
      }
    };
    let sent: string | null = null;
    try {
      await say(target);
      sent = target;
      this.settle("send");
    } catch (error) {
      // A conversation that could not be picked up again after all: the message
      // starts a new one, so that what was typed is not lost.
      const carriedOn = selected !== undefined && !selected.live;
      if (carriedOn && error instanceof HttpError && error.status === 409) {
        const fresh = await this.newSession(agentId, selected.id);
        if (fresh) {
          const reached = await this.attempt(async () => {
            await say(fresh);
            return true;
          }, "send");
          if (reached) sent = fresh;
        }
      } else if (isSignedOut(error)) {
        this.set({ phase: "signed-out" });
      } else if (waits && error instanceof HttpError && error.status === STILL_WORKING) {
        this.taken.add(chatDraftKey(agentId, target));
      } else {
        // Without an answer the agent possibly has the message, so only the person sends it again.
        if (waits && !isRefusal(error)) this.unsure.add(chatDraftKey(agentId, target));
        this.raise((error as Error).message, "send");
      }
    }
    void this.loadSessions(agentId);
    return sent;
  }

  /**
   * Conversations whose last message was not taken because the agent works on one from another window. The service knows
   * when that reply ends, so it takes the message.
   */
  private taken = new Set<string>();
  /** Conversations to which a message went without an answer. */
  private unsure = new Set<string>();

  /** The messages of a thread that wait at the service, whichever page or phone wrote them. */
  private atService(agentId: string, sessionId: string): WaitingMessageView[] {
    return (this.state.agents.find((agent) => agent.id === agentId)?.waitingMessages ?? []).filter((message) => message.sessionId === sessionId);
  }

  /** Every message that waits in a thread: those at the service, and then those that this page still holds. */
  waitingIn(agentId: string, sessionId: string): WaitingCard[] {
    const kept = this.atService(agentId, sessionId);
    const known = new Set(kept.map((message) => message.id));
    return [
      ...kept.map(({ id, text, files, problem, sending }) => ({ id, text, files, problem, sending: sending === true })),
      ...(this.state.waiting[`${agentId} ${sessionId}`] ?? []).flatMap(({ id, text, attachments, refused }) => (known.has(id) ? [] : [{ id, text, files: attachments ?? [], problem: refused === true ? NOT_GONE : (refused ?? null), sending: false }])),
    ];
  }

  /** When a waiting message was last sent to a conversation, until the agent has finished with it. */
  private sentAt = new Map<string, number>();
  /** Conversations with a waiting message on its way, so that two are never sent at once. */
  private sending = new Set<string>();

  private clearSentAt(agentId: string): void {
    for (const key of [...this.sentAt.keys()]) if (key.startsWith(`${agentId} `)) this.sentAt.delete(key);
  }

  /** Agents that wake up for a message written to them, until their thread list is read again after the start. */
  private waking = new Set<string>();

  /**
   * A message written to a stopped agent (owner, 21 December 2026): the person does not press Start first. The message
   * waits in its thread, the agent starts, and the thread list is read again before it goes, because only a running
   * agent says which threads it can carry on: sent earlier, it would open a new thread. With no thread open, a new
   * one opens, as from Home. Gives false when the agent did not start; the message then stays in the waiting list,
   * where the person can take it back, and goes when the agent next starts.
   */
  async wakeAndSend(agentId: string, sessionId: string | null, text: string, attachments: Attached[] = []): Promise<boolean> {
    if (sessionId === null) {
      const opened = this.newSession(agentId);
      this.wait(agentId, this.state.selectedSession[agentId]!, text, attachments);
      return (await opened) !== undefined;
    }
    if (this.isLocal(sessionId)) {
      // A new thread opens only once the agent runs, and then sends what waits in it.
      this.wait(agentId, sessionId, text, attachments);
      return (await this.openLocal(agentId, sessionId)) !== undefined;
    }
    // One wake for each agent: a message written while it wakes only joins the waiting list and the same wake.
    this.waking.add(agentId);
    this.wait(agentId, sessionId, text, attachments);
    let wake = this.wakes.get(agentId);
    if (!wake) {
      wake = this.wake(agentId);
      this.wakes.set(agentId, wake);
    }
    return await wake;
  }

  /** Agents whose wake was cut off because Catervas did not answer. */
  private wakesLost = new Set<string>();

  /** Wake the agents again whose wake was cut off, where a message still waits for them. */
  private wakeAgain(): void {
    const lost = [...this.wakesLost];
    this.wakesLost.clear();
    for (const agentId of lost) {
      if (this.wakes.has(agentId) || !Object.keys(this.state.waiting).some((key) => key.startsWith(`${agentId} `))) continue;
      this.waking.add(agentId);
      this.wakes.set(agentId, this.wake(agentId));
    }
  }

  /** The wake of each agent now in progress, so that several messages share one. */
  private wakes = new Map<string, Promise<boolean>>();

  private async wake(agentId: string): Promise<boolean> {
    let woke = false;
    try {
      woke = await this.ensureStarted(agentId);
      if (woke) await this.readFreshSessions(agentId);
    } finally {
      this.wakes.delete(agentId);
      this.waking.delete(agentId);
    }
    // Catervas itself went away, so the agent never heard of the message. Once Catervas is back, it wakes the agent.
    if (!woke && (this.state.problem === NOT_ANSWERING || this.state.connection !== "live")) this.wakesLost.add(agentId);
    if (woke) this.sendAllWaiting(agentId);
    return woke;
  }

  /**
   * Read an agent's thread list until a reading is kept. Another reading can overtake one, such as one the live
   * connection asks for when the agent runs, and a waiting message must not go before a list from after the start is
   * kept. A few tries are enough; after them the message goes all the same, and at worst opens a new thread.
   */
  private async readFreshSessions(agentId: string): Promise<void> {
    for (let tries = 0; tries < 5; tries += 1) if (await this.loadSessions(agentId)) return;
  }

  /** Send what waits in each of an agent's threads, where it is free. */
  private sendAllWaiting(agentId: string): void {
    for (const key of Object.keys(this.state.waiting)) {
      const [owner, sessionId] = key.split(" ");
      if (owner === agentId && sessionId) this.sendWaiting(agentId, sessionId);
    }
  }

  /** Each such message that went and has no reply yet, so that the box takes it back when the program refuses it. */
  readonly firstSent = new Map<string, string>();
  /** Agents whose first message is being sent now. */
  private firstSending = new Set<string>();
  /** The state of each such agent when its model was last read. */
  private firstRead = new Map<string, AgentView["state"]>();

  /**
   * Send the message that waits for an agent's model (firstMessage.ts), once that model is connected, in any of the
   * ways there are. It waits while the start page is open, which sends it itself.
   */
  sendFirstMessages(): void {
    if (this.state.phase !== "ready" || this.state.askingFirstUse) return;
    for (const agentId of firstMessageAgents()) {
      const agent = this.state.agents.find((each) => each.id === agentId);
      if (!agent || agent.jobsOnly || agent.retired !== undefined || agent.group === null || this.firstSending.has(agentId)) continue;
      // A start or a stop can change what the Model center says of the agent.
      if (this.firstRead.get(agentId) !== agent.state) {
        this.firstRead.set(agentId, agent.state);
        void this.loadModelCenter(agentId).then(() => {
          if (this.state.modelCenters[agentId]?.agent.claudeSignIn) return this.loadClaudeConnectors(agentId);
          return null;
        });
        continue;
      }
      if (this.modelReady(agent)) void this.sendFirstMessage(agentId);
    }
  }

  private modelReady(agent: AgentView): boolean {
    const center = this.state.modelCenters[agent.id];
    if (!center || center.agent.id !== agent.id) return false;
    return !needsModel(agent, center, this.state.claudeConnectors[agent.id]?.account != null) || isPanelClosed(agent.id);
  }

  private async sendFirstMessage(agentId: string): Promise<void> {
    this.firstSending.add(agentId);
    try {
      await withFirstMessage(agentId, async () => {
        // Read again, because the panel of another tab can have connected and started the agent while this waited.
        await this.loadModelCenter(agentId);
        const agent = this.state.agents.find((each) => each.id === agentId);
        if (!agent || !this.modelReady(agent)) return;
        const text = takeFirstMessage(agentId);
        if (text === null) return;
        const center = this.state.modelCenters[agentId]!;
        // A running agent that started without a key takes a saved one only at its next start.
        if (agent.state === "running" && center.agent.sourceId === null && hasSavedKey(center)) await this.lifecycle(agentId, "restart");
        this.firstSent.set(agentId, text.trim());
        // Without leaving the screen that the person is on.
        void this.newSession(agentId);
        this.wait(agentId, this.state.selectedSession[agentId]!, text.trim());
      });
    } finally {
      this.firstSending.delete(agentId);
    }
  }

  /** Keep a message until the agent is free in this conversation, then send it. */
  wait(agentId: string, sessionId: string, text: string, attachments: Attached[] = []): void {
    const key = `${agentId} ${sessionId}`;
    const message: WaitingMessage = { id: crypto.randomUUID(), text, ...(attachments.length > 0 && { attachments }) };
    // With a new message the person says to go on, so one that the service refused is tried again.
    this.setWaiting(key, [...this.triedAgain(key), message]);
    if (this.isLocal(sessionId)) void this.retryThread(agentId, sessionId);
    else this.sendWaiting(agentId, sessionId);
  }

  /**
   * Send a message into the agent's work now, where its program can read one in the middle of a turn: the agent
   * reads it at its next pause and goes on without stopping. A message the daemon refuses, as for a program that
   * cannot, waits for the end of the turn instead, at the front of the waiting messages. When the turn had already
   * ended, the daemon sent it as an ordinary message, and the waiting messages wait for the reply to it.
   */
  async steer(agentId: string, sessionId: string, text: string, attachments: Attached[] = []): Promise<void> {
    const uploads = attachments.flatMap((each) => (each.id === null ? [] : [each.id]));
    const key = `${agentId} ${sessionId}`;
    let unsure = false;
    const answer = await this.attempt(() =>
      call<{ outcome: "steered" | "sent" }>("POST", `/api/agents/${agentId}/sessions/${sessionId}/steer`, { text, ...(uploads.length > 0 && { uploads }) }).catch((error: unknown) => {
        unsure = !isRefusal(error);
        throw error;
      }),
    );
    if (answer === undefined) {
      const message: WaitingMessage = { id: crypto.randomUUID(), text, ...(attachments.length > 0 && { attachments }), ...(unsure ? { refused: true } : {}) };
      this.setWaiting(key, [message, ...(this.state.waiting[key] ?? [])]);
      this.sendWaiting(agentId, sessionId);
      return;
    }
    if (answer.outcome === "sent") this.sentAt.set(key, lastSeq(this.eventsOf(agentId)));
  }

  /** Send a waiting message now, out of its turn in the list: into the agent's work, or to an agent that is free. */
  steerWaiting(agentId: string, sessionId: string, id: string): void {
    if (this.atService(agentId, sessionId).some((message) => message.id === id)) {
      void this.attempt(() => call("POST", `/api/agents/${agentId}/sessions/${sessionId}/waiting/${id}/now`));
      return;
    }
    const taken = this.unwait(agentId, sessionId, id);
    if (taken !== null) void this.steer(agentId, sessionId, taken.text, taken.attachments);
  }

  /**
   * Take a waiting message back, so that it is never sent. Gives its words and files, to change them, or null when the
   * agent has it already.
   */
  async takeBack(agentId: string, sessionId: string, id: string): Promise<{ text: string; attachments: Attached[] } | null> {
    const here = (this.state.waiting[`${agentId} ${sessionId}`] ?? []).find((message) => message.id === id);
    const mine = () => {
      const taken = this.unwait(agentId, sessionId, id);
      return taken && { text: taken.text, attachments: taken.attachments ?? [] };
    };
    if (here && !here.handed && !this.atService(agentId, sessionId).some((message) => message.id === id)) return mine();
    try {
      const back = await call<{ text: string; files: WaitingMessageView["files"] }>("POST", `/api/agents/${agentId}/sessions/${sessionId}/waiting/${id}/take-back`);
      this.unwait(agentId, sessionId, id);
      return { text: back.text, attachments: back.files.map((file) => ({ key: file.id, ...file })) };
    } catch (error) {
      // The service never had it, and takes it no more.
      if (here && error instanceof HttpError && error.status === 404) return mine();
      if (isSignedOut(error)) this.set({ phase: "signed-out" });
      else this.raise((error as Error).message, "takeBack");
      return null;
    }
  }

  /** Take a message that this page still holds from its list. */
  private unwait(agentId: string, sessionId: string, id: string): WaitingMessage | null {
    const key = `${agentId} ${sessionId}`;
    const list = this.state.waiting[key] ?? [];
    const message = list.find((each) => each.id === id);
    if (!message) return null;
    this.setWaiting(key, list.filter((each) => each.id !== id));
    return message;
  }

  /** The messages of a thread without the reasons why they did not go. One that possibly arrived is only for the person to send again. */
  private triedAgain(key: string): WaitingMessage[] {
    return (this.state.waiting[key] ?? []).map(({ refused, ...each }) => (refused === true ? { ...each, refused } : each));
  }

  private setWaiting(key: string, list: WaitingMessage[]): void {
    const { [key]: _old, ...rest } = this.state.waiting;
    this.set({ waiting: list.length > 0 ? { ...rest, [key]: list } : rest });
  }

  private changeWaiting(key: string, id: string, change: Partial<WaitingMessage>): void {
    const list = this.state.waiting[key];
    if (list?.some((each) => each.id === id)) this.setWaiting(key, list.map((each) => (each.id === id ? { ...each, ...change } : each)));
  }

  /**
   * Give the service a message that cannot go now. It keeps the message with its files and sends it when the agent is
   * free, whether this page is open or not. After a lost answer the page asks again with the same id, and never sends
   * the message by another way, because the service possibly has it.
   */
  private async handOver(agentId: string, sessionId: string, message: WaitingMessage): Promise<void> {
    const key = `${agentId} ${sessionId}`;
    this.sending.add(key);
    // A mode that is on its way goes first. When it does not arrive, the person decides again.
    const changing = this.modeChanges.get(key);
    if (changing && !(await changing)) {
      this.changeWaiting(key, message.id, { refused: "The mode of this thread did not change. Choose a mode again, and the message goes on." });
      this.sending.delete(key);
      return;
    }
    // The person can take it back in between.
    if (!this.state.waiting[key]?.some((each) => each.id === message.id)) {
      this.sending.delete(key);
      this.sendWaiting(agentId, sessionId);
      return;
    }
    this.changeWaiting(key, message.id, { handed: true });
    const held = this.state.heldChoices[key] ?? [];
    const uploads = message.attachments?.flatMap((each) => (each.id === null ? [] : [each.id])) ?? [];
    let again = false;
    try {
      await call("POST", `/api/agents/${agentId}/sessions/${sessionId}/waiting`, {
        id: message.id,
        text: message.text,
        ...(uploads.length > 0 && { uploads }),
        ...(held.length > 0 && { choices: held.map((each) => ({ option: each.route.option, value: each.value })) }),
      });
      this.unwait(agentId, sessionId, message.id);
      const { [key]: now, ...others } = this.state.heldChoices;
      const left = now?.filter((each) => !held.includes(each)) ?? [];
      if (held.length > 0) this.set({ heldChoices: left.length > 0 ? { ...others, [key]: left } : others });
      this.settle("send");
    } catch (error) {
      if (isSignedOut(error)) this.set({ phase: "signed-out" });
      else if (isRefusal(error)) {
        this.changeWaiting(key, message.id, { handed: false, refused: error.message });
        this.raise(error.message, "send");
      } else again = true;
    } finally {
      this.sending.delete(key);
    }
    if (again) setTimeout(() => this.sendWaiting(agentId, sessionId), HAND_AGAIN_MS);
    else this.sendWaiting(agentId, sessionId);
  }

  /**
   * Send the first message that this page holds for a conversation, if the agent is free there. Otherwise the service
   * takes it (handOver).
   */
  private sendWaiting(agentId: string, sessionId: string): void {
    const key = `${agentId} ${sessionId}`;
    if (this.isLocal(sessionId) || this.deleting.has(sessionId)) return;
    // Read before anything else: it takes in events that just arrived, which can come back here and send the message.
    const events = this.eventsOf(agentId);
    const thread = this.state.sessions[agentId]?.find(row => row.id === sessionId);
    const first = this.state.waiting[key]?.find((message) => message.refused !== true);
    const held = this.state.heldChoices[key];
    if ((!first && !held) || this.sending.has(key) || this.state.submitting[key]) return;
    if (this.state.agents.find((agent) => agent.id === agentId)?.state !== "running") return;
    if (this.waking.has(agentId)) return;
    const free = freeFor(events, sessionId, this.sentAt.get(key) ?? null);
    if (first?.refused) return;
    if (first && (thread?.live || thread?.resumable) && (first.handed || !free || thread.modelPause || this.atService(agentId, sessionId).length > 0)) {
      void this.handOver(agentId, sessionId, first);
      return;
    }
    if (!free || thread?.modelPause) return;
    if (held) {
      this.sending.add(key);
      // A choice that is refused shows why, and holds no message back.
      const { [key]: _, ...remaining } = this.state.heldChoices;
      this.set({ heldChoices: remaining });
      void (async () => {
        for (const each of held) await this.giveChoice(agentId, sessionId, each.route, each.value);
      })().finally(() => {
        this.sending.delete(key);
        this.sendWaiting(agentId, sessionId);
      });
      return;
    }
    if (!first) return;
    this.sending.add(key);
    this.sentAt.set(key, lastSeq(events));
    this.setWaiting(key, (this.state.waiting[key] ?? []).filter((each) => each.id !== first.id));
    void this.deliver(agentId, first.text, sessionId, first.attachments ?? [], true).then((reached) => {
      this.sending.delete(key);
      if (reached !== null && reached !== sessionId) {
        // The conversation could not be picked up again, so the message started a
        // new one. The rest of the queue follows it there, in the order it was written.
        const newKey = `${agentId} ${reached}`;
        const at = this.sentAt.get(key);
        this.sentAt.delete(key);
        if (at !== undefined) this.sentAt.set(newKey, at);
        this.set({ waiting: followConversation(this.state.waiting, agentId, sessionId, reached) });
        this.sendWaiting(agentId, reached);
        return;
      }
      if (reached !== null) {
        this.sendWaiting(agentId, sessionId);
        return;
      }
      // A message that did not reach the agent goes back to the front, and
      // waits until the person sends something again or the agent starts again.
      this.sentAt.delete(key);
      if (!this.state.sessions[agentId]?.some(row => row.id === sessionId) && !this.deleting.has(sessionId)) return;
      const taken = this.taken.delete(key);
      const unsure = this.unsure.delete(key);
      this.setWaiting(key, [{ ...first, ...(taken && { handed: true }), ...(unsure && { refused: true }) }, ...(this.state.waiting[key] ?? [])]);
      if (taken) this.sendWaiting(agentId, sessionId);
    });
  }

  /** Delete a conversation and everything said in it. The open one moves to the newest left. */
  async deleteSession(agentId: string, sessionId: string, justCreated?: SessionView): Promise<void> {
    if (this.deleting.has(sessionId)) return;
    this.deleting.add(sessionId);
    this.nextRead(agentId);
    const rows = this.state.sessions[agentId] ?? [];
    const removed = rows.find(row => row.id === sessionId) ?? justCreated;
    const left = rows.filter(row => row.id !== sessionId);
    const selected = this.state.selectedSession[agentId] === sessionId;
    const next = [...left].sort((a, b) => b.createdAt - a.createdAt)[0]?.id ?? null;
    this.set({
      sessions: { ...this.state.sessions, [agentId]: left },
      ...(selected && { selectedSession: { ...this.state.selectedSession, [agentId]: next } }),
    });
    const groupId = this.state.agents.find(agent => agent.id === agentId)?.group?.id;
    const done = await this.edit("delete:" + sessionId, state => {
      const list = groupId && state.threads[groupId];
      return groupId && list ? {
        threads: { ...state.threads, [groupId]: list.filter(row => row.sessionId !== sessionId) },
      } : {};
    }, async () => {
      if (this.isLocal(sessionId)) await this.opening.get(sessionId);
      else await call("DELETE", `/api/agents/${agentId}/sessions/${sessionId}`);
      return true;
    });
    this.deleting.delete(sessionId);
    this.nextRead(agentId);
    if (groupId) this.threadReads.set(groupId, (this.threadReads.get(groupId) ?? 0) + 1);
    if (!done) {
      const current = this.state.sessions[agentId] ?? [];
      if (removed) this.set({
        sessions: { ...this.state.sessions, [agentId]: [...current, removed].sort((a,b) => b.createdAt - a.createdAt) },
        ...(selected && this.state.selectedSession[agentId] === next && {
          selectedSession: { ...this.state.selectedSession, [agentId]: sessionId },
        }),
      });
      return;
    }
    this.setWaiting(`${agentId} ${sessionId}`, []);
    this.sentAt.delete(chatDraftKey(agentId, sessionId));
    this.markFailed(sessionId, false);
    keepChatDraft(chatDraftKey(agentId, sessionId), "");
    const { [historyKey(agentId, sessionId)]: _gone, ...history } = this.state.history;
    this.set({
      events: {
        ...this.state.events,
        [agentId]: this.eventsOf(agentId).filter(stored => stored.sessionId !== sessionId),
      },
      history,
    });
  }

  async cancel(agentId: string, sessionId: string): Promise<void> {
    this.threadSign({ kind: "stopped", agentId, sessionId });
    await this.attempt(() =>
      call("POST", `/api/agents/${agentId}/sessions/${sessionId}/cancel`),
    );
  }

  /**
   * Answer a question an agent asked. `note` says what to change, when a job's question is answered with Ask for
   * changes. A question is answered once: a second click while the first answer is on its way is not sent, where it
   * used to be refused with "That approval request is no longer waiting." although the first click had worked.
   */
  answer(agentId: string, permissionId: string, optionId: string | null, note?: string): Promise<void> {
    return this.once.run(`answer:${agentId}:${permissionId}`, async () => {
      await this.attempt(() =>
        call("POST", `/api/agents/${agentId}/permissions/${permissionId}`, { optionId, ...(note !== undefined && { note }) }),
      );
    });
  }

  /**
   * Send the person's answers to a card of questions the agent asked in its chat with ask_in_chat. Says what went
   * wrong, or null once Catervas has them; the card then shows them as answered from the conversation's events.
   */
  async answerQuestions(agentId: string, sessionId: string, questionId: string, answers: ChatAnswer[]): Promise<string | null> {
    try {
      await call("POST", `/api/agents/${agentId}/sessions/${sessionId}/questions/${questionId}`, { answers });
      return null;
    } catch (error) {
      if (isSignedOut(error)) this.set({ phase: "signed-out" });
      return (error as Error).message;
    }
  }

  /** Open a workspace's job on its Jobs tab, or "new" to make one, or null for the list of jobs. */
  showJob(groupId: string, jobId: string | null): void {
    this.set({ page: "groups", settingsPanel: null, selectedGroupId: groupId, workspaceTab: "jobs", openJobId: jobId });
  }

  /** Open the own job of an agent in no workspace on that agent's Jobs tab, or "new" to make one, or null for its list. */
  showAgentJob(agentId: string, jobId: string | null): void {
    this.set({ openAgentJob: jobId === null ? null : { agentId, jobId } });
    wantAgentTab("jobs");
    void this.selectAgent(agentId, "jobs");
  }

  /** A workspace's jobs, as the Jobs tab lists them. Throws, so that the tab can say it could not read them. */
  groupJobs(groupId: string): Promise<JobSummary[]> {
    return call<JobSummary[]>("GET", `/api/groups/${groupId}/jobs`);
  }

  /** An agent's own jobs, for an agent in no workspace. */
  agentJobs(agentId: string): Promise<JobSummary[]> {
    return call<JobSummary[]>("GET", `/api/agents/${agentId}/jobs`);
  }

  // ---- loops: work an agent repeats round after round, on its Loops tab ----

  /** An agent's loops. Throws, so that the tab can say it could not read them. */
  agentLoops(agentId: string): Promise<LoopView[]> {
    return call<LoopView[]>("GET", `/api/agents/${agentId}/loops`);
  }

  /** Save a loop, or make a new one. Throws with the daemon's sentences, for the tab to show where the person is looking. */
  saveLoop(agentId: string, loopId: string | null, save: Record<string, unknown>): Promise<LoopView> {
    if (loopId === null) return call<LoopView>("POST", `/api/agents/${agentId}/loops`, save);
    return call<LoopView>("PUT", `/api/agents/${agentId}/loops/${loopId}`, save);
  }

  deleteLoop(agentId: string, loopId: string): Promise<void> {
    return call<void>("DELETE", `/api/agents/${agentId}/loops/${loopId}`);
  }

  startLoop(agentId: string, loopId: string): Promise<LoopView> {
    return call<LoopView>("POST", `/api/agents/${agentId}/loops/${loopId}/start`);
  }

  /** Stop a loop after the round under way, or at once with `now`. */
  stopLoop(agentId: string, loopId: string, now = false): Promise<LoopView> {
    return call<LoopView>("POST", `/api/agents/${agentId}/loops/${loopId}/stop`, { now });
  }

  /** Take back Stop after this round, so that the loop goes on. */
  keepLoopGoing(agentId: string, loopId: string): Promise<LoopView> {
    return call<LoopView>("POST", `/api/agents/${agentId}/loops/${loopId}/stop`, { undo: true });
  }

  /** Ask the agent to write a loop from the person's words. Says the conversation in which it does. */
  async describeLoop(agentId: string, words: string): Promise<string> {
    const { sessionId } = await call<{ sessionId: string }>("POST", `/api/agents/${agentId}/loops/describe`, { words });
    await this.loadSessions(agentId).catch(() => undefined);
    this.selectSession(agentId, sessionId);
    return sessionId;
  }

  /** The templates a new loop can start from: the workspace's own, then the built-in ones. */
  loopTemplates(agentId: string): Promise<{ saved: LoopTemplateView[]; builtIn: LoopTemplateView[] }> {
    return call("GET", `/api/agents/${agentId}/loop-templates`);
  }

  saveLoopAsTemplate(agentId: string, loopId: string, details: { name: string; symbol?: LoopSymbol; description?: string }): Promise<LoopTemplateView> {
    return call<LoopTemplateView>("POST", `/api/agents/${agentId}/loops/${loopId}/template`, details);
  }

  editLoopTemplate(agentId: string, templateId: string, details: { name: string; symbol?: LoopSymbol; description?: string }): Promise<LoopTemplateView> {
    return call<LoopTemplateView>("PUT", `/api/agents/${agentId}/loop-templates/${templateId}`, details);
  }

  deleteLoopTemplate(agentId: string, templateId: string): Promise<void> {
    return call<void>("DELETE", `/api/agents/${agentId}/loop-templates/${templateId}`);
  }

  /** Change what Catervas asks. The switch moves at once, and goes back when the change is refused. */
  async changeQuestions(change: Partial<QuestionSettings>): Promise<void> {
    const questions = await this.edit("questions", (state) => ({ questions: { ...state.questions, ...change } }), () => call<QuestionSettings>("PUT", "/api/question-settings", change));
    if (questions) this.set({ questions });
  }

  /** The limits every loop has unless it has its own. */
  loopSettings(): Promise<LoopSettings> {
    return call<LoopSettings>("GET", "/api/loop-settings");
  }

  setLoopSettings(settings: LoopSettings): Promise<LoopSettings> {
    return call<LoopSettings>("PUT", "/api/loop-settings", settings);
  }

  /** One job in full. Throws, so that the screen can say it is gone. */
  readJob(jobId: string): Promise<JobDetail> {
    return call<JobDetail>("GET", `/api/jobs/${jobId}`);
  }

  /**
   * Save a job, or make a new one for a workspace or an agent in no workspace. Throws with the daemon's
   * sentences when the job cannot be saved, so that the screen can show them where the person is looking.
   */
  saveJob(jobId: string | null, owner: { kind: "group" | "agent"; id: string }, save: JobSave): Promise<JobDetail> {
    if (jobId !== null) return call<JobDetail>("PUT", `/api/jobs/${jobId}`, save);
    return call<JobDetail>("POST", `/api/${owner.kind === "group" ? "groups" : "agents"}/${owner.id}/jobs`, save);
  }

  /** Switch a job on or off at once, from the Jobs screen. */
  async switchJobById(jobId: string, on: boolean): Promise<JobDetail | undefined> {
    return this.attempt(() => call<JobDetail>("PUT", `/api/jobs/${jobId}/switch`, { on }));
  }

  /** Start a run of a job straight away. */
  async runJobById(jobId: string): Promise<boolean> {
    return this.once.run("run:" + jobId, async () =>
      (await this.attempt(() => call("POST", `/api/jobs/${jobId}/run`))) !== undefined);

  }

  /** A job's earlier runs, newest first. Fails quietly with none, for a job that has just been deleted. */
  async jobRunsById(jobId: string): Promise<JobRunEntry[]> {
    try {
      return await call<JobRunEntry[]>("GET", `/api/jobs/${jobId}/runs`);
    } catch {
      return [];
    }
  }

  async deleteJob(jobId: string): Promise<boolean> {
    return (await this.attempt(() => call("DELETE", `/api/jobs/${jobId}`))) !== undefined;
  }

  async stopRun(runId: string): Promise<void> {
    await this.attempt(() => call("POST", `/api/job-runs/${runId}/stop`));
  }

  /** The questions of the last moment about what an agent serves, by the agent's id. */
  private previewsAsked = new Map<string, Promise<{ port: number; url: string }[]>>();

  /**
   * What an agent is serving right now. Fails quietly: it is asked for again a few seconds later. The line above the
   * chat is on the page twice, for a wide window and for a phone, and both ask at the same moment, so one question
   * serves both. It serves nobody later, because an answer can fail to come at all, as after the computer slept.
   */
  async previews(agentId: string): Promise<{ port: number; url: string }[]> {
    let asked = this.previewsAsked.get(agentId);
    if (!asked) {
      asked = call<{ port: number; url: string }[]>("GET", `/api/agents/${agentId}/previews`);
      this.previewsAsked.set(agentId, asked);
      setTimeout(() => this.previewsAsked.delete(agentId), SAME_MOMENT_MS);
    }
    try {
      const found = await asked;
      return found.map((each) => ({ ...each, url: previewAddress(each.port, window.location.hostname) }));
    } catch {
      return [];
    }
  }

  /** Save an agent's setup as a file in the browser's downloads. It holds no keys. */
  async exportAgent(agent: AgentView): Promise<void> {
    const document = await this.attempt(() => call<unknown>("GET", `/api/agents/${agent.id}/export`));
    if (!document) return;
    const link = window.document.createElement("a");
    link.href = URL.createObjectURL(
      new Blob([JSON.stringify(document, null, 2)], { type: "application/json" }),
    );
    link.download = `${agent.name}.catervas.json`;
    link.click();
    URL.revokeObjectURL(link.href);
  }

  /** Make an agent from a file saved earlier with Export. */
  async importAgent(file: File): Promise<void> {
    let document: unknown;
    try {
      document = JSON.parse(await file.text());
    } catch {
      this.raise("That file is not an agent saved from Catervas.", "import");
      return;
    }
    const agent = await this.attempt(() => call<AgentView>("POST", "/api/agents/import", document));
    if (agent) await this.selectAgent(agent.id);
  }

  /** The harness's own instructions and settings files for an agent, with their text. */
  async harnessFiles(agentId: string): Promise<HarnessFileView[]> {
    return (await this.attempt(() => call<HarnessFileView[]>("GET", `/api/agents/${agentId}/files`))) ?? [];
  }

  /** Save one of those files. Gives back all of them as they now are, or nothing if it failed. */
  /** The services that the agent connected with its own program. */
  async services(agentId: string): Promise<{ name: string; at: string | null }[]> {
    return (await this.attempt(() => call<{ name: string; at: string | null }[]>("GET", `/api/agents/${agentId}/services`))) ?? [];
  }

  /** What the person allowed for good with "always allow", which its program keeps. */
  async allowedForGood(agentId: string): Promise<string[]> {
    return (await this.attempt(() => call<string[]>("GET", `/api/agents/${agentId}/allowed`))) ?? [];
  }

  /** Make the agent ask again about one of them. Undefined when that failed, and the page says why. */
  askAgainFor(agentId: string, rule: string): Promise<string[] | undefined> {
    return this.attempt(() => call<string[]>("POST", `/api/agents/${agentId}/allowed/remove`, { rule }));
  }

  saveHarnessFile(
    agentId: string,
    fileId: string,
    content: string,
  ): Promise<HarnessFileView[] | undefined> {
    return this.attempt(() =>
      call<HarnessFileView[]>("PUT", `/api/agents/${agentId}/files/${fileId}`, { content }),
    );
  }

  /** What an agent is using of the machine right now, where that can be told. */
  async usage(agentId: string): Promise<AgentUsage | null> {
    try {
      return (await call<{ usage: AgentUsage | null }>("GET", `/api/agents/${agentId}/usage`)).usage;
    } catch {
      return null;
    }
  }

  /** An agent's own Slack app: whether it is connected, and to whom. */
  async slackStatus(agentId: string): Promise<SlackStatus | undefined> {
    try {
      return await call<SlackStatus>("GET", `/api/agents/${agentId}/slack`);
    } catch {
      return undefined;
    }
  }

  /** Connect an agent's own Slack app. Undefined when Slack refused, with the reason shown. */
  async connectSlack(agentId: string, appToken: string, botToken: string): Promise<SlackStatus | undefined> {
    return this.attempt(() => call<SlackStatus>("PUT", `/api/agents/${agentId}/slack`, { appToken, botToken }));
  }

  /** A new pairing code for an agent's Slack app. The last one no longer works. */
  async newSlackCode(agentId: string): Promise<SlackStatus | undefined> {
    return this.attempt(() => call<SlackStatus>("POST", `/api/agents/${agentId}/slack/code`));
  }

  /** The other programs on this computer that may write to an agent. */
  async chatKeys(agentId: string): Promise<ChatKeyView[] | undefined> {
    try {
      return await call<ChatKeyView[]>("GET", `/api/agents/${agentId}/chat-keys`);
    } catch {
      return undefined;
    }
  }

  async removeChatKey(agentId: string, keyId: string): Promise<ChatKeyView[] | undefined> {
    return this.attempt(async () => {
      await call("DELETE", `/api/agents/${agentId}/chat-keys/${keyId}`);
      return call<ChatKeyView[]>("GET", `/api/agents/${agentId}/chat-keys`);
    });
  }

  async disconnectSlack(agentId: string): Promise<SlackStatus | undefined> {
    return this.attempt(() => call<SlackStatus>("DELETE", `/api/agents/${agentId}/slack`));
  }

  async refreshDiscord(): Promise<void> {
    try {
      this.set({ discord: await call<DiscordStatus>("GET", "/api/discord") });
    } catch {
      // The next look will try again.
    }
  }

  /** Connect the owner's Discord bot. True when Discord accepted it. */
  async connectDiscord(token: string): Promise<boolean> {
    const discord = await this.attempt(() => call<DiscordStatus>("PUT", "/api/discord", { token }));
    if (discord) this.set({ discord });
    return discord !== undefined;
  }

  /** The person says that the Discord account which owns the server is theirs, so that the bot obeys it. */
  async confirmDiscordOwner(ownerId: string): Promise<void> {
    const discord = await this.attempt(() => call<DiscordStatus>("POST", "/api/discord/owner", { ownerId }));
    if (discord) this.set({ discord });
    else await this.refreshDiscord();
  }

  async disconnectDiscord(): Promise<void> {
    const discord = await this.attempt(() => call<DiscordStatus>("DELETE", "/api/discord"));
    if (discord) this.set({ discord });
  }

  /**
   * Change the first-use answer or the person's own words for it, hide or show
   * the checklist, or record steps seen done. The words are kept by Catervas on
   * this computer only.
   */
  async changeFirstUse(change: {
    use?: FirstUseChoice | null;
    words?: string | null;
    asked?: boolean;
    hidden?: boolean;
    ticked?: string[];
  }, options: { keepAsking?: boolean } = {}): Promise<void> {
    const firstUse = await this.attempt(() => call<FirstUseView>("PUT", "/api/first-use", change));
    // Answering closes the question, except on the start page, which stays open for its GitHub part.
    if (firstUse) this.set({ firstUse, ...(change.asked !== undefined && !options.keepAsking && { askingFirstUse: false }) });
  }

  /** Show the first-use question again, or stop showing it without an answer. */
  askFirstUse(asking: boolean, overAgent = false): void {
    this.set({ askingFirstUse: asking, agentUnderStart: asking && overAgent });
  }

  /** Save the owner's choice of speech service. True when it was accepted. */
  async saveVoice(input: {
    service: VoiceStatus["services"][number]["id"];
    url?: string;
    model?: string;
    language?: string;
    vocabulary?: string;
    key?: string | null;
  }): Promise<{ reachable: boolean } | null> {
    const voice = await this.attempt(() => call<VoiceStatus>("PUT", "/api/voice", input));
    if (!voice) return null;
    const { reachable = true, ...status } = voice;
    this.set({ voice: status });
    return { reachable };
  }

  async forgetVoice(): Promise<void> {
    const voice = await this.attempt(() => call<VoiceStatus>("DELETE", "/api/voice"));
    if (voice) this.set({ voice });
  }

  /**
   * Turn a recording into text. The failure comes back in words, for the
   * message box to show beside itself, not as a notice at the top of the page.
   */
  async transcribe(recording: Blob): Promise<{ text: string } | { error: string }> {
    try {
      const response = await request("/api/voice/transcribe", {
        method: "POST",
        headers: { "content-type": recording.type || "audio/webm" },
        body: recording,
      });
      const data = (await response.json().catch(() => ({}))) as { text?: string; error?: string };
      if (response.status === 401) this.set({ phase: "signed-out" });
      if (!response.ok) return { error: data.error ?? "The recording could not be turned into text." };
      return { text: data.text ?? "" };
    } catch {
      return { error: await whyNotReceived("recording") };
    }
  }

  showPage(page: State["page"]): void {
    this.set({ page, settingsPanel: null });
  }

  /** Open the Agents place: every agent of the workspace on screen, with none of them opened. */
  showAgentsList(): void {
    this.set({ page: "agents", selectedAgentId: null, settingsPanel: null });
  }

  /** Open the Settings page for the whole of Catervas, on one of its sections. */
  showGlobalSettings(section?: GlobalSection): void {
    this.set({ page: "settings", settingsPanel: null, ...(section && { globalSection: section }) });
  }

  /** Change which section of the Settings page for the whole of Catervas is shown. */
  setGlobalSection(section: GlobalSection): void {
    this.set({ globalSection: section });
  }

  /**
   * Fetch something a page shows by itself, keeping a failure on that page
   * rather than in the notice at the top, which is for things the person did.
   */
  private async fetchForPage<T>(route: string): Promise<T | { error: string }> {
    try {
      return await call<T>("GET", route);
    } catch (error) {
      if (isSignedOut(error)) this.set({ phase: "signed-out" });
      return { error: (error as Error).message };
    }
  }

  /** Whether Catervas starts when the person signs in to this computer. */
  autostart(): Promise<AutostartView> {
    return call<AutostartView>("GET", "/api/autostart");
  }

  setAutostart(on: boolean): Promise<AutostartView> {
    return call<AutostartView>("PUT", "/api/autostart", { on });
  }

  /** Catervas's own look over this computer: what works and what needs attention. */
  setupCheck(): Promise<Finding[] | { error: string }> {
    return this.fetchForPage<Finding[]>("/api/doctor");
  }

  /** The backups kept on this computer, newest first. */
  backups(): Promise<BackupInfo[] | { error: string }> {
    return this.fetchForPage<BackupInfo[]>("/api/backups");
  }

  /** Start a backup, or join the one that is made already. It is safe while agents are running. */
  makeBackup(): Promise<BackupState | undefined> {
    return this.attempt(() => call<BackupState>("POST", "/api/backups"));
  }

  /** How far the backup is, or how the last one since Catervas started ended. */
  backupProgress(): Promise<BackupState | { error: string }> {
    return this.fetchForPage<BackupState>("/api/backups/progress");
  }

  /** How much room Catervas takes on this computer, and what of it is old. */
  storage(): Promise<StorageView | { error: string }> {
    return this.fetchForPage<StorageView>("/api/storage");
  }

  measureStorage(): Promise<StorageView | undefined> {
    return this.attempt(() => call<StorageView>("POST", "/api/storage/measure"));
  }

  /** How many tokens the threads of a workspace or an agent drew in a period, and on what. */
  tokenUsage({ days, group, agent }: { days: UsageDays; group: string; agent: string }): Promise<UsageView | { error: string }> {
    const query = new URLSearchParams({ days: String(days), ...(group && { group }), ...(agent && { agent }) });
    return this.fetchForPage<UsageView>(`/api/usage?${query}`);
  }

  /** Read what is new in the session records. The answer comes before the reading ends. */
  measureUsage(): Promise<void> {
    return call<void>("POST", "/api/usage/measure").catch(() => undefined);
  }

  threadUsage(agentId: string, sessionId: string, days: UsageDays): Promise<UsageThreadView | { error: string }> {
    return this.fetchForPage<UsageThreadView>(`/api/agents/${agentId}/sessions/${sessionId}/usage?days=${days}`);
  }

  /** Delete what is older than so many days, of these kinds. It is gone for good. */
  deleteOldData(days: OldDays, kinds: OldKind[]): Promise<StorageView | undefined> {
    return this.attempt(() => call<StorageView>("POST", "/api/storage/clean", { days, kinds }));
  }

  /** Conversations were deleted together, so each list that this page read is read again. */
  readConversationsAgain(): void {
    for (const agentId of Object.keys(this.state.sessions)) void this.loadSessions(agentId);
    for (const groupId of Object.keys(this.state.threads)) void this.loadThreads(groupId, true);
  }

  /** Stop the backup that is made now. */
  stopBackup(): Promise<BackupState | undefined> {
    return this.attempt(() => call<BackupState>("DELETE", "/api/backups/progress"));
  }

  /**
   * For the dashboards: fetch agents' conversations, in the background. A failure here shows no message, because
   * the dashboard simply shows less, and nothing the person opened changes: an agent's open conversation stays as it
   * was. Conversations are fetched again each time a dashboard opens, because one can begin away from the
   * dashboard, from Discord or Slack.
   */
  async peek(agentIds: string[]): Promise<void> {
    await Promise.all(agentIds.map(agentId => this.loadSessions(agentId, true)));
  }

  /**
   * Put another workspace on screen, from the switcher, and open its Home. For the agents in no workspace, the
   * first of them opens, or Home when there are none.
   */
  openSpace(space: string): void {
    if (space === LOOSE_SPACE) {
      const loose = this.state.agents.filter((agent) => !this.state.groups.some((group) => group.members.includes(agent.id)));
      this.set({ space });
      if (loose[0]) void this.selectAgent(loose[0].id);
      else this.showPage("home");
      return;
    }
    this.showGroup(space, "overview");
  }

  /**
   * Open a workspace's page (a group, in the code), on one workspace if it is named, and on its overview. The tab
   * "design-system" shows the design system named with it, at a section and an item where they are given; without one
   * it is the Artifacts place.
   */
  showGroup(groupId: string | null, tab: WorkspaceTab = "overview", designSystem: string | null = null, at: { section: DesignSection; item: string | null } = { section: "overview", item: null }): void {
    const system = tab === "design-system" ? designSystem : null;
    const shown: WorkspaceTab = tab === "design-system" && system === null ? "artifacts" : tab;
    this.set({ page: "groups", settingsPanel: null, workspaceTab: shown, openJobId: null, openDesignSystem: system, designSection: at.section, designItem: at.item, ...(groupId !== null && { selectedGroupId: groupId }) });
  }

  /**
   * The pages of a workspace whose name or text holds the words, best first, each with the line that holds them, for
   * the command bar.
   */
  async searchPageText(groupId: string, words: string): Promise<PageTextHit[]> {
    try {
      const answer = await call<{ pages: PageTextHit[] }>("GET", `/api/groups/${groupId}/pages/search?${new URLSearchParams({ words: words.slice(0, 200) })}`);
      return answer.pages;
    } catch {
      return [];
    }
  }

  /** Show another tab of the workspace page that is open. */
  setWorkspaceTab(tab: WorkspaceTab): void {
    this.set({ workspaceTab: tab === "design-system" ? "artifacts" : tab, openJobId: null, openDesignSystem: null });
  }

  /**
   * Show a section of the open design system, and with `item` one item of it. Each is a place of its own, so Back
   * returns to the section before, and the address opens the same section or item again.
   */
  showDesignPlace(section: DesignSection, item: string | null = null, byItself = false): void {
    if (this.state.designSection === section && this.state.designItem === item) return;
    const change = { designSection: section, designItem: item };
    if (byItself) this.byItselfDo(() => this.set(change));
    else this.set(change);
  }

  /**
   * Leave the open design system for the Artifacts place, on its chip "Design systems". With `replace`, as after a
   * delete or a link to a design system that is gone, the address is replaced instead of adding a step, so that Back
   * never returns to a design system that is no longer there.
   */
  leaveDesignSystem(replace: boolean): void {
    if (this.state.openDesignSystem === null) return;
    setArtifactKind("design_system");
    const change: Partial<State> = { workspaceTab: "artifacts", openDesignSystem: null };
    if (replace) this.byItselfDo(() => this.set(change));
    else this.set(change);
  }

  /** Open one design system of a workspace, from anywhere, as a search result or its row in the sidebar does. */
  showDesignSystem(groupId: string, systemId: string): void {
    this.showGroup(groupId, "design-system", systemId);
  }

  /** Return from a sheet to its list. A direct visit without a list starts on All. */
  showArtifacts(groupId: string): void {
    const previous = this.sheetReturn?.groupId === groupId ? this.sheetReturn : undefined;
    setArtifactKind(previous?.kind ?? "all");
    this.showGroup(groupId, "artifacts");
  }

  /* ---------- The optional Catervas account ---------- */

  /**
   * Read this copy's account. A linked copy also asks the account service, so that Settings learns when the person
   * removed this computer on their account page. A copy with no account asks only this computer.
   */
  async loadAccount(): Promise<void> {
    if (await this.readAccount()) await this.refreshAccount();
  }

  /** Read the account from this computer alone. Says whether it is linked. */
  private async readAccount(): Promise<boolean> {
    const view = await call<AccountView>("GET", "/api/account").catch(() => null);
    if (view) this.set({ account: view });
    return view?.linked === true;
  }

  /** Ask the account service, which can take long when catervas.com does not answer. */
  private async refreshAccount(): Promise<void> {
    const fresh = await call<AccountView>("POST", "/api/account/refresh").catch(() => null);
    if (fresh) this.set({ account: fresh });
  }

  /**
   * Sign in to a Catervas account: the account service's page opens in a new tab, and the person confirms the link
   * there. The tab is opened at once, while the press still counts as the person's.
   */
  async signInAccount(replace = false): Promise<boolean> {
    const tab = newSignInTab();
    const started = await this.attempt(() => call<{ url: string }>("POST", "/api/account/sign-in", replace ? { replace } : undefined), "signInAccount");
    if (!started) {
      tab?.close();
      return false;
    }
    showSignInPage(tab, started.url);
    this.watchAccountLink();
    return true;
  }

  /** The look at this computer while a sign-in is under way, or null. */
  private accountWatch: ReturnType<typeof setInterval> | null = null;

  /**
   * While the person confirms the link in the other tab, look at this computer every 2 seconds, for at most half
   * an hour, because making an account can take a while, and stop as soon as it is linked. A browser does not always say when the person comes back to this tab,
   * for example when the sign-in opened in a window of its own. Each look asks only this computer.
   */
  private watchAccountLink(): void {
    if (this.accountWatch) clearInterval(this.accountWatch);
    const until = Date.now() + 30 * 60_000;
    this.accountWatch = setInterval(() => {
      if (Date.now() >= until) return this.stopAccountWatch();
      void call<AccountView>("GET", "/api/account")
        .then(async (view) => {
          this.set({ account: view });
          if (view.remote) return this.stopAccountWatch();
          if (!view.linked) return;
          this.stopAccountWatch();
          comeBackToApp();
          await this.loadAccount();
        })
        .catch(() => undefined);
    }, 2_000);
  }

  private stopAccountWatch(): void {
    if (this.accountWatch) clearInterval(this.accountWatch);
    this.accountWatch = null;
  }

  async skipWelcome(): Promise<void> {
    this.stopAccountWatch();
    const account = await this.attempt(() => call<AccountView>("POST", "/api/account/skip"));
    if (account) this.set({ account });
  }

  /** Sign out of the Catervas account on this computer. */
  async signOutAccount(): Promise<void> {
    const view = await this.attempt(() => call<AccountView>("POST", "/api/account/sign-out"), "signOutAccount");
    if (view) this.set({ account: view });
  }

  /* ---------- Phones and browsers that reach this computer ---------- */

  /** Read the phones from this computer alone. A daemon from before phones has no such address, and shows none. */
  async loadPhones(): Promise<void> {
    const view = await call<PhonesView>("GET", "/api/phones").catch(() => null);
    if (view) this.set({ phones: view });
  }

  async choosePhones(choice: { on?: boolean; askFirst?: boolean; browsers?: boolean }): Promise<void> {
    const view = await this.attempt(() => call<PhonesView>("PUT", "/api/phones", choice), "choosePhones");
    if (view) this.set({ phones: view });
  }

  /** The person says yes to a phone or a browser that waits. */
  async allowPhone(id: string): Promise<void> {
    const view = await this.attempt(() => call<PhonesView>("POST", `/api/phones/${id}/allow`), "allowPhone");
    if (view) this.set({ phones: view });
  }

  /** Ask for a code to add a phone with. An earlier code stops working. */
  async beginPhonePairing(): Promise<{ text: string; until: number } | null> {
    const begun = await this.attempt(() => call<{ text: string; until: number }>("POST", "/api/phones/pairing"), "beginPhonePairing");
    if (begun) await this.loadPhones();
    return begun ?? null;
  }

  async endPhonePairing(): Promise<void> {
    const view = await call<PhonesView>("DELETE", "/api/phones/pairing").catch(() => null);
    if (view) this.set({ phones: view });
  }

  async removePhone(id: string): Promise<void> {
    const view = await this.attempt(() => call<PhonesView>("DELETE", `/api/phones/${id}`), "removePhone");
    if (view) this.set({ phones: view });
  }

  /* ---------- The person's own app with GitHub ---------- */

  /** Called when the steps for registering an app are closed: true once it was saved. */
  private appSetupDone: ((saved: boolean) => void) | null = null;

  /** Read when a screen needs it, and not when the dashboard opens, because Catervas then asks catervas.com what it offers. */
  async loadOwnApps(): Promise<void> {
    const apps = await call<OwnAppView[]>("GET", "/api/own-apps").catch(() => null);
    if (apps) this.set({ ownApps: apps });
  }

  /**
   * Read whether a newer release of Catervas exists. Only the owner of the computer may read it, and a refusal
   * or a failure leaves the dashboard without the notice.
   */
  async loadUpdate(): Promise<void> {
    const update = await call<UpdateNews>("GET", "/api/update").catch(() => null);
    if (update) this.takeUpdate(update);
  }

  private takeUpdate(update: UpdateNews): void {
    const runs = updateRuns(update);
    const updateFirst = this.state.updateFirst ?? update.current;
    const pressed = this.state.updatePressedAt !== null;
    this.set({ update, updateFirst, ...(!runs && { updatePressedAt: null }) });
    if (runs) return this.followUpdate();
    // Catervas answers again, so the live connection does not wait for its next try.
    this.connectNow();
    // The page of the old version goes, but never while the person types. The line then offers the reload instead.
    if (pressed && update.current !== updateFirst && !typesNow()) window.location.reload();
  }

  private updateTimer: ReturnType<typeof setTimeout> | null = null;

  /** Ask how far the update is until it ended. While it has Catervas stopped nothing answers, which is no reason to stop. */
  private followUpdate(): void {
    if (this.updateTimer) return;
    this.updateTimer = setTimeout(async () => {
      const update = await call<UpdateNews>("GET", "/api/update").catch(() => null);
      this.updateTimer = null;
      if (update) this.takeUpdate(update);
      else {
        // Drawn again, so that the line can say when it takes longer than usual.
        this.set({ update: this.state.update && { ...this.state.update } });
        this.followUpdate();
      }
    }, 2_000);
  }

  /** The Update button: Catervas installs the newest release, and comes back by itself. */
  async installUpdate(): Promise<void> {
    if (this.state.updatePressedAt !== null) return;
    this.set({ updatePressedAt: Date.now() });
    const update = await this.attempt(() => call<UpdateNews>("POST", "/api/update"), "update");
    if (update) this.takeUpdate(update);
    else this.set({ updatePressedAt: null });
  }

  /** Read the apps again, waiting at most two seconds. */
  private async ownAppsAgain(): Promise<void> {
    await Promise.race([this.loadOwnApps(), new Promise((settle) => setTimeout(settle, 2000))]);
  }

  /** True when the person must register an app with this service before signing in to it. */
  needsApp(provider: AppProvider): boolean {
    return needsOwnApp(this.state.ownApps, provider);
  }

  /** Show the numbered steps for registering an app with a service. It settles once the app is saved, or the person closed them. */
  setUpApp(provider: AppProvider, signsIn = true): Promise<boolean> {
    this.appSetupDone?.(false);
    this.set({ appSetup: { provider, signsIn } });
    return new Promise((settle) => {
      this.appSetupDone = settle;
    });
  }

  /** Close the steps for registering an app, saying how they ended. */
  finishAppSetup(saved: boolean): void {
    const done = this.appSetupDone;
    this.appSetupDone = null;
    this.set({ appSetup: null });
    done?.(saved);
  }

  /** Keep an app the person registered. Answers with the reason when Catervas refuses it. */
  async saveOwnApp(provider: AppProvider, clientId: string): Promise<{ error?: string }> {
    try {
      const saved = await call<OwnAppView>("PUT", `/api/own-apps/${provider}`, { clientId });
      this.set({ ownApps: (this.state.ownApps ?? []).map((app) => (app.provider === provider ? saved : app)) });
      if (provider === "github") this.set({ github: { ...this.state.github, available: true } });
      return {};
    } catch (error) {
      if (isSignedOut(error)) this.set({ phase: "signed-out" });
      return { error: (error as Error).message };
    }
  }

  /** Forget an app the person registered. */
  async removeOwnApp(provider: AppProvider): Promise<void> {
    const removed = await this.attempt(() => call("DELETE", `/api/own-apps/${provider}`), "removeOwnApp");
    if (removed !== undefined) await this.loadOwnApps();
  }

  /** Read an agent's own Model center (owner, 20 December 2026). */
  async loadModelCenter(agentId: string): Promise<boolean> {
    const view = await call<ModelCenterView>("GET", `/api/agents/${agentId}/model-center`).catch(() => null);
    if (view) this.keepModelCenter(agentId, view);
    return view !== null;
  }

  private keepModelCenter(agentId: string, view: ModelCenterView): void {
    this.set({ modelCenters: { ...this.state.modelCenters, [agentId]: view } });
  }

  /* ---------- The connectors of the person's own Claude account (the tab Claude Connectors) ---------- */

  async loadClaudeConnectors(agentId: string): Promise<ClaudeConnectorsView | null> {
    const view = await call<ClaudeConnectorsView>("GET", `/api/agents/${agentId}/claude-connectors`).catch(() => null);
    if (view) this.keepClaudeConnectors(agentId, view);
    return view;
  }

  private keepClaudeConnectors(agentId: string, view: ClaudeConnectorsView): void {
    // The person approved in the browser a moment ago.
    if (this.state.claudeConnectors[agentId]?.account === null && view.account !== null) comeBackToApp();
    this.set({ claudeConnectors: { ...this.state.claudeConnectors, [agentId]: view } });
  }

  private async changeClaude(agentId: string, method: string, what: string, body?: unknown): Promise<ClaudeConnectorsView | undefined> {
    const view = await this.attempt(() => call<ClaudeConnectorsView>(method, `/api/agents/${agentId}/claude-connectors/${what}`, body), `claude:${what}`);
    if (view) this.keepClaudeConnectors(agentId, view);
    return view;
  }

  /** Sign an agent in to Claude: Claude Code gives Anthropic's page, which opens in the tab that the press made. */
  async signInClaude(agentId: string): Promise<void> {
    const tab = newSignInTab();
    // Every screen that offers the sign-in shows its state from here on.
    if (!this.state.claudeConnectors[agentId]) void this.loadClaudeConnectors(agentId);
    const view = await this.changeClaude(agentId, "POST", "sign-in", {});
    const page = view?.signingIn?.page;
    // Without a page yet, or with tabs blocked, the tab Claude Connectors shows a link to it.
    if (page && (tab || inDesktopApp())) showSignInPage(tab, checkedSignInPage(page));
    else tab?.close();
  }

  /**
   * The same sign-in for the start page, which opens the page itself and waits until the person is done. Gives null
   * when the agent has the account, else the reason.
   */
  async waitForClaude(agentId: string): Promise<string | null> {
    let view: ClaudeConnectorsView;
    try {
      view = await call<ClaudeConnectorsView>("GET", `/api/agents/${agentId}/claude-connectors`);
      if (view.account === null) view = await call<ClaudeConnectorsView>("POST", `/api/agents/${agentId}/claude-connectors/sign-in`, {});
    } catch (error) {
      if (isSignedOut(error)) this.set({ phase: "signed-out" });
      return (error as Error).message;
    }
    this.keepClaudeConnectors(agentId, view);
    if (claudeOutcome(view) !== undefined) return claudeOutcome(view)!;
    return new Promise((resolve) => {
      // Each change arrives through the live connection. Reading it again covers a connection that is down for a moment.
      const reading = setInterval(() => void this.loadClaudeConnectors(agentId), 1500);
      const stop = this.subscribe(() => {
        const now = this.state.claudeConnectors[agentId];
        const outcome = now && claudeOutcome(now);
        if (outcome === undefined) return;
        clearInterval(reading);
        stop();
        resolve(outcome);
      });
    });
  }

  async sendClaudeCode(agentId: string, code: string): Promise<boolean> {
    return (await this.changeClaude(agentId, "POST", "code", { code })) !== undefined;
  }

  async cancelClaudeSignIn(agentId: string): Promise<void> {
    await this.changeClaude(agentId, "DELETE", "sign-in");
  }

  async signOutClaude(agentId: string): Promise<void> {
    await this.changeClaude(agentId, "DELETE", "account");
  }

  async refreshClaude(agentId: string): Promise<void> {
    await this.changeClaude(agentId, "POST", "refresh", {});
  }

  /** The person goes to claude.ai to choose connectors for this agent. */
  async chooseClaude(agentId: string): Promise<void> {
    await this.changeClaude(agentId, "POST", "choose", {});
  }

  async allowClaude(agentId: string, ids: string[], on: boolean): Promise<void> {
    for (const id of ids) await this.changeClaude(agentId, "PUT", "allowed", { id, on });
  }

  /** Take a connector off an agent's list, or put it back. Answers whether that worked. */
  async removeClaude(agentId: string, id: string, removed: boolean): Promise<boolean> {
    return (await this.changeClaude(agentId, "PUT", "removed", { id, removed })) !== undefined;
  }

  /* ---------- The connectors and skills of the person's own ChatGPT account (the tab ChatGPT Connectors) ---------- */

  async loadChatGptConnectors(agentId: string): Promise<void> {
    const view = await call<ChatGptConnectorsView>("GET", `/api/agents/${agentId}/chatgpt-connectors`).catch(() => null);
    if (view) this.keepChatGptConnectors(agentId, view);
  }

  private keepChatGptConnectors(agentId: string, view: ChatGptConnectorsView): void {
    this.set({ chatgptConnectors: { ...this.state.chatgptConnectors, [agentId]: view } });
  }

  private async changeChatGpt(agentId: string, method: string, what: string, body: unknown = {}): Promise<void> {
    const view = await this.attempt(() => call<ChatGptConnectorsView>(method, `/api/agents/${agentId}/chatgpt-connectors/${what}`, body), `chatgpt:${what}`);
    if (view) this.keepChatGptConnectors(agentId, view);
  }

  async refreshChatGpt(agentId: string): Promise<void> {
    await this.changeChatGpt(agentId, "POST", "refresh");
  }

  /** The person goes to chatgpt.com to add connectors and plugins for this agent. */
  async chooseChatGpt(agentId: string): Promise<void> {
    await this.changeChatGpt(agentId, "POST", "choose");
  }

  async allowChatGpt(agentId: string, ids: string[], on: boolean): Promise<void> {
    for (const id of ids) await this.changeChatGpt(agentId, "PUT", "allowed", { id, on });
  }

  /** Open the Model center in the workspace's Settings on this agent's tab. */
  openModelCenter(groupId: string, agentId: string): void {
    this.set({ modelCenterAgents: { ...this.state.modelCenterAgents, [groupId]: agentId } });
    this.showGroup(groupId, "settings");
  }

  /** Choose the agent whose Model center the workspace's Settings show. */
  chooseModelCenterAgent(groupId: string, agentId: string): void {
    this.set({ modelCenterAgents: { ...this.state.modelCenterAgents, [groupId]: agentId } });
  }

  /** A change to a Model center: the answer is the Model center as it is now. Problems show as for any change. */
  private async changeModelCenter(agentId: string, action: () => Promise<ModelCenterView>, from: string): Promise<boolean> {
    const view = await this.attempt(action, from);
    if (view) this.keepModelCenter(agentId, view);
    return view !== undefined;
  }

  /** Save a pasted key. The answer is null when it was saved, or Catervas's reason for refusing it, shown beside the box. */
  async addModelKey(agentId: string, key: string, kind?: ModelSourceKind): Promise<string | null> {
    try {
      this.keepModelCenter(agentId, await call<ModelCenterView>("POST", `/api/agents/${agentId}/model-center/keys`, { key, ...(kind && { kind }) }));
      return null;
    } catch (error) {
      if (isSignedOut(error)) this.set({ phase: "signed-out" });
      return (error as Error).message;
    }
  }

  /** Add a ChatGPT plan from the Model center. The page to open shows there while the person signs in. */
  async addChatGptPlan(agentId: string, way: "browser" | "code" = "browser"): Promise<void> {
    const refused = await this.signInChatGpt(agentId, way);
    // The person stopped it themselves, so there is nothing to tell.
    if (refused && refused !== SIGN_IN_STOPPED) this.raise(refused, "addChatGptPlan");
  }

  /**
   * Sign in to the person's ChatGPT plan for an agent, and wait until they finish in the browser. The page to open
   * arrives in the agent's Model center meanwhile. Gives null when the plan is there, else the reason.
   */
  async signInChatGpt(agentId: string, way: "browser" | "code" = "browser"): Promise<string | null> {
    // The page comes through the live connection. Reading it again covers a connection that is down for a moment.
    const reading = setInterval(() => void this.loadModelCenter(agentId), 1500);
    try {
      this.keepModelCenter(agentId, await call<ModelCenterView>("POST", `/api/agents/${agentId}/model-center/chatgpt`, { way }));
      comeBackToApp();
      return null;
    } catch (error) {
      if (isSignedOut(error)) this.set({ phase: "signed-out" });
      return (error as Error).message;
    } finally {
      clearInterval(reading);
    }
  }

  /** Stop a sign-in that the person no longer wants. */
  async stopPlanSignIn(agentId: string): Promise<void> {
    await call("POST", `/api/agents/${agentId}/model-center/sign-in/stop`).catch(() => undefined);
  }

  /** Which agent programs the person is signed in to on this computer. Nothing when it cannot be read. */
  signedInPrograms(): Promise<Record<string, boolean>> {
    return call<Record<string, boolean>>("GET", "/api/harnesses/signed-in").catch(() => ({}));
  }

  renameModelSource(agentId: string, sourceId: string, label: string): Promise<boolean> {
    return this.changeModelCenter(agentId, () => call<ModelCenterView>("PATCH", `/api/agents/${agentId}/model-center/sources/${sourceId}`, { label }), "renameModelSource");
  }

  tryModelSourceAgain(agentId: string, sourceId: string): Promise<boolean> {
    return this.changeModelCenter(agentId, () => call<ModelCenterView>("PATCH", `/api/agents/${agentId}/model-center/sources/${sourceId}`, { tryAgain: true }), "tryModelSourceAgain");
  }

  /** Test a source against its maker: signs in, calls a tool. The answer is kept with the source. */
  testModelSource(agentId: string, sourceId: string): Promise<boolean> {
    return this.changeModelCenter(agentId, () => call<ModelCenterView>("POST", `/api/agents/${agentId}/model-center/sources/${sourceId}/test`), "testModelSource");
  }

  removeModelSource(agentId: string, sourceId: string): Promise<boolean> {
    return this.changeModelCenter(agentId, () => call<ModelCenterView>("DELETE", `/api/agents/${agentId}/model-center/sources/${sourceId}`), "removeModelSource");
  }

  setModelOrder(agentId: string, order: string[]): Promise<boolean> {
    // Shown at once, so that a move does not wait for the answer.
    const held = this.state.modelCenters[agentId];
    if (held) this.keepModelCenter(agentId, { ...held, order });
    return this.changeModelCenter(agentId, () => call<ModelCenterView>("PUT", `/api/agents/${agentId}/model-center/order`, { order }), "setModelOrder");
  }

  setContinueAfterLimit(agentId: string, continueAfterLimit: boolean): Promise<boolean> {
    return this.changeModelCenter(agentId, () => call<ModelCenterView>("PUT", `/api/agents/${agentId}/model-center/continue-after-limit`, { continueAfterLimit }), "setContinueAfterLimit");
  }

  setModelAtLimit(agentId: string, atLimit: ModelAtLimit): Promise<boolean> {
    const held = this.state.modelCenters[agentId];
    if (held) this.keepModelCenter(agentId, { ...held, atLimit });
    return this.changeModelCenter(agentId, () => call<ModelCenterView>("PUT", `/api/agents/${agentId}/model-center/at-limit`, { atLimit }), "setModelAtLimit");
  }

  private threadTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private threadReads = new Map<string, number>();

  /**
   * Read every thread of a workspace's agents, with their requests and states. `quiet` is for a read nobody asked for,
   * after a change elsewhere: a failure then shows no problem and leaves the threads as they were. An answer that a
   * later read overtook is not kept.
   */
  async loadThreads(groupId: string, quiet = false): Promise<void> {
    const asked = (this.threadReads.get(groupId) ?? 0) + 1;
    this.threadReads.set(groupId, asked);
    const ended = this.threadNews.read(groupId);
    const read = () => callForNews<{ threads: WorkspaceThread[] }>("GET", `/api/groups/${groupId}/threads`);
    void this.loadNotices(groupId);
    const answer = quiet ? await read().catch(() => undefined) : await this.attempt(read, "loadThreads");
    const kept = answer !== undefined && this.threadReads.get(groupId) === asked;
    const { news, again } = ended(kept, answer?.at ?? null);
    if (!kept) return;
    const threads = news.reduce(joinThread, answer.value.threads);
    this.set({ threads: { ...this.state.threads, [groupId]: threads } });
    this.threadSign({ kind: "threads", groupId, threads });
    if (again) this.threadsSoon(groupId);
  }

  private readonly threadSigns = new Set<(sign: ThreadSign) => void>();

  /** Hear of the threads of every workspace as their news comes, also of those whose list is not read. */
  watchThreads(listener: (sign: ThreadSign) => void): () => void {
    this.threadSigns.add(listener);
    return () => this.threadSigns.delete(listener);
  }

  private threadSign(sign: ThreadSign): void {
    for (const listener of this.threadSigns) listener(sign);
  }

  /** The threads of a workspace, read without keeping them. Null when they cannot be read. */
  async peekThreads(groupId: string): Promise<WorkspaceThread[] | null> {
    const answer = await call<{ threads: WorkspaceThread[] }>("GET", `/api/groups/${groupId}/threads`).catch(() => null);
    return answer?.threads ?? null;
  }

  private readonly threadNews = new ListNews<WorkspaceThread>();
  private readonly sessionNews = new ListNews<SessionView>();

  private cutNews(): void {
    this.threadNews.cut();
    this.sessionNews.cut();
  }

  /** The news of a thread, with the thread as both lists hold it. It is joined into each list that is whole. */
  private threadChanged(message: { groupId: string; agentId: string; sessionId: string; at: number; thread: WorkspaceThread | null; session: SessionView | null }): void {
    const { groupId, agentId, sessionId: id, at } = message;
    const thread = { id, at, row: message.thread };
    if (message.thread) this.threadSign({ kind: "threads", groupId, threads: [message.thread] });
    const joins = this.threadNews.take(groupId, thread);
    if (joins) this.set({ threads: { ...this.state.threads, [groupId]: joinThread(this.state.threads[groupId] ?? [], thread) } });
    else if (joins === false) this.threadsSoon(groupId);
    const session = { id, at, row: message.session };
    const listed = this.sessionNews.take(agentId, session);
    const rows = this.state.sessions[agentId];
    if (!rows || listed === null) return;
    const joined = listed && joinSession(rows, session);
    if (joined) this.set({ sessions: { ...this.state.sessions, [agentId]: joined } });
    else this.reloadSessionsSoon(agentId);
  }

  /** The marks of an agent's threads in both lists. A list with another mark missed a change, and is read again. */
  private compareLists({ groupId, agentId, at, threads, sessions }: { groupId: string; agentId: string; at: number; threads: string; sessions: string }): void {
    const inGroup = this.state.threads[groupId];
    if (inGroup && this.threadNews.isStale(groupId, at, () => listMark(inGroup.filter((row) => row.agentId === agentId)) === threads)) this.threadsSoon(groupId);
    const own = this.state.sessions[agentId];
    if (own && this.sessionNews.isStale(agentId, at, () => listMark(own.filter((row) => !this.isLocal(row.id))) === sessions)) this.reloadSessionsSoon(agentId);
  }

  private noticeReads = new Map<string, number>();

  /** Read a workspace's notices from Catervas again, as when one came or went. */
  async loadNotices(groupId: string): Promise<void> {
    const read = (this.noticeReads.get(groupId) ?? 0) + 1;
    this.noticeReads.set(groupId, read);
    const answer = await call<{ notices: WorkspaceNotice[] }>("GET", `/api/groups/${groupId}/notices`).catch(() => undefined);
    if (answer && read === this.noticeReads.get(groupId)) this.set({ notices: { ...this.state.notices, [groupId]: answer.notices } });
  }

  /** The person dismisses a notice from Catervas. */
  async dismissNotice(groupId: string, noticeId: string): Promise<void> {
    await this.edit("dismiss:" + noticeId, state => ({
      notices: { ...state.notices, [groupId]: (state.notices[groupId] ?? []).filter(row => row.id !== noticeId) },
    }), () => call("POST", `/api/groups/${groupId}/notices/${encodeURIComponent(noticeId)}/dismiss`));
    void this.loadNotices(groupId);
  }

  /** Read a workspace's threads again about 300 ms from now, once, however many changes come before then; only for threads read already. */
  threadsSoon(groupId: string): void {
    if (!this.state.threads[groupId] || this.threadTimers.has(groupId)) return;
    this.threadTimers.set(
      groupId,
      setTimeout(() => {
        this.threadTimers.delete(groupId);
        void this.loadThreads(groupId, true);
      }, 300),
    );
  }

  /**
   * Close a request of a thread: the person no longer wants it. Only the person decides this. The threads of the
   * agent's workspace are read again at once, so that the request shows as closed without waiting for the live note.
   */
  async closeRequest(agentId: string, sessionId: string, requestId: string): Promise<void> {
    const route = `/api/agents/${encodeURIComponent(agentId)}/sessions/${encodeURIComponent(sessionId)}/requests/${encodeURIComponent(requestId)}/close`;
    await this.changeThread(agentId, sessionId, route, requestId);
  }

  /**
   * Settle a whole thread by hand, from Waiting on you: every open request settles, and the thread moves to Settled
   * until the person writes in it again. The threads of the agent's workspace are read again at once.
   */
  async settleThread(agentId: string, sessionId: string, quiet = false): Promise<void> {
    const route = `/api/agents/${encodeURIComponent(agentId)}/sessions/${encodeURIComponent(sessionId)}/settle`;
    await this.changeThread(agentId, sessionId, route, undefined, quiet ? { quiet } : undefined);
  }

  /** Let the agent continue a thread that a restart cut short. The threads are read again, also after a refusal. */
  async goOn(agentId: string, sessionId: string): Promise<void> {
    await this.attempt(() => call("POST", `/api/agents/${encodeURIComponent(agentId)}/sessions/${encodeURIComponent(sessionId)}/go-on`), "goOn");
    const group = this.state.agents.find((agent) => agent.id === agentId)?.group?.id;
    if (group) await this.loadThreads(group, true);
  }

  /** What a workspace's agents spent on model use this month and the months before. */
  loadMonthSpending(groupId: string): Promise<WorkspaceSpending | undefined> {
    return this.attempt(() => call<WorkspaceSpending>("GET", `/api/groups/${groupId}/spending-by-month`));
  }

  private async changeThread(agentId: string, sessionId: string, route: string, requestId?: string, body?: unknown): Promise<void> {
    const group = this.state.agents.find(agent => agent.id === agentId)?.group?.id;
    const now = Date.now();
    await this.edit("thread:" + sessionId, state => {
      if (!group || !state.threads[group]) return {};
      const threads = state.threads[group].map((thread): WorkspaceThread => {
        if (thread.sessionId !== sessionId) return thread;
        return {
          ...thread,
          ...(!requestId && { state: { settled: true as const }, settledByPersonAt: now }),
          requests: thread.requests.map(request => {
            if (requestId && request.id !== requestId) return request;
            if (request.state !== "open" && request.state !== "merge") return request;
            return { ...request, state: requestId ? "closed" : "settled", endedAt: now };
          }),
        };
      });
      return { threads: { ...state.threads, [group]: threads } };
    }, () => call("POST", route, body));
    if (group) void this.loadThreads(group, true);
  }

  /** A workspace's record of what its agents did, newest first; "before" reads the entries older than that one. */
  loadActivity(groupId: string, before: number | null = null): Promise<ActivityPage | undefined> {
    return this.attempt(() => call<ActivityPage>("GET", `/api/groups/${groupId}/activity${before !== null ? `?before=${before}` : ""}`));
  }

  /**
   * Open an agent's settings on one section. Since 19 December 2026 (owner) an agent's settings live in one place, its
   * Customize tab: the menu's Details and Settings, the state pill and every "open Settings" button open that tab, which
   * picks up the section asked for (and the delete question) from `settingsPanel` and then clears it.
   */
  openSettings(agentId: string, section: SettingsSection = "general", options: { confirmDelete?: boolean } = {}): void {
    this.set({ settingsPanel: { agentId, section, ...(options.confirmDelete && { confirmDelete: true }) } });
    void this.selectAgent(agentId, "customize");
  }

  closeSettings(): void {
    this.set({ settingsPanel: null });
  }

  /**
   * Open a page or sheet in its editor, and a design system on its own screen, so that every
   * link to an item opens the right screen for its kind.
   */
  showItem(groupId: string, itemId: string): void {
    const group = this.state.groups.find((each) => each.id === groupId);
    if (group && artifactsOf(group).some((each) => each.id === itemId && each.kind === "design_system")) return this.showDesignSystem(groupId, itemId);
    this.set({ page: "item", selectedItem: { groupId, itemId }, itemPlace: railPlaceOf(this.state), selectedGroupId: groupId, settingsPanel: null, viewingVersion: null });
  }

  /** Open the new item immediately. Only the service can supply its saved id. */
  async createItem(groupId: string, kind: Makeable, name: string, parentId?: string): Promise<boolean> {
    const opening = "opening-" + kind + "-" + crypto.randomUUID();
    // Before the page is shown, so that its first screen has the cursor to give.
    if (kind === "page") startNewPage(opening, name);
    this.showItem(groupId, opening);
    const item = await this.attempt(async (): Promise<WorkspaceItemSummary> => {
      if (kind === "page") return call<WorkspaceItemSummary>("POST", `/api/groups/${groupId}/items`, { kind, name, parentId });
      // The snapshot endpoint returns content, not a list entry. Keep only its summary until the workspace update arrives.
      const sheet = await call<{ id: string; name: string; version: number }>("POST", `/api/groups/${groupId}/${kind}s`, { name, parentId });
      const now = Date.now();
      return { id: sheet.id, kind, name: sheet.name, parentId, version: sheet.version, createdAt: now, updatedAt: now, updatedBy: null };
    });
    const stillHere = this.state.page === "item" && this.state.selectedItem?.itemId === opening;
    moveNewPage(opening, item?.id ?? null);
    if (!item) {
      if (stillHere) this.byItselfDo(() => this.showArtifacts(groupId));
      return false;
    }
    this.byItselfDo(() => this.set({
      ...(stillHere && { selectedItem: { groupId, itemId: item.id } }),
      groups: this.state.groups.map((group) => {
        if (group.id !== groupId || !group.items || group.items.some((each) => each.id === item.id)) return group;
        return { ...group, items: [...group.items, item] };
      }),
    }));
    return true;
  }

  /**
   * Download a page as a Word file or a PDF file, which the daemon makes from the page. The browser saves it under the
   * page's name. A page that cannot be exported says why in the notice at the top, rather than saving the refusal.
   */
  exportPage(itemId: string, format: "docx" | "pdf"): Promise<void> {
    return this.saveAnswer(pageExportAddress(itemId, format), `Page.${format}`, "exportPage");
  }

  /** Ask for a file, and let the browser save it under the name that Catervas gives it. */
  private async saveAnswer(address: string, otherName: string, from: string): Promise<void> {
    await this.attempt(async () => {
      let response: Response;
      try {
        response = await request(address);
      } catch {
        throw new HttpError(0, NOT_ANSWERING);
      }
      if (!response.ok) {
        const data = await response.json().catch(() => undefined);
        throw new HttpError(response.status, data?.error ?? "Something went wrong.", data?.signedOut === true);
      }
      const saved = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = saved;
      link.download = fileNameOf(response.headers.get("content-disposition"), otherName);
      document.body.append(link);
      link.click();
      link.remove();
      // The browser has taken the file by the time the next task runs.
      setTimeout(() => URL.revokeObjectURL(saved), 1000);
    }, from);
  }

  private async patchItem(id: string, patch: { name: string } | { emoji: string | null }): Promise<boolean> {
    const saved = await this.edit("item:" + id, state => ({
      groups: state.groups.map(group => !group.items?.some(item => item.id === id) ? group : {
        ...group, items: group.items.map(item => item.id === id ? { ...item, ...patch } : item),
      }),
    }), () => call("PATCH", `/api/items/${id}`, patch));
    return saved !== undefined;
  }

  /** Pin an artifact for everyone in the workspace, or take its pin away. */
  async setPinned(groupId: string, itemId: string, pinned: boolean): Promise<void> {
    const at = Date.now();
    const done = await this.edit("item:" + itemId, state => ({
      groups: state.groups.map(group => group.id !== groupId || !group.items ? group : {
        ...group, items: group.items.map(item => item.id === itemId ? { ...item, pinned: pinned ? (item.pinned ?? at) : undefined } : item),
      }),
    }), () => call("PATCH", `/api/items/${itemId}`, { pinned }));
    // One pinned here before the workspace kept pins must not stay behind, or it shows as pinned again.
    if (done !== undefined) forgetPin(groupId, { kind: "item", id: itemId });
  }

  private movingPins = new Map<string, Promise<void>>();

  /**
   * Give the workspace the artifacts that were pinned in this browser before the workspace kept pins (22 December
   * 2026), each once. One that is not taken stays in this browser and shows as before, so nothing is said about it.
   */
  moveOldPins(groupId: string): Promise<void> {
    const going = this.movingPins.get(groupId);
    if (going) return going;
    const move = async () => {
      for (const pin of readPins(groupId)) {
        if (pin.kind !== "item") continue;
        const item = this.state.groups.find(group => group.id === groupId)?.items?.find(each => each.id === pin.id);
        if (!item) continue;
        if (item.pinned === undefined) {
          const now = await call<{ pinned?: number }>("PATCH", `/api/items/${pin.id}`, { pinned: true }).catch(() => null);
          if (!now) return;
          this.set({ groups: this.state.groups.map(group => group.id !== groupId ? group : {
            ...group, items: group.items.map(each => each.id === pin.id ? { ...each, pinned: now.pinned } : each),
          }) });
        }
        forgetPin(groupId, pin);
      }
    };
    const moving = move().finally(() => this.movingPins.delete(groupId));
    this.movingPins.set(groupId, moving);
    return moving;
  }

  /** Says whether Catervas saved the name. */
  async renameItem(itemId: string, name: string): Promise<boolean> {
    return this.patchItem(itemId, { name });
  }

  /**
   * Rename while the page is hidden or closed. The request is sent at once, behind no other, and the browser finishes
   * it even when the page is gone.
   */
  async renameItemOnLeaving(itemId: string, name: string): Promise<boolean> {
    try {
      const response = await request(`/api/items/${itemId}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ name }), keepalive: true });
      return response.ok;
    } catch {
      return false;
    }
  }

  /**
   * Put a page or a design system inside another artifact, or at the top level with null, just before the artifact
   * `before` beside it there, or after the last of them with null. A notice says where it went, with Undo, which puts
   * it back where it was.
   */
  async movePage(groupId: string, pageId: string, parentId: string | null, before: string | null): Promise<boolean> {
    const group = this.state.groups.find((each) => each.id === groupId);
    // A guide of the Context center moves among the guides (owner, 20 December 2026).
    const isGuide = group ? guidesOf(group).some((each) => each.id === pageId) : false;
    const items = group ? (isGuide ? guidesOf(group) : artifactsOf(group)) : [];
    const page = items.find((each) => each.id === pageId);
    const was = placeOf(items, pageId);
    const moved = await this.edit("item:" + pageId, state => ({
      groups: state.groups.map(current => {
        if (current.id !== groupId) return current;
        const peers = siblingsOf(isGuide ? guidesOf(current) : artifactsOf(current), parentId)
          .map(row => row.id).filter(id => id !== pageId);
        const index = before ? peers.indexOf(before) : -1;
        peers.splice(index < 0 ? peers.length : index, 0, pageId);
        const positions = new Map(peers.map((id, position) => [id, position]));
        return { ...current, items: current.items.map(row => positions.has(row.id)
          ? { ...row, parentId, position: positions.get(row.id) } : row) };
      }),
    }), () => call<WorkspaceItemSummary>("PATCH", `/api/items/${pageId}`, { parentId, before }));
    if (!moved || !page || !group) return false;
    const undo = was
      ? () => {
          this.set({ doneNotice: null });
          void this.attempt(() => call("PATCH", `/api/items/${pageId}`, was), "move-page").then((done) => {
            if (done) this.tell(`Moved “${page.name}” back.`);
          });
        }
      : undefined;
    this.tell(movedWords(items, page.name, parentId, group.name), undo);
    return true;
  }

  /**
   * Move a page, with the pages inside it, to the Context center, where it becomes a guide for agents, or back to the
   * artifacts (owner, 20 December 2026). Its id, text and versions stay.
   */
  async movePageToPlace(groupId: string, pageId: string, name: string, to: "context" | "artifacts"): Promise<boolean> {
    const done = await this.attempt(
      () => call<{ moved: number }>("POST", `/api/workspaces/${encodeURIComponent(groupId)}/context/guides/${encodeURIComponent(pageId)}/move`, { to }),
      "move-page-place",
    );
    if (!done) return false;
    this.tell(to === "context" ? `Moved “${name}” to the Context center.` : `Moved “${name}” to Artifacts.`);
    return true;
  }

  /** Make a guide append-only, so that agents can only add text at its end, or allow any change again. */
  async setGuideAppendOnly(groupId: string, pageId: string, appendOnly: boolean): Promise<boolean> {
    const done = await this.attempt(
      () => call("PUT", `/api/workspaces/${encodeURIComponent(groupId)}/context/guides/${encodeURIComponent(pageId)}`, { appendOnly }),
      "guide-append-only",
    );
    return done !== undefined;
  }

  /** Set a page's emoji, or remove it with null. */
  async setPageEmoji(pageId: string, emoji: string | null): Promise<void> {
    await this.patchItem(pageId, { emoji });
  }

  private noticeIds = 0;
  private noticeTimer: ReturnType<typeof setTimeout> | null = null;

  /** Show a short notice of something done, for some seconds, or until the next one. A deletion's is dark, and stays ten seconds. */
  tell(text: string, undo?: () => void, options: { dark?: boolean; ms?: number } = {}): void {
    const id = ++this.noticeIds;
    this.set({ doneNotice: { id, text, undo, ...(options.dark && { dark: true }) } });
    if (this.noticeTimer) clearTimeout(this.noticeTimer);
    this.noticeTimer = setTimeout(() => {
      if (this.state.doneNotice?.id === id) this.set({ doneNotice: null });
    }, options.ms ?? 8000);
  }

  // ---- Versions, the Deleted list and what changed (connected pages, stage 4) ----

  /** Show an earlier version of a page read-only, or the current one again with null. */
  viewVersion(itemId: string, number: number | null): void {
    this.set({ viewingVersion: number === null ? null : { itemId, number } });
  }

  /** A page's versions, newest first. */
  pageVersions(pageId: string): Promise<VersionInfo[]> {
    return call<VersionInfo[]>("GET", `/api/items/${pageId}/versions`);
  }

  /** One version of a page, with its text as it was. */
  pageVersion(pageId: string, number: number): Promise<PageVersion> {
    return call<PageVersion>("GET", `/api/items/${pageId}/versions/${number}`);
  }

  /**
   * Restore an earlier version as a new one. Nothing is asked; a notice says what it made, with Undo, which restores
   * the version that was current before, as a version of its own, so that nothing is lost either way.
   */
  async restorePageVersion(pageId: string, number: number, current: number): Promise<boolean> {
    const done = await this.attempt(() => call<{ restored: number; version: number }>("POST", `/api/items/${pageId}/versions/${number}/restore`), "restore-version");
    if (!done) return false;
    this.tell(restoredWords(done.restored, done.version), () => {
      this.set({ doneNotice: null });
      void this.attempt(() => call<{ restored: number; version: number }>("POST", `/api/items/${pageId}/versions/${current}/restore`), "restore-version").then(
        (back) => back && this.tell(`Version ${current} is the current text again, as version ${back.version}.`),
      );
    }, { ms: 10_000 });
    return true;
  }

  /** The owner opened a page: what someone else changed since the owner last saw it, which then counts as seen. */
  pageSeen(pageId: string): Promise<{ change: PageChange | null; changedBlocks: string[] }> {
    return call("POST", `/api/items/${pageId}/seen`);
  }

  /** Open a workspace's Deleted list, in the place the person is in, as a page opens. */
  showDeleted(groupId: string): void {
    this.set({ page: "deleted", selectedGroupId: groupId, selectedItem: null, itemPlace: railPlaceOf(this.state), settingsPanel: null });
    void call("POST", `/api/groups/${groupId}/deleted-pages/seen`).catch(() => undefined);
  }

  /**
   * Delete pages, with the pages inside them, without a question: they go to the Deleted list. A dark notice at the
   * bottom says how many went, with Undo, for ten seconds. `names` are the pages' names, for the notice.
   */
  async deletePages(pageIds: string[], names: string[]): Promise<boolean> {
    const removed = await Promise.all(pageIds.map(id => this.edit("item:" + id, state => ({
      groups: state.groups.map(group => {
        if (!group.items?.some(item => item.id === id)) return group;
        const gone = cannotMoveInto(group.items, id);
        return { ...group, items: group.items.filter(row => !gone.has(row.id)) };
      }),
    }), () => call<{ inside: number }>("DELETE", `/api/items/${id}`))));
    if (removed.some(answer => !answer)) return false;
    const inside = removed.reduce((sum, answer) => sum + (answer?.inside ?? 0), 0);
    const open = this.state.selectedItem;
    if (this.state.page === "item" && open && pageIds.includes(open.itemId)) this.byItselfDo(() => this.showGroup(open.groupId));
    // A design system deleted from its row while it is open leaves its screen for the Artifacts place.
    if (this.state.page === "groups" && this.state.openDesignSystem !== null && pageIds.includes(this.state.openDesignSystem)) this.leaveDesignSystem(true);
    this.tell(
      deletedWords(names, inside, "artifact"),
      () => {
        this.set({ doneNotice: null });
        void this.undeletePages(pageIds);
      },
      { dark: true, ms: 10_000 },
    );
    return true;
  }

  /** Bring pages back from the Deleted list, with the pages that went with them. */
  async undeletePages(pageIds: string[]): Promise<boolean> {
    const restored = await Promise.all(pageIds.map(id => this.edit("item:" + id, state => ({
      groups: state.groups.map(group => !group.deletedPages?.some(row => row.rootId === id) ? group : {
        ...group, deletedPages: group.deletedPages.filter(row => row.rootId !== id),
      }),
    }), async () => {
      await call("POST", `/api/items/${id}/undelete`);
      return true;
    })));
    return restored.every(Boolean);
  }

  /** Bring a page back from the Deleted list and say where it went. */
  async bringBack(pageId: string, name: string): Promise<void> {
    if (await this.undeletePages([pageId])) this.tell(`Brought back ‘${name}’.`);
  }

  /** Remove a page in the Deleted list for good, with the pages that went with it. Only the owner does this. */
  async removeForGood(pageId: string, name: string): Promise<void> {
    const boards = this.state.groups.flatMap((group) => (group.deletedPages ?? [])
      .filter((item) => item.rootId === pageId && item.kind === "whiteboard")
      .map((item) => item.id));
    const done = await this.attempt(() => call<{ removed: number }>("DELETE", `/api/items/${pageId}/for-good`), "remove-for-good");
    if (done && boards.length) (await import("./whiteboardSession")).forgetWhiteboards(boards);
    if (done) this.tell(`‘${name}’ was removed for good.`);
  }

  dismissDone(): void {
    this.set({ doneNotice: null });
  }

  /** A page with its content. */
  async loadItem(itemId: string): Promise<WorkspaceItem> {
    return this.noteRevision(await call<WorkspaceItem>("GET", `/api/items/${itemId}`));
  }

  /**
   * Keep a person's unsaved version of a page as a new one
   * beside it, named "… (your version)". Used when they leave the page while an
   * agent's newer version is waiting for them to choose, so that what they typed
   * is never thrown away without a word.
   */
  async keepCopy(item: WorkspaceItem, content: unknown): Promise<void> {
    if (item.kind !== "page") return;
    const name = `${item.name.slice(0, 180)} (your version)`;
    try {
      const made = await call<WorkspaceItemSummary>("POST", `/api/groups/${item.groupId}/items`, { kind: item.kind, name, parentId: item.parentId ?? null });
      const fresh = await call<WorkspaceItem>("GET", `/api/items/${made.id}`);
      await call<WorkspaceItem>("PUT", `/api/items/${made.id}/content`, { content, revision: fresh.revision });
      this.raise(
        `${item.name} was changed by ${item.updatedBy ?? "someone else"} while you were editing it, and you left before choosing. Your version was kept as a new ${item.kind}, "${name}".`,
        "keep-copy",
      );
    } catch (error) {
      this.raise(`${item.name} was changed while you were editing it, and your version could not be kept: ${(error as Error).message}`, "keep-copy");
    }
  }

  /**
   * Save an open page. It says which revision it started
   * from; when someone else saved since, this fails with status 409.
   */
  async saveItem(itemId: string, content: unknown, revision: number): Promise<WorkspaceItem> {
    return this.noteRevision(await call<WorkspaceItem>("PUT", `/api/items/${itemId}/content`, { content, revision }));
  }

  /** The newest revision this dashboard holds of an item, so that the news of its own save is not read again. */
  private noteRevision(item: WorkspaceItem): WorkspaceItem {
    if (item.revision > (this.itemRevisions.get(item.id) ?? 0)) this.itemRevisions.set(item.id, item.revision);
    return item;
  }

  private tellItem(item: WorkspaceItem): void {
    for (const listener of this.itemWatchers.get(item.id) ?? []) listener(item);
  }

  /**
   * Be told whenever the content of one open page changes. While something listens, the
   * dashboard reads the item again when Catervas says it changed. Returns a way to stop.
   */
  onItem(itemId: string, listener: (item: WorkspaceItem) => void): () => void {
    const listeners = this.itemWatchers.get(itemId) ?? new Set();
    listeners.add(listener);
    this.itemWatchers.set(itemId, listeners);
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0) this.itemWatchers.delete(itemId);
    };
  }

  private readonly itemWatchers = new Map<string, Set<(item: WorkspaceItem) => void>>();
  private readonly itemRevisions = new Map<string, number>();

  /** Open one of an agent's conversations. */
  openConversation(agentId: string, sessionId: string): void {
    this.selectSession(agentId, sessionId);
    void this.selectAgent(agentId);
  }

  /** Where a workspace's picture is fetched from, or with `download`, where the browser saves it from. */
  fileUrl(groupId: string, fileId: string, download = false): string {
    return shownAddress(`/api/groups/${groupId}/files/${encodeURIComponent(fileId)}${download ? "?download" : ""}`);
  }

  /** Send one file for a message the person is writing to an agent, as raw bytes. Catervas checks it now. */
  async uploadAttachment(agentId: string, file: File): Promise<UploadAnswer> {
    const response = await request(`/api/agents/${agentId}/uploads?name=${encodeURIComponent(file.name)}`, {
      method: "POST",
      headers: { "content-type": "application/octet-stream" },
      body: file,
    }).catch(async () => {
      throw new HttpError(0, await whyNotReceived("file"));
    });
    const data = await response.json().catch(() => undefined);
    if (!response.ok) throw new HttpError(response.status, data?.error ?? "The file could not be attached.");
    return data as UploadAnswer;
  }

  /**
   * Make a workspace with its Welcome page. Unless `firstAgent` is false, Catervas also makes its first agent, named
   * after it and set up like the person's most recent agent; the first screen says false, because there the person
   * picks the agent's program and the agent is made just after. `program` is the agent program the person chose for
   * that agent in the form, such as "codex"; left out, the service uses the most recent agent's.
   */
  async createGroup(
    name: string,
    withAgent = true,
    program?: string,
    space: ReadyMadeSpaceId | null = null,
    colour?: WorkspaceColour,
    /** False to leave the workspace's agent stopped, for the start page, which connects it to a model first. */
    startAgent = true,
  ): Promise<boolean> {
    // Making the agent takes a few seconds, and a second press meanwhile would be refused because the workspace's
    // name is already taken, so it is let go.
    if (this.makingGroup) return false;
    this.makingGroup = true;
    if (withAgent && startAgent) this.set({ working: "Making the workspace and its agent…" });
    const group = await this.attempt(() =>
      call<GroupView>("POST", "/api/groups", {
        name,
        welcomePage: true,
        firstAgent: withAgent,
        ...(withAgent && program !== undefined && { agentHarness: program }),
        ...(withAgent && !startAgent && { startAgent: false }),
        // A ready-made space: its pages, and on a person's computer its agent's ecosystem and job.
        ...(space !== null && { space }),
        // The colour the person chose on the New workspace card; left out, Catervas hands out the next one.
        ...(colour !== undefined && { colour }),
      }),
    ).finally(() => {
      this.makingGroup = false;
      if (withAgent) this.set({ working: null });
    });
    if (!group) return false;
    const known = this.state.groups.some((other) => other.id === group.id);
    // With no live connection open, nothing else tells the dashboard of the workspace's new agent, so
    // the agents are read again here, before the workspace opens. Until 9 December 2026 they were not, and the
    // new workspace looked empty until the page was loaded again (owner, in chat).
    const agents = withAgent && this.socket === null ? await call<AgentView[]>("GET", "/api/agents").catch(() => null) : null;
    this.set({
      groups: known ? this.state.groups.map((other) => (other.id === group.id ? group : other)) : [...this.state.groups, group],
      ...(agents && { agents }),
      selectedGroupId: group.id,
      page: "groups",
    });
    // Catervas makes the workspace even when its agent cannot be made, so the person is told, rather than left with
    // a workspace that has no agent and no word on why.
    if (withAgent && group.members.length === 0) {
      this.raise("The workspace is ready, but its agent could not be made. Add one with New agent.", "createGroup");
    }
    return true;
  }

  setAutomaticMessage(id: string, key: "resumeAfterReset" | "continueOpenRequests", value: boolean) {
    return this.patchGroup(id, { [key]: value });
  }

  private patchGroup(id: string, patch: Partial<Pick<GroupView, "name" | "colour" | "logo" | "resumeAfterReset" | "continueOpenRequests">>) {
    return this.edit("group:" + id, state => ({
      groups: state.groups.map(group => group.id === id ? { ...group, ...patch } : group),
    }), () => call("PATCH", `/api/groups/${id}`, patch));
  }

  async renameGroup(groupId: string, name: string): Promise<void> {
    await this.patchGroup(groupId, { name });
  }

  /** Give a workspace another colour, for its tile and its agents' Cato tufts. */
  async setGroupColour(groupId: string, colour: WorkspaceColour): Promise<void> {
    await this.patchGroup(groupId, { colour });
  }

  /** Give a workspace a logo, as the text of a small picture, or take it away with null. Answers whether it was kept. */
  async setGroupLogo(groupId: string, logo: string | null): Promise<boolean> {
    return (await this.patchGroup(groupId, { logo })) !== undefined;
  }

  // ---- goals ------------------------------------------------------------

  private keepGoal(goal: GoalView | undefined): boolean {
    if (goal) this.set({ goals: { ...this.state.goals, [goal.groupId]: goal } });
    return goal !== undefined;
  }

  /** Read every workspace's goal. Nothing is said when it cannot be read: the goal is shown once it can. */
  private async loadGoals(): Promise<void> {
    const goals = await call<GoalView[]>("GET", "/api/goals").catch(() => null);
    if (goals) this.set({ goals: Object.fromEntries(goals.map((goal) => [goal.groupId, goal])) });
  }

  /** Read a workspace's goal again, after something about it was changed. */
  private async reloadGoal(groupId: string): Promise<void> {
    this.keepGoal(await call<GoalView>("GET", `/api/groups/${groupId}/goal`).catch(() => undefined));
  }

  /** Read a workspace's goal when the page has none for it yet, as for a workspace made a moment ago. */
  async loadGoal(groupId: string): Promise<void> {
    if (!this.state.goals[groupId]) await this.reloadGoal(groupId);
  }

  /** Set what the workspace's agent is to achieve. An empty text takes the goal away. */
  async setGoal(groupId: string, goal: string): Promise<boolean> {
    const done = await this.edit("group:" + groupId, state => {
      const previous = state.goals[groupId];
      return previous ? { goals: { ...state.goals, [groupId]: { ...previous, text: goal } } } : {};
    }, () => call("PATCH", `/api/groups/${groupId}`, { goal }));
    if (done !== undefined) void this.reloadGoal(groupId);
    return done !== undefined;
  }

  /** Hand the goal to the workspace's agent, which starts the work and reports on it. */
  async startGoal(groupId: string): Promise<boolean> {
    return this.keepGoal(await this.attempt(() => call<GoalView>("POST", `/api/groups/${groupId}/goal/start`)));
  }

  /**
   * Put the workspaces in a new order. The sidebar shows it at once; if Catervas
   * refuses, because a workspace was made or deleted in another tab, the list
   * Catervas has is shown again.
   */
  async reorderGroups(ids: string[]): Promise<void> {
    const before = this.state.groups;
    const byId = new Map(before.map((group) => [group.id, group]));
    this.set({ groups: ids.flatMap((id) => byId.get(id) ?? []) });
    const groups = await this.attempt(() => call<GroupView[]>("PUT", "/api/groups/order", { ids }));
    if (groups) this.set({ groups });
    else {
      const latest = await call<GroupView[]>("GET", "/api/groups").catch(() => before);
      this.set({ groups: latest });
    }
  }

  /** Delete a group. Catervas refuses while the group still has agents in it. */
  async removeGroup(groupId: string): Promise<void> {
    await this.attempt(() => call("DELETE", `/api/groups/${groupId}`));
  }

  /**
   * Close a workspace that was handed over to its client: its agents, with their sign-ins, and then the workspace go.
   * The list of workspaces and agents is read again at once, so that the workspace is gone from the lists even while
   * the live connection is closed, and the person goes home.
   */
  async closeGroup(groupId: string): Promise<void> {
    const closed = await this.attempt(async () => {
      await call("POST", `/api/groups/${groupId}/close`);
      return true;
    }, "closeGroup");
    if (!closed) return;
    const [groups, agents] = await Promise.all([
      call<GroupView[]>("GET", "/api/groups").catch(() => this.state.groups.filter((group) => group.id !== groupId)),
      call<AgentView[]>("GET", "/api/agents").catch(() => this.state.agents.filter((agent) => agent.group?.id !== groupId)),
    ]);
    this.byItselfDo(() => this.set({ groups, agents, ...(this.state.selectedGroupId === groupId && { selectedGroupId: null, page: "home" as const }) }));
  }

  private async reloadLibrary(): Promise<void> {
    this.set({ skills: await call<SkillInfo[]>("GET", "/api/skills") });
  }

  /** Null when it worked. Otherwise what is wrong, for the window that asked: the page's own notice would be behind it. */
  async addSkill(skill: { name: string; description: string; body: string }): Promise<{ problem: string } | null> {
    try {
      await call("POST", "/api/skills", skill);
    } catch (error) {
      if (isSignedOut(error)) this.set({ phase: "signed-out" });
      return { problem: (error as Error).message };
    }
    await this.refreshShelf();
    return null;
  }

  /** Put a ready-made skill on the shelf, when it is not there yet. True when it is there. */
  async shelveCatalogSkill(name: string): Promise<boolean> {
    if (this.state.skills.some((skill) => skill.name === name)) return true;
    const added = await this.attempt(() => call("POST", "/api/skills/from-catalog", { name }));
    await this.refreshShelf();
    return added !== undefined;
  }

  /** Read the shelf again, because an agent can put a skill on it while the dashboard is open. */
  async refreshShelf(): Promise<void> {
    await this.reloadLibrary().catch(() => undefined);
  }

  /** The skills in an agent's own home folder, or nothing where they cannot be read. */
  async homeSkills(agentId: string): Promise<HomeSkill[]> {
    return call<HomeSkill[]>("GET", `${base(agentId)}/skills`).catch(() => []);
  }

  /** A skill's files, with one of them opened: its instructions, or the one named. Fails with the reason in words. */
  readSkill(from: SkillSource, name: string, file?: string): Promise<SkillContents> {
    const root = from === "shelf" ? "/api/skills" : from === "catalog" ? "/api/skill-catalog" : `${base(from.id)}/skills`;
    return call<SkillContents>("GET", `${root}/${encodeURIComponent(name)}${file === undefined ? "" : `?file=${encodeURIComponent(file)}`}`);
  }

  /** A file of an agent's project as it is now, which a thread of it tells of. */
  readProjectFile(agentId: string, sessionId: string, path: string): Promise<ProjectFileView> {
    return call<ProjectFileView>("GET", projectFileAddress(agentId, sessionId, path));
  }

  /** What a pull request of a thread changes, as GitHub has it now. Fails with the reason in words. */
  pullRequestChanges(agentId: string, sessionId: string, url: string): Promise<PullRequestChanges> {
    return call<PullRequestChanges>("GET", `/api/agents/${agentId}/sessions/${encodeURIComponent(sessionId)}/pull-request?url=${encodeURIComponent(url)}`);
  }

  /** Merge a pull request of a thread: the commit and the target that the person saw. Fails with the reason in words. */
  mergePullRequest(agentId: string, sessionId: string, { url, commit, into }: Pick<PullRequestChanges, "url" | "commit" | "into">): Promise<{ state: "merged" }> {
    return call("POST", `/api/agents/${agentId}/sessions/${encodeURIComponent(sessionId)}/pull-request/merge`, { url, commit, into });
  }

  /** What a file holds that the agent asks to write, or why there is nothing to compare with. */
  readAskedFile(agentId: string, sessionId: string, path: string): Promise<ProjectFileView | MissingFile> {
    return call<ProjectFileView | MissingFile>("GET", `${projectFileAddress(agentId, sessionId, path)}&asked`);
  }

  downloadProjectFile(agentId: string, sessionId: string, path: string): Promise<void> {
    return this.saveAnswer(`${projectFileAddress(agentId, sessionId, path)}&download`, "File", "downloadProjectFile");
  }

  /** Put a skill an agent made on the shelf. `replace` puts its newer one in place of its older one. */
  async shelveSkill(agentId: string, name: string, replace: boolean): Promise<boolean> {
    const added = await this.attempt(() => call("POST", "/api/skills/from-agent", { agentId, name, replace }));
    await this.refreshShelf();
    return added !== undefined;
  }

  async removeSkill(name: string): Promise<void> {
    await this.attempt(() => call("DELETE", `/api/skills/${name}`));
    await this.reloadLibrary();
  }

  /** Give one agent or group a ready-made skill, putting it on the shelf first if it is not there. */
  async giveCatalogSkill(agentId: string, name: string): Promise<void> {
    if (await this.shelveCatalogSkill(name)) await this.attachSkill(agentId, name);
  }

  /** The ready-made bundles of skills, or nothing where they cannot be read. */
  async ecosystems(): Promise<Ecosystem[] | undefined> {
    try {
      return await call<Ecosystem[]>("GET", "/api/ecosystems");
    } catch {
      return undefined;
    }
  }

  /** Give an agent the chosen skills of an ecosystem in one step. Returns what was given, or null when it did not work. */
  async addEcosystem(
    agentId: string,
    ecosystemId: string,
    skills: string[],
  ): Promise<EcosystemAdded | null> {
    let added = null as EcosystemAdded | null;
    await this.attemptChange(async () => {
      added = await call<EcosystemAdded>("POST", `${base(agentId)}/ecosystems`, { id: ecosystemId, skills });
    });
    return added;
  }

  async attachSkill(agentId: string, name: string): Promise<void> {
    await this.attemptChange(() => call("POST", `${base(agentId)}/skills`, { name }));
  }

  async detachSkill(agentId: string, name: string): Promise<void> {
    await this.attemptChange(() => call("DELETE", `${base(agentId)}/skills/${name}`));
  }

  /**
   * Begin a GitHub sign-in. The returned code is shown to the user. A refusal is returned too, for the sign-in card to
   * show: a notice of the page would be behind the window that holds the card.
   */
  async beginGitHubSignIn(target: string | null): Promise<SignInAttempt | { refused: string; retryAt: number | null } | undefined> {
    // Where the person must register an app with GitHub first, the steps are shown, and the sign-in begins once it is saved.
    if (this.state.ownApps === null || this.needsApp("github")) await this.ownAppsAgain();
    if (this.needsApp("github") && !(await this.setUpApp("github"))) return undefined;
    try {
      return await call<SignInAttempt>("POST", "/api/github/sign-in", { target });
    } catch (error) {
      if (!isSignedOut(error)) return { refused: (error as Error).message, retryAt: error instanceof HttpError ? error.retryAt : null };
      this.set({ phase: "signed-out" });
      return undefined;
    }
  }

  /** Say that nobody waits for this sign-in any more, also while the page closes. */
  releaseGitHubSignIn(id: string): void {
    void request(`/api/github/sign-in/${id}`, { method: "DELETE", keepalive: true }).catch(() => {});
  }

  /** Ask how a GitHub sign-in is going. Once it is done, the account is known everywhere. */
  async checkGitHubSignIn(id: string): Promise<SignInAttempt | undefined> {
    const attempt = await this.attempt(() =>
      call<SignInAttempt>("GET", `/api/github/sign-in/${id}`),
    );
    if (attempt?.status === "done") {
      this.set({ github: await call<State["github"]>("GET", "/api/github") });
    }
    return attempt;
  }

  /**
   * Forget a GitHub account. Every workspace and agent that acted as it goes
   * back to having none; Catervas sends their new state by itself.
   */
  async forgetGitHubAccount(accountId: string): Promise<void> {
    const done = await this.attempt(async () => {
      await call("DELETE", `/api/github/accounts/${accountId}`);
      return true;
    });
    if (done) {
      const accounts = this.state.github.accounts.filter((each) => each.id !== accountId);
      this.set({ github: { ...this.state.github, accounts } });
    }
  }

  async actAs(agentId: string, accountId: string | null): Promise<void> {
    await this.attempt(() => call("PATCH", base(agentId), { githubAccountId: accountId }));
  }

  githubInstallation(accountId: string) {
    return this.inPlace(() => call<{ installUrl: string | null }>("GET", `/api/github/accounts/${accountId}/installation`));
  }

  repositories(accountId: string): Promise<ListedRepository[] | undefined> {
    return this.attempt(() => call("GET", `/api/github/accounts/${accountId}/repositories`));
  }

  /** The same list, for the GitHub panel, which shows a failure in its own place. */
  repositoriesToChoose(accountId: string): Promise<{ answer: ListedRepository[] } | { error: string }> {
    return this.inPlace(() => call("GET", `/api/github/accounts/${accountId}/repositories`));
  }

  /**
   * The repositories a workspace's agents work on, each checked with GitHub just now. A failure comes back in words,
   * for the GitHub panel to show in its own place rather than as a notice on the page.
   */
  async workspaceRepositories(groupId: string): Promise<{ answer: WorkspaceRepositories } | { error: string }> {
    return this.inPlace(() => call<WorkspaceRepositories>("GET", `/api/groups/${groupId}/repositories`));
  }

  /**
   * Choose the repositories a workspace's agents work on: every one to keep or to connect, or null to let them use
   * every repository the account reaches. Each that GitHub refuses comes back with the reason.
   */
  async connectRepositories(
    groupId: string,
    repositories: string[] | null,
  ): Promise<{ answer: WorkspaceRepositories } | { error: string }> {
    return this.inPlace(() => call<WorkspaceRepositories>("PUT", `/api/groups/${groupId}/repositories`, { repositories }));
  }

  /** Run a call whose failure the screen shows beside what was pressed. */
  private async inPlace<T>(action: () => Promise<T>): Promise<{ answer: T } | { error: string }> {
    try {
      return { answer: await action() };
    } catch (error) {
      if (isSignedOut(error)) this.set({ phase: "signed-out" });
      return { error: (error as Error).message };
    }
  }

  /** Put one of the workspace's repositories where the agent works, while nothing is there. */
  async putRepository(agentId: string, fullName: string): Promise<void> {
    await this.attempt(() => call("POST", `/api/agents/${agentId}/project-repository`, { fullName }));
  }

  async clone(agentId: string, fullName: string): Promise<void> {
    await this.attempt(() => call("POST", `/api/agents/${agentId}/repositories`, { fullName }));
  }

  /**
   * Install a harness that is not on this machine, with the fixed command Catervas
   * holds for it. Returns nothing when it worked, or what went wrong in words,
   * which the screen shows beside the harness rather than as a page notice.
   */
  async installHarness(harnessId: string): Promise<InstallProblem | null> {
    for (let tries = 1; ; tries++) {
      try {
        await call<HarnessView>("POST", `/api/harnesses/${harnessId}/install`);
        await this.refreshHarnesses();
        return null;
      } catch (error) {
        // Some browsers give up on an answer that takes minutes. The installation goes on, and a second ask joins it.
        if (error instanceof HttpError && error.status === 0 && tries < INSTALL_ASKS) {
          await new Promise((resolve) => setTimeout(resolve, INSTALL_ASK_AGAIN_MS));
          continue;
        }
        // It can have changed something all the same, for example when the program that came is too old for Catervas.
        if (!(error instanceof HttpError && error.status === 0)) await this.refreshHarnesses();
        return { words: error instanceof Error ? error.message : "The installer did not finish.", output: error instanceof HttpError ? error.output : null, answered: !(error instanceof HttpError && error.status === 0) };
      }
    }
  }

  async refreshHarnesses(): Promise<void> {
    const harnesses = await this.attempt(() =>
      call<HarnessView[]>("GET", "/api/harnesses?refresh=true"),
    );
    if (harnesses) this.set({ harnesses });
  }
}

/** How often one installation is asked for when the answer does not come, and the time between two asks. */
const INSTALL_ASKS = 10;
const INSTALL_ASK_AGAIN_MS = 1000;

/** The parts of the state that a move from one place to another changes, as `place.ts` reads them. */
const MOVES: (keyof State)[] = [
  "page",
  "selectedAgentId",
  "agentTab",
  "selectedGroupId",
  "workspaceTab",
  "openDesignSystem",
  "designSection",
  "designItem",
  "selectedItem",
  "globalSection",
  "askingFirstUse",
  "agentUnderStart",
  // The person's answer to the first-use question takes the question away. The answer can come back over the live
  // connection before the dashboard's own call returns, so it moves the person whichever way it arrives.
  "firstUse",
];

/** The tabs of a workspace's page. */
export type WorkspaceTab = "overview" | "goal" | "jobs" | "activity" | "artifacts" | "design-system" | "context" | "access" | "settings" | "settled";

export const store = new Store();

export function useCatervas(): State {
  // The third argument lets a part be drawn outside a browser too, as the tests do.
  return useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
}

/** The same while `open`, and null while not: for one of many small parts that needs the state only once it is opened. */
export function useCatervasWhile(open: boolean): State | null {
  const read = () => (open ? store.snapshot() : null);
  return useSyncExternalStore(store.subscribe, read, read);
}
