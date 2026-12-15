import { checkLine } from "@catervas/core";
import { CatervasError } from "../errors.js";
import type { McpTool } from "../mcp-server.js";
import type { ContextCenter } from "./context-center.js";

/*
 * The tools with which Cato reads a card's acceptance checks and reads and writes its handover (card-progress.ts), on
 * both hosts. They act only on the card that opened the conversation the call came from, which the host finds in
 * its own record of card conversations, never in the tool's arguments. No tool here adds, changes, marks or removes a
 * check: only the person and Catervas's checking steps do (spec "Context center", section "Acceptance checks").
 */

/**
 * The cards whose conversation the call came from, as the host found them (store.cardsOfConversation), or the
 * sentence that says why there is none: no conversation named, a run of a job, or a conversation no card opened.
 * Usually one card; several when a card went on in an earlier card's conversation.
 */
export type ConversationCards = () => string[] | string;

/**
 * The cards of a conversation for ConversationCards, from what both hosts know about it. A conversation also follows
 * the cards the agent gave the person from it, such as a question asked with ask_the_person, so only the cards given
 * to the calling agent count, unless none of them is.
 */
export function conversationCards(
  conversation: string | null,
  inRun: boolean,
  cardsOf: (conversation: string) => string[],
  givenToCaller: (cardId: string) => boolean,
): string[] | string {
  if (conversation === null) return "Catervas cannot tell which conversation this call came from, so it cannot find the card. Say how the work stands in your reply instead.";
  if (inRun) return "This conversation is a run of a job or a loop, which no card opened, so it has no card's checks or handover.";
  const cards = cardsOf(conversation);
  if (cards.length === 0) return "No card opened this conversation, so it has no card's checks or handover. These tools work in a conversation that a card opened.";
  const mine = cards.filter(givenToCaller);
  return mine.length > 0 ? mine : cards;
}

const CARD = {
  type: "string",
  description: "The card's id. Leave it out: it is the card that opened this conversation. Give it only when Catervas asks which card you mean.",
};

export const CARD_PROGRESS_TOOLS: readonly McpTool[] = [
  {
    name: "read_acceptance_checks",
    description:
      "Read the acceptance checks of the card that opened this conversation: what must hold before the card is finished, how to check each one, and whether it is open, passed or failed, with its evidence. " +
      "Work on one open check at a time, in their order, and do not repeat work that a passed check covers. " +
      "Catervas keeps the checks. You cannot add, change or mark one: Catervas's checking steps and the person mark them, each with its evidence. " +
      "If a check seems wrong or missing, say so on the card with comment_on_board_card.",
    inputSchema: { type: "object", properties: { card: CARD } },
  },
  {
    name: "read_card_handover",
    description:
      "Read the handover of the card that opened this conversation: the progress note that the last conversation of the card wrote with write_card_handover, with its last commit. " +
      "Read it with the acceptance checks at the start of the work, and go on from what it says is open.",
    inputSchema: { type: "object", properties: { card: CARD } },
  },
  {
    name: "write_card_handover",
    description:
      "Write the handover of the card that opened this conversation, so that a later conversation of the card goes on from where this one stops. " +
      "Write it at the end of the work, and also before a long step that can stop half-way. It replaces the handover before, so carry over what still holds. " +
      "Say what is finished, what is open and what failed, by the acceptance checks' numbers, with the branch and the last commit. " +
      "Keep it short and about this card's work only: lessons for every later card go to propose_context_change. At most 4,000 characters. Never write a secret in it.",
    inputSchema: {
      type: "object",
      properties: {
        card: CARD,
        note: { type: "string", description: "What is finished, what is open and what failed, and where the work is." },
        last_commit: { type: "string", description: "The last commit of the card's work, 7 to 40 hex characters. Leave it out when there is none." },
      },
      required: ["note"],
    },
  },
];

export const CARD_PROGRESS_TOOL_NAMES: ReadonlySet<string> = new Set(CARD_PROGRESS_TOOLS.map((tool) => tool.name));

const SECRET = /\b(sk-[A-Za-z0-9_-]{8,}|AIza[A-Za-z0-9_-]{8,}|xai-[A-Za-z0-9_-]{8,}|ghp_[A-Za-z0-9]{8,}|github_pat_[A-Za-z0-9_]{8,})/;

/** The card this call acts on: the conversation's card, or one of its cards when the call names it. */
export function cardOf(cards: ConversationCards | undefined, named: unknown): string {
  const found = cards ? cards() : "This Catervas cannot tell which conversation this call came from, so it cannot find the card.";
  if (typeof found === "string") throw new CatervasError(409, found);
  const asked = typeof named === "string" && named.trim() !== "" ? named.trim() : null;
  if (asked !== null) {
    if (found.includes(asked)) return asked;
    throw new CatervasError(403, `Card ${asked} did not open this conversation. This conversation belongs to ${found.map((id) => `card ${id}`).join(" and ")}.`);
  }
  if (found.length === 1) return found[0]!;
  throw new CatervasError(409, `This conversation belongs to several cards: ${found.join(", ")}. Name the card you mean with "card".`);
}

/** Run one of the tools for an agent of the workspace. */
export function callCardProgressTool(context: ContextCenter, groupId: string, agentName: string, cards: ConversationCards | undefined, name: string, args: Record<string, unknown>): unknown {
  const cardId = cardOf(cards, args.card);
  if (name === "read_acceptance_checks") {
    const checks = context.cards.checks(groupId, cardId);
    if (checks.length === 0) return `Card ${cardId} has no acceptance checks yet. Work from the card's description, and ask on the card with comment_on_board_card if it does not say when the work is finished.`;
    const next = checks.find((check) => check.state !== "passed");
    return [`The acceptance checks of card ${cardId}:`, ...checks.map(checkLine), next ? `The next check to work on is ${next.position} (${next.id}).` : "Every check is passed."].join("\n");
  }
  if (name === "read_card_handover") {
    const handover = context.cards.handover(groupId, cardId);
    if (!handover) return `Card ${cardId} has no handover yet: no conversation of it wrote one. Start from its acceptance checks.`;
    return { card: cardId, note: handover.note, lastCommit: handover.lastCommit, updatedAt: new Date(handover.updatedAt).toISOString(), updatedBy: handover.updatedBy };
  }
  if (name === "write_card_handover") {
    const note = typeof args.note === "string" ? args.note : "";
    if (SECRET.test(note)) throw new CatervasError(400, "The handover holds what looks like a key. Write it again without the key.");
    const handover = context.cards.writeHandover(groupId, cardId, { note, lastCommit: typeof args.last_commit === "string" ? args.last_commit : null }, agentName);
    return `The handover of card ${cardId} is saved (${handover.note.length} characters). A later conversation of the card reads it first.`;
  }
  throw new CatervasError(404, `There is no tool called ${name}.`);
}
