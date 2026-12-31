import { ownFetch } from "./pageKey";
import type { GroupView, WorkspaceItemSummary } from "@catervas/daemon";
import { ChevronDown, Clock, Layers, Pin as PinIcon, PinOff, Plus, Search, Sparkles, Trash2 } from "lucide-react";
import { memo, startTransition, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Panel, PanelEmpty } from "./Dashboard";
import { makeDesignSystem, useDesignLibrary } from "./DesignSystemLibrary";
import type { DesignSystemSummary } from "./designSystemApi";
import { chatAgentsIn } from "./goal";
import { ItemMenu, ROW_MENU_SIZE } from "./ItemMenu";
import { anchorBelow, FloatingMenu, MenuItem, MenuSeparator, newChatWith } from "./Menu";
import { ago } from "./overview";
import { itemLabel } from "./workspaceItems";
import { PageMark } from "./PageMark";
import { artifactsDashboard, type DashboardPage } from "./pagesDashboardLogic";
import { useWholePage, watchNear, type WhenNear } from "./nearScreen";
import { isPinned, usePins } from "./pins";
import { deletedRoots } from "./pageVersions";
import { pageExcerpt, setArtifactKind, useArtifactKind, type ArtifactKindChoice } from "./placeLists";
import { DesignSystemSymbol, PagesSymbol } from "./placeSymbols";
import { store, useCatervas } from "./store";
import { Button, FIELD, ICON_BUTTON_SIZE } from "./ui";

/*
 * The Artifacts place (owner's decision of 18 December 2026, plan "Artifacts"; the approved mockup "Proposal:
 * Artifacts place" in the design system "Catervas dashboard"). It took the place of the Pages place, which this file
 * held, and of the Design System's library of design systems. Every page, sheet and design system of the
 * workspace is on one screen: chips that choose a kind, a field that finds one by name or path, the pinned ones, the
 * ones changed most recently, and all of them, newest change first. Since 20 December 2026 (owner) this place is the
 * only way to open an artifact: the sidebar no longer shows a tree of them, so the Deleted list and each artifact's
 * "⋯" menu (rename, new page inside, move, delete) are here.
 */

/** First lines already read, by page id, with the time of the change they were read at. */
const excerpts = new Map<string, { at: number; text: string }>();
const excerptListeners = new Set<() => void>();
const asked = new Set<string>();

/**
 * The first lines of each of these pages, read once and again only after the page changes. A card shows them so
 * that a page can be told apart from outside; while they load, or when reading fails, the card shows none.
 */
function useExcerpts(pages: WorkspaceItemSummary[]): Map<string, string> {
  const [, setTick] = useState(0);
  useEffect(() => {
    const listener = () => setTick((tick) => tick + 1);
    excerptListeners.add(listener);
    return () => {
      excerptListeners.delete(listener);
    };
  }, []);
  const wanted = pages.filter((page) => page.kind === "page" && (excerpts.get(page.id)?.at ?? -1) < page.updatedAt).map((page) => `${page.id}@${page.updatedAt}`);
  const key = wanted.join(",");
  useEffect(() => {
    for (const each of key === "" ? [] : key.split(",")) {
      if (asked.has(each)) continue;
      asked.add(each);
      const [id, at] = each.split("@");
      store
        .loadItem(id!)
        .then((item) => {
          const markdown = (item.content as { markdown?: unknown }).markdown;
          excerpts.set(id!, { at: Number(at), text: typeof markdown === "string" ? pageExcerpt(markdown, 220, item.name) : "" });
          for (const listener of excerptListeners) listener();
        })
        .catch(() => undefined);
    }
  }, [key]);
  return new Map(pages.map((page) => [page.id, excerpts.get(page.id)?.text ?? ""]));
}

/** The artifacts an artifact sits inside, such as "Plan / Design", or nothing for one at the top level. */
function insideWords(page: WorkspaceItemSummary): string | null {
  const parts = (page.path ?? page.name).split("/");
  return parts.length > 1 ? parts.slice(0, -1).join(" / ") : null;
}

/**
 * What the Artifacts place calls a page, as the approved mockup "Proposal: Artifacts place" names the kind (owner, 18
 * December 2026). Everywhere else the dashboard says "page" (connected pages, stage 5); test/pageWords.test.ts allows
 * these words only here.
 */
