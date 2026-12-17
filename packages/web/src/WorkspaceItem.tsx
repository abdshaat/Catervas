import type { PageChange, PageVersion } from "@catervas/daemon";
import { isShared } from "./people";
import { Markdown } from "./Markdown";
import { PresenceBar, WritingBand, useOthersHere, useShowingItem } from "./Presence";
import { LoaderCircle } from "lucide-react";
import { Component, lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { ConnectedColumns, ConnectedLine, useConnectedOpen, useConnections } from "./Connected";
import { useItemSync, type SaveStatus, type SyncNotice } from "./itemSync";
import { store, useCatervas } from "./store";
import { Button } from "./ui";
import { ChangedBand, EarlierVersionBand, VersionButton } from "./Versions";
import { PageHero } from "./PageHero";
import { itemWord, type WorkspaceItemSummary } from "./workspaceItems";

// Each editor is large, so it is fetched only the first time one is opened.
const PageEditor = lazy(() => import("./PageEditor"));
const TableEditor = lazy(() => import("./TableEditor"));

function Loading({ what }: { what: string }) {
  return (
    <div className="flex flex-1 items-center justify-center gap-2 py-16 text-[13px] text-ink-3" role="status">
      <LoaderCircle size={16} aria-hidden className="animate-spin" />
      Opening the {what}…
    </div>
  );
}

const STATUS_WORDS: Record<SaveStatus, string> = {
  saved: "Saved",
  saving: "Saving…",
  unsaved: "Not saved yet",
  failed: "Not saved",
  refused: "Not saved",
};

const UNDO_KEYS = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘Z" : "Ctrl+Z";

function ago(time: number): string {
  const seconds = Math.max(0, Math.round((Date.now() - time) / 1000));
  if (seconds < 45) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const date = new Date(time);
  return date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

/** A page's text in Markdown, from what the editor or Catervas gives; empty when there is none. */
function markdownOf(content: unknown): string {
  if (content && typeof content === "object" && typeof (content as { markdown?: unknown }).markdown === "string") {
    return (content as { markdown: string }).markdown;
  }
  return "";
}

/**
 * A refused save in a workspace of several people: someone saved a newer version while this person was writing,
 * so their save was not made. Their text is kept on the left and the newer page is shown on the right. They save
 * their text as the newest version, or copy it and carry on from the newer page; either way both stay in
 * Versions. On a phone the two texts are tabs. Rule 5 of "People in a workspace" in the cloud hosting plan.
 */
function RefusedSave({
  mine,
  newest,
  by,
  version,
  onSaveMine,
  onCopied,
}: {
  mine: string;
  newest: string;
  by: string | null;
  version: number | null;
  onSaveMine: () => void;
  onCopied: () => void;
}) {
  const [tab, setTab] = useState<"mine" | "newest">("mine");
  const [copyFailed, setCopyFailed] = useState(false);
  // A person's save does not carry their name yet; only an agent's does.
  const who = by ?? "Someone else";
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(mine);
      onCopied();
    } catch {
      setCopyFailed(true);
    }
  };
  const column = (which: "mine" | "newest") => (
    <section
      aria-label={which === "mine" ? "Your text, not saved" : "The newer page"}
      className={`panel flex min-h-0 min-w-0 flex-col overflow-hidden ${tab === which ? "" : "max-sm:hidden"}`}
    >
      <header className="flex flex-wrap items-center gap-2 border-b border-line px-3.5 py-2 text-[13px] font-semibold">
        {which === "mine" ? "Your text" : "Newer page"}
        <span
          className={`rounded-full px-2 py-0.5 text-[11.5px] font-medium ${
            which === "mine" ? "bg-wait-soft text-wait-ink" : "bg-work-soft text-work-ink"
          }`}
        >
          {which === "mine" ? "Not saved" : version !== null ? `Version ${version}` : "Saved"}
        </span>
        {which === "newest" && by && <span className="ml-auto text-[12px] font-normal text-ink-3">Saved by {by}</span>}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3 text-[14px]">
        {(which === "mine" ? mine : newest).trim() === "" ? (
          <p className="text-ink-3">Empty</p>
        ) : (
          <Markdown text={which === "mine" ? mine : newest} />
        )}
      </div>
    </section>
  );
  return (
    <div role="alert" className="border-b border-line bg-canvas px-4 py-3 md:px-6">
      <p className="notice px-3.5 py-2.5 text-[13px]">
        <strong className="font-semibold">{who} saved a newer version while you were writing, so your save was not made.</strong> Your text is
        kept below, beside the newer page. Both stay in Versions whichever you choose.
      </p>
      <div role="tablist" aria-label="Which text" className="mt-3 flex rounded-lg border border-line-mid bg-surface p-0.5 sm:hidden">
        {(["mine", "newest"] as const).map((which) => (
          <button
            key={which}
            role="tab"
            aria-selected={tab === which}
            onClick={() => setTab(which)}
            className={`h-9 flex-1 rounded-md text-[13px] ${tab === which ? "bg-active font-medium text-ink" : "text-ink-3"}`}
          >
            {which === "mine" ? "Your text, not saved" : "Newer page, saved"}
          </button>
        ))}
      </div>
      <div className="mt-3 grid h-[min(45vh,420px)] grid-rows-[minmax(0,1fr)] gap-3 overflow-hidden sm:grid-cols-2">
        {column("mine")}
        {column("newest")}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2 max-sm:flex-col max-sm:items-stretch">
        <Button variant="primary" className="justify-center" onClick={onSaveMine}>
          Save my text as the newest version
        </Button>
        <Button className="justify-center" onClick={() => void copy()}>
          Copy my text
        </Button>
        {copyFailed && <span className="text-[12px] text-fail-ink">This browser did not allow copying. Select the text on the left and copy it.</span>}
      </div>
    </div>
  );
}

