import { conversationOverview, OverviewReader, pagesGiven, writesNotion, type ConversationOverview, type StoredEvent } from "@catervas/core";
import type { Store } from "./store.js";

/** How many conversations keep what was read of them. A person has only a few open at a time. */
const KEPT = 10;

interface Kept {
  first: number;
  last: number;
  trimmedAt: number | null;
  reader: OverviewReader;
}

/**
 * What the last conversations read made and used (the panel beside the chat). A chat asks when it opens and at the end
 * of each reply, so what was read is kept, and only the events since then are read. The answer is always the one that a
 * read of the whole conversation gives: where the events read before changed or can count differently now, all are read.
 */
export class KeptOverviews {
  /** By agent and conversation, the last one asked for at the end. */
  private readonly kept = new Map<string, Kept>();

  constructor(private readonly store: Store) {}

  read(agentId: string, sessionId: string): ConversationOverview {
    const key = `${agentId} ${sessionId}`;
    const before = this.kept.get(key);
    // It goes back only when all went well, and as the last one asked for.
    this.kept.delete(key);
    const { first, last, trimmedAt } = this.store.eventsMark(agentId, sessionId);
    if (first === null || last === null) return conversationOverview([]);
    // Events are deleted from the oldest on, and old ones are otherwise changed only when their tool output is shortened.
    const same = before?.first === first && before.trimmedAt === trimmedAt;
    const reader = (same && this.goOn(before, agentId, sessionId)) || this.startOver(agentId, sessionId);
    this.kept.set(key, { first, last, trimmedAt, reader });
    if (this.kept.size > KEPT) this.kept.delete(this.kept.keys().next().value!);
    return reader.overview();
  }

  private startOver(agentId: string, sessionId: string): OverviewReader {
    const reader = new OverviewReader();
    reader.add(this.store.overviewEvents(agentId, sessionId, writesNotion).map(withoutLongInput));
    return reader;
  }

  /** The reader with the events since the last read, or null when a call read before counts differently by its new name. */
  private goOn({ reader, last }: Kept, agentId: string, sessionId: string): OverviewReader | null {
    const events = this.store.overviewEvents(agentId, sessionId, writesNotion, { seq: last, nameOf: (id) => reader.nameOf(id) });
    for (const { event } of events) {
      if ((event.type !== "tool.call" && event.type !== "tool.update") || event.name === undefined) continue;
      const was = reader.nameOf(event.id);
      // By its name a call's input and answer were read, or left out.
      if (was !== undefined && writesNotion(was) !== writesNotion(event.name)) return null;
    }
    reader.add(events.map(withoutLongInput));
    return reader;
  }
}

/** An event as the reader keeps it: of a tool's input, only the pages that it names. */
function withoutLongInput(stored: StoredEvent): StoredEvent {
  const { event } = stored;
  if ((event.type !== "tool.call" && event.type !== "tool.update") || event.input === undefined) return stored;
  return { ...stored, event: { ...event, input: pagesGiven(event.input) } };
}
