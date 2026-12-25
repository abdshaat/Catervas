/**
 * Work done one thing at a time for each agent, in the order it was asked for. An error in one piece of work is
 * written to the log and never stops the work behind it. After `close`, work that has not begun is left out.
 */
export class AgentQueue {
  private readonly last = new Map<string, Promise<unknown>>();
  private closed = false;

  constructor(
    /** What the work is, as the log names it when it meets an error, such as "A job run". */
    private readonly name: string,
    /** Keeps the host awake until the work has ended. */
    private readonly keepAlive: (work: Promise<unknown>) => void,
  ) {}

  /** Do this after the agent's earlier work. Gives what the work gave, or undefined when it failed or was left out. */
  add<T>(agentId: string, work: () => Promise<T>): Promise<T | undefined> {
    const previous = this.last.get(agentId) ?? Promise.resolve();
    const next = previous.then(async () => {
      if (this.closed) return undefined;
      try {
        return await work();
      } catch (error) {
        console.error(`${this.name} met an error: ${(error as Error).stack ?? error}`);
        return undefined;
      }
    });
    this.last.set(agentId, next);
    this.keepAlive(next);
    void next.then(() => {
      if (this.last.get(agentId) === next) this.last.delete(agentId);
    });
    return next;
  }

  close(): void {
    this.closed = true;
  }
}
