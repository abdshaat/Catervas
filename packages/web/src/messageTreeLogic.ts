import type { ChatMessage } from "@catervas/core";
import type { ChatItem } from "./chatLogic";

/** The messages among the items that the chat draws: the person's messages and the agent's texts. */
export function itemMessages(items: readonly ChatItem[]): ChatMessage[] {
  const messages: ChatMessage[] = [];
  for (const item of items) {
    if (item.kind === "assistant") messages.push({ key: item.key, who: "agent", text: item.text });
    else if (item.kind === "user" && !item.automatic) {
      const { key, fromCatervas, author, text, files } = item;
      if (fromCatervas) messages.push({ key, who: "catervas", text: fromCatervas.body });
      else messages.push({ key, who: "person", text: text || (files ?? []).map((file) => file.name).join(", "), ...(author && { name: author.name }) });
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
