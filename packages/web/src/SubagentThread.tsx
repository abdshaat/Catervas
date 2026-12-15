import { Ban, Bot, Check, ChevronLeft, ChevronRight, LoaderCircle, PanelRight, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { StoredEvent } from "@catervas/core";
import type { ChatItem } from "./chat";
import { Markdown } from "./Markdown";
import { subagentThread, SUBAGENT_STATE_WORDS, took, type Subagent } from "./subagents";
import { Button, StatusPill, type Status } from "./ui";

/**
 * Subagents beside the chat (owner, 15 December 2026, card kcard_e92066c12f): a row for each in the Progress panel, a
 * card in the main chat where the agent started one, and its own thread, which opens beside the chat on a wide screen
 * and over it on a narrower one.
 */

const TONE: Record<Subagent["state"], Status> = {
  working: { label: "Working", tone: "work", pulse: true },
  done: { label: "Done", tone: "run", pulse: false },
  failed: { label: "Failed", tone: "fail", pulse: false },
  stopped: { label: "Stopped", tone: "idle", pulse: false },
};

/** The time now, brought up to date every few seconds while a subagent works, so that its time taken moves. */
export function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 5_000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

/** The small round mark of a subagent's state, beside its name. */
export function SubagentMark({ state }: { state: Subagent["state"] }) {
  const box = "flex size-4 shrink-0 items-center justify-center rounded-full";
  if (state === "working") return <LoaderCircle size={16} aria-hidden className="shrink-0 animate-spin text-work" />;
  if (state === "done") {
    return (
      <span className={`${box} bg-ink-3 text-surface`} aria-hidden>
        <Check size={10} strokeWidth={3} />
      </span>
    );
  }
  if (state === "failed") {
    return (
      <span className={`${box} bg-fail-soft text-fail-ink`} aria-hidden>
        <X size={10} strokeWidth={3} />
      </span>
    );
  }
  return <Ban size={16} aria-hidden className="shrink-0 text-ink-3" />;
}

/** The line under a subagent's name: its kind, whether it works in the background, its steps and its time. */
function detailWords(subagent: Subagent, now: number): string {
  const steps = subagent.steps === 0 ? null : `${subagent.steps} ${subagent.steps === 1 ? "step" : "steps"}`;
  return [subagent.kind, subagent.background ? "Background" : null, subagent.state === "working" && subagent.latest ? subagent.latest : steps, took(subagent, now)]
    .filter((part): part is string => part !== null && part !== "")
    .join(" · ");
}

/** The part "Subagents" of the Progress panel: one row for each, newest last, the open one marked. */
export function SubagentRows({ subagents, openId, onOpen }: { subagents: Subagent[]; openId: string | null; onOpen: (id: string) => void }) {
  const now = useNow(subagents.some((subagent) => subagent.state === "working"));
  return (
    <ul className="-mx-1 space-y-0.5" aria-label="Subagents of this conversation">
      {subagents.map((subagent) => {
        const open = subagent.id === openId;
        return (
          <li key={subagent.id}>
            <button
              type="button"
              aria-current={open ? "true" : undefined}
              title={`Open ${subagent.name} beside the chat`}
              onClick={() => onOpen(subagent.id)}
              className={`group flex w-full items-start gap-2 rounded-md px-1.5 py-1.5 text-left transition-colors ${open ? "bg-active" : "hover:bg-hover"}`}
            >
              <span className="mt-0.5">
                <SubagentMark state={subagent.state} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-ink">{subagent.name}</span>
                <span className="block truncate text-[12px] text-ink-3">
                  <span className="sr-only">{SUBAGENT_STATE_WORDS[subagent.state]}. </span>
                  {detailWords(subagent, now)}
                </span>
              </span>
              <PanelRight size={14} aria-hidden className={`mt-0.5 shrink-0 text-ink-3 ${open ? "" : "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"}`} />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** Where the agent started a subagent, the main chat shows this card in place of a plain step. */
export function SubagentCard({ subagent, open, onOpen }: { subagent: Subagent; open: boolean; onOpen?: (id: string) => void }) {
  const now = useNow(subagent.state === "working");
  const body = (
    <>
      <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-sunken text-ink-2" aria-hidden>
        <Bot size={16} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[12px] text-ink-3">Subagent</span>
        <span className="block truncate text-[14px] font-medium text-ink">{subagent.name}</span>
        <span className="block truncate text-[12px] text-ink-3">{detailWords(subagent, now)}</span>
      </span>
      <StatusPill status={TONE[subagent.state]} />
      {onOpen && <ChevronRight size={16} aria-hidden className="shrink-0 text-ink-3" />}
    </>
  );
  const look = `flex w-full items-center gap-3 rounded-lg border px-3 py-2 text-left transition-colors ${open ? "border-line-strong bg-active" : "border-line-mid hover:bg-hover"}`;
  if (!onOpen) return <div className={look}>{body}</div>;
  return (
    <button type="button" className={look} title={open ? "Open beside the chat" : "Open its work beside the chat"} aria-pressed={open} onClick={() => onOpen(subagent.id)}>
      {body}
    </button>
  );
}

/**
 * One subagent's thread: its state, what it was asked, then its thoughts, steps and words as the chat draws them, then
 * its answer. Nobody can write to a subagent, so it has no message box.
 */
export function SubagentThread({
  subagent,
  subagents,
  events,
  sessionId,
  program,
  renderItem,
  onOpen,
  onClose,
}: {
  subagent: Subagent;
  subagents: Subagent[];
  events: StoredEvent[];
  sessionId: string;
  /** The agent program's id, such as "goose", for the words on a subagent whose steps it does not report. */
  program: string;
  renderItem: (item: ChatItem) => ReactNode;
  onOpen: (id: string) => void;
  onClose: () => void;
}) {
  const thread = subagentThread(events, sessionId, subagent);
  const now = useNow(subagent.state === "working");
  const at = subagents.findIndex((each) => each.id === subagent.id);
  const previous = at > 0 ? subagents[at - 1] : undefined;
  const next = at >= 0 && at < subagents.length - 1 ? subagents[at + 1] : undefined;
  const said = thread.items.some((item) => item.kind === "assistant" && item.text.trim() !== "");
  // Escape closes the thread, unless the person is typing in a box, where Escape has its own use.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.closest("textarea, input, select, [contenteditable='true']") || target.closest("[role='dialog']"))) return;
      onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  // The newest step stays in sight as steps arrive, unless the reader has scrolled up.
  const box = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  useEffect(() => {
    atEnd.current = true;
  }, [subagent.id]);
  useEffect(() => {
    const element = box.current;
    if (element && atEnd.current) element.scrollTop = element.scrollHeight;
  }, [thread.items.length, subagent.id, subagent.state]);
  const unreported =
    program === "goose"
      ? "Cato does not pass on its helper's steps. You see what the helper was asked and its answer."
      : "This subagent's steps are not marked as its own, so they show in the main chat.";
  return (
    <aside aria-label={`Subagent: ${subagent.name}`} className="flex h-full min-w-0 flex-1 flex-col border-l border-line bg-surface text-[14px]">
      <div className="flex items-start gap-2 border-b border-line px-4 pt-2.5 pb-2">
        <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md bg-sunken text-ink-2" aria-hidden>
          <Bot size={15} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[12px] text-ink-3">Subagent{subagents.length > 1 ? ` ${at + 1} of ${subagents.length}` : ""}</p>
          <h2 className="truncate text-[15px] font-semibold text-ink" title={subagent.name}>
            {subagent.name}
          </h2>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-ink-3">
            <StatusPill status={TONE[subagent.state]} />
            <span className="min-w-0 truncate">{detailWords(subagent, now)}</span>
          </p>
        </div>
        <div className="flex shrink-0 items-center">
          {subagents.length > 1 && (
            <>
              <Button dense iconOnly variant="quiet" aria-label="Previous subagent" title="Previous subagent" disabled={!previous} icon={<ChevronLeft size={15} aria-hidden />} onClick={() => previous && onOpen(previous.id)} />
              <Button dense iconOnly variant="quiet" aria-label="Next subagent" title="Next subagent" disabled={!next} icon={<ChevronRight size={15} aria-hidden />} onClick={() => next && onOpen(next.id)} />
            </>
          )}
          <Button dense iconOnly variant="quiet" aria-label="Close the subagent" title="Close (Esc)" icon={<X size={15} aria-hidden />} onClick={onClose} />
        </div>
      </div>
      <div
        ref={box}
        className="min-h-0 flex-1 overflow-y-auto px-4 py-3"
        onScroll={(event) => {
          const element = event.currentTarget;
          atEnd.current = element.scrollHeight - element.scrollTop - element.clientHeight < 32;
        }}
      >
        <div role="log" aria-label={`Work of the subagent ${subagent.name}`} className="flex flex-col gap-3">
          {subagent.instructions !== null && (
            <details className="rounded-lg border border-line-mid px-3 py-2 text-[13px]" open={!subagent.reported}>
              <summary className="cursor-pointer select-none text-ink-2 hover:text-ink">What it was asked</summary>
              <p className="mt-1.5 max-h-72 overflow-y-auto whitespace-pre-wrap text-ink [overflow-wrap:anywhere]">{subagent.instructions}</p>
            </details>
          )}
          {!subagent.reported && <p className="text-[13px] text-ink-3">{unreported}</p>}
          {thread.items.map((item) => (
            <div key={item.key} className="min-w-0">
              {renderItem(item)}
            </div>
          ))}
          {subagent.result !== null && !said && subagent.state !== "working" && (
            <div className="rounded-lg bg-sunken px-3 py-2">
              <p className="mb-1 text-[12px] font-medium text-ink-3">Its answer</p>
              <Markdown text={subagent.result} />
            </div>
          )}
          {subagent.state === "working" && (
            <p className="flex items-center gap-2 text-[13px] text-ink-2" aria-live="polite">
              <span className="pulse inline-block size-2 rounded-full bg-work" />
              Working…
            </p>
          )}
          {subagent.state !== "working" && thread.items.length === 0 && subagent.result === null && subagent.reported && (
            <p className="text-[13px] text-ink-3">It ended without a step or a word.</p>
          )}
        </div>
      </div>
    </aside>
  );
}