function NoticeBand({
  notice,
  what,
  onKeepMine,
  onShowTheirs,
  onDismiss,
}: {
  notice: SyncNotice;
  what: string;
  onKeepMine: () => void;
  onShowTheirs: () => void;
  onDismiss: () => void;
}) {
  const who = notice.by ?? "Someone";
  if (notice.kind === "copied") {
    return (
      <div role="status" className="flex items-center gap-3 border-b border-line bg-work-soft px-4 py-2 text-[13px] text-work-ink md:px-6">
        <span className="min-w-0 flex-1">Your text is copied. This is {notice.by ? `${notice.by}'s` : "the"} newer {what}: paste your part where you want it.</span>
        <Button variant="quiet" dense onClick={onDismiss}>
          OK
        </Button>
      </div>
    );
  }
  if (notice.kind === "replaced") {
    return (
      <div role="status" className="flex items-center gap-3 border-b border-line bg-work-soft px-4 py-2 text-[13px] text-work-ink md:px-6">
        <span className="min-w-0 flex-1">{who} changed this {what}. You are looking at the newest version.</span>
        <Button variant="quiet" dense onClick={onDismiss}>
          OK
        </Button>
      </div>
    );
  }
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 border-b border-line bg-wait-soft px-4 py-2 text-[13px] text-wait-ink md:px-6">
      <span className="min-w-0 flex-1">
        {who} changed this {what} while you were editing it. Your changes are not saved yet.
      </span>
      <Button variant="primary" dense onClick={onKeepMine}>
        Keep my version
      </Button>
      <Button dense onClick={onShowTheirs}>
        Show {notice.by ? `${notice.by}'s` : "their"} version
      </Button>
    </div>
  );
}

/**
 * The body of an open page or spreadsheet. The page around it (the title,
 * the way back to the workspace, the menu) is drawn by the dashboard.
 */
export function WorkspaceItemView(props: {
  groupId: string;
  item: WorkspaceItemSummary;
  /** For a page: the left of its top bar, with the way back on a phone and the path through its parents. */
  pageTop?: ReactNode;
  /** For a page: its "⋯" menu, at the right of its top bar. */
  pageMenu?: ReactNode;
}) {
  // Each item gets a view of its own, so nothing waiting to be saved for one
  // item can ever be saved into the next one opened.
  return (
    <ItemFailure key={props.item.id} what={itemWord(props.item)}>
      <ItemBody item={props.item} groupId={props.groupId} pageTop={props.pageTop} pageMenu={props.pageMenu} />
    </ItemFailure>
  );
}

/**
 * If an editor fails, say so in its place instead of blanking the whole
 * dashboard. The person is told in a plain sentence; the technical words of
 * the failure, which can include the address of a file, go to the browser's
 * console for whoever looks into it.
 */
