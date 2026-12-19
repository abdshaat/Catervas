import { EventEmitter } from "node:events";

/** One person who has a page open on a dashboard. */
export interface Viewer {
  personId: string;
  name: string;
  /** True while they are typing in it, as their dashboard says. */
  writing: boolean;
  /** When they opened it. */
  since: number;
}

/**
 * Who has which page open, kept for each open dashboard. A dashboard says what it shows as it changes, and
 * forgets everything when it closes. Kept in memory only: it says what is happening now, and nothing in it
 * needs to outlive a restart, after which every dashboard says again what it shows.
 */
export class Presence extends EventEmitter<{ changed: [itemId: string] }> {
  /** For each open dashboard, the item it shows. */
  private readonly open = new Map<object, { itemId: string; viewer: Viewer }>();

  /** A dashboard now shows this item, or none. The same person in two dashboards is listed once. */
  show(dashboard: object, person: { personId: string; name: string }, itemId: string | null, writing = false, now = Date.now()): void {
    const before = this.open.get(dashboard);
    if (itemId === null) {
      if (!before) return;
      this.open.delete(dashboard);
      this.emit("changed", before.itemId);
      return;
    }
    const since = before?.itemId === itemId ? before.viewer.since : now;
    this.open.set(dashboard, { itemId, viewer: { ...person, writing, since } });
    if (before && before.itemId !== itemId) this.emit("changed", before.itemId);
    if (!before || before.itemId !== itemId || before.viewer.writing !== writing) this.emit("changed", itemId);
  }

  /** A dashboard closed. */
  close(dashboard: object): void {
    this.show(dashboard, { personId: "", name: "" }, null);
  }

  /** The people who have an item open, the earliest first. Someone writing in any of their dashboards counts as writing. */
  viewers(itemId: string): Viewer[] {
    const byPerson = new Map<string, Viewer>();
    for (const { itemId: shown, viewer } of this.open.values()) {
      if (shown !== itemId) continue;
      const known = byPerson.get(viewer.personId);
      byPerson.set(
        viewer.personId,
        known ? { ...known, writing: known.writing || viewer.writing, since: Math.min(known.since, viewer.since) } : viewer,
      );
    }
    return [...byPerson.values()].sort((a, b) => a.since - b.since);
  }
}
