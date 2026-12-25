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
