import { useEffect } from "react";
import type { GroupView } from "@catervas/daemon";
import { store, useCatervas } from "./store";
import { ThreadCard } from "./Threads";
import { settledAt, settledByDay } from "./threadsLogic";
import { EmptyNote } from "./ui";

/**
 * Settled, under Waiting on you in the sidebar (threads, owner, 19 December 2026): the workspace's threads whose every
 * request is finished, newest first, by day. Each request says what came of it, or "Closed by you".
 */
export function SettledView({ group }: { group: GroupView }) {
  const { threads } = useCatervas();
  useEffect(() => {
    void store.loadThreads(group.id);
  }, [group.id]);
  const list = threads[group.id];
  const days = settledByDay(list ?? [], Date.now());
  const open = (agentId: string) => void store.selectAgent(agentId);
  return (
    <div className="mx-auto w-full max-w-[820px]">
      <p className="mb-4 text-[13px] text-ink-3">
        {list === undefined
          ? "Reading the threads…"
          : days.length === 0
            ? "No thread is settled yet."
            : "Threads whose every request is finished. Open one to go on with it."}
      </p>
      {list !== undefined && days.length === 0 && (
        <EmptyNote>When an agent finishes every request of a thread, and its pull requests are merged, the thread shows here.</EmptyNote>
      )}
      {days.map((day, at) => (
        <section key={day.label} aria-labelledby={`settled-day-${at}`} className="mb-7">
          <h2 id={`settled-day-${at}`} className="mb-3 flex items-baseline gap-2 text-[15px] font-semibold text-ink">
            {day.label}
            <span className="text-[12px] font-medium text-ink-3">{day.threads.length}</span>
          </h2>
          <ul className="grid items-start gap-3 lg:grid-cols-2">
            {day.threads.map((thread) => (
              <ThreadCard key={`${thread.agentId}-${thread.sessionId}`} thread={thread} onOpen={open} outcome when={settledAt(thread)} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
