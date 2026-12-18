import type { GroupView, WorkspaceItemSummary } from "@catervas/daemon";
import { Clock, Folder, Pin as PinIcon, Plus, Search, Sheet } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Panel, PanelEmpty } from "./Dashboard";
import { previewOf, type FilePreview } from "./filePreview";
import { ItemMenu } from "./Folders";
import { FOLDER_TONE, iconFor, MAKE_ICON, MAKE_TONE, toneFor } from "./itemIcon";
import { ago } from "./overview";
import { ListSwitch, PAGE_LISTS, PinToggle } from "./PagesDashboard";
import { filesDashboard, type DashboardPage } from "./pagesDashboard";
import { isPinned, usePins } from "./pins";
import { setFilesList, useFilesList, type PagesList } from "./placeLists";
import { store, useCatervas } from "./store";
import { Button, FIELD } from "./ui";
import { foldersOf, itemLabel, MAKE_PLACEHOLDER } from "./workspaceItems";

/** What the New form can make here: a spreadsheet, or a folder to hold spreadsheets. */
type FileMakeable = "spreadsheet" | "folder";

const MAKE_CHOICES: { id: FileMakeable; label: string }[] = [
  { id: "spreadsheet", label: "Spreadsheet" },
  { id: "folder", label: "Folder" },
];

/** The heading of each list the Sheets column can choose. */
export const FILES_LIST_TITLES: Record<PagesList, string> = {
  all: "All sheets",
  mine: "Changed last by you",
  pinned: "Pinned",
  recent: "Changed this week",
};

/** What an empty list of the column says. */
const EMPTY_LIST: Record<PagesList, string> = {
  all: "Nothing matches that.",
  mine: "You have not changed any of these last; they were last changed by agents or other people.",
  pinned: "Nothing is pinned yet. Choose the pin on a card to keep it here and on the workspace's Home.",
  recent: "Nothing changed in the last seven days.",
};

/** Previews already made, by file id, with the time of the change they were made from. */
const previews = new Map<string, { at: number; preview: FilePreview }>();
const previewListeners = new Set<() => void>();
const previewsAsked = new Set<string>();

/**
 * What each of these files looks like from outside, read once and again only after the file changes. While a
 * preview loads, or when reading fails, its card shows the file's symbol instead.
 */
function usePreviews(files: WorkspaceItemSummary[]): Map<string, FilePreview> {
  const [, setTick] = useState(0);
  useEffect(() => {
    const listener = () => setTick((tick) => tick + 1);
    previewListeners.add(listener);
    return () => {
      previewListeners.delete(listener);
    };
  }, []);
  const wanted = files.filter((file) => (previews.get(file.id)?.at ?? -1) < file.updatedAt).map((file) => `${file.id}@${file.updatedAt}`);
  const key = wanted.join(",");
  useEffect(() => {
    for (const each of key === "" ? [] : key.split(",")) {
      if (previewsAsked.has(each)) continue;
      previewsAsked.add(each);
      const [id, at] = each.split("@");
      store
        .loadItem(id!)
        .then((item) => {
          previews.set(id!, { at: Number(at), preview: previewOf(item.content) });
          for (const listener of previewListeners) listener();
        })
        .catch(() => undefined);
    }
  }, [key]);
  return new Map(files.flatMap((file) => {
    const made = previews.get(file.id);
    return made ? [[file.id, made.preview] as const] : [];
  }));
}

/**
 * The Sheets place: every spreadsheet of the workspace on one screen, laid out as the Pages place is (the owner's wish
 * of 25 November): the pinned ones, the ones changed most recently, and all of them, newest change first, with a
 * search. Folders are in the column beside it. Slides and creatives left Catervas on 13 December 2026.
 */
