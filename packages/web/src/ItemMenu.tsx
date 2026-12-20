import { ArrowUpRight, Brain, FileDown, FilePlus, FileType, FolderInput, LayoutGrid, Lock, LockOpen, MoreHorizontal, Pencil, Pin, PinOff, Trash2 } from "lucide-react";
import { isPinned, pinItem, readPins, unpin } from "./pins";
import { showCardOnHome } from "./HomeCards";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { anchorBelow, FloatingMenu, MenuItem, MenuSeparator } from "./Menu";
import { MovePageDialog } from "./MovePage";
import { store, useCatervas } from "./store";
import { Button, FIELD } from "./ui";
import { artifactsOf, guidesOf, type WorkspaceItemSummary } from "./workspaceItems";

/*
 * The "⋯" menu of a page and the small form inside menus that names something. Until December 2026 this file also
 * held the folders of a workspace's spreadsheets, which left Catervas.
 */

/** A small form inside a menu for naming something: a new name, or the name of something new. */
export function NameForm({
  id,
  name,
  setName,
  onSave,
  onCancel,
  label = "New name",
  action = "Rename",
  maxLength = 64,
  children,
}: {
  id: string;
  name: string;
  setName: (name: string) => void;
  onSave: () => void;
  onCancel: () => void;
  label?: string;
  action?: string;
  maxLength?: number;
  /** More to choose below the name. */
  children?: ReactNode;
}) {
  return (
    <form
      className="space-y-2 p-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (name.trim() !== "") onSave();
      }}
    >
      <label htmlFor={id} className="block text-[12px] text-ink-2">
        {label}
      </label>
      <input
        id={id}
        value={name}
        maxLength={maxLength}
        autoComplete="off"
        spellCheck={false}
        className={FIELD}
        // The keyboard goes straight into the box with the old name chosen, so typing replaces it.
        ref={(element) => {
          if (element && !element.dataset.ready) {
            element.dataset.ready = "1";
            requestAnimationFrame(() => element.select());
          }
        }}
        autoFocus
        onChange={(event) => setName(event.target.value)}
      />
      {children}
      <div className="flex justify-end gap-1.5">
        <Button variant="quiet" dense onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" dense disabled={name.trim() === ""}>
          {action}
        </Button>
      </div>
    </form>
  );
}

// ---- A page's menu ---------------------------------------

/** The name of a page made with "New page inside", ready for the person to rename. */
const NEW_PAGE_NAME = "New page";

/**
 * The "⋯" of an artifact, on its row and card in the Artifacts place and at the top of an open page: open it, rename
 * it, pin it, make a page inside it, move it among the artifacts, export a page as a Word or PDF file, or delete it. A
 * design system has every one of these but the exports.
 */
