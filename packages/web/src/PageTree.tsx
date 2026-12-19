import { ChevronRight, FileText, Plus } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore, type DragEvent } from "react";
import { ItemMenu } from "./ItemMenu";
import { MAKE_TONE } from "./itemIcon";
import { useContextMenu } from "./Menu";
import {
  buildPageTree,
  dropPlace,
  dropZone,
  indentFor,
  pageTrail,
  PAGE_DRAG_TYPE,
  type PageDrop,
  type PageNode,
} from "./pageTree";
import { changedInside, rowLabel } from "./pageVersions";
import { DesignSystemSymbol } from "./placeSymbols";
import { store } from "./store";
import { rowTone } from "./ui";
import type { WorkspaceItemSummary } from "./workspaceItems";

/*
 * The artifacts of a workspace in the sidebar, pages and design systems, as a tree of their own under the row
 * "Artifacts" (connected pages, stage 2b; artifacts, 19 December 2026). Either kind can sit inside the other. A row
 * with others inside has an arrow that unfolds it; dragging a row onto another puts it inside that one, and dragging
 * it between rows puts it at that place. On a phone there is no dragging: "Move to…" in the row's "⋯" menu is the
 * way, because holding a finger on a row scrolls the list.
 */

// ---- Which pages are unfolded, remembered in this browser ---------------------------------------

const OPEN_KEY = "catervas.sidebar.pages";
const openListeners = new Set<() => void>();
let openPages: Set<string> = (() => {
  try {
    const saved = JSON.parse(localStorage.getItem(OPEN_KEY) ?? "[]") as unknown;
    return new Set(Array.isArray(saved) ? saved.filter((id): id is string => typeof id === "string") : []);
  } catch {
    return new Set<string>();
  }
})();

export function setPageOpen(id: string, open: boolean): void {
  if (openPages.has(id) === open) return;
  const next = new Set(openPages);
  if (open) next.add(id);
  else next.delete(id);
  openPages = next;
  try {
    localStorage.setItem(OPEN_KEY, JSON.stringify([...next]));
  } catch {
    // The choice still holds for this visit.
  }
  openListeners.forEach((listener) => listener());
}

function useOpenPages(): Set<string> {
  return useSyncExternalStore(
    (listener) => {
      openListeners.add(listener);
      return () => openListeners.delete(listener);
    },
    () => openPages,
  );
}

// ---- A page's mark ----------------------------------------------------------------------------------

/** A page's emoji, or the blue page symbol when it has none; a design system's coloured symbol. */
export function PageMark({ page, size = 15 }: { page: Pick<WorkspaceItemSummary, "emoji"> & Partial<Pick<WorkspaceItemSummary, "kind">>; size?: number }) {
  if (page.kind === "design_system") return <DesignSystemSymbol size={size} />;
  if (page.emoji) {
    return (
      <span aria-hidden className="leading-none" style={{ fontSize: size, lineHeight: 1 }}>
        {page.emoji}
      </span>
    );
  }
  return <FileText size={size} aria-hidden className={MAKE_TONE.page} />;
}

// ---- Dragging ---------------------------------------------------------------------------------------

/** The page being dragged, which a row reads while the pointer is over it; the drag's own data is unreadable then. */
let draggedPage: string | null = null;

/** Whether this screen is touched with a finger rather than pointed at, as a phone's is. */
function useCoarsePointer(): boolean {
  const query = typeof window !== "undefined" && window.matchMedia ? window.matchMedia("(pointer: coarse)") : null;
  return useSyncExternalStore(
    (listener) => {
      query?.addEventListener("change", listener);
      return () => query?.removeEventListener("change", listener);
    },
    () => query?.matches ?? false,
  );
}

/** How long a dragged page is held over a folded page before it unfolds. */
const UNFOLD_AFTER_MS = 700;

// ---- The tree -------------------------------------------------------------------------------------

