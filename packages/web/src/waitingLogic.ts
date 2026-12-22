import type { StoredEvent } from "@catervas/core";
import type { Attached } from "./attach";

/**
 * Messages written while the agent is busy wait in the dashboard and go to the
 * agent one at a time, each once it has finished with the one before.
 */
export interface WaitingMessage {
  id: number;
  text: string;
  /** The documents that go with the message. */
  attachments?: Attached[];
}

/** The number of the last event held, so that what comes after a moment can be told apart. */
export function lastSeq(events: StoredEvent[]): number {
  return events[events.length - 1]?.seq ?? 0;
}

/**
 * Whether the next waiting message may go to a conversation now: the agent is
 * not in the middle of a reply there, and, if a waiting message was sent when
 * the events reached `sentAt`, the agent has since finished with it, by
 * replying or by refusing it with an error.
 */
export function freeFor(events: StoredEvent[], sessionId: string, sentAt: number | null): boolean {
  let open = false;
  let dealtWith = sentAt === null;
  for (const { seq, sessionId: session, event } of events) {
    if (session !== sessionId) continue;
    if (event.type === "turn.start") open = true;
    if (event.type === "turn.end") open = false;
    if (sentAt !== null && seq > sentAt && (event.type === "turn.end" || event.type === "error")) {
      dealtWith = true;
    }
  }
  return !open && dealtWith;
}

/**
 * The waiting messages after the first of a conversation's queue went to
 * another conversation, as happens when the conversation could not be picked
 * up again after the agent was restarted and the message started a new one.
 * The rest of the queue follows it, ahead of anything already waiting there,
 * because it was written first. Until 2026-11-17 the rest stayed with the old
 * conversation, waiting there for a reply that never came, and arrived later
 * out of order.
 */
export function followConversation(
  waiting: Record<string, WaitingMessage[]>,
  agentId: string,
  from: string,
  to: string,
): Record<string, WaitingMessage[]> {
  const fromKey = `${agentId} ${from}`;
  const toKey = `${agentId} ${to}`;
  if (from === to || !waiting[fromKey]) return waiting;
  const { [fromKey]: moved, ...rest } = waiting;
  const joined = [...(moved ?? []), ...(rest[toKey] ?? [])];
  return joined.length > 0 ? { ...rest, [toKey]: joined } : rest;
}
