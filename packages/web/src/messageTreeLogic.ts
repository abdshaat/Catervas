import { firstWords, type ChatMark, type ChatMarkKind, type ChatMessage } from "@catervas/core";
import type { ChatItem } from "./chatLogic";

/** The messages among the items that the chat draws: the person's messages and the agent's texts. */
export function itemMessages(items: readonly ChatItem[]): ChatMessage[] {
  const messages: ChatMessage[] = [];
  for (const item of items) {
    if (item.kind === "assistant") messages.push({ key: item.key, who: "agent", text: item.text });
    else if (item.kind === "user" && !item.automatic) {
      const { key, fromCatervas, text, files } = item;
      if (fromCatervas) messages.push({ key, who: "catervas", text: fromCatervas.body });
      else messages.push({ key, who: "person", text: text || (files ?? []).map((file) => file.name).join(", ") });
    }
  }
  return messages;
}

/**
 * The match that Enter (`step` 1) or Shift+Enter (-1) goes to, among the places of the matching messages in order.
 * With no match chosen yet, it is the first one from the message on the screen. The ends lead around.
 */
export function nextMatch(matches: readonly number[], chosen: number | null, onScreen: number, step: 1 | -1): number | null {
  if (matches.length === 0) return null;
  const from = chosen ?? onScreen;
  if (step === 1) return matches.find((key) => (chosen === null ? key >= from : key > from)) ?? matches[0]!;
  return matches.findLast((key) => key < from) ?? matches[matches.length - 1]!;
}

/** Whether the chat draws this item as a row that the message tree can go to. */
export function hasRow(item: ChatItem): boolean {
  if (item.kind === "user") return !item.automatic;
  return item.kind === "assistant" || item.kind === "questions" || item.kind === "file" || item.kind === "item";
}

/** The important points among the items that the chat holds, in order. The service names the pull requests. */
export function itemMarks(items: readonly ChatItem[]): ChatMark[] {
  const marks: ChatMark[] = itemMessages(items.filter((item) => item.kind === "user")).map(({ key, who, text }) => ({ key, kind: who, words: firstWords(text) }));
  for (const item of items) {
    if (item.kind === "questions") marks.push({ key: item.key, kind: "question", words: firstWords(item.questions[0]?.question ?? "") });
    else if (item.kind === "file") marks.push({ key: item.key, kind: "file", words: item.name });
    else if (item.kind === "item" && item.made) marks.push({ key: item.key, kind: "artifact", words: item.name });
  }
  return marks.sort((a, b) => a.key - b.key);
}

/**
 * The lines of the tree, each with the points that it stands for. A chat with more than `most` points shares its lines
 * evenly, so that the tree stays small however long the chat is.
 */
export function linesOf(marks: readonly ChatMark[], most: number): ChatMark[][] {
  const count = Math.min(marks.length, most);
  const from = (line: number) => Math.floor((line * marks.length) / count);
  return Array.from({ length: count }, (_, line) => marks.slice(from(line), from(line + 1)));
}

const LEADS: ChatMarkKind[] = ["pull", "question", "file", "artifact", "person", "catervas", "agent"];

/** The point that gives a line its look, when several share it: the rarest kind, and the first one of that kind. */
export function leadOf(line: readonly ChatMark[]): ChatMark {
  return line.reduce((lead, mark) => (LEADS.indexOf(mark.kind) < LEADS.indexOf(lead.kind) ? mark : lead));
}

/** The point where the reader is: the last one at or above the row on the screen, or the first one of all. */
export function currentMark(marks: readonly ChatMark[], onScreen: number): ChatMark | null {
  return marks.findLast((mark) => mark.key <= onScreen) ?? marks[0] ?? null;
}

/**
 * The item to show for a place in the chat. A pull request is opened by a step, which is no row to go to: the agent's
 * next words tell of it, or else the row before it is the nearest. -1 when the chat has no row.
 */
export function rowOf(items: readonly ChatItem[], key: number): number {
  const exact = items.findIndex((item) => item.key === key && hasRow(item));
  if (exact !== -1) return exact;
  const next = items.findIndex((item) => item.key > key && hasRow(item));
  if (next !== -1 && items[next]!.kind !== "user") return next;
  const before = items.findLastIndex((item) => item.key < key && hasRow(item));
  return before !== -1 ? before : next;
}