export function PageTree({
  groupId,
  items,
  selectedItemId,
}: {
  groupId: string;
  items: WorkspaceItemSummary[];
  selectedItemId: string | null;
}) {
  const open = useOpenPages();
  const tree = buildPageTree(items);
  const [drop, setDrop] = useState<{ id: string; zone: PageDrop } | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);

  // When a page is opened, the pages around it unfold once, so that it can be seen in the tree.
  useEffect(() => {
    if (selectedItemId === null) return;
    for (const parent of pageTrail(items, selectedItemId)) setPageOpen(parent.id, true);
    // Only a newly opened page unfolds its parents, not every change to the list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedItemId]);

  if (tree.length === 0) return <li className="py-1 pl-8 text-[12px] text-ink-3">Nothing made yet</li>;

  const endDrag = () => {
    draggedPage = null;
    setDragging(null);
    setDrop(null);
  };
  const render = (nodes: PageNode[]) =>
    nodes.map((node) => (
      <PageRow
        key={node.page.id}
        groupId={groupId}
        node={node}
        items={items}
        open={open.has(node.page.id)}
        selected={node.page.id === selectedItemId}
        drop={drop?.id === node.page.id ? drop.zone : null}
        dragging={dragging === node.page.id}
        onDragStart={() => {
          draggedPage = node.page.id;
          setDragging(node.page.id);
        }}
        onDragOver={(zone) => {
          if (drop?.id !== node.page.id || drop.zone !== zone) setDrop(zone === null ? null : { id: node.page.id, zone });
        }}
        onDrop={(zone) => {
          const moving = draggedPage;
          endDrag();
          if (moving === null) return;
          const place = dropPlace(items, moving, node.page.id, zone);
          if (place === null) return;
          if (zone === "inside") setPageOpen(node.page.id, true);
          void store.movePage(groupId, moving, place.parentId, place.before);
        }}
        onDragEnd={endDrag}
      >
        {render(node.children)}
      </PageRow>
    ));
  return <>{render(tree)}</>;
}

function PageRow({
  groupId,
  node,
  items,
  open,
  selected,
  drop,
  dragging,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
  children,
}: {
  groupId: string;
  node: PageNode;
  items: WorkspaceItemSummary[];
  open: boolean;
  selected: boolean;
  drop: PageDrop | null;
  dragging: boolean;
  onDragStart: () => void;
  onDragOver: (zone: PageDrop | null) => void;
  onDrop: (zone: PageDrop) => void;
  onDragEnd: () => void;
  children: React.ReactNode;
}) {
  const { page } = node;
  const context = useContextMenu(240);
  const coarse = useCoarsePointer();
  const hasInside = node.children.length > 0;
  const fullPath = [...pageTrail(items, page.id), page].map((each) => each.name).join(" / ");
  // Changed since the owner last looked: a blue dot and the name in bold; a folded page with a changed page inside it
  // gets a blue ring instead (stage 4).
  const changed = page.changed !== undefined;
  const ringed = !changed && hasInside && !open && changedInside(items, page.id);
  // A folded page unfolds after a dragged page has been held over it for a moment.
  const holding = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stopHolding = () => {
    if (holding.current) clearTimeout(holding.current);
    holding.current = null;
  };
  useEffect(() => stopHolding, []);

  const zoneOf = (event: DragEvent<HTMLDivElement>): PageDrop | null => {
    const box = event.currentTarget.getBoundingClientRect();
    const zone = dropZone(event.clientY, box.top, box.height);
    if (draggedPage === null) return null;
    return dropPlace(items, draggedPage, page.id, zone) === null ? null : zone;
  };
  const carriesPage = (event: DragEvent) => event.dataTransfer.types.includes(PAGE_DRAG_TYPE);

  return (
    <li className={dragging ? "opacity-50" : undefined}>
      <div
        draggable={!coarse}
        onDragStart={(event) => {
          event.stopPropagation();
          event.dataTransfer.setData(PAGE_DRAG_TYPE, page.id);
          event.dataTransfer.effectAllowed = "move";
          onDragStart();
        }}
        onDragOver={(event) => {
          if (!carriesPage(event)) return;
          const zone = zoneOf(event);
          onDragOver(zone);
          // A row the page cannot go into does not light up and takes no drop.
          if (zone === null) {
            stopHolding();
            return;
          }
          event.preventDefault();
          event.dataTransfer.dropEffect = "move";
          if (zone === "inside" && hasInside && !open && holding.current === null) {
            holding.current = setTimeout(() => setPageOpen(page.id, true), UNFOLD_AFTER_MS);
          } else if (zone !== "inside") stopHolding();
        }}
        onDragLeave={(event) => {
          if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
          stopHolding();
          onDragOver(null);
        }}
        onDrop={(event) => {
          if (!carriesPage(event)) return;
          event.preventDefault();
          stopHolding();
          const zone = zoneOf(event);
          if (zone !== null) onDrop(zone);
          else onDragEnd();
        }}
        onDragEnd={onDragEnd}
        onContextMenu={context.onContextMenu}
        className={`group/row relative flex h-8 pointer-coarse:h-11 items-center rounded-md pr-1.5 transition-colors ${rowTone(selected)} ${
          drop === "inside" ? "outline-2 -outline-offset-2 outline-focus" : ""
        }`}
        style={{ paddingLeft: 8 + indentFor(node.depth) }}
      >
        {(drop === "before" || drop === "after") && (
          // The line that shows where the dragged page will land.
          <span
            aria-hidden
            className={`pointer-events-none absolute right-1 h-0.5 rounded-full bg-focus ${drop === "before" ? "-top-[2px]" : "-bottom-[2px]"}`}
            style={{ left: 8 + indentFor(node.depth) }}
          />
        )}
        {drop === "inside" && (
          <span className="pointer-events-none absolute top-full left-6 z-10 mt-1 rounded-md bg-focus px-2 py-0.5 text-[11px] whitespace-nowrap text-white shadow">
            Drop to put it inside ‘{page.name}’
          </span>
        )}
        {hasInside ? (
          <button
            aria-expanded={open}
            aria-label={`${open ? "Hide" : "Show"} what is inside ${page.name}`}
            title={open ? "Hide what is inside" : "Show what is inside"}
            onClick={() => setPageOpen(page.id, !open)}
            className="flex size-5 shrink-0 items-center justify-center rounded-md text-ink-3 hover:text-ink pointer-coarse:h-11 pointer-coarse:w-7"
          >
            <ChevronRight size={13} aria-hidden className={`transition-transform duration-150 ${open ? "rotate-90" : ""}`} />
          </button>
        ) : (
          <span aria-hidden className="size-5 shrink-0 pointer-coarse:w-7" />
        )}
        <button
          onClick={() => store.showItem(groupId, page.id)}
          aria-current={selected ? "page" : undefined}
          title={fullPath}
          aria-label={rowLabel(page.name, changed, ringed)}
          className="flex h-8 pointer-coarse:h-11 min-w-0 flex-1 items-center gap-2 pl-1 text-left text-[13px]"
        >
          <span className="flex size-5 shrink-0 items-center justify-center">
            <PageMark page={page} />
          </span>
          <span className={`min-w-0 flex-1 truncate ${changed ? "font-semibold text-ink" : ""}`}>{page.name}</span>
          {changed && <span aria-hidden className="size-2 shrink-0 rounded-full bg-changed" />}
          {ringed && <span aria-hidden className="size-2 shrink-0 rounded-full border-[1.5px] border-changed" />}
        </button>
        <span className="fade-in hidden items-center group-focus-within/row:flex group-hover/row:flex [@media(hover:none)]:flex">
          <NewPageInside groupId={groupId} parent={page} />
          <ItemMenu groupId={groupId} item={page} contextAt={context.at} onContextClose={context.close} />
        </span>
      </div>
      {hasInside && open && <ul className="unfold space-y-0.5 pt-0.5">{children}</ul>}
    </li>
  );
}

/** The name a page made with the "+" on a row starts with, as one made with "Page inside" in the editor does. */
const NEW_PAGE_NAME = "New page";

/**
 * The "+" beside "⋯" on a row, as in Notion: it makes a page inside that page or design system, unfolds the row so
 * the new page can be seen, and opens it. Inside a page, its line goes at the end of the parent's text, as a new page
 * inside always does.
 */
function NewPageInside({ groupId, parent }: { groupId: string; parent: WorkspaceItemSummary }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      aria-label={`New page inside ${parent.name}`}
      title="New page inside"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        const made = await store.createPageInside(groupId, parent.id, NEW_PAGE_NAME);
        setBusy(false);
        if (!made) return;
        setPageOpen(parent.id, true);
        store.showItem(groupId, made.id);
      }}
      className="flex size-6 items-center justify-center rounded-md text-ink-3 hover:bg-hover hover:text-ink disabled:opacity-50 max-sm:size-9"
    >
      <Plus size={15} aria-hidden />
    </button>
  );
}

/** The small heading over a part of a workspace in the sidebar, such as "Pages". */
export function SidebarHeading({ children }: { children: React.ReactNode }) {
  return (
    <li role="presentation" className="pt-2.5 pb-0.5 pl-8 text-[12px] font-medium text-ink-3">
      {children}
    </li>
  );
}
