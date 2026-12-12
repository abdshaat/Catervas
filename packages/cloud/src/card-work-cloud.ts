import { cardWorkState, pullRequestsIn, type CardWork, type CardWorkState, type PlanStep } from "@catervas/core";
import type { KanbanCardDetail } from "../../daemon/src/kanban.js";
import type { Store } from "../../daemon/src/store.js";
import type { AgentMirror } from "./agents-door.js";

/*
 * What an agent does with its card, in Catervas Cloud (card kcard_0ca36d0a96), worked out from the same facts as on a
 * person's own computer (`manager.ts`, `cardWork` and `cardWorkMarks`) so that the card and its tile agree:
 *
 * - which conversation belongs to the card: the notices keep it in the workspace's own database, as "card:<id>";
 * - whether a reply goes on in it, or an approval waits in it: the agent's mirror, which its object sends;
 * - whether a question asked with ask_in_chat waits in it: the agent's last view, which its object sends too;
 * - how the newest reply in it ended: kept here from what the agent's object tells, for card conversations only.
 *
 * The steps, the pull request found in the conversation and when it last changed stay in the agent's own object,
 * which the opened card asks for them. The marks on the board never call an agent's object.
 *
 * One difference from a person's own computer: there, a reply that ended but still waits on something it started
 * counts as working. The cloud's mirror lists only the replies going on, so such a card shows its newest end.
 */

/** How the newest reply in a card's conversation ended, and when. */
export interface KeptEnd {
  reason: "done" | "cancelled" | "error" | "limit";
  at: number;
}

/** What the agent's object answers about a card's conversation, for the opened card. */
export interface CardConversationFacts {
  steps: PlanStep[];
  lastEnd: KeptEnd | null;
  lastTs: number | null;
  pullTexts: string[];
}

/** What the workspace's object knows of its agents, for the cards' work. */
export interface CardWorkSource {
  store: Store;
  mirror(agentId: string): AgentMirror | null;
  /** The conversations in which a question asked with ask_in_chat still waits, from the agent's last view. */
  chatAsking(agentId: string): string[];
  /** How the newest reply ended in each of the agent's card conversations, by conversation. */
  ends(agentId: string): Record<string, KeptEnd>;
}

/** The state of a card's work, from the facts the workspace holds. */
export function cloudCardState(source: CardWorkSource, agentId: string, sessionId: string | null, cardDone: boolean, end?: KeptEnd | null): CardWorkState {
  const mirror = source.mirror(agentId);
  const has = sessionId !== null;
  return cardWorkState({
    hasConversation: has,
    asking: has && ((mirror?.askingIn ?? []).includes(sessionId) || source.chatAsking(agentId).includes(sessionId)),
    busy: has && (mirror?.busy ?? []).includes(sessionId),
    agentFailed: mirror?.state === "error",
    lastEnd: (end !== undefined ? end : has ? source.ends(agentId)[sessionId] : null)?.reason ?? null,
    cardDone,
  });
}

/** The card's conversation of an agent, while the agent still has it. */
export function cardConversation(source: CardWorkSource, agentId: string, cardId: string): string | null {
  const sessionId = source.store.teamConversation(agentId, `card:${cardId}`);
  if (sessionId === null) return null;
  const sessions = source.mirror(agentId)?.sessions;
  // The mirror lists the agent's newest 200 conversations; an older one is still the card's.
  return sessions === undefined || sessions.length < 200 || sessions.includes(sessionId) ? sessionId : null;
}

/**
 * The marks on a board's tiles: the state of each card given to an agent of the workspace that has a conversation
 * for it, outside the finished column. Only the workspace's own facts are read.
 */
export function cloudCardWorkMarks(source: CardWorkSource, groupId: string, finishedColumnId: string | null): Record<string, CardWorkState> {
  const marks: Record<string, CardWorkState> = {};
  const conversations = new Map<string, Map<string, string>>();
  for (const { cardId, agentId } of source.store.listKanbanAgentCards(groupId, finishedColumnId)) {
    if (!source.mirror(agentId)) continue;
    if (!conversations.has(agentId)) conversations.set(agentId, source.store.cardConversations(agentId));
    const sessionId = conversations.get(agentId)!.get(cardId);
    if (sessionId === undefined || cardConversation(source, agentId, cardId) === null) continue;
    marks[cardId] = cloudCardState(source, agentId, sessionId, false);
  }
  return marks;
}

/**
 * What the agent a card is given to does with it, for the opened card. `ask` reads the conversation's own facts from
 * the agent's object; when it fails, the card still shows the state, without steps. Null for a card given to a
 * person, to nobody, or to an agent the workspace does not hold.
 */
export async function cloudCardWork(
  source: CardWorkSource,
  card: KanbanCardDetail,
  cardDone: boolean,
  ask: (agentId: string, sessionId: string) => Promise<CardConversationFacts | null>,
  keepEnd: (agentId: string, sessionId: string, end: KeptEnd) => void,
): Promise<CardWork | null> {
  const assignee = card.assignee;
  if (assignee?.kind !== "agent") return null;
  const mirror = source.mirror(assignee.id);
  if (!mirror) return null;
  const agentId = assignee.id;
  const sessionId = cardConversation(source, agentId, card.id);
  const facts = sessionId !== null ? await ask(agentId, sessionId).catch(() => null) : null;
  let end = sessionId !== null ? (source.ends(agentId)[sessionId] ?? null) : null;
  // A reply that ended before the workspace kept ends is learned from the agent's object, and kept for the marks.
  if (sessionId !== null && facts?.lastEnd && (end === null || facts.lastEnd.at > end.at)) {
    end = facts.lastEnd;
    keepEnd(agentId, sessionId, end);
  }
  const fromComments = [...card.comments].reverse().flatMap((comment) => (comment.author?.id === agentId ? pullRequestsIn(comment.body).reverse() : []));
  const fromConversation = (facts?.pullTexts ?? []).flatMap((text) => pullRequestsIn(text).reverse());
  return {
    state: cloudCardState(source, agentId, sessionId, cardDone, end),
    agent: { id: agentId, name: mirror.name },
    sessionId,
    steps: facts?.steps ?? [],
    pullRequest: fromComments[0] ?? fromConversation[0] ?? null,
    lastActive: facts?.lastTs ?? end?.at ?? null,
  };
}

/** The cards whose work may look different after an agent's mirror changed: those whose conversation changed its busy or asking. */
export function cardsTouched(source: CardWorkSource, agentId: string, before: AgentMirror | null, after: AgentMirror | null, chatBefore: string[], chatAfter: string[]): string[] {
  const failedChanged = (before?.state === "error") !== (after?.state === "error");
  const flip = (a: string[] | undefined, b: string[] | undefined) => {
    const left = new Set(a ?? []);
    const right = new Set(b ?? []);
    return new Set([...left, ...right].filter((each) => left.has(each) !== right.has(each)));
  };
  const changed = new Set([...flip(before?.busy, after?.busy), ...flip(before?.askingIn, after?.askingIn), ...flip(chatBefore, chatAfter)]);
  if (!failedChanged && changed.size === 0) return [];
  return [...source.store.cardConversations(agentId)].filter(([, sessionId]) => failedChanged || changed.has(sessionId)).map(([cardId]) => cardId);
}
