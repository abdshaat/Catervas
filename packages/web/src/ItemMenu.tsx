import { ArrowUpRight, Brain, FileDown, FilePlus, FileType, FolderInput, LayoutGrid, Lock, LockOpen, MoreHorizontal, Pencil, Pin, PinOff, Trash2 } from "lucide-react";
import { itemIsPinned } from "./pins";
import { useRef, useState } from "react";
import { anchorBelow, FloatingMenu, MenuItem, MenuSeparator } from "./Menu";
import { UNNAMED } from "./newPage";
import { PageMark } from "./PageMark";
import { MovePageDialog } from "./MovePage";
import { store, useCatervasWhile } from "./store";
import { Button, FIELD } from "./ui";
import { artifactsOf, guidesOf, type WorkspaceItemSummary } from "./workspaceItems";

/*
 * The "⋯" menu of a page and the small form inside menus that renames something. Until December 2026 this file also
 * held the folders of a workspace's spreadsheets, which left Catervas.
 */

/** The small form inside a menu that gives something a new name. */
export function NameForm({
  id,
  name,
  setName,
  onSave,
  onCancel,
  maxLength = 64,
}: {
  id: string;
  name: string;
  setName: (name: string) => void;
  onSave: () => void;
  onCancel: () => void;
  maxLength?: number;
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
        New name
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
      <div className="flex justify-end gap-1.5">
        <Button variant="quiet" dense onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" dense disabled={name.trim() === ""}>
          Rename
        </Button>
      </div>
    </form>
  );
}

// ---- A page's menu ---------------------------------------

/** The room of the "⋯" on a row, also for what keeps its place before it is drawn. */
export const ROW_MENU_SIZE = "size-6 max-sm:size-9";

/**
 * The "⋯" of an artifact, on its row and card in the Artifacts place and at the top of an open page: open it, rename
 * it, pin it, make a page inside it, move it among the artifacts, export a page as a Word or PDF file, or delete it. A
 * design system has every one of these but the exports.
 */
export function ItemMenu({
  groupId,
  item,
  size = "row",
}: {
  groupId: string;
  item: WorkspaceItemSummary;
  size?: "row" | "header";
}) {
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  const [mode, setMode] = useState<"menu" | "rename">("menu");
  const [name, setName] = useState(item.name);
  const [movingPage, setMovingPage] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  // A list shows one closed menu for each artifact. Closed, it reads nothing: each change in Catervas would make every
  // one of them go through all the artifacts of the workspace.
  const group = useCatervasWhile(at !== null || movingPage)?.groups.find((each) => each.id === groupId);
  // A guide moves among the guides of the Context center, and an artifact among the artifacts.
  const items = group ? (item.guide ? guidesOf(group) : artifactsOf(group)) : [];
  const page = item.kind === "page";
  // A guide's top level is the top of the Context center.
  const workspace = item.guide ? "the Context center" : (group?.name ?? "the workspace");
  const close = (refocus: boolean) => {
    setAt(null);
    setMode("menu");
    if (refocus) opener.current?.focus();
  };
  return (
    <>
      <button
        ref={opener}
        aria-label={`More for ${item.name}`}
        title="More"
        aria-haspopup="menu"
        aria-expanded={at !== null}
        className={`flex items-center justify-center rounded-md text-ink-3 hover:bg-hover hover:text-ink ${
          size === "header" ? "size-8 max-sm:size-11" : ROW_MENU_SIZE
        }`}
        onClick={() => {
          if (at) return close(false);
          setName(item.name);
          setAt(anchorBelow(opener.current, 240));
        }}
      >
        <MoreHorizontal size={size === "header" ? 16 : 15} aria-hidden />
      </button>
      {at && (
        <FloatingMenu at={at} width={240} label={`More for ${item.name}`} onClose={close} opener={opener}>
          {mode === "menu" && (
            <>
              <MenuItem icon={<ArrowUpRight size={14} />} onSelect={() => { close(false); store.showItem(groupId, item.id); }}>
                Open
              </MenuItem>
              <MenuItem icon={<Pencil size={14} />} onSelect={() => setMode("rename")}>
                Rename
              </MenuItem>
              {/* A pinned artifact shows on the workspace's Home, for everyone in it. */}
              <MenuItem
                icon={itemIsPinned(groupId, item) ? <PinOff size={14} /> : <Pin size={14} />}
                onSelect={() => {
                  close(false);
                  void store.setPinned(groupId, item.id, !itemIsPinned(groupId, item));
                }}
              >
                {itemIsPinned(groupId, item) ? "Unpin from Home" : "Pin to Home"}
              </MenuItem>
              <MenuItem icon={<FilePlus size={14} />} onSelect={() => {
                close(false);
                void store.createItem(groupId, "page", UNNAMED, item.id);
              }}>
                New page inside
              </MenuItem>
              <MenuItem icon={<PageMark page={{ kind: "sheet" }} size={14} />} onSelect={() => {
                close(false);
                void store.createItem(groupId, "sheet", "New sheet", item.id);
              }}>
                New sheet inside
              </MenuItem>
              <MenuItem icon={<PageMark page={{ kind: "whiteboard" }} size={14} />} onSelect={() => {
                close(false);
                void store.createItem(groupId, "whiteboard", "New whiteboard", item.id);
              }}>
                New whiteboard inside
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
              maxLength={item.kind === "design_system" ? 80 : 200}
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
