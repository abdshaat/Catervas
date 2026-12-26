/** How long changes to a thread gather before the dashboards hear of them, once. */
const GATHER_MS = 300;
/** The most changed threads of one agent that go with the news. For more, reading the list whole costs less. */
const MOST_AT_ONCE = 20;

/**
 * The news of changed threads. A thread changes several times within a moment, such as when a reply starts. The changes
 * gather, and the thread is read once, when its news goes out.
 *
 * Each news has a number, and a list that a dashboard reads says which number it is as new as. A dashboard reads a list
 * over one connection and hears the news over another, so the numbers alone say which of the two is newer.
 */
export class ThreadNews {
  private readonly changed = new Map<string, Set<string>>();
  private timer: NodeJS.Timeout | null = null;
  /** The number of the newest news. A list that is read now holds everything up to it. */
  newest = 0;

  /** `tell` sends the news of one thread. With `whole`, so many of its agent changed that the lists are to be read whole. */
  constructor(private readonly tell: (agentId: string, sessionId: string, whole: boolean) => void) {}

  add(agentId: string, sessionId: string): void {
    const threads = this.changed.get(agentId);
    if (threads) threads.add(sessionId);
    else this.changed.set(agentId, new Set([sessionId]));
    this.timer ??= setTimeout(() => this.send(), GATHER_MS).unref();
  }

  private send(): void {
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
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.changed.clear();
  }
}
