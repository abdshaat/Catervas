import type { Store } from "./store.js";

/**
 * The guides a thread has read, each with the version it read. They are kept in the store as well, because the
 * conversation still holds their text after its agent or Catervas starts again. While they were only in memory, each
 * restart made every thread read all required guides a second time (184 refused calls in seven days of December 2026).
 */
export class GuideReads extends Map<string, number> {
  constructor(
    private readonly store: Pick<Store, "guidesRead" | "setGuideRead" | "forgetGuidesRead">,
    private readonly agentId: string,
    private readonly sessionId: string,
  ) {
    super();
    for (const [page, version] of store.guidesRead(agentId, sessionId)) super.set(page, version);
  }

  override set(page: string, version: number): this {
    if (this.get(page) !== version) this.store.setGuideRead(this.agentId, this.sessionId, page, version);
    return super.set(page, version);
  }

  override clear(): void {
    this.store.forgetGuidesRead(this.agentId, this.sessionId);
    super.clear();
  }
}