class ItemFailure extends Component<{ what: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error(`The ${this.props.what} could not be shown.`, error);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" className="flex flex-col items-center gap-3 px-6 py-16 text-center text-[13px] text-fail-ink">
        <p>This {this.props.what} could not be shown. Nothing was saved over it.</p>
        <Button onClick={() => this.setState({ failed: false })}>Try again</Button>
      </div>
    );
  }
}

/**
 * What someone else changed in a page since the owner last opened it, asked for once when the page opens, which
 * also clears its mark. While the page stays open, a newer version clears the mark again, as the owner sees it here.
 */
function useSinceLastLooked(item: WorkspaceItemSummary): { change: PageChange; changedBlocks: string[] } | null {
  const [since, setSince] = useState<{ change: PageChange; changedBlocks: string[] } | null>(null);
  const asked = useRef(false);
  const isPage = item.kind === "page";
  useEffect(() => {
    if (!isPage) return;
    const first = !asked.current;
    if (!first && !item.changed) return;
    asked.current = true;
    // The view is made anew for each page, so what comes back always belongs to this one.
    store
      .pageSeen(item.id)
      .then((seen) => {
        if (first && seen.change) setSince({ change: seen.change, changedBlocks: seen.changedBlocks });
      })
      .catch(() => {
        // The mark stays; it is cleared the next time the page is opened.
      });
  }, [item.id, isPage, item.changed]);
  return since;
}

/** The earlier version of a page shown read-only, fetched when the owner picks one. */
function useEarlierVersion(pageId: string): PageVersion | null {
  const viewing = useCatervas().viewingVersion;
  const number = viewing?.itemId === pageId ? viewing.number : null;
  const [version, setVersion] = useState<PageVersion | null>(null);
  useEffect(() => {
    if (number === null) return;
    let live = true;
    store
      .pageVersion(pageId, number)
      .then((found) => live && setVersion(found))
      .catch(() => live && store.viewVersion(pageId, null));
    return () => {
      live = false;
    };
  }, [pageId, number]);
  return number !== null && version?.number === number ? version : null;
}

