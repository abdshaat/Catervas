import type { Store } from "./store.js";

/**
 * "Wake me at this time." The notices and the job scheduler ask to be woken
 * through this, instead of keeping timers of their own, so that the time they
 * asked for is kept in the database and not only in memory.
 *
 * Each asker has a scope of its own, such as "notices" or "jobs", and names each
 * wake-up with a key, such as "tick" or "work:<run id>". Asking again under the
 * same key moves that wake-up to the new time.
 *
 * A single timer serves each scope: it is set for the soonest wake-up kept, and
 * set again each time it goes off. What is kept survives a cleared memory:
 * whatever is still kept when the asker starts again goes off at its time, or
 * at once if that has passed.
 */
export interface Wakeups {
  /** Be woken under `key` at `at`, in milliseconds since 1970. An earlier time under the same key is replaced. */
  set(key: string, at: number): void;
  /** Forget the wake-up under `key`, if there is one. */
  clear(key: string): void;
  /** Whether a wake-up is kept under `key`. */
  has(key: string): boolean;
  /** The keys kept, soonest first. */
  keys(): string[];
  /** Begin going off: the wake-ups kept from before go off at their time, or at once if it has passed. */
  start(): void;
  /** Stop going off. What is kept stays kept. */
  close(): void;
}

/** What makes the wake-ups of one scope, given what to do when one goes off. */
export type WakeupsFor = (scope: string, onWake: (key: string) => void, now: () => number) => Wakeups;

/** The longest a Node timer can wait; a later wake-up is looked at again when this has passed. */
const LONGEST_WAIT = 2_147_483_647;

/** Wake-ups kept in the store's `wakeups` table, served on this machine by one timer for the scope. */
export class TimerWakeups implements Wakeups {
  private timer: NodeJS.Timeout | null = null;
  /** The time the timer is set for, by the asker's clock. */
  private armedFor: number | null = null;
  /** When the timer goes off, by this computer's clock, which the asker's may not follow, as in tests. */
  private armedUntil: number | null = null;
  private started = false;
  private closed = false;

  constructor(
    private readonly store: Store,
    private readonly scope: string,
    private readonly onWake: (key: string) => void,
    private readonly now: () => number = Date.now,
  ) {}

  set(key: string, at: number): void {
    this.store.setWakeup(this.scope, key, at);
    if (this.started && (this.armedUntil === null || Date.now() + Math.max(0, at - this.now()) < this.armedUntil)) this.arm();
  }

  clear(key: string): void {
    // The timer is left as it is. When it goes off with nothing due, it is set for what is kept.
    this.store.clearWakeup(this.scope, key);
  }

  has(key: string): boolean {
    return this.store.wakeups(this.scope).some((row) => row.key === key);
  }

  keys(): string[] {
    return this.store.wakeups(this.scope).map((row) => row.key);
  }

  start(): void {
    if (this.closed) return;
    this.started = true;
    this.arm();
  }

  close(): void {
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.armedFor = this.armedUntil = null;
  }

  /** Set the timer for the soonest wake-up kept. */
  private arm(): void {
    if (this.closed || !this.started) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.armedFor = this.armedUntil = null;
    let soonest: { key: string; at: number } | undefined;
    try {
      soonest = this.store.wakeups(this.scope)[0];
    } catch {
      // The database has been closed under it, as when the daemon stops.
      return;
    }
    if (!soonest) return;
    const wait = Math.min(LONGEST_WAIT, Math.max(0, soonest.at - this.now()));
    this.armedFor = soonest.at;
    this.armedUntil = Date.now() + wait;
    this.timer = setTimeout(() => this.fire(), wait);
    this.timer.unref();
  }

  /** The timer went off: everything that is due goes off, each once, soonest first. */
  private fire(): void {
    this.timer = null;
    if (this.closed) return;
    // What the timer was set for is due even if the asker's own clock has not reached it.
    const until = Math.max(this.now(), this.armedFor ?? 0);
    this.armedFor = this.armedUntil = null;
    let due: { key: string; at: number }[] = [];
    try {
      due = this.store.wakeups(this.scope).filter((row) => row.at <= until);
    } catch {
      return;
    }
    for (const { key } of due) {
      if (this.closed) return;
      // Forgotten before it goes off, so that whatever it does may ask to be woken under the same key again.
      this.store.clearWakeup(this.scope, key);
      try {
        this.onWake(key);
      } catch (error) {
        console.error(`A wake-up of "${this.scope}" met an error: ${(error as Error).stack ?? error}`);
      }
    }
    this.arm();
  }
}

/** The wake-ups of this machine, kept in the store. */
export function timerWakeups(store: Store): WakeupsFor {
  return (scope, onWake, now) => new TimerWakeups(store, scope, onWake, now);
}
