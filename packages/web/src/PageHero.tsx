import { useLayoutEffect, useRef } from "react";
import { PageEmoji } from "./EmojiChooser";
import { cursorToEnd, newPage, UNNAMED } from "./newPage";
import { store } from "./store";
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
      <div className="flex min-h-7 items-end">{readOnly ? <StillEmoji page={page} /> : <PageEmoji page={page} hero />}</div>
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
 * Notion. An empty name is not allowed, so leaving it empty puts the old name back; Escape does too. A page with no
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
    if (start.at === "title") cursorToEnd(element);
    else if (start.title.trim() !== "") finish();
    // Once for each page: the editor takes the entry over when it shows.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page.id]);

  const finish = () => {
    const element = title.current;
    if (!element) return;
    const name = (element.textContent ?? "").replace(/\s+/g, " ").trim();
    if (name === "" || name === page.name) {
      show(shown);
      return;
    }
    show(name);
    void store.renameItem(page.id, name);
  };

  return (
    <h1
      ref={title}
      role={readOnly ? undefined : "textbox"}
      aria-label={readOnly ? undefined : page.kind === "sheet" ? "The sheet's name" : "The page's name"}
      contentEditable={readOnly ? false : "plaintext-only"}
      suppressContentEditableWarning
      spellCheck={false}
      onInput={() => title.current && mark(title.current)}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          title.current?.blur();
          onEnter?.();
        }
        if (event.key === "Escape") {
          show(shown);
          title.current?.blur();
        }
      }}
      onBlur={finish}
      className={page.kind === "sheet"
        ? "min-w-0 flex-1 truncate rounded-sm text-[14px] font-semibold text-ink outline-none focus-visible:bg-hover"
        : "catervas-page-title mt-2 rounded-sm break-words outline-none focus-visible:bg-hover"}
    />
  );
}

/** An empty title shows the placeholder "Untitled". */
function mark(element: HTMLElement) {
  if (element.textContent === "") element.setAttribute("data-empty", "");
  else element.removeAttribute("data-empty");
}
