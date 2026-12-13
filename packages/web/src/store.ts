import { homeAfterDeleting, itemPlaceFor, LOOSE_SPACE, workspaceOnScreen, type Place as RailPlace } from "./space";
import { useSyncExternalStore } from "react";
import { EVERYTHING_OFFERED, type ActivityPage, type AccessChange, type AccessView, type BoardDoc, type ConversationOverview, type ChatAnswer, type BoardScope, type CardWorkState, type ConnectorConfig, type DesignChange, type HostOffers, type ReadyMadeSpaceId, type StoredEvent, type UpdateAgentInput, type WorkspaceColour } from "@catervas/core";
import { itemsOf, type FolderSummary, type Makeable, type WorkspaceItemSummary } from "./workspaceItems";
import { movedWords, placeOf } from "./pageTree";
import { deletedWords, restoredWords } from "./pageVersions";
import type {
  WorkspaceRepositories,
  EcosystemAdded,
  EcosystemOffer,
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
  JobRunView,
  JobStatus,
  KanbanBoard,
  KanbanCardView,
  PageTextHit,
  KanbanCardDetail,
  PageChange,
  PageConnections,
  PageVersion,
  GoalView,
  VersionInfo,
  WorkspaceFileSummary,
  WorkspaceItem,
  WorkspaceSpending,
  MailboxSettings,
  MailboxView,
  MailListView,
  MailMessageView,
  CloudflareZone,
  DomainEmailList,
  DomainEmailView,
  DomainMailView,
} from "@catervas/daemon";
import { moveCardLocally, placeToSend, type ShownPlace } from "./kanbanBoard";
import { membersFromStream, type ItemViewers, type Me, type Members } from "./people";
import type {
  AgentUsage,
  AgentView,
  BackupInfo,
  BoardView,
  CatalogEntry,
  DiscordStatus,
  Finding,
  GitHubAccount,
  GroupView,
  HarnessAccount,
  HarnessFileView,
  HarnessView,
  LibraryConnector,
  SessionView,
  SignInAttempt,
  SkillCatalogEntry,
  SkillInfo,
  SlackStatus,
  VoiceStatus,
  UpdateNews,
} from "@catervas/daemon";
import type { GlobalSection } from "./globalSettings";
import { historyKey, mergeEvents, type HistoryPart, type HistoryState } from "./history";
import type { Attached, UploadAnswer } from "./attach";
import { followConversation, freeFor, lastSeq, type WaitingMessage } from "./waiting";
import { nextPoll, readAfter } from "./polling";
import { namedOrKept, placeToOpen, readPlace, shownPlace, writePlace, type Place } from "./place";
import { addsStep, placeAt, showAddress } from "./address";
import type { ModelKeyStatus, Spending, SpendingNotice } from "./workspaceKeys";
import type { ModelAtLimit, ModelCenterView, ModelSourceKind } from "@catervas/core";
import type { CloudConnector, CloudGitHub, GitHubAttempt } from "./cloudSignIn";
import { NOT_ANSWERING, readLink, retryDelay, startWith } from "./connection";
import { afterSuccess, nameOf, raised } from "./problems";
import { Once } from "./once";
import { firstPage, startReads } from "./hostOffers";
import { appProviderOf, needsOwnApp, type AppProvider, type OwnAppView } from "./ownApps";
import { anyLost, liveEventStep, mergeGroups, NO_LONGER_A_MEMBER, PING_MS, streamsToChange, TRIES_BEFORE_CHECK } from "./workspaceStreams";
import { wantAgentTab, type AgentTab } from "./agentTabs";
import { sleepsWhenIdle, withWakes, type Wake } from "./wake";
import { MAIL_CHECK_EVERY, MailKeeper, failedRead, isFolder, joinFirstPage, listKey, type MailRefresh } from "./emailView";
import { previewAddress } from "./previewAddress";
import { checkedSignInPage } from "./signInPage";

export interface Toolchain {
  id: string;
  name: string;
}