const DOCUMENT_WORDS = { one: "Document", many: "Documents" };

/** What an artifact is, in the words of the Artifacts place: a document, sheet or design system. */
function kindWord(page: Pick<WorkspaceItemSummary, "kind">): string {
  return page.kind === "page" ? DOCUMENT_WORDS.one : itemLabel(page);
}

/** The chips of the place, in the order of the mockup. */
const CHIPS: { id: ArtifactKindChoice; label: string }[] = [
  { id: "all", label: "All" },
  { id: "page", label: DOCUMENT_WORDS.many },
  { id: "sheet", label: "Sheets" },
  { id: "whiteboard", label: "Whiteboards" },
  { id: "design_system", label: "Design systems" },
];

/**
 * The primary button of the place's header, "New artifact", with its menu: a document (a page), a design system, and
 * asking an agent to make one in a new chat. A new page or design system opens straight away, named "Untitled" or
 * "Design system", for the person to fill.
 */
export function NewArtifactButton({ group }: { group: GroupView }) {
  const { agents } = useCatervas();
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const agent = chatAgentsIn(group.id, agents)[0];
  const close = (refocus: boolean) => {
    setAt(null);
    if (refocus) opener.current?.focus();
  };
  const run = (action: () => Promise<unknown> | void) => {
    close(false);
    setBusy(true);
    void Promise.resolve(action()).finally(() => setBusy(false));
  };
  return (
    <>
      <Button
        ref={opener}
        variant="primary"
        dense
        icon={<Plus size={14} aria-hidden />}
        aria-haspopup="menu"
        aria-expanded={at !== null}
        disabled={busy}
        aria-busy={busy}
        onClick={() => (at ? close(false) : setAt(anchorBelow(opener.current, 300)))}
      >
        New artifact
        <ChevronDown size={14} aria-hidden className="-mr-0.5" />
      </Button>
      {at && (
        <FloatingMenu at={at} width={300} label="New artifact" onClose={close} opener={opener}>
          <MenuItem icon={<PagesSymbol size={18} />} about="Words, headings, checklists and tables" onSelect={() => run(() => store.createItem(group.id, "page", "Untitled"))}>
            {DOCUMENT_WORDS.one}
          </MenuItem>
          <MenuItem icon={<PageMark page={{ kind: "sheet" }} size={18} />} about="Data in rows and columns" onSelect={() => run(() => store.createItem(group.id, "sheet", "Untitled"))}>
            Sheet
          </MenuItem>
          <MenuItem icon={<PageMark page={{ kind: "whiteboard" }} size={18} />} about="Draw a system and trace its connections" onSelect={() => run(() => store.createItem(group.id, "whiteboard", "Untitled"))}>
            Whiteboard
          </MenuItem>
          <MenuItem
            icon={<DesignSystemSymbol size={18} />}
            about="Colours, type and parts of a product"
            onSelect={() =>
              run(async () => {
                try {
                  const made = await makeDesignSystem(group.id);
                  store.showDesignSystem(group.id, made.id);
                } catch (error) {
                  store.tell((error as Error).message);
                }
              })
            }
          >
            Design system
          </MenuItem>
          {agent && (
            <>
              <MenuSeparator />
              <MenuItem icon={<Sparkles size={16} />} about="Say what you need in a chat" onSelect={() => run(() => newChatWith(agent))}>
                Ask an agent to make one
              </MenuItem>
            </>
          )}
        </FloatingMenu>
      )}
    </>
  );
}

