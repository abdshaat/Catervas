import { useTitleWaits } from "./titleSave";
import { useEffect, useRef, useState } from "react";
import { Download, History } from "lucide-react";
import { changeSheet, type SheetChanges, type SheetData } from "@catervas/core";
import { ownFetch } from "./pageKey";
import { call, fileNameOf } from "./store";
import { SheetGrid } from "./SheetGrid";
import { Button } from "./ui";

type Snapshot = { revision: number; content: SheetData };
type Version = { number: number; madeBy: string | null; madeAt: number };
// Retain a refused save across navigation in this tab. Never put sheet data in local storage.
const unsaved = new Map<string, Snapshot & { changes: SheetChanges[] }>();
const message = (error: unknown) => (error instanceof Error ? error.message : "Could not reach Catervas.");

/** One writer per open sheet. Keep the local grid responsive while the server saves batches in order. */
export function SheetEditor({ id, version }: { id: string; version?: number }) {
  const path = `/api/items/${id}/sheet`;
  const [data, setData] = useState<SheetData>();
  const [history, setHistory] = useState<Version[]>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const titleWaits = useTitleWaits(id);
  const [latest, setLatest] = useState<Snapshot>();
  const [failed, setFailed] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const saved = useRef(0);
  const draft = useRef<SheetData | undefined>(undefined);
  const pending = useRef<SheetChanges[]>([]);
  const writing = useRef(false);
  const root = useRef<HTMLDivElement>(null);

  function accept(s: Snapshot) {
    saved.current = s.revision;
    draft.current = s.content;
    setData(s.content);
    setHistory(undefined);
    setLatest(undefined);
    setError("");
  }
  useEffect(() => {
    let active = true;
    if (!writing.current && !pending.current.length && (!saved.current || (version ?? 0) > saved.current)) {
      void call<Snapshot>("GET", path)
        .then((s) => {
          if (!active || s.revision <= saved.current || writing.current || pending.current.length) return;
          const local = unsaved.get(id);
          if (local && !saved.current) {
            accept(local);
            pending.current = local.changes;
            setFailed(true);
            setError("This tab has unsaved changes. Retry or compare the two versions.");
            if (s.revision !== local.revision) setLatest(s);
            return;
          }
          // Never displace an unfinished cell or column edit.
          if (root.current?.querySelector('.sg-cell input:not([type="checkbox"]), .sg-cell button[aria-haspopup=listbox], dialog[open], .sg-cell textarea')) setLatest(s);
          else accept(s);
        })
        .catch((e) => {
          if (active) setError(message(e));
        });
    }
    return () => {
      active = false;
    };
  }, [version, path, refresh, busy]);

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (pending.current.length) {
        e.preventDefault();
        e.returnValue = true;
      }
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  async function save() {
    if (writing.current) return;
    writing.current = true;
    setBusy(true);
    setFailed(false);
    setError("");
    try {
      while (pending.current.length) {
        const response = await call<Snapshot>("PUT", path, { revision: saved.current, changes: pending.current[0] });
        saved.current = response.revision;
        pending.current.shift();
      }
      unsaved.delete(id);
      setLatest(undefined);
    } catch (e) {
      unsaved.set(id, { revision: saved.current, content: draft.current!, changes: pending.current });
      setFailed(true);
      setError(message(e));
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }
  function edit(changes: SheetChanges) {
    try {
      draft.current = changeSheet(draft.current!, changes);
      setData(draft.current);
      setHistory(undefined);
      pending.current.push(changes);
      if (!failed) void save();
      else unsaved.set(id, { revision: saved.current, content: draft.current, changes: pending.current });
    } catch (e) {
      return message(e);
    }
  }
  async function restore(number: number) {
    if (!window.confirm(`Restore version ${number}? The current version stays in history.`)) return;
    setBusy(true);
    writing.current = true;
    try {
      accept(await call<Snapshot>("PUT", path, { restore: number, revision: saved.current }));
    } catch (e) {
      setError(message(e));
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }
  async function download() {
    try {
      const response = await ownFetch(`${path}/excel?revision=${saved.current}`);
      if (!response.ok) throw new Error((await response.json()).error);
      const link = document.createElement("a");
      link.download = fileNameOf(response.headers.get("content-disposition"), "Sheet.xlsx");
      link.href = URL.createObjectURL(await response.blob());
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    } catch (e) {
      setError(message(e));
    }
  }
  const locked = busy || failed || !!latest;
  return (
    <div ref={root} className="flex min-h-0 min-w-0 flex-1 flex-col gap-1 p-3 md:p-5">
      {error && (
        <div role="alert" className="text-sm text-fail-ink">
          {error}
          {failed || !data ? (
            <Button dense onClick={() => (failed ? void save() : setRefresh((n) => n + 1))}>
              Retry
            </Button>
          ) : (
            <Button dense onClick={() => setError("")}>
              Dismiss
            </Button>
          )}
          {failed && (
            <Button
              dense
              onClick={() =>
                void call<Snapshot>("GET", path)
                  .then(setLatest)
                  .catch((e) => setError(message(e)))
              }
            >
              Compare saved sheet
            </Button>
          )}
        </div>
      )}
      {data && (
        <>
          <div className="flex flex-wrap items-center gap-2 text-xs text-ink-3">
            <span role="status">{failed ? "Not saved" : busy ? "Saving…" : titleWaits ? "Not saved yet" : "Saved"}</span>
            <Button
              dense
              icon={<History size={14} />}
              disabled={locked}
              onClick={() =>
                history
                  ? setHistory(undefined)
                  : void call<Version[]>("GET", path + "/versions")
                      .then(setHistory)
                      .catch((e) => setError(message(e)))
              }
            >
              Versions
            </Button>
            <span className="ml-auto hidden md:block">All rows in saved order</span>
            <Button
              dense
              variant="primary"
              disabled={locked}
              title="All rows in saved order"
              icon={<Download size={14} />}
              onClick={() => void download()}
            >
              Export to Excel
            </Button>
          </div>
          {history && (
            <div className="max-h-40 overflow-auto border-b border-line text-xs">
              {history.map((v) => (
                <div key={v.number} className="flex items-center gap-3 py-1">
                  Version {v.number} · {v.madeBy ?? "You"} · {new Date(v.madeAt).toLocaleString()}
                  {v.number !== saved.current && (
                    <Button dense disabled={locked} onClick={() => void restore(v.number)}>
                      Restore
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
          {latest && (
            <div className="text-xs">
              Your draft
              <Button
                dense
                disabled={busy}
                onClick={() => {
                  if (pending.current.length && !window.confirm("Discard your unsaved edits?")) return;
                  pending.current = [];
                  unsaved.delete(id);
                  setFailed(false);
                  accept(latest);
                  setLatest(undefined);
                }}
              >
                Use saved sheet
              </Button>
              <Button dense onClick={() => setLatest(undefined)}>
                Close comparison
              </Button>
            </div>
          )}
          <SheetGrid data={data} onChange={edit} readOnly={!!history && busy} />
          {latest && (
            <>
              <strong className="text-xs">Saved version {latest.revision}</strong>
              <SheetGrid data={latest.content} readOnly onChange={() => {}} />
            </>
          )}
        </>
      )}
    </div>
  );
}
