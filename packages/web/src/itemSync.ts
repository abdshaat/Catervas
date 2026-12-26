import { useCallback, useEffect, useRef, useState } from "react";
import type { WorkspaceItem } from "@catervas/daemon";
import { retryAfter } from "./saveRetry";
import { HttpError, store } from "./store";

/** How long after the last change an open item is saved. */
const SAVE_AFTER_MS = 700;

/**
 * "failed" is a save that will be tried again by itself. "refused" is one Catervas
 * will not take as it is, so nothing is saved until the person changes something.
 */
export type SaveStatus = "saved" | "saving" | "unsaved" | "failed" | "refused";

export type SyncNotice =
  /** Someone else changed the item and the page now shows their version. */
  | { kind: "replaced"; by: string | null }
  /** Someone else changed the item while the owner had changes of their own that are not saved. */
  | { kind: "conflict"; by: string | null }
  /** The person copied their own text and the page now shows the newer version, for them to paste it into. */
  | { kind: "copied"; by: string | null };

/** The content the editor should be built from. A new `key` means: build it again from this. */
export interface Shown {
  content: WorkspaceItem["content"];
  key: number;
}

/**
 * Keep an open page and the daemon in step.
 *
 * The editor reports each change by handing over a way to read its content.
 * The content is read and saved a moment after the changes stop. When an
 * agent saves while the page is open, the page shows the agent's version if
 * the owner has nothing unsaved, and otherwise asks which version to keep.
 */
export function useItemSync(itemId: string) {
  const [item, setItem] = useState<WorkspaceItem | null>(null);
  const [shown, setShown] = useState<Shown | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<SaveStatus>("saved");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [notice, setNotice] = useState<SyncNotice | null>(null);

  const revision = useRef(0);
  const pending = useRef<((forSaving?: boolean) => unknown) | null>(null);
  const saving = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** A newer version that arrived while the owner had changes of their own. */
  const latest = useRef<WorkspaceItem | null>(null);
  /** A change announced while a save was on its way, looked at once that save is answered. */
  const deferred = useRef<WorkspaceItem | null>(null);
  const keys = useRef(0);
  /** Whether the last save was refused, so that closing the tab asks first. */
  const refused = useRef(false);

  const show = useCallback((next: WorkspaceItem) => {
    revision.current = next.revision;
    setItem(next);
    setShown({ content: next.content, key: ++keys.current });
  }, []);

  // Someone else saved: show their version, or ask when the owner has changes of their own.
  const arrived = useCallback(
    (next: WorkspaceItem) => {
      if (next.revision <= revision.current) return;
      if (saving.current) {
        deferred.current = next;
        return;
      }
      if (pending.current === null) {
        show(next);
        // The owner's own change from elsewhere, such as restoring an earlier version, needs no notice.
        if (next.updatedBy !== null) setNotice({ kind: "replaced", by: next.updatedBy });
      } else {
        latest.current = next;
        setItem(next);
        setNotice({ kind: "conflict", by: next.updatedBy });
      }
    },
    [show],
  );

  const flush = useCallback(async (): Promise<void> => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const read = pending.current;
    // A conflict waits for the owner to choose.
    if (read === null || saving.current || latest.current !== null) return;
    saving.current = true;
    pending.current = null;
    setStatus("saving");
    let again: number | null = SAVE_AFTER_MS;
    try {
      const saved = await store.saveItem(itemId, read(true), revision.current);
      revision.current = saved.revision;
      setItem(saved);
      setSaveError(null);
      refused.current = false;
      setStatus(pending.current === null ? "saved" : "unsaved");
    } catch (failure) {
      // Nothing was saved, so the change is still waiting.
      pending.current ??= read;
      if (failure instanceof HttpError && failure.status === 409) {
        const newest = await store.loadItem(itemId).catch(() => null);
        if (newest) {
          latest.current = newest;
          setItem(newest);
          setNotice({ kind: "conflict", by: newest.updatedBy });
        }
        setStatus("unsaved");
      } else {
        // Sending the same content again at once would only fail the same way.
        again = retryAfter(failure instanceof HttpError ? failure.status : null);
        refused.current = again === null;
        setSaveError((failure as Error).message);
        setStatus(again === null ? "refused" : "failed");
      }
    } finally {
      saving.current = false;
    }
    const waiting = deferred.current;
    deferred.current = null;
    if (waiting) arrived(waiting);
    if (pending.current !== null && latest.current === null && again !== null) schedule(again);
  }, [itemId, arrived]);

  const schedule = useCallback(
    (after = SAVE_AFTER_MS) => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void flush(), after);
    },
    [flush],
  );

  /** The editor changed. `read` gives its content at the moment of saving, and with `forSaving` only what a save needs. */
  const changed = useCallback(
    (read: (forSaving?: boolean) => unknown) => {
      pending.current = read;
      setStatus("unsaved");
      if (notice?.kind === "replaced") setNotice(null);
      schedule();
    },
    [schedule, notice],
  );

  /** Save the owner's version over the newer one. */
  const keepMine = useCallback(() => {
    const newest = latest.current;
    latest.current = null;
    if (newest) revision.current = newest.revision;
    setNotice(null);
    void flush();
  }, [flush]);

  /** Throw away the owner's unsaved changes and show the newer version. `copied` says their text was copied first. */
  const showTheirs = useCallback(
    (copied = false) => {
      const newest = latest.current;
      latest.current = null;
      pending.current = null;
      refused.current = false;
      setStatus("saved");
      setNotice(copied ? { kind: "copied", by: newest?.updatedBy ?? null } : null);
      if (newest) show(newest);
    },
    [show],
  );

  /** What the person typed and has not saved, as the editor gives it, or null when nothing is waiting. */
  const mine = useCallback((): unknown => (pending.current ? pending.current() : null), []);

  useEffect(() => {
    let cancelled = false;
    setItem(null);
    setShown(null);
    setError(null);
    setNotice(null);
    store.loadItem(itemId).then(
      (loaded) => !cancelled && show(loaded),
      (failure) => !cancelled && setError((failure as Error).message),
    );
    const stop = store.onItem(itemId, (next) => arrived(next));
    // Leaving the page or closing the tab saves what is waiting.
    // When Catervas has refused the content, saving again cannot help, so the browser asks first.
    // The same when a newer version is waiting for the person to choose, because
    // saving theirs then would replace the newer one without their word.
    const leaving = (event: BeforeUnloadEvent) => {
      const choosing = latest.current !== null;
      if ((refused.current || choosing) && pending.current !== null) event.preventDefault();
      void flush();
    };
    window.addEventListener("beforeunload", leaving);
    return () => {
      cancelled = true;
      stop();
      window.removeEventListener("beforeunload", leaving);
      // Leaving inside the dashboard while a newer version waits for a choice:
      // the person's version is kept as a copy beside it. Until 2026-11-17 it was
      // thrown away without a question.
      const read = pending.current;
      const newest = latest.current;
      if (read !== null && newest !== null) {
        pending.current = null;
        void store.keepCopy(newest, read());
        return;
      }
      void flush();
    };
  }, [itemId, show, arrived, flush]);

  return {
    item,
    shown,
    error,
    status,
    saveError,
    notice,
    changed,
    keepMine,
    showTheirs,
    mine,
    dismiss: () => setNotice(null),
  };
}
