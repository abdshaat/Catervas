import { EventEmitter } from "node:events";
import type { StoredEvent } from "@catervas/core";
import { CatervasError } from "./errors.js";
import type { Secrets } from "./vault.js";

/**
 * The first-use question and the checklist it leads to. The first time a person
 * opens Catervas, it asks what they want to use it for, and their answer picks a
 * short checklist that takes them to a first finished piece of work.
 *
 * The answer is kept here, by Catervas, and not by the browser, so that the
 * checklist also shows on a phone and survives a change of browser. Words the
 * person types instead of picking a choice are kept too, in their own words,
 * so that Catervas remembers what they want it for (owner's decision,
 * 2026-11-19). They stay in this computer's vault, are never sent anywhere,
 * and the person can change or remove them in Settings.
 *
 * Most steps tick themselves from what the dashboard already knows, such as a
 * workspace existing. Two things only Catervas sees are recorded here: when an
 * agent last finished a reply, because a conversation is not always open in a
 * browser, and the time each step was first seen done, so that a step such as
 * "give it a first task with that account" counts only a reply after the
 * account was connected.
 */

/**
 * The kinds of project offered on first use, in the order they are shown. Until 6 December 2026 the question asked
 * what kind of work the person wanted help with first; since then it asks for the first project's name and then its
 * kind, because each project gets a workspace of its own (owner, in chat). Since 8 December 2026 the first four are
 * the ready-made spaces the owner chose, and the workspace starts as that space.
 */
export const FIRST_USES = ["software", "finance", "content", "marketing", "client", "other"] as const;
export type FirstUseChoice = (typeof FIRST_USES)[number];

/**
 * The kind each earlier answer now counts as: the answers of the question of 19 November 2026, and "business" and
 * "research" of the question of 6 December 2026. Step names are kept, so a checklist already under way keeps its ticks.
 */
const EARLIER: Record<string, FirstUseChoice> = {
  writing: "content",
  tools: "finance",
  schedule: "marketing",
  explore: "other",
  business: "finance",
  research: "content",
};

function useOf(saved: string | null | undefined): FirstUseChoice | null {
  if (!saved) return null;
  if ((FIRST_USES as readonly string[]).includes(saved)) return saved as FirstUseChoice;
  return EARLIER[saved] ?? null;
}

export interface FirstUseView {
  /** The use chosen, or null when the question has not been answered or was skipped. */
  use: FirstUseChoice | null;
  /** What the person wrote in their own words, or null when they picked a choice or removed it. */
  words: string | null;
  /** True once the person has answered or skipped the question. */
  asked: boolean;
  /** True when the person hid the checklist. */
  hidden: boolean;
  /** When each step was first seen done, by the step's name, in milliseconds since 1970. */
  ticks: Record<string, number>;
  /** When each agent last finished a reply, by the agent's id, while the checklist was in use. */
  replies: Record<string, number>;
}

export interface FirstUseChange {
  use?: FirstUseChoice | null;
  /** The person's own words, or null to remove them. */
  words?: string | null;
  asked?: boolean;
  hidden?: boolean;
  /** Names of steps the dashboard has just seen done. A step already ticked keeps its first time. */
  ticked?: string[];
}

const KEY = "first-use";

/** The step "See where agents ask you", which the dashboard also ticks when the person opens Waiting on you. */
const ANSWERED_STEP = "waiting-on-you";

const EMPTY: FirstUseView = { use: null, words: null, asked: false, hidden: false, ticks: {}, replies: {} };

export class FirstUse extends EventEmitter<{ changed: [FirstUseView] }> {
  constructor(private readonly vault: Secrets) {
    super();
  }

  view(): FirstUseView {
    const saved = this.vault.get(KEY);
    if (!saved) return { ...EMPTY, ticks: {}, replies: {} };
    const parsed = JSON.parse(saved) as Partial<FirstUseView>;
    return {
      // An answer to the earlier question counts as the kind that took its place. One that is no longer offered at
      // all, such as a team of agents, counts as none chosen.
      use: useOf(parsed.use),
      words: parsed.words ?? null,
      asked: parsed.asked ?? false,
      hidden: parsed.hidden ?? false,
      ticks: parsed.ticks ?? {},
      replies: parsed.replies ?? {},
    };
  }

  change(input: FirstUseChange): FirstUseView {
    if (input.use !== undefined && input.use !== null && !FIRST_USES.includes(input.use)) {
      throw new CatervasError(400, "That is not one of the kinds of project Catervas offers.");
    }
    const view = this.view();
    const next: FirstUseView = {
      ...view,
      ...(input.use !== undefined && { use: input.use }),
      ...(input.words !== undefined && { words: input.words?.trim() || null }),
      ...(input.asked !== undefined && { asked: input.asked }),
      ...(input.hidden !== undefined && { hidden: input.hidden }),
    };
    // A new answer starts a new checklist, so the old one's ticks no longer apply.
    if (input.use !== undefined && input.use !== view.use) next.ticks = {};
    const now = Date.now();
    for (const step of input.ticked ?? []) {
      if (!/^[a-z-]{1,40}$/.test(step)) throw new CatervasError(400, "That is not the name of a step.");
      next.ticks[step] ??= now;
    }
    return this.save(next);
  }

  /** The conversations whose reply under way has text in it. */
  private readonly replying = new Set<string>();

  /** The requests of agents that wait for the person, by the agent and the request's number, which repeats between agents. */
  private readonly asking = new Set<string>();

  /**
   * An agent asked and the person answered: here, in the chat or on another device. So the person saw where agents ask,
   * and the step about it is done. A request that ended with no answer, or that Catervas answered itself, is not one.
   */
  private noteAnswer(agentId: string, event: StoredEvent["event"]): void {
    if (event.type === "permission.request" && !event.auto) this.asking.add(`${agentId} ${event.id}`);
    const answered = event.type === "question.answered" || (event.type === "permission.resolved" && this.asking.delete(`${agentId} ${event.id}`) && event.choice !== null);
    if (!answered) return;
    const view = this.view();
    if (view.use !== null && view.ticks[ANSWERED_STEP] === undefined) this.change({ ticked: [ANSWERED_STEP] });
  }

  /**
   * Called for every event an agent sends. Only a reply that has text in it and worked counts: a refused reply has
   * words too, such as "Invalid API key".
   */
  observe(agentId: string, stored: StoredEvent): void {
    const { event, sessionId } = stored;
    this.noteAnswer(agentId, event);
    const reply = `${agentId} ${sessionId}`;
    if (event.type === "message.delta" && event.role === "assistant" && event.parent === undefined) this.replying.add(reply);
    if (event.type !== "turn.end" || !this.replying.delete(reply) || event.reason !== "done") return;
    const view = this.view();
    // Replies matter only while there is a checklist to tick.
    if (!view.asked || view.use === null || view.hidden) return;
    const now = Date.now();
    // It is written at most once a minute,
    // unless a step has been ticked since: then this reply is the first after it.
    const last = view.replies[agentId] ?? 0;
    const lastTick = Math.max(0, ...Object.values(view.ticks));
    if (now - last < 60_000 && last >= lastTick) return;
    this.save({ ...view, replies: { ...view.replies, [agentId]: now } });
  }

  private save(view: FirstUseView): FirstUseView {
    this.vault.set(KEY, JSON.stringify(view));
    this.emit("changed", view);
    return view;
  }
}
