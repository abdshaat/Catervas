/** How long changes to a thread gather before the dashboards hear of them, once. */
const GATHER_MS = 300;
/** The most changed threads of one agent that go with the news. For more, reading the list whole costs less. */
const MOST_AT_ONCE = 20;
/** How often the dashboards compare their lists with those of Catervas. */
const CHECK_MS = 60_000;

/**
 * The news of changed threads. A thread changes several times within a moment, such as when a reply starts. The changes
 * gather, and the thread is read once, when its news goes out.
 *
 * Each news has a number, and a list that a dashboard reads says which number it is as new as. A dashboard reads a list
 * over one connection and hears the news over another, so the numbers alone say which of the two is newer.
 *
 * A change that forgot to give news would stay unseen. So the dashboards hear a short mark of each whole list from time to
 * time (`check`), made from the same rows that a read of the list gives, and read a list again when their own mark differs.
 */
export class ThreadNews {
  private readonly changed = new Map<string, Set<string>>();
  private timer: NodeJS.Timeout | null = null;
  private readonly checks: NodeJS.Timeout;
  /** The number of the newest news. A list that is read now holds everything up to it. */
  newest = 0;

  /** `tell` sends the news of one thread. With `whole`, so many of its agent changed that the lists are to be read whole. */
  constructor(private readonly tell: (agentId: string, sessionId: string, whole: boolean) => void, check: () => void) {
    this.checks = setInterval(check, CHECK_MS).unref();
  }

  add(agentId: string, sessionId: string): void {
    const threads = this.changed.get(agentId);
    if (threads) threads.add(sessionId);
    else this.changed.set(agentId, new Set([sessionId]));
    this.timer ??= setTimeout(() => this.send(), GATHER_MS).unref();
  }

  /** Send the news that waits, now. */
  send(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const changed = [...this.changed];
    this.changed.clear();
    for (const [agentId, threads] of changed) {
      const whole = threads.size > MOST_AT_ONCE;
      for (const sessionId of threads) {
        try {
          this.tell(agentId, sessionId, whole);
        } catch (error) {
          console.error(`The news of thread ${sessionId} could not be sent: ${(error as Error).message}`);
        }
        if (whole) break;
      }
    }
  }

  close(): void {
    clearInterval(this.checks);
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.changed.clear();
  }
}
