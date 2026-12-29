import type { PageChange, VersionInfo } from "@catervas/daemon";
import { ChevronDown, History } from "lucide-react";
import { Fragment, useRef, useState } from "react";
import { anchorBelow, FloatingMenu } from "./Menu";
import { changedLine, earlierBand, goneWords, offersSeenVersion, when, who } from "./pageVersions";
import { store } from "./store";
import { Button } from "./ui";

/*
 * A page's versions on the dashboard (connected pages, stage 4): the button "Version 14" on the line under the
 * header, its list newest first, the band over an earlier version shown read-only, and the line at the top of a page
 * someone else changed since the owner last looked.
 */

const WIDTH = 300;

/** The button that says which version is shown, and opens the list of versions. */
export function VersionButton({
  pageId,
  current,
  shown,
  seenVersion,
  onPick,
}: {
  pageId: string;
  current: number;
  /** The version shown, when it is an earlier one. */
  shown: number | null;
  /** The version the owner last looked at, which the list marks. */
  seenVersion: number | null;
  onPick: (number: number | null) => void;
}) {
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  const [versions, setVersions] = useState<VersionInfo[] | null>(null);
  const [failed, setFailed] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const open = () => {
    setAt(anchorBelow(opener.current, WIDTH));
    setFailed(false);
    store
      .pageVersions(pageId)
      .then(setVersions)
      .catch(() => setFailed(true));
  };
  const close = (refocus: boolean) => {
    setAt(null);
    if (refocus) opener.current?.focus();
  };
  const number = shown ?? current;
  return (
    <>
      <button
        ref={opener}
        type="button"
        aria-haspopup="menu"
        aria-expanded={at !== null}
        title="See the earlier versions of this page"
        onClick={() => (at ? close(false) : open())}
        className={`flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 hover:bg-hover hover:text-ink ${shown !== null ? "bg-active font-medium text-ink" : ""}`}
      >
        <History size={13} aria-hidden />
        Version {number}
        <ChevronDown size={12} aria-hidden />
      </button>
      {at && (
        <FloatingMenu at={at} width={WIDTH} label="Versions of this page" onClose={close} opener={opener}>
          <p className="px-2 pt-1 pb-1.5 text-[12px] font-medium text-ink-3">Versions, newest first</p>
          {failed && <p className="px-2 py-2 text-[13px] text-fail-ink">The versions could not be fetched. Try again in a moment.</p>}
          {!versions && !failed && <p className="px-2 py-2 text-[13px] text-ink-3">Fetching the versions…</p>}
          {versions?.map((version) => (
            <Fragment key={version.number}>
              {seenVersion !== null && seenVersion > 0 && seenVersion < current && version.number === seenVersion && (
                <div role="separator" aria-label="You last looked here" className="mx-2 my-1 flex items-center gap-2 text-[11px] font-medium text-changed">
                  <span className="h-px flex-1 bg-changed" aria-hidden />
                  You last looked here
                  <span className="h-px flex-1 bg-changed" aria-hidden />
                </div>
              )}
              <button
                role="menuitemradio"
                aria-checked={version.number === number}
                tabIndex={-1}
                className={`flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-hover pointer-coarse:min-h-11 ${
                  version.number === number ? "bg-active" : ""
                }`}
                onClick={() => {
                  close(true);
                  onPick(version.number === current ? null : version.number);
                }}
              >
                <span className="tabular w-[4.5em] shrink-0 font-medium">Version {version.number}</span>
                <span className="min-w-0 flex-1 truncate text-ink-2">{who(version.madeBy)}</span>
                <span className="shrink-0 text-[12px] text-ink-3">{version.number === current ? "Current" : when(version.madeAt)}</span>
              </button>
            </Fragment>
          ))}
        </FloatingMenu>
      )}
    </>
  );
}

/** The grey band over an earlier version, shown read-only, with the way to restore it or go back. */
export function EarlierVersionBand({
  version,
  onRestore,
  onBack,
}: {
  version: { number: number; madeBy: string | null; madeAt: number; goneBlocks?: string[] };
  onRestore: () => void;
  onBack: () => void;
}) {
  return (
    <div role="status" className="flex flex-wrap items-center gap-3 border-b border-line bg-active px-4 py-2 text-[13px] text-ink-2 md:px-6">
      <span className="min-w-0 flex-1 max-sm:basis-full">{`${earlierBand(version)} ${goneWords(version.goneBlocks?.length ?? 0)}`.trim()}</span>
      <Button variant="primary" dense onClick={onRestore}>
        Restore this version
      </Button>
      <Button dense onClick={onBack}>
        Back to the current version
      </Button>
    </div>
  );
}

/** The blue line at the top of a page someone else changed since the owner last looked. */
export function ChangedBand({ change, onShowSeen, onDismiss }: { change: PageChange; onShowSeen: () => void; onDismiss: () => void }) {
  return (
    <div role="status" className="flex flex-wrap items-center gap-3 border-b border-line bg-work-soft px-4 py-2 text-[13px] text-work-ink md:px-6">
      <span className="min-w-0 flex-1 max-sm:basis-full">{changedLine(change)}</span>
      {offersSeenVersion(change) && (
        <Button variant="quiet" dense onClick={onShowSeen}>
          Show what I saw last
        </Button>
      )}
      <Button variant="quiet" dense onClick={onDismiss}>
        OK
      </Button>
    </div>
  );
}
