import type { DeletedPage, GroupView, WorkspaceItem } from "@catervas/daemon";
import { LoaderCircle, RotateCcw, Search, Trash2, Menu as MenuIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { WhenLoaded } from "./later";
import { pageEditor } from "./laterParts";
import { PageHero } from "./PageHero";
import { PageMark } from "./PageMark";
import { itemLabel, type WorkspaceItemSummary } from "./workspaceItems";
import { deletedByWords, deletedRoots, deletedWhere, joinNames, matchDeleted, SEARCH_DELETED_FROM, who, when } from "./pageVersions";
import { store } from "./store";
import { Button, ConfirmButton } from "./ui";

/*
 * The Deleted list of a workspace (connected pages, stage 4), and a deleted page opened from it or from a link: read
 * only, with "Bring back". Only the owner removes a page for good, here, after a question, as other permanent
 * deletes ask one. A deleted design system is listed too, with its own symbol: it cannot be opened from here, only
 * brought back, after which it opens in the Design System, or removed for good.
 */

/** The page "Deleted artifacts", opened from the sidebar. */
export function DeletedList({ group, onBack }: { group: GroupView; onBack: () => void }) {
  const { rows } = deletedRoots(group.deletedPages ?? []);
  // Opening the list counts its pages as seen at once, so the pages new when it opened keep their mark for this visit.
  const newOnOpen = useRef<{ groupId: string; ids: Set<string> } | null>(null);
  if (newOnOpen.current?.groupId !== group.id) {
    newOnOpen.current = { groupId: group.id, ids: new Set(rows.filter((page) => page.isNew).map((page) => page.id)) };
  }
  const isNew = (page: DeletedPage) => page.isNew || newOnOpen.current!.ids.has(page.id);
  const [query, setQuery] = useState("");
  const searchable = rows.length > SEARCH_DELETED_FROM;
  const shown = searchable ? matchDeleted(rows, query) : rows;
  return (
    <main className="fade-in flex min-h-0 flex-1 flex-col">
      <header className="page-bar shrink-0 border-b border-line px-4 pt-5 pb-3 md:px-6">
        <div className="flex items-center gap-3">
          <Button variant="quiet" iconOnly className="shrink-0 md:hidden" aria-label="Show the sidebar" title="Show the sidebar" onClick={onBack}>
            <MenuIcon size={16} aria-hidden />
          </Button>
          <Trash2 size={22} aria-hidden className="shrink-0 text-ink-3" />
          <div className="min-w-0 flex-1">
            <p className="text-[12px] text-ink-3">{group.name}</p>
            <h1 className="truncate text-[20px] leading-7 font-semibold tracking-tight">Deleted artifacts</h1>
          </div>
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 md:px-6">
        <p className="mb-3 text-[13px] text-ink-2">
          Deleted artifacts stay here until you bring them back. Only you can remove one for good.
        </p>
        {searchable && (
          <div className="mb-3 flex items-center gap-2 rounded-md border border-line-mid bg-surface px-2.5 focus-within:outline-2 focus-within:outline-focus">
            <Search size={14} aria-hidden className="shrink-0 text-ink-3" />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              aria-label="Search the deleted artifacts"
              placeholder={`Search ${rows.length} deleted artifacts`}
              spellCheck={false}
              autoComplete="off"
              className="bare h-9 min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-ink-3 pointer-coarse:h-11"
            />
          </div>
        )}
        {rows.length === 0 ? (
          <p className="panel px-4 py-5 text-[13px] text-ink-2">No artifact of {group.name} is deleted.</p>
        ) : shown.length === 0 ? (
          <p role="status" className="panel px-4 py-5 text-[13px] text-ink-2">
            No deleted artifact matches ‘{query.trim()}’.
          </p>
        ) : (
          <ul aria-label="Deleted artifacts" className="divide-y divide-line rounded-lg border border-line-mid bg-surface">
            {shown.map((page) => (
              <DeletedRow key={page.id} group={group} page={page} isNew={isNew(page)} />
            ))}
          </ul>
        )}
      </div>
    </main>
  );
}

/** What went with a deleted page or design system, in words, such as "2 pages" or "page and design system". */
function insideWords(group: GroupView, page: DeletedPage): string {
  const went = (group.deletedPages ?? []).filter((each) => each.rootId === page.id && each.id !== page.id);
  const pages = went.filter((each) => each.kind === "page").length;
  const sheets = went.filter((each) => each.kind === "sheet").length;
  const boards = went.filter((each) => each.kind === "whiteboard").length;
  const systems = went.length - pages - sheets - boards;
  const part = (count: number, one: string, many: string) => (count === 0 ? null : count === 1 ? one : `${count} ${many}`);
  const words = joinNames([part(pages, "page", "pages"), part(sheets, "sheet", "sheets"), part(boards, "whiteboard", "whiteboards"), part(systems, "design system", "design systems")].filter((word) => word !== null));
  return words === "" ? (page.pagesInside === 1 ? "artifact" : `${page.pagesInside} artifacts`) : words;
}

function DeletedRow({ group, page, isNew }: { group: GroupView; page: DeletedPage; isNew: boolean }) {
  const inside = page.pagesInside;
  // Only a page has a read-only view in the Deleted list.
  const label = page.kind === "page" ? null : itemLabel(page);
  const where = deletedWhere(page, group.name, "artifact");
  const body = (
    <>
      <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center"><PageMark page={page} size={16} /></span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className={`truncate text-[14px] ${isNew ? "font-semibold" : "font-medium"}`}>{page.name}</span>
          {isNew && <span aria-hidden className="size-2 shrink-0 rounded-full bg-changed" />}
        </span>
        <span className="block truncate text-[12px] text-ink-3">{label ? `${label} · ${where}` : where}</span>
        <span className="block truncate text-[12px] text-ink-3">{deletedByWords(page)}</span>
      </span>
    </>
  );
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5">
      {label ? (
        <div className="flex min-w-0 flex-1 items-start gap-2.5 max-sm:basis-full" aria-label={`${page.name}, a ${label.toLowerCase()}${isNew ? ", deleted since you last looked" : ""}.`}>
          {body}
        </div>
      ) : (
        <button
          type="button"
          onClick={() => store.showItem(group.id, page.id)}
          className="flex min-w-0 flex-1 items-start gap-2.5 rounded-md text-left hover:text-ink max-sm:basis-full"
          aria-label={`${page.name}${isNew ? ", deleted since you last looked" : ""}. Open it to read it.`}
        >
          {body}
        </button>
      )}
      <div className="flex shrink-0 items-center gap-1.5">
        <Button dense icon={<RotateCcw size={13} aria-hidden />} onClick={() => void store.bringBack(page.id, page.name)}>
          Bring back
        </Button>
        <ConfirmButton
          dense
          confirmLabel="Remove for good"
          question={
            inside > 0
              ? `Remove ‘${page.name}’ and the ${insideWords(group, page)} inside it for good? This cannot be undone.`
              : `Remove ‘${page.name}’ for good? This cannot be undone.`
          }
          onConfirm={() => void store.removeForGood(page.id, page.name)}
        >
          Remove for good
        </ConfirmButton>
      </div>
    </li>
  );
}

