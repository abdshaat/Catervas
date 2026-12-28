/**
 * Runs each named action once at a time. A second request for an action that
 * is still under way is given the first one's result instead of starting it
 * again, so a double click on "Duplicate" makes one copy and not two, and a
 * second click on "Delete" does not ask Catervas to delete what the first click
 * is already deleting.
 */
export class Once {
  private readonly underWay = new Map<string, Promise<unknown>>();

  run<T>(name: string, action: () => Promise<T>): Promise<T> {
    const running = this.underWay.get(name);
    if (running) return running as Promise<T>;
    const started = action().finally(() => this.underWay.delete(name));
    this.underWay.set(name, started);
    return started;
  }
}
