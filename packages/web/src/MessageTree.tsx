import { FileText, MessageCircleQuestion, Paperclip, Search, X } from "lucide-react";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { firstWords, holdsWords, plainWords, type ChatMark, type ChatMarkKind, type LinkedPullRequestState } from "@catervas/core";
import type { ChatItem } from "./chatLogic";
import { currentMark, itemMarks, itemMessages, leadOf, linesOf, nextMatch } from "./messageTreeLogic";
import { PULL_REQUEST_TONE, PullRequestSymbol } from "./PullRequestSymbol";
import { store } from "./store";
import { FIELD } from "./ui";

/** With fewer messages than this, a person sees the whole chat without help. */
const FEWEST = 4;
/** The most lines of the tree. A chat with more points shares them, so its lines are never higher than 240 px. */
const MOST_LINES = 30;
/** How long a pointer rests on the lines before their list opens, so that one on its way to the chat opens nothing. */
const OPEN_AFTER_MS = 120;
const CLOSE_AFTER_MS = 200;
/** How long the search waits after a key before it asks Catervas about the messages that are not loaded. */
const ASK_AFTER_MS = 200;
const HIGHLIGHT = "chat-search";
/** The room that the open search field takes at the top of the chat, so that it covers no message. */
const FIELD_ROOM_PX = 72;

/** The room left at the top of the chat for the search field: none while it is closed. */
export const roomAtTop = (scroller: HTMLElement): number => parseFloat(scroller.style.paddingTop) || 0;

/** Where the message with this key is drawn, or null. */
export const messageRow = (scroller: HTMLElement, key: number): HTMLElement | null => scroller.querySelector(`[data-message="${key}"]`);

interface Pull {
  url: string;
  state: LinkedPullRequestState;
}

/**
 * A few short lines at the left edge of a chat, in the middle of its height: one for each important point, which is a
 * message of the person, a pull request, a question, a file or a new document (owner, 29 December 2026). A pointer on
 * the lines opens the list of these points in words. It covers the whole chat, also the part that is not loaded, and
 * searches it. While it searches, the lines and the list are the messages that hold the words.
 */
