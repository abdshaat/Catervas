import type { GroupView, WorkspaceItemSummary } from "@catervas/daemon";
import { Clock, FileText, Pin as PinIcon, PinOff, Plus, Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Panel, PanelEmpty } from "./Dashboard";
import { MAKE_TONE } from "./itemIcon";
import { ago } from "./overview";
import { pagesDashboard, type ChangedByFilter, type DashboardPage } from "./pagesDashboard";
import { isPinned, pinItem, unpin, usePins } from "./pins";
import { pageExcerpt, setPagesList, usePagesList, type PagesList } from "./placeLists";
import { store, useCatervas } from "./store";
import { Button, FIELD } from "./ui";

const FILTERS: { id: ChangedByFilter; label: string }[] = [
  { id: "anyone", label: "Anyone" },
  { id: "agents", label: "Agents" },
  { id: "people", label: "People" },
];

/** The heading of each list the Pages column can choose. */
export const PAGES_LIST_TITLES: Record<PagesList, string> = {
  all: "All pages",
  mine: "Changed last by you",
  pinned: "Pinned",
  recent: `Changed this week`,
};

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
  const wanted = pages.filter((page) => (excerpts.get(page.id)?.at ?? -1) < page.updatedAt).map((page) => `${page.id}@${page.updatedAt}`);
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

/** A page's emoji, or the page symbol when it has none. */
function PageMark({ page, size = 16 }: { page: WorkspaceItemSummary; size?: number }) {
  if (page.emoji) {
    return (
      <span aria-hidden className="shrink-0 leading-none" style={{ fontSize: size }}>
        {page.emoji}
      </span>
    );
  }
  return <FileText size={size} aria-hidden className={`shrink-0 ${MAKE_TONE.page}`} />;
}

/** The pages a page sits inside, such as "Plan / Design", or nothing for a page at the top level. */
function insideWords(page: WorkspaceItemSummary): string | null {
  const parts = (page.path ?? page.name).split("/");
  return parts.length > 1 ? parts.slice(0, -1).join(" / ") : null;
}

/**
 * The Pages place: every page of the workspace on one screen, with the pinned ones, the ones changed most recently,
 * and all of them, newest change first, with a search and a choice of who changed them last. It replaces the
 * pages part of the workspace's list, which showed only names.
 */
/**
 * Which list the dashboard shows: All, Mine, Pinned or Recent. These lists sat in the column beside the rail until the
 * redesign of 16 December 2026, which left one sidebar; they are now a switch at the top of the dashboard itself.
 */
