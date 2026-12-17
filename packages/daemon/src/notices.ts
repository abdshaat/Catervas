import { randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import { GOAL_REPORT_LIMIT, cardWorkNote, catervasOpenings, peopleList, type AgentSpec, type GoalState, type GroupSpec, type StoredEvent } from "@catervas/core";
import { CatervasError, waitsToWake } from "./errors.js";
import { timerWakeups, type Wakeups, type WakeupsFor } from "./wakeups.js";
import type { AgentRecord, Store, TeamMessageRecord } from "./store.js";

/**
 * What Catervas itself tells a workspace's agent: that it was given a card, that
 * someone wrote on a card, or the goal the person set. Catervas works as the
 * agent's post office for these notices.
 *
 * In order: a notice is saved, and handed to the agent as a message in one of
 * its own conversations as soon as that conversation is free. An agent that is
 * in the middle of a reply there gets it when the reply ends, and one that is
 * stopped is started first. Each card, and each goal, opens a conversation of
 * its own, so that the agent does not carry the history of earlier work into
 * the next piece.
 *
 * The notices are kept in the tables that once carried messages between the
 * agents of a workspace (`team_messages` and the tables beside it), so that
 * what was saved before is still there.
 */

export interface NoticeLimits {
  /** How many waiting notices are handed over in one go. */
  batch: number;
  /** How many times handing a notice over may fail before it is given up on. */
  attempts: number;
  /** How often waiting notices are looked at again, in case nothing else has. */
  tickMs: number;
  /** How many notices of one workspace are kept. */
  keep: number;
}

/** How long notices for an agent that waits for a place go untried, when nobody says that it woke. */
export const PLACE_RECHECK_MS = 5 * 60_000;

export const NOTICE_LIMITS: NoticeLimits = { batch: 10, attempts: 4, tickMs: 20_000, keep: 2000 };

/** What notices need from the rest of Catervas. */
export interface NoticeHost {
  groups(): GroupSpec[];
  agent(agentId: string): AgentRecord | null;
  /** The agents of a workspace, oldest first. */
  members(groupId: string): AgentSpec[];
  /** Start the agent if it is not running. Resolves once it is. */
  start(agentId: string): Promise<unknown>;
  /** Resolves once nothing is starting or stopping the agent, so that its state can be trusted. */
  settled(agentId: string): Promise<void>;
  /** Whether Catervas is in the middle of starting the agent again, or still owes one of its conversations a message to carry on. */
  unsettled(agentId: string): boolean;
  /** The conversations in which the agent is in the middle of a reply. */
  busy(agentId: string): string[];
  /** Whether the agent still has this conversation, and it is not one a job's run opened. */
  usable(agentId: string, sessionId: string): boolean;
  newSession(agentId: string): Promise<{ id: string }>;
  titleSession(agentId: string, sessionId: string, title: string): void;
  /**
   * Hand the agent notices, named by their numbers, as one message in a conversation. The receiving side keeps
   * the numbers it accepted, and gives "repeat", sending nothing, when every number was accepted before.
   */
  prompt(agentId: string, sessionId: string, text: string, messageIds: number[]): Promise<"accepted" | "repeat">;
  /** Of these notices, the ones the agent has already accepted, each with the conversation it went into. */
  accepted(agentId: string, messageIds: number[]): Map<number, string>;
}

/**
 * All the notices are told of what an agent does: that a reply began or ended in one of its conversations, or
 * that the agent waits for a person to allow something. In the cloud this is what an agent's object tells its
 * workspace's object, so it is kept this small; every other event stays with the agent.
 */
export type TurnNews =
  | { kind: "began"; sessionId: string }
  | { kind: "ended"; sessionId: string; reason: "done" | "cancelled" | "error" | "limit" }
  | { kind: "asking"; sessionId: string | null };

/** What an agent's event tells the notices, or null when it tells them nothing. */
export function turnNews(stored: StoredEvent): TurnNews | null {
  const { event, sessionId } = stored;
  if (event.type === "permission.request") return { kind: "asking", sessionId };
  if (sessionId === null) return null;
  if (event.type === "turn.start") return { kind: "began", sessionId };
  if (event.type === "turn.end") return { kind: "ended", sessionId, reason: event.reason };
  return null;
}

/** Who is calling a tool: an agent, in the workspace it belongs to. */
export interface NoticeCaller {
  agentId: string;
  groupId: string;
  /** The conversation the call said it came from, if it said. */
  conversation?: string | null;
}

/** A workspace's goal as the dashboard shows it. */
export interface GoalView {
  groupId: string;
  /** The goal's text. Empty when none is set. */
  text: string;
  setAt: number | null;
  state: GoalState;
  /** What the agent last said about it. */
  summary: string;
  reportedAt: number | null;
  startedAt: number | null;
  /** The agent the goal is handed to: the workspace's agent, or null when the workspace has none yet. */
  agent: { id: string; name: string } | null;
}

/**
 * The notices being handed over at this moment, so that none is handed over twice at once. Each is noted in the
 * store under the name of the engine that is handing it over. A note left by an engine whose memory has since
 * been cleared names an engine that no longer runs, so the notice counts as waiting again and is handed over
 * afresh; the receiving side ignores it if the first hand-over did reach it.
 */
class Sending {
  /** The name of this running engine, new each time one is made. */
  private readonly hub = randomBytes(6).toString("hex");

  constructor(
    private readonly store: Store,
    private readonly now: () => number,
  ) {}

  add(messageId: number): void {
    this.store.setTeamHandover(messageId, this.hub, this.now());
  }

  has(messageId: number): boolean {
    return this.store.teamHandover(messageId) === this.hub;
  }

  delete(messageId: number): void {
    this.store.clearTeamHandover(messageId);
  }
}

function clip(text: string, limit: number): string {
  const trimmed = text.trim();
  return trimmed.length > limit ? `${trimmed.slice(0, limit - 1)}…` : trimmed;
}

/**
 * The agent of a workspace that Catervas tells about the goal: the oldest one that does not only run jobs. A
 * workspace may hold several agents that the person talks to (owner, 7 December 2026).
 */
export function chatAgentOf(members: AgentSpec[]): AgentSpec | null {
  return members.find((member) => !member.jobsOnly) ?? null;
}

export class Notices extends EventEmitter<{ goal: [view: GoalView] }> {
  private readonly limits: NoticeLimits;
  private readonly now: () => number;
  private readonly queues = new Map<string, Promise<unknown>>();
  /**
   * The agents that wait for a place to wake, as their host said when asked to start them, and when it said so.
   * Their notices are not tried on every look at the clock: the agent wakes by itself when a place frees, and the
   * host then calls `onStarted`. They are tried again after `PLACE_RECHECK_MS` all the same.
   */
  private readonly waitingForPlace = new Map<string, number>();
  /** Notices that are being handed over at this moment, so that none is handed over twice. */
  private readonly sending: Sending;
  /** When waiting notices are next looked at, under the key "tick". */
  private readonly wakeups: Wakeups;
  private closed = false;
  private readonly keepAlive: (work: Promise<unknown>) => void;

  constructor(
    private readonly store: Store,
    private readonly host: NoticeHost,
    options: {
      limits?: Partial<NoticeLimits>;
      now?: () => number;
      wakeups?: WakeupsFor;
      /**
       * Told of each piece of work the engine starts and does not wait for, such as handing a notice over. A host
       * that may stop a program once its call has been answered, as Cloudflare does, keeps it running until then.
       */
      keepAlive?: (work: Promise<unknown>) => void;
    } = {},
  ) {
    super();
    this.keepAlive = options.keepAlive ?? (() => undefined);
    this.limits = { ...NOTICE_LIMITS, ...options.limits };
    this.now = options.now ?? Date.now;
    this.sending = new Sending(store, this.now);
    this.wakeups = (options.wakeups ?? timerWakeups(store))("notices", (key) => {
      if (key === "tick") this.tick();
    }, this.now);
  }

  // ---- starting and stopping with the daemon ----------------------------

  /**
   * Called when the daemon has started. Notices that were waiting when it went down are handed over now. Messages
   * that agents of one workspace had sent each other, saved before a workspace held one agent, are not.
   */
  boot(): void {
    try {
      // A team the person paused, or one paused because its agents wrote to each other too much, from before
      // workspaces held one agent, is let go. A hold for another reason, such as the cloud's spending limit, stays.
      for (const group of this.host.groups()) {
        const state = this.store.teamState(group.id);
        const fromTeams = state.pausedReason === null || /^Its agents sent each other \d+ messages/.test(state.pausedReason);
        if (state.paused && fromTeams) this.store.saveTeamState({ ...state, paused: false, pausedReason: null });
      }
      for (const agentId of this.store.agentsWithWaitingTeamMessages()) {
        for (const message of this.store.waitingTeamMessages(agentId)) {
          if (message.kind !== "notice") this.store.setTeamMessageFailed(message.id, "Agents of a workspace no longer write to each other.");
        }
      }
    } catch (error) {
      console.error(`The waiting notices could not be read: ${(error as Error).message}`);
    }
    this.tick();
    this.wakeups.start();
  }

  close(): void {
    this.closed = true;
    this.wakeups.close();
  }

  /** Look again at every agent that has a notice waiting, in case nothing else has told it the agent is free. */
  tick(): void {
    if (this.closed) return;
    let waiting = false;
    try {
      const agents = this.store.agentsWithWaitingTeamMessages();
      waiting = agents.length > 0;
      for (const agentId of agents) this.pump(agentId);
    } catch (error) {
      console.error(`The waiting notices could not be read: ${(error as Error).message}`);
      waiting = true;
    }
    // Nothing is looked at while nothing waits, so that a host whose clock costs something to wake, as an
    // object's alarm in the cloud, is not woken for nothing.
    if (waiting) this.wakeups.set("tick", this.now() + this.limits.tickMs);
    else this.wakeups.clear("tick");
  }

  /** Something now waits: the clock looks again in a little while, if not sooner. */
  private remind(): void {
    if (this.closed) return;
    this.wakeups.set("tick", this.now() + this.limits.tickMs);
  }

  // ---- the goal ---------------------------------------------------------

  private group(groupId: string): GroupSpec {
    const group = this.host.groups().find((each) => each.id === groupId);
    if (!group) throw new CatervasError(404, "There is no workspace with that id.");
    return group;
  }

  /** The workspace's goal and how it stands. */
  goal(groupId: string): GoalView {
    const group = this.group(groupId);
    const state = this.store.teamState(groupId);
    const agent = chatAgentOf(this.host.members(groupId));
    return {
      groupId,
      text: group.goal.text,
      setAt: group.goal.setAt,
      state: group.goal.text.trim() === "" ? "not-started" : state.goalState,
      summary: state.goalSummary,
      reportedAt: state.goalReportedAt,
      startedAt: state.goalStartedAt,
      agent: agent ? { id: agent.id, name: agent.name } : null,
    };
  }

  /** Every workspace's goal. */
  goals(): GoalView[] {
    return this.host.groups().map((group) => this.goal(group.id));
  }

  /** Tell open dashboards how the goal stands, after something changed, such as which agent is in the workspace. */
  refresh(groupId: string): void {
    if (!this.host.groups().some((group) => group.id === groupId)) return;
    this.emit("goal", this.goal(groupId));
  }

  /** The person changed the goal. A new goal has not been handed to the agent yet, whatever was reported about the one before it. */
  onGoalChanged(groupId: string, before: string, after: string): void {
    if (before !== after) {
      const state = this.store.teamState(groupId);
      this.store.saveTeamState({ ...state, goalState: "not-started", goalSummary: "", goalReportedAt: null, goalStartedAt: null });
    }
    this.refresh(groupId);
  }

  /** Hand the goal to the workspace's agent, which then works on it and reports. */
  startGoal(groupId: string): GoalView {
    const group = this.group(groupId);
    const goal = group.goal.text.trim();
    if (goal === "") throw new CatervasError(409, "Set a goal first.");
    const agent = chatAgentOf(this.host.members(groupId));
    if (!agent) throw new CatervasError(409, "Make the workspace's agent first. The goal is handed to it.");
    const state = this.store.teamState(groupId);
    this.store.saveTeamState({ ...state, goalState: "working", goalSummary: "", goalReportedAt: null, goalStartedAt: this.now() });
    const words = [
      `The person has set this goal for the workspace "${group.name}" and asks you to reach it:`,
      "",
      goal,
      "",
      'Work on it from here. When it is reached, check that it works, then call report_goal of the catervas-workspace connection with state "done" and a summary for the person: what was made, where it is, and how to try it. If you cannot go on without the person, call report_goal with state "blocked" and say what is needed. For a word on how far you are while the work goes on, use state "working".',
    ].join("\n");
    // Each goal opens a conversation of its own, so that it does not carry the history of the last goal into this one.
    this.notify(group, agent, words, `The goal was handed to ${agent.name}.`, `goal:${this.now()}`);
    return this.goal(groupId);
  }

  /** What the calling agent is told about its workspace's goal when it asks. */
  readGoal(caller: NoticeCaller): unknown {
    const view = this.goal(caller.groupId);
    if (view.text.trim() === "") return { goal: null, note: "The person has set no goal for this workspace." };
    return { goal: view.text, state: view.state, lastReport: view.summary || null };
  }

  /** The calling agent reports on its workspace's goal. */
  reportGoal(caller: NoticeCaller, args: { state: unknown; summary: unknown }): string {
    const group = this.group(caller.groupId);
    if (!this.host.members(caller.groupId).some((member) => member.id === caller.agentId)) {
      throw new CatervasError(404, "You are no longer in this workspace.");
    }
    if (group.goal.text.trim() === "") throw new CatervasError(409, "The person has set no goal for this workspace, so there is nothing to report on.");
    const reported = typeof args.state === "string" ? args.state.trim().toLowerCase() : "";
    if (reported !== "done" && reported !== "blocked" && reported !== "working") {
      throw new CatervasError(400, '"state" must be "done" when the goal is reached, "blocked" when you cannot go on without the person, or "working" for a word on how far you are.');
    }
    if (typeof args.summary !== "string" || args.summary.trim() === "") throw new CatervasError(400, '"summary" must be text, and not empty.');
    const summary = args.summary.trim();
    if (summary.length > GOAL_REPORT_LIMIT) {
      throw new CatervasError(
        400,
        `"summary" is ${summary.length.toLocaleString("en-US")} characters long, and the most is ${GOAL_REPORT_LIMIT.toLocaleString("en-US")}. Keep it to the result and what is needed, put the detail in a page of the workspace or a pull request, and name that here.`,
      );
    }
    const state = this.store.teamState(group.id);
    this.store.saveTeamState({ ...state, goalState: reported, goalSummary: summary, goalReportedAt: this.now(), goalStartedAt: state.goalStartedAt ?? this.now() });
    this.refresh(group.id);
    return `Recorded. The person sees it on the workspace's page.${reported === "working" ? "" : " Say the same in your reply, and end it."}`;
  }

  // ---- holding notices back ------------------------------------------------

  /**
   * Hold a workspace's notices back, as the cloud does when the workspace has used all of its spending limit, so
   * that a notice does not wake an agent whose every call to the model would be refused. What arrives meanwhile
   * waits. `reason` says why, so that only the same reason lets them go again.
   */
  hold(groupId: string, reason: string): void {
    const state = this.store.teamState(groupId);
    if (!state.paused) this.store.saveTeamState({ ...state, paused: true, pausedReason: reason });
  }

  /** Let a workspace's held notices go, if they were held for this reason. */
  release(groupId: string, reason: string): void {
    const state = this.store.teamState(groupId);
    if (!state.paused || state.pausedReason !== reason) return;
    this.store.saveTeamState({ ...state, paused: false, pausedReason: null });
    for (const member of this.host.members(groupId)) this.pump(member.id);
  }

  /** Whether a workspace's notices are held back. */
  held(groupId: string): boolean {
    return this.store.teamState(groupId).paused;
  }

  // ---- the board's cards ------------------------------------------------

  /**
   * Tell an agent something about the workspace's board of cards, such as a card it was given. A stopped agent is
   * started first. `shown` is the short line kept with the notice.
   */
  tellAboutCard(
    groupId: string,
    agentId: string,
    words: string,
    shown: string,
    about: { cardId: string; continues?: string | null; by?: string | null },
  ): void {
    const group = this.group(groupId);
    const to = this.host.members(groupId).find((member) => member.id === agentId);
    if (!to) return;
    const thread = `card:${about.cardId}`;
    // A card that goes on with an earlier card's work is told in that card's conversation, if it is still there.
    if (about.continues && about.continues !== about.cardId && this.store.teamConversation(agentId, thread) === null) {
      const earlier = this.store.teamConversation(agentId, `card:${about.continues}`);
      if (earlier && this.host.usable(agentId, earlier)) this.store.setTeamConversation(agentId, thread, earlier);
    }
    this.notify(group, to, words, shown, thread);
  }

  /**
   * An agent asked the person something on a card, or gave the person a card: what is said about that card
   * later, such as the person's answer, goes to the conversation it asked from. That conversation is the one the
   * tool call named, when it named one of the agent's own; otherwise the one the agent is replying in.
   */
  followCard(agentId: string, cardId: string, conversation: string | null): void {
    const session = conversation !== null && this.host.usable(agentId, conversation) ? conversation : this.sessionOf(agentId);
    if (session !== null) this.store.setTeamConversation(agentId, `card:${cardId}`, session);
  }

  // ---- handing notices over in the middle of a reply ---------------------

  /** The conversation the agent is writing its reply in. */
  private sessionOf(agentId: string): string | null {
    const busy = this.host.busy(agentId);
    if (busy.length <= 1) return busy[0] ?? null;
    const known = this.store.teamConversations(agentId);
    return busy.find((sessionId) => known.has(sessionId)) ?? busy[busy.length - 1]!;
  }

  /**
   * What is waiting for the calling agent in the conversation it is writing in, to be given to it with a tool's
   * answer. An agent in the middle of a long reply would otherwise hear of it only when the reply has ended,
   * which for a comment that changes the work means after the wrong thing is built. What is handed over this way
   * does not come again as a message.
   */
  arrived(caller: NoticeCaller): string {
    const sessionId = this.callingSession(caller);
    // Not in a conversation a job's run opened, and not while the workspace's notices are held.
    if (sessionId === null || !this.host.usable(caller.agentId, sessionId) || this.held(caller.groupId)) return "";
    // Only what belongs in this very conversation, such as a comment on the card being worked on here. A new card
    // or a new goal opens a conversation of its own once this reply ends, rather than landing in this one.
    const waiting = this.store
      .waitingTeamMessages(caller.agentId)
      .filter((message) => message.kind === "notice" && !this.sending.has(message.id))
      .filter((message) => this.target(message) === sessionId)
      .slice(0, this.limits.batch);
    if (waiting.length === 0) return "";
    this.handed(caller.agentId, sessionId, waiting);
    const text =
      waiting.length === 1 ? waiting[0]!.prompt : waiting.map((message, index) => `--- ${index + 1} of ${waiting.length} ---\n${message.prompt}`).join("\n\n");
    return `\n\n${waiting.length === 1 ? "This arrived for you while you were working. It is" : `These ${waiting.length} things arrived for you while you were working. They are`} handed to you here and will not come again as a message, so deal with ${waiting.length === 1 ? "it" : "them"} in this reply:\n\n${text}`;
  }

  /**
   * The conversation a tool call came from: the one the call named, or, when it named none, the only conversation
   * in which the agent is replying. It is never guessed among several, because what is handed over goes into the
   * answer of this very call: a guess handed one conversation's notice, such as the person's answer to a question
   * asked there, to another conversation of the same agent.
   */
  private callingSession(caller: NoticeCaller): string | null {
    if (caller.conversation) return caller.conversation;
    const busy = this.host.busy(caller.agentId);
    return busy.length === 1 ? busy[0]! : null;
  }

  /** Write down that notices were handed to an agent in one of its conversations. */
  private handed(agentId: string, sessionId: string, messages: TeamMessageRecord[]): void {
    const at = this.now();
    for (const message of messages) {
      this.store.setTeamMessageDelivered(message.id, sessionId, at);
      // What comes later about the same card goes to this conversation.
      if (message.thread) {
        const own = this.store.teamConversation(agentId, message.thread);
        if (own === null || !this.host.usable(agentId, own)) this.store.setTeamConversation(agentId, message.thread, sessionId);
      }
    }
  }

  // ---- what the rest of Catervas tells the notices ------------------------

  /** An agent's reply began or ended, or the agent waits for a person to allow something. */
  onEvent(agentId: string, news: TurnNews): void {
    // What waited for a conversation can go once the reply in it has ended.
    if (news.kind === "ended") this.pump(agentId);
  }

  /** The agent has just started: what was waiting for it can be handed over. */
  onStarted(agentId: string): void {
    this.waitingForPlace.delete(agentId);
    this.pump(agentId);
  }

  /** A conversation is being deleted. What would have gone to it opens a new one instead. */
  onSessionDeleted(agentId: string, sessionId: string): void {
    this.store.dropTeamConversation(agentId, sessionId);
  }

  /** An agent was deleted. What was waiting for it has nowhere to go. */
  onRemoved(agent: AgentSpec): void {
    this.store.dropTeamTurnsOf(agent.id);
    for (const message of this.store.waitingTeamMessages(agent.id)) {
      this.store.setTeamMessageFailed(message.id, `${agent.name} was deleted before it could be handed over.`);
    }
    const groupId = agent.group?.groupId;
    if (groupId) this.refresh(groupId);
  }

  // ---- handing notices over ---------------------------------------------

  /** Something Catervas tells an agent. */
  private notify(group: GroupSpec, to: AgentSpec, words: string, shown: string, thread: string | null): void {
    this.store.insertTeamMessage(
      {
        groupId: group.id,
        kind: "notice",
        fromId: null,
        fromName: "Catervas",
        toId: to.id,
        toName: to.name,
        taskId: null,
        body: shown,
        prompt: `${catervasOpenings.notice()}\n\n${words}`,
        urgent: false,
        fromSession: null,
        thread,
        createdAt: this.now(),
      },
      group.ownerId,
    );
    this.store.trimTeamMessages(group.id, this.limits.keep);
    this.refresh(group.id);
    this.pump(to.id);
  }

  /** One thing at a time for each agent, in the order it was asked for. */
  private enqueue<T>(agentId: string, work: () => Promise<T>): Promise<T | undefined> {
    const previous = this.queues.get(agentId) ?? Promise.resolve();
    const next = previous.then(async () => {
      if (this.closed) return undefined;
      try {
        return await work();
      } catch (error) {
        // Nothing one notice meets may stop the ones behind it.
        console.error(`A notice met an error: ${(error as Error).stack ?? error}`);
        return undefined;
      }
    });
    this.queues.set(agentId, next);
    this.keepAlive(next);
    void next.then(() => {
      if (this.queues.get(agentId) === next) this.queues.delete(agentId);
    });
    return next;
  }

  private pump(agentId: string): void {
    this.remind();
    void this.enqueue(agentId, () => this.deliver(agentId));
  }

  /**
   * The conversation of the agent that a notice belongs in, or null when a new one must be opened. By the
   * owner's request of 2026-11-18, each piece of work has a conversation of its own: a notice about a card or a
   * goal goes to that card's or goal's conversation, and the first one opens it. Anything else goes to the
   * conversation where the agent last heard from Catervas.
   */
  private target(message: TeamMessageRecord): string | null {
    const usable = (sessionId: string | null) => (sessionId && this.host.usable(message.toId, sessionId) ? sessionId : null);
    if (message.thread) return usable(this.store.teamConversation(message.toId, message.thread));
    return usable(this.store.teamConversation(message.toId, ""));
  }

  /** The name a new conversation is given, so that the person can tell which work it holds. */
  private titleFor(thread: string, group: GroupSpec | undefined): string {
    const groupName = group?.name ?? "workspace";
    const [kind, id] = [thread.slice(0, thread.indexOf(":")), thread.slice(thread.indexOf(":") + 1)];
    if (kind === "card") return `Card · ${clip(this.store.getKanbanCard(id)?.title ?? "a card", 80)}`;
    if (kind === "goal") {
      const goal = group?.goal.text.trim().split("\n")[0] ?? "";
      return goal ? `Goal · ${clip(goal, 80)}` : `Goal · ${groupName}`;
    }
    return `Catervas · ${groupName}`;
  }

  /**
   * Hand an agent what is waiting for it. The agent is started first if it is not running. Notices for a
   * conversation in which the agent is in the middle of a reply stay waiting; they go when that reply ends.
   */
  private async deliver(agentId: string): Promise<void> {
    let waiting = this.store.waitingTeamMessages(agentId).filter((message) => message.kind === "notice");
    if (waiting.length === 0) return;
    const groupId = waiting[0]!.groupId;
    const record = this.host.agent(agentId);
    if (!record || record.spec.group?.groupId !== groupId) {
      for (const message of waiting) this.store.setTeamMessageFailed(message.id, `${message.toName} is no longer in the workspace.`);
      return;
    }
    if (this.held(groupId)) return;
    const name = record.spec.name;
    // Whatever is starting or stopping the agent finishes first, so that the agent is seen as it really is.
    await this.host.settled(agentId);
    let agent = this.host.agent(agentId);
    if (!agent) return;
    if (agent.state !== "running") {
      const since = this.waitingForPlace.get(agentId);
      if (since !== undefined && this.now() - since < PLACE_RECHECK_MS) return;
      try {
        await this.host.start(agentId);
        this.waitingForPlace.delete(agentId);
      } catch (error) {
        // Too many agents are awake for a cap. That is no failed try: the notices wait for the agent's place.
        if (waitsToWake(error)) {
          this.waitingForPlace.set(agentId, this.now());
          return;
        }
        for (const message of waiting) {
          if (this.store.bumpTeamMessageAttempts(message.id) >= this.limits.attempts) {
            this.store.setTeamMessageFailed(message.id, `${name} was not running and could not be started: ${(error as Error).message}`);
          }
        }
        return;
      }
      agent = this.host.agent(agentId);
      if (!agent || agent.state !== "running") return;
    }
    // Catervas is about to start the agent again for another reason. The notices go once it is back.
    if (this.host.unsettled(agentId) || this.held(groupId)) return;
    waiting = this.store.waitingTeamMessages(agentId).filter((message) => message.kind === "notice");
    // Each conversation's notices are handed over together. Those that belong in no conversation yet are put
    // together by the new conversation each would open, so that two unrelated cards never share one.
    const bySession = new Map<string, { target: string | null; opens: string; all: TeamMessageRecord[] }>();
    for (const message of waiting) {
      const sessionId = this.target(message);
      const opens = sessionId === null ? (message.thread ?? "") : "";
      const key = sessionId === null ? `new ${opens}` : `session ${sessionId}`;
      const entry = bySession.get(key) ?? { target: sessionId, opens, all: [] };
      entry.all.push(message);
      bySession.set(key, entry);
    }
    for (const { target, opens, all } of bySession.values()) {
      if (target !== null && this.host.busy(agentId).includes(target)) continue;
      // What was handed over with a tool's answer in the meantime is not sent again.
      let messages = all.filter((message) => this.store.teamMessage(message.id)?.state === "waiting").slice(0, this.limits.batch);
      if (messages.length === 0) continue;
      // What the agent accepted before, from a hand-over whose end was not written down, is not sent again.
      if (this.repeated(agentId, messages)) messages = messages.filter((message) => this.store.teamMessage(message.id)?.state === "waiting");
      if (messages.length === 0) continue;
      for (const message of messages) this.sending.add(message.id);
      const text =
        messages.length === 1
          ? messages[0]!.prompt
          : [catervasOpenings.several(messages.length), ...messages.map((message, index) => `\n--- ${index + 1} of ${messages.length} ---\n${message.prompt}`)].join("\n");
      let sessionId = target;
      let repeat = false;
      try {
        for (let attempt = 0; ; attempt += 1) {
          let opened = false;
          if (sessionId === null) {
            sessionId = (await this.host.newSession(agentId)).id;
            const group = this.host.groups().find((each) => each.id === groupId);
            this.host.titleSession(agentId, sessionId, this.titleFor(opens, group));
            // The first conversation opened is where Catervas's word that names no card goes.
            const general = this.store.teamConversation(agentId, "");
            if (opens === "" || general === null || !this.host.usable(agentId, general)) this.store.setTeamConversation(agentId, "", sessionId);
            opened = true;
          }
          try {
            // In a conversation that is new to the agent, it is first told who the workspace's people are, when
            // there are several, so that it knows that "the person" means the workspace's Owners.
            const people = opened ? this.peopleNote(groupId) : "";
            // A card's new conversation also starts from the card's handover and acceptance checks, as they are now,
            // whatever opened it: the card given again, a comment, or a fresh attempt after the old one stopped.
            // The cards come from the messages, not from `opens`: a conversation of the card that could not be picked
            // up again after a restart opens a new one here too, with `opens` empty.
            const work = opened ? this.cardWork(groupId, agentId, messages) : "";
            const full = [text, work, people].filter((part) => part !== "").join("\n\n");
            const taken = await this.host.prompt(agentId, sessionId, full, messages.map((message) => message.id));
            if (taken === "repeat") {
              // Another hand-over of the same notices reached the agent first.
              this.repeated(agentId, messages);
              for (const message of messages) this.sending.delete(message.id);
              repeat = true;
            }
            break;
          } catch (error) {
            const status = error instanceof CatervasError ? error.status : 0;
            // A conversation from before the agent was restarted, which its harness could not pick up again.
            if (attempt === 0 && !opened && (status === 404 || status === 409) && this.host.agent(agentId)?.state === "running") {
              this.store.dropTeamConversation(agentId, sessionId);
              sessionId = null;
              continue;
            }
            throw error;
          }
        }
      } catch (error) {
        if (waitsToWake(error)) {
          // The agent fell asleep meanwhile and waits for a place to wake: no failed try, as above.
          for (const message of messages) this.sending.delete(message.id);
          // An agent that is still running waits only for the place of the conversation just opened, as in the cloud
          // with a container for each conversation. That conversation keeps the card's notices, so that the next try
          // goes into it and does not open another one beside it.
          if (sessionId !== null && sessionId !== target && opens !== "" && this.host.agent(agentId)?.state === "running") {
            this.store.setTeamConversation(agentId, opens, sessionId);
          }
          this.waitingForPlace.set(agentId, this.now());
          return;
        }
        for (const message of messages) {
          this.sending.delete(message.id);
          if (this.store.bumpTeamMessageAttempts(message.id) >= this.limits.attempts) {
            this.store.setTeamMessageFailed(message.id, `${name} could not be given it: ${(error as Error).message}`);
          }
        }
        continue;
      }
      if (repeat) continue;
      this.handed(agentId, sessionId!, messages);
      for (const message of messages) this.sending.delete(message.id);
    }
  }

  /**
   * What a card's new conversation reads first about the card's work (core cardWorkNote), for each card of these
   * messages that is on this workspace's board and given to this agent. A card the agent gave the person, such as a
   * question asked with ask_the_person, has no work of the agent's to go on with, so its answer gets no note.
   */
  private cardWork(groupId: string, agentId: string, messages: TeamMessageRecord[]): string {
    const cards = [...new Set(messages.flatMap((message) => (message.thread?.startsWith("card:") ? [message.thread.slice("card:".length)] : [])))];
    return cards
      .filter((cardId) => this.store.context.hasCard(groupId, cardId) && this.store.getKanbanCard(cardId)?.assignee === agentId)
      .map((cardId) => cardWorkNote(cardId, this.store.context.handover(groupId, cardId), this.store.context.checks(groupId, cardId)))
      .join("\n\n");
  }

  /** Who the people of a workspace are, when it has more than one; empty otherwise. */
  private peopleNote(groupId: string): string {
    const people = this.store.account.members(groupId);
    if (people.length <= 1) return "";
    return `(The people of the workspace: ${peopleList(people)}. "The person" means its Owners.)`;
  }

  /**
   * Write down as handed over the notices the agent says it accepted before, each in the conversation it went
   * into. Gives whether there were any.
   */
  private repeated(agentId: string, messages: TeamMessageRecord[]): boolean {
    const accepted = this.host.accepted(agentId, messages.map((message) => message.id));
    for (const message of messages) {
      const sessionId = accepted.get(message.id);
      if (sessionId === undefined) continue;
      this.handed(agentId, sessionId, [message]);
      this.sending.delete(message.id);
    }
    return accepted.size > 0;
  }
}
