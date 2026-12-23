import { CircleArrowUp, LoaderCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { CopyButton } from "./CopyButton";
import { inStoreApp } from "./desktopApp";
import { ownCommandFrom } from "./globalSettingsLogic";
import { Markdown } from "./Markdown";
import { store, useCatervas } from "./store";
import { Button, buttonClass } from "./ui";
import { laterVersion, lineToShow, putAway, putRunAway, sayLater } from "./updateNoticeLogic";

const LINE = "mx-4 mt-4 flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-line bg-raised py-1 pr-1 pl-3 text-[13px] md:mx-6";

/**
 * A line across the top of the page when a newer release of Catervas exists, on a person's own computer. It
 * names the release, opens its release note, and installs it with one press. Where Catervas cannot install it itself,
 * the note shows the command or the download. Catervas never installs a release by itself. "Not now" puts the line away
 * until the next release. While an update runs, and when it ended, the same line says so.
 */
export function UpdateNotice() {
  const { update, updateFirst, updatePressedAt } = useCatervas();
  const [later, setLater] = useState(laterVersion);
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const [put, setPut] = useState(putAway);
  const line = lineToShow(update, { first: updateFirst, pressedAt: updatePressedAt, now: Date.now(), later, put, store: inStoreApp() });
  const release = line?.kind === "ready" ? line.release : null;
  useEffect(() => {
    if (open && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [open]);
  if (!line || !update) return null;
  if (line.kind === "running") {
    return (
      <div role="status" className={LINE}>
        <LoaderCircle size={15} aria-hidden className="shrink-0 animate-spin text-ink-3 motion-reduce:animate-none" />
        <span className="min-w-0 flex-1 py-1">
          <strong className="font-semibold">Catervas updates to {line.version}.</strong>{" "}
          {line.late ? (
            <>
              This takes longer than usual. If Catervas does not come back, run this command in a terminal: <code className="font-mono text-[12px]">{ownCommandFrom(update.command, "start")}</code>
            </>
          ) : (
            "This page comes back by itself. Agents that work continue."
          )}
        </span>
      </div>
    );
  }
  if (line.kind === "reload") {
    return (
      <div role="status" className={LINE}>
        <CircleArrowUp size={15} aria-hidden className="shrink-0 text-ink-3" />
        <span className="min-w-0 flex-1 py-1">
          <strong className="font-semibold">Catervas {line.version}</strong> is installed. Reload the page to see it.
        </span>
        <Button variant="primary" dense onClick={() => window.location.reload()}>
          Reload
        </Button>
      </div>
    );
  }
  if (line.kind === "failed") {
    return (
      <div role="status" className={LINE}>
        <CircleArrowUp size={15} aria-hidden className="shrink-0 text-ink-3" />
        <span className="min-w-0 flex-1 py-1">
          <strong className="font-semibold">The update to {line.version} did not work.</strong> {line.words}
        </span>
        {update.button && (
          <Button dense onClick={() => void store.installUpdate()}>
            Try again
          </Button>
        )}
        <Button
          variant="quiet"
          dense
          onClick={() => {
            putRunAway(line.startedAt);
            setPut(line.startedAt);
          }}
        >
          Dismiss
        </Button>
      </div>
    );
  }
  if (!release) return null;
  const install = () => {
    setOpen(false);
    void store.installUpdate();
  };
  const notNow = () => {
    sayLater(release.version);
    setLater(release.version);
    setOpen(false);
  };
  return (
    <>
      <div role="status" className={LINE}>
        <CircleArrowUp size={15} aria-hidden className="shrink-0 text-ink-3" />
        <span className="min-w-0 flex-1 py-1">
          <strong className="font-semibold">Catervas {release.version}</strong> is available.
        </span>
        <Button dense onClick={() => setOpen(true)}>
          What is new
        </Button>
        {line.button && (
          <Button variant="primary" dense onClick={install}>
            Update
          </Button>
        )}
        <Button variant="quiet" dense onClick={notNow}>
          Not now
        </Button>
      </div>
      {open && (
        <dialog
          ref={dialog}
          aria-labelledby="update-title"
          onClose={() => setOpen(false)}
          onClick={(event) => {
            // A click on the veil around the card closes it, as Escape does.
            if (event.target === dialog.current) dialog.current?.close();
          }}
          className="command m-0 mx-auto mt-[10vh] w-[min(600px,calc(100vw-2rem))] max-w-none bg-transparent p-0 text-ink backdrop:bg-black/50 max-sm:mt-auto max-sm:mb-0 max-sm:w-full"
        >
          <div className="pop flex max-h-[80vh] flex-col !rounded-xl max-sm:!rounded-b-none">
            <div className="px-6 pt-6 pb-3 max-sm:px-5">
              <h2 id="update-title" className="font-display text-[22px] leading-tight font-semibold tracking-tight">
                Catervas {release.version}
              </h2>
              {update.current && <p className="mt-1 text-[13px] text-ink-3">You have {update.current}.</p>}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto border-y border-line px-6 py-4 max-sm:px-5">
              {release.notes ? <Markdown text={release.notes} /> : <p className="text-[14px] text-ink-2">This release has no release note.</p>}
            </div>
            <div className="px-6 pt-4 max-sm:px-5">
              {line.button ? null : update.download ? (
                <p className="text-[13px] text-ink-2">Download the newest app and open it. It takes the place of this one, and your workspaces stay as they are.</p>
              ) : (
                <>
                  <p className="text-[13px] text-ink-2">To install it, run this command in a terminal:</p>
                  <div className="mt-2 flex items-center gap-2 rounded-lg border border-line bg-sunken py-1 pr-1 pl-3">
                    <code className="min-w-0 flex-1 overflow-x-auto py-1 font-mono text-[12.5px] whitespace-nowrap">{update.command}</code>
                    <CopyButton text={update.command} label="Copy command that installs the release" />
                  </div>
                </>
              )}
              <p className={`${line.button ? "" : "mt-2 "}text-[12px] text-ink-3`}>
                Catervas stops for a moment while it updates. Agents that are running keep running.{line.button && ` If ${release.version} does not start, Catervas goes back to the version you have.`}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2 px-6 pt-4 pb-6 max-sm:px-5">
              {release.url && (
                <a href={release.url} target="_blank" rel="noreferrer" className="mr-auto text-[13px] font-medium text-ink underline underline-offset-2">
                  Open the release on GitHub
                </a>
              )}
              <Button onClick={notNow}>Not now</Button>
              {line.button ? (
                <Button variant="primary" onClick={install} autoFocus>
                  Update
                </Button>
              ) : update.download ? (
                <a href={update.download} target="_blank" rel="noreferrer" autoFocus className={buttonClass({ variant: "primary" })}>
                  Download
                </a>
              ) : (
                <Button variant="primary" onClick={() => dialog.current?.close()} autoFocus>
                  Close
                </Button>
              )}
            </div>
          </div>
        </dialog>
      )}
    </>
  );
}