export function ListSwitch<T extends string>({ lists, chosen, onChoose, label }: { lists: { id: T; label: string }[]; chosen: T; onChoose: (id: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex items-center gap-1 rounded-lg border border-line p-0.5">
      {lists.map((each) => (
        <button
          key={each.id}
          role="radio"
          aria-checked={chosen === each.id}
          onClick={() => onChoose(each.id)}
          className={`rounded-md px-2.5 py-1 text-[12px] transition-colors pointer-coarse:min-h-11 ${
            chosen === each.id ? "bg-active font-medium text-ink" : "text-ink-2 hover:bg-hover hover:text-ink"
          }`}
        >
          {each.label}
        </button>
      ))}
    </div>
  );
}

export const PAGE_LISTS: { id: PagesList; label: string }[] = [
  { id: "all", label: "All" },
  { id: "mine", label: "Mine" },
  { id: "pinned", label: "Pinned" },
  { id: "recent", label: "Recent" },
];

export function PagesDashboard({ group, items }: { group: GroupView; items: WorkspaceItemSummary[] }) {
  const { agents, me } = useCatervas();
  const pins = usePins(group.id);
  const [query, setQuery] = useState("");
  const [changedBy, setChangedBy] = useState<ChangedByFilter>("anyone");
  const [making, setMaking] = useState(false);
  const [name, setName] = useState("");
  const agentNames = useMemo(() => new Map(agents.map((agent) => [agent.id, agent.name])), [agents]);
  const list = usePagesList();
  const now = Date.now();
  const view = pagesDashboard(items, { pins, agentNames, myPersonId: me?.personId ?? null, query, changedBy, list, now });
  // A list chosen in the column shows its pages as cards, as the pinned and recent ones are.
  const asCards = list !== "all";
  const carded = asCards ? view.all.slice(0, 60) : [...view.pinned, ...view.recent];
  const lines = useExcerpts(carded.map((entry) => entry.page));

  const newPage = (
    <Button variant="primary" icon={<Plus size={14} aria-hidden />} onClick={() => setMaking(true)}>
      New page
    </Button>
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative flex min-w-[14rem] flex-1 items-center">
          <Search size={14} aria-hidden className="pointer-events-none absolute left-2.5 text-ink-3" />
          <span className="sr-only">Search the pages of {group.name}</span>
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={`Search ${view.total} ${view.total === 1 ? "page" : "pages"}`}
            className={`${FIELD} w-full pl-8`}
          />
        </label>
        <ListSwitch lists={PAGE_LISTS} chosen={list} onChoose={setPagesList} label="Which pages" />
        <div role="radiogroup" aria-label="Changed last by" className="flex items-center gap-1 rounded-lg border border-line p-0.5">
          {FILTERS.map((filter) => (
            <button
              key={filter.id}
              role="radio"
              aria-checked={changedBy === filter.id}
              onClick={() => setChangedBy(filter.id)}
              className={`rounded-md px-2.5 py-1 text-[12px] transition-colors pointer-coarse:min-h-11 ${
                changedBy === filter.id ? "bg-active font-medium text-ink" : "text-ink-2 hover:bg-hover hover:text-ink"
              }`}
            >
              {filter.label}
            </button>
          ))}
        </div>
        {newPage}
      </div>

      {making && (
        <form
          className="panel pop-in flex flex-wrap items-center gap-2 p-3"
          onSubmit={async (event) => {
            event.preventDefault();
            if (name.trim() === "") return;
            if (await store.createItem(group.id, "page", name.trim())) {
              setMaking(false);
              setName("");
            }
          }}
        >
          <label className="flex min-w-[14rem] flex-1 items-center gap-2 text-[13px]">
            <span className="shrink-0 text-ink-2">Name of the new page</span>
            <input autoFocus value={name} onChange={(event) => setName(event.target.value)} className={`${FIELD} flex-1`} />
          </label>
          <Button variant="primary" type="submit" disabled={name.trim() === ""}>
            Make it
          </Button>
          <Button variant="quiet" onClick={() => setMaking(false)}>
            Cancel
          </Button>
        </form>
      )}

      {view.total === 0 ? (
        <Panel title="Pages" icon={<FileText size={14} aria-hidden className={MAKE_TONE.page} />} count={0}>
          <PanelEmpty action={newPage}>
            {group.name} has no pages yet. A page holds writing, such as notes, a plan or a report. Agents in the workspace can write pages too.
          </PanelEmpty>
        </Panel>
      ) : (
        <>
          {asCards && (
            <section aria-labelledby="pages-list" className="space-y-2">
              <h2 id="pages-list" className="flex items-center gap-2 text-[13px] font-semibold">
                {PAGES_LIST_TITLES[list]}
                <span className="tabular font-normal text-ink-3">{view.all.length}</span>
                <button onClick={() => setPagesList("all")} className="ml-auto text-[12px] font-normal text-ink-2 underline-offset-2 hover:text-ink hover:underline">
                  Show all pages
                </button>
              </h2>
              {view.all.length === 0 ? (
                <p className="panel px-4 py-4 text-[13px] text-ink-2">{EMPTY_LIST[list]}</p>
              ) : (
                <ul className="grid grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-3">
                  {view.all.slice(0, 60).map((entry) => (
                    <PageCard key={entry.page.id} entry={entry} groupId={group.id} pinned={isPinned(pins, entry.page.id)} now={now} lines={lines.get(entry.page.id) ?? ""} />
                  ))}
                </ul>
              )}
            </section>
          )}
          {!asCards && view.pinned.length > 0 && (
            <section aria-labelledby="pages-pinned" className="space-y-2">
              <h2 id="pages-pinned" className="flex items-center gap-1.5 text-[13px] font-semibold">
                <PinIcon size={14} aria-hidden className="text-ink-3" />
                Pinned
              </h2>
              <ul className="grid grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-3">
                {view.pinned.map((entry) => (
                  <PageCard key={entry.page.id} entry={entry} groupId={group.id} pinned now={now} lines={lines.get(entry.page.id) ?? ""} />
                ))}
              </ul>
            </section>
          )}
          {!asCards && view.recent.length > 0 && (
            <section aria-labelledby="pages-recent" className="space-y-2">
              <h2 id="pages-recent" className="flex items-center gap-1.5 text-[13px] font-semibold">
                <Clock size={14} aria-hidden className="text-ink-3" />
                Changed recently
              </h2>
              <ul className="grid grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-3">
                {view.recent.map((entry) => (
                  <PageCard key={entry.page.id} entry={entry} groupId={group.id} pinned={isPinned(pins, entry.page.id)} now={now} lines={lines.get(entry.page.id) ?? ""} />
                ))}
              </ul>
            </section>
          )}
          {!asCards && <Panel title={query.trim() !== "" || changedBy !== "anyone" ? "Pages found" : "All pages"} icon={<FileText size={14} aria-hidden className={MAKE_TONE.page} />} count={view.all.length}>
            {view.all.length === 0 ? (
              <p className="px-4 py-4 text-[13px] text-ink-2">No page matches that.</p>
            ) : (
              <ul>
                {view.all.map((entry) => (
                  <PageRow key={entry.page.id} entry={entry} groupId={group.id} pinned={isPinned(pins, entry.page.id)} now={now} />
                ))}
              </ul>
            )}
          </Panel>}
        </>
      )}
    </div>
  );
}

/** Pin a page to the workspace's Home and to the top of this dashboard, or take the pin away. */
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
        if (pinned) unpin(groupId, { kind: "item", id: page.id });
        else pinItem(groupId, page.id);
      }}
    >
      {pinned ? <PinOff size={14} aria-hidden /> : <PinIcon size={14} aria-hidden />}
    </Button>
  );
}