export interface State {
  phase: "loading" | "ready" | "signed-out" | "offline" | "not-invited";
  /** Where a person the cloud's gate refused can ask for a place, when the gate names it. */
  waitlist?: string | null;
  /**
   * Whether the live connection to Catervas is open. "lost" once a try to open
   * it has failed, until one works. While it is lost the page says so, because
   * what it shows may be out of date.
   */
  connection: "live" | "lost";
  /** What this Catervas offers. The dashboard shows only that. */
  offers: HostOffers;
  /** Whether a part the dashboard can do without, such as voice typing, could not be read at the start. */
  partsMissing: boolean;
  agents: AgentView[];
  harnesses: HarnessView[];
  toolchains: Toolchain[];
  /** The shared shelf of connectors and skills that agents get their own copies from. */
  connectors: LibraryConnector[];
  skills: SkillInfo[];
  /** Well-known connectors that sign in through the browser. */
  catalog: CatalogEntry[];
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
  /** What Catervas last learned about a newer release of itself. Null until read, and where the host tells nothing. */
  update: UpdateNews | null;
  /** The service whose numbered steps for registering an app are shown, or null. */
  appSetup: { provider: AppProvider; signsIn: boolean } | null;
  /** Keys and long-lived sign-ins for harnesses, saved once and usable by any number of agents. */
  harnessAccounts: HarnessAccount[];
  /** The owner's Discord bot, as a second way to reach agents. */
  discord: DiscordStatus;
  /** Voice typing: which speech service turns the owner's recordings into text. */
  voice: VoiceStatus | null;
  /** The answer to the first-use question and how far its checklist has come, or null when it could not be read. */
  firstUse: FirstUseView | null;
  /** True while the first-use question is shown again because the person asked for it. */
  askingFirstUse: boolean;
  /** Groups of agents that use one set of connections. */
  groups: GroupView[];
  /** The person using this dashboard, or null until known. */
  me: Me | null;
  /** Each workspace's people, by the workspace's id, once read. */
  people: Record<string, Members>;
  /** Each workspace's model key status and month's spending, by the workspace's id, once read. Only the cloud keeps them. */
  keys: Record<string, { key: ModelKeyStatus; spending: Spending }>;
  /** Each workspace's Model center, once its Settings were opened. */
  modelCenters: Record<string, ModelCenterView>;
  /** The notices about spending for the person reading, newest first, where the host keeps a spending limit. */
  notices: SpendingNotice[];
  /** What each cloud agent is signed in to, by the agent's id, once read. */
  cloudConnections: Record<string, { github: CloudGitHub; connectors: CloudConnector[] }>;
  /** Who else has each open page or spreadsheet open, by the item's id, as the live stream last said. */
  viewers: Record<string, ItemViewers>;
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
  /** The design system open in a workspace's Design System, by its id, or null for the library of every design system. */
  openDesignSystem: string | null;
  /** The job open on the Jobs tab of an agent in no workspace, in the same way, or null for its list. */
  openAgentJob: { agentId: string; jobId: string } | null;
  /** Each workspace's board of cards ("Board"), by the workspace's id, once it has been opened. */
  kanban: Record<string, KanbanBoard>;
  /** How many times each workspace's spending changed, so that the amount beside its name reads it again. */
  spendingChanges: Record<string, number>;
  /** How many times each workspace's record of its agents' actions changed, so that an open Activity tab reads it again. */
  activityChanges: Record<string, number>;
  /** How many times the work of each card changed, by the card's id, so that an open card reads it again. */
  cardWorkChanges: Record<string, number>;
  /**
   * What the agent does with each card of a workspace's board, by the workspace's id and then the card's id, for the
   * mark on the card's tile (card kcard_669f08a4a7). Only cards with a conversation of their agent, outside the
   * finished column, are listed.
   */
  cardWorkMarks: Record<string, Record<string, CardWorkState>>;
  /** How many times each workspace's mailbox changed, so that the Email place reads it again. */
  emailChanges: Record<string, number>;
  /**
   * How many times the store read each workspace's kept mail in the background, so that an open Email place shows
   * what was read. Unlike emailChanges, a move of this count asks the place to read nothing.
   */
  mailChecks: Record<string, number>;
  /** A card to open on its board as soon as the board is shown, as Waiting on you asks; null when none. */
  cardToOpen: { groupId: string; cardId: string } | null;
  /** The card open in its window on a board now, for the command bar's "Give this card to …"; null when none is. */
  openCard: { groupId: string; cardId: string } | null;
  /** "board" is one of a workspace's whiteboards: `selectedBoardId`, in the selected group. */
  page: "home" | "waiting" | "agents" | "groups" | "board" | "library" | "discord" | "voice" | "settings" | "item" | "deleted";
  /** The tab of the open agent's page. Each agent opens on its chat, unless it was opened for another tab. */
  agentTab: AgentTab;
  /** The section the Settings page for the whole of Catervas shows. */
  globalSection: GlobalSection;
  /** The workspace whiteboard open on the "board" page. */
  selectedBoardId: string | null;
  /** Whiteboards that have been opened, by `scopeKey` ("board:<id>" or "agent:<id>"). */
  boards: Record<string, BoardView>;
  /** How every job stands: whether it is switched on, its run that is going and the last that ended. */
  jobStatuses: JobStatus[];
  /** Each workspace's goal, by the workspace's id: what it says, the agent it is handed to and that agent's last report. */
  goals: Record<string, GoalView>;
  selectedAgentId: string | null;
  /** The page or spreadsheet open on the "item" screen, and the workspace it is in. */
  selectedItem: { groupId: string; itemId: string } | null;
  /**
   * The place on the rail the open item was opened from, such as an agent, Home or the board. The item stays in that
   * place, with its sidebar, instead of moving the person to Pages (owner, 9 December 2026). Null counts the item as
   * Pages or as Sheets and slides by its kind.
   */
  itemPlace: RailPlace | null;
  /** An agent's settings, open in a panel over the page, and the section they open on. */
  /** The Settings panel that is open. `confirmDelete` opens it with the delete question already showing. */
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
  restartWaiting: Record<string, boolean>;
  /**
   * Messages written while the agent was busy, by "<agent id> <conversation id>",
   * waiting to be sent once it is free. They are kept only while this page is open.
   */
  waiting: Record<string, WaitingMessage[]>;
  /** Agents in the cloud the person has asked to wake, by the agent's id, from the press until the host says it is awake. */
  wakes: Record<string, Wake>;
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
export type SettingsSection = "details" | "general" | "instructions" | "access" | "harness" | "safety" | "manage";

/** A workspace's own GitHub sign-in in the cloud, as `GET /api/groups/:id/github` gives it. Never the token. */
export interface CloudWorkspaceGitHub {
  signedIn: boolean;
  login: string | null;
  at: number | null;
  /** The repositories its agents may work on, as "owner/name"; none means every one the account can reach. */
  repositories: string[];
}

/** An invitation to Catervas Cloud itself, as `GET /api/cloud-invitations` gives it. */
export interface CloudInvitation {
  email: string;
  invitedBy: string;
  createdAt: number;
  expiresAt: number;
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** Catervas said that this browser is not signed in to it, rather than that something else is. */
    readonly signedOut = false,
    /**
     * The cloud's gate refused the person, who signed in but was not invited. The gate may name where to ask for a
     * place, such as a waitlist; the product itself keeps no address of a deployment.
     */
    readonly notInvited: { waitlist: string | null } | null = null,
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

/** The gate's refusal of a person who was not invited, with where to ask for a place, or null for any other failure. */
export function notInvitedBy(error: unknown): { waitlist: string | null } | null {
  return error instanceof HttpError ? error.notInvited : null;
}

/** The waitlist address a gate named, when it is a web address; anything else is not shown as a link. */
export function waitlistFrom(data: { notInvited?: unknown; waitlist?: unknown } | undefined): { waitlist: string | null } | null {
  if (data?.notInvited !== true) return null;
  const given = typeof data.waitlist === "string" ? data.waitlist : "";
  return { waitlist: /^https:\/\/[^\s"<>]+$/.test(given) ? given : null };
}

/** Where an agent's or a group's own routes begin. A group's id starts with "grp_". */
function base(id: string): string {
  return id.startsWith("grp_") ? `/api/groups/${id}` : `/api/agents/${id}`;
}

/** How often the store looks whether a kept mailbox is due to be checked for new email, in milliseconds. */
const MAIL_TICK = 5_000;


async function call<T>(method: string, route: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(route, {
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
    throw new HttpError(response.status, data?.error ?? "Something went wrong.", data?.signedOut === true, waitlistFrom(data));
  }
  return data as T;
}

export { LOOSE_SPACE };

const SPACE_KEY = "catervas.space";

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

/** Everything the dashboard knows, and the actions that change it. */
class Store {
  private state: State = {
    phase: "loading",
    connection: "live",
    offers: EVERYTHING_OFFERED,
    partsMissing: false,
    agents: [],
    harnesses: [],
    toolchains: [],
    connectors: [],
    skills: [],
    catalog: [],
    skillCatalog: [],
    containers: false,
    github: { available: false, accounts: [] },
    ownApps: null,
    update: null,
    appSetup: null,
    harnessAccounts: [],
    groups: [],
    selectedGroupId: null,
    space: readSpace(),
    workspaceTab: "overview",
    openJobId: null,
    openDesignSystem: null,
    openAgentJob: null,
    kanban: {},
    spendingChanges: {},
    modelCenters: {},
    activityChanges: {},
    cardWorkChanges: {},
    cardWorkMarks: {},
    emailChanges: {},
    mailChecks: {},
    cardToOpen: null,
    openCard: null,
    selectedBoardId: null,
    boards: {},
    jobStatuses: [],
    goals: {},
    discord: { state: "off", botName: null, serverName: null, inviteUrl: null, problem: null },
    voice: null,
    firstUse: null,
    askingFirstUse: false,
    me: null,
    people: {},
    keys: {},
    notices: [],
    cloudConnections: {},
    wakes: {},
    viewers: {},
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
    restartWaiting: {},
    waiting: {},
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
  /**
   * Where the host keeps one live connection for each workspace, as the cloud host does: each workspace's
   * connection, how many tries in a row have failed, and whether the last try of its own failed.
   */
  private workspaceStreams = new Map<string, { socket: WebSocket | null; retry: number; failing: boolean; closing: boolean }>();
  private pinger: ReturnType<typeof setInterval> | null = null;
  private catchingUp: ReturnType<typeof setTimeout> | null = null;
  /**
   * Agents whose chat comes over their workspace's live connection, as the cloud host sends it, by the workspace
   * whose connection brings it. While the open agent is here, the dashboard does not ask for its events.
   */
  private streamFollowed = new Map<string, string>();
  /**
   * Agents whose events are being read once to fill a gap, with the events that came over the connection meanwhile.
   * Those are applied after what was read, so that no event is put before an older one and lost.
   */
  private filling = new Map<string, StoredEvent[]>();

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  snapshot = (): State => this.state;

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
    this.state = { ...this.state, ...patch };
    // An agent being woken in the cloud shows as waking from the press, whatever the host said last.
    if (patch.agents !== undefined || patch.wakes !== undefined) {
      this.state = { ...this.state, ...withWakes(this.state.agents, this.state.wakes) };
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
   * workspace, the page or the whiteboard is gone, or the person may no longer see it.
   */
  private openPlace(place: Place | null): boolean {
    const back = placeToOpen(place, { agents: this.state.agents, groups: this.state.groups, offers: this.state.offers });
    if (!back || !place) return false;
    // Any place but the first-use question takes the question away, and closes an agent's settings.
    const leaving = { askingFirstUse: back.askingFirstUse === true, settingsPanel: null };
    if (place.page === "agents") {
      if (place.sessionId) this.set({ ...leaving, selectedSession: { ...this.state.selectedSession, [place.agentId]: place.sessionId } });
      else this.set(leaving);
      void this.selectAgent(place.agentId, back.agentTab ?? "chat");
    } else if (place.page === "groups") {
      this.set(leaving);
      this.showGroup(place.groupId, back.workspaceTab as WorkspaceTab);
      if (back.openDesignSystem) this.set({ openDesignSystem: back.openDesignSystem });
    } else {
      const { askingFirstUse: _asking, ...rest } = back;
      // A page the person opens from a link, such as one in a chat, stays in the place they are in, as `showItem` does.
      const stays =
        this.byItself !== 0
          ? {}
          : place.page === "item"
            ? { itemPlace: itemPlaceFor(this.state, place) }
            : place.page === "deleted"
              ? { itemPlace: itemPlaceFor(this.state) }
              : {};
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
      const first = firstPage(this.state.agents.length, this.state.offers, workspaceOnScreen(this.state));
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

  /** Note that a running agent has a change waiting for its next start. */
  private markRestart(agentId: string): void {
    // A change to a group is waiting in every running agent of the group.
    const group = this.state.groups.find((candidate) => candidate.id === agentId);
    if (group) {
      for (const member of group.members) this.markRestart(member);
      return;
    }
    const agent = this.state.agents.find((candidate) => candidate.id === agentId);
    if (agent?.state !== "running" || this.state.restartWaiting[agentId]) return;
    this.set({ restartWaiting: { ...this.state.restartWaiting, [agentId]: true } });
  }

  private clearRestart(agentId: string): void {
    if (!this.state.restartWaiting[agentId]) return;
    const { [agentId]: _gone, ...rest } = this.state.restartWaiting;
    this.set({ restartWaiting: rest });
  }

  /** Run a change that applies at the next start, and remember that one is waiting if it worked. */
  private async attemptChange<T>(agentId: string, action: () => Promise<T>): Promise<boolean> {
    // Named after the change itself, not after this wrapper, which is the same for every change.
    const done = await this.attempt(async () => {
      await action();
      return true;
    }, nameOf(action));
    if (done) this.markRestart(agentId);
    return done === true;
  }

  dismissProblem(): void {
    this.problemFrom = null;
    if (this.state.problem !== null) this.set({ problem: null });
  }

  /**
   * Trade the secret in the address, if there is one, for a cookie, and take it
   * out of the address bar whether or not it could be used. True when a secret
   * was traded.
   */
  private async takeLink(): Promise<boolean> {
    const link = readLink(window.location.hash);
    if (!link.clear) return false;
    // Out of the address bar first, so that it is gone even if the trade fails.
    history.replaceState(null, "", window.location.pathname + window.location.search);
    if (link.token === null) return false;
    try {
      await call("POST", "/api/auth", { token: link.token });
      return true;
    } catch {
      // The signed-out screen says what to do.
      return false;
    }
  }

  private watchingLink = false;

  async init(): Promise<void> {
    // Catervas opens the dashboard with its secret after the "#". Trade it for a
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

  /** Read what the dashboard shows from Catervas and open the live connection. Also what "Try again" does. */
  async start(): Promise<void> {
    if (this.state.phase !== "loading") this.set({ phase: "loading" });
    const read = async <T>(route: string): Promise<{ ok: true; value: T } | { ok: false; error: unknown }> => {
      try {
        return { ok: true, value: await call<T>("GET", route) };
      } catch (error) {
        return { ok: false, error };
      }
    };
    // What this Catervas offers comes first; what it does not offer is not asked for, and starts empty.
    const host = await read<HostOffers>("/api/host");
    // A person who signed in but was not invited is refused by the cloud's gate on every call, so nothing else is read.
    const refused = host.ok ? null : notInvitedBy(host.error);
    if (refused) {
      this.set({ phase: "not-invited", waitlist: refused.waitlist });
      return;
    }
    const offers: HostOffers = host.ok ? { ...EVERYTHING_OFFERED, ...host.value } : EVERYTHING_OFFERED;
    const offered = startReads(offers);
    const ask = <T>(route: string, nothing: T): ReturnType<typeof read<T>> =>
      offered[route] !== false ? read<T>(route) : Promise.resolve({ ok: true as const, value: nothing });
    const [
      agents,
      harnesses,
      groups,
      toolchains,
      connectors,
      skills,
      catalog,
      skillCatalog,
      github,
      runtimes,
      discord,
      harnessAccounts,
      voice,
      jobStatuses,
      firstUse,
    ] = await Promise.all([
      ask<AgentView[]>("/api/agents", []),
      ask<HarnessView[]>("/api/harnesses", []),
      read<GroupView[]>("/api/groups"),
      ask<Toolchain[]>("/api/toolchains", []),
      ask<LibraryConnector[]>("/api/connectors", []),
      ask<SkillInfo[]>("/api/skills", []),
      ask<CatalogEntry[]>("/api/catalog", []),
      ask<SkillCatalogEntry[]>("/api/skill-catalog", []),
      ask<State["github"]>("/api/github", { available: false, accounts: [] }),
      ask<string[]>("/api/runtimes", []),
      ask<DiscordStatus>("/api/discord", { state: "off", botName: null, serverName: null, inviteUrl: null, problem: null } as DiscordStatus),
      ask<HarnessAccount[]>("/api/harness-accounts", []),
      ask<VoiceStatus>("/api/voice", null as unknown as VoiceStatus),
      ask<JobStatus[]>("/api/jobs", []),
      ask<FirstUseView>("/api/first-use", null as unknown as FirstUseView),
    ]);
    // The dashboard cannot be shown without its agents, harnesses and workspaces.
    // Everything else starts from an empty value when it could not be read, so
    // that one failing part does not make the whole dashboard say Catervas is
    // not answering.
    const begun = startWith(
      { agents, harnesses, groups, toolchains, connectors, skills, catalog, skillCatalog, github, runtimes, discord, harnessAccounts, voice, jobStatuses, firstUse },
      {
        toolchains: [] as Toolchain[],
        connectors: [] as LibraryConnector[],
        skills: [] as SkillInfo[],
        catalog: [] as CatalogEntry[],
        skillCatalog: [] as SkillCatalogEntry[],
        github: { available: false, accounts: [] } as State["github"],
        runtimes: [] as string[],
        discord: { state: "off", botName: null, serverName: null, inviteUrl: null, problem: null } as DiscordStatus,
        harnessAccounts: [] as HarnessAccount[],
        voice: null as unknown as VoiceStatus,
        jobStatuses: [] as JobStatus[],
        firstUse: null as unknown as FirstUseView,
      },
    );
    if ("failed" in begun) {
      this.set({ phase: isSignedOut(begun.failed) ? "signed-out" : "offline" });
      return;
    }
    // A part that was refused because this browser is not signed in means none of it can be trusted.
    const all = [agents, harnesses, groups, toolchains, connectors, skills, catalog, skillCatalog, github, runtimes, discord, harnessAccounts, voice, jobStatuses, firstUse];
    if (all.some((each) => !each.ok && isSignedOut(each.error))) {
      this.set({ phase: "signed-out" });
      return;
    }
    const got = begun.values;
    this.set({
      phase: "ready",
      offers,
      agents: got.agents,
      harnesses: got.harnesses,
      toolchains: got.toolchains,
      connectors: got.connectors,
      skills: got.skills,
      catalog: got.catalog,
      skillCatalog: got.skillCatalog,
      github: got.github,
      discord: got.discord,
      harnessAccounts: got.harnessAccounts,
      groups: got.groups,
      voice: got.voice,
      firstUse: got.firstUse,
      jobStatuses: got.jobStatuses,
      containers: got.runtimes.includes("docker"),
      connection: "live",
      partsMissing: begun.missing.length > 0,
    });
    // A Catervas without one live connection shows changes when the page is read again.
    if (offers.live && this.socket === null && !this.reconnecting) this.connect();
    else if (!offers.live && offers.agents) this.startPolling();
    // A host with one connection for each workspace: the changes of each arrive on its own.
    if (offers.workspaceLive) this.syncWorkspaceStreams();
    if (offers.workspaceKeys) void this.loadNotices();
    if (offers.ownApps) void this.loadOwnApps();
    if (offers.updates) void this.loadUpdate();
    // The workspaces' goals are not needed to show the dashboard, and a host that keeps none leaves them empty.
    if (offered["/api/goals"]) void this.loadGoals();
    // Who is here, and who else is in each workspace. Neither is needed to show the dashboard.
    void this.loadPeople(got.groups.map((group) => group.id));
    // With agents the first page is Home; with none it is the first-run screen.
    // "Try again" on a dashboard that was already open leaves the person where they were.
    // Where agents are not offered, the first page is the first workspace.
    // After a reload the page that was open comes back, if it still exists and the person may still see it.
    // The address names the place first, as in a link or a bookmark; at `/`, the place kept for this tab's reload.
    if (!this.opened) {
      const named = window.location.pathname !== "/";
      const saved = named ? namedOrKept(placeAt(window.location.pathname, window.location.search), readPlace()) : readPlace();
      this.opened = true;
      const shown = this.byItselfDo(() => this.openPlace(saved));
      if (shown) return;
      const first = firstPage(got.agents.length, offers, workspaceOnScreen({ space: this.state.space, groups: got.groups, agents: got.agents }));
      this.byItselfDo(() => this.set({ page: first.page, ...(first.groupId !== undefined && { selectedGroupId: first.groupId, workspaceTab: "overview" as const }) }));
    }
    this.opened = true;
    this.byItselfDo(() => this.keepPlace());
  }

  /** Whether the dashboard has been shown once since the page was loaded. */
  private opened = false;

  /** Whether a try to connect again is waiting for its turn. */
  private reconnecting = false;

  /** The wait before the next look at the host, where it has no live connection, or null while none is set. */
  private poller: ReturnType<typeof setTimeout> | null = null;
  /** Whether this dashboard looks at the host from time to time, for a host with agents but no live connection. */
  private polling = false;

  /** Ask the host again from time to time, for a host with agents but no live connection, such as the cloud's. */
  private startPolling(): void {
    if (this.polling) return;
    this.polling = true;
    this.pollAfter();
  }

  /** Wait for the next look at the host: as long as `nextPoll` says, or the given time. No look is set while it says none. */
  private pollAfter(wait?: number): void {
    const open = this.state.agents.find((agent) => agent.id === this.state.selectedAgentId);
    const delay = wait ?? nextPoll(open, document.hidden, this.streamsLive(), open !== undefined && this.streamFollowed.has(open.id));
    this.poller = delay === null ? null : setTimeout(() => void this.pollOnce().finally(() => this.pollAfter()), delay);
  }

  /** Look at the host now, rather than at the next turn: the open agent has changed, so its answer may be coming. */
  private pollNow(): void {
    if (!this.polling) return;
    if (this.poller !== null) clearTimeout(this.poller);
    this.pollAfter(0);
  }

  /** Whether every workspace's live connection is open, so that it brings the agents' changes and the notices. */
  private streamsLive(): boolean {
    if (!this.state.offers.workspaceLive || this.workspaceStreams.size === 0) return false;
    return [...this.workspaceStreams.values()].every((stream) => stream.socket?.readyState === WebSocket.OPEN);
  }

  /**
   * Open a live connection for each workspace the person is in, and close the one of a workspace they are no longer
   * in. For a host that keeps one for each workspace, as the cloud host does.
   */
  private syncWorkspaceStreams(): void {
    if (!this.state.offers.workspaceLive) return;
    const { toOpen, toClose } = streamsToChange(this.workspaceStreams.keys(), this.state.groups.map((group) => group.id));
    for (const groupId of toClose) this.closeWorkspaceStream(groupId);
    for (const groupId of toOpen) {
      this.workspaceStreams.set(groupId, { socket: null, retry: 0, failing: false, closing: false });
      this.openWorkspaceStream(groupId);
    }
    if (this.pinger === null && this.workspaceStreams.size > 0) {
      // A quiet connection is sent "ping" from time to time, which the host answers without waking anything.
      this.pinger = setInterval(() => {
        for (const stream of this.workspaceStreams.values()) {
          if (stream.socket?.readyState === WebSocket.OPEN) stream.socket.send("ping");
        }
      }, PING_MS);
    }
    this.showWhetherLost();
  }

  private closeWorkspaceStream(groupId: string): void {
    const stream = this.workspaceStreams.get(groupId);
    this.workspaceStreams.delete(groupId);
    if (stream) {
      stream.closing = true;
      stream.socket?.close();
    }
  }

  private openWorkspaceStream(groupId: string): void {
    const stream = this.workspaceStreams.get(groupId);
    if (!stream || stream.closing) return;
    const protocol = window.location.protocol === "https:" ? "wss" : "ws";
    const socket = new WebSocket(`${protocol}://${window.location.host}/api/groups/${encodeURIComponent(groupId)}/stream`);
    stream.socket = socket;
    let opened = false;
    socket.onopen = () => {
      opened = true;
      const wasCutOff = stream.retry > 0 || stream.failing;
      stream.retry = 0;
      stream.failing = false;
      this.showWhetherLost();
      // Whatever changed while this workspace was cut off was never sent, so it is read again.
      if (wasCutOff) this.catchUpSoon();
      // The open agent's chat comes over this connection again, from where it was left.
      const open = this.state.selectedAgentId;
      if (open !== null) this.followOnWorkspace(open);
    };
    socket.onmessage = (message) => {
      if (message.data === "pong") return;
      this.receiveFromWorkspace(groupId, JSON.parse(message.data as string));
    };
    socket.onclose = (closed) => {
      this.forgetFollowed(groupId);
      if (stream.closing || this.workspaceStreams.get(groupId) !== stream) return;
      stream.socket = null;
      // The person was removed from the workspace, or left it: its connection is not tried again.
      if (closed.code === NO_LONGER_A_MEMBER) {
        this.closeWorkspaceStream(groupId);
        void this.rereadGroups();
        this.showWhetherLost();
        return;
      }
      // As with a person's own computer: a connection that was open is tried again at once, quietly. A try that
      // itself fails says the connection is lost.
      if (!opened) stream.failing = true;
      stream.retry += 1;
      this.showWhetherLost();
      // While the connection is down it brings nothing, so the dashboard asks the host from time to time again.
      if (!this.poller) this.pollNow();
      // A workspace that keeps refusing may have been deleted or left in another tab: the list is read again.
      if (stream.retry % TRIES_BEFORE_CHECK === 0) void this.rereadGroups();
      setTimeout(() => this.openWorkspaceStream(groupId), retryDelay(stream.retry));
    };
  }

  /** Say the connection is lost while any workspace's connection cannot be opened, and that it is back after. */
  private showWhetherLost(): void {
    const lost = anyLost(this.workspaceStreams.values());
    if (lost && this.state.connection !== "lost") this.set({ connection: "lost" });
    if (!lost && this.state.connection === "lost" && this.state.offers.workspaceLive) this.set({ connection: "live" });
  }

  /** Read the workspaces again, and follow them with their connections. */
  private async rereadGroups(): Promise<void> {
    const groups = await call<GroupView[]>("GET", "/api/groups").catch(() => null);
    if (!groups) return;
    this.receive({ type: "groups", groups });
  }

  /** Catch up once, even when several workspaces' connections come back together. */
  private catchUpSoon(): void {
    if (this.catchingUp !== null) return;
    this.catchingUp = setTimeout(() => {
      this.catchingUp = null;
      void this.catchUp();
    }, 300);
  }

  /** The agents whose chat came over a workspace's connection, which has closed: their events are asked for again. */
  private forgetFollowed(groupId: string): void {
    for (const [agentId, from] of this.streamFollowed) if (from === groupId) this.streamFollowed.delete(agentId);
  }

  /**
   * Follow an agent's chat over its workspace's live connection, where the host sends it so. Only once its first
   * look has been taken, so that the events before it are read as history, a conversation at a time.
   */
  private followOnWorkspace(agentId: string): void {
    if (!this.state.offers.workspaceLive || !this.live.has(agentId)) return;
    const groupId = this.state.agents.find((agent) => agent.id === agentId)?.group?.id;
    const socket = groupId ? this.workspaceStreams.get(groupId)?.socket : undefined;
    if (socket?.readyState !== WebSocket.OPEN) return;
    socket.send(JSON.stringify({ type: "subscribe", agentId }));
  }

  /**
   * Read once the agent's events after the last one held, and apply them before those that came over the connection
   * meanwhile. Done when its chat starts to come over the connection, and when one event seems to be missing.
   */
  private async fillEvents(agentId: string): Promise<void> {
    if (this.filling.has(agentId)) return;
    this.filling.set(agentId, []);
    let read = false;
    try {
      const held = Math.max(this.liveFrom.get(agentId) ?? 0, lastSeq(this.state.events[agentId] ?? []));
      const news = await call<StoredEvent[]>("GET", `/api/agents/${agentId}/events?after=${held}`);
      for (const stored of news) this.receive({ type: "event", agentId, ...stored });
      read = true;
    } catch {
      // Nothing was read. What came meanwhile is let go too, so that the next event, or the next change to the
      // agent, shows the gap and reads it again; applied now, it would leave the gap behind it for good.
    } finally {
      const meanwhile = this.filling.get(agentId) ?? [];
      this.filling.delete(agentId);
      if (read) for (const stored of meanwhile) this.receive({ type: "event", agentId, ...stored });
    }
  }

  /** A message on one workspace's connection, in the cloud host's words, applied as the single connection's are. */
  private receiveFromWorkspace(groupId: string, message: any): void {
    if (message.type === "subscribed") {
      const agentId = message.agentId as string;
      this.streamFollowed.set(agentId, groupId);
      // What came after the first look and before the connection followed is read once.
      void this.fillEvents(agentId);
    } else if (message.type === "event") {
      const { type: _type, agentId, ...stored } = message as { type: string; agentId: string } & StoredEvent;
      const held = Math.max(this.liveFrom.get(agentId) ?? 0, lastSeq(this.state.events[agentId] ?? []));
      const step = liveEventStep(held, stored.seq, this.filling.has(agentId));
      // An event missing between the last held and this one, such as one lost while the agent was put away, is read.
      if (step === "fill") void this.fillEvents(agentId);
      if (step === "apply") this.receive(message);
      else this.filling.get(agentId)?.push(stored);
    } else if (message.type === "error") {
      // A follow the workspace refused, such as for an agent just deleted: its events are asked for as before.
    } else if (message.type === "groups") {
      // Only this workspace is sent, so the others stay as they were.
      this.receive({ type: "groups", groups: mergeGroups(this.state.groups, message.groups as GroupView[]) });
    } else if (message.type === "people") {
      void this.loadPeople([groupId]);
    } else if (message.type === "notice") {
      void this.loadNotices();
    } else {
      this.receive(message);
      // Another person's message woke or busied the open agent: its answer is read at once, not at the next turn.
      if (message.type === "agent" && (message.agent as AgentView | undefined)?.id === this.state.selectedAgentId) this.pollNow();
    }
  }

  /** One look at the host: the agents as they stand, and the open agent's new events. */
  async pollOnce(): Promise<void> {
    try {
      // Where the workspaces' live connections are open, they bring the agents and the notices: only the open
      // agent's new chat events are read, once its history has been read.
      const selected = this.state.selectedAgentId;
      if (selected !== null && this.streamsLive() && this.streamFollowed.has(selected)) {
        // Its chat comes over the connection. A change to the agent, such as the end of a reply, still reads once
        // what came after the last event held, in case one was lost on the way.
        await this.fillEvents(selected);
        return;
      }
      if (selected !== null && this.streamsLive() && this.live.has(selected)) {
        const held = Math.max(this.liveFrom.get(selected) ?? 0, lastSeq(this.state.events[selected] ?? []));
        const news = await call<StoredEvent[]>("GET", `/api/agents/${selected}/events?after=${held}`);
        for (const stored of news) this.receive({ type: "event", agentId: selected, ...stored });
        return;
      }
      const agents = await call<AgentView[]>("GET", "/api/agents");
      for (const agent of agents) if (agent.state !== "running") this.clearRestart(agent.id);
      this.set({
        agents,
        ...(selected !== null && !agents.some((agent) => agent.id === selected) && { selectedAgentId: agents[0]?.id ?? null }),
      });
      if (this.state.offers.workspaceKeys) void this.loadNotices();
      const open = agents.find((agent) => agent.id === this.state.selectedAgentId);
      if (open?.lastEvent === undefined) return;
      if (!this.live.has(open.id)) {
        // The first look at this agent: what is already in it is read as history, as with a live connection.
        if (!this.liveFrom.has(open.id)) this.liveFrom.set(open.id, open.lastEvent);
        this.live.add(open.id);
        const sessionId = this.state.selectedSession[open.id];
        if (sessionId) void this.loadHistory(open.id, sessionId);
        // From here on its chat can come over its workspace's connection, where the host sends it so.
        this.followOnWorkspace(open.id);
        return;
      }
      const held = Math.max(this.liveFrom.get(open.id) ?? 0, lastSeq(this.state.events[open.id] ?? []));
      const after = readAfter(open, held);
      if (after === null) return;
      const news = await call<StoredEvent[]>("GET", `/api/agents/${open.id}/events?after=${after}`);
      for (const stored of news) this.receive({ type: "event", agentId: open.id, ...stored });
    } catch (error) {
      if (isSignedOut(error)) this.set({ phase: "signed-out" });
    }
  }

  private connect(): void {
    this.reconnecting = false;
    const protocol = window.location.protocol === "https:" ? "wss" : "ws";
    const socket = new WebSocket(`${protocol}://${window.location.host}/api/stream`);
    this.socket = socket;
    let opened = false;
    socket.onopen = () => {
      opened = true;
      const wasCutOff = this.retry > 0;
      this.retry = 0;
      // The notice that Catervas was not answering is no longer true.
      if (this.state.problem === NOT_ANSWERING) this.dismissProblem();
      if (this.state.connection !== "live") this.set({ connection: "live" });
      if (this.state.phase === "offline") this.set({ phase: "ready" });
      const agentId = this.state.selectedAgentId;
      if (agentId) this.follow(agentId);
      // A new connection knows nothing of what this dashboard shows, so it is told again.
      this.sendViewing();
      // Whatever changed while the page was cut off was never sent to it, so it is read again.
      if (wasCutOff) void this.catchUp();
    };
    socket.onmessage = (message) => this.receive(JSON.parse(message.data as string));
    socket.onclose = () => {
      if (this.socket !== socket) return;
      this.socket = null;
      this.live.clear();
      // A connection that was open and closed is tried again at once, quietly:
      // it is often back within a second. A try that itself fails means Catervas
      // is not there, and the person is told.
      if (!opened && this.state.connection !== "lost") this.set({ connection: "lost" });
      const wait = retryDelay(this.retry);
      this.retry += 1;
      this.reconnecting = true;
      setTimeout(() => this.connect(), wait);
    };
  }

  /**
   * Read again everything the live connection would have kept up to date, after
   * the connection was lost and has come back. Each part is read by itself, so
   * that one that fails leaves the others current.
   */
  private async catchUp(): Promise<void> {
    // What this Catervas does not offer is not asked for, as when the dashboard starts.
    const offered = startReads(this.state.offers);
    const quietly = <T>(route: string, keep: (value: T) => void): Promise<void> =>
      offered[route] === false ? Promise.resolve() : call<T>("GET", route).then(keep, () => undefined);
    await Promise.all([
      quietly<AgentView[]>("/api/agents", (agents) => {
        // An agent that is no longer running has no change waiting for its next start.
        for (const agent of agents) if (agent.state !== "running") this.clearRestart(agent.id);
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
      quietly<HarnessAccount[]>("/api/harness-accounts", (harnessAccounts) => this.set({ harnessAccounts })),
      quietly<LibraryConnector[]>("/api/connectors", (connectors) => this.set({ connectors })),
      quietly<SkillInfo[]>("/api/skills", (skills) => this.set({ skills })),
      quietly<DiscordStatus>("/api/discord", (discord) => this.set({ discord })),
    ]);
    // The conversations of every agent whose list has been opened, and the open
    // page, spreadsheet, design or whiteboard.
    for (const agentId of Object.keys(this.state.sessions)) {
      if (this.state.agents.some((agent) => agent.id === agentId)) this.reloadSessionsSoon(agentId);
    }
    const item = this.state.selectedItem;
    if (this.state.page === "item" && item) {
      await this.loadItem(item.itemId).then(
        (newest) => this.tellItem(newest),
        () => undefined,
      );
    }
    const boardId = this.state.selectedBoardId;
    if (this.state.page === "board" && boardId !== null) {
      await quietly<BoardView>(boardPath({ kind: "board", id: boardId } as BoardScope), (board) => this.keepBoard(board));
    }
    // The Email place keeps what it read between visits, so every workspace's kept mail is marked out of date: an
    // open place reads again now, and another reads again when it is next opened. Nothing is read for a closed one.
    for (const group of this.state.groups) this.emailChanged(group.id);
    // Where each workspace has its own connection, the board of cards, the people and the notices come only on it.
    if (this.state.offers.workspaceLive) {
      for (const groupId of Object.keys(this.state.kanban)) void this.loadKanban(groupId);
      void this.loadPeople(this.state.groups.map((group) => group.id));
      if (this.state.offers.workspaceKeys) void this.loadNotices();
    }
  }

  private receive(message: any): void {
    if (message.type === "event") {
      const { type: _type, agentId, ...stored } = message as { type: string; agentId: string } & StoredEvent;
      const known = this.state.events[agentId] ?? [];
      const lastSeq = known[known.length - 1]?.seq ?? 0;
      if (stored.seq <= lastSeq) return;
      this.set({ events: { ...this.state.events, [agentId]: [...known, stored] } });
      if (stored.sessionId !== null) this.sendWaiting(agentId, stored.sessionId);
      // A conversation begun somewhere else, such as Slack or Discord, or one
      // that has just been given its title, is brought into the list.
      const sessions = this.state.sessions[agentId];
      if (sessions && stored.sessionId !== null) {
        const listed = sessions.find((session) => session.id === stored.sessionId);
        const titled = stored.event.type === "message.delta" && stored.event.role === "user" && listed?.title === null;
        // A conversation listed as closed that gets new events has been picked
        // up again, for example to carry a task on after a restart.
        const reopened = listed !== undefined && !listed.live;
        if (!listed || titled || reopened) this.reloadSessionsSoon(agentId);
      }
    } else if (message.type === "subscribed") {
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
      if (agent.state !== "running") this.clearRestart(agent.id);
      // An agent back from a restart, such as one Catervas made by itself to bring in
      // a new connection, has new conversation states to show.
      // The marks beside each conversation also follow the agent: which one it is
      // working in, and the pull request one of them opened.
      if (before && this.state.sessions[agent.id] && (before.state !== "running" || agent.state === "running")) {
        this.reloadSessionsSoon(agent.id);
      }
      // A message sent just before the agent stopped will never be answered, so
      // the next one need not wait for it.
      if (agent.state !== "running") this.clearSentAt(agent.id);
      this.set({
        agents: exists
          ? this.state.agents.map((other) => (other.id === agent.id ? agent : other))
          : [...this.state.agents, agent],
      });
      if (agent.state === "running") {
        const sendAll = () => {
          for (const key of Object.keys(this.state.waiting)) {
            const [owner, sessionId] = key.split(" ");
            if (owner === agent.id && sessionId) this.sendWaiting(agent.id, sessionId);
          }
        };
        // An agent that has just started again has new conversation states: one
        // from before may now be carried on, or may not. The list is read again
        // first, so that a waiting message goes where it can be carried on, and
        // does not start a new conversation because the list was out of date.
        const restarted = before !== undefined && before.state !== "running";
        if (restarted && Object.keys(this.state.waiting).some((key) => key.startsWith(`${agent.id} `))) {
          void this.loadSessions(agent.id).then(sendAll);
        } else sendAll();
      }
    } else if (message.type === "groups") {
      const groups = message.groups as GroupView[];
      // A whiteboard deleted here or in another tab leaves the store, and if it
      // was open, its workspace's own page takes its place.
      const existing = new Set(groups.flatMap((group) => group.boards.map((board) => `board:${board.id}`)));
      const boards = Object.fromEntries(
        Object.entries(this.state.boards).filter(([key]) => !key.startsWith("board:") || existing.has(key)),
      );
      const gone = this.state.page === "board" && !existing.has(`board:${this.state.selectedBoardId}`);
      // Leaving a whiteboard that is gone replaces its address, so that Back does not lead to it.
      this.byItselfDo(() => this.set({ groups, boards, ...(gone && { page: "groups" as const, selectedBoardId: null }) }));
      this.syncWorkspaceStreams();
    } else if (message.type === "board") {
      this.keepBoard(message.board as BoardView);
    } else if (message.type === "first-use") {
      this.set({ firstUse: message.firstUse as FirstUseView });
    } else if (message.type === "jobs") {
      this.set({ jobStatuses: message.jobs as JobStatus[] });
    } else if (message.type === "goal") {
      this.keepGoal(message.goal as GoalView);
    } else if (message.type === "kanban") {
      // The change comes with the board's first page of each column. A board this page holds keeps those when it
      // shows them; one that shows another page or a search reads its pages again.
      const groupId = message.groupId as string;
      const board = message.board as KanbanBoard | null | undefined;
      if (this.state.kanban[groupId]) {
        if (board && this.kanbanAsFirstRead(groupId)) {
          // A read asked for before the change would answer the board as it was, so it is no longer kept.
          this.kanbanReads.set(groupId, (this.kanbanReads.get(groupId) ?? 0) + 1);
          this.keepKanban(board);
        } else void this.loadKanban(groupId, true);
      }
    } else if (message.type === "cardWork") {
      // What an agent does with a card changed: an open card reads its work again; nothing else is read.
      const cardId = message.cardId as string;
      this.set({ cardWorkChanges: { ...this.state.cardWorkChanges, [cardId]: (this.state.cardWorkChanges[cardId] ?? 0) + 1 } });
      // The marks on the board's tiles are read again too, a moment later, so that a burst of changes reads them once.
      this.cardWorkMarksSoon(message.groupId as string);
    } else if (message.type === "email") {
      this.emailChanged(message.groupId as string);
    } else if (message.type === "modelCenter") {
      const groupId = message.groupId as string;
      if (this.state.modelCenters[groupId]) void this.loadModelCenter(groupId);
    } else if (message.type === "spending") {
      const groupId = message.groupId as string;
      this.set({ spendingChanges: { ...this.state.spendingChanges, [groupId]: (this.state.spendingChanges[groupId] ?? 0) + 1 } });
    } else if (message.type === "activity") {
      const groupId = message.groupId as string;
      this.set({ activityChanges: { ...this.state.activityChanges, [groupId]: (this.state.activityChanges[groupId] ?? 0) + 1 } });
    } else if (message.type === "presence") {
      const viewers = message as ItemViewers & { type: string };
      this.set({ viewers: { ...this.state.viewers, [viewers.itemId]: { itemId: viewers.itemId, people: viewers.people, agents: viewers.agents } } });
    } else if (message.type === "members") {
      const groupId = message.groupId as string;
      const list = membersFromStream(message, this.state.people[groupId], this.state.me);
      if (list) this.set({ people: { ...this.state.people, [groupId]: list } });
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
    this.followOnWorkspace(agentId);
    if (this.socket?.readyState !== WebSocket.OPEN) return;
    const from = this.liveFrom.get(agentId);
    const after = from === undefined ? undefined : Math.max(from, lastSeq(this.state.events[agentId] ?? []));
    this.socket.send(JSON.stringify({ type: "subscribe", agentId, ...(after !== undefined && { after }) }));
  }

  /**
   * Fetch the latest turns of a conversation, the first time it is opened.
   * It waits until the agent's new events are arriving, so that no event can
   * fall between what is fetched and what arrives live.
   */
  async loadHistory(agentId: string, sessionId: string): Promise<void> {
    const key = historyKey(agentId, sessionId);
    if (!this.live.has(agentId) || this.state.history[key]) return;
    await this.fetchHistory(agentId, sessionId, null);
  }

  /**
   * What a conversation made and used, over all of it, for the panel beside the chat. Null where the host does not
   * work it out, or it could not be fetched; the panel then works from the turns held. Nothing is said to the person
   * when it fails, because the panel still shows what it can.
   */
  async conversationOverview(agentId: string, sessionId: string): Promise<ConversationOverview | null> {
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

  private async fetchHistory(agentId: string, sessionId: string, before: number | null): Promise<void> {
    const key = historyKey(agentId, sessionId);
    const held = this.state.history[key];
    this.set({
      history: { ...this.state.history, [key]: { more: held?.more ?? false, oldest: held?.oldest ?? null, loading: true } },
    });
    const part = await this.attempt(() =>
      call<HistoryPart>(
        "GET",
        `/api/agents/${agentId}/sessions/${sessionId}/history${before === null ? "" : `?before=${before}`}`,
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
    this.set({
      events: { ...this.state.events, [agentId]: mergeEvents(this.state.events[agentId] ?? [], part.events) },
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
    // Where the dashboard asks the host from time to time, the newly open agent may be busy: it looks now.
    this.pollNow();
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

  private async loadSessions(agentId: string): Promise<void> {
    const sessions = await this.attempt(() =>
      call<SessionView[]>("GET", `/api/agents/${agentId}/sessions`),
    );
    if (!sessions) return;
    const current = this.state.selectedSession[agentId];
    const keep = sessions.some((session) => session.id === current);
    this.set({
      sessions: { ...this.state.sessions, [agentId]: sessions },
      selectedSession: {
        ...this.state.selectedSession,
        [agentId]: keep ? current! : (sessions[0]?.id ?? null),
      },
    });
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

  /**
   * The saved account new agents on a harness are signed in with. Unless the
   * person has chosen otherwise, it is the account saved most recently.
   */
  accountForNew(harnessId: string): HarnessAccount | null {
    const saved = this.state.harnessAccounts.filter((account) => account.harnessId === harnessId);
    const chosen = localStorage.getItem(`catervas.account.${harnessId}`);
    if (chosen === "none") return null;
    return saved.find((account) => account.id === chosen) ?? saved[saved.length - 1] ?? null;
  }

  setAccountForNew(harnessId: string, accountId: string | null): void {
    localStorage.setItem(`catervas.account.${harnessId}`, accountId ?? "none");
    this.set({});
  }

  /** Save a key as an account, and sign this agent's harness in with it. */
  async saveHarnessAccount(agentId: string, harnessId: string, key: string): Promise<boolean> {
    const account = await this.attempt(() =>
      call<HarnessAccount>("POST", "/api/harness-accounts", { harnessId, key }),
    );
    if (!account) return false;
    this.set({ harnessAccounts: [...this.state.harnessAccounts, account] });
    await this.useHarnessAccount(agentId, account.id);
    return true;
  }

  /** Sign an agent's harness in with a saved account, or with none. */
  async useHarnessAccount(agentId: string, accountId: string | null): Promise<void> {
    await this.attemptChange(agentId, () =>
      call("PATCH", `/api/agents/${agentId}`, { harnessAccountId: accountId }),
    );
  }

  /** Forget a saved account. Every agent that used it goes back to having none. */
  async forgetHarnessAccount(accountId: string): Promise<void> {
    const done = await this.attempt(async () => {
      await call("DELETE", `/api/harness-accounts/${accountId}`);
      return true;
    });
    if (done) {
      this.set({
        harnessAccounts: this.state.harnessAccounts.filter((account) => account.id !== accountId),
      });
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
    const account = this.accountForNew(harnessId);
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
        ...(account && { harnessAccountId: account.id }),
        ...(groupId !== null && { groupId }),
        ...(agentName && { name: agentName }),
        ...(jobsOnly && { jobsOnly: true }),
        runtime: { type: where },
      }),
    ).finally(() => this.set({ working: null }));
    if (!agent) return;
    // With no live connection, as in the cloud, nothing else tells the dashboard of the new agent: it is kept here,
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
    const agent = this.state.agents.find((each) => each.id === agentId);
    if (action === "start" && agent && sleepsWhenIdle(agent)) return this.wake(agentId);
    await this.attempt(() => call("POST", `/api/agents/${agentId}/${action}`));
    this.clearRestart(agentId);
    await this.loadSessions(agentId);
  }

  /**
   * Wake an agent in the cloud. The page shows it waking from the press, because the host answers only once the
   * agent is awake. A second press while it wakes does nothing. If waking fails, the reason is kept beside the
   * Wake up button, which comes back.
   */
  private async wake(agentId: string): Promise<void> {
    if (this.state.wakes[agentId]?.failed === null) return;
    this.noteWaking(agentId);
    try {
      await call("POST", `/api/agents/${agentId}/start`);
      this.settle("wake");
    } catch (error) {
      if (isSignedOut(error)) this.set({ phase: "signed-out" });
      this.wakeFailed(agentId, (error as Error).message);
      return;
    }
    // The agent wakes: the dashboard looks now, and goes on looking while it is busy.
    if (this.polling) this.pollNow();
    else void this.pollOnce();
    await this.loadSessions(agentId);
  }

  /** Show an agent in the cloud as waking from now on, such as when a message or a terminal is about to wake it. */
  noteWaking(agentId: string): void {
    const agent = this.state.agents.find((each) => each.id === agentId);
    if (!agent || !sleepsWhenIdle(agent) || agent.state === "running") return;
    if (this.state.wakes[agentId]?.failed === null) return;
    const wake: Wake = { since: Date.now(), failed: null, ...(agent.state === "error" && { fromProblem: true }) };
    this.set({ wakes: { ...this.state.wakes, [agentId]: wake } });
  }

  /** Say beside an agent in the cloud that waking it failed, and why. */
  wakeFailed(agentId: string, reason: string): void {
    if (!this.state.wakes[agentId]) return;
    this.set({ wakes: { ...this.state.wakes, [agentId]: { ...this.state.wakes[agentId]!, failed: reason } } });
  }

  /** Change one of the harness's options, such as the model, at once and for new conversations too. */
  /**
   * In the cloud: think with the workspace's model key, or with the caller's own Claude subscription, which they
   * then sign in to inside the agent's computer. The agent's new view is kept at once, so that its sign-in shows
   * before the next update from the stream. True when it was changed.
   */
  async chooseModelAccount(agentId: string, uses: "subscription" | "workspace-key"): Promise<boolean> {
    const view = await this.attempt(() => call<AgentView>("PUT", `/api/agents/${agentId}/model-account`, { uses }));
    if (!view) return false;
    this.set({ agents: this.state.agents.map((other) => (other.id === agentId ? { ...other, ...view } : other)) });
    return true;
  }

  /** Choose a model from the Model center's list under the chat's message box. A running agent starts again on it. */
  async pickModel(agentId: string, value: string): Promise<void> {
    const view = await this.attempt(() => call<AgentView>("PUT", `/api/agents/${agentId}/model-pick`, { value }));
    if (view) this.set({ agents: this.state.agents.map((other) => (other.id === agentId ? { ...other, ...view } : other)) });
  }

  async setOption(agentId: string, optionId: string, value: string): Promise<void> {
    await this.attempt(() => call("PUT", `/api/agents/${agentId}/options/${encodeURIComponent(optionId)}`, { value }));
  }

  /** Change an agent's setup. True when the change was made. */
  async update(agentId: string, input: UpdateAgentInput): Promise<boolean> {
    const atNextStart =
      input.approvals !== undefined ||
      input.toolchains !== undefined ||
      input.limits !== undefined ||
      input.harnessAccountId !== undefined ||
      input.prTemplate !== undefined;
    if (atNextStart) return this.attemptChange(agentId, () => call("PATCH", `/api/agents/${agentId}`, input));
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
        // With no live connection, as in the cloud, the agent leaves the lists here.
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

  async newSession(agentId: string): Promise<string | undefined> {
    const session = await this.attempt(async () => {
      try {
        return await call<SessionView>("POST", `/api/agents/${agentId}/sessions`);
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
    this.set({
      sessions: {
        ...this.state.sessions,
        [agentId]: [session, ...(this.state.sessions[agentId] ?? [])],
      },
      selectedSession: { ...this.state.selectedSession, [agentId]: session.id },
    });
    return session.id;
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
   * The message box on Home (idea 13, 25 November 2026): start the agent when it is stopped, send the message in a
   * new conversation, then open that conversation. An agent that sleeps in the cloud is woken by the message itself.
   * Says what went wrong, or null once the message has reached the agent; the box then keeps what was typed.
   * Files the person attached on Home go with the message, by the ids their uploads were given.
   */
  async promptFromHome(agentId: string, text: string, onStarting?: () => void, attachments: Attached[] = []): Promise<string | null> {
    const agent = this.state.agents.find((each) => each.id === agentId);
    if (!agent) return "That agent is not here any more.";
    if (agent.state !== "running" && !sleepsWhenIdle(agent)) {
      onStarting?.();
      let view: AgentView;
      try {
        view = await call<AgentView>("POST", `/api/agents/${agentId}/start`);
      } catch (error) {
        if (isSignedOut(error)) this.set({ phase: "signed-out" });
        return `${agent.name} could not be started: ${(error as Error).message}`;
      }
      this.set({ agents: this.state.agents.map((other) => (other.id === agentId ? { ...other, ...view } : other)) });
      this.clearRestart(agentId);
      if (view.state !== "running") return view.error ? `${agent.name} could not be started: ${view.error}` : `${agent.name} did not start.`;
    }
    // Null as the conversation: the message always opens a new one, as a fresh start from Home should.
    const reached = await this.deliver(agentId, text, null, attachments);
    if (reached === null) return `The message did not reach ${agent.name}. It is still in the box.`;
    await this.selectAgent(agentId);
    this.selectSession(agentId, reached);
    return null;
  }

  /**
   * New job as a chat on the Schedule page (owner, 30 November 2026): start the agent when it is stopped, follow its
   * events, and send the message in a new conversation, without leaving the page. Gives the conversation, or what
   * went wrong in a sentence; the box then keeps what was typed.
   */
  async startJobChat(agentId: string, text: string): Promise<{ sessionId: string } | { problem: string }> {
    const agent = this.state.agents.find((each) => each.id === agentId);
    if (!agent) return { problem: "That agent is not here any more." };
    if (agent.state !== "running" && !sleepsWhenIdle(agent)) {
      let view: AgentView;
      try {
        view = await call<AgentView>("POST", `/api/agents/${agentId}/start`);
      } catch (error) {
        if (isSignedOut(error)) this.set({ phase: "signed-out" });
        return { problem: `${agent.name} could not be started: ${(error as Error).message}` };
      }
      this.set({ agents: this.state.agents.map((other) => (other.id === agentId ? { ...other, ...view } : other)) });
      this.clearRestart(agentId);
      if (view.state !== "running") return { problem: view.error ? `${agent.name} could not be started: ${view.error}` : `${agent.name} did not start.` };
    }
    // Followed before the message goes, so that the reply's first events are not missed. It becomes the agent the
    // dashboard follows, without opening its page, so that a lost connection, or the cloud's reading every few
    // seconds, keeps the conversation shown here up to date.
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
  ): Promise<string | null> {
    // A message to an agent asleep in the cloud wakes it, which takes a few seconds: the page says so at once.
    this.noteWaking(agentId);
    const sessions = this.state.sessions[agentId] ?? [];
    const selected = sessions.find((session) => session.id === sessionId);
    // A conversation from before a restart is carried on where the harness can pick it up again.
    const target =
      selected?.live || selected?.resumable ? selected.id : await this.newSession(agentId);
    if (!target) return null;
    // The files went ahead on their own; the message names them by the ids their uploads were given.
    const uploads = attachments.flatMap((each) => (each.id === null ? [] : [each.id]));
    const say = (id: string) => call("POST", `/api/agents/${agentId}/sessions/${id}/prompt`, uploads.length > 0 ? { text, uploads } : { text });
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
        const fresh = await this.newSession(agentId);
        if (fresh) {
          const reached = await this.attempt(async () => {
            await say(fresh);
            return true;
          }, "send");
          if (reached) sent = fresh;
        }
      } else if (isSignedOut(error)) {
        this.set({ phase: "signed-out" });
      } else {
        this.raise((error as Error).message, "send");
      }
    }
    // A message that did not get through wakes nothing.
    if (sent === null && this.state.wakes[agentId]?.failed === null) {
      const { [agentId]: _none, ...rest } = this.state.wakes;
      this.set({ wakes: rest });
    }
    void this.loadSessions(agentId);
    // The agent's answer is coming: where the dashboard asks the host from time to time, it looks now.
    if (sent !== null) this.pollNow();
    return sent;
  }

  /** When a waiting message was last sent to a conversation, until the agent has finished with it. */
  private sentAt = new Map<string, number>();
  /** Conversations with a waiting message on its way, so that two are never sent at once. */
  private sending = new Set<string>();
  private nextWaitingId = 1;

  private clearSentAt(agentId: string): void {
    for (const key of [...this.sentAt.keys()]) if (key.startsWith(`${agentId} `)) this.sentAt.delete(key);
  }

  /** Keep a message until the agent is free in this conversation, then send it. */
  wait(agentId: string, sessionId: string, text: string, attachments: Attached[] = []): void {
    const key = `${agentId} ${sessionId}`;
    const message: WaitingMessage = { id: this.nextWaitingId++, text, ...(attachments.length > 0 && { attachments }) };
    this.set({ waiting: { ...this.state.waiting, [key]: [...(this.state.waiting[key] ?? []), message] } });
    this.sendWaiting(agentId, sessionId);
  }

  /**
   * Send a message into the agent's work now, where its program can read one in the middle of a turn: the agent
   * reads it at its next pause and goes on without stopping. A message the daemon refuses, as for a program that
   * cannot, waits for the end of the turn instead, at the front of the waiting messages. When the turn had already
   * ended, the daemon sent it as an ordinary message, and the waiting messages wait for the reply to it.
   */
  async steer(agentId: string, sessionId: string, text: string): Promise<void> {
    const key = `${agentId} ${sessionId}`;
    const answer = await this.attempt(() =>
      call<{ outcome: "steered" | "sent" }>("POST", `/api/agents/${agentId}/sessions/${sessionId}/steer`, { text }),
    );
    if (answer === undefined) {
      const message: WaitingMessage = { id: this.nextWaitingId++, text };
      this.setWaiting(key, [message, ...(this.state.waiting[key] ?? [])]);
      this.sendWaiting(agentId, sessionId);
      return;
    }
    if (answer.outcome === "sent") this.sentAt.set(key, lastSeq(this.state.events[agentId] ?? []));
    this.pollNow();
  }

  /** Send a waiting message into the agent's work now, out of its turn in the list. */
  steerWaiting(agentId: string, sessionId: string, id: number): void {
    const taken = this.unwait(agentId, sessionId, id);
    if (taken !== null) void this.steer(agentId, sessionId, taken.text);
  }

  /** Take a waiting message back, so that it is never sent. Gives its words, for editing. */
  unwait(agentId: string, sessionId: string, id: number): WaitingMessage | null {
    const key = `${agentId} ${sessionId}`;
    const list = this.state.waiting[key] ?? [];
    const message = list.find((each) => each.id === id);
    if (!message) return null;
    this.setWaiting(key, list.filter((each) => each.id !== id));
    return message;
  }

  private setWaiting(key: string, list: WaitingMessage[]): void {
    const { [key]: _old, ...rest } = this.state.waiting;
    this.set({ waiting: list.length > 0 ? { ...rest, [key]: list } : rest });
  }

  /** Send the first waiting message of a conversation if the agent is free there. */
  private sendWaiting(agentId: string, sessionId: string): void {
    const key = `${agentId} ${sessionId}`;
    const first = this.state.waiting[key]?.[0];
    if (!first || this.sending.has(key)) return;
    if (this.state.agents.find((agent) => agent.id === agentId)?.state !== "running") return;
    const events = this.state.events[agentId] ?? [];
    if (!freeFor(events, sessionId, this.sentAt.get(key) ?? null)) return;
    this.sending.add(key);
    this.sentAt.set(key, lastSeq(events));
    this.setWaiting(key, (this.state.waiting[key] ?? []).filter((each) => each.id !== first.id));
    void this.deliver(agentId, first.text, sessionId, first.attachments ?? []).then((reached) => {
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
      this.setWaiting(key, [first, ...(this.state.waiting[key] ?? [])]);
    });
  }

  /** Delete a conversation and everything said in it. The open one moves to the newest left. */
  async deleteSession(agentId: string, sessionId: string): Promise<void> {
    const done = await this.attempt(async () => {
      await call("DELETE", `/api/agents/${agentId}/sessions/${sessionId}`);
      return true;
    });
    if (!done) return;
    this.setWaiting(`${agentId} ${sessionId}`, []);
    const { [historyKey(agentId, sessionId)]: _gone, ...history } = this.state.history;
    const left = (this.state.sessions[agentId] ?? []).filter((session) => session.id !== sessionId);
    const selected = this.state.selectedSession[agentId] ?? null;
    const newest = [...left].sort((a, b) => b.createdAt - a.createdAt)[0];
    this.set({
      sessions: { ...this.state.sessions, [agentId]: left },
      selectedSession: {
        ...this.state.selectedSession,
        [agentId]: selected === sessionId ? (newest?.id ?? null) : selected,
      },
      events: {
        ...this.state.events,
        [agentId]: (this.state.events[agentId] ?? []).filter((stored) => stored.sessionId !== sessionId),
      },
      history,
    });
  }

  async cancel(agentId: string, sessionId: string): Promise<void> {
    await this.attempt(() =>
      call("POST", `/api/agents/${agentId}/sessions/${sessionId}/cancel`),
    );
  }

  /** Answer a question. `note` says what to change, when a job's question is answered with Ask for changes. */
  /**
   * Answer a question an agent asked. A question is answered once: a second
   * click while the first answer is on its way is not sent, where it used to be
   * refused with "That approval request is no longer waiting." although the
   * first click had worked.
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
    // A Catervas that offers no jobs is not asked for them.
    if (!this.state.offers.jobs) return Promise.resolve([]);
    return call<JobSummary[]>("GET", `/api/groups/${groupId}/jobs`);
  }

  /** An agent's own jobs, for an agent in no workspace. */
  agentJobs(agentId: string): Promise<JobSummary[]> {
    if (!this.state.offers.jobs) return Promise.resolve([]);
    return call<JobSummary[]>("GET", `/api/agents/${agentId}/jobs`);
  }

  // ---- loops: work an agent repeats round after round, on its Loops tab ----

  /** An agent's loops. Throws, so that the tab can say it could not read them. */
  agentLoops(agentId: string): Promise<LoopView[]> {
    if (!this.state.offers.loops) return Promise.resolve([]);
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

  /** Ask the agent to write a loop from the person's words. Opens the conversation in which it does. */
  async describeLoop(agentId: string, words: string): Promise<void> {
    const { sessionId } = await call<{ sessionId: string }>("POST", `/api/agents/${agentId}/loops/describe`, { words });
    await this.loadSessions(agentId).catch(() => undefined);
    this.selectSession(agentId, sessionId);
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

  /** Give a job's own connector the keys it needs, kept by the job for its runs alone. */
  setJobKeys(jobId: string, name: string, values: Record<string, string>): Promise<JobDetail> {
    return call<JobDetail>("PUT", `/api/jobs/${jobId}/connectors/${encodeURIComponent(name)}/keys`, values);
  }

  /** Switch a job on or off at once, from the Jobs screen. */
  async switchJobById(jobId: string, on: boolean): Promise<JobDetail | undefined> {
    return this.attempt(() => call<JobDetail>("PUT", `/api/jobs/${jobId}/switch`, { on }));
  }

  /** Start a run of a job straight away. */
  async runJobById(jobId: string): Promise<boolean> {
    return (await this.attempt(() => call("POST", `/api/jobs/${jobId}/run`))) !== undefined;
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

  /** Draw a job on one of the workspace's whiteboards, by its id, or on a new one when the id is null. */
  async drawJob(jobId: string, groupId: string, boardId: string | null): Promise<JobDetail | undefined> {
    return this.attempt(async () => {
      let board = boardId;
      if (board === null) {
        const made = await call<BoardView>("POST", `/api/groups/${groupId}/boards`, {});
        this.keepBoard(made);
        board = made.scope.id;
      }
      return call<JobDetail>("PUT", `/api/jobs/${jobId}/drawing`, { board });
    });
  }

  /** Take a job's drawing off its whiteboard. The job stays as it is. */
  async removeJobDrawing(jobId: string): Promise<JobDetail | undefined> {
    return this.attempt(() => call<JobDetail>("DELETE", `/api/jobs/${jobId}/drawing`));
  }

  /** Switch a job on, so that it wakes up on its schedule, or off. */
  async switchJob(scope: BoardScope, workflowId: string, on: boolean): Promise<void> {
    await this.attempt(() => call("PUT", `${jobPath(scope, workflowId)}`, { on }));
  }

  /** Start a run of a job straight away, whatever its schedule says. */
  async runJob(scope: BoardScope, workflowId: string): Promise<void> {
    await this.attempt(() => call("POST", `${jobPath(scope, workflowId)}/run`));
  }

  async stopRun(runId: string): Promise<void> {
    await this.attempt(() => call("POST", `/api/job-runs/${runId}/stop`));
  }

  /** The runs of one job, newest first. Fails quietly with none, for a job that has just been deleted. */
  async jobRuns(scope: BoardScope, workflowId: string): Promise<JobRunView[]> {
    try {
      return await call<JobRunView[]>("GET", `${jobPath(scope, workflowId)}/runs`);
    } catch {
      return [];
    }
  }

  /** What an agent is serving right now. Fails quietly: it is asked for again a few seconds later. */
  async previews(agentId: string): Promise<{ port: number; url: string }[]> {
    try {
      const found = await call<{ port: number; url: string }[]>("GET", `/api/agents/${agentId}/previews`);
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

  async setConnectorKeys(
    agentId: string,
    name: string,
    secrets: Record<string, string>,
  ): Promise<void> {
    // The daemon restarts the running agents itself, so no change is left waiting.
    await this.attempt(() => call("PUT", `${base(agentId)}/connectors/${name}/keys`, { secrets }));
  }

  /** Sign an agent's harness in by one of the ways it offers. Waits while the person finishes. */
  async harnessSignIn(agentId: string, methodId: string): Promise<boolean> {
    const done = await this.attempt(() =>
      call("POST", `/api/agents/${agentId}/harness/sign-in`, { methodId }),
    );
    return done !== undefined;
  }

  /**
   * Start OpenRouter's sign-in for an agent: the page opens in a new tab, and OpenRouter sends the browser back to
   * Catervas, which saves the key as an account. A tab opened before the address is known keeps the browser from
   * blocking it as a popup.
   */
  async openRouterSignIn(agentId: string): Promise<void> {
    const tab = window.open("", "_blank");
    const answer = await this.attempt(() => call<{ url: string }>("POST", `/api/agents/${agentId}/harness/openrouter`));
    if (answer && tab) tab.location.href = answer.url;
    else tab?.close();
  }

  /** In the cloud: start a ChatGPT sign-in inside a Goose agent's container. Gives the sign-in page, once known. */
  async cloudChatGptSignIn(agentId: string): Promise<string | null> {
    const answer = await this.attempt(() => call<{ page: string | null }>("POST", `/api/agents/${agentId}/harness/chatgpt`));
    return answer?.page ?? null;
  }

  /** In the cloud: start a ChatGPT sign-in with a device code, run inside the agent's computer. */
  async cloudChatGptDevice(agentId: string): Promise<{ userCode: string; verificationUrl: string; expiresAt: number } | undefined> {
    return this.attempt(() => call<{ userCode: string; verificationUrl: string; expiresAt: number }>("POST", `/api/agents/${agentId}/harness/chatgpt/device`), "chatgpt-device");
  }

  /** How a ChatGPT sign-in with a device code stands. Nothing when it cannot be read just now. */
  async cloudChatGptDeviceStatus(agentId: string): Promise<{ status: "none" | "waiting" | "done" | "failed"; error?: string } | undefined> {
    try {
      return await call<{ status: "none" | "waiting" | "done" | "failed"; error?: string }>("GET", `/api/agents/${agentId}/harness/chatgpt/device`);
    } catch {
      return undefined;
    }
  }

  /** In the cloud: cancel a ChatGPT sign-in under way, in either way, so that another can be chosen. */
  async cloudChatGptCancel(agentId: string): Promise<boolean> {
    const answer = await this.attempt(() => call("DELETE", `/api/agents/${agentId}/harness/chatgpt`));
    return answer !== undefined;
  }

  /** In the cloud: pass on the address ChatGPT sent the browser to (localhost:1455) to the agent's container. */
  async returnChatGptSignIn(agentId: string, address: string): Promise<boolean> {
    const answer = await this.attempt(() => call("POST", `/api/agents/${agentId}/harness/chatgpt/return`, { address }));
    return answer !== undefined;
  }

  /** Leave a sign-in that the agent's harness keeps itself, such as ChatGPT for Goose. */
  async signOutOfHarness(agentId: string, methodId: string): Promise<void> {
    await this.attemptChange(agentId, () => call("DELETE", `/api/agents/${agentId}/harness/sign-in/${methodId}`));
  }

  /** Give an agent's harness a key, or take it away with null. */
  async setHarnessKey(agentId: string, key: string | null): Promise<void> {
    await this.attemptChange(agentId, () => call("PUT", `/api/agents/${agentId}/harness/key`, { key }));
  }

  /** The harness's own instructions and settings files for an agent, with their text. */
  async harnessFiles(agentId: string): Promise<HarnessFileView[]> {
    return (await this.attempt(() => call<HarnessFileView[]>("GET", `/api/agents/${agentId}/files`))) ?? [];
  }

  /** Save one of those files. Gives back all of them as they now are, or nothing if it failed. */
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
  askFirstUse(asking: boolean): void {
    this.set({ askingFirstUse: asking });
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
      const response = await fetch("/api/voice/transcribe", {
        method: "POST",
        headers: { "content-type": recording.type || "audio/webm" },
        body: recording,
      });
      const data = (await response.json().catch(() => ({}))) as { text?: string; error?: string };
      if (response.status === 401) this.set({ phase: "signed-out" });
      if (!response.ok) return { error: data.error ?? "The recording could not be turned into text." };
      return { text: data.text ?? "" };
    } catch {
      return { error: NOT_ANSWERING };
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

  /** Catervas's own look over this computer: what works and what needs attention. */
  setupCheck(): Promise<Finding[] | { error: string }> {
    return this.fetchForPage<Finding[]>("/api/doctor");
  }

  /** The backups kept on this computer, newest first. */
  backups(): Promise<BackupInfo[] | { error: string }> {
    return this.fetchForPage<BackupInfo[]>("/api/backups");
  }

  /** Make a backup now. It is safe while agents are running. */
  makeBackup(): Promise<BackupInfo | undefined> {
    return this.attempt(() => call<BackupInfo>("POST", "/api/backups"));
  }

  /** Open one of a workspace's whiteboards. */
  showBoard(boardId: string): void {
    const group = this.state.groups.find((each) => each.boards.some((board) => board.id === boardId));
    if (!group) return;
    this.set({ page: "board", settingsPanel: null, selectedGroupId: group.id, selectedBoardId: boardId });
  }

  /** Make a new whiteboard in a workspace and open it. */
  createBoard(groupId: string): Promise<void> {
    // A double click makes one whiteboard, not two.
    return this.once.run(`board:${groupId}`, () => this.makeBoard(groupId));
  }

  private async makeBoard(groupId: string): Promise<void> {
    const board = await this.attempt(() => call<BoardView>("POST", `/api/groups/${groupId}/boards`, {}));
    if (!board) return;
    this.keepBoard(board);
    // The new board is in the workspace's list once the live message about it
    // has arrived, which may be after this answer.
    const group = this.state.groups.find((each) => each.id === groupId);
    if (group && !group.boards.some((each) => each.id === board.scope.id)) {
      const listed = { id: board.scope.id, name: board.title, workflows: 0 };
      this.set({
        groups: this.state.groups.map((each) => (each.id === groupId ? { ...each, boards: [...each.boards, listed] } : each)),
      });
    }
    this.showBoard(board.scope.id);
  }

  async renameBoard(boardId: string, name: string): Promise<void> {
    await this.attempt(() => call("PATCH", `/api/boards/board/${encodeURIComponent(boardId)}`, { name }));
  }

  /** Delete one of a workspace's whiteboards, with everything drawn on it, for good. */
  async deleteBoard(boardId: string): Promise<void> {
    await this.attempt(() => call("DELETE", `/api/boards/board/${encodeURIComponent(boardId)}`));
  }

  /** Fetch a whiteboard, so it is in the store. Saves made elsewhere arrive by themselves after that. */
  async loadBoard(scope: BoardScope): Promise<BoardView | undefined> {
    const board = await this.attempt(() => call<BoardView>("GET", boardPath(scope)));
    if (board) this.keepBoard(board);
    return board;
  }

  /**
   * For the dashboards: fetch whiteboards and agents' conversations that are
   * not in the store yet, in the background. A failure here shows no message,
   * because the dashboard simply shows less, and nothing the person opened
   * changes: an agent's open conversation stays as it was.
   */
  async peek(scopes: BoardScope[], agentIds: string[]): Promise<void> {
    const boards = scopes
      .filter((scope) => !this.state.boards[`${scope.kind}:${scope.id}`])
      .map(async (scope) => {
        try {
          this.keepBoard(await call<BoardView>("GET", boardPath(scope)));
        } catch {
          // The dashboard shows the jobs it could read.
        }
      });
    // Conversations are fetched again each time a dashboard opens, because one
    // can begin away from the dashboard, from Discord or Slack. Boards need no
    // second fetch: once loaded, every save reaches the store by itself.
    const sessions = agentIds.map(async (agentId) => {
        try {
          const list = await call<SessionView[]>("GET", `/api/agents/${agentId}/sessions`);
          this.set({ sessions: { ...this.state.sessions, [agentId]: list } });
        } catch {
          // The dashboard shows the conversations it could read.
        }
      });
    await Promise.all([...boards, ...sessions]);
  }

  /**
   * Save a whiteboard, made on the given version. Returns the board as saved,
   * or nothing if the save failed or was refused because another tab saved first.
   */
  async saveBoard(scope: BoardScope, doc: BoardDoc, version: number): Promise<BoardView | "changed" | undefined> {
    // A save refused because someone saved since is not a problem to show: the
    // board puts its change on top of the newer version and saves again.
    let changed = false;
    const board = await this.attempt(async () => {
      try {
        return await call<BoardView>("PUT", boardPath(scope), { doc, version });
      } catch (error) {
        if (error instanceof HttpError && error.status === 409) {
          changed = true;
          return undefined;
        }
        throw error;
      }
    });
    if (changed) return "changed";
    if (board) this.keepBoard(board);
    return board;
  }

  /**
   * Save a whiteboard as the page closes. The browser finishes sending it after
   * the page has gone, for a board of up to 64 kB, which is the browser's limit
   * for this; a larger board is sent the ordinary way and may not arrive.
   */
  saveBoardOnLeave(scope: BoardScope, doc: BoardDoc, version: number): void {
    const body = JSON.stringify({ doc, version });
    void fetch(boardPath(scope), {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body,
      keepalive: body.length < 60_000,
    }).catch(() => undefined);
  }

  /** Keep a board unless the store already has a later version of it. */
  private keepBoard(board: BoardView): void {
    const key = `${board.scope.kind}:${board.scope.id}`;
    const known = this.state.boards[key];
    if (known && known.version > board.version) return;
    this.set({ boards: { ...this.state.boards, [key]: board } });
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

  /** Open a workspace's page (a group, in the code), on one workspace if it is named, and on its overview. */
  showGroup(groupId: string | null, tab: WorkspaceTab = "overview"): void {
    this.set({ page: "groups", settingsPanel: null, workspaceTab: tab, openJobId: null, openDesignSystem: null, ...(groupId !== null && { selectedGroupId: groupId }) });
    if ((tab === "board" || tab === "list") && groupId !== null) void this.loadKanban(groupId);
  }

  /** Open one card of a workspace's board, from outside the board, such as from Waiting on you. */
  openBoardCard(groupId: string, cardId: string): void {
    this.set({ cardToOpen: { groupId, cardId } });
    this.showGroup(groupId, "board");
  }

  /** Make a card in the first column of a workspace's board and open it, as the command bar's "New card" does. */
  async addCardAndOpen(groupId: string, title: string): Promise<void> {
    if (!this.state.kanban[groupId]) await this.loadKanban(groupId);
    const first = this.state.kanban[groupId]?.columns[0];
    if (!first) return;
    const made = await this.addKanbanCard(groupId, { title, columnId: first.id });
    if (made) this.openBoardCard(groupId, made.id);
  }

  /** A board opened a card in its window, or closed it with null. */
  noteOpenCard(card: { groupId: string; cardId: string } | null): void {
    const now = this.state.openCard;
    if (now?.groupId === card?.groupId && now?.cardId === card?.cardId) return;
    this.set({ openCard: card });
  }

  /**
   * The top-level cards of a workspace's board whose title or description holds the words, for the command bar. The
   * board the dashboard shows is left as it is.
   */
  async searchCards(groupId: string, words: string): Promise<KanbanCardView[]> {
    try {
      const board = await call<KanbanBoard>("GET", `/api/groups/${groupId}/kanban?${new URLSearchParams({ search: words.slice(0, 200) })}`);
      return board.cards.filter((card) => card.parentId === null);
    } catch {
      return [];
    }
  }

  /**
   * The pages of a workspace whose name or text holds the words, best first, each with the line that holds them, for
   * the command bar (card kcard_c288074ce2).
   */
  async searchPageText(groupId: string, words: string): Promise<PageTextHit[]> {
    try {
      const answer = await call<{ pages: PageTextHit[] }>("GET", `/api/groups/${groupId}/pages/search?${new URLSearchParams({ words: words.slice(0, 200) })}`);
      return answer.pages;
    } catch {
      return [];
    }
  }

  /** The board has opened the card it was asked to open. */
  cardOpened(): void {
    if (this.state.cardToOpen !== null) this.set({ cardToOpen: null });
  }

  /** Show another tab of the workspace page that is open. */
  setWorkspaceTab(tab: WorkspaceTab): void {
    this.set({ workspaceTab: tab, openJobId: null, openDesignSystem: null });
    if ((tab === "board" || tab === "list") && this.state.selectedGroupId !== null) void this.loadKanban(this.state.selectedGroupId);
  }

  /**
   * Open one design system of the workspace's Design System, or the library of them all with null. With `replace`, as
   * after a delete or a link to a design system that is gone, the address is replaced instead of adding a step, so
   * that Back never returns to a design system that is no longer there.
   */
  openDesignSystem(systemId: string | null, replace = false): void {
    if (this.state.openDesignSystem === systemId) return;
    if (replace) this.byItselfDo(() => this.set({ openDesignSystem: systemId }));
    else this.set({ openDesignSystem: systemId });
  }

  /** A workspace's mailbox changed: the Email place reads what it shows again. */
  emailChanged(groupId: string): void {
    this.set({ emailChanges: { ...this.state.emailChanges, [groupId]: (this.state.emailChanges[groupId] ?? 0) + 1 } });
    // Mail kept for a place that is not open is read again now, so that coming back to the place reads nothing.
    if (groupId !== this.mailOpen) this.checkKeptMail(groupId);
  }

  /** What the Email place read, kept while the dashboard is open, so that coming back to it shows the mailbox at once. */
  readonly mail = new MailKeeper();

  /** The workspace whose Email place is open, which reads what it shows itself, or null. */
  private mailOpen: string | null = null;
  private mailTimer: ReturnType<typeof setInterval> | null = null;
  /** Workspaces whose kept mail is being read in the background. */
  private readonly mailReading = new Set<string>();
  /** When a background read of each workspace's mail last failed, so that it is tried again a minute later. */
  private readonly mailFailed = new Map<string, number>();

  /**
   * The Email place of a workspace opened, or closed with null. From its first opening, every kept mailbox is
   * checked for new email once a minute in the background, until the dashboard closes.
   */
  showingMail(groupId: string | null): void {
    this.mailOpen = groupId;
    if (this.mailTimer === null) this.mailTimer = setInterval(() => this.checkAllKeptMail(), MAIL_TICK);
  }

  private checkAllKeptMail(): void {
    for (const groupId of this.mail.groups()) this.checkKeptMail(groupId);
  }

  /** Read a workspace's kept mail again in the background, when a minute has passed or it changed while away. */
  private checkKeptMail(groupId: string): void {
    if (!this.state.offers.email || this.state.phase !== "ready" || this.state.connection === "lost" || this.mailReading.has(groupId)) return;
    const now = Date.now();
    const failed = this.mailFailed.get(groupId);
    if (failed !== undefined && now - failed < MAIL_CHECK_EVERY) return;
    const changes = this.state.emailChanges[groupId] ?? 0;
    const due = this.mail.due(groupId, changes, now, this.mailOpen === groupId);
    if (!due) return;
    this.mailReading.add(groupId);
    void this.readKeptMail(groupId, changes, now, due).finally(() => this.mailReading.delete(groupId));
  }

  /**
   * Read the folders, the list the place shows or would show on coming back, and when it changed, the email open.
   * This happens without the person asking, so a failure shows nothing and is tried again a minute later, and
   * nothing here ever starts a sign-in.
   */
  private async readKeptMail(groupId: string, changes: number, now: number, due: MailRefresh): Promise<void> {
    const quietly = <T>(read: () => Promise<T>): Promise<T | undefined> => read().catch(() => undefined);
    // What was read for a later change of the mailbox is never replaced by this older read.
    const newer = (kept: { at: number } | null) => kept !== null && kept.at > changes;
    const view = await quietly(() => call<MailboxView>("GET", `/api/groups/${groupId}/email${due.fresh ? "?fresh=1" : ""}`));
    // A mailbox still signed in that Microsoft did not answer for comes with a note and no folders: the kept one
    // stays, rather than an empty place. A sign-in Microsoft ended is kept, so that the place says so.
    if (!view || failedRead(view)) {
      this.mailFailed.set(groupId, now);
      return;
    }
    this.mailFailed.delete(groupId);
    if (!newer(this.mail.view(groupId))) this.mail.keepView(groupId, changes, view, now);
    if (view.signedIn) {
      let done = true;
      const place = this.mail.place(groupId);
      if (place.box !== null) {
        const folder = isFolder(place.box);
        const filter = folder ? place.filter : "all";
        const search = folder ? place.search : "";
        const key = listKey(place.box, filter, search);
        const read = await quietly(() => this.readMailList(groupId, place.box as string, folder ? { unread: filter === "unread", agents: filter === "agents", search } : {}));
        const kept = this.mail.list(groupId, key);
        if (read && !newer(kept)) this.mail.keepList(groupId, key, changes, joinFirstPage(read, kept, changes), now);
        // A list that could not be read stays older than the check, so the check is not counted as done.
        if (!read) {
          this.mailFailed.set(groupId, now);
          done = false;
        }
      }
      if (due.message && place.openId !== null) {
        const openId = place.openId;
        const read = await quietly(() => call<MailMessageView>("POST", `/api/groups/${groupId}/email/message`, { id: openId }));
        if (read && !newer(this.mail.message(groupId, openId))) this.mail.keepMessage(groupId, openId, changes, read, now);
        if (!read) this.mailFailed.set(groupId, now);
      }
      if (due.fresh && done) this.mail.keepChecked(groupId, now);
    }
    this.set({ mailChecks: { ...this.state.mailChecks, [groupId]: (this.state.mailChecks[groupId] ?? 0) + 1 } });
  }

  /** The workspace's mailbox: whether one is connected, its account, folders and what agents may do. */
  loadMailbox(groupId: string): Promise<MailboxView | undefined> {
    if (!this.state.offers.email) return Promise.resolve(undefined);
    return this.attempt(() => call<MailboxView>("GET", `/api/groups/${groupId}/email`), "loadMailbox");
  }

  private readMailList(groupId: string, box: string, options: { unread?: boolean; agents?: boolean; search?: string; page?: string | null }): Promise<MailListView> {
    const query = new URLSearchParams({ box });
    if (options.unread) query.set("unread", "1");
    if (options.agents) query.set("agents", "1");
    if (options.search) query.set("search", options.search);
    if (options.page) query.set("page", options.page);
    return call<MailListView>("GET", `/api/groups/${groupId}/email/messages?${query}`);
  }

  /** One list of the Email place: a folder, the agents' drafts, the emails waiting to send, or the flagged ones. */
  loadMailList(groupId: string, box: string, options: { unread?: boolean; agents?: boolean; search?: string; page?: string | null } = {}): Promise<MailListView | undefined> {
    return this.attempt(() => this.readMailList(groupId, box, options), "loadMailList");
  }

  loadMailMessage(groupId: string, id: string): Promise<MailMessageView | undefined> {
    return this.attempt(() => call<MailMessageView>("POST", `/api/groups/${groupId}/email/message`, { id }), "loadMailMessage");
  }

  /* ---------- The person's own apps with each service ---------- */

  /** Called when the steps for registering an app are closed: with the tab the save opened, or null when cancelled. */
  private appSetupDone: ((result: { tab: Window | null } | null) => void) | null = null;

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
    if (update) this.set({ update });
  }

  /** Read the apps again, waiting at most two seconds, so that a press still counts as the person's when the sign-in tab opens. */
  private async ownAppsAgain(): Promise<void> {
    await Promise.race([this.loadOwnApps(), new Promise((settle) => setTimeout(settle, 2000))]);
  }

  /** True when the person must register an app with this service before signing in to it. */
  needsApp(provider: AppProvider): boolean {
    return needsOwnApp(this.state.offers.ownApps, this.state.ownApps, provider);
  }

  /**
   * Show the numbered steps for registering an app with a service. It settles once the app is saved, with the
   * sign-in tab that the press of "Save and sign in" opened, or with null when the person closes the steps.
   */
  setUpApp(provider: AppProvider, signsIn = true): Promise<{ tab: Window | null } | null> {
    this.appSetupDone?.(null);
    this.set({ appSetup: { provider, signsIn } });
    return new Promise((settle) => {
      this.appSetupDone = settle;
    });
  }

  /** Close the steps for registering an app, saying how they ended. */
  finishAppSetup(result: { tab: Window | null } | null): void {
    const done = this.appSetupDone;
    this.appSetupDone = null;
    this.set({ appSetup: null });
    done?.(result);
  }

  /** Keep an app the person registered. Answers with the reason when Catervas refuses it. */
  async saveOwnApp(provider: AppProvider, clientId: string, clientSecret?: string): Promise<{ error?: string }> {
    try {
      const saved = await call<OwnAppView>("PUT", `/api/own-apps/${provider}`, { clientId, ...(clientSecret !== undefined && { clientSecret }) });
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

  /** The tab for a Google sign-in that belongs to a workspace rather than a connector, such as Visibility's. */
  googleSignInTab(): Promise<Window | null | undefined> {
    return this.signInTab("google");
  }

  /**
   * The tab for a service's sign-in page. The tab is opened at once, while the press still counts as the
   * person's; where the person must register an app first, the steps are shown, and the press that saves the app
   * opens it. Undefined when the person closed the steps.
   */
  private async signInTab(provider: AppProvider | null, opened?: Window | null): Promise<Window | null | undefined> {
    // What catervas.com is ready for may have changed since the dashboard was opened: asked again, briefly, first.
    if (provider && this.needsApp(provider)) await this.ownAppsAgain();
    if (provider && this.needsApp(provider)) {
      opened?.close();
      const done = await this.setUpApp(provider);
      return done ? done.tab : undefined;
    }
    return opened === undefined ? window.open("about:blank", "_blank") : opened;
  }


  async signInMailbox(groupId: string): Promise<void> {
    const tab = await this.signInTab("microsoft");
    if (tab === undefined) return;
    const started = await this.attempt(async () => ({ url: checkedSignInPage((await call<{ url: string }>("POST", `/api/groups/${groupId}/email/sign-in`)).url) }), "signInMailbox");
    if (!started) tab?.close();
    else if (tab) tab.location.href = started.url;
    else window.location.href = started.url;
  }

  /* ---------- Email with the workspace's own domains (EmailDomains.tsx) ---------- */

  /**
   * The addresses of a workspace's own domains, for a job that wakes for each email (card kcard_716c18fa97). Quiet:
   * none, and no message, where they cannot be read.
   */
  async domainAddresses(groupId: string): Promise<string[]> {
    const view = await call<DomainMailView>("GET", `/api/groups/${groupId}/email/domains`).catch(() => undefined);
    return view ? view.domains.flatMap((domain) => domain.aliases.map((alias) => alias.address)) : [];
  }

  /**
   * Whether this Catervas offers the workspace's Outlook mailbox, for a job that wakes for each email. Catervas Cloud
   * has only the own domains (card kcard_41b154077c). Quiet: null, and no message, where it cannot be read, so that a
   * job that watches Outlook keeps its choice.
   */
  async outlookOffered(groupId: string): Promise<boolean | null> {
    if (!this.state.offers.email) return false;
    const view = await call<MailboxView>("GET", `/api/groups/${groupId}/email`).catch(() => undefined);
    return view ? view.offered === true : null;
  }

  loadDomains(groupId: string): Promise<DomainMailView | undefined> {
    return this.attempt(() => call<DomainMailView>("GET", `/api/groups/${groupId}/email/domains`), "loadDomains");
  }

  /** Sign the workspace in to its own Cloudflare account, through catervas.com, in a new tab. */
  async signInCloudflare(groupId: string): Promise<void> {
    const tab = window.open("about:blank", "_blank");
    const started = await this.attempt(async () => ({ url: checkedSignInPage((await call<{ url: string }>("POST", `/api/groups/${groupId}/email/domains/sign-in`)).url) }), "signInCloudflare");
    if (!started) tab?.close();
    else if (tab) tab.location.href = started.url;
    else window.location.href = started.url;
  }

  signOutCloudflare(groupId: string): Promise<DomainMailView | undefined> {
    return this.attempt(() => call<DomainMailView>("DELETE", `/api/groups/${groupId}/email/domains/sign-in`), "signOutCloudflare");
  }

  loadZones(groupId: string): Promise<{ zones: CloudflareZone[] } | undefined> {
    return this.attempt(() => call<{ zones: CloudflareZone[] }>("GET", `/api/groups/${groupId}/email/domains/zones`), "loadZones");
  }

  /** Add a domain. Its refusal, such as a domain that already receives mail elsewhere, is answered, not raised. */
  async addDomain(groupId: string, name: string): Promise<{ view?: DomainMailView; refused?: string }> {
    try {
      return { view: await call<DomainMailView>("POST", `/api/groups/${groupId}/email/domains`, { name }) };
    } catch (error) {
      if (isSignedOut(error)) {
        this.set({ phase: "signed-out" });
        return {};
      }
      return { refused: (error as Error).message };
    }
  }

  checkDomains(groupId: string): Promise<DomainMailView | undefined> {
    return this.attempt(() => call<DomainMailView>("POST", `/api/groups/${groupId}/email/domains/check`), "checkDomains");
  }

  removeDomain(groupId: string, domainId: string): Promise<DomainMailView | undefined> {
    return this.attempt(() => call<DomainMailView>("DELETE", `/api/groups/${groupId}/email/domains/${domainId}`), "removeDomain");
  }

  async addAlias(groupId: string, domainId: string, name: string, readers: string[] | null): Promise<{ view?: DomainMailView; refused?: string }> {
    try {
      return { view: await call<DomainMailView>("POST", `/api/groups/${groupId}/email/domains/${domainId}/aliases`, { name, readers }) };
    } catch (error) {
      if (isSignedOut(error)) {
        this.set({ phase: "signed-out" });
        return {};
      }
      return { refused: (error as Error).message };
    }
  }

  setAliasReaders(groupId: string, aliasId: string, readers: string[] | null): Promise<DomainMailView | undefined> {
    return this.attempt(() => call<DomainMailView>("PUT", `/api/groups/${groupId}/email/aliases/${aliasId}`, { readers }), "setAliasReaders");
  }

  removeAlias(groupId: string, aliasId: string): Promise<DomainMailView | undefined> {
    return this.attempt(() => call<DomainMailView>("DELETE", `/api/groups/${groupId}/email/aliases/${aliasId}`), "removeAlias");
  }

  loadAliasMail(groupId: string, aliasId: string, options: { before?: number; search?: string } = {}): Promise<DomainEmailList | undefined> {
    const query = new URLSearchParams({
      ...(options.before !== undefined && { before: String(options.before) }),
      ...(options.search && { search: options.search }),
    }).toString();
    return this.attempt(() => call<DomainEmailList>("GET", `/api/groups/${groupId}/email/aliases/${aliasId}/messages${query ? `?${query}` : ""}`), "loadAliasMail");
  }

  openDomainEmail(groupId: string, id: string): Promise<DomainEmailView | undefined> {
    return this.attempt(() => call<DomainEmailView>("GET", `/api/groups/${groupId}/email/domain-messages/${id}`), "openDomainEmail");
  }

  markDomainEmail(groupId: string, id: string, unread: boolean): Promise<unknown> {
    return this.attempt(() => call("PATCH", `/api/groups/${groupId}/email/domain-messages/${id}`, { unread }), "markDomainEmail");
  }

  deleteDomainEmail(groupId: string, id: string): Promise<unknown> {
    return this.attempt(() => call("DELETE", `/api/groups/${groupId}/email/domain-messages/${id}`), "deleteDomainEmail");
  }

  async signOutMailbox(groupId: string): Promise<MailboxView | undefined> {
    const view = await this.attempt(() => call<MailboxView>("DELETE", `/api/groups/${groupId}/email/sign-in`), "signOutMailbox");
    if (view) this.emailChanged(groupId);
    return view;
  }

  async setMailboxSettings(groupId: string, change: Partial<MailboxSettings>): Promise<MailboxView | undefined> {
    return this.attempt(() => call<MailboxView>("PUT", `/api/groups/${groupId}/email/settings`, change), "setMailboxSettings");
  }

  /** Write an email: a new one, a reply or a forward, sent at once or kept as a draft. */
  async composeMail(
    groupId: string,
    email: { to: string[]; cc?: string[]; subject?: string; body: string; replyTo?: string | null; replyAll?: boolean; forward?: string | null; send: boolean },
  ): Promise<boolean> {
    const made = await this.attempt(() => call("POST", `/api/groups/${groupId}/email/compose`, email), "composeMail");
    return made !== undefined;
  }

  async changeMailDraft(groupId: string, change: { id: string; to?: string[]; cc?: string[]; subject?: string; body?: string }): Promise<boolean> {
    return (await this.attempt(() => call("PATCH", `/api/groups/${groupId}/email/drafts`, change), "changeMailDraft")) !== undefined;
  }

  async sendMailDraft(groupId: string, id: string): Promise<boolean> {
    return (await this.attempt(() => call("POST", `/api/groups/${groupId}/email/drafts/send`, { id }), "sendMailDraft")) !== undefined;
  }

  async deleteMailDraft(groupId: string, id: string): Promise<boolean> {
    return (await this.attempt(() => call("POST", `/api/groups/${groupId}/email/drafts/delete`, { id }), "deleteMailDraft")) !== undefined;
  }

  async archiveMail(groupId: string, id: string): Promise<boolean> {
    return (await this.attempt(() => call("POST", `/api/groups/${groupId}/email/archive`, { id }), "archiveMail")) !== undefined;
  }

  async markMail(groupId: string, id: string, change: { read?: boolean; flagged?: boolean }): Promise<boolean> {
    return (await this.attempt(() => call("POST", `/api/groups/${groupId}/email/mark`, { id, ...change }), "markMail")) !== undefined;
  }
  /* ---------- A workspace's board of cards ("Board"; "kanban" in the code) ---------- */

  /** Read who is using this dashboard and the people of these workspaces. A part that cannot be read stays as it was. */
  async loadPeople(groupIds: string[]): Promise<void> {
    const [me, ...lists] = await Promise.all([
      call<Me>("GET", "/api/me").catch(() => null),
      ...groupIds.map((groupId) => call<Members>("GET", `/api/groups/${groupId}/members`).catch(() => null)),
    ]);
    const people = { ...this.state.people };
    groupIds.forEach((groupId, at) => {
      const list = lists[at];
      if (list) people[groupId] = list;
    });
    this.set({ ...(me && { me }), people });
  }

  /** Read a workspace's Model center. */
  async loadModelCenter(groupId: string): Promise<boolean> {
    const view = await call<ModelCenterView>("GET", `/api/groups/${groupId}/model-center`).catch(() => null);
    if (view) this.keepModelCenter(groupId, view);
    return view !== null;
  }

  private keepModelCenter(groupId: string, view: ModelCenterView): void {
    this.set({ modelCenters: { ...this.state.modelCenters, [groupId]: view } });
  }

  /** A change to a Model center: the answer is the Model center as it is now. Problems show as for any change. */
  private async changeModelCenter(groupId: string, action: () => Promise<ModelCenterView>, from: string): Promise<boolean> {
    const view = await this.attempt(action, from);
    if (view) this.keepModelCenter(groupId, view);
    return view !== undefined;
  }

  /** Save a pasted key. The answer is null when it was saved, or Catervas's reason for refusing it, shown beside the box. */
  async addModelKey(groupId: string, key: string, kind?: ModelSourceKind, label?: string): Promise<string | null> {
    try {
      this.keepModelCenter(groupId, await call<ModelCenterView>("POST", `/api/groups/${groupId}/model-center/keys`, { key, ...(kind && { kind }), ...(label && { label }) }));
      return null;
    } catch (error) {
      if (isSignedOut(error)) this.set({ phase: "signed-out" });
      return (error as Error).message;
    }
  }

  addChatGptPlan(groupId: string): Promise<boolean> {
    // The sign-in page shows in the Model center while the request waits, through the live connection.
    setTimeout(() => void this.loadModelCenter(groupId), 1500);
    setTimeout(() => void this.loadModelCenter(groupId), 4000);
    return this.changeModelCenter(groupId, () => call<ModelCenterView>("POST", `/api/groups/${groupId}/model-center/chatgpt`, {}), "addChatGptPlan");
  }

  /** End a ChatGPT sign-in for the Model center under way (Catervas Cloud's device code). */
  cancelChatGptPlan(groupId: string): Promise<boolean> {
    return this.changeModelCenter(groupId, () => call<ModelCenterView>("DELETE", `/api/groups/${groupId}/model-center/chatgpt`), "cancelChatGptPlan");
  }

  renameModelSource(groupId: string, sourceId: string, label: string): Promise<boolean> {
    return this.changeModelCenter(groupId, () => call<ModelCenterView>("PATCH", `/api/groups/${groupId}/model-center/sources/${sourceId}`, { label }), "renameModelSource");
  }

  tryModelSourceAgain(groupId: string, sourceId: string): Promise<boolean> {
    return this.changeModelCenter(groupId, () => call<ModelCenterView>("PATCH", `/api/groups/${groupId}/model-center/sources/${sourceId}`, { tryAgain: true }), "tryModelSourceAgain");
  }

  removeModelSource(groupId: string, sourceId: string): Promise<boolean> {
    return this.changeModelCenter(groupId, () => call<ModelCenterView>("DELETE", `/api/groups/${groupId}/model-center/sources/${sourceId}`), "removeModelSource");
  }

  setModelOrder(groupId: string, order: string[]): Promise<boolean> {
    // Shown at once, so that a move does not wait for the answer.
    const held = this.state.modelCenters[groupId];
    if (held) this.keepModelCenter(groupId, { ...held, order });
    return this.changeModelCenter(groupId, () => call<ModelCenterView>("PUT", `/api/groups/${groupId}/model-center/order`, { order }), "setModelOrder");
  }

  setModelAtLimit(groupId: string, atLimit: ModelAtLimit): Promise<boolean> {
    const held = this.state.modelCenters[groupId];
    if (held) this.keepModelCenter(groupId, { ...held, atLimit });
    return this.changeModelCenter(groupId, () => call<ModelCenterView>("PUT", `/api/groups/${groupId}/model-center/at-limit`, { atLimit }), "setModelAtLimit");
  }

  /** Read a workspace's model key status and spending. A part that cannot be read stays as it was. */
  async loadKeys(groupId: string): Promise<boolean> {
    const [key, spending] = await Promise.all([
      call<ModelKeyStatus>("GET", `/api/groups/${groupId}/model-key`).catch(() => null),
      call<Spending>("GET", `/api/groups/${groupId}/spending`).catch(() => null),
    ]);
    const held = this.state.keys[groupId];
    const nextKey = key ?? held?.key;
    const nextSpending = spending ?? held?.spending;
    if (nextKey && nextSpending) this.set({ keys: { ...this.state.keys, [groupId]: { key: nextKey, spending: nextSpending } } });
    return Boolean(nextKey && nextSpending);
  }

  /** Read what a cloud agent is signed in to: GitHub and its connectors. A part that cannot be read stays as it was. */
  async loadCloudConnections(agentId: string): Promise<void> {
    const [github, connectors] = await Promise.all([
      call<CloudGitHub>("GET", `/api/agents/${agentId}/github`).catch(() => null),
      call<CloudConnector[]>("GET", `/api/agents/${agentId}/connectors`).catch(() => null),
    ]);
    const held = this.state.cloudConnections[agentId];
    const nextGitHub = github ?? held?.github ?? { saved: false };
    const nextConnectors = connectors ?? held?.connectors ?? [];
    this.set({ cloudConnections: { ...this.state.cloudConnections, [agentId]: { github: nextGitHub, connectors: nextConnectors } } });
  }

  /** Start signing a cloud agent in to GitHub: the host gives a short code the person confirms on github.com. */
  beginGitHub(agentId: string): Promise<GitHubAttempt | undefined> {
    return this.attempt(() => call<GitHubAttempt>("POST", `/api/agents/${agentId}/github/sign-in`), "beginGitHub");
  }

  /** How a GitHub sign-in under way stands. */
  gitHubAttempt(agentId: string, attemptId: string): Promise<GitHubAttempt | undefined> {
    return this.attempt(() => call<GitHubAttempt>("GET", `/api/agents/${agentId}/github/sign-in/${attemptId}`), "gitHubAttempt");
  }

  /** In the cloud: the workspace's own GitHub sign-in, which its agents use when they have none of their own. */
  workspaceGitHub(groupId: string): Promise<CloudWorkspaceGitHub | undefined> {
    return this.attempt(() => call<CloudWorkspaceGitHub>("GET", `/api/groups/${groupId}/github`), "workspaceGitHub");
  }

  beginWorkspaceGitHub(groupId: string): Promise<GitHubAttempt | undefined> {
    return this.attempt(() => call<GitHubAttempt>("POST", `/api/groups/${groupId}/github/sign-in`), "beginWorkspaceGitHub");
  }

  workspaceGitHubAttempt(groupId: string, attemptId: string): Promise<GitHubAttempt | undefined> {
    return this.attempt(() => call<GitHubAttempt>("GET", `/api/groups/${groupId}/github/sign-in/${attemptId}`), "workspaceGitHubAttempt");
  }

  /** In the cloud: every repository the workspace's GitHub account reaches, for the dropdown on its GitHub panel. */
  workspaceRepositoryChoices(groupId: string): Promise<{ repositories: { fullName: string; private: boolean }[]; moreOnGitHub: string | null } | undefined> {
    return this.attempt(() => call<{ repositories: { fullName: string; private: boolean }[]; moreOnGitHub: string | null }>("GET", `/api/groups/${groupId}/github/repositories`), "workspaceGitHub");
  }

  setWorkspaceRepositories(groupId: string, repositories: string[]): Promise<CloudWorkspaceGitHub | undefined> {
    return this.attempt(() => call<CloudWorkspaceGitHub>("PUT", `/api/groups/${groupId}/github/repositories`, { repositories }), "workspaceGitHub");
  }

  forgetWorkspaceGitHub(groupId: string): Promise<CloudWorkspaceGitHub | undefined> {
    return this.attempt(() => call<CloudWorkspaceGitHub>("DELETE", `/api/groups/${groupId}/github`), "workspaceGitHub");
  }

  /** Sign a cloud agent out of GitHub. */
  async forgetGitHub(agentId: string): Promise<void> {
    const done = await this.attempt(() => call("DELETE", `/api/agents/${agentId}/github`), "forgetGitHub");
    if (done !== undefined) void this.loadCloudConnections(agentId);
  }

  /** In the cloud: the library connectors an agent cannot be given yet, each with why. Nothing when it cannot be read. */
  async cloudLibraryNotHere(): Promise<Record<string, string>> {
    try {
      return await call<Record<string, string>>("GET", "/api/catalog/not-here");
    } catch {
      return {};
    }
  }

  /**
   * In the cloud: give an agent one connector from the library, with the keys it needs. Answers whether the agent
   * uses it only from its next waking, or undefined when the host refused.
   */
  async addCloudConnector(agentId: string, name: string, keys: Record<string, string>): Promise<{ nextWaking: boolean } | undefined> {
    const added = await this.attempt(
      () => call<{ connectors: CloudConnector[]; nextWaking?: boolean }>("POST", `/api/agents/${agentId}/connectors/from-library`, { name, keys }),
      "addCloudConnector",
    );
    if (!added) return undefined;
    const held = this.state.cloudConnections[agentId];
    this.set({ cloudConnections: { ...this.state.cloudConnections, [agentId]: { github: held?.github ?? { saved: false }, connectors: added.connectors } } });
    return { nextWaking: added.nextWaking === true };
  }

  /**
   * In the cloud: give an agent a connector of the person's own, by its address or by the command that starts it.
   * Answers true when the host kept it, or undefined when the host refused, which the screen then shows.
   */
  async addOwnCloudConnector(agentId: string, body: Record<string, unknown>): Promise<true | undefined> {
    const connectors = await this.attempt(() => call<CloudConnector[]>("POST", `/api/agents/${agentId}/connectors`, body), "addOwnCloudConnector");
    if (!connectors) return undefined;
    const held = this.state.cloudConnections[agentId];
    this.set({ cloudConnections: { ...this.state.cloudConnections, [agentId]: { github: held?.github ?? { saved: false }, connectors } } });
    return true;
  }

  /** In the cloud: take a connector away from an agent, with its key or sign-in. */
  async removeCloudConnector(agentId: string, name: string): Promise<void> {
    const connectors = await this.attempt(() => call<CloudConnector[]>("DELETE", `/api/agents/${agentId}/connectors/${encodeURIComponent(name)}`), "removeCloudConnector");
    if (!connectors) return;
    const held = this.state.cloudConnections[agentId];
    this.set({ cloudConnections: { ...this.state.cloudConnections, [agentId]: { github: held?.github ?? { saved: false }, connectors } } });
  }

  /**
   * In the cloud: give an agent one ready-made skill, or take one away. The agent's new view is kept at once.
   * Answers whether the change holds only from the agent's next waking, or undefined when the host refused.
   */
  async changeCloudSkill(agentId: string, name: string, has: boolean): Promise<{ nextWaking: boolean } | undefined> {
    const changed = await this.attempt(
      () =>
        has
          ? call<{ agent: AgentView; nextWaking?: boolean }>("POST", `/api/agents/${agentId}/skills`, { name })
          : call<{ agent: AgentView; nextWaking?: boolean }>("DELETE", `/api/agents/${agentId}/skills/${encodeURIComponent(name)}`),
      "changeCloudSkill",
    );
    if (!changed) return undefined;
    this.set({ agents: this.state.agents.map((other) => (other.id === agentId ? { ...other, ...changed.agent } : other)) });
    return { nextWaking: changed.nextWaking === true };
  }

  /** The address of a connector's sign-in page, for the browser to go to, or undefined when the host refused. */
  async connectorSignIn(agentId: string, name: string): Promise<string | undefined> {
    const answer = await this.attempt(
      async () => ({ url: checkedSignInPage((await call<{ url: string }>("POST", `/api/agents/${agentId}/connectors/${encodeURIComponent(name)}/sign-in`)).url) }),
      "connectorSignIn",
    );
    return answer?.url;
  }

  /** Read the notices about spending for the person reading. Left as they were when they cannot be read. */
  async loadNotices(): Promise<void> {
    const notices = await call<SpendingNotice[]>("GET", "/api/notices").catch(() => null);
    if (notices) this.set({ notices });
  }

  /** Put a notice about spending away. It goes at once, and comes back if the host refuses. */
  async dismissNotice(notice: SpendingNotice): Promise<void> {
    this.set({ notices: this.state.notices.filter((each) => each.id !== notice.id) });
    const done = await this.attempt(async () => {
      await call("DELETE", `/api/groups/${notice.groupId}/notices/${notice.id}`);
      return true;
    }, "dismissNotice");
    if (!done) void this.loadNotices();
  }

  /** Keep one part of a workspace's keys, once the whole has been read; else read the whole. */
  private keepKeys(groupId: string, part: { key: ModelKeyStatus } | { spending: Spending }): void {
    const held = this.state.keys[groupId];
    if (held) this.set({ keys: { ...this.state.keys, [groupId]: { ...held, ...part } } });
    else void this.loadKeys(groupId);
  }

  /** An Owner saves the workspace's model key. It is sent once and never read back. True when it was saved. */
  async saveModelKey(groupId: string, key: string): Promise<boolean> {
    const status = await this.attempt(() => call<ModelKeyStatus>("PUT", `/api/groups/${groupId}/model-key`, { key }), "saveModelKey");
    if (!status) return false;
    this.keepKeys(groupId, { key: status });
    return true;
  }

  /** An Owner removes the workspace's model key. */
  async forgetModelKey(groupId: string): Promise<boolean> {
    const status = await this.attempt(() => call<ModelKeyStatus>("DELETE", `/api/groups/${groupId}/model-key`), "forgetModelKey");
    if (!status) return false;
    this.keepKeys(groupId, { key: status });
    return true;
  }

  /** An Owner sets the monthly limit in dollars, or takes it away with null. */
  async setSpendingLimit(groupId: string, limitUsd: number | null): Promise<boolean> {
    const spending = await this.attempt(() => call<Spending>("PUT", `/api/groups/${groupId}/spending`, { limitUsd }), "setSpendingLimit");
    if (!spending) return false;
    this.keepKeys(groupId, { spending });
    return true;
  }

  /** The page or spreadsheet this dashboard shows, and whether its person is typing in it, as last told to Catervas. */
  private shownItem: { itemId: string; writing: boolean } | null = null;

  /**
   * Tell Catervas which page or spreadsheet this dashboard shows, if any, and whether its person is typing in it,
   * so that the others in the workspace see who is there. Only a change is sent.
   */
  showingItem(itemId: string | null, writing = false): void {
    const next = itemId === null ? null : { itemId, writing };
    const before = this.shownItem;
    if (before?.itemId === next?.itemId && before?.writing === next?.writing) return;
    this.shownItem = next;
    this.sendViewing();
  }

  private sendViewing(): void {
    if (this.socket?.readyState !== WebSocket.OPEN) return;
    const shown = this.shownItem;
    this.socket.send(JSON.stringify({ type: "viewing", itemId: shown?.itemId ?? null, ...(shown && { writing: shown.writing }) }));
  }

  /** Read who has an item open now, such as the agents that read it lately, which the live stream does not send. */
  async loadViewers(itemId: string): Promise<void> {
    const viewers = await call<ItemViewers>("GET", `/api/items/${encodeURIComponent(itemId)}/viewers`).catch(() => null);
    if (viewers) this.set({ viewers: { ...this.state.viewers, [itemId]: viewers } });
  }

  /** The approval requests waiting and answered, for Waiting on you. Nothing when it cannot be read. */
  async approvals(): Promise<{ waiting: unknown[]; answered: unknown[] } | null> {
    return call<{ waiting: unknown[]; answered: unknown[] }>("GET", "/api/approvals").catch(() => null);
  }

  /** A change to a workspace's people, which answers with the whole list again. */
  private async peopleChange(groupId: string, action: () => Promise<Members>): Promise<boolean> {
    const list = await this.attempt(action);
    if (list) this.set({ people: { ...this.state.people, [groupId]: list } });
    return list !== undefined;
  }

  /** Ask someone to join a workspace. They join when they first sign in with this email address. */
  invite(groupId: string, email: string, role: "owner" | "member"): Promise<boolean> {
    return this.peopleChange(groupId, () => call<Members>("POST", `/api/groups/${groupId}/invitations`, { email: email.trim(), role }));
  }

  /** The open and ended invitations to Catervas Cloud itself, which only its first Owners read. */
  cloudInvitations(): Promise<CloudInvitation[] | undefined> {
    return this.attempt(() => call<CloudInvitation[]>("GET", "/api/cloud-invitations"), "cloud-invitations");
  }

  /** Invite a new person to Catervas Cloud, with no workspace: they sign in and start alone. */
  inviteToCloud(email: string): Promise<CloudInvitation[] | undefined> {
    return this.attempt(() => call<CloudInvitation[]>("POST", "/api/cloud-invitations", { email: email.trim() }), "cloud-invitations");
  }

  cancelCloudInvitation(email: string): Promise<CloudInvitation[] | undefined> {
    return this.attempt(() => call<CloudInvitation[]>("DELETE", `/api/cloud-invitations/${encodeURIComponent(email)}`), "cloud-invitations");
  }

  cancelInvitation(groupId: string, invitationId: string): Promise<boolean> {
    return this.peopleChange(groupId, () => call<Members>("DELETE", `/api/groups/${groupId}/invitations/${invitationId}`));
  }

  setRole(groupId: string, personId: string, role: "owner" | "member"): Promise<boolean> {
    return this.peopleChange(groupId, () => call<Members>("PUT", `/api/groups/${groupId}/members/${personId}`, { role }));
  }

  /** Take a person out of a workspace. Their cards go back to nobody; their messages keep their name. */
  async removeMember(groupId: string, personId: string): Promise<boolean> {
    const leaving = this.state.people[groupId]?.you.personId === personId;
    const done = await this.peopleChange(groupId, () => call<Members>("DELETE", `/api/groups/${groupId}/members/${personId}`));
    if (done && leaving) {
      // The person left: the workspace is no longer theirs to see, so it goes from the list and they go home.
      const { [groupId]: _left, ...people } = this.state.people;
      const [groups, agents] = await Promise.all([
        call<GroupView[]>("GET", "/api/groups").catch(() => this.state.groups.filter((group) => group.id !== groupId)),
        call<AgentView[]>("GET", "/api/agents").catch(() => this.state.agents.filter((agent) => agent.group?.id !== groupId)),
      ]);
      this.byItselfDo(() => this.set({ people, groups, agents, ...(this.state.selectedGroupId === groupId && { selectedGroupId: null, page: "home" as const }) }));
      return done;
    }
    if (done && this.state.kanban[groupId]) await this.loadKanban(groupId);
    return done;
  }

  /**
   * Which page of each column of a board this page shows, and the search and "whose cards" choice it reads with,
   * by workspace. Catervas answers only those pages, newest cards first, so that the rest of the board stays on the
   * disk and is never held here.
   */
  private readonly kanbanViews = new Map<string, { offsets: Record<string, number>; search: string; held: string | null }>();
  /** The last read of each board asked for, so that an answer overtaken by a later read is not kept. */
  private readonly kanbanReads = new Map<string, number>();

  /**
   * Read a board again, as the pages it shows. `quiet` is for a read nobody asked for, after a change elsewhere:
   * a board that can no longer be read, as when its workspace was just deleted, is then let go without a word.
   */
  async loadKanban(groupId: string, quiet = false): Promise<void> {
    const view = this.kanbanViews.get(groupId);
    const query = new URLSearchParams();
    if (view) {
      const offsets = Object.entries(view.offsets).filter(([, offset]) => offset > 0);
      if (offsets.length > 0) query.set("offsets", offsets.map(([column, offset]) => `${column}:${offset}`).join(","));
      if (view.search.trim() !== "") query.set("search", view.search.trim());
      if (view.held !== null) query.set("held", view.held);
    }
    const asked = (this.kanbanReads.get(groupId) ?? 0) + 1;
    this.kanbanReads.set(groupId, asked);
    const words = query.toString();
    const read = () => call<KanbanBoard>("GET", `/api/groups/${groupId}/kanban${words === "" ? "" : `?${words}`}`);
    const board = quiet ? await read().catch(() => undefined) : await this.attempt(read, "loadKanban");
    if (board && this.kanbanReads.get(groupId) === asked) this.keepKanban(board);
  }

  /** Show another page of one column of a board: `offset` cards from its newest. */
  showKanbanPage(groupId: string, columnId: string, offset: number): Promise<void> {
    const view = this.kanbanViews.get(groupId) ?? { offsets: {}, search: "", held: null };
    this.kanbanViews.set(groupId, { ...view, offsets: { ...view.offsets, [columnId]: Math.max(0, offset) } });
    return this.loadKanban(groupId);
  }

  /**
   * Narrow a board by its search and its "whose cards" choice: `held` is "agents", or how cards keep the holders
   * wanted joined by commas, or null for everyone's. Every column goes back to its first page.
   */
  filterKanban(groupId: string, search: string, held: string | null): Promise<void> {
    const view = this.kanbanViews.get(groupId);
    if (view && view.search === search && view.held === held) return Promise.resolve();
    if (!view && search.trim() === "" && held === null) return Promise.resolve();
    this.kanbanViews.set(groupId, { offsets: {}, search, held });
    return this.loadKanban(groupId);
  }

  private cardWorkMarkTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private cardWorkMarkReads = new Map<string, number>();

  /**
   * Read what the agent does with each card of a board, for the marks on its tiles (card kcard_669f08a4a7). A host that
   * does not offer the marks, such as a cloud deployment without agents, is not asked. A read that fails leaves the marks as they were.
   */
  async loadCardWorkMarks(groupId: string): Promise<void> {
    if (!this.state.offers.cardWorkMarks) return;
    const asked = (this.cardWorkMarkReads.get(groupId) ?? 0) + 1;
    this.cardWorkMarkReads.set(groupId, asked);
    const answer = await call<{ cards: Record<string, CardWorkState> }>("GET", `/api/groups/${groupId}/kanban/work`).catch(() => undefined);
    if (answer && this.cardWorkMarkReads.get(groupId) === asked) this.set({ cardWorkMarks: { ...this.state.cardWorkMarks, [groupId]: answer.cards } });
  }

  /** Read a board's marks again a moment from now, once, however many changes come before then; only for a board read already. */
  cardWorkMarksSoon(groupId: string): void {
    if (!this.state.cardWorkMarks[groupId] || this.cardWorkMarkTimers.has(groupId)) return;
    this.cardWorkMarkTimers.set(
      groupId,
      setTimeout(() => {
        this.cardWorkMarkTimers.delete(groupId);
        void this.loadCardWorkMarks(groupId);
      }, 300),
    );
  }

  private keepKanban(board: KanbanBoard): void {
    this.set({ kanban: { ...this.state.kanban, [board.groupId]: board } });
  }

  /** Whether this page shows a board as Catervas answers a change to it: each column's first page, unnarrowed. */
  private kanbanAsFirstRead(groupId: string): boolean {
    const view = this.kanbanViews.get(groupId);
    return !view || (view.search.trim() === "" && view.held === null && Object.values(view.offsets).every((offset) => offset === 0));
  }

  /**
   * A change that answers with the board's first pages. They are kept straight away when this page shows those;
   * otherwise the pages it shows are read again.
   */
  private async kanbanChange(action: () => Promise<KanbanBoard>): Promise<boolean> {
    const board = await this.attempt(action);
    if (board && this.kanbanAsFirstRead(board.groupId)) {
      // A read asked for before the change would answer the board as it was, so it is no longer kept.
      this.kanbanReads.set(board.groupId, (this.kanbanReads.get(board.groupId) ?? 0) + 1);
      this.keepKanban(board);
    } else if (board) await this.loadKanban(board.groupId);
    return board !== undefined;
  }

  addKanbanColumn(groupId: string, name: string): Promise<boolean> {
    return this.kanbanChange(() => call<KanbanBoard>("POST", `/api/groups/${groupId}/kanban/columns`, { name }));
  }

  renameKanbanColumn(groupId: string, columnId: string, name: string): Promise<boolean> {
    return this.kanbanChange(() => call<KanbanBoard>("PATCH", `/api/groups/${groupId}/kanban/columns/${columnId}`, { name }));
  }

  moveKanbanColumn(groupId: string, columnId: string, index: number): Promise<boolean> {
    return this.kanbanChange(() => call<KanbanBoard>("PATCH", `/api/groups/${groupId}/kanban/columns/${columnId}`, { index }));
  }

  deleteKanbanColumn(groupId: string, columnId: string): Promise<boolean> {
    return this.kanbanChange(() => call<KanbanBoard>("DELETE", `/api/groups/${groupId}/kanban/columns/${columnId}`));
  }

  /** Make a card; answers with it, so that the page can open it. */
  async addKanbanCard(
    groupId: string,
    card: { title: string; columnId: string; index?: number; parentId?: string },
  ): Promise<KanbanCardDetail | undefined> {
    const made = await this.attempt(() => call<KanbanCardDetail>("POST", `/api/groups/${groupId}/kanban/cards`, card));
    if (made) await this.loadKanban(groupId);
    return made;
  }

  /** One card with its comments. */
  /** A card read on its own, or undefined when Catervas no longer has it. Nothing is said when it is not found. */
  async findKanbanCard(groupId: string, cardId: string): Promise<KanbanCardDetail | undefined> {
    try {
      return await call<KanbanCardDetail>("GET", `/api/groups/${groupId}/kanban/cards/${cardId}`);
    } catch {
      return undefined;
    }
  }

  /** What a workspace's agents spent on model use this month and the months before, where this Catervas counts it. */
  loadMonthSpending(groupId: string): Promise<WorkspaceSpending | undefined> {
    if (!this.state.offers.monthSpending) return Promise.resolve(undefined);
    return this.attempt(() => call<WorkspaceSpending>("GET", `/api/groups/${groupId}/spending-by-month`));
  }

  /** A workspace's record of what its agents did, newest first; "before" reads the entries older than that one. */
  loadActivity(groupId: string, before: number | null = null): Promise<ActivityPage | undefined> {
    return this.attempt(() => call<ActivityPage>("GET", `/api/groups/${groupId}/activity${before !== null ? `?before=${before}` : ""}`));
  }

  loadKanbanCard(groupId: string, cardId: string): Promise<KanbanCardDetail | undefined> {
    return this.attempt(() => call<KanbanCardDetail>("GET", `/api/groups/${groupId}/kanban/cards/${cardId}`));
  }

  async changeKanbanCard(
    groupId: string,
    cardId: string,
    change: {
      title?: string;
      description?: string;
      assignee?: string | null;
      dueDate?: string | null;
      labels?: string[];
      startDate?: string | null;
      priority?: "urgent" | "high" | "normal" | "low" | null;
      /** The card to put it inside, or null to make a sub-card a card of the board. */
      parentId?: string | null;
      /** The cards it waits for, by id; the list replaces the old one. */
      waitsFor?: string[];
    },
  ): Promise<KanbanCardDetail | undefined> {
    const changed = await this.attempt(() => call<KanbanCardDetail>("PATCH", `/api/groups/${groupId}/kanban/cards/${cardId}`, change));
    if (changed) await this.loadKanban(groupId);
    return changed;
  }

  /**
   * Move a card: to the top or the bottom of a column, or to a place among the cards the column shows. The page
   * shows it in its new place at once, and the board Catervas answers with replaces that guess a moment later.
   * Catervas is told the place beside a card shown, because the column on the disk holds cards this page never read.
   */
  /** Start an epic, or start it again after a pause, with the one agent that does all its work. */
  async startEpic(groupId: string, cardId: string, agentId: string): Promise<KanbanCardDetail | undefined> {
    const started = await this.attempt(() => call<KanbanCardDetail>("POST", `/api/groups/${groupId}/kanban/cards/${cardId}/epic/start`, { agentId }));
    if (started) await this.loadKanban(groupId);
    return started;
  }

  /** Pause an epic: the tasks that run finish, and no new task starts. */
  async pauseEpic(groupId: string, cardId: string): Promise<KanbanCardDetail | undefined> {
    const paused = await this.attempt(() => call<KanbanCardDetail>("POST", `/api/groups/${groupId}/kanban/cards/${cardId}/epic/pause`, {}));
    if (paused) await this.loadKanban(groupId);
    return paused;
  }

  async moveKanbanCard(groupId: string, cardId: string, columnId: string, place: ShownPlace): Promise<KanbanCardDetail | undefined> {
    const board = this.state.kanban[groupId];
    const where = board ? placeToSend(board, cardId, columnId, place) : place === "top" ? { index: 0 } : {};
    if (board) this.keepKanban(moveCardLocally(board, cardId, columnId, place === "top" ? 0 : place === "bottom" ? Number.MAX_SAFE_INTEGER : place));
    const moved = await this.attempt(() =>
      call<KanbanCardDetail>("POST", `/api/groups/${groupId}/kanban/cards/${cardId}/move`, { columnId, ...where }),
    );
    // A refused move puts the board back as Catervas has it.
    await this.loadKanban(groupId);
    return moved;
  }

  /**
   * Move cards, with their sub-cards, or the whole board, to another workspace. Only someone who is an Owner of both
   * workspaces may. Both boards are read again afterwards. Answers how many cards moved, or undefined when refused.
   */
  async moveKanbanCardsTo(groupId: string, toGroupId: string, cards: { cardIds: string[] } | { wholeBoard: true }): Promise<number | undefined> {
    const moved = await this.attempt(() => call<{ moved: number }>("POST", `/api/groups/${groupId}/kanban/move-to-workspace`, { toGroupId, ...cards }));
    await this.loadKanban(groupId);
    if (this.state.kanban[toGroupId]) await this.loadKanban(toGroupId);
    return moved?.moved;
  }

  /** Attach a file to a card, sent as it is. Catervas checks that it is a kind a card can hold. */
  async attachKanbanFile(groupId: string, cardId: string, file: File): Promise<KanbanCardDetail | undefined> {
    const card = await this.attempt(async () => {
      const response = await fetch(`/api/groups/${groupId}/kanban/cards/${cardId}/files?name=${encodeURIComponent(file.name)}`, {
        method: "POST",
        headers: { "content-type": "application/octet-stream" },
        body: file,
      }).catch(() => {
        throw new HttpError(0, NOT_ANSWERING);
      });
      const data = await response.json().catch(() => undefined);
      if (!response.ok) throw new HttpError(response.status, data?.error ?? "The file could not be attached.");
      return data as KanbanCardDetail;
    });
    if (card) await this.loadKanban(groupId);
    return card;
  }

  /** Take a file off a card. The file stays in the workspace. */
  async detachKanbanFile(groupId: string, cardId: string, fileId: string): Promise<KanbanCardDetail | undefined> {
    const card = await this.attempt(() => call<KanbanCardDetail>("DELETE", `/api/groups/${groupId}/kanban/cards/${cardId}/files/${encodeURIComponent(fileId)}`));
    if (card) await this.loadKanban(groupId);
    return card;
  }

  async commentOnKanbanCard(groupId: string, cardId: string, body: string): Promise<KanbanCardDetail | undefined> {
    const card = await this.attempt(() => call<KanbanCardDetail>("POST", `/api/groups/${groupId}/kanban/cards/${cardId}/comments`, { body }));
    // The comment shows as soon as it is saved; the board's comment counts follow when it has been read again.
    if (card) void this.loadKanban(groupId);
    return card;
  }

  /**
   * Answer a card's question on Waiting on you, or mark an ordinary card given to the person done, with a note if
   * one was written. The card then leaves Waiting on you, and the agent that asked is told.
   */
  async answerKanbanCard(groupId: string, cardId: string, answer: { choices?: string[]; text?: string }): Promise<KanbanCardDetail | undefined> {
    const card = await this.attempt(() => call<KanbanCardDetail & { outcome?: { done: boolean; words: string } }>("POST", `/api/groups/${groupId}/kanban/cards/${cardId}/answer`, answer));
    // A yes to an email an agent asked to send that could not be sent is said plainly, as the card leaves Waiting on
    // you at once. A no is no failure.
    if (card?.outcome && !card.outcome.done && answer.choices?.[0] === "Yes") this.raise(card.outcome.words, "answerKanbanCard");
    await this.loadKanban(groupId);
    return card;
  }

  /** Change how a workspace's board tells its agents about cards. The board comes back with the new rules through the stream. */
  async setKanbanRules(groupId: string, rules: Partial<KanbanBoard["rules"]>): Promise<void> {
    const board = this.state.kanban[groupId];
    if (board) this.keepKanban({ ...board, rules: { ...board.rules, ...rules } });
    await this.attempt(() => call("PATCH", `/api/groups/${groupId}`, { kanban: rules }));
    await this.loadKanban(groupId);
  }

  deleteKanbanCard(groupId: string, cardId: string): Promise<boolean> {
    return this.kanbanChange(() => call<KanbanBoard>("DELETE", `/api/groups/${groupId}/kanban/cards/${cardId}`));
  }

  /** Open an agent's settings in a panel over its page, on one section. */
  openSettings(agentId: string, section: SettingsSection = "general", options: { confirmDelete?: boolean } = {}): void {
    if (this.state.selectedAgentId !== agentId || this.state.page !== "agents") void this.selectAgent(agentId);
    this.set({ settingsPanel: { agentId, section, ...(options.confirmDelete && { confirmDelete: true }) } });
  }

  closeSettings(): void {
    this.set({ settingsPanel: null });
  }

  /** Open a page, spreadsheet or design of a workspace. */
  showItem(groupId: string, itemId: string): void {
    this.set({ page: "item", selectedItem: { groupId, itemId }, itemPlace: itemPlaceFor(this.state, { groupId, itemId }), selectedGroupId: groupId, settingsPanel: null, viewingVersion: null });
  }

  /**
   * Make a page or spreadsheet in a workspace, at its top or inside a
   * folder, and open it. True when it worked.
   */
  async createItem(groupId: string, kind: Makeable, name: string, folderId: string | null = null, size?: string): Promise<boolean> {
    // Slides and a creative are designs, which are made at their own address with a page size.
    const item = await this.attempt(() =>
      kind === "slides" || kind === "creative"
        ? call<WorkspaceItemSummary>("POST", `/api/groups/${groupId}/designs`, { as: kind, name, folderId, size: kind === "creative" ? (size ?? "square") : undefined })
        : // Pages do not go in folders, so a page is made at the top level.
          call<WorkspaceItemSummary>("POST", `/api/groups/${groupId}/items`, { kind, name, folderId: kind === "page" ? null : folderId }),
    );
    if (!item) return false;
    this.set({
      groups: this.state.groups.map((group) => {
        const items = itemsOf(group);
        if (group.id !== groupId || items === null || items.some((each) => each.id === item.id)) return group;
        return { ...group, items: [...items, item].sort((a, b) => a.name.localeCompare(b.name)) } as GroupView;
      }),
    });
    this.showItem(groupId, item.id);
    return true;
  }

  async renameItem(itemId: string, name: string): Promise<void> {
    await this.attempt(() => call("PATCH", `/api/items/${itemId}`, { name }));
  }

  /** Put a spreadsheet, slides or a creative in a folder, or at the top of its workspace with null. */
  async moveItem(itemId: string, folderId: string | null): Promise<void> {
    await this.attempt(() => call("PATCH", `/api/items/${itemId}`, { folderId }));
  }

  /**
   * Put a page inside another page, or at the top level with null, just before the page `before` beside it there,
   * or after the last of them with null. A notice says where it went, with Undo, which puts it back where it was.
   */
  async movePage(groupId: string, pageId: string, parentId: string | null, before: string | null): Promise<boolean> {
    const group = this.state.groups.find((each) => each.id === groupId);
    const items = (group && itemsOf(group)) ?? [];
    const page = items.find((each) => each.id === pageId);
    const was = placeOf(items, pageId);
    const moved = await this.attempt(() => call<WorkspaceItemSummary>("PATCH", `/api/items/${pageId}`, { parentId, before }), "move-page");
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

  /** Put a page inside another without a notice, as pasting its line there does. */
  async movePageQuietly(pageId: string, parentId: string): Promise<void> {
    await this.attempt(() => call("PATCH", `/api/items/${pageId}`, { parentId }), "move-page");
  }

  /** Set a page's emoji, or remove it with null. */
  async setPageEmoji(pageId: string, emoji: string | null): Promise<void> {
    await this.attempt(() => call("PATCH", `/api/items/${pageId}`, { emoji }), "page-emoji");
  }

  /**
   * Make a page inside another, without opening it, for "Page inside" in the editor's "/" menu, which puts its line
   * where the person typed. Gives the new page, or null when it could not be made.
   */
  async createPageInside(groupId: string, parentId: string, name: string): Promise<WorkspaceItemSummary | null> {
    const made = await this.attempt(() => call<WorkspaceItemSummary>("POST", `/api/groups/${groupId}/items`, { kind: "page", name, parentId }), "page-inside");
    if (!made) return null;
    this.set({
      groups: this.state.groups.map((group) => {
        const items = itemsOf(group);
        if (group.id !== groupId || items === null || items.some((each) => each.id === made.id)) return group;
        return { ...group, items: [...items, made] } as GroupView;
      }),
    });
    return made;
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
    this.set({ page: "deleted", selectedGroupId: groupId, selectedItem: null, itemPlace: itemPlaceFor(this.state), settingsPanel: null });
    void call("POST", `/api/groups/${groupId}/deleted-pages/seen`).catch(() => undefined);
  }

  /**
   * Delete pages, with the pages inside them, without a question: they go to the Deleted list. A dark notice at the
   * bottom says how many went, with Undo, for ten seconds. `names` are the pages' names, for the notice.
   */
  async deletePages(pageIds: string[], names: string[]): Promise<boolean> {
    let inside = 0;
    const done = await this.attempt(async () => {
      for (const id of pageIds) inside += (await call<{ inside: number }>("DELETE", `/api/items/${id}`)).inside;
      return true;
    }, "delete-page");
    if (!done) return false;
    const open = this.state.selectedItem;
    if (open && pageIds.includes(open.itemId)) this.byItselfDo(() => this.showGroup(open.groupId));
    this.tell(
      deletedWords(names, inside),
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
    return (
      (await this.attempt(async () => {
        for (const id of pageIds) await call("POST", `/api/items/${id}/undelete`);
        return true;
      }, "undelete-page")) ?? false
    );
  }

  /** Bring a page back from the Deleted list and say where it went. */
  async bringBack(pageId: string, name: string): Promise<void> {
    if (await this.undeletePages([pageId])) this.tell(`Brought back ‘${name}’.`);
  }

  /** Remove a page in the Deleted list for good, with the pages that went with it. Only the owner does this. */
  async removeForGood(pageId: string, name: string): Promise<void> {
    const done = await this.attempt(() => call<{ removed: number }>("DELETE", `/api/items/${pageId}/for-good`), "remove-for-good");
    if (done) this.tell(`‘${name}’ was removed for good.`);
  }

  dismissDone(): void {
    this.set({ doneNotice: null });
  }

  /**
   * Make a folder in a workspace, at its top or inside another folder. The
   * workspace's list of folders comes back by itself. Gives the new folder's
   * id, or null when it could not be made.
   */
  async createFolder(groupId: string, name: string, parentId: string | null = null): Promise<string | null> {
    const folder = await this.attempt(() =>
      call<FolderSummary>("POST", `/api/groups/${groupId}/folders`, { name, parentId }),
    );
    return folder?.id ?? null;
  }

  async renameFolder(folderId: string, name: string): Promise<void> {
    await this.attempt(() => call("PATCH", `/api/folders/${folderId}`, { name }));
  }

  /** Move a folder, with what is in it, into another folder or to the top with null. */
  async moveFolder(folderId: string, parentId: string | null): Promise<void> {
    await this.attempt(() => call("PATCH", `/api/folders/${folderId}`, { parentId }));
  }

  /** Delete a folder. What it held moves up into the folder it was in. */
  async removeFolder(folderId: string): Promise<void> {
    await this.attempt(() => call("DELETE", `/api/folders/${folderId}`));
  }

  /** What a page is connected to: the page it sits inside, the pages inside it, and links both ways. */
  pageConnections(pageId: string): Promise<PageConnections> {
    return call<PageConnections>("GET", `/api/items/${pageId}/connections`);
  }

  /** A page or spreadsheet with its content. */
  async loadItem(itemId: string): Promise<WorkspaceItem> {
    return this.noteRevision(await call<WorkspaceItem>("GET", `/api/items/${itemId}`));
  }

  /**
   * Save an open page or spreadsheet. It says which revision it started
   * from; when someone else saved since, this fails with status 409.
   */
  /**
   * Keep a person's unsaved version of a page or spreadsheet as a new one
   * beside it, named "… (your version)". Used when they leave the page while an
   * agent's newer version is waiting for them to choose, so that what they typed
   * is never thrown away without a word.
   */
  async keepCopy(item: WorkspaceItem, content: unknown): Promise<void> {
    if (item.kind !== "page" && item.kind !== "spreadsheet") return;
    const name = `${item.name.slice(0, 180)} (your version)`;
    try {
      const made = await call<WorkspaceItemSummary>("POST", `/api/groups/${item.groupId}/items`, item.kind === "page" ? { kind: item.kind, name, parentId: item.parentId ?? null } : { kind: item.kind, name, folderId: item.folderId });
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
   * Be told whenever the content of one open page, spreadsheet or design changes. While something listens, the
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

  /** Make one small change to a design, on its newest version. */
  changeDesign(itemId: string, change: DesignChange): Promise<WorkspaceItem> {
    return call<WorkspaceItem>("POST", `/api/items/${itemId}/changes`, { change });
  }

  /** Ask an agent of the workspace to change a design: a piece of a page, or the whole page with no piece. */
  askAboutDesign(itemId: string, ask: { agentId: string; pageId: string; pieceId: string | null; text: string }): Promise<{ sessionId: string; waiting: boolean }> {
    return call("POST", `/api/items/${itemId}/ask`, ask);
  }

  /** Put back what an agent last changed in a design. */
  undoAgentChange(itemId: string): Promise<WorkspaceItem> {
    return call<WorkspaceItem>("POST", `/api/items/${itemId}/agent-change/undo`);
  }

  /** Keep what an agent last changed, and stop pointing at it. */
  keepAgentChange(itemId: string): Promise<WorkspaceItem> {
    return call<WorkspaceItem>("DELETE", `/api/items/${itemId}/agent-change`);
  }

  /** Open one of an agent's conversations. */
  openConversation(agentId: string, sessionId: string): void {
    this.selectSession(agentId, sessionId);
    void this.selectAgent(agentId);
  }

  /** Where a workspace's picture is fetched from. */
  fileUrl(groupId: string, fileId: string): string {
    return `/api/groups/${groupId}/files/${encodeURIComponent(fileId)}`;
  }

  /** Send one file for a message the person is writing to an agent, as raw bytes. Catervas checks it now. */
  async uploadAttachment(agentId: string, file: File): Promise<UploadAnswer> {
    const response = await fetch(`/api/agents/${agentId}/uploads?name=${encodeURIComponent(file.name)}`, {
      method: "POST",
      headers: { "content-type": "application/octet-stream" },
      body: file,
    }).catch(() => {
      throw new HttpError(0, NOT_ANSWERING);
    });
    const data = await response.json().catch(() => undefined);
    if (!response.ok) throw new HttpError(response.status, data?.error ?? "The file could not be attached.");
    return data as UploadAnswer;
  }

  /** Send a picture to a workspace's files. */
  async uploadPicture(groupId: string, file: File): Promise<WorkspaceFileSummary> {
    const response = await fetch(`/api/groups/${groupId}/files?name=${encodeURIComponent(file.name)}`, {
      method: "POST",
      headers: { "content-type": file.type.startsWith("image/") ? file.type : "image/png" },
      body: file,
    }).catch(() => {
      throw new HttpError(0, NOT_ANSWERING);
    });
    const data = await response.json().catch(() => undefined);
    if (!response.ok) throw new HttpError(response.status, data?.error ?? "The picture could not be added.");
    return data as WorkspaceFileSummary;
  }

  /** Delete a page or spreadsheet. If it was open, its workspace's page opens instead. */
  async removeItem(itemId: string): Promise<void> {
    const done = await this.attempt(async () => {
      await call("DELETE", `/api/items/${itemId}`);
      return true;
    });
    const open = this.state.selectedItem;
    if (done && open?.itemId === itemId) this.showGroup(open.groupId);
  }

  /** Make an empty group and open it. Returns true when it worked, so the form knows whether to clear itself. */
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
  ): Promise<boolean> {
    // Making the agent takes a few seconds, and a second press meanwhile would be refused because the workspace's
    // name is already taken, so it is let go.
    if (this.makingGroup) return false;
    const starter = this.state.offers.workspaceStarter;
    const firstAgent = withAgent && starter;
    this.makingGroup = true;
    if (firstAgent) this.set({ working: "Making the workspace and its agent…" });
    const group = await this.attempt(() =>
      call<GroupView>("POST", "/api/groups", {
        name,
        ...(starter && { welcomePage: true, firstAgent }),
        ...(firstAgent && program !== undefined && { agentHarness: program }),
        // A ready-made space: its columns and pages, and on a person's computer its agent's ecosystem and job.
        ...(space !== null && { space }),
        // The colour the person chose on the New workspace card; left out, Catervas hands out the next one.
        ...(colour !== undefined && { colour }),
      }),
    ).finally(() => {
      this.makingGroup = false;
      if (firstAgent) this.set({ working: null });
    });
    if (!group) return false;
    const known = this.state.groups.some((other) => other.id === group.id);
    // With no live connection, as in the cloud, nothing else tells the dashboard of the workspace's new agent, so
    // the agents are read again here, before the workspace opens. Until 9 December 2026 they were not, and the
    // new workspace looked empty until the page was loaded again (owner, in chat).
    const agents = firstAgent && this.socket === null ? await call<AgentView[]>("GET", "/api/agents").catch(() => null) : null;
    this.set({
      groups: known ? this.state.groups.map((other) => (other.id === group.id ? group : other)) : [...this.state.groups, group],
      ...(agents && { agents }),
      selectedGroupId: group.id,
      page: "groups",
    });
    void this.loadPeople([group.id]);
    // Catervas makes the workspace even when its agent cannot be made, so the person is told, rather than left with
    // a workspace that has no agent and no word on why.
    if (firstAgent && group.members.length === 0) {
      this.raise("The workspace is ready, but its agent could not be made. Add one with New agent.", "createGroup");
    }
    return true;
  }

  async renameGroup(groupId: string, name: string): Promise<void> {
    await this.attempt(() => call("PATCH", `/api/groups/${groupId}`, { name }));
  }

  /** Give a workspace another colour, for its tile and its agents' Cato tufts. */
  async setGroupColour(groupId: string, colour: WorkspaceColour): Promise<void> {
    await this.attempt(() => call("PATCH", `/api/groups/${groupId}`, { colour }));
  }

  /** Give a workspace a logo, as the text of a small picture, or take it away with null. Answers whether it was kept. */
  async setGroupLogo(groupId: string, logo: string | null): Promise<boolean> {
    return (await this.attempt(() => call("PATCH", `/api/groups/${groupId}`, { logo }))) !== undefined;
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
    const done = await this.attempt(() => call("PATCH", `/api/groups/${groupId}`, { goal }));
    if (done !== undefined) await this.reloadGoal(groupId);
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
   * The list of workspaces and agents is read again at once, because in the cloud no other connection says that the
   * workspace is gone, and the person goes home.
   */
  async closeGroup(groupId: string): Promise<void> {
    const closed = await this.attempt(async () => {
      await call("POST", `/api/groups/${groupId}/close`);
      return true;
    }, "closeGroup");
    if (!closed) return;
    const { [groupId]: _closed, ...people } = this.state.people;
    const [groups, agents] = await Promise.all([
      call<GroupView[]>("GET", "/api/groups").catch(() => this.state.groups.filter((group) => group.id !== groupId)),
      call<AgentView[]>("GET", "/api/agents").catch(() => this.state.agents.filter((agent) => agent.group?.id !== groupId)),
    ]);
    this.byItselfDo(() => this.set({ people, groups, agents, ...(this.state.selectedGroupId === groupId && { selectedGroupId: null, page: "home" as const }) }));
  }

  private async reloadLibrary(): Promise<void> {
    const [connectors, skills] = await Promise.all([
      call<LibraryConnector[]>("GET", "/api/connectors"),
      call<SkillInfo[]>("GET", "/api/skills"),
    ]);
    this.set({ connectors, skills });
  }

  /** Returns true when it worked, so a form knows whether to clear itself. */
  async addConnector(config: ConnectorConfig): Promise<boolean> {
    const added = await this.attempt(() => call("POST", "/api/connectors", config));
    if (added) await this.reloadLibrary();
    return added !== undefined;
  }

  /** Put a well-known connector on the shelf. */
  addFromCatalog(entry: CatalogEntry): Promise<boolean> {
    return this.addConnector(entry.connector);
  }

  /** Put a well-known connector on the shelf if it is not there yet, and say which one it is. */
  async shelveFromCatalog(entry: CatalogEntry): Promise<LibraryConnector | undefined> {
    const known = () => this.state.connectors.find((one) => one.config.name === entry.name);
    if (!known() && !(await this.addFromCatalog(entry))) return undefined;
    return known();
  }

  /** Put one of the ready-made skills that ship with Catervas on the shelf. */
  async addCatalogSkill(name: string): Promise<void> {
    await this.attempt(() => call("POST", "/api/skills/from-catalog", { name }));
    await this.reloadLibrary();
  }

  async removeConnector(id: string): Promise<void> {
    await this.attempt(() => call("DELETE", `/api/connectors/${id}`));
    await this.reloadLibrary();
  }

  async addSkill(skill: { name: string; description: string; body: string }): Promise<boolean> {
    const added = await this.attempt(() => call("POST", "/api/skills", skill));
    if (added) await this.reloadLibrary();
    return added !== undefined;
  }

  async removeSkill(name: string): Promise<void> {
    await this.attempt(() => call("DELETE", `/api/skills/${name}`));
    await this.reloadLibrary();
  }

  async attachConnector(
    agentId: string,
    connectorId: string,
    secrets: Record<string, string>,
  ): Promise<boolean> {
    // The daemon restarts the running agents itself once the connector can be
    // used, so no change is left waiting.
    const done = await this.attempt(async () => {
      await call("POST", `${base(agentId)}/connectors`, { connectorId, secrets });
      return true;
    });
    return done === true;
  }

  /** What an agent or a workspace may do with each connector's categories of tools, for the Access screen. */
  async accessOf(holderId: string): Promise<AccessView | undefined> {
    return this.attempt(() => call<AccessView>("GET", `${base(holderId)}/access`), `access-${holderId}`);
  }

  /** Change the levels, moved tools or looked-at tools of one connector. A change counts at once, with no restart. */
  async setAccess(holderId: string, connector: string, change: AccessChange): Promise<AccessView | undefined> {
    return this.attempt(
      () => call<AccessView>("PUT", `${base(holderId)}/access/${encodeURIComponent(connector)}`, change),
      `access-${holderId}`,
    );
  }

  /**
   * Give an agent a well-known connector in one step: put it on the shelf if it
   * is not there yet, then attach it.
   */
  async attachFromCatalog(agentId: string, entry: CatalogEntry): Promise<void> {
    await this.connectFromCatalog(agentId, entry, {});
  }

  /**
   * Give one agent or group a connector from the shelf, and where the service
   * signs in through the browser, open its sign-in page straight away. The tab
   * is opened at once, while the click is still being handled, because
   * browsers block tabs opened later.
   */
  async giveConnector(
    agentId: string,
    connector: LibraryConnector,
    secrets: Record<string, string>,
  ): Promise<boolean> {
    const config = connector.config;
    const tab = config.kind === "http" && config.signIn ? await this.signInTab(appProviderOf(config)) : null;
    if (tab === undefined) return false;
    return this.connectIn(tab, agentId, connector, secrets);
  }

  /** The same for a well-known connector, which is put on the shelf first if it is not there. */
  async connectFromCatalog(
    agentId: string,
    entry: CatalogEntry,
    secrets: Record<string, string>,
  ): Promise<boolean> {
    const config = entry.connector;
    const tab = config.kind === "http" && config.signIn ? await this.signInTab(appProviderOf(config)) : null;
    if (tab === undefined) return false;
    const connector = await this.shelveFromCatalog(entry);
    if (!connector) {
      tab?.close();
      return false;
    }
    return this.connectIn(tab, agentId, connector, secrets);
  }

  private async connectIn(
    tab: Window | null,
    agentId: string,
    connector: LibraryConnector,
    secrets: Record<string, string>,
  ): Promise<boolean> {
    if (!(await this.attachConnector(agentId, connector.id, secrets))) {
      tab?.close();
      return false;
    }
    const config = connector.config;
    if (config.kind === "http" && config.signIn) await this.signIn(agentId, config.name, tab);
    return true;
  }

  /** Give one agent or group a ready-made skill, putting it on the shelf first if it is not there. */
  async giveCatalogSkill(agentId: string, name: string): Promise<void> {
    if (!this.state.skills.some((skill) => skill.name === name)) {
      const added = await this.attempt(() => call("POST", "/api/skills/from-catalog", { name }));
      await this.reloadLibrary();
      if (!added) return;
    }
    await this.attachSkill(agentId, name);
  }

  /** The ready-made bundles of connectors and skills, or nothing where this Catervas does not offer them. */
  async ecosystems(): Promise<EcosystemOffer[] | undefined> {
    try {
      return await call<EcosystemOffer[]>("GET", "/api/ecosystems");
    } catch {
      return undefined;
    }
  }

  /**
   * Give an agent the chosen parts of an ecosystem in one step. Its connectors
   * that sign in through the browser are added unsigned, for the person to sign
   * in to on the agent's own cards. Returns what was given, or null when it did not work.
   */
  async addEcosystem(
    agentId: string,
    ecosystemId: string,
    chosen: { connectors: string[]; skills: string[] },
  ): Promise<EcosystemAdded | null> {
    let added = null as EcosystemAdded | null;
    await this.attemptChange(agentId, async () => {
      added = await call<EcosystemAdded>("POST", `${base(agentId)}/ecosystems`, { id: ecosystemId, ...chosen });
    });
    return added;
  }

  /**
   * Open the service's sign-in page. The tab is opened at once, while the click
   * is still being handled, because browsers block tabs opened later. A caller
   * that had other work to do first opens the tab itself and hands it over.
   */
  async signIn(agentId: string, name: string, opened?: Window | null): Promise<void> {
    const shelved = this.state.connectors.find((connector) => connector.config.name === name);
    const tab = await this.signInTab(shelved ? appProviderOf(shelved.config) : null, opened);
    if (tab === undefined) return;
    const started = await this.attempt(async () => ({ url: checkedSignInPage((await call<{ url: string }>("POST", `${base(agentId)}/connectors/${name}/sign-in`)).url) }), "signIn");
    if (!started) tab?.close();
    else if (tab) tab.location.href = started.url;
    else window.location.href = started.url;
  }

  async signOut(agentId: string, name: string): Promise<void> {
    await this.attempt(() => call("DELETE", `${base(agentId)}/connectors/${name}/sign-in`));
  }

  async detachConnector(agentId: string, name: string): Promise<void> {
    await this.attemptChange(agentId, () => call("DELETE", `${base(agentId)}/connectors/${name}`));
  }

  async attachSkill(agentId: string, name: string): Promise<void> {
    await this.attemptChange(agentId, () => call("POST", `${base(agentId)}/skills`, { name }));
  }

  async detachSkill(agentId: string, name: string): Promise<void> {
    await this.attemptChange(agentId, () => call("DELETE", `${base(agentId)}/skills/${name}`));
  }

  /** Begin a GitHub sign-in. The returned code is shown to the user. */
  async beginGitHubSignIn(): Promise<SignInAttempt | undefined> {
    // Where the person must register an app with GitHub first, the steps are shown, and the sign-in begins once it is saved.
    if (this.needsApp("github")) await this.ownAppsAgain();
    if (this.needsApp("github") && !(await this.setUpApp("github"))) return undefined;
    return this.attempt(() => call<SignInAttempt>("POST", "/api/github/sign-in"));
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

  repositories(accountId: string): Promise<{ fullName: string; private: boolean }[] | undefined> {
    return this.attempt(() => call("GET", `/api/github/accounts/${accountId}/repositories`));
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

  async clone(agentId: string, fullName: string): Promise<void> {
    await this.attempt(() => call("POST", `/api/agents/${agentId}/repositories`, { fullName }));
  }

  /**
   * Install a harness that is not on this machine, with the fixed command Catervas
   * holds for it. Returns nothing when it worked, or what went wrong in words,
   * which the screen shows beside the harness rather than as a page notice.
   */
  async installHarness(harnessId: string): Promise<string | null> {
    try {
      await call<HarnessView>("POST", `/api/harnesses/${harnessId}/install`);
      await this.refreshHarnesses();
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : "The installer did not finish.";
    }
  }

  async refreshHarnesses(): Promise<void> {
    const harnesses = await this.attempt(() =>
      call<HarnessView[]>("GET", "/api/harnesses?refresh=true"),
    );
    if (harnesses) this.set({ harnesses });
  }
}

/** The parts of the state that a move from one place to another changes, as `place.ts` reads them. */
const MOVES: (keyof State)[] = [
  "page",
  "selectedAgentId",
  "agentTab",
  "selectedGroupId",
  "workspaceTab",
  "openDesignSystem",
  "selectedItem",
  "selectedBoardId",
  "globalSection",
  "askingFirstUse",
  // The person's answer to the first-use question takes the question away. The answer can come back over the live
  // connection before the dashboard's own call returns, so it moves the person whichever way it arrives.
  "firstUse",
];

/** The tabs of a workspace's page. */
export type WorkspaceTab = "overview" | "list" | "goal" | "board" | "email" | "jobs" | "activity" | "pages" | "files" | "whiteboards" | "visibility" | "design-system" | "items" | "access" | "members" | "keys" | "settings";

export const store = new Store();

export function useCatervas(): State {
  // The third argument lets a part be drawn outside a browser too, as the tests do.
  return useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
}

function jobPath(scope: BoardScope, workflowId: string): string {
  return `/api/jobs/${scope.kind}/${encodeURIComponent(scope.id)}/${encodeURIComponent(workflowId)}`;
}

/** Where a whiteboard is read and saved. An older workspace board's id holds a colon, so it is encoded. */
function boardPath(scope: BoardScope): string {
  return `/api/boards/${scope.kind}/${encodeURIComponent(scope.id)}`;
}