/** A page in the Deleted list, opened from the list or from a link to it: read only, with a band and "Bring back". */
export function DeletedPageView({ group, page }: { group: GroupView; page: DeletedPage }) {
  const [item, setItem] = useState<WorkspaceItem | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    store
      .loadItem(page.id)
      .then((found) => live && setItem(found))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [page.id]);
  const root = (group.deletedPages ?? []).find((each) => each.id === page.rootId);
  const along = root && root.id !== page.id ? ` It went with ‘${root.name}’, which was deleted.` : "";
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div role="status" className="flex flex-wrap items-center gap-3 border-b border-line bg-active px-4 py-2 text-[13px] text-ink-2 md:px-6">
        <span className="min-w-0 flex-1 max-sm:basis-full">
          This page is in the Deleted list. It was deleted by {who(page.deletedBy, false)} {when(page.deletedAt)}, so it can't be changed here.{along}
        </span>
        <Button variant="primary" dense icon={<RotateCcw size={13} aria-hidden />} onClick={() => void store.bringBack(page.id, page.name)}>
          Bring back
        </Button>
      </div>
      {failed ? (
        <p className="px-6 py-16 text-center text-[13px] text-fail-ink">This page could not be opened.</p>
      ) : !item ? (
        <div className="flex flex-1 items-center justify-center gap-2 py-16 text-[13px] text-ink-3" role="status">
          <LoaderCircle size={16} aria-hidden className="animate-spin" />
          Opening the page…
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          <div className="catervas-doc-page mx-auto w-full px-2 md:px-6">
            <PageHero page={page as unknown as WorkspaceItemSummary} readOnly />
          </div>
          <WhenLoaded part={pageEditor} meanwhile={null}>
            {(PageEditor) => (
              <PageEditor content={item.content} onChange={() => undefined} label={`${page.name}, deleted`} groupId={group.id} pageId={page.id} editable={false} />
            )}
          </WhenLoaded>
        </div>
      )}
    </div>
  );
}