/** The Artifacts place of a workspace. */
export function PagesDashboard({ group, items }: { group: GroupView; items: WorkspaceItemSummary[] }) {
  const { agents } = useCatervas();
  const pins = usePins(group);
  const kind = useArtifactKind();
  const search = useRef<HTMLInputElement>(null);
  const whole = useWholePage();
  const [whenNear] = useState(() => watchNear(() => search.current?.closest("main") ?? null));
  const [previous] = useState(() => {
    const back = store.sheetReturn;
    return back?.groupId === group.id && back.kind === kind ? back : undefined;
  });
  const [query, setQuery] = useState(previous?.query ?? "");
  // The first rows show at once, and the others right after them. A return to a place far down needs them all at once.
  const [every, setEvery] = useState(previous !== undefined);
  useEffect(() => startTransition(() => setEvery(true)), []);
  useLayoutEffect(() => {
    store.sheetReturn = undefined;
    const main = search.current?.closest("main");
    if (main && previous) main.scrollTop = previous.top;
  }, [previous]);
  useLayoutEffect(() => {
    const field = search.current;
    const main = field?.closest("main");
    return () => {
      const { page, selectedItem, groups } = store.snapshot();
      if (!field || !main || page !== "item" || selectedItem?.groupId !== group.id) return;
      const workspace = groups.find((entry) => entry.id === group.id);
      if (workspace?.items?.some((entry) => entry.id === selectedItem.itemId && (entry.kind === "sheet" || entry.kind === "whiteboard"))) {
        store.sheetReturn = { groupId: group.id, itemId: selectedItem.itemId, kind, query: field.value, top: main.scrollTop };
      }
    };
  }, [group.id, kind]);
  const library = useDesignLibrary(group.id);
  const systems = useMemo(() => new Map((library?.systems ?? []).map((system) => [system.id, system])), [library]);
  const agentNames = useMemo(() => new Map(agents.map((agent) => [agent.id, agent.name])), [agents]);
  const now = Date.now();
  const view = artifactsDashboard(items, { pins, agentNames, query, kind });
  const lines = useExcerpts([...view.pinned, ...view.recent].map((entry) => entry.page));
  const insideCount = (id: string) => items.filter((item) => item.parentId === id).length;
  const listTitle = kind === "all" ? "All artifacts" : `All ${CHIPS.find((chip) => chip.id === kind)!.label.toLowerCase()}`;
  const emptyKind = kind === "all" ? "artifact" : kindWord({ kind }).toLowerCase();
  const deleted = deletedRoots(group.deletedPages ?? []);
  const card = (entry: DashboardPage, pinned: boolean) => (
    <ArtifactCard
      key={entry.page.id}
      entry={entry}
      groupId={group.id}
      pinned={pinned}
      now={now}
      lines={lines.get(entry.page.id) ?? ""}
      system={systems.get(entry.page.id)}
      inside={insideCount(entry.page.id)}
    />
  );

  return (
    <div className="mx-auto w-full max-w-[1120px] space-y-5 md:pt-4">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-[26px] leading-tight font-semibold tracking-[-0.02em]">Artifacts</h2>
          <p className="mt-1 text-[14px] text-ink-3">Everything that people and agents make in {group.name}, in one place.</p>
        </div>
        {(items.length > 0 || deleted.rows.length > 0) && (
          // The Deleted list, where a deleted page or design system waits to be brought back. Until 20 December 2026
          // it was the last row of the sidebar's tree of artifacts.
          <Button variant="quiet" dense icon={<Trash2 size={14} aria-hidden />} onClick={() => store.showDeleted(group.id)}>
            <span className={deleted.anyNew ? "font-semibold text-ink" : ""}>Deleted</span>
            {deleted.rows.length > 0 && <span className="tabular text-[12px] text-ink-3">{deleted.rows.length}</span>}
          </Button>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div role="radiogroup" aria-label="Which kind" className="flex flex-wrap gap-1.5">
          {CHIPS.map((chip) => (
            <button
              key={chip.id}
              type="button"
              role="radio"
              aria-checked={kind === chip.id}
              onClick={() => setArtifactKind(chip.id)}
              className={`inline-flex h-[30px] items-center gap-1.5 rounded-full pr-3 pl-2.5 text-[13px] transition-colors pointer-coarse:min-h-11 ${
                kind === chip.id ? "bg-primary text-primary-ink" : "bg-raised text-ink-2 ring-1 ring-line ring-inset hover:bg-hover hover:text-ink"
              }`}
            >
              {chip.id === "page" && <PagesSymbol size={14} />}
              {chip.id === "whiteboard" && <PageMark page={{ kind: "whiteboard" }} size={14} />}
              {chip.id === "sheet" && <PageMark page={{ kind: "sheet" }} size={14} />}
              {chip.id === "design_system" && <DesignSystemSymbol size={14} />}
              {chip.label}
              <span className={`tabular font-medium ${kind === chip.id ? "opacity-70" : "text-ink-3"}`}>{view.counts[chip.id]}</span>
            </button>
          ))}
        </div>
        <label className="relative ml-auto flex w-full items-center sm:w-[220px]">
          <Search size={14} aria-hidden className="pointer-events-none absolute left-2.5 text-ink-3" />
          <span className="sr-only">Find an artifact of {group.name} by its name or where it is</span>
          <input ref={search} type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Find an artifact" className={`${FIELD} w-full pl-8`} />
        </label>
      </div>

      {view.total === 0 ? (
        <Panel title="Artifacts" icon={<Layers size={14} aria-hidden />} count={0}>
          <PanelEmpty action={<NewArtifactButton group={group} />}>
            {group.name} has nothing made yet. A page holds writing, such as notes, a plan or a report. A sheet holds data in rows and columns. A whiteboard shows how parts of a system connect.
            A design system holds the colours, type and parts of a product. Agents in the workspace can make them too.
          </PanelEmpty>
        </Panel>
      ) : (
        <>
          {view.pinned.length > 0 && (
            <section aria-labelledby="artifacts-pinned" className="space-y-2.5">
              <h3 id="artifacts-pinned" className="flex items-center gap-1.5 text-[12px] font-semibold text-ink-3">
                <PinIcon size={13} aria-hidden />
                Pinned
              </h3>
              <ul className="grid grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-3.5">{view.pinned.map((entry) => card(entry, true))}</ul>
            </section>
          )}
          {view.recent.length > 0 && (
            <section aria-labelledby="artifacts-recent" className="space-y-2.5">
              <h3 id="artifacts-recent" className="flex items-center gap-1.5 text-[12px] font-semibold text-ink-3">
                <Clock size={13} aria-hidden />
                Recent
              </h3>
              <ul className="grid grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-3.5">{view.recent.map((entry) => card(entry, isPinned(pins, entry.page.id)))}</ul>
            </section>
          )}
          <Panel title={query.trim() !== "" ? "Artifacts found" : listTitle} icon={<Layers size={14} aria-hidden />} count={view.all.length}>
            {view.all.length === 0 ? (
              <p className="px-4 py-4 text-[13px] text-ink-2">{query.trim() !== "" ? "No artifact matches that." : `No ${emptyKind} yet.`}</p>
            ) : (
              <ul>
                {(every || whole ? view.all : view.all.slice(0, FIRST_ROWS)).map(({ page, changedBy }, at) => (
                  <ArtifactRow
                    key={page.id}
                    page={page}
                    changedBy={changedBy}
                    when={ago(page.updatedAt, now)}
                    groupId={group.id}
                    pinned={isPinned(pins, page.id)}
                    drawn={whole || at < FIRST_ROWS || isPinned(pins, page.id)}
                    whenNear={whenNear}
                  />
                ))}
              </ul>
            )}
          </Panel>
        </>
      )}
    </div>
  );
}

/** Pin an artifact to the workspace's Home and to the top of the Artifacts place, or take the pin away. */
export function PinToggle({ groupId, page, pinned }: { groupId: string; page: WorkspaceItemSummary; pinned: boolean }) {
  return (
    <Button
      variant="quiet"
      iconOnly
      dense
      aria-pressed={pinned}
      aria-label={pinned ? `Unpin ${page.name}` : `Pin ${page.name}`}
      title={pinned ? "Unpin" : "Pin to the top and to Home"}
      onClick={(event) => {
        event.stopPropagation();
        void store.setPinned(groupId, page.id, !pinned);
      }}
    >
      {pinned ? <PinOff size={14} aria-hidden /> : <PinIcon size={14} aria-hidden />}
    </Button>
  );
}

/** "Document · 3 inside · Cato · 2 h ago": the kind, how many are inside it, who changed it last and when. */
function metaWords(entry: DashboardPage, inside: number, now: number): string {
  return [kindWord(entry.page), inside > 0 ? `${inside} inside` : null, entry.changedBy || null, ago(entry.page.updatedAt, now)].filter(Boolean).join(" · ");
}

/**
 * The small picture at the top of a card: for a page its first lines on a sheet, fading out at the foot, and for
 * a design system its first five colours and "Aa" in its first font, with the names of its fonts.
 */
function Preview({ page, lines, system }: { page: WorkspaceItemSummary; lines: string; system?: DesignSystemSummary }) {
  if (page.kind === "whiteboard") return <BoardPreview id={page.id} version={page.version} />;
  if (page.kind === "sheet") {
    return (
      <span aria-hidden className="absolute inset-x-[22px] top-3.5 bottom-0 overflow-hidden rounded-t-md bg-raised ring-1 ring-line">
        <span className="flex h-7 items-center bg-sunken px-2"><PageMark page={page} size={15} /></span>
        <span className="grid grid-cols-4 gap-px bg-line pt-px">
          {Array.from({ length: 20 }, (_, index) => <span key={index} className="h-5 bg-raised" />)}
        </span>
      </span>
    );
  }
  if (page.kind === "design_system") {
    const colours = (system?.colours ?? []).slice(0, 5);
    const fonts = system?.fonts ?? [];
    return (
      <span aria-hidden className="absolute inset-x-[18px] top-4 grid grid-cols-5 content-start gap-1.5">
        {colours.length > 0 ? (
          colours.map((colour, index) => <span key={`${colour}-${index}`} className="h-[30px] rounded-md ring-1 ring-line ring-inset" style={{ background: colour }} />)
        ) : (
          <span className="col-span-5 flex h-[30px] items-center">
            <DesignSystemSymbol size={28} className="opacity-60" />
          </span>
        )}
        <span className="col-span-5 mt-2 flex min-w-0 items-baseline gap-1.5">
          <span className="text-[22px] leading-none font-semibold tracking-[-0.02em] text-ink" style={fonts[0] ? { fontFamily: `"${fonts[0]}", ui-sans-serif, system-ui, sans-serif` } : undefined}>
            Aa
          </span>
          {fonts.length > 0 && <span className="min-w-0 truncate text-[11px] text-ink-3">{fonts.join(" · ")}</span>}
        </span>
      </span>
    );
  }
  return (
    <span aria-hidden className="absolute inset-x-[22px] top-3.5 bottom-0 overflow-hidden rounded-t-md bg-raised px-3.5 pt-3 ring-1 ring-line">
      {lines !== "" ? (
        <span className="line-clamp-5 text-[11px] leading-[1.45] text-ink-2 [mask-image:linear-gradient(to_bottom,black_45%,transparent)]">{lines}</span>
      ) : (
        <>
          <span className="mb-2.5 block h-[9px] w-[55%] rounded-full bg-ink-3/60" />
          {[92, 80, 86, 60].map((width) => (
            <span key={width} className="mb-[7px] block h-1.5 rounded-full bg-line-mid" style={{ width: `${width}%` }} />
          ))}
        </>
      )}
    </span>
  );
}

/**
 * An artifact as a card: a small picture of what it holds, its emoji or symbol and its name, and its kind, who changed
 * it last and when. A page changed since the person last looked has a blue dot.
 */
function ArtifactCard({
  entry,
  groupId,
  pinned,
  now,
  lines,
  system,
  inside,
}: {
  entry: DashboardPage;
  groupId: string;
  pinned: boolean;
  now: number;
  lines: string;
  system?: DesignSystemSummary;
  inside: number;
}) {
  const { page } = entry;
  const where = insideWords(page);
  return (
    <li className="group/card relative flex flex-col overflow-hidden rounded-xl bg-raised shadow-sm ring-1 ring-line transition-shadow hover:ring-line-strong">
      <button onClick={() => store.showItem(groupId, page.id)} title={where ? `In ${where}` : undefined} className="flex min-w-0 flex-1 flex-col text-left">
        <span className="relative block h-[118px] w-full overflow-hidden border-b border-line bg-sunken">
          <Preview page={page} lines={lines} system={system} />
        </span>
        <span className="flex min-w-0 flex-col gap-0.5 px-3 pt-2.5 pb-3">
          <span className="flex min-w-0 items-center gap-2 text-[13.5px] font-medium text-ink">
            <PageMark page={page} size={16} />
            <span className="min-w-0 truncate">{page.name}</span>
            {page.changed && <span aria-hidden className="ml-auto size-[7px] shrink-0 rounded-full bg-changed" />}
            {page.changed && <span className="sr-only">Changed since you last looked.</span>}
          </span>
          <span className="truncate text-[12px] text-ink-3">{metaWords(entry, inside, now)}</span>
        </span>
      </button>
      <span className={`absolute top-2 right-2 rounded-md bg-raised/90 ${pinned ? "" : "opacity-0 group-hover/card:opacity-100 group-focus-within/card:opacity-100 [@media(hover:none)]:opacity-100"}`}>
        <span className="flex items-center">
          <PinToggle groupId={groupId} page={page} pinned={pinned} />
          <ItemMenu groupId={groupId} item={page} />
        </span>
      </span>
    </li>
  );
}

/** How many rows have their buttons when the place opens: more than a tall screen holds. */
export const FIRST_ROWS = 40;

/**
 * An artifact as a row of the full list: its mark, name and path, its kind, who changed it last and when. A workspace
 * gathers hundreds of them, and the two buttons at the end cost more than the rest of a row. So a row far from the
 * screen has them only once the person comes near it. A row that got them keeps them, so that it keeps the focus.
 */
const ArtifactRow = memo(function ArtifactRow({
  page,
  changedBy,
  when,
  groupId,
  pinned,
  drawn,
  whenNear,
}: {
  page: WorkspaceItemSummary;
  changedBy: string;
  when: string;
  groupId: string;
  pinned: boolean;
  drawn: boolean;
  whenNear: WhenNear;
}) {
  const [whole, setWhole] = useState(drawn);
  if (drawn && !whole) setWhole(true);
  const row = useRef<HTMLLIElement>(null);
  useEffect(() => (whole || !row.current ? undefined : whenNear(row.current, () => setWhole(true))), [whole, whenNear]);
  const where = insideWords(page);
  return (
    <li ref={row} className="group/row flex items-center gap-3 border-b border-line px-4 py-2 last:border-b-0 hover:bg-hover">
      <button onClick={() => store.showItem(groupId, page.id)} className="flex min-w-0 flex-1 items-center gap-3 text-left pointer-coarse:min-h-11">
        <PageMark page={page} size={16} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-medium text-ink">{page.name}</span>
          {where && <span className="block truncate text-[12px] text-ink-3">In {where}</span>}
        </span>
        <span className="w-28 shrink-0 truncate text-[12px] text-ink-3 max-md:hidden">{kindWord(page)}</span>
        <span className="flex w-28 shrink-0 items-center gap-1.5 truncate text-[12px] text-ink-3 max-sm:hidden">
          {page.changed && <span aria-hidden className="size-1.5 rounded-full bg-changed" />}
          {changedBy}
        </span>
        <span className="w-20 shrink-0 text-right text-[12px] text-ink-3 tabular">{when}</span>
      </button>
      {/* A place of the same size waits for the two buttons, so that no row moves when they are drawn. */}
      <span className={`flex ${pinned ? "" : "opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100 [@media(hover:none)]:opacity-100"}`}>
        {whole ? <PinToggle groupId={groupId} page={page} pinned={pinned} /> : <span className={ICON_BUTTON_SIZE} />}
      </span>
      {whole ? <ItemMenu groupId={groupId} item={page} /> : <span className={ROW_MENU_SIZE} />}
    </li>
  );
});

function BoardPreview({ id, version }: { id: string; version?: number }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const abort = new AbortController();
    let src = "";
    setUrl("");
    void ownFetch(`/api/items/${id}/whiteboard/svg?revision=${version}`, { signal: abort.signal })
      .then(async (response) => {
        if (!response.ok) return;
        const blob = await response.blob();
        if (abort.signal.aborted) return;
        src = URL.createObjectURL(blob);
        setUrl(src);
      })
      .catch(() => {
        /* The card still opens if the preview fails. */
      });
    return () => {
      abort.abort();
      if (src) URL.revokeObjectURL(src);
    };
  }, [id, version]);
  return url ? (
    <img alt="" src={url} className="absolute inset-0 h-full w-full object-contain p-2 dark:invert" />
  ) : (
    <span className="absolute inset-0 grid place-items-center">
      <PageMark page={{ kind: "whiteboard" }} size={28} />
    </span>
  );
}
