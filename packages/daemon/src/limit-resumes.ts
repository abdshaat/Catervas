import type { ModelCenterStore } from './model-center.js';

export const CONTINUE_AFTER_LIMIT_TEXT = 'The usage limit that stopped you has ended. Continue where you stopped. Do not start the task again from the beginning.';
const KEY = 'threads/limit-resumes';
/** `centerId` is the Model center the source belongs to: the agent's own since 20 December 2026. */
interface Wait { sessionId: string; agentId: string; centerId: string; sourceId: string; refusals: number; pending: boolean }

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
  wait(sessionId: string, agentId: string, centerId: string, sourceId: string): boolean {
    const rows = this.rows();
    const old = rows.find(row => row.sessionId === sessionId);
    if (old?.pending) return true;
    const refusals = (old?.refusals ?? 0) + 1;
    const pending = refusals < 3;
    this.save([...rows.filter(row => row !== old), { sessionId, agentId, centerId, sourceId, refusals, pending }]);
    return pending;
  }
  claim(sessionId: string): boolean {
    const rows = this.rows();
    const row = rows.find(each => each.sessionId === sessionId && each.pending);
    if (!row) return false;
    row.pending = false;
    this.save(rows);
    return true;
  }
  private remove(where: (row: Wait) => boolean): void {
    const rows = this.rows();
    const keep = rows.filter(row => !where(row));
    if (keep.length !== rows.length) this.save(keep);
  }
  clear(sessionId: string): void { this.remove(row => row.sessionId === sessionId); }
  clearAgent(agentId: string): void { this.remove(row => row.agentId === agentId); }
}
