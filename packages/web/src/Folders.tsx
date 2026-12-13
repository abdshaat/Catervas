import {
  ArrowUpRight,
  Check,
  ChevronRight,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  MoreHorizontal,
  Pencil,
  Sheet,
  Trash2,
  Pin,
  PinOff,
} from "lucide-react";
import { isPinned, pinItem, readPins, unpin } from "./pins";
import { showCardOnHome } from "./HomeCards";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { FOLDER_TONE, iconFor, MAKE_TONE, toneFor } from "./itemIcon";
import { anchorBelow, FloatingMenu, MenuItem, MenuSeparator, useContextMenu } from "./Menu";
import { MovePageDialog } from "./MovePage";
import { store, useCatervas } from "./store";
import { Button, FIELD, rowTone } from "./ui";
import {
  foldersIn,
  foldersOf,
  itemsIn,
  itemsOf,
  moveTargets,
  trailTo,
  type FolderSummary,
  type Makeable,
  itemWord,
  MAKE_PLACEHOLDER,
  type WorkspaceItemSummary,
} from "./workspaceItems";

/*
 * Folders for a workspace's spreadsheets: the folder rows of the
 * sidebar tree, the "⋯" menus of folders and of pages and files, and the small forms
 * inside those menus. A folder can sit inside another. Deleting one keeps
 * what it held and moves it up one level.
 */

// ---- Which folders are open in the sidebar, remembered in this browser ------

const OPEN_KEY = "catervas.sidebar.folders";
const openListeners = new Set<() => void>();
let openFolders: Set<string> = (() => {
  try {
    const saved = JSON.parse(localStorage.getItem(OPEN_KEY) ?? "[]") as unknown;
    return new Set(Array.isArray(saved) ? saved.filter((id): id is string => typeof id === "string") : []);
  } catch {
    return new Set<string>();
  }
})();

function setFolderOpen(id: string, open: boolean): void {
  if (openFolders.has(id) === open) return;
  const next = new Set(openFolders);
  if (open) next.add(id);
  else next.delete(id);
  openFolders = next;
  try {
    localStorage.setItem(OPEN_KEY, JSON.stringify([...next]));
  } catch {
    // The choice still holds for this visit.
  }
  openListeners.forEach((listener) => listener());
}

/** Folders start folded; the ones a person opens stay open. */
function useOpenFolders(): Set<string> {
  return useSyncExternalStore(
    (listener) => {
      openListeners.add(listener);
      return () => openListeners.delete(listener);
    },
    () => openFolders,
  );
}

// ---- Forms inside menus --------------------------------------------------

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

/**
 * The places something can be moved to, as menu items: the top of the
 * workspace and every folder by its path. Where it is now is ticked.
 */
function MoveChoices({
  targets,
  current,
  onPick,
  onBack,
}: {
  targets: { id: string | null; label: string }[];
  current: string | null;
  onPick: (id: string | null) => void;
  onBack: () => void;
}) {
  return (
    <div>
      <p className="px-2.5 pt-1.5 pb-1 text-[12px] text-ink-3">Move to</p>
      <div className="max-h-64 overflow-y-auto">
        {targets.map((target) => (
          <MenuItem
            key={target.id ?? "top"}
            icon={target.id === current ? <Check size={14} /> : target.id === null ? <ArrowUpRight size={14} /> : <Folder size={14} className={FOLDER_TONE} />}
            disabled={target.id === current}
            onSelect={() => onPick(target.id)}
          >
            {target.label}
          </MenuItem>
        ))}
      </div>
      <MenuSeparator />
      <MenuItem icon={<ChevronRight size={14} className="rotate-180" />} onSelect={onBack}>
        Back
      </MenuItem>
    </div>
  );
}

/** A workspace's folders, pages and files, read from the store, for menus that need the whole picture. */
function useWorkspaceFiles(groupId: string): { folders: FolderSummary[]; items: WorkspaceItemSummary[] } {
  const group = useCatervas().groups.find((each) => each.id === groupId);
  return { folders: group ? foldersOf(group) : [], items: (group && itemsOf(group)) ?? [] };
}

// ---- A page's or file's menu ---------------------------------------

