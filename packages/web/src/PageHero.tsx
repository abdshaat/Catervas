import { useLayoutEffect, useRef } from "react";
import { PageEmoji } from "./EmojiChooser";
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
}: {
  page: WorkspaceItemSummary;
  /** An earlier version, or a page in the Deleted list: the title and emoji cannot be changed. */
  readOnly: boolean;
}) {
  return (
    <div className="group/hero catervas-page-hero">
      <div className="flex min-h-7 items-end">{readOnly ? <StillEmoji page={page} /> : <PageEmoji page={page} hero />}</div>
      <PageTitle page={page} readOnly={readOnly} />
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
 * Notion. An empty name is not allowed, so leaving it empty puts the old name back; Escape does too.
 */
export function PageTitle({ page, readOnly }: { page: WorkspaceItemSummary; readOnly: boolean }) {
  const title = useRef<HTMLHeadingElement>(null);
  // The words are set here rather than drawn by React, because the person types into the same element. A new name
  // arriving from elsewhere, such as an agent, is shown unless the person is typing on the title.
  useLayoutEffect(() => {
    const element = title.current;
    if (element && document.activeElement !== element && element.textContent !== page.name) element.textContent = page.name;
  }, [page.name]);

  const finish = () => {
    const element = title.current;
    if (!element) return;
    const name = (element.textContent ?? "").replace(/\s+/g, " ").trim();
    if (name === "" || name === page.name) {
      element.textContent = page.name;
      return;
    }
    element.textContent = name;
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
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          title.current?.blur();
        }
        if (event.key === "Escape") {
          if (title.current) title.current.textContent = page.name;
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