export function ItemMenu({
  groupId,
  item,
  contextAt = null,
  onContextClose,
  size = "row",
}: {
  groupId: string;
  item: WorkspaceItemSummary;
  contextAt?: { top: number; left: number } | null;
  onContextClose?: () => void;
  size?: "row" | "header";
}) {
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  const [mode, setMode] = useState<"menu" | "rename">("menu");
  const [name, setName] = useState(item.name);
  const [movingPage, setMovingPage] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const group = useCatervas().groups.find((each) => each.id === groupId);
  // A guide moves among the guides of the Context center, and an artifact among the artifacts.
  const items = group ? (item.guide ? guidesOf(group) : artifactsOf(group)) : [];
  const page = item.kind === "page";
  // A guide's top level is the top of the Context center.
  const workspace = item.guide ? "the Context center" : (group?.name ?? "the workspace");
  const where = at ?? contextAt;
  const close = (refocus: boolean) => {
    setAt(null);
    onContextClose?.();
    setMode("menu");
    if (refocus) opener.current?.focus();
  };
  useEffect(() => {
    if (contextAt) setName(item.name);
  }, [contextAt, item.name]);
  return (
    <>
      <button
        ref={opener}
        aria-label={`More for ${item.name}`}
        title="More"
        aria-haspopup="menu"
        aria-expanded={where !== null}
        className={`flex items-center justify-center rounded-md text-ink-3 hover:bg-hover hover:text-ink ${
          size === "header" ? "size-8 max-sm:size-11" : "size-6 max-sm:size-9"
        }`}
        onClick={() => {
          if (where) return close(false);
          setName(item.name);
          setAt(anchorBelow(opener.current, 240));
        }}
      >
        <MoreHorizontal size={size === "header" ? 16 : 15} aria-hidden />
      </button>
      {where && (
        <FloatingMenu at={where} width={240} label={`More for ${item.name}`} onClose={close} opener={opener}>
          {mode === "menu" && (
            <>
              <MenuItem icon={<ArrowUpRight size={14} />} onSelect={() => { close(false); store.showItem(groupId, item.id); }}>
                Open
              </MenuItem>
              <MenuItem icon={<Pencil size={14} />} onSelect={() => setMode("rename")}>
                Rename
              </MenuItem>
              {/* Pinned pages show on the workspace's Home (2026-11-22), kept in this browser. */}
              <MenuItem
                icon={isPinned(readPins(groupId), item.id) ? <PinOff size={14} /> : <Pin size={14} />}
                onSelect={() => {
                  close(false);
                  if (isPinned(readPins(groupId), item.id)) unpin(groupId, { kind: "item", id: item.id });
                  else {
                    pinItem(groupId, item.id);
                    // Pinned is off Home at first, so pinning puts it back where the pin can be seen.
                    showCardOnHome("pinned");
                  }
                }}
              >
                {isPinned(readPins(groupId), item.id) ? "Unpin from Home" : "Pin to Home"}
              </MenuItem>
              {/* A new page inside this page or design system, which then opens. Until 20 December 2026 this was the
                  "+" on the artifact's row in the sidebar's tree, which the owner took away. */}
              <MenuItem
                icon={<FilePlus size={14} />}
                onSelect={() => {
                  close(false);
                  void store.createPageInside(groupId, item.id, NEW_PAGE_NAME).then((made) => {
                    if (made) store.showItem(groupId, made.id);
                  });
                }}
              >
                New page inside
              </MenuItem>
              {/* A page moves among pages, in a dialog with the tree of pages. */}
              <MenuItem
                icon={<FolderInput size={14} />}
                onSelect={() => {
                  close(false);
                  setMovingPage(true);
                }}
              >
                Move to…
              </MenuItem>
              {/* A page for agents goes to the Context center, and a guide back to the artifacts (owner, 20 December 2026). */}
              {page && (
                <MenuItem
                  icon={item.guide ? <LayoutGrid size={14} /> : <Brain size={14} />}
                  onSelect={() => {
                    close(false);
                    void store.movePageToPlace(groupId, item.id, item.name, item.guide ? "artifacts" : "context");
                  }}
                >
                  {item.guide ? "Move to Artifacts" : "Move to Context center"}
                </MenuItem>
              )}
              {/* An append-only guide, such as a decision log, takes only additions at its end from agents. */}
              {page && item.guide && (
                <MenuItem
                  icon={item.appendOnly ? <LockOpen size={14} /> : <Lock size={14} />}
                  onSelect={() => {
                    close(false);
                    void store.setGuideAppendOnly(groupId, item.id, !item.appendOnly);
                  }}
                >
                  {item.appendOnly ? "Let agents change any part" : "Let agents only add at the end"}
                </MenuItem>
              )}
              {/* The page on its own as a file, to print or send to someone (December 2026). */}
              {page && (
                <MenuItem icon={<FileType size={14} />} onSelect={() => { close(false); void store.exportPage(item.id, "docx"); }}>
                  Export as Word
                </MenuItem>
              )}
              {page && (
                <MenuItem icon={<FileDown size={14} />} onSelect={() => { close(false); void store.exportPage(item.id, "pdf"); }}>
                  Export as PDF
                </MenuItem>
              )}
              <MenuSeparator />
              {/* A page or a design system goes to the Deleted list and can be brought back, so deleting it asks nothing (stage 4). */}
              <MenuItem
                danger
                icon={<Trash2 size={14} />}
                onSelect={() => {
                  close(false);
                  void store.deletePages([item.id], [item.name]);
                }}
              >
                Delete
              </MenuItem>
            </>
          )}
          {mode === "rename" && (
            <NameForm
              id={`rename-item-${item.id}`}
              name={name}
              setName={setName}
              // A design system's name is shorter, as its own form keeps it (DesignSystem.tsx).
              maxLength={page ? 200 : 80}
              onCancel={() => close(true)}
              onSave={() => {
                if (name.trim() !== item.name) void store.renameItem(item.id, name.trim());
                close(true);
              }}
            />
          )}
        </FloatingMenu>
      )}
      {movingPage && (
        <MovePageDialog
          groupId={groupId}
          workspace={workspace}
          page={item}
          items={items}
          onClose={() => {
            setMovingPage(false);
            // The keyboard goes back to where the dialog was opened from.
            requestAnimationFrame(() => opener.current?.focus());
          }}
        />
      )}
    </>
  );
}
