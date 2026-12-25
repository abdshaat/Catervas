import type { ModelCenterStore } from './model-center.js';

export const CONTINUE_AFTER_LIMIT_TEXT = 'The usage limit that stopped you has ended. Continue where you stopped. Do not start the task again from the beginning.';
const KEY = 'threads/limit-resumes';
/** How often a continuation that did not get through is tried, each time a minute later than the time before. */
const MAX_TRIES = 5;
/** `centerId` is the Model center the source belongs to: the agent's own since 20 December 2026. */
export interface Wait {
  sessionId: string;
  agentId: string;
  centerId: string;
  sourceId: string;
  /** Limits in a row with no work between them. */
  refusals: number;
  /** The thread waits for its continuation. */
  pending: boolean;
  /** The agent's last event when a continuation was taken up. Gone once the agent has the message. */
  claimedAt?: number;
  /** Continuations that failed before the agent had the message, and when the next one can go. */
  tries?: number;
  retryAt?: number;
}

/** Stores only identifiers, never the person's prompt or a credential. Synchronous claims precede delivery. */
export class LimitResumes {
  constructor(private readonly store: ModelCenterStore) {}
  private rows(): Wait[] {
    // A wait saved before 20 December 2026 named the workspace's shared Model center. Its sources are now in the
    // agent's own Model center, under the same ids.
    const rows = JSON.parse(this.store.hostSetting(KEY) ?? '[]') as (Wait & { groupId?: string })[];
    return rows.map(({ groupId: _old, ...row }) => ({ ...row, centerId: row.centerId ?? row.agentId }));
  }
  private save(rows: Wait[]): void { this.store.setHostSetting(KEY, JSON.stringify(rows)); }
  pending(): Wait[] { return this.rows().filter(row => row.pending); }
  isPending(sessionId: string): boolean { return this.pending().some(row => row.sessionId === sessionId); }
  /** `worked`: the agent did work since the limit before, so this one is not one more in a row. */
  wait(sessionId: string, agentId: string, centerId: string, sourceId: string, worked = false): boolean {
    const rows = this.rows();
    const old = rows.find(row => row.sessionId === sessionId);
    if (old?.pending) return true;
    const refusals = (worked ? 0 : old?.refusals ?? 0) + 1;
    const pending = refusals < 3;
    this.save([...rows.filter(row => row !== old), { sessionId, agentId, centerId, sourceId, refusals, pending }]);
    return pending;
  }
  private change(sessionId: string, change: (row: Wait) => void): void {
    const rows = this.rows();
    const row = rows.find(each => each.sessionId === sessionId);
    if (!row) return;
    change(row);
    this.save(rows);
  }
  /** Take a continuation up. `seq` is the agent's last event, which tells after a crash whether the message arrived. */
  claim(sessionId: string, seq = 0): boolean {
    if (!this.isPending(sessionId)) return false;
    this.change(sessionId, row => { row.pending = false; row.claimedAt = seq; });
    return true;
  }
  /** Continuations that were taken up and are not known to have arrived. */
  claimed(): (Wait & { claimedAt: number })[] {
    return this.rows().filter((row): row is Wait & { claimedAt: number } => !row.pending && row.claimedAt !== undefined);
  }
  /** The agent has the continuation. */
  delivered(sessionId: string): void {
    this.change(sessionId, row => { delete row.claimedAt; delete row.tries; delete row.retryAt; });
  }
  /** A continuation that was taken up did not arrive: the thread waits again. */
  again(sessionId: string): void {
    this.change(sessionId, row => { row.pending = true; delete row.claimedAt; });
  }
  /** A continuation did not get through. True when it is tried again, false when that was the last time. */
  failed(sessionId: string, now: number): boolean {
    let more = false;
    this.change(sessionId, row => {
      row.tries = (row.tries ?? 0) + 1;
      more = row.tries < MAX_TRIES;
      row.pending = more;
      row.retryAt = now + row.tries * 60_000;
      delete row.claimedAt;
    });
    return more;
  }
  /** Take a thread's wait away while a message goes to it, to give it back with `restore` when the message does not arrive. */
  take(sessionId: string): Wait | null {
    const row = this.pending().find(each => each.sessionId === sessionId) ?? null;
    this.clear(sessionId);
    return row;
  }
  restore(row: Wait): void {
    const rows = this.rows();
    if (!rows.some(each => each.sessionId === row.sessionId)) this.save([...rows, row]);
  }
  private remove(where: (row: Wait) => boolean): void {
    const rows = this.rows();
    const keep = rows.filter(row => !where(row));
    if (keep.length !== rows.length) this.save(keep);
  }
  clear(sessionId: string): void { this.remove(row => row.sessionId === sessionId); }
  clearAgent(agentId: string): void { this.remove(row => row.agentId === agentId); }
}
