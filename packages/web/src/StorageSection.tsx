import { HardDrive, RefreshCw, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { OldDays, OldKind, StorageView } from "@catervas/daemon";
import { OLD_WORDS, PART_WORDS, chosenOld, cleanedWords, deleteOldQuestion, oldThingsWords, sizeWords, whenWords } from "./globalSettingsLogic";
import { Section } from "./Settings";
import { store } from "./store";
import { Button, ConfirmButton } from "./ui";

const AGES: OldDays[] = [30, 60];

/**
 * How much room Catervas takes on this computer, and the deletion of what is old (owner, 22 December 2026). The
 * measuring and the deletion belong to Catervas and not to this page, so both are there again after a reload.
 */
export function StorageSection({ onDeleted }: { onDeleted: () => void }) {
  const [view, setView] = useState<StorageView | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [days, setDays] = useState<OldDays>(30);
  // Conversations are the only thing here that people read again, so the person ticks them themselves.
  const [chosen, setChosen] = useState<ReadonlySet<OldKind>>(new Set<OldKind>(["copies", "backups", "downloads"]));
  const deleted = useRef(onDeleted);
  deleted.current = onDeleted;
  const busy = view !== null && (view.measuring || view.cleaning !== null);

  const ask = async () => {
    const next = await store.storage();
    setFailed("error" in next ? next.error : null);
    if (!("error" in next)) setView(next);
    return "error" in next ? null : next;
  };
  useEffect(() => {
    void ask().then(async (now) => {
      // The first visit measures by itself. After that the numbers stay until the person asks again.
      if (now && now.at === null && !now.measuring && !now.cleaning) setView((await store.measureStorage()) ?? now);
    });
  }, []);
  useEffect(() => {
    if (!busy) return;
    let over = false;
    let timer: ReturnType<typeof setTimeout>;
    const next = () => (timer = setTimeout(() => void ask().then(() => !over && next()), 700));
    next();
    return () => {
      over = true;
      clearTimeout(timer);
    };
  }, [busy]);
  const cleaning = view?.cleaning ?? null;
  const wasCleaning = useRef(false);
  useEffect(() => {
    if (wasCleaning.current && !cleaning) {
      deleted.current();
      store.readConversationsAgain();
    }
    wasCleaning.current = cleaning !== null;
  }, [cleaning !== null]);

  const things = view?.old?.[days] ?? null;
  const sum = things ? chosenOld(things, chosen) : null;
  const largest = Math.max(1, ...(view?.parts ?? []).map((each) => each.bytes ?? 0));
  const share = cleaning && cleaning.total > 0 ? Math.min(99, Math.floor((cleaning.done / cleaning.total) * 100)) : null;

  return (
    <>
      <Section
        title="Data on this computer"
        icon={<HardDrive size={15} aria-hidden />}
        hint="How much Catervas and your agents keep in Catervas's folder."
        info="Catervas counts the room that each file takes on the disk. A file that has several names counts one time. Large project folders take a while, so their number comes last."
      >
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <p className="tabular text-[20px] font-semibold tracking-tight">{view && view.parts.some((each) => each.bytes !== null) ? sizeWords(view.total) : "…"}</p>
          <p role="status" className="min-w-0 flex-1 text-[12px] text-ink-3">
            {failed ? "" : !view || view.measuring ? "Catervas measures its data. You can leave this page." : view.at !== null ? `Measured ${whenWords(view.at).replace(/^T/, "t").replace(/^Y/, "y")}` : ""}
          </p>
          <Button variant="quiet" dense icon={<RefreshCw size={14} aria-hidden />} disabled={busy} onClick={async () => setView((await store.measureStorage()) ?? view)}>
            Measure again
          </Button>
        </div>
        {(failed ?? view?.problem) && (
          <p role="alert" className="mt-2 text-[13px] text-fail-ink">
            Catervas could not measure its data. {failed ?? view?.problem}
          </p>
        )}
        <ul className="mt-3 space-y-2.5" aria-label="What takes room">
          {(view?.parts ?? []).map(({ part, bytes }) => (
            <li key={part} className="text-[13px]">
              <span className="flex items-baseline gap-3">
                <span className="min-w-0 flex-1 font-medium">{PART_WORDS[part].label}</span>
                <span className="tabular text-ink-2">{bytes === null ? "…" : sizeWords(bytes)}</span>
              </span>
              <span aria-hidden className="mt-1 block h-1 overflow-hidden rounded-full bg-active">
                <span className="block h-full rounded-full bg-ink-3 transition-[width] duration-500" style={{ width: `${((bytes ?? 0) / largest) * 100}%` }} />
              </span>
              <span className="mt-1 block text-[12px] text-ink-3">{PART_WORDS[part].about}</span>
            </li>
          ))}
        </ul>
      </Section>

      <Section
        title="Delete old data"
        icon={<Trash2 size={15} aria-hidden />}
        hint="Choose an age, then what goes. You see the amount before anything is deleted."
        info="Pages and other artifacts, keys and sign-ins, project folders and the newest backup always stay. So does each conversation that waits for you or holds open work. The records that an agent's program keeps of a conversation go with it."
      >
        <div role="radiogroup" aria-label="Older than" className="flex flex-wrap items-center gap-2 text-[13px]">
          <span className="text-ink-2">Older than</span>
          {AGES.map((age) => (
            <label key={age} className="flex cursor-pointer items-center gap-1.5 rounded-md border border-line px-2.5 py-1.5 has-checked:border-line-strong has-checked:bg-active has-focus-visible:outline-2 has-focus-visible:outline-focus pointer-coarse:py-2.5">
              <input type="radio" name="old-days" checked={days === age} disabled={cleaning !== null} onChange={() => setDays(age)} />
              {age} days
            </label>
          ))}
        </div>
        <ul className="mt-3 divide-y divide-line" aria-label="What to delete">
          {(things ?? []).map((each) => (
            <li key={each.kind}>
              <label className={`flex items-start gap-2.5 py-2 text-[13px] ${each.count === 0 ? "text-ink-3" : "cursor-pointer"}`}>
                <input
                  type="checkbox"
                  className="mt-[3px] shrink-0"
                  checked={chosen.has(each.kind) && each.count > 0}
                  disabled={each.count === 0 || cleaning !== null}
                  onChange={() =>
                    setChosen((now) => {
                      const next = new Set(now);
                      if (!next.delete(each.kind)) next.add(each.kind);
                      return next;
                    })
                  }
                />
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{OLD_WORDS[each.kind].label}</span>
                  <span className="block text-[12px] text-ink-3">{oldThingsWords(each)}</span>
                </span>
                <span className="tabular shrink-0 text-ink-2">{sizeWords(each.bytes)}</span>
              </label>
            </li>
          ))}
        </ul>
        {!things && !failed && <p className="mt-3 text-[13px] text-ink-3">Catervas looks for old data…</p>}
        {cleaning ? (
          <div className="mt-3 max-w-xl">
            <p className="flex items-center gap-3 text-[13px] font-medium">
              <span className="min-w-0 flex-1">{share === null ? "Catervas looks for old data…" : "Catervas deletes the old data…"}</span>
              <span className="tabular text-ink-2">{share === null ? "" : `${share}%`}</span>
            </p>
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-active" role="progressbar" aria-label="Deletion of old data" aria-valuemin={0} aria-valuemax={100} aria-valuenow={share ?? undefined}>
              <div className={`h-full rounded-full ${share === null ? "animate-pulse bg-line-strong" : "bg-run transition-[width] duration-500"}`} style={{ width: share === null ? "100%" : `${Math.max(1, share)}%` }} />
            </div>
          </div>
        ) : (
          sum && (
            <div className="mt-3 flex flex-wrap items-center gap-3">
              {sum.count > 0 ? (
                <ConfirmButton
                  key={`${days} ${sum.kinds.join(" ")}`}
                  variant="plain"
                  question={deleteOldQuestion(things!, chosen)}
                  confirmLabel={`Delete ${sizeWords(sum.bytes)}`}
                  onConfirm={async () => setView((await store.deleteOldData(days, sum.kinds)) ?? view)}
                >
                  Delete {sizeWords(sum.bytes)}…
                </ConfirmButton>
              ) : (
                <p className="text-[13px] text-ink-3">{things!.some((each) => each.count > 0) ? "Tick what to delete." : `Nothing is older than ${days} days.`}</p>
              )}
            </div>
          )
        )}
        <p role="status" className={`max-w-prose text-[13px] text-ink-2 ${view?.cleaned && !cleaning ? "mt-2" : ""}`}>
          {view?.cleaned && !cleaning ? cleanedWords(view.cleaned) : ""}
        </p>
      </Section>
    </>
  );
}
