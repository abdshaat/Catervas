import { ChatMessageReader, holdsWords, lineAround, plainWords, shownMessage, type MessageHit } from "@catervas/core";
import { inTurns } from "./asker.js";
import type { Store } from "./store.js";

/** The most threads that one search gives. */
const MOST_HITS = 20;
/** Events read from the database in one step. */
const PART = 500;
/** The most letters of threads kept in memory between two searches, and for how long after the last one. */
const MOST_KEPT = 40_000_000;
const KEEP_MS = 5 * 60_000;

export interface SearchedThread {
  agentId: string;
  sessionId: string;
}

/**
 * Finds words inside the messages of threads. It reads the messages themselves and keeps no index in the database, so
 * an existing copy needs no change of its data, and what is deleted is not found from that moment on.
 *
 * The person types several letters after each other, so the plain text of each thread is kept in memory for a short
 * time. It is read again when the thread has a newer message.
 */
export class MessageSearch {
  /** By agent and session, the one used longest ago first. */
  private readonly texts = new Map<string, { newest: number; text: string }>();
  private kept = 0;
  /** The search at work for each search box of the dashboard. */
  private readonly latest = new Map<string, object>();
  private forget: NodeJS.Timeout | undefined;

  constructor(private readonly store: Pick<Store, "messageEvents" | "saidEvents" | "newestMessage">) {}

  /**
   * The threads whose messages hold the words, in the order given. A person types on while a search works, so the next
   * search of the same `box` ends this one, and nobody reads its answer.
   */
  async find(threads: SearchedThread[], words: string, box = ""): Promise<MessageHit[]> {
    const wanted = plainWords(words).toLowerCase();
    if (wanted.length < 2) return [];
    const turn = {};
    if (box !== "") this.latest.set(box, turn);
    const stopped = () => box !== "" && this.latest.get(box) !== turn;
    try {
      return await inTurns(this.steps(threads, words, wanted, stopped));
    } finally {
      if (!stopped()) this.latest.delete(box);
      clearTimeout(this.forget);
      this.forget = setTimeout(() => this.clear(), KEEP_MS);
      this.forget.unref();
    }
  }

  clear(): void {
    clearTimeout(this.forget);
    this.texts.clear();
    this.kept = 0;
  }

  private *steps(threads: SearchedThread[], words: string, wanted: string, stopped: () => boolean): Generator<undefined, MessageHit[]> {
    const hits: MessageHit[] = [];
    for (const { agentId, sessionId } of threads) {
      yield;
      if (stopped() || hits.length === MOST_HITS) break;
      const text = yield* this.textOf(agentId, sessionId);
      if (!text.includes(wanted)) continue;
      // The text says only that the words are possibly there. The messages, as the chat shows them, say where.
      const reader = new ChatMessageReader();
      for (let after = 0; ; ) {
        const part = this.store.messageEvents(agentId, sessionId, after, Number.MAX_SAFE_INTEGER, PART);
        for (const stored of part) reader.add(stored);
        if (part.length < PART) break;
        after = part[part.length - 1]!.seq;
        yield;
      }
      const found = reader.messages.filter((message) => message.who !== "catervas" && holdsWords(message.text, words));
      const newest = found[found.length - 1];
      if (!newest) continue;
      hits.push({ agentId, sessionId, key: newest.key, who: newest.who, ...(newest.name !== undefined && { name: newest.name }), line: lineAround(newest.text, words), count: found.length });
    }
    return hits;
  }

  /** What a thread's messages say, in small letters and without marks. It can hold a little more than the chat shows. */
  private *textOf(agentId: string, sessionId: string): Generator<undefined, string> {
    const key = `${agentId} ${sessionId}`;
    const newest = this.store.newestMessage(agentId, sessionId);
    const known = this.texts.get(key);
    if (known) {
      this.texts.delete(key);
      if (known.newest === newest) {
        this.texts.set(key, known);
        return known.text;
      }
      this.kept -= known.text.length;
    }
    const parts: string[] = [];
    let reply = "";
    const endReply = () => {
      if (reply !== "") parts.push(plainWords(reply).toLowerCase());
      reply = "";
    };
    for (let after = 0; newest > 0; ) {
      const part = this.store.saidEvents(agentId, sessionId, after, PART);
      for (const { event } of part) {
        if (event.type !== "message.delta" || event.parent !== undefined) continue;
        if (event.role === "assistant") reply += event.text;
        else {
          endReply();
          // The notes of Catervas in the person's messages are long and never shown, so they are left out here.
          if (!event.automatic) parts.push(plainWords(shownMessage(event.text).text).toLowerCase());
        }
      }
      if (part.length < PART) break;
      after = part[part.length - 1]!.seq;
      yield;
    }
    endReply();
    const text = parts.join("\n");
    this.texts.set(key, { newest, text });
    this.kept += text.length;
    for (const [oldest, { text: gone }] of this.texts) {
      if (this.kept <= MOST_KEPT) break;
      this.texts.delete(oldest);
      this.kept -= gone.length;
    }
    return text;
  }
}
