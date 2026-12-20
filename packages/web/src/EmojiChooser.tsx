import { LoaderCircle, Search, Smile, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { gridStep, loadEmojis, recentEmojis, saveRecentEmoji, searchEmojis, type EmojiEntry } from "./emoji";
import { anchorBelow, useDismiss } from "./Menu";
import { PageMark } from "./PageMark";
import { store } from "./store";
import type { WorkspaceItemSummary } from "./workspaceItems";

const COLUMNS = 8;
const WIDTH = 328;

/**
 * The emoji beside a page's title, in the place of the blue page symbol, and the chooser it opens: a search box,
 * the emojis that match, those used lately, and "Remove emoji". The arrow keys move through the emojis, Enter
 * chooses one, and Escape closes the chooser and gives the keyboard back to the emoji.
 */
export function PageEmoji({ page, hero = false }: { page: WorkspaceItemSummary; hero?: boolean }) {
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const close = (refocus: boolean) => {
    setAt(null);
    if (refocus) opener.current?.focus();
  };
  return (
    <>
      <button
        ref={opener}
        aria-label={page.emoji ? `The emoji of ${page.name}, ${page.emoji}. Change it` : `Choose an emoji for ${page.name}`}
        title={page.emoji ? "Change the emoji" : "Choose an emoji"}
        aria-haspopup="dialog"
        aria-expanded={at !== null}
        className={
          !hero
            ? "flex size-8 shrink-0 items-center justify-center rounded-md hover:bg-hover max-sm:size-11"
            : page.emoji
              ? // At the top of a page the emoji is large, as Notion shows a page's icon above its title.
                "-ml-1 flex size-[84px] shrink-0 items-center justify-center rounded-lg hover:bg-hover"
              : // A page with no emoji offers one quietly, shown fully when the top of the page is pointed at.
                "-ml-1.5 flex h-7 items-center gap-1.5 rounded-md px-1.5 text-[13px] text-ink-2 hover:bg-hover hover:text-ink"
        }
        onClick={() => (at ? close(false) : setAt(anchorBelow(opener.current, WIDTH)))}
      >
        {hero && !page.emoji ? (
          <>
            <Smile size={15} aria-hidden />
            Add an emoji
          </>
        ) : (
          <PageMark page={page} size={hero ? 72 : 22} />
        )}
      </button>
      {at && <Chooser page={page} at={at} opener={opener} onClose={close} />}
    </>
  );
}

function Chooser({
  page,
  at,
  opener,
  onClose,
}: {
  page: WorkspaceItemSummary;
  at: { top: number; left: number };
  opener: React.RefObject<HTMLButtonElement | null>;
  onClose: (refocus: boolean) => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  useDismiss(true, onClose, [panel, opener]);
  const [all, setAll] = useState<EmojiEntry[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(-1);
  const [recent] = useState(recentEmojis);
  useEffect(() => {
    loadEmojis().then(setAll, () => setFailed(true));
  }, []);
  // Kept inside the window, as the dashboard's menus are.
  const [place, setPlace] = useState(at);
  useLayoutEffect(() => {
    const box = panel.current?.getBoundingClientRect();
    if (box && box.bottom > window.innerHeight - 8) setPlace({ ...at, top: Math.max(8, window.innerHeight - 8 - box.height) });
  }, [at, all]);

  const searching = query.trim() !== "";
  const matches = all === null ? [] : searching ? searchEmojis(all, query, 160) : all;
  const lately = searching ? [] : recent.map((emoji) => all?.find((entry) => entry.emoji === emoji) ?? { emoji, words: [] });
  // One list for the keyboard: those used lately first, then the rest.
  const cells = [...lately.map((entry) => ({ entry, key: `recent-${entry.emoji}` })), ...matches.map((entry) => ({ entry, key: `all-${entry.emoji}` }))];

  useEffect(() => {
    if (active >= 0) document.getElementById(`emoji-${cells[active]?.key}`)?.scrollIntoView({ block: "nearest" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  const choose = (emoji: string | null) => {
    onClose(true);
    if (emoji === page.emoji) return;
    if (emoji) saveRecentEmoji(emoji);
    void store.setPageEmoji(page.id, emoji);
  };

  const cell = (entry: EmojiEntry, key: string, index: number) => (
    <button
      key={key}
      id={`emoji-${key}`}
      role="option"
      aria-selected={index === active}
      aria-label={entry.words[0] ?? entry.emoji}
      title={entry.words[0]}
      tabIndex={-1}
      onMouseMove={() => index !== active && setActive(index)}
      onClick={() => choose(entry.emoji)}
      className={`flex size-9 items-center justify-center rounded-md text-[20px] leading-none ${index === active ? "bg-active" : "hover:bg-hover"} ${
        entry.emoji === page.emoji ? "ring-1 ring-line-strong" : ""
      }`}
    >
      {entry.emoji}
    </button>
  );

  return createPortal(
    <div
      ref={panel}
      role="dialog"
      aria-label={`Emoji for ${page.name}`}
      className="pop fixed z-50 flex max-h-[min(420px,calc(100vh-16px))] flex-col p-2"
      style={{ ...place, width: WIDTH }}
    >
      <div className="flex items-center gap-2 rounded-md border border-line px-2">
        <Search size={14} aria-hidden className="shrink-0 text-ink-3" />
        <input
          autoFocus
          value={query}
          role="combobox"
          aria-expanded
          aria-controls="emoji-grid"
          aria-activedescendant={active >= 0 && cells[active] ? `emoji-${cells[active].key}` : undefined}
          aria-label="Search for an emoji"
          placeholder="Search for an emoji"
          spellCheck={false}
          autoComplete="off"
          className="bare h-8 min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-ink-3"
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(event.target.value.trim() === "" ? -1 : 0);
          }}
          onKeyDown={(event) => {
            if (["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp"].includes(event.key)) {
              // Left and right move the caret in the words typed until the emojis have been entered with an arrow down.
              if ((event.key === "ArrowLeft" || event.key === "ArrowRight") && active < 0) return;
              event.preventDefault();
              setActive(gridStep(active, event.key, COLUMNS, cells.length));
            } else if (event.key === "Enter") {
              event.preventDefault();
              const pick = cells[active >= 0 ? active : 0];
              if (pick) choose(pick.entry.emoji);
            }
          }}
        />
      </div>
      <div id="emoji-grid" role="listbox" aria-label="Emojis" className="mt-2 min-h-0 flex-1 overflow-y-auto">
        {all === null && !failed && (
          <p className="flex items-center justify-center gap-2 py-6 text-[13px] text-ink-3" role="status">
            <LoaderCircle size={14} aria-hidden className="animate-spin" /> Getting the emojis…
          </p>
        )}
        {failed && <p className="py-6 text-center text-[13px] text-fail-ink">The emojis could not be loaded. Close this and try again.</p>}
        {lately.length > 0 && (
          <>
            <p className="px-1 pb-1 text-[12px] font-medium text-ink-3">Recently used</p>
            <div role="group" aria-label="Recently used" className="grid grid-cols-8 gap-0.5 pb-2">
              {lately.map((entry, index) => cell(entry, `recent-${entry.emoji}`, index))}
            </div>
          </>
        )}
        {all !== null && (
          <>
            <p className="px-1 pb-1 text-[12px] font-medium text-ink-3">{searching ? (matches.length > 0 ? "Matches" : "") : "All emojis"}</p>
            {searching && matches.length === 0 && <p className="py-4 text-center text-[13px] text-ink-3">No emoji matches “{query.trim()}”.</p>}
            <div role="group" aria-label={searching ? "Matches" : "All emojis"} className="grid grid-cols-8 gap-0.5">
              {matches.map((entry, index) => cell(entry, `all-${entry.emoji}`, lately.length + index))}
            </div>
          </>
        )}
      </div>
      {page.emoji && (
        <div className="mt-2 border-t border-line pt-2">
          <button
            onClick={() => choose(null)}
            className="flex h-8 w-full items-center justify-center gap-1.5 rounded-md text-[13px] text-ink-2 hover:bg-hover hover:text-ink"
          >
            <X size={14} aria-hidden /> Remove emoji
          </button>
        </div>
      )}
    </div>,
    document.body,
  );
}
