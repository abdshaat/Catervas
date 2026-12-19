import { Ban, Check, ChevronDown, ChevronLeft, ChevronRight, LoaderCircle, PanelRight, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { StoredEvent } from "@catervas/core";
import type { ChatItem } from "./chat";
import { Markdown } from "./Markdown";
import { modelWords, subagentGroups, subagentThread, SUBAGENT_STATE_WORDS, took, type Subagent } from "./subagents";
import { Button, StatusPill, type Status } from "./ui";

/**
 * Subagents beside the chat (owner, 15 December 2026, card kcard_e92066c12f): a row for each in the Progress panel, and
 * its own thread, which opens beside the chat on a wide screen and over it on a narrower one. Since 16 December 2026
 * (owner, card kcard_f47c6ac7d5) the chat holds only one plain line where the agent started one, and each subagent has
 * a letter and a colour of its own, its model and what it does now, so that a person tells them apart.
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

/**
 * The square mark of a subagent: its letter, in Ink on a sunken square with a hairline. It stays grey, because in the
 * dashboard's design system colour marks only places, states and workspaces, and a coloured square with a white
 * letter is a workspace's tile.
 */
export function SubagentBadge({ subagent, size = 18 }: { subagent: Pick<Subagent, "letter">; size?: number }) {
  return (
    <span
      aria-hidden
      className="inline-flex shrink-0 items-center justify-center rounded-[5px] border border-line-strong bg-sunken font-semibold text-ink"
      style={{ width: size, height: size, fontSize: Math.round(size * 0.56) }}
    >
      {subagent.letter}
    </span>
  );
}

/** What a subagent runs on: its model, and its effort or that it keeps the main agent's. */
export function runsOnWords(subagent: Subagent, agentName: string): string | null {
  const effort = subagent.effort !== null ? `${subagent.effort} effort` : subagent.kind === "Cato helper" ? `same effort as ${agentName}` : null;
  return [subagent.model !== null ? modelWords(subagent.model) : null, effort].filter((part): part is string => part !== null).join(" · ") || null;
}

/** The line of what a subagent does: its latest step while it works, otherwise its state, steps and time. */
function nowWords(subagent: Subagent, now: number): string {
  const steps = subagent.steps === 0 ? null : `${subagent.steps} ${subagent.steps === 1 ? "step" : "steps"}`;
  if (subagent.state === "working") return [subagent.latest ? `Now: ${subagent.latest}` : "Working", took(subagent, now)].join(" · ");
  return [SUBAGENT_STATE_WORDS[subagent.state], steps, took(subagent, now)].filter((part): part is string => part !== null).join(" · ");
}

/** The line of what kind of subagent it is and what it runs on. */
function kindWords(subagent: Subagent, agentName: string): string {
  return [subagent.kind === "Cato helper" ? null : subagent.kind, runsOnWords(subagent, agentName), subagent.background ? "Background" : null]
    .filter((part): part is string => part !== null && part !== "")
    .join(" · ");
}

/**
 * The part "Subagents" of the Progress panel, in two groups (owner, 19 December 2026, card kcard_ca0d0e6ec4): Working,
 * in the order they started, then Finished, the newest end first. A group with none is not shown. Finished is folded
 * while a subagent still works, so the work in progress stays in sight, and opens by itself when the last one ends.
 * Each row has the subagent's letter, its task, its state mark, what it does now, and what it runs on.
 */
export function SubagentRows({ subagents, openId, onOpen, agentName }: { subagents: Subagent[]; openId: string | null; onOpen: (id: string) => void; agentName: string }) {
  const { working, finished } = subagentGroups(subagents);
  const busy = working.length > 0;
  const now = useNow(busy);
  const [finishedOpen, setFinishedOpen] = useState(!busy);
  // Folded again when work starts, and opened when the last subagent ends.
  useEffect(() => setFinishedOpen(!busy), [busy]);
  const row = (subagent: Subagent) => (
    <SubagentRow key={subagent.id} subagent={subagent} open={subagent.id === openId} now={now} agentName={agentName} onOpen={onOpen} />
  );
  return (
    <div className="space-y-2">
      {busy && (
        <SubagentGroup title="Working" count={working.length} tone="work" open onToggle={null}>
          {working.map(row)}
        </SubagentGroup>
      )}
      {finished.length > 0 && (
        <SubagentGroup title="Finished" count={finished.length} tone="done" open={finishedOpen} onToggle={() => setFinishedOpen(!finishedOpen)}>
          {finished.map(row)}
        </SubagentGroup>
      )}
    </div>
  );
}

/** One group of subagents, with its dot, its name and count, and a fold for Finished. */
function SubagentGroup({
  title,
  count,
  tone,
  open,
  onToggle,
  children,
}: {
  title: string;
  count: number;
  tone: "work" | "done";
  open: boolean;
  /** Null for a group that does not fold. */
  onToggle: (() => void) | null;
  children: ReactNode;
}) {
  const id = useId();
  const head = (
    <>
      <span aria-hidden className={`size-[7px] shrink-0 rounded-full ${tone === "work" ? "bg-work" : "bg-ink-3"}`} />
      <span>
        {title} · {count}
      </span>
      {onToggle && <ChevronDown size={13} aria-hidden className={`text-ink-3 transition-transform ${open ? "" : "-rotate-90"}`} />}
    </>
  );
  return (
    <div>
      {onToggle ? (
        <button
          type="button"
          id={id}
          aria-expanded={open}
          onClick={onToggle}
          className="flex min-h-7 items-center gap-1.5 rounded-md px-0.5 text-[12px] font-medium text-ink-3 hover:text-ink"
        >
          {head}
        </button>
      ) : (
        <h3 id={id} className="flex min-h-7 items-center gap-1.5 px-0.5 text-[12px] font-medium text-ink-3">
          {head}
        </h3>
      )}
      {open && (
        <ul className="-mx-1 space-y-0.5" aria-labelledby={id}>
          {children}
        </ul>
      )}
    </div>
  );
}

function SubagentRow({
  subagent,
  open,
  now,
  agentName,
  onOpen,
}: {
  subagent: Subagent;
  open: boolean;
  now: number;
  agentName: string;
  onOpen: (id: string) => void;
}) {
  const kind = kindWords(subagent, agentName);
  return (
    <li>
      <button
        type="button"
        aria-current={open ? "true" : undefined}
        title={`Open subagent ${subagent.letter} beside the chat`}
        onClick={() => onOpen(subagent.id)}
        className={`group flex w-full items-start gap-2 rounded-md px-1.5 py-1.5 text-left transition-colors ${open ? "bg-active" : "hover:bg-hover"}`}
      >
        <span className="mt-px">
          <SubagentBadge subagent={subagent} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span className="sr-only">Subagent {subagent.letter}: </span>
            <span className="min-w-0 flex-1 truncate text-ink" title={subagent.name}>
              {subagent.name}
            </span>
            <SubagentMark state={subagent.state} />
          </span>
          <span className={`block truncate text-[12px] ${subagent.state === "working" ? "text-work-ink" : subagent.state === "failed" ? "text-fail-ink" : "text-ink-2"}`}>{nowWords(subagent, now)}</span>
          {kind !== "" && <span className="block truncate text-[12px] text-ink-3">{kind}</span>}
        </span>
        <PanelRight size={14} aria-hidden className={`mt-0.5 shrink-0 text-ink-3 ${open ? "" : "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"}`} />
      </button>
    </li>
  );
}

/**
 * Where the agent started a subagent, the main chat shows one plain line: the subagent's letter, that it started, its
 * task and its state. Its work is in the Progress panel and its thread, not in the chat (owner, 16 December 2026).
 */
export function SubagentLine({ subagent, open, onOpen }: { subagent: Subagent; open: boolean; onOpen?: (id: string) => void }) {
  const body = (
    <>
      <SubagentBadge subagent={subagent} size={16} />
      <span className="min-w-0 flex-1 truncate">
        <span className="text-ink-3">Started subagent {subagent.letter}: </span>
        <span className="text-ink-2">{subagent.name}</span>
      </span>
      <span className={`shrink-0 ${subagent.state === "working" ? "text-work-ink" : subagent.state === "failed" ? "text-fail-ink" : "text-ink-3"}`}>{SUBAGENT_STATE_WORDS[subagent.state]}</span>
      {onOpen && <ChevronRight size={14} aria-hidden className="shrink-0 text-ink-3" />}
    </>
  );
  const look = `flex w-full items-center gap-2 rounded-md px-1 py-0.5 text-left text-[13px] ${open ? "bg-active" : ""}`;
  if (!onOpen) return <div className={look}>{body}</div>;
  return (
    <button type="button" className={`${look} hover:bg-hover`} title="See its work beside the chat" aria-pressed={open} onClick={() => onOpen(subagent.id)}>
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
  agentName,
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
  /** The name of the agent that started it, which a subagent works for. */
  agentName: string;
  renderItem: (item: ChatItem) => ReactNode;
  onOpen: (id: string) => void;
  onClose: () => void;
}) {
  const thread = subagentThread(events, sessionId, subagent);
  const now = useNow(subagent.state === "working");
  const at = subagents.findIndex((each) => each.id === subagent.id);
  const previous = at > 0 ? subagents[at - 1] : undefined;
  const next = at >= 0 && at < subagents.length - 1 ? subagents[at + 1] : undefined;
  // Its answer shows below its steps, unless its last words already say the same, as a handed-back report does.
  const said = subagent.result !== null && thread.items.some((item) => item.kind === "assistant" && item.text.trim() === subagent.result!.trim());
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
      ? "This helper ran before Catervas could follow a Cato helper's steps. You see what it was asked and its answer."
      : "This subagent's steps are not marked as its own, so they show in the main chat.";
  const runsOn = runsOnWords(subagent, agentName);
  return (
    <aside aria-label={`Subagent: ${subagent.name}`} className="flex h-full min-w-0 flex-1 flex-col border-l border-line bg-surface text-[14px]">
      <div className="flex items-start gap-2 border-b border-line px-4 pt-2.5 pb-2">
        <span className="mt-0.5">
          <SubagentBadge subagent={subagent} size={28} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[12px] text-ink-3">
            Subagent {subagent.letter}
            {subagents.length > 1 ? ` of ${subagents.length}` : ""} · works for {agentName}
          </p>
          <h2 className="truncate text-[15px] font-semibold text-ink" title={subagent.name}>
            {subagent.name}
          </h2>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-ink-3">
            <StatusPill status={TONE[subagent.state]} />
            <span className="min-w-0 truncate">{nowWords(subagent, now)}</span>
          </p>
          {(runsOn !== null || (subagent.kind !== null && subagent.kind !== "Cato helper")) && (
            <p className="mt-0.5 truncate text-[12px] text-ink-3">{kindWords(subagent, agentName)}</p>
          )}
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
