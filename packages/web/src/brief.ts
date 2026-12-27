import type { WorkspaceItemSummary, WorkspaceThread } from "@catervas/daemon";
import { firstLine, settledAt } from "./threadsLogic";
import { itemLabel } from "./workspaceItems";

type BriefLine = { at: number; title: string; label: string } & (
  | { itemId: string }
  | { agentId: string; sessionId: string }
);

/** A snapshot of the three most recent changes since midnight in the reader's time zone. */
export function todayBrief(items: WorkspaceItemSummary[], threads: WorkspaceThread[], now: number): BriefLine[] {
  const start = new Date(now).setHours(0, 0, 0, 0);
  const today = (at: number) => at >= start && at <= now;
  const lines: BriefLine[] = [];
  for (const item of items) {
    if (item.guide || !today(item.updatedAt)) continue;
    const label = (today(item.createdAt) ? "New " : "Updated ") + itemLabel(item).toLowerCase();
    lines.push({ at: item.updatedAt, itemId: item.id, label, title: item.name });
  }
  for (const thread of threads) {
    const settled = thread.state.settled ? settledAt(thread) : -Infinity;
    const at = Math.max(settled, thread.lastActiveAt);
    if (!today(at)) continue;
    const finished = thread.state.settled && today(settled);
    const request = finished ? thread.requests.find((each) => each.state === "settled" && each.endedAt === settled) : null;
    const title = firstLine(request?.result ?? null) || thread.title?.trim() || thread.requests.at(-1)?.words;
    if (!title) continue;
    const label = finished ? "Settled" : today(thread.createdAt) ? "New thread" : "Updated thread";
    lines.push({ at, agentId: thread.agentId, sessionId: thread.sessionId, label, title });
  }
  return lines.sort((a, b) => b.at - a.at).slice(0, 3).map((line) => {
    const title = line.title.trim().replace(/\s+/g, " ");
    const letters = [...title];
    return { ...line, title: letters.length > 64 ? letters.slice(0, 63).join("").trimEnd() + "…" : title };
  });
}
