import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { GroupView, WorkspaceThread } from "@catervas/daemon";
import { store, useCatervas } from "./store";
import { ThreadCard } from "./Threads";
import { settledAt, settledByDay, threadTitle } from "./threadsLogic";
import { EmptyNote } from "./ui";

/** How many cards are drawn whole when the place opens: more than a tall screen holds. */
export const FIRST_CARDS = 24;
/** How far outside the screen a card is drawn whole, so that a person who scrolls meets it finished. */
const NEAR_PX = 1200;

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
  const today = new Date().toDateString();
  const days = useMemo(() => settledByDay(list ?? [], Date.now()), [list, today]);
  const open = (agentId: string) => void store.selectAgent(agentId);
  const whole = useWholePage();
  const place = useRef<HTMLDivElement>(null);
  const [whenNear] = useState(() => watchNear(() => place.current?.closest("main") ?? null));
  let before = 0;
  return (
    <div ref={place} className="mx-auto w-full max-w-[820px]">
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
              <SettledCard key={`${thread.agentId}-${thread.sessionId}`} thread={thread} onOpen={open} drawn={whole || before++ < FIRST_CARDS} whenNear={whenNear} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

type WhenNear = (card: Element, draw: () => void) => () => void;

/**
 * One settled thread. A workspace gathers thousands of them, so a card far from the screen is only its frame with the
 * thread's title, in the same size, and is drawn whole once the person comes near it. A card that was whole once
 * stays whole, also when newer threads push it down: made anew, it would lose the focus and the request it shows.
 */
function SettledCard({ thread, onOpen, drawn, whenNear }: { thread: WorkspaceThread; onOpen: (agentId: string) => void; drawn: boolean; whenNear: WhenNear }) {
  const [whole, setWhole] = useState(drawn);
  if (drawn && !whole) setWhole(true);
  const frame = useRef<HTMLLIElement>(null);
  useEffect(() => (whole || !frame.current ? undefined : whenNear(frame.current, () => setWhole(true))), [whole, whenNear]);
  if (whole) return <ThreadCard thread={thread} onOpen={onOpen} outcome when={settledAt(thread)} />;
  return (
    <li ref={frame} className="panel h-56 min-w-0 px-4 py-3.5">
      <p className="line-clamp-2 text-[14px] font-medium text-ink [overflow-wrap:anywhere]">{threadTitle(thread)}</p>
    </li>
  );
}

/** Says when a card comes near the part of the page that is on the screen, with one watcher for all of them. */
export function watchNear(scroller: () => Element | null): WhenNear {
  const waiting = new Map<Element, () => void>();
  let watcher: IntersectionObserver | null = null;
  return (card, draw) => {
    // A browser that cannot say what is near gets every card whole.
    if (typeof IntersectionObserver === "undefined") {
      draw();
      return () => {};
    }
    // The distance counts from the edge of what scrolls.
    const at = (watcher ??= new IntersectionObserver(
      (entries) => {
        for (const entry of entries) if (entry.isIntersecting) waiting.get(entry.target)?.();
      },
      { root: scroller(), rootMargin: `${NEAR_PX}px 0px` },
    ));
    waiting.set(card, draw);
    at.observe(card);
    return () => {
      waiting.delete(card);
      at.unobserve(card);
    };
  };
}

/** True once the person looks for words with the browser's own find, or prints: both need every card whole. */
function useWholePage(): boolean {
  const [whole, setWhole] = useState(false);
  useEffect(() => {
    // Drawn before this moment ends, because the browser reads the page right after it.
    const draw = () => flushSync(() => setWhole(true));
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "F3" || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f")) draw();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("beforeprint", draw);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("beforeprint", draw);
    };
  }, []);
  return whole;
}