export function FilesDashboard({ group, items }: { group: GroupView; items: WorkspaceItemSummary[] }) {
  const { agents, me } = useCatervas();
  const pins = usePins(group.id);
  const [query, setQuery] = useState("");
  const [making, setMaking] = useState<FileMakeable | null>(null);
  const [name, setName] = useState("");
  const agentNames = useMemo(() => new Map(agents.map((agent) => [agent.id, agent.name])), [agents]);
  const folders = foldersOf(group);
  const folderPaths = useMemo(() => new Map(folders.map((folder) => [folder.id, folder.path])), [folders]);
  const list = useFilesList();
  const now = Date.now();
  const view = filesDashboard(items, { pins, agentNames, myPersonId: me?.personId ?? null, folderPaths, query, list, now });
  const asCards = list !== "all";
  const carded = asCards ? view.all.slice(0, 60) : [...view.pinned, ...view.recent];
  const looks = usePreviews(carded.map((entry) => entry.page));

  const newButton = (
    <Button variant="primary" icon={<Plus size={14} aria-hidden />} onClick={() => setMaking(making ?? "spreadsheet")}>
      New
    </Button>
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <ListSwitch lists={PAGE_LISTS} chosen={list} onChoose={setFilesList} label="Which spreadsheets" />
        <label className="relative flex min-w-[14rem] flex-1 items-center">
          <Search size={14} aria-hidden className="pointer-events-none absolute left-2.5 text-ink-3" />
          <span className="sr-only">Search the spreadsheets of {group.name}</span>
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={`Search ${view.total} ${view.total === 1 ? "sheet" : "sheets"}`}
            className={`${FIELD} w-full pl-8`}
          />
        </label>
        {newButton}
      </div>

      {making && (
        <form
          className="panel pop-in flex flex-wrap items-center gap-2 p-3"
          onSubmit={async (event) => {
            event.preventDefault();
            if (name.trim() === "") return;
            const made =
              making === "folder"
                ? (await store.createFolder(group.id, name.trim(), null)) !== null
                : await store.createItem(group.id, making, name.trim(), null);
            if (made) {
              setMaking(null);
              setName("");
            }
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") setMaking(null);
          }}
        >
          <div role="radiogroup" aria-label="What to make" className="flex items-center gap-1 rounded-lg border border-line p-0.5">
            {MAKE_CHOICES.map((each) => {
              const Icon = each.id === "folder" ? Folder : MAKE_ICON[each.id];
              return (
                <button
                  key={each.id}
                  type="button"
                  role="radio"
                  aria-checked={making === each.id}
                  onClick={() => setMaking(each.id)}
                  className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[12px] transition-colors pointer-coarse:min-h-11 ${
                    making === each.id ? "bg-active font-medium text-ink" : "text-ink-2 hover:bg-hover hover:text-ink"
                  }`}
                >
                  <Icon size={13} aria-hidden className={each.id === "folder" ? FOLDER_TONE : MAKE_TONE[each.id]} />
                  {each.label}
                </button>
              );
            })}
          </div>
          <label className="flex min-w-[14rem] flex-1 items-center gap-2 text-[13px]">
            <span className="sr-only">Name of the new {making}</span>
            <input
              autoFocus
              value={name}
              maxLength={120}
              autoComplete="off"
              placeholder={MAKE_PLACEHOLDER[making]}
              onChange={(event) => setName(event.target.value)}
              className={`${FIELD} flex-1`}
            />
          </label>
          <Button variant="primary" type="submit" disabled={name.trim() === ""}>
            Make it
          </Button>
          <Button variant="quiet" onClick={() => setMaking(null)}>
            Cancel
          </Button>
        </form>
      )}

      {view.total === 0 ? (
        <Panel title="Sheets" icon={<Sheet size={14} aria-hidden className={MAKE_TONE.spreadsheet} />} count={0}>
          <PanelEmpty action={newButton}>
            {group.name} has no spreadsheets yet. A spreadsheet keeps tables of records. Agents in the workspace can make them too.
          </PanelEmpty>
        </Panel>
      ) : (
        <>
          {asCards && (
            <section aria-labelledby="files-list" className="space-y-2">
              <h2 id="files-list" className="flex items-center gap-2 text-[13px] font-semibold">
                {FILES_LIST_TITLES[list]}
                <span className="tabular font-normal text-ink-3">{view.all.length}</span>
                <button onClick={() => setFilesList("all")} className="ml-auto text-[12px] font-normal text-ink-2 underline-offset-2 hover:text-ink hover:underline">
                  Show all
                </button>
              </h2>
              {view.all.length === 0 ? (
                <p className="panel px-4 py-4 text-[13px] text-ink-2">{EMPTY_LIST[list]}</p>
              ) : (
                <ul className="grid grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-3">
                  {view.all.slice(0, 60).map((entry) => (
                    <FileCard key={entry.page.id} entry={entry} groupId={group.id} pinned={isPinned(pins, entry.page.id)} now={now} preview={looks.get(entry.page.id)} />
                  ))}
                </ul>
              )}
            </section>
          )}
          {!asCards && view.pinned.length > 0 && (
            <section aria-labelledby="files-pinned" className="space-y-2">
              <h2 id="files-pinned" className="flex items-center gap-1.5 text-[13px] font-semibold">
                <PinIcon size={14} aria-hidden className="text-ink-3" />
                Pinned
              </h2>
              <ul className="grid grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-3">
                {view.pinned.map((entry) => (
                  <FileCard key={entry.page.id} entry={entry} groupId={group.id} pinned now={now} preview={looks.get(entry.page.id)} />
                ))}
              </ul>
            </section>
          )}
          {!asCards && view.recent.length > 0 && (
            <section aria-labelledby="files-recent" className="space-y-2">
              <h2 id="files-recent" className="flex items-center gap-1.5 text-[13px] font-semibold">
                <Clock size={14} aria-hidden className="text-ink-3" />
                Changed recently
              </h2>
              <ul className="grid grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-3">
                {view.recent.map((entry) => (
                  <FileCard key={entry.page.id} entry={entry} groupId={group.id} pinned={isPinned(pins, entry.page.id)} now={now} preview={looks.get(entry.page.id)} />
                ))}
              </ul>
            </section>
          )}
          {!asCards && (
            <Panel
              title={query.trim() !== "" ? "Found" : "All sheets"}
              icon={<Sheet size={14} aria-hidden className={MAKE_TONE.spreadsheet} />}
              count={view.all.length}
            >
              {view.all.length === 0 ? (
                <p className="px-4 py-4 text-[13px] text-ink-2">Nothing matches that.</p>
              ) : (
                <ul>
                  {view.all.map((entry) => (
                    <FileRow key={entry.page.id} entry={entry} groupId={group.id} pinned={isPinned(pins, entry.page.id)} now={now} />
                  ))}
                </ul>
              )}
            </Panel>
          )}
        </>
      )}
    </div>
  );
}

/**
 * A spreadsheet as a see-through card, like a page's card: what it looks like from outside (the top left of the
 * spreadsheet), its name, its kind and folder, and who changed it last and when.
 */
function FileCard({ entry, groupId, pinned, now, preview }: { entry: DashboardPage; groupId: string; pinned: boolean; now: number; preview?: FilePreview }) {
  const { page: item } = entry;
  return (
    <li className="group/card relative flex min-h-[13rem] flex-col rounded-xl border border-line bg-panel/60 backdrop-blur-sm transition-colors hover:border-line-mid hover:bg-panel">
      <button onClick={() => store.showItem(groupId, item.id)} className="flex flex-1 flex-col items-start gap-2 p-3 text-left">
        <FileLook item={item} preview={preview} />
        <span className="line-clamp-2 pr-6 text-[14px] font-medium text-ink">{item.name}</span>
        <span className="truncate text-[12px] text-ink-3">
          {itemLabel(item)}
          {entry.folder ? ` in ${entry.folder}` : ""}
        </span>
        <span className="mt-auto text-[12px] text-ink-3">
          {entry.changedBy} · {ago(item.updatedAt, now)}
        </span>
      </button>
      <span className={`absolute top-2 right-2 ${pinned ? "" : "opacity-0 group-hover/card:opacity-100 group-focus-within/card:opacity-100 [@media(hover:none)]:opacity-100"}`}>
        <PinToggle groupId={groupId} page={item} pinned={pinned} />
      </span>
    </li>
  );
}

/** The box at the top of a card that shows what a file looks like, or its symbol while that loads. */
function FileLook({ item, preview }: { item: WorkspaceItemSummary; preview?: FilePreview }) {
  const Icon = iconFor(item);
  const frame = "h-28 w-full overflow-hidden rounded-lg border border-line bg-hover";
  if (preview?.kind === "sheet" && preview.columns.length > 0) return <SheetLook preview={preview} className={frame} />;
  return (
    <span aria-hidden className={`flex items-center justify-center ${frame} ${toneFor(item)}`}>
      <Icon size={26} />
    </span>
  );
}

/** The top left of a spreadsheet's first table: its field names, then the first records, as a small grid. */
function SheetLook({ preview, className }: { preview: Extract<FilePreview, { kind: "sheet" }>; className: string }) {
  return (
    <span aria-hidden className={`block bg-panel ${className}`}>
      <table className="w-full table-fixed border-collapse text-[10px] leading-[1.2]">
        <thead>
          <tr>
            {preview.columns.map((name, index) => (
              <th key={index} className="truncate border-r border-b border-line bg-hover px-1.5 py-[5px] text-left font-medium text-ink-2 last:border-r-0">
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {preview.rows.map((row, rowIndex) => (
            <tr key={rowIndex}>
              {row.map((cell, index) => (
                <td key={index} className="truncate border-r border-b border-line px-1.5 py-[5px] text-ink-2 last:border-r-0">
                  {cell === "" ? "\u00a0" : cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </span>
  );
}

/** A spreadsheet as a row of the full list, with its pin and its menu (rename, move, delete). */
function FileRow({ entry, groupId, pinned, now }: { entry: DashboardPage; groupId: string; pinned: boolean; now: number }) {
  const { page: item } = entry;
  const Icon = iconFor(item);
  return (
    <li className="group/row flex items-center gap-3 border-b border-line px-4 py-2 last:border-b-0 hover:bg-hover">
      <button onClick={() => store.showItem(groupId, item.id)} className="flex min-w-0 flex-1 items-center gap-3 text-left pointer-coarse:min-h-11">
        <Icon size={16} aria-hidden className={`shrink-0 ${toneFor(item)}`} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-medium text-ink">{item.name}</span>
          <span className="block truncate text-[12px] text-ink-3">
            {itemLabel(item)}
            {entry.folder ? ` in ${entry.folder}` : ""}
          </span>
        </span>
        <span className="shrink-0 text-[12px] text-ink-3 max-sm:hidden">{entry.changedBy}</span>
        <span className="w-20 shrink-0 text-right text-[12px] text-ink-3 tabular">{ago(item.updatedAt, now)}</span>
      </button>
      <span className={`flex items-center ${pinned ? "" : "opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100 [@media(hover:none)]:opacity-100"}`}>
        <PinToggle groupId={groupId} page={item} pinned={pinned} />
        <ItemMenu groupId={groupId} item={item} />
      </span>
    </li>
  );
}