/**
 * A page as a see-through card: its emoji or symbol, its name, its first lines, where it sits, and who changed it
 * last and when. The first lines fade out at the foot, so a page can be told apart without opening it.
 */
function PageCard({ entry, groupId, pinned, now, lines }: { entry: DashboardPage; groupId: string; pinned: boolean; now: number; lines: string }) {
  const { page } = entry;
  const inside = insideWords(page);
  return (
    <li className="group/card relative flex min-h-[11rem] flex-col rounded-xl border border-line bg-panel/60 backdrop-blur-sm transition-colors hover:border-line-mid hover:bg-panel">
      <button onClick={() => store.showItem(groupId, page.id)} className="flex min-w-0 flex-1 flex-col items-start gap-2 p-3 text-left">
        <PageMark page={page} size={22} />
        <span className="line-clamp-2 pr-6 text-[14px] font-medium text-ink">{page.name}</span>
        {lines !== "" && (
          <span className="line-clamp-4 text-[12px] leading-[1.45] text-ink-2 [mask-image:linear-gradient(to_bottom,black_55%,transparent)]">{lines}</span>
        )}
        {/* A long path is cut at the card's edge; without a width of its own a span in this column runs past it. */}
        {inside && <span className="block w-full truncate text-[12px] text-ink-3">In {inside}</span>}
        <span className="mt-auto flex items-center gap-1.5 text-[12px] text-ink-3">
          {page.changed && <span aria-hidden className="size-1.5 rounded-full bg-changed" />}
          {page.changed && <span className="sr-only">Changed since you last looked. </span>}
          {entry.changedBy} · {ago(page.updatedAt, now)}
        </span>
      </button>
      <span className={`absolute top-2 right-2 ${pinned ? "" : "opacity-0 group-hover/card:opacity-100 group-focus-within/card:opacity-100 [@media(hover:none)]:opacity-100"}`}>
        <PinToggle groupId={groupId} page={page} pinned={pinned} />
      </span>
    </li>
  );
}

/** What an empty list of the column says. */
const EMPTY_LIST: Record<PagesList, string> = {
  all: "No page matches that.",
  mine: "You have not changed any page last; the pages here were last changed by agents or other people.",
  pinned: "Nothing is pinned yet. Choose the pin on a page's card to keep it here and on the workspace's Home.",
  recent: "No page changed in the last seven days.",
};

/** A page as a row of the full list. */
function PageRow({ entry, groupId, pinned, now }: { entry: DashboardPage; groupId: string; pinned: boolean; now: number }) {
  const { page } = entry;
  const inside = insideWords(page);
  return (
    <li className="group/row flex items-center gap-3 border-b border-line px-4 py-2 last:border-b-0 hover:bg-hover">
      <button onClick={() => store.showItem(groupId, page.id)} className="flex min-w-0 flex-1 items-center gap-3 text-left pointer-coarse:min-h-11">
        <PageMark page={page} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-medium text-ink">{page.name}</span>
          {inside && <span className="block truncate text-[12px] text-ink-3">In {inside}</span>}
        </span>
        <span className="flex shrink-0 items-center gap-1.5 text-[12px] text-ink-3 max-sm:hidden">
          {page.changed && <span aria-hidden className="size-1.5 rounded-full bg-changed" />}
          {entry.changedBy}
        </span>
        <span className="w-20 shrink-0 text-right text-[12px] text-ink-3 tabular">{ago(page.updatedAt, now)}</span>
      </button>
      <span className={pinned ? "" : "opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100 [@media(hover:none)]:opacity-100"}>
        <PinToggle groupId={groupId} page={page} pinned={pinned} />
      </span>
    </li>
  );
}
