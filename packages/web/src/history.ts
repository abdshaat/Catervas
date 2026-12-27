import type { StoredEvent } from "@catervas/core";

/**
 * How much of one conversation the dashboard holds. A conversation is read a
 * few turns at a time: the latest when it is opened, and earlier ones only
 * when the reader goes up in it.
 */
export interface HistoryState {
  /** True while a part is being fetched. */
  loading: boolean;
  /** Whether the conversation has turns earlier than the ones held. */
  more: boolean;
  /** The number of the earliest event fetched, which the next part ends before. Null until the first part is in. */
  oldest: number | null;
}

/** One part of a conversation, as Catervas gives it. */
export interface HistoryPart {
  events: StoredEvent[];
  more: boolean;
}

export const historyKey = (agentId: string, sessionId: string): string => `${agentId} ${sessionId}`;

/**
 * Put a fetched part of a conversation among the events already held, in
 * order of their numbers and with none twice. Events that arrived live while
 * the part was on its way are in both, and are kept once.
 */
export function mergeEvents(known: StoredEvent[], part: StoredEvent[]): StoredEvent[] {
  if (part.length === 0) return known;
  if ((known.at(-1)?.seq ?? 0) < part[0]!.seq) return [...known, ...part];
  const merged: StoredEvent[] = [];
  let a = 0;
  let b = 0;
  while (a < known.length || b < part.length) {
    const left = known[a];
    const right = part[b];
    if (right === undefined || (left !== undefined && left.seq < right.seq)) {
      merged.push(left!);
      a += 1;
    } else {
      merged.push(right);
      b += 1;
      if (left !== undefined && left.seq === right.seq) a += 1;
    }
  }
  return merged;
}