/**
 * The "⋯" on a page's or file's row, also opened by right-clicking
 * the row: open it, rename it, move it to a folder, or delete it.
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
  const [mode, setMode] = useState<"menu" | "rename" | "move" | "delete">("menu");
  const [name, setName] = useState(item.name);
  const [movingPage, setMovingPage] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const { folders, items } = useWorkspaceFiles(groupId);
  const workspace = useCatervas().groups.find((each) => each.id === groupId)?.name ?? "the workspace";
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
  const kind = itemWord(item);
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
              {/* Pages do not go in folders: a page moves among pages, in a dialog with the tree of pages. */}
              <MenuItem
                icon={<FolderInput size={14} />}
                onSelect={() => {
                  if (item.kind !== "page") return setMode("move");
                  close(false);
                  setMovingPage(true);
                }}
              >
                Move to…
              </MenuItem>
              <MenuSeparator />
              {item.kind === "page" ? (
                // A page goes to the Deleted list and can be brought back, so deleting it asks nothing (stage 4).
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
              ) : (
                <MenuItem danger icon={<Trash2 size={14} />} onSelect={() => setMode("delete")}>
                  Delete…
                </MenuItem>
              )}
            </>
          )}
          {mode === "rename" && (
            <NameForm
              id={`rename-item-${item.id}`}
              name={name}
              setName={setName}
              maxLength={200}
              onCancel={() => close(true)}
              onSave={() => {
                if (name.trim() !== item.name) void store.renameItem(item.id, name.trim());
                close(true);
              }}
            />
          )}
          {mode === "move" && (
            <MoveChoices
              targets={moveTargets(folders)}
              current={item.folderId ?? null}
              onBack={() => setMode("menu")}
              onPick={(folderId) => {
                close(true);
                if (folderId !== null) setFolderOpen(folderId, true);
                void store.moveItem(item.id, folderId);
              }}
            />
          )}
          {mode === "delete" && (
            <div className="space-y-2 p-2 text-[13px]">
              <p>{`Delete the ${kind} “${item.name}”? It cannot be brought back.`}</p>
              <div className="flex justify-end gap-1.5">
                <Button variant="quiet" dense onClick={() => close(true)}>
                  Cancel
                </Button>
                <Button
                  variant="danger"
                  dense
                  onClick={() => {
                    close(false);
                    void store.removeItem(item.id);
                  }}
                >
                  Delete
                </Button>
              </div>
            </div>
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

// ---- A folder's menu ---------------------------------------------------------------

type FolderMode = "menu" | "rename" | "move" | "delete" | "new-folder" | Makeable;

/** What a folder holds, in words, for the question before it is deleted. */
function contentsInWords(folders: number, items: number): string {
  const parts = [
    items > 0 ? `${items} ${items === 1 ? "file" : "files"}` : null,
    folders > 0 ? `${folders} ${folders === 1 ? "folder" : "folders"}` : null,
  ].filter(Boolean);
  return parts.join(" and ");
}

/**
 * The "⋯" on a folder's row, also opened by right-clicking it: make a
 * spreadsheet or folder inside it, rename it, move it, or delete it.
 * `onOpen` is called when something is made inside, so the folder unfolds to
 * show it.
 */
export function FolderMenu({
  groupId,
  folder,
  contextAt = null,
  onContextClose,
  onOpen,
  size = "row",
}: {
  groupId: string;
  folder: FolderSummary;
  contextAt?: { top: number; left: number } | null;
  onContextClose?: () => void;
  onOpen?: () => void;
  size?: "row" | "header";
}) {
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  const [mode, setMode] = useState<FolderMode>("menu");
  const [name, setName] = useState("");
  const opener = useRef<HTMLButtonElement>(null);
  const { folders, items } = useWorkspaceFiles(groupId);
  const where = at ?? contextAt;
  const close = (refocus: boolean) => {
    setAt(null);
    onContextClose?.();
    setMode("menu");
    if (refocus) opener.current?.focus();
  };
  const begin = (next: FolderMode) => {
    setName(next === "rename" ? folder.name : "");
    setMode(next);
  };
  const innerFolders = foldersIn(folders, folder.id).length;
  const innerItems = itemsIn(items, folder.id).length;
  const parent = trailTo(folders, folder.parentId).at(-1);
  return (
    <>
      <button
        ref={opener}
        aria-label={`More for the folder ${folder.name}`}
        title="More"
        aria-haspopup="menu"
        aria-expanded={where !== null}
        className={`flex items-center justify-center rounded-md text-ink-3 hover:bg-hover hover:text-ink ${
          size === "header" ? "size-8 max-sm:size-11" : "size-6 max-sm:size-9"
        }`}
        onClick={() => {
          if (where) return close(false);
          setMode("menu");
          setAt(anchorBelow(opener.current, 240));
        }}
      >
        <MoreHorizontal size={size === "header" ? 16 : 15} aria-hidden />
      </button>
      {where && (
        <FloatingMenu at={where} width={240} label={`More for the folder ${folder.name}`} onClose={close} opener={opener}>
          {mode === "menu" && (
            <>
              <MenuItem icon={<Sheet size={14} className={MAKE_TONE.spreadsheet} />} onSelect={() => begin("spreadsheet")}>
                New spreadsheet here
              </MenuItem>
              <MenuItem icon={<FolderPlus size={14} className={FOLDER_TONE} />} onSelect={() => begin("new-folder")}>
                New folder inside
              </MenuItem>
              <MenuSeparator />
              <MenuItem icon={<Pencil size={14} />} onSelect={() => begin("rename")}>
                Rename
              </MenuItem>
              <MenuItem icon={<FolderInput size={14} />} onSelect={() => setMode("move")}>
                Move to…
              </MenuItem>
              <MenuSeparator />
              <MenuItem danger icon={<Trash2 size={14} />} onSelect={() => setMode("delete")}>
                Delete folder…
              </MenuItem>
            </>
          )}
          {mode === "spreadsheet" && (
            <NameForm
              id={`new-${mode}-${folder.id}`}
              label={`Name the ${mode}`}
              action={`Make ${mode}`}
              maxLength={120}
              name={name}
              setName={setName}
              onCancel={() => close(true)}
              onSave={() => {
                close(false);
                onOpen?.();
                void store.createItem(groupId, mode, name.trim(), folder.id);
              }}
            >
            </NameForm>
          )}
          {mode === "new-folder" && (
            <NameForm
              id={`new-folder-${folder.id}`}
              label="Name the folder"
              action="Make folder"
              maxLength={120}
              name={name}
              setName={setName}
              onCancel={() => close(true)}
              onSave={() => {
                close(true);
                onOpen?.();
                void store.createFolder(groupId, name.trim(), folder.id);
              }}
            />
          )}
          {mode === "rename" && (
            <NameForm
              id={`rename-folder-${folder.id}`}
              maxLength={120}
              name={name}
              setName={setName}
              onCancel={() => close(true)}
              onSave={() => {
                if (name.trim() !== folder.name) void store.renameFolder(folder.id, name.trim());
                close(true);
              }}
            />
          )}
          {mode === "move" && (
            <MoveChoices
              targets={moveTargets(folders, { folderId: folder.id })}
              current={folder.parentId}
              onBack={() => setMode("menu")}
              onPick={(parentId) => {
                close(true);
                if (parentId !== null) setFolderOpen(parentId, true);
                void store.moveFolder(folder.id, parentId);
              }}
            />
          )}
          {mode === "delete" && (
            <div className="space-y-2 p-2 text-[13px]">
              <p>
                Delete the folder “{folder.name}”?{" "}
                {innerFolders + innerItems === 0
                  ? "It is empty."
                  : `Nothing in it is deleted: its ${contentsInWords(innerFolders, innerItems)} move up to ${
                      parent ? `“${parent.name}”` : "the top of the workspace"
                    }.`}
              </p>
              <div className="flex justify-end gap-1.5">
                <Button variant="quiet" dense onClick={() => close(true)}>
                  Cancel
                </Button>
                <Button
                  variant="danger"
                  dense
                  onClick={() => {
                    close(false);
                    void store.removeFolder(folder.id);
                  }}
                >
                  Delete folder
                </Button>
              </div>
            </div>
          )}
        </FloatingMenu>
      )}
    </>
  );
}

// ---- The sidebar tree ----------------------------------------------------------

/** Each level of the tree sits this much further in. */
const STEP = 14;

/** A spreadsheet in the sidebar tree. `depth` is how many folders deep it sits. */
export function ItemRow({
  groupId,
  item,
  selected,
  depth = 0,
}: {
  groupId: string;
  item: WorkspaceItemSummary;
  selected: boolean;
  depth?: number;
}) {
  const context = useContextMenu(240);
  const Icon = iconFor(item);
  return (
    <li>
      <div
        onContextMenu={context.onContextMenu}
        className={`group/row flex h-8 pointer-coarse:h-11 items-center rounded-md pr-1.5 transition-colors ${rowTone(selected)}`}
        style={{ paddingLeft: 28 + depth * STEP }}
      >
        <button
          onClick={() => store.showItem(groupId, item.id)}
          aria-current={selected ? "page" : undefined}
          className="flex h-8 pointer-coarse:h-11 min-w-0 flex-1 items-center gap-2 pl-1 text-left text-[13px]"
        >
          <span className={`flex size-5 shrink-0 items-center justify-center ${toneFor(item)}`}>
            <Icon size={15} aria-hidden />
          </span>
          <span className="min-w-0 flex-1 truncate">{item.name}</span>
        </button>
        <span className="fade-in hidden group-focus-within/row:flex group-hover/row:flex">
          <ItemMenu groupId={groupId} item={item} contextAt={context.at} onContextClose={context.close} />
        </span>
      </div>
    </li>
  );
}

/** A folder in the sidebar tree, which unfolds to show what is inside it. */
function FolderRow({
  groupId,
  folder,
  folders,
  items,
  depth,
  selectedItemId,
}: {
  groupId: string;
  folder: FolderSummary;
  folders: FolderSummary[];
  items: WorkspaceItemSummary[];
  depth: number;
  selectedItemId: string | null;
}) {
  const context = useContextMenu(240);
  const open = useOpenFolders().has(folder.id);
  const empty = foldersIn(folders, folder.id).length === 0 && itemsIn(items, folder.id).length === 0;
  const Icon = open ? FolderOpen : Folder;
  return (
    <li>
      <div
        onContextMenu={context.onContextMenu}
        className={`group/row flex h-8 pointer-coarse:h-11 items-center rounded-md pr-1.5 transition-colors ${rowTone(false)}`}
        style={{ paddingLeft: 8 + depth * STEP }}
      >
        <button
          aria-expanded={open}
          onClick={() => setFolderOpen(folder.id, !open)}
          className="flex h-8 pointer-coarse:h-11 min-w-0 flex-1 items-center gap-0 text-left text-[13px]"
          title={folder.path}
        >
          <span className="flex size-5 shrink-0 items-center justify-center text-ink-3">
            <ChevronRight size={13} aria-hidden className={`transition-transform duration-150 ${open ? "rotate-90" : ""}`} />
          </span>
          <span className={`flex size-5 shrink-0 items-center justify-center pl-1 ${FOLDER_TONE}`}>
            <Icon size={15} aria-hidden />
          </span>
          <span className="ml-2 min-w-0 flex-1 truncate">{folder.name}</span>
          <span className="sr-only">, folder</span>
        </button>
        <span className="fade-in hidden group-focus-within/row:flex group-hover/row:flex">
          <FolderMenu
            groupId={groupId}
            folder={folder}
            contextAt={context.at}
            onContextClose={context.close}
            onOpen={() => setFolderOpen(folder.id, true)}
          />
        </span>
      </div>
      {open && (
        <ul className="unfold space-y-0.5 pt-0.5">
          <FolderTree
            groupId={groupId}
            folders={folders}
            items={items}
            parentId={folder.id}
            depth={depth + 1}
            selectedItemId={selectedItemId}
          />
          {empty && (
            <li className="py-1 text-[12px] text-ink-3" style={{ paddingLeft: 36 + (depth + 1) * STEP }}>
              Empty
            </li>
          )}
        </ul>
      )}
    </li>
  );
}

/**
 * The folders and files at one level of a workspace's tree in the
 * sidebar: folders first, by name, then spreadsheets. At the
 * top level, give `parentId` null.
 */
export function FolderTree({
  groupId,
  folders,
  items,
  parentId = null,
  depth = 0,
  selectedItemId,
}: {
  groupId: string;
  folders: FolderSummary[];
  items: WorkspaceItemSummary[];
  parentId?: string | null;
  depth?: number;
  selectedItemId: string | null;
}) {
  // When a file is opened, the folders around it unfold once so it can be
  // seen in the tree. They can still be folded again afterwards.
  const openedIn = parentId === null ? (items.find((item) => item.id === selectedItemId)?.folderId ?? null) : null;
  useEffect(() => {
    for (const folder of trailTo(folders, openedIn)) setFolderOpen(folder.id, true);
    // Only a newly opened file unfolds its folders, not every change to the list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedItemId, openedIn]);
  return (
    <>
      {foldersIn(folders, parentId).map((folder) => (
        <FolderRow
          key={folder.id}
          groupId={groupId}
          folder={folder}
          folders={folders}
          items={items}
          depth={depth}
          selectedItemId={selectedItemId}
        />
      ))}
      {itemsIn(items, parentId).map((item) => (
        <ItemRow key={item.id} groupId={groupId} item={item} selected={item.id === selectedItemId} depth={depth} />
      ))}
    </>
  );
}

export { setFolderOpen };
