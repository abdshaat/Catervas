import { ArrowUpRight, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { PageMark } from "./PageMark";
import { buildPageTree, cannotMoveInto, indentFor, pageTrail, visibleRows } from "./pageTree";
import { store } from "./store";
import { Button } from "./ui";
import type { WorkspaceItemSummary } from "./workspaceItems";

/** One place the page can go: the top level (id null) or inside a page. */
interface Place {
  id: string | null;
  label: string;
  depth: number;
  page?: WorkspaceItemSummary;
  /** Where it sits, shown while searching, such as "Board / Design". */
  path?: string;
  /** Why it cannot be chosen, when it cannot. */
  note?: "where it is now" | "can't go inside itself";
}

/**
 * "Move to…" for a page: a dialog with a search box and the tree of pages, the top level of the workspace first.
 * The place it is now says so, and the page and the pages inside it are greyed, since it cannot go inside itself.
 * The arrow keys move through the places, Enter moves the page to the one chosen, and Escape closes the dialog.
 */
export function MovePageDialog({
  groupId,
  workspace,
  page,
  items,
  onClose,
}: {
  groupId: string;
  workspace: string;
  page: WorkspaceItemSummary;
  items: WorkspaceItemSummary[];
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);

  const places = useMemo<Place[]>(() => {
    const blocked = cannotMoveInto(items, page.id);
    const now = page.parentId ?? null;
    const noteFor = (id: string | null): Place["note"] => (id === now ? "where it is now" : id !== null && blocked.has(id) ? "can't go inside itself" : undefined);
    const rows = visibleRows(buildPageTree(items), () => true).map<Place>((node) => ({
      id: node.page.id,
      label: node.page.name,
      depth: node.depth,
      page: node.page,
      path: pageTrail(items, node.page.id)
        .map((each) => each.name)
        .join(" / "),
      note: noteFor(node.page.id),
    }));
    return [{ id: null, label: `Top level of ${workspace}`, depth: 0, note: noteFor(null) }, ...rows];
  }, [items, page.id, page.parentId, workspace]);

  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const searching = words.length > 0;
  const shown = searching ? places.filter((place) => words.every((word) => place.label.toLowerCase().includes(word))) : places;
  const choosable = shown.filter((place) => place.note === undefined);
  const target = chosen === undefined ? undefined : places.find((place) => place.id === chosen && place.note === undefined);
  const targetPage = target?.id ? items.find((each) => each.id === target.id) : undefined;
  const action = target === undefined ? "Move" : target.id === null ? `Move to the top level` : `Move inside ‘${targetPage?.name ?? target.label}’`;

  useEffect(() => {
    if (chosen !== undefined) document.getElementById(`move-to-${chosen ?? "top"}`)?.scrollIntoView({ block: "nearest" });
  }, [chosen]);

  const move = () => {
    if (target === undefined) return;
    onClose();
    void store.movePage(groupId, page.id, target.id, null);
  };

  // Drawn at the end of the page: the row's menu that opens it is hidden once the pointer leaves the row.
  return createPortal(
    <dialog
      ref={dialog}
      aria-labelledby="move-page-title"
      onClose={onClose}
      onClick={(event) => {
        if (event.target === dialog.current) dialog.current?.close();
      }}
      className="command m-0 mx-auto mt-[10vh] w-[min(480px,calc(100vw-2rem))] max-w-none bg-transparent p-0 text-ink backdrop:bg-black/50"
    >
      <div className="pop flex max-h-[80vh] flex-col overflow-hidden !rounded-xl">
        <div className="px-4 pt-4 pb-2">
          <h2 id="move-page-title" className="flex items-center gap-2 text-[15px] font-semibold">
            <PageMark page={page} size={16} />
            <span className="min-w-0 truncate">Move “{page.name}”</span>
          </h2>
          <p className="mt-1 text-[12px] text-ink-3">It moves with the pages inside it, and links to it keep working.</p>
        </div>
        <div className="mx-4 flex items-center gap-2 rounded-md border border-line px-2.5">
          <Search size={14} aria-hidden className="shrink-0 text-ink-3" />
          <input
            autoFocus
            value={query}
            role="combobox"
            aria-expanded
            aria-controls="move-page-places"
            aria-label="Find a page"
            aria-activedescendant={target ? `move-to-${target.id ?? "top"}` : undefined}
            placeholder="Find a page"
            spellCheck={false}
            autoComplete="off"
            className="bare h-9 min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-ink-3"
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                if (choosable.length === 0) return;
                const at = choosable.findIndex((place) => place.id === chosen);
                const step = event.key === "ArrowDown" ? 1 : -1;
                const next = at < 0 ? (step === 1 ? 0 : choosable.length - 1) : (at + step + choosable.length) % choosable.length;
                setChosen(choosable[next]!.id);
              } else if (event.key === "Enter") {
                event.preventDefault();
                move();
              }
            }}
          />
        </div>
        <ul id="move-page-places" role="listbox" aria-label="Places" className="mt-2 min-h-0 flex-1 overflow-y-auto px-2 pb-2">
          {shown.length === 0 && <li className="px-3 py-6 text-center text-[13px] text-ink-3">No page is called “{query.trim()}”.</li>}
          {shown.map((place) => {
            const disabled = place.note !== undefined;
            const picked = target !== undefined && place.id === target.id;
            return (
              <li
                key={place.id ?? "top"}
                id={`move-to-${place.id ?? "top"}`}
                role="option"
                aria-selected={picked}
                aria-disabled={disabled || undefined}
                onClick={() => !disabled && setChosen(place.id)}
                onDoubleClick={() => {
                  if (!disabled) {
                    setChosen(place.id);
                    onClose();
                    void store.movePage(groupId, page.id, place.id, null);
                  }
                }}
                className={`flex h-8 items-center gap-2 rounded-md pr-2 text-[13px] pointer-coarse:h-11 ${
                  disabled ? "text-ink-3 opacity-60" : picked ? "cursor-pointer bg-active text-ink" : "cursor-pointer text-ink-2 hover:bg-hover"
                }`}
                style={{ paddingLeft: 8 + (searching ? 0 : indentFor(place.depth)) }}
              >
                <span className="flex size-5 shrink-0 items-center justify-center">
                  {place.page ? <PageMark page={place.page} /> : <ArrowUpRight size={14} aria-hidden className="text-ink-3" />}
                </span>
                <span className="min-w-0 truncate">{place.label}</span>
                {searching && place.path && <span className="min-w-0 truncate text-[12px] text-ink-3">{place.path}</span>}
                {place.note && <span className="ml-auto shrink-0 text-[12px] text-ink-3 italic">{place.note}</span>}
              </li>
            );
          })}
        </ul>
        <div className="flex justify-end gap-2 border-t border-line px-4 py-3">
          <Button variant="quiet" onClick={() => dialog.current?.close()}>
            Cancel
          </Button>
          <Button variant="primary" disabled={target === undefined} onClick={move}>
            {action}
          </Button>
        </div>
      </div>
    </dialog>,
    document.body,
  );
}
