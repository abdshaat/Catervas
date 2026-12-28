import { useEffect, useLayoutEffect, useRef } from "react";
import { PageEmoji } from "./EmojiChooser";
import { cursorToEnd, newPage, UNNAMED } from "./newPage";
import { store } from "./store";
import { titleWaits } from "./titleSave";
import type { WorkspaceItemSummary } from "./workspaceItems";

/**
 * The top of a page, in the page itself, as Notion shows it: a large emoji, then a large title that is renamed by
 * typing on it. Until 2026-11-19 the title sat small in a header bar above a
 * framed sheet; the owner asked for pages to have Notion's calm look. The title is set in the same typeface as the
 * text below it, as in Notion, and lines up with the start of the text. The line under the title that said what the
 * page was connected to left with links between pages on 18 December 2026: every page stands alone.
 */
export function PageHero({
  page,
  readOnly,
  onEnter,
}: {
  page: WorkspaceItemSummary;
  /** An earlier version, or a page in the Deleted list: the title and emoji cannot be changed. */
  readOnly: boolean;
  /** Enter in the title: move to the start of the page's text. */
  onEnter?: () => void;
}) {
  return (
    <div className="group/hero catervas-page-hero">
      <div className="flex min-h-7 items-end">{readOnly ? <StillEmoji page={page} /> : <PageEmoji page={page} />}</div>
      <PageTitle page={page} readOnly={readOnly} onEnter={onEnter} />
    </div>
  );
}

/** The emoji of a page that cannot be changed where it is shown: the same size, but not a button. */
function StillEmoji({ page }: { page: WorkspaceItemSummary }) {
  if (!page.emoji) return null;
  return (
    <span aria-hidden className="-ml-1 flex size-[84px] items-center justify-center" style={{ fontSize: 72, lineHeight: 1 }}>
      {page.emoji}
    </span>
  );
}

/**
 * The page's name as its title. Typing on it renames the page when the person presses Enter or leaves it, as in
 * Notion, and also when they stop typing for a moment or the page is hidden or closed, so that a reload loses nothing.
 * An empty name is not allowed, so leaving it empty puts the old name back; Escape does too. A page with no
 * name yet has an empty title, with "Untitled" as its placeholder.
 */