function ItemBody({
  item,
  groupId,
  pageTop,
  pageMenu,
}: {
  item: WorkspaceItemSummary;
  groupId: string;
  pageTop?: ReactNode;
  pageMenu?: ReactNode;
}) {
  const sync = useItemSync(item.id);
  const what = item.kind === "page" ? "page" : "spreadsheet";
  // A spreadsheet has no connections; asking only for pages keeps it from asking at all.
  const connections = useConnections(groupId, item.kind === "page" ? item.id : "");
  const [connectedShown, showConnected] = useConnectedOpen();
  const since = useSinceLastLooked(item);
  const [bandShown, setBandShown] = useState(true);
  const earlier = useEarlierVersion(item.id);
  const viewing = useCatervas().viewingVersion;
  const picking = viewing?.itemId === item.id ? viewing.number : null;
  const groupName = useCatervas().groups.find((each) => each.id === groupId)?.name ?? "the workspace";
  // In a workspace of several people a refused save shows the two texts side by side.
  const shared = isShared(useCatervas().people[groupId]);
  // The others in the workspace see that this is open here, and whether its person is typing in it.
  useShowingItem(item.id, shared, sync.status === "unsaved" || sync.status === "saving");
  const others = useOthersHere(item.id);

  if (sync.error) {
    return <p className="px-6 py-16 text-center text-[13px] text-fail-ink">This {what} could not be opened. {sync.error}</p>;
  }
  // Going straight from one item to another keeps this view, so what is
  // loaded may still be the previous item's for a moment.
  if (!sync.item || !sync.shown || sync.item.id !== item.id) return <Loading what={what} />;

  const last = sync.item;
  const notSaved = sync.status === "failed" || sync.status === "refused";
  // Who changed it last and whether the latest change is saved. A spreadsheet shows this at the end
  // of its row of tabs, as Airtable shows such things, so it does not take a row of its own.
  const saveLine = (
    <>
      {shared && others && <PresenceBar others={others} />}
      <span className="truncate max-sm:hidden">
        Edited {last.updatedBy ? `by ${last.updatedBy} ` : ""}
        {ago(last.updatedAt)}
      </span>
      <span aria-live="polite" className={`shrink-0 ${notSaved ? "text-fail-ink" : ""}`} title={sync.saveError ?? undefined}>
        {STATUS_WORDS[sync.status]}
        {sync.status === "failed" && sync.saveError ? `: ${sync.saveError}` : ""}
      </span>
    </>
  );
  const bands = (
    <>
      {shared && !sync.notice && <WritingBand others={others} what={what} />}
      {sync.notice?.kind === "conflict" && item.kind === "page" && shared ? (
        <RefusedSave
          mine={markdownOf(sync.mine())}
          newest={markdownOf(last.content)}
          by={sync.notice.by}
          version={last.version ?? null}
          onSaveMine={sync.keepMine}
          onCopied={() => sync.showTheirs(true)}
        />
      ) : sync.notice && (
        <NoticeBand
          notice={sync.notice}
          what={what}
          onKeepMine={sync.keepMine}
          onShowTheirs={() => sync.showTheirs()}
          onDismiss={sync.dismiss}
        />
      )}
      {sync.status === "refused" && (
        <div role="alert" className="border-b border-line bg-fail-soft px-4 py-2 text-[13px] text-fail-ink md:px-6">
          Catervas cannot save this {what} as it is now. {sync.saveError} Until that is put right, or undone with {UNDO_KEYS}, nothing you change
          here is saved, and it is lost when you leave.
        </div>
      )}
      {item.kind === "page" && since && bandShown && !earlier && (
        <ChangedBand
          change={since.change}
          onShowSeen={() => store.viewVersion(item.id, since.change.seenVersion)}
          onDismiss={() => setBandShown(false)}
        />
      )}
      {item.kind === "page" && earlier && (
        <EarlierVersionBand
          version={earlier}
          onRestore={() => {
            store.viewVersion(item.id, null);
            // What changed since the owner last looked is no longer what the page says.
            setBandShown(false);
            void store.restorePageVersion(item.id, earlier.number, item.version ?? 1);
          }}
          onBack={() => store.viewVersion(item.id, null)}
        />
      )}
    </>
  );
  if (item.kind === "page") {
    const connectedLine = (
      <ConnectedLine groupId={groupId} groupName={groupName} connections={connections} open={connectedShown} onOpen={showConnected} />
    );
    return (
      // A page as Notion lays one out: a thin bar at the top with where it is on the left and its version, who edited
      // it last and its menu on the right; under it, on a plain surface with no frame, a large emoji and title and
      // the text, in one column (2026-11-19).
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="page-bar flex h-12 shrink-0 items-center gap-2 px-2 text-[12px] text-ink-3 md:px-4">
          <div className="flex min-w-0 flex-1 items-center gap-1">{pageTop}</div>
          {/* While an earlier version is shown, who edited the current one and whether it is saved would be read as
              being about the earlier one, so they wait until the current version is back. */}
          {!earlier && saveLine}
          <VersionButton
            pageId={item.id}
            current={item.version ?? 1}
            shown={picking}
            seenVersion={since?.change.seenVersion ?? null}
            onPick={(number) => store.viewVersion(item.id, number)}
          />
          {pageMenu}
        </div>
        {bands}
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          <div className="catervas-doc-page mx-auto w-full px-2 md:px-6">
            {/* An earlier version shows the name and emoji it had then. */}
            <PageHero page={earlier ? { ...item, name: earlier.name, emoji: earlier.emoji } : item} readOnly={earlier !== null} connected={connectedLine}>
              {connectedShown && connections && <ConnectedColumns groupId={groupId} groupName={groupName} connections={connections} inline />}
            </PageHero>
          </div>
          <Suspense fallback={<Loading what={what} />}>
            {earlier ? (
              // An earlier version, read-only; a new editor each time, so nothing typed can reach it.
              <PageEditor
                key={`${item.id}-version-${earlier.number}`}
                content={earlier.content}
                onChange={() => undefined}
                label={`${item.name}, version ${earlier.number}`}
                groupId={groupId}
                pageId={item.id}
                editable={false}
              />
            ) : (
              <PageEditor
                key={`${item.id}-${sync.shown.key}`}
                content={sync.shown.content}
                onChange={sync.changed}
                label={item.name}
                groupId={groupId}
                pageId={item.id}
                marked={since?.changedBlocks}
              />
            )}
          </Suspense>
        </div>
      </div>
    );
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {bands}
      <Suspense fallback={<Loading what={what} />}>
        {/* The spreadsheet is not built anew when a newer version arrives: it takes the new
            content in place, so the scroll, the selected cell and a half-typed cell stay. */}
        <TableEditor key={item.id} content={sync.shown.content} onChange={sync.changed} aside={saveLine} name={item.name} />
      </Suspense>
    </div>
  );
}
