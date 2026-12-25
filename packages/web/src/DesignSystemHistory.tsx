import { useCallback, useEffect, useState, type ReactNode } from "react";
import { ChevronRight, Eye, EyeOff, History as HistorySymbol, RotateCcw } from "lucide-react";
import { Button } from "./ui";
import { store } from "./store";
import { when } from "./pageVersions";
import { call, changeWords, sectionInfo, valueWords, type DesignDeleted, type DesignEntry, type DesignSection, type DesignSystemView, type DesignVersion } from "./designSystemApi";

/*
 * The earlier versions of a design system's items and sections (25 December 2026, design-system-versions.ts in the
 * daemon). A person looks at an earlier version, brings it back, and brings back what somebody deleted.
 */

const versionsAddress = (base: string, target: string) => `${base}/versions/${encodeURIComponent(target)}`;

/** Bring back a version. The one that it replaces stays in the history, so nothing asks first. */
export const bringBack = (base: string, target: string, version: number) => call("POST", `${versionsAddress(base, target)}/restore`, { version });

/** Delete an item, and offer Undo for some seconds where every screen says what was done. */
export async function deleteItem(base: string, entry: DesignEntry, onChanged: () => void): Promise<void> {
  await call("DELETE", `${base}/entries/${entry.id}`);
  onChanged();
  store.tell(
    `Deleted “${entry.name}”.`,
    () => {
      store.dismissDone();
      void call<DesignVersion[]>("GET", versionsAddress(base, entry.id))
        .then((versions) => bringBack(base, entry.id, versions[0]!.number))
        .then(onChanged)
        .catch((error: Error) => store.tell(`“${entry.name}” did not come back. ${error.message}`));
    },
    { dark: true, ms: 10_000 },
  );
}

/**
 * The versions of an item, or of a section's notes and fields, newest first. With `onLook`, a version that is code
 * shows in the preview first. `stamp` changes when the target does, so that the list is read again.
 */
export function History({ base, target, stamp, looking = null, onLook, onChanged }: { base: string; target: string; stamp: number; looking?: number | null; onLook?: (version: DesignVersion | null) => void; onChanged: () => void }) {
  const [versions, setVersions] = useState<DesignVersion[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const read = useCallback(async () => {
    try {
      setVersions(await call<DesignVersion[]>("GET", versionsAddress(base, target)));
      setProblem(null);
    } catch (error) {
      setProblem((error as Error).message);
    }
  }, [base, target]);
  useEffect(() => void read(), [read, stamp]);
  const back = async (version: DesignVersion) => {
    setBusy(true);
    try {
      await bringBack(base, target, version.number);
      onLook?.(null);
      onChanged();
      await read();
      store.tell(`Version ${version.number} is back. The one before it stays in the history.`);
    } catch (error) {
      setProblem((error as Error).message);
    } finally {
      setBusy(false);
    }
  };
  if (problem) return <p role="alert" className="rounded-lg bg-fail-soft px-3 py-2 text-fail-ink">{problem}</p>;
  if (!versions) return <p className="text-ink-3">Reading the history…</p>;
  if (versions.length < 2 && versions[0]?.current !== false) return <p className="text-ink-3">Nobody changed it since it was made. Each change will show here, and you can bring back what was there before.</p>;
  return (
    <ol className="space-y-1.5" aria-label="Versions, the newest first">
      {versions.map((version) => {
        const seen = looking === version.number;
        const value = valueWords(version.data);
        return (
          <li key={version.number} className={`rounded-lg border px-2.5 py-2 ${seen ? "border-line-strong bg-hover" : "border-line"}`}>
            <p className="flex items-baseline gap-2">
              <span className="min-w-0 flex-1 font-medium break-words">{changeWords(version.changed, version.number)}</span>
              {version.current && <span className="shrink-0 rounded-[5px] bg-run-soft px-1.5 text-[11px] leading-5 text-run-ink">Now</span>}
            </p>
            {value && (
              <p className={`mt-0.5 flex items-center gap-1.5 text-ink-2 ${version.data?.notes ? "text-[12px]" : "font-mono text-[11px]"}`}>
                {[version.data?.light, version.data?.dark].map((colour, at) => (typeof colour === "string" ? <span key={at} aria-hidden className="size-3.5 shrink-0 rounded-[4px] border border-line" style={{ background: colour }} /> : null))}
                <span className="min-w-0 break-words">{value}</span>
              </p>
            )}
            <p className="mt-0.5 text-[12px] text-ink-3">
              Version {version.number}
              {version.changedBy ? `, by ${version.changedBy}` : ""}, {when(version.changedAt)}
            </p>
            {!version.current && (
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {onLook && (
                  <Button dense variant="plain" aria-pressed={seen} icon={seen ? <EyeOff size={13} aria-hidden /> : <Eye size={13} aria-hidden />} onClick={() => onLook(seen ? null : version)}>
                    {seen ? "Stop looking" : "Look at it"}
                  </Button>
                )}
                <Button dense variant="plain" disabled={busy} icon={<RotateCcw size={13} aria-hidden />} onClick={() => void back(version)}>
                  Bring back
                </Button>
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/** The history behind one line, for a form or a section, which reads it only when a person opens it. */
export function HistoryLine({ label = "History", children }: { label?: string; children: () => ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" className="flex items-center gap-1.5 rounded text-[12px] font-medium text-ink-3 hover:text-ink pointer-coarse:min-h-11" aria-expanded={open} onClick={() => setOpen(!open)}>
        <HistorySymbol size={13} aria-hidden />
        {label}
        <ChevronRight size={13} aria-hidden className={open ? "rotate-90" : ""} />
      </button>
      {open && <div className="mt-2">{children()}</div>}
    </div>
  );
}

/** The items of a section that somebody deleted, each with a button that brings it back. Nothing while there are none. */
export function DeletedItems({ view, base, section, onChanged, onProblem }: { view: DesignSystemView; base: string; section: DesignSection; onChanged: () => void; onProblem: (words: string | null) => void }) {
  const gone = view.deleted.filter((each) => each.section === section);
  if (gone.length === 0) return null;
  const back = async (item: DesignDeleted) => {
    try {
      await bringBack(base, item.id, item.version);
      onProblem(null);
      onChanged();
      store.tell(`“${item.name}” is back.`);
    } catch (error) {
      onProblem((error as Error).message);
    }
  };
  const { one, many } = sectionInfo(section);
  return (
    <HistoryLine label={`${gone.length} deleted ${gone.length === 1 ? one : many}`}>
      {() => (
        <ul className="panel divide-y divide-line">
          {gone.map((item) => (
            <li key={item.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
              <span className="min-w-0 flex-1 basis-40 font-medium break-words">{item.name}</span>
              <span className="text-[12px] text-ink-3">
                Deleted {when(item.deletedAt)}
                {item.deletedBy ? ` by ${item.deletedBy}` : ""}
              </span>
              <Button dense variant="plain" icon={<RotateCcw size={13} aria-hidden />} aria-label={`Bring back ${item.name}`} onClick={() => void back(item)}>
                Bring back
              </Button>
            </li>
          ))}
        </ul>
      )}
    </HistoryLine>
  );
}
