import {
  Check,
  ChevronDown,
  Clock,
  ExternalLink,
  GitPullRequestArrow,
  LoaderCircle,
  PanelRight,
  Search,
  SquarePen,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { AgentView, SessionView } from "@catervas/daemon";
import { PullRequestSymbol } from "./PullRequestSymbol";
import { buttonTitle, conversationGroups, isWorking, listedSessions, shownSessions, UNTITLED } from "./conversationMenu";
import { remoteMark, statusMark, type RemoteMark, type StatusMark } from "./conversationMarks";
import { MessageHitList, useMessageHits } from "./messageSearch";
import { store, useCatervas } from "./store";
import { newChatWith } from "./Menu";
import { choosePanel, usePanelChoice } from "./chatPanelChoice";
import { canWrite } from "./agentState";
import { ScheduleSymbol } from "./placeSymbols";
import { Button, buttonClass, Cato, FIELD, ROW, rowTone } from "./ui";

export type Preview = { port: number; url: string };

/** What the agent is serving right now, looked up again every few seconds. */
export function usePreviews(agent: AgentView): Preview[] {
  const [previews, setPreviews] = useState<Preview[]>([]);
  const running = agent.state === "running";
  useEffect(() => {
    if (!running) {
      setPreviews([]);
      return;
    }
    let current = true;
    const refresh = () =>
      void store.previews(agent.id).then((found) => {
        if (current) setPreviews(found);
      });
    refresh();
    const timer = setInterval(refresh, 4000);
    return () => {
      current = false;
      clearInterval(timer);
    };
  }, [agent.id, running]);
  return previews;
}

/**
 * Closes a panel opened from the line above the chat on Escape or a press
 * outside it. Unlike a menu in a list, it stays open while the chat behind it
 * scrolls, as it does each time new words of a reply arrive.
 */
function usePanelDismiss(open: boolean, close: (refocus: boolean) => void, parts: React.RefObject<HTMLElement | null>[]) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close(true);
    };
    const onPointer = (event: PointerEvent) => {
      if (!parts.some((part) => part.current?.contains(event.target as Node))) close(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
}

/** Where a panel opened from a button sits: below it, lined up with its left edge, and always inside the window. */
function placeBelow(button: HTMLElement, width: number, alignRight = false): { left: number; top: number } {
  const box = button.getBoundingClientRect();
  const wanted = alignRight ? box.right - width : box.left;
  return { left: Math.max(8, Math.min(wanted, window.innerWidth - width - 8)), top: box.bottom + 6 };
}

/**
 * What the agent is serving, beside the conversations button. One thing served
 * is a link that opens it; several are a button with a short list of links.
 */
export function PreviewButton({ previews, inHeader = false }: { previews: Preview[]; inHeader?: boolean }) {
  // In the agent's header the words leave first, so that its tabs keep their room.
  const words = inHeader ? "@max-[66rem]:hidden" : "@max-[40rem]:hidden";
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) button.current?.focus();
  };
  usePanelDismiss(open, close, [panel, button]);
  useEffect(() => {
    if (previews.length < 2) setOpen(false);
  }, [previews.length]);
  if (previews.length === 0) return null;
  if (previews.length === 1) {
    const only = previews[0]!;
    return (
      <a href={only.url} target="_blank" rel="noreferrer" title={`Open what the agent serves on port ${only.port}`} aria-label={`Port ${only.port}`} className={buttonClass({ variant: "quiet", dense: true })}>
        <ExternalLink size={13} aria-hidden />
        <span className={words}>Port {only.port}</span>
      </a>
    );
  }
  const at = open && button.current ? placeBelow(button.current, 200, true) : null;
  return (
    <>
      <button
        ref={button}
        type="button"
        aria-haspopup="true"
        aria-expanded={open}
        title="Open what the agent serves"
        className={buttonClass({ variant: "quiet", dense: true })}
        onClick={() => (open ? close(false) : setOpen(true))}
      >
        <ExternalLink size={13} aria-hidden />
        <span className={words}>Previews</span>
        <span className="text-ink-3">{previews.length}</span>
        <ChevronDown size={12} aria-hidden className={`text-ink-3 transition-transform duration-150 ${open ? "rotate-180" : ""}`} />
      </button>
      {open &&
        at &&
        createPortal(
          <div ref={panel} aria-label="Previews" role="group" className="pop fixed z-50 w-[200px] p-1" style={{ left: at.left, top: at.top }}>
            {previews.map((preview) => (
              <a
                key={preview.port}
                href={preview.url}
                target="_blank"
                rel="noreferrer"
                className={`${ROW} hover:bg-hover`}
                onClick={() => close(false)}
              >
                <ExternalLink size={13} aria-hidden className="text-ink-3" />
                Open port {preview.port}
              </a>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}

/** What is happening in a conversation: a turning circle while the agent works, a check once it has answered. */
function StatusIcon({ mark }: { mark: StatusMark }) {
  const props = { size: 13, "aria-hidden": true } as const;
  return (
    <span role="img" aria-label={mark.label} title={mark.label} className="flex shrink-0 items-center">
      {mark.kind === "working" ? (
        <LoaderCircle {...props} className="animate-spin text-work motion-reduce:animate-none" />
      ) : mark.kind === "waiting" ? (
        <Clock {...props} className="text-wait" />
      ) : (
        <Check {...props} className="text-ink-3" />
      )}
    </span>
  );
}

/** What a conversation did in a repository elsewhere: pushed only, or a pull request in GitHub's symbol and colour. */
function RemoteSymbol({ mark }: { mark: RemoteMark }) {
  if (mark.kind === "pushed") return <GitPullRequestArrow size={13} aria-hidden className="text-ink-3" />;
  return <PullRequestSymbol state={mark.kind} size={13} />;
}

/** What a conversation did in a repository elsewhere. A pull request opens in a new tab. */
function RemoteIcon({ mark, className }: { mark: RemoteMark; className: string }) {
  const box = `flex size-6 items-center justify-center rounded-md ${className}`;
  if (mark.url === null) {
    return (
      <span role="img" aria-label={mark.label} title={mark.label} className={box}>
        <RemoteSymbol mark={mark} />
      </span>
    );
  }
  return (
    <a href={mark.url} target="_blank" rel="noreferrer" aria-label={mark.label} title={mark.label} className={`${box} hover:bg-hover`}>
      <RemoteSymbol mark={mark} />
    </a>
  );
}

const PANEL_WIDTH = 360;

/**
 * One conversation in the menu: its marks and title, a pull request it opened,
 * and a bin to delete it, which first asks to be sure in the row itself.
 */
function ConversationRow({
  agent,
  session,
  current,
  asking,
  onAsk,
  onPick,
}: {
  agent: AgentView;
  session: SessionView;
  current: boolean;
  asking: boolean;
  onAsk: (asking: boolean) => void;
  onPick: () => void;
}) {
  const faint = !(session.live || session.resumable || current);
  const title = session.title ?? UNTITLED;
  const status = statusMark(session);
  const remote = remoteMark(session);
  if (asking) {
    return (
      <li>
        <div
          role="group"
          aria-label={`Delete “${title}”`}
          className="pop-in space-y-1.5 rounded-md bg-hover px-2 py-2"
          onKeyDown={(event) => {
            // Escape takes back the question first; the menu stays open.
            if (event.key !== "Escape") return;
            event.stopPropagation();
            onAsk(false);
          }}
        >
          <p className="text-[12px] text-ink-2">
            Delete “<span className="break-words">{title}</span>” and everything said in it?
          </p>
          <div className="flex justify-end gap-1.5">
            <Button variant="quiet" dense onClick={() => onAsk(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              dense
              autoFocus
              onClick={() => {
                onAsk(false);
                void store.deleteSession(agent.id, session.id);
              }}
            >
              Delete
            </Button>
          </div>
        </div>
      </li>
    );
  }
  return (
    <li className="group/row relative">
      <button
        data-row=""
        onClick={onPick}
        aria-current={current ? "true" : undefined}
        title={faint ? `${title} (ended; a new message starts a new one)` : title}
        className={`${ROW} ${rowTone(current)} ${faint ? "!text-ink-3" : ""} ${remote ? "pr-14" : "pr-8"}`}
      >
        {status ? <StatusIcon mark={status} /> : <span aria-hidden className="w-[13px] shrink-0" />}
        {session.job && (
          <span role="img" aria-label={`A run of the job ${session.job.name}`} title={`A run of the job “${session.job.name}”`} className="shrink-0 text-ink-3">
            <ScheduleSymbol size={13} />
          </span>
        )}
        {session.fromCatervas && (
          <span role="img" aria-label="Opened by Catervas" title="Catervas opened this conversation, for a card or the workspace's goal" className="shrink-0 text-ink-3">
            <Cato program="brand" size={13} />
          </span>
        )}
        <span className="min-w-0 flex-1 truncate">{title}</span>
      </button>
      {remote && <RemoteIcon mark={remote} className="absolute top-1/2 right-7 -translate-y-1/2" />}
      <button
        aria-label={`Delete “${title}”`}
        title="Delete this conversation"
        onClick={() => onAsk(true)}
        className="absolute top-1/2 right-1 flex size-6 -translate-y-1/2 items-center justify-center rounded-md text-ink-3 opacity-0 transition-opacity group-hover/row:opacity-100 hover:bg-hover hover:text-fail-ink focus-visible:opacity-100 max-md:opacity-100"
      >
        <Trash2 size={13} aria-hidden />
      </button>
    </li>
  );
}

/**
 * The line above the chat: a button naming the open conversation, which opens
 * a menu of the agent's conversations, with the ones it is busy in at the top
 * and the rest below by day; a New thread button; and, while the agent
 * serves something, a link to open it.
 */
export function ConversationBar({
  agent,
  sessions: allSessions,
  sessionId,
  onPick,
  inHeader = false,
}: {
  agent: AgentView;
  sessions: SessionView[];
  sessionId: string | null;
  /** Called after a conversation is chosen or begun, so the page can show the chat. */
  onPick: () => void;
  /** Drawn inside the agent's thin header (redesign of 16 December 2026), with its buttons as icons only. */
  inHeader?: boolean;
}) {
  const { jobStatuses, waiting } = useCatervas();
  const sidePanel = usePanelChoice();
  const sessions = useMemo(
    () =>
      shownSessions(
        listedSessions(agent.id, allSessions, sessionId, waiting),
        agent.jobsOnly === true,
        jobStatuses.flatMap((status) => (status.run && status.run.agentId === agent.id ? status.run.sessionIds : [])),
      ),
    [agent.jobsOnly, agent.id, allSessions, jobStatuses, sessionId, waiting],
  );
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  /** Whether the person asked to see the finished conversations older than the newest 20. */
  const [showOlder, setShowOlder] = useState(false);
  /** The conversation whose delete button was pressed, now asking to be sure. */
  const [asking, setAsking] = useState<string | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const close = (refocus: boolean) => {
    setOpen(false);
    setAsking(null);
    if (refocus) button.current?.focus();
  };
  usePanelDismiss(open, close, [panel, button]);
  useEffect(() => close(false), [agent.id]);
  useEffect(() => {
    if (asking === null) return;
    const timer = setTimeout(() => setAsking(null), 8000);
    return () => clearTimeout(timer);
  }, [asking]);
  useEffect(() => {
    if (!open) return;
    setQuery("");
    setShowOlder(false);
    // The keyboard goes to the search box, or to the first conversation when there is no box. On a touch screen
    // the panel itself takes it instead, so that the phone's keyboard does not rise over the list.
    const touch = window.matchMedia("(pointer: coarse)").matches;
    requestAnimationFrame(() => (touch ? panel.current : (search.current ?? panel.current?.querySelector<HTMLElement>("[data-row]")))?.focus());
  }, [open]);
  const running = canWrite(agent);
  const previews = usePreviews(agent);
  const groups = useMemo(() => conversationGroups(sessions, query, new Date(), showOlder), [sessions, query, showOlder]);
  const inside = useMessageHits(open ? { agentId: agent.id } : null, query);
  const busy = sessions.filter(isWorking).length;
  const pick = (id: string) => {
    store.selectSession(agent.id, id);
    close(false);
    onPick();
  };
  const at = open && button.current ? placeBelow(button.current, Math.min(PANEL_WIDTH, window.innerWidth - 16)) : null;
  const row = (session: SessionView) => (
    <ConversationRow
      key={session.id}
      agent={agent}
      session={session}
      current={session.id === sessionId}
      asking={asking === session.id}
      onAsk={(yes) => setAsking(yes ? session.id : null)}
      onPick={() => pick(session.id)}
    />
  );

  return (
    <div className={inHeader ? "flex min-w-0 items-center gap-0.5" : "flex shrink-0 items-center gap-1 px-4 pt-3 md:px-6"}>
      <button
        ref={button}
        type="button"
        aria-haspopup="true"
        aria-expanded={open}
        title="Show the conversations"
        className="group inline-flex h-8 max-w-[min(28rem,60vw)] min-w-0 cursor-pointer items-center gap-1.5 rounded-md pr-1.5 pl-2 text-[13px] font-medium text-ink transition-colors hover:bg-hover aria-expanded:bg-hover pointer-coarse:h-11"
        onClick={() => (open ? close(false) : setOpen(true))}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            setOpen(true);
          }
        }}
      >
        <span className="min-w-0 truncate">{buttonTitle(sessions, sessionId)}</span>
        {busy > 0 && (
          <span
            className="inline-flex h-5 shrink-0 items-center gap-1 rounded-full bg-work-soft px-1.5 text-[11px] font-medium text-work-ink"
            title={`${agent.name} is busy in ${busy === 1 ? "one conversation" : `${busy} conversations`}`}
          >
            <LoaderCircle size={11} aria-hidden className="animate-spin motion-reduce:animate-none" />
            {busy}
            <span className={inHeader ? "@max-[66rem]:hidden" : ""}>working</span>
          </span>
        )}
        <ChevronDown size={14} aria-hidden className={`shrink-0 text-ink-3 transition-transform duration-150 ${open ? "rotate-180" : ""}`} />
      </button>
      {!inHeader && <span className="flex-1" />}
      <PreviewButton previews={previews} inHeader={inHeader} />
      {sidePanel.available && !sidePanel.open && (
        // Opens the panel beside the chat again once it was closed.
        <Button
          variant="quiet"
          dense
          icon={<PanelRight size={14} aria-hidden />}
          aria-label={sidePanel.working > 0 ? `Progress: ${sidePanel.working} ${sidePanel.working === 1 ? "subagent works" : "subagents work"}` : "Progress"}
          title="Show the progress panel"
          onClick={() => choosePanel(true)}
        >
          {!inHeader && <span className="@max-[40rem]:hidden">Progress</span>}
          {sidePanel.working > 0 && (
            // The subagents at work, so that the person knows where to look while the panel is closed.
            <span className="ml-1 inline-flex items-center gap-1 rounded-full bg-work-soft px-1.5 py-px text-[11px] font-medium text-work-ink" aria-hidden>
              <LoaderCircle size={10} className="animate-spin motion-reduce:animate-none" />
              {sidePanel.working}
            </span>
          )}
        </Button>
      )}
      {!agent.jobsOnly && agent.retired === undefined && (
        <Button
          variant="quiet"
          dense
          icon={<SquarePen size={14} aria-hidden />}
          aria-label="New thread"
          title={running ? "Begin a new thread" : `Begin a new thread. ${agent.name} wakes up for it.`}
          onClick={() => {
            newChatWith(agent);
            onPick();
          }}
        >
          {!inHeader && <span className="@max-[40rem]:hidden">New thread</span>}
        </Button>
      )}
      {open &&
        at &&
        createPortal(
          <div
            ref={panel}
            role="dialog"
            tabIndex={-1}
            aria-label={`Conversations with ${agent.name}`}
            className="pop fixed z-50 outline-none flex max-h-[min(34rem,70vh)] flex-col overflow-hidden"
            style={{ left: at.left, top: at.top, width: Math.min(PANEL_WIDTH, window.innerWidth - 16) }}
            onKeyDown={(event) => {
              // The arrow keys walk the conversations, from the search box down and back.
              if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
              const stops = [search.current, ...panel.current!.querySelectorAll<HTMLElement>("[data-row]")].filter(Boolean) as HTMLElement[];
              const here = stops.indexOf(document.activeElement as HTMLElement);
              const next = stops[Math.max(0, Math.min(stops.length - 1, here + (event.key === "ArrowDown" ? 1 : -1)))];
              event.preventDefault();
              next?.focus();
            }}
          >
            {sessions.length > 0 && (
              <div className="relative shrink-0 border-b border-line p-2">
                <Search size={14} aria-hidden className="pointer-events-none absolute top-1/2 left-4.5 -translate-y-1/2 text-ink-3" />
                <label htmlFor={`search-conversations-${agent.id}`} className="sr-only">
                  Search the conversations
                </label>
                <input
                  ref={search}
                  id={`search-conversations-${agent.id}`}
                  type="search"
                  value={query}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="Search conversations…"
                  className={`${FIELD} !pl-8`}
                  onChange={(event) => setQuery(event.target.value)}
                />
              </div>
            )}
            <nav aria-label="Conversations" className="min-h-0 flex-1 overflow-y-auto p-1.5">
              {sessions.length === 0 && agent.jobsOnly && (
                <p className="px-2 py-1.5 text-[13px] text-ink-3">
                  {agent.name} only runs jobs, so it has no chat of its own. While one of its jobs runs, that run's conversation shows here, so that you
                  can approve or deny what it asks. Past runs are on its Schedule tab.
                </p>
              )}
              {sessions.length === 0 && !agent.jobsOnly && (
                <p className="px-2 py-1.5 text-[13px] text-ink-3">
                  {running ? "No conversations yet." : `No conversations yet. Your first message wakes ${agent.name} up.`}
                </p>
              )}
              {sessions.length > 0 && groups.working.length === 0 && groups.bands.length === 0 && inside.hits.length === 0 && (
                <p role="status" className="px-2 py-1.5 text-[13px] text-ink-3">
                  {inside.searching ? "Searching the messages…" : `Nothing matches “${query.trim()}”.`}
                </p>
              )}
              {groups.working.length > 0 && (
                <section aria-label="Working now" className={groups.bands.length > 0 ? "mb-1 border-b border-line pb-1.5" : ""}>
                  <h3 className="flex h-7 items-center gap-1.5 px-2 text-[12px] font-medium text-work-ink">
                    Working now <span className="text-ink-3">{groups.working.length}</span>
                  </h3>
                  <ul className="space-y-0.5">{groups.working.map(row)}</ul>
                </section>
              )}
              {groups.bands.map(({ band, items }) => (
                <section key={band} aria-label={band} className="pt-1.5 first:pt-0">
                  <h3 className="flex h-7 items-center px-2 text-[12px] font-medium text-ink-3">{band}</h3>
                  <ul className="space-y-0.5">{items.map(row)}</ul>
                </section>
              ))}
              {groups.older > 0 && (
                <button
                  type="button"
                  data-row
                  className="mt-1 flex h-8 w-full cursor-pointer items-center rounded-md px-2 text-left text-[13px] text-ink-2 transition-colors hover:bg-hover focus-visible:bg-hover focus-visible:outline-none pointer-coarse:h-11"
                  onClick={(event) => {
                    // The keyboard moves on to the first older conversation, which takes the button's place.
                    const rows = [...panel.current!.querySelectorAll<HTMLElement>("[data-row]")];
                    const place = rows.indexOf(event.currentTarget);
                    setShowOlder(true);
                    requestAnimationFrame(() => panel.current?.querySelectorAll<HTMLElement>("[data-row]")[place]?.focus());
                  }}
                >
                  Show older ({groups.older})
                </button>
              )}
              <MessageHitList
                hits={inside.hits}
                words={inside.words}
                agentName={agent.name}
                titleOf={(hit) => sessions.find((each) => each.id === hit.sessionId)?.title ?? null}
                onOpen={() => {
                  close(false);
                  onPick();
                }}
              />
            </nav>
          </div>,
          document.body,
        )}
    </div>
  );
}