export function PageTitle({ page, readOnly, onEnter }: { page: WorkspaceItemSummary; readOnly: boolean; onEnter?: () => void }) {
  const title = useRef<HTMLHeadingElement>(null);
  const show = (words: string) => {
    const element = title.current;
    if (!element) return;
    element.textContent = words;
    mark(element);
  };
  const shown = page.name === UNNAMED ? "" : page.name;
  /** The name from before the person started typing, or null when they typed nothing since they last left. */
  const before = useRef<string | null>(null);
  /** The name last given to Catervas, known before the next drawing of the title. */
  const latest = useRef(page.name);
  latest.current = page.name;
  const pause = useRef<ReturnType<typeof setTimeout>>(undefined);
  const composing = useRef(false);
  const sending = useRef(0);

  const clean = () => (title.current?.textContent ?? "").replace(/\s+/g, " ").trim();
  /** What to save: the typed words, and for an empty title the old name. */
  const wanted = () => clean() || (before.current ?? latest.current);

  const save = (name: string, leaving = false) => {
    clearTimeout(pause.current);
    pause.current = undefined;
    // On leaving, send also a name that is on its way, because a closing page can cut that request off.
    if (!leaving && name === latest.current && sending.current === 0) return titleWaits(page.id, false);
    latest.current = name;
    sending.current += 1;
    void (leaving ? store.renameItemOnLeaving(page.id, name) : store.renameItem(page.id, name)).then((saved) => {
      sending.current -= 1;
      // Words typed since then still wait for their own save.
      if (sending.current > 0 || pause.current !== undefined) return;
      // A refused title that the person left goes back to the old one, so nothing on the screen waits any more.
      if (saved || (!leaving && before.current === null)) titleWaits(page.id, false);
    });
  };

  const wait = () => {
    clearTimeout(pause.current);
    pause.current = composing.current ? undefined : setTimeout(() => save(wanted()), PAUSE_MS);
  };

  const typed = () => {
    if (!title.current) return;
    mark(title.current);
    before.current ??= latest.current;
    titleWaits(page.id, true);
    wait();
  };

  // The page is hidden or closed, or this title leaves the screen, with words that may not be saved.
  const leave = useRef(() => {});
  leave.current = () => {
    if (before.current === null && sending.current === 0) return;
    save(before.current === null ? latest.current : wanted(), true);
  };
  useEffect(() => {
    const closed = () => leave.current();
    // A hidden page stays, so a character still being composed can be finished first.
    const hidden = () => {
      if (document.visibilityState === "hidden" && !composing.current) leave.current();
    };
    window.addEventListener("pagehide", closed);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("pagehide", closed);
      document.removeEventListener("visibilitychange", hidden);
      if (pause.current !== undefined) leave.current();
    };
  }, []);
  // The words are set here rather than drawn by React, because the person types into the same element. A new name
  // arriving from elsewhere, such as an agent, is shown unless the person is typing on the title.
  useLayoutEffect(() => {
    const element = title.current;
    if (element && document.activeElement !== element) show(shown);
  }, [shown]);

  // The person just made this page: show what they typed while it was made, and give the title the cursor.
  useLayoutEffect(() => {
    const element = title.current;
    const start = readOnly ? undefined : newPage(page.id);
    if (!element || !start) return;
    show(start.title);
    // What was typed while the page was made is saved like any other typing.
    if (start.title !== shown) typed();
    if (start.at === "title") cursorToEnd(element);
    else finish();
    // Once for each page: the editor takes the entry over when it shows.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page.id]);

  const finish = () => {
    if (!title.current) return;
    composing.current = false;
    const name = wanted();
    // Nothing typed: show the name, which may be a newer one that arrived meanwhile.
    if (before.current === null && name === latest.current) return show(shown);
    before.current = null;
    show(name === UNNAMED ? "" : name);
    save(name);
  };

  return (
    <h1
      ref={title}
      role={readOnly ? undefined : "textbox"}
      aria-label={readOnly ? undefined : page.kind === "whiteboard" ? "The whiteboard's name" : page.kind === "sheet" ? "The sheet's name" : "The page's name"}
      contentEditable={readOnly ? false : "plaintext-only"}
      suppressContentEditableWarning
      spellCheck={false}
      onInput={typed}
      onCompositionStart={() => {
        composing.current = true;
        clearTimeout(pause.current);
        pause.current = undefined;
      }}
      onCompositionEnd={() => {
        composing.current = false;
        wait();
      }}
      onKeyDown={(event) => {
        // Enter and Escape belong to the composing of a character while it lasts.
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Enter") {
          event.preventDefault();
          title.current?.blur();
          onEnter?.();
        }
        if (event.key === "Escape") {
          const old = before.current ?? latest.current;
          before.current = null;
          show(old === UNNAMED ? "" : old);
          save(old);
          title.current?.blur();
        }
      }}
      onBlur={finish}
      className={page.kind === "whiteboard" || page.kind === "sheet"
        ? "min-w-0 flex-1 truncate rounded-sm text-[14px] font-semibold text-ink outline-none focus-visible:bg-hover"
        : "catervas-page-title mt-2 rounded-sm break-words outline-none focus-visible:bg-hover"}
    />
  );
}

/** How long after the last key a typed title is saved. */
const PAUSE_MS = 1000;

/** An empty title shows the placeholder "Untitled". */
function mark(element: HTMLElement) {
  if (element.textContent === "") element.setAttribute("data-empty", "");
  else element.removeAttribute("data-empty");
}
