import { Search, X } from "lucide-react";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { firstWords, holdsWords, plainWords, type ChatMark, type ChatWriter } from "@catervas/core";
import type { ChatItem } from "./chatLogic";
import { itemMessages, nextMatch } from "./messageTreeLogic";
import { store } from "./store";
import { FIELD } from "./ui";

/** With fewer messages than this, a person sees the whole chat without help. */
const FEWEST = 4;
/** How long the search waits after a key before it asks Catervas about the messages that are not loaded. */
const ASK_AFTER_MS = 200;
const HIGHLIGHT = "chat-search";
/** The room that the open search field takes at the top of the chat, so that it covers no message. */
const FIELD_ROOM_PX = 72;

/** The room left at the top of the chat for the search field: none while it is closed. */
export const roomAtTop = (scroller: HTMLElement): number => parseFloat(scroller.style.paddingTop) || 0;

/** Where the message with this key is drawn, or null. */
export const messageRow = (scroller: HTMLElement, key: number): HTMLElement | null => scroller.querySelector(`[data-message="${key}"]`);

/**
 * The narrow column at the left edge of a chat, beside the list of threads: one short line for each message, the
 * person's a little longer. It covers the whole chat, also the part that is not loaded, and searches it.
 */
export function MessageTree({
  agentId,
  agentName,
  sessionId,
  items,
  more,
  scroller,
  find,
  onGo,
}: {
  agentId: string;
  agentName: string;
  sessionId: string;
  items: ChatItem[];
  /** Whether the chat has turns before the items held. */
  more: boolean;
  scroller: RefObject<HTMLDivElement | null>;
  /** Words that a search of the workspace found in this chat, and the message it opened. */
  find: { words: string; key: number } | null;
  onGo: (key: number) => void;
}) {
  const loaded = useMemo(() => itemMessages(items), [items]);
  const firstHeld = items[0]?.key ?? 0;
  // The messages before those held, read once: what comes later is held by the dashboard.
  const [earlier, setEarlier] = useState<ChatMark[]>([]);
  const asked = useRef(false);
  useEffect(() => {
    if (!more || firstHeld === 0 || asked.current) return;
    asked.current = true;
    void store.chatMarks(agentId, sessionId, firstHeld).then((marks) => marks && setEarlier(marks));
  }, [agentId, sessionId, more, firstHeld]);

  const marks = useMemo(
    () => [...earlier.filter((mark) => mark.key < firstHeld), ...loaded.map(({ text, ...message }) => ({ ...message, words: firstWords(text) }))],
    [earlier, loaded, firstHeld],
  );
  const shown = marks.length >= FEWEST;

  // ---- search ------------------------------------------------------------
  const [searching, setSearching] = useState(false);
  const [words, setWords] = useState("");
  const [chosen, setChosen] = useState<number | null>(null);
  /** What Catervas found in the messages before those held, and for which words. */
  const [found, setFound] = useState<{ words: string; keys: number[] }>({ words: "", keys: [] });
  useEffect(() => {
    // A phone shows no column, and so no field.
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
        if (!late) setFound({ words: wanted, keys: (read ?? []).map((mark) => mark.key) });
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
    const before = found.words === wanted ? found.keys.filter((key) => key < firstHeld) : [];
    return [...before, ...loaded.filter((message) => holdsWords(message.text, wanted)).map((message) => message.key)];
  }, [wanted, found, loaded, firstHeld]);
  const matched = useMemo(() => (matches ? new Set(matches) : null), [matches]);
  const at = matches && chosen !== null ? matches.indexOf(chosen) : -1;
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
  useEffect(read, [read, marks.length]);
  const current = onScreen ?? marks[marks.length - 1]?.key ?? null;

  // The column scrolls by itself, only as far as keeps the present place in view.
  const list = useRef<HTMLDivElement>(null);
  const reveal = (key: number | null) => {
    const column = list.current;
    const mark = column?.querySelector<HTMLElement>(`[data-mark="${key}"]`);
    if (!column || !mark) return;
    if (mark.offsetTop < column.scrollTop) column.scrollTop = mark.offsetTop;
    else if (mark.offsetTop + mark.offsetHeight > column.scrollTop + column.clientHeight) column.scrollTop = mark.offsetTop + mark.offsetHeight - column.clientHeight;
  };
  useLayoutEffect(() => reveal(current), [current, marks.length]);

  // ---- marks -------------------------------------------------------------
  /** The mark under the pointer or with the focus, and where its words go. */
  const [tip, setTip] = useState<{ key: number; place: { top: number } | { bottom: number } } | null>(null);
  const [focused, setFocused] = useState<number | null>(null);
  const point = useCallback((key: number | null, element?: HTMLElement) => {
    if (key === null || !element) return setTip(null);
    const column = element.closest("nav")!.getBoundingClientRect();
    const mark = element.getBoundingClientRect();
    // In the lower half its words stand above the mark, so that they stay in the window.
    const low = mark.top - column.top > column.height / 2;
    setTip({ key, place: low ? { bottom: Math.max(0, column.bottom - mark.bottom - 4) } : { top: Math.max(0, mark.top - column.top - 4) } });
  }, []);
  const focus = useCallback(
    (key: number, element: HTMLElement) => {
      setFocused(key);
      point(key, element);
    },
    [point],
  );
  const go = useRef(onGo);
  go.current = onGo;
  const press = useCallback((key: number) => go.current(key), []);
  const writer = (mark: ChatMark) => (mark.who === "agent" ? agentName : mark.who === "catervas" ? "Catervas" : (mark.name ?? "You"));
  // Tab reaches the column once. The arrows move inside it.
  const tabStop = marks.some((mark) => mark.key === focused) ? focused : current;
  const arrows = (event: KeyboardEvent<HTMLDivElement>) => {
    const all = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-mark]")];
    const here = all.indexOf(document.activeElement as HTMLElement);
    const to = event.key === "ArrowDown" ? here + 1 : event.key === "ArrowUp" ? here - 1 : event.key === "Home" ? 0 : event.key === "End" ? all.length - 1 : null;
    if (here === -1 || to === null) return;
    event.preventDefault();
    all[Math.max(0, Math.min(all.length - 1, to))]!.focus();
  };

  const opener = useRef<HTMLButtonElement>(null);
  const close = () => {
    setSearching(false);
    setWords("");
    setChosen(null);
    opener.current?.focus();
  };
  const step = (by: 1 | -1) => {
    const to = nextMatch(matches ?? [], chosen, current ?? 0, by);
    if (to === null) return;
    setChosen(to);
    onGo(to);
  };

  if (!shown) return null;
  const pointed = tip && marks.find((mark) => mark.key === tip.key);
  return (
    // It stands in the margin of the chat, so it takes no width from the text. A phone has no room for it.
    <nav aria-label="Messages of this chat" className="absolute top-2 bottom-4 left-0 z-10 flex w-6 flex-col items-center gap-1 max-md:hidden">
      <button
        ref={opener}
        type="button"
        className="side-icon !size-6 shrink-0"
        title="Search this chat"
        aria-label="Search this chat"
        aria-expanded={searching}
        onClick={() => (searching ? close() : setSearching(true))}
      >
        <Search size={14} aria-hidden />
      </button>
      {searching && (
        <div className="absolute top-0 left-7 flex w-64 flex-col gap-1 rounded-lg border border-line-mid bg-raised p-1.5 shadow-pop">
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
      <div
        ref={list}
        data-marks
        className="relative min-h-0 w-full flex-1 overflow-y-auto [scrollbar-width:none]"
        onKeyDown={arrows}
        onScroll={() => setTip(null)}
        onPointerLeave={() => setTip(null)}
      >
        {marks.map((mark) => (
          <Mark
            key={mark.key}
            id={mark.key}
            who={mark.who}
            label={`${writer(mark)}: ${mark.words}`}
            current={mark.key === current}
            tabStop={mark.key === tabStop}
            match={matched ? matched.has(mark.key) : null}
            onPoint={point}
            onFocus={focus}
            onPress={press}
          />
        ))}
      </div>
      {pointed && (
        <div role="tooltip" className="pointer-events-none absolute left-7 w-60 rounded-lg border border-line-mid bg-raised px-2 py-1.5 text-[12px] shadow-pop" style={tip.place}>
          <p className="font-medium text-ink-2">{writer(pointed)}</p>
          <p className="text-ink [overflow-wrap:anywhere]">{pointed.words}</p>
        </div>
      )}
    </nav>
  );
}

/** One message. It is drawn again only when something of it changes, because a long chat has thousands. */
const Mark = memo(function Mark({
  id,
  who,
  label,
  current,
  tabStop,
  match,
  onPoint,
  onFocus,
  onPress,
}: {
  id: number;
  who: ChatWriter;
  label: string;
  current: boolean;
  tabStop: boolean;
  /** Whether it holds the words of the search, or null while there is no search. */
  match: boolean | null;
  onPoint: (key: number | null, element?: HTMLElement) => void;
  onFocus: (key: number, element: HTMLElement) => void;
  onPress: (key: number) => void;
}) {
  const colour = match === true ? "bg-focus" : match === false ? "bg-line-strong opacity-35" : current ? "bg-ink" : "bg-line-strong opacity-60";
  return (
    <button
      type="button"
      data-mark={id}
      data-who={who}
      {...(match !== null && { "data-match": match })}
      aria-label={label}
      aria-current={current ? "true" : undefined}
      tabIndex={tabStop ? 0 : -1}
      // 10 px high to press, with a line of 2 px in it.
      className="flex h-2.5 w-full items-center pl-1 -outline-offset-2"
      onPointerEnter={(event) => onPoint(id, event.currentTarget)}
      onFocus={(event) => onFocus(id, event.currentTarget)}
      onBlur={() => onPoint(null)}
      onClick={() => onPress(id)}
    >
      <span className={`h-0.5 rounded-full ${who === "person" ? "w-4" : "w-2.5"} ${colour} ${current && match !== null ? "outline-1 outline-ink" : ""}`} />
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
