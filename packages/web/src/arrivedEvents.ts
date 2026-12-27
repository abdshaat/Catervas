import type { StoredEvent } from "@catervas/core";

/** An event of the live stream, with the agent it belongs to. */
export interface ArrivedEvent {
  agentId: string;
  stored: StoredEvent;
}

/** How long the events of the open thread wait for others: two frames of the screen. */
export const OPEN_WAIT_MS = 30;
/** How long the events of a thread that is not on the screen wait. */
export const OTHER_WAIT_MS = 250;

/**
 * The events of the live stream on their way into what the dashboard shows. Each change draws the page again, so with
 * many threads that write at once, one change for each event left the browser no time for the person: with 50 threads,
 * a pressed key showed after more than a second. The events that arrive close together are shown as one change, and
 * those of threads that are not on the screen wait a little longer. Whatever decides by the events calls `flush`
 * first, so that it never decides by old ones.
 */
export class ArrivedEvents {
  private waiting: ArrivedEvent[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private due = Infinity;

  constructor(
    private readonly show: (events: ArrivedEvent[]) => void,
    private readonly isOpen: (agentId: string, sessionId: string | null) => boolean,
  ) {}

  add(event: ArrivedEvent): void {
    this.waiting.push(event);
    const wait = this.isOpen(event.agentId, event.stored.sessionId) ? OPEN_WAIT_MS : OTHER_WAIT_MS;
    const due = Date.now() + wait;
    if (due >= this.due) return;
    clearTimeout(this.timer);
    this.due = due;
    this.timer = setTimeout(() => this.flush(), wait);
  }

  /** Show what waits now. */
  flush(): void {
    clearTimeout(this.timer);
    this.due = Infinity;
    if (this.waiting.length === 0) return;
    const events = this.waiting;
    this.waiting = [];
    this.show(events);
  }
}

/**
 * The events of one thread among those of its agent. The same list is given again while the thread has no new event, so
 * that another thread's reply does not make the chat work out its messages again.
 */
export function threadEvents(events: StoredEvent[], sessionId: string | null, before: StoredEvent[]): StoredEvent[] {
  const own = events.filter((stored) => stored.sessionId === sessionId);
  return own.length === before.length && own.every((stored, at) => stored === before[at]) ? before : own;
}

/** The most events held of an agent's threads that are not on the screen. A thread opens with at most about 1,500. */
export const MOST_AWAY = 5_000;

/**
 * What is held of a thread that nobody has open: whether it works, and what went wrong. A waiting message and the
 * agent's status go by these. The words and the steps, with all that they put out, come from Catervas when the thread
 * is opened. A tab that stayed open for days held every one of them.
 */
export const isHeldAway = ({ event }: StoredEvent): boolean => event.type === "turn.start" || event.type === "turn.end" || event.type === "error";

/** That an agent replied, without its words. An error before it is over, and "Needs a model" goes by that (needsSignIn). */
const isReply = ({ event }: StoredEvent): boolean => event.type === "message.delta" && event.role === "assistant";
const withoutWords = (stored: StoredEvent): StoredEvent => ({ ...stored, event: { ...stored.event, text: "" } as StoredEvent["event"] });
const hasNoWords = ({ event }: StoredEvent): boolean => event.type === "message.delta" && event.text === "";

/**
 * The events to go on with, once the threads that `isAway` names hold too many, or null when nothing is to go. Of the
 * newest reply of each of these threads, it stays that there was one.
 */
export function withoutAway(events: StoredEvent[], isAway: (sessionId: string) => boolean): StoredEvent[] | null {
  if (events.length <= MOST_AWAY) return null;
  const away = new Map<string | null, boolean>([[null, false]]);
  const goes = (stored: StoredEvent) => {
    if (isHeldAway(stored)) return false;
    let is = away.get(stored.sessionId);
    if (is === undefined) away.set(stored.sessionId, (is = isAway(stored.sessionId!)));
    return is;
  };
  let many = 0;
  for (const stored of events) if (goes(stored) && !hasNoWords(stored)) many += 1;
  if (many <= MOST_AWAY) return null;
  const replied = new Set<string | null>();
  const left: StoredEvent[] = [];
  for (const stored of [...events].reverse()) {
    if (!goes(stored)) left.push(stored);
    else if (isReply(stored) && !replied.has(stored.sessionId)) {
      replied.add(stored.sessionId);
      left.push(withoutWords(stored));
    }
  }
  return left.reverse();
}