export function MessageTree({
  agentId,
  agentName,
  sessionId,
  items,
  pulls,
  more,
  scroller,
  find,
  onGo,
}: {
  agentId: string;
  agentName: string;
  sessionId: string;
  items: ChatItem[];
  /** The pull requests of the chat, with their states of now. */
  pulls: readonly Pull[];
  /** Whether the chat has turns before the items held. */
  more: boolean;
  scroller: RefObject<HTMLDivElement | null>;
  /** Words that a search of the workspace found in this chat, and the message it opened. */
  find: { words: string; key: number } | null;
  onGo: (key: number) => void;
}) {
  const loaded = useMemo(() => itemMessages(items), [items]);
  const firstHeld = items[0]?.key ?? 0;
  const holds = firstHeld !== 0;
  // What the service told: the points before those held, and the places of the pull requests, which are asked for again
  // when the chat opens another one.
  const [told, setTold] = useState<ChatMark[]>([]);
  const addresses = pulls.map((pull) => pull.url).join(" ");
  const asked = useRef<string | null>(null);
  useEffect(() => {
    if (!holds || (!more && addresses === "") || asked.current === addresses) return;
    asked.current = addresses;
    void store.chatMarks(agentId, sessionId, firstHeld).then((marks) => marks && asked.current === addresses && setTold(marks));
  }, [agentId, sessionId, more, holds, addresses]);

  const points = useMemo(
    () => [...told.filter((mark) => mark.kind === "pull" || mark.key < firstHeld), ...itemMarks(items)].sort((a, b) => a.key - b.key),
    [told, items, firstHeld],
  );
  const shown = points.length > 0 && (more || loaded.length >= FEWEST);

  // ---- search ------------------------------------------------------------
  const [searching, setSearching] = useState(false);
  const [words, setWords] = useState("");
  const [chosen, setChosen] = useState<number | null>(null);
  /** What Catervas found in the messages before those held, and for which words. */
  const [found, setFound] = useState<{ words: string; marks: ChatMark[] }>({ words: "", marks: [] });
  useEffect(() => {
    // A phone shows no tree, and so no field.
    if (!find || !shown || !window.matchMedia("(min-width: 768px)").matches) return;
    setSearching(true);
    setWords(find.words);
    setChosen(find.key);
  }, [find, shown]);
  const wanted = searching && plainWords(words) !== "" ? words : "";
  useEffect(() => {
    if (wanted === "" || !more) return;
    let late = false;
    const wait = setTimeout(() => {
      void store.chatMarks(agentId, sessionId, firstHeld, wanted).then((read) => {
        if (!late) setFound({ words: wanted, marks: read ?? [] });
      });
    }, ASK_AFTER_MS);
    return () => {
      late = true;
      clearTimeout(wait);
    };
    // Messages that are loaded later stay in the answer, so a change of the first one held asks nothing again.
  }, [agentId, sessionId, wanted]);
  /** The answer about the messages not loaded is still on its way. */
  const waiting = wanted !== "" && more && found.words !== wanted;
  const matches = useMemo(() => {
    if (wanted === "") return null;
    const before = found.words === wanted ? found.marks.filter((mark) => mark.key < firstHeld) : [];
    return [...before, ...loaded.filter((message) => holdsWords(message.text, wanted)).map(({ key, who, text }): ChatMark => ({ key, kind: who, words: firstWords(text) }))];
  }, [wanted, found, loaded, firstHeld]);
  const matched = useMemo(() => (matches ? new Set(matches.map((mark) => mark.key)) : null), [matches]);
  const at = matches && chosen !== null ? matches.findIndex((mark) => mark.key === chosen) : -1;
  const count =
    matches === null ? "" : at >= 0 ? `${at + 1} of ${matches.length}` : matches.length > 0 ? `${matches.length} found` : waiting ? "Searching…" : "No message holds these words";

  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element || !searching) return;
    // The messages move down under the field, and the reader keeps their place.
    element.style.paddingTop = `${FIELD_ROOM_PX}px`;
    element.scrollTop += FIELD_ROOM_PX;
    return () => {
      element.style.paddingTop = "";
      element.scrollTop -= FIELD_ROOM_PX;
    };
  }, [scroller, searching]);

  // The words are painted over the matching messages, so that nothing in them is drawn again.
  useEffect(() => {
    const element = scroller.current;
    if (!element || !matched || typeof Highlight === "undefined") return;
    const needle = plainWords(wanted).toLowerCase();
    const ranges: Range[] = [];
    for (const row of element.querySelectorAll<HTMLElement>("[data-message]")) {
      if (matched.has(Number(row.dataset.message))) ranges.push(...rangesOf(row, needle));
    }
    CSS.highlights.set(HIGHLIGHT, new Highlight(...ranges));
    return () => void CSS.highlights.delete(HIGHLIGHT);
  });

  // ---- the message on the screen -----------------------------------------
  const [onScreen, setOnScreen] = useState<number | null>(null);
  const read = useCallback(() => {
    const element = scroller.current;
    if (!element) return;
    const rows = element.querySelectorAll<HTMLElement>("[data-message]");
    if (rows.length === 0) return;
    // At the end of the chat it is the last message. Elsewhere it is the first one that still shows below the top.
    let low = rows.length - 1;
    if (element.scrollHeight - element.scrollTop - element.clientHeight >= 48) {
      const top = element.getBoundingClientRect().top + roomAtTop(element) + 24;
      let high = low;
      low = 0;
      while (low < high) {
        const middle = (low + high) >> 1;
        if (rows[middle]!.getBoundingClientRect().bottom > top) high = middle;
        else low = middle + 1;
      }
    }
    setOnScreen(Number(rows[low]!.dataset.message));
  }, [scroller]);
  useEffect(() => {
    const element = scroller.current;
    if (!element || !shown) return;
    let frame = 0;
    const soon = () => {
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        read();
      });
    };
    element.addEventListener("scroll", soon, { passive: true });
    soon();
    return () => {
      element.removeEventListener("scroll", soon);
      cancelAnimationFrame(frame);
    };
  }, [scroller, read, shown]);
  useEffect(read, [read, items.length]);
  const reading = onScreen ?? loaded[loaded.length - 1]?.key ?? 0;

  // ---- the lines and their list ------------------------------------------
  const marks = matches ?? points;
  const lines = useMemo(() => linesOf(marks, MOST_LINES), [marks]);
  const current = matches ? (matches[at] ?? null) : currentMark(marks, reading);
  const stateOf = useMemo(() => new Map(pulls.map((pull) => [pull.url.toLowerCase(), pull.state])), [pulls]);
  const pullState = (mark: ChatMark) => stateOf.get(mark.url?.toLowerCase() ?? "") ?? "open";

  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const soon = (to: boolean, wait: number) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setOpen(to), wait);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  const show = (to: boolean) => {
    clearTimeout(timer.current);
    setOpen(to);
  };
  // The list opens at the reader's place, and a press outside it closes it.
  useLayoutEffect(() => {
    if (!open) return;
    const row = list.current?.querySelector<HTMLElement>('[aria-current="true"]');
    if (list.current && row) list.current.scrollTop = row.offsetTop - (list.current.clientHeight - row.offsetHeight) / 2;
    const outside = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  /** The keyboard opened the list, so its first stop is the reader's place. */
  const byKey = useRef(false);
  useEffect(() => {
    if (!open || !byKey.current) return;
    byKey.current = false;
    (list.current?.querySelector<HTMLElement>('[tabindex="0"]') ?? list.current?.querySelector<HTMLElement>("[data-mark]"))?.focus();
  }, [open]);

  const go = useRef(onGo);
  go.current = onGo;
  const searches = matches !== null;
  const press = useCallback(
    (key: number) => {
      if (searches) setChosen(key);
      go.current(key);
    },
    [searches],
  );
  // Tab reaches the list once. The arrows move inside it.
  const arrows = (event: KeyboardEvent<HTMLDivElement>) => {
    const all = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-mark]")];
    const here = all.indexOf(document.activeElement as HTMLElement);
    const to = event.key === "ArrowDown" ? here + 1 : event.key === "ArrowUp" ? here - 1 : event.key === "Home" ? 0 : event.key === "End" ? all.length - 1 : null;
    if (here === -1 || to === null) return;
    event.preventDefault();
    all[Math.max(0, Math.min(all.length - 1, to))]!.focus();
  };

  const close = () => {
    setSearching(false);
    setWords("");
    setChosen(null);
    // The lines can be away while no message matches, and they come back with this drawing.
    setTimeout(() => opener.current?.focus());
  };
  const step = (by: 1 | -1) => {
    const to = nextMatch((matches ?? []).map((mark) => mark.key), chosen, reading, by);
    if (to === null) return;
    setChosen(to);
    onGo(to);
  };

  if (!shown) return null;
  const writer = (mark: ChatMark) => (mark.kind === "agent" ? agentName : mark.kind === "catervas" ? "Catervas" : mark.kind === "person" ? "You" : KIND_WORDS[mark.kind]);
  return (
    // It stands in the margin of the chat, so it takes no width from the text. A phone has no room for it.
    <nav aria-label="Important points of this chat" className="pointer-events-none absolute inset-y-0 left-0 z-10 flex w-6 items-center max-md:hidden">
      {searching && (
        <div className="pointer-events-auto absolute top-2 left-1 flex w-64 flex-col gap-1 rounded-lg border border-line-mid bg-raised p-1.5 shadow-pop">
          <div className="flex items-center gap-1">
            <input
              autoFocus
              type="search"
              aria-label="Words to find in this chat"
              placeholder="Search this chat…"
              autoComplete="off"
              spellCheck={false}
              maxLength={200}
              value={words}
              className={`${FIELD} !h-[30px] min-w-0 flex-1 [&::-webkit-search-cancel-button]:hidden`}
              onChange={(event) => {
                setWords(event.target.value);
                setChosen(null);
              }}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  event.stopPropagation();
                  close();
                } else if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  step(event.shiftKey ? -1 : 1);
                }
              }}
            />
            <button type="button" className="side-icon shrink-0" title="Close the search" aria-label="Close the search" onClick={close}>
              <X size={14} aria-hidden />
            </button>
          </div>
          <p role="status" data-testid="chat-search-count" className={count === "" ? "sr-only" : "px-1 text-[12px] text-ink-2"}>
            {count}
          </p>
        </div>
      )}
      {lines.length > 0 && (
        <div
          ref={box}
          className="pointer-events-auto flex max-h-[60%] w-full"
          onPointerEnter={(event) => event.pointerType === "mouse" && soon(true, OPEN_AFTER_MS)}
          onPointerLeave={(event) => event.pointerType === "mouse" && soon(false, CLOSE_AFTER_MS)}
          onBlur={(event) => {
            if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) show(false);
          }}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || !open) return;
            event.preventDefault();
            event.stopPropagation();
            show(false);
            opener.current?.focus();
          }}
        >
          <button
            ref={opener}
            type="button"
            data-lines
            aria-label={matches ? "Show the messages that the search found" : "Show the important points of this chat"}
            aria-expanded={open}
            className="flex w-full flex-col justify-center py-1 pl-1.5"
            onClick={(event) => {
              byKey.current = event.detail === 0;
              show(true);
            }}
          >
            {lines.map((line, index) => {
              const lead = leadOf(line);
              return <Line key={index} kind={lead.kind} pull={lead.kind === "pull" ? pullState(lead) : null} current={current !== null && line.includes(current)} found={matches !== null} />;
            })}
          </button>
          {open && (
            // It covers the lines, so the pointer is in it at once.
            <div className="pop-in absolute inset-y-0 left-1 my-auto flex h-fit max-h-[min(60%,420px)] min-h-0 w-72 flex-col rounded-lg border border-line-mid bg-raised shadow-pop">
              {!searching && (
                <button
                  type="button"
                  className="m-1 mb-0 flex h-8 shrink-0 items-center gap-2 rounded-md px-2 text-left text-[13px] text-ink-3 -outline-offset-2 hover:bg-hover hover:text-ink"
                  onClick={() => {
                    show(false);
                    setSearching(true);
                  }}
                >
                  <Search size={14} aria-hidden />
                  Search this chat
                </button>
              )}
              <div ref={list} data-marks className="relative min-h-0 flex-1 overflow-y-auto p-1" onKeyDown={arrows}>
                {marks.map((mark) => (
                  <Point
                    key={`${mark.kind} ${mark.url ?? mark.key}`}
                    id={mark.key}
                    kind={mark.kind}
                    pull={mark.kind === "pull" ? pullState(mark) : null}
                    writer={writer(mark)}
                    words={mark.words}
                    current={mark === current}
                    tabStop={mark === (current ?? marks[0])}
                    onPress={press}
                  />
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </nav>
  );
}

const KIND_WORDS: Record<Exclude<ChatMarkKind, "person" | "agent" | "catervas">, string> = {
  pull: "Pull request",
  question: "Question for you",
  file: "File",
  document: "New document",
};

/** The plain grey symbol of a point. The person's messages, and those that the search found, have none. */
function KindSymbol({ kind }: { kind: ChatMarkKind }) {
  if (kind === "question") return <MessageCircleQuestion size={13} aria-hidden className="shrink-0" />;
  if (kind === "file") return <Paperclip size={13} aria-hidden className="shrink-0" />;
  if (kind === "document") return <FileText size={13} aria-hidden className="shrink-0" />;
  return null;
}

/** One line of the tree. A pull request is a dot in the colour of its state, and the person's messages are the longest. */
function Line({ kind, pull, current, found }: { kind: ChatMarkKind; pull: LinkedPullRequestState | null; current: boolean; found: boolean }) {
  const shape = pull ? "size-[5px]" : `h-0.5 ${kind === "person" ? (current ? "w-3.5" : "w-2.5") : "w-1.5"}`;
  const colour = pull ? `${PULL_REQUEST_TONE[pull]} bg-current ${current ? "outline-1 outline-offset-1 outline-ink" : ""}` : current ? "bg-ink" : found ? "bg-focus" : "bg-line-strong opacity-50";
  return (
    <span data-line={kind} {...(current && { "data-current": true })} className="flex h-2 min-h-0.5 items-center">
      <span className={`rounded-full transition-[width] duration-150 ${shape} ${colour}`} />
    </span>
  );
}

/** One point of the list. The person's messages stand at the edge, and what came of them stands under them. */
const Point = memo(function Point({
  id,
  kind,
  pull,
  writer,
  words,
  current,
  tabStop,
  onPress,
}: {
  id: number;
  kind: ChatMarkKind;
  pull: LinkedPullRequestState | null;
  writer: string;
  words: string;
  current: boolean;
  tabStop: boolean;
  onPress: (key: number) => void;
}) {
  const mine = kind === "person";
  return (
    <button
      type="button"
      data-mark={id}
      data-kind={kind}
      aria-label={pull ? `${words}, ${pull}` : `${writer}: ${words}`}
      aria-current={current ? "true" : undefined}
      title={words}
      tabIndex={tabStop ? 0 : -1}
      className={`flex h-7 w-full items-center gap-1.5 rounded-md pr-2 text-left text-[13px] -outline-offset-2 hover:bg-hover ${mine ? "pl-2 text-ink" : "pl-4 text-ink-3"} ${current ? "bg-active" : ""}`}
      onClick={() => onPress(id)}
    >
      {pull ? <PullRequestSymbol state={pull} size={13} /> : <KindSymbol kind={kind} />}
      <span className="min-w-0 truncate">{words}</span>
    </button>
  );
});

/** Where `needle`, in small letters, stands in the text of a row, also across bold words and other parts. */
function rangesOf(row: HTMLElement, needle: string): Range[] {
  const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
  const nodes: { node: Node; start: number }[] = [];
  let text = "";
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    nodes.push({ node, start: text.length });
    text += node.nodeValue ?? "";
  }
  text = text.toLowerCase();
  const place = (at: number): [Node, number] => {
    let index = nodes.length - 1;
    while (nodes[index]!.start > at) index -= 1;
    return [nodes[index]!.node, at - nodes[index]!.start];
  };
  const ranges: Range[] = [];
  for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + needle.length)) {
    const range = document.createRange();
    range.setStart(...place(at));
    const [node, offset] = place(at + needle.length - 1);
    range.setEnd(node, offset + 1);
    ranges.push(range);
  }
  return ranges;
}
