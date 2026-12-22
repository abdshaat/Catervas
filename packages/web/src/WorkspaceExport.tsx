import { Chooser } from "./Chooser";
import { request } from "./requestProgress";
import { useEffect, useState, type ReactNode } from "react";
import type { GroupView } from "@catervas/daemon";
import { mayManagePeople, type Members } from "./people";
import { Button, ConfirmButton, FIELD } from "./ui";

/*
 * A workspace's export on a schedule, on its settings tab: where it goes (storage that speaks S3), when, how many
 * are kept, and an optional passphrase. Only an Owner sees and changes it. The storage's secret key and the
 * passphrase are never shown again once saved; the passphrase is not kept at all.
 */

interface ExportView {
  settings: {
    endpoint: string;
    region: string;
    bucket: string;
    prefix: string;
    accessKeyId: string;
    frequency: "daily" | "weekly";
    weekday: number;
    time: string;
    keep: number;
    locked: boolean;
    secretSaved: boolean;
  } | null;
  lastSuccessAt: number | null;
  lastAttemptAt: number | null;
  lastError: string | null;
  lastFolder: string | null;
  failures: number;
}

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const EMPTY = { endpoint: "", region: "auto", bucket: "", prefix: "catervas", accessKeyId: "", secretAccessKey: "", frequency: "daily" as "daily" | "weekly", weekday: 1, time: "02:00", keep: 30, passphrase: "", lockChange: "keep" as "keep" | "set" | "remove" };

async function call<T>(method: string, route: string, body?: unknown): Promise<T> {
  const response = await request(route, { method, headers: body === undefined ? undefined : { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await response.json().catch(() => undefined);
  if (!response.ok) throw new Error(data?.error ?? "Something went wrong.");
  return data as T;
}

const when = (at: number) => new Date(at).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export function WorkspaceExport({ group, people }: { group: GroupView; people: Members | undefined }) {
  const [view, setView] = useState<ExportView | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [busy, setBusy] = useState<"save" | "run" | null>(null);
  const [said, setSaid] = useState<{ ok: boolean; words: string } | null>(null);
  const owner = mayManagePeople(people);

  const take = (read: ExportView) => {
    setView(read);
    if (read.settings) setForm({ ...EMPTY, ...read.settings, secretAccessKey: "", passphrase: "", lockChange: "keep" });
  };
  useEffect(() => {
    if (owner) void call<ExportView>("GET", `/api/groups/${group.id}/export`).then(take, () => setView(null));
  }, [group.id, owner]);

  if (!owner) return <p className="text-[13px] text-ink-3">Only an Owner of {group.name} can set up its export.</p>;
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change });

  const save = async () => {
    setBusy("save");
    setSaid(null);
    try {
      const { secretAccessKey, passphrase, lockChange, ...rest } = form;
      const read = await call<ExportView>("PUT", `/api/groups/${group.id}/export`, {
        ...rest,
        ...(secretAccessKey.trim() && { secretAccessKey: secretAccessKey.trim() }),
        ...(lockChange === "set" && { passphrase }),
        ...(lockChange === "remove" && { passphrase: null }),
      });
      take(read);
      setSaid({ ok: true, words: "Saved. The export runs at the time you chose." });
    } catch (error) {
      setSaid({ ok: false, words: (error as Error).message });
    } finally {
      setBusy(null);
    }
  };
  const runNow = async () => {
    setBusy("run");
    setSaid(null);
    try {
      const made = await call<{ folder: string; files: number; view: ExportView }>("POST", `/api/groups/${group.id}/export/run`);
      take(made.view);
      setSaid({ ok: true, words: `Exported ${made.files} files to ${made.folder}.` });
    } catch (error) {
      setSaid({ ok: false, words: (error as Error).message });
      void call<ExportView>("GET", `/api/groups/${group.id}/export`).then(take, () => undefined);
    } finally {
      setBusy(null);
    }
  };

  const field = (label: string, input: ReactNode, hint?: string) => (
    <label className="block space-y-1">
      <span className="text-[12px] font-medium text-ink-2">{label}</span>
      {input}
      {hint && <span className="block text-[12px] text-ink-3">{hint}</span>}
    </label>
  );

  return (
    <div className="space-y-4 text-[13px]">
      <p className="text-ink-2">
        A full copy of {group.name} goes into storage your company owns: pages as text files, the board, jobs and files. It holds no passwords, keys or
        sign-ins. Amazon S3, Cloudflare R2, Backblaze and Wasabi all work.
      </p>
      {view?.settings && (
        <p className={view.failures > 0 ? "text-fail-ink" : "text-ink-2"}>
          {view.lastSuccessAt ? `Last export: ${when(view.lastSuccessAt)}, to ${view.lastFolder}.` : "No export has been made yet."}
          {view.failures > 0 && view.lastError ? ` The last ${view.failures === 1 ? "try" : `${view.failures} tries`} failed: ${view.lastError}` : ""}
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        {field("Storage address", <input className={`${FIELD} w-full`} value={form.endpoint} placeholder="https://s3.eu-west-1.amazonaws.com" onChange={(event) => set({ endpoint: event.target.value })} />)}
        {field("Region", <input className={`${FIELD} w-full`} value={form.region} onChange={(event) => set({ region: event.target.value })} />, 'Cloudflare R2 takes "auto".')}
        {field("Bucket", <input className={`${FIELD} w-full`} value={form.bucket} onChange={(event) => set({ bucket: event.target.value })} />)}
        {field("Folder in the bucket", <input className={`${FIELD} w-full`} value={form.prefix} onChange={(event) => set({ prefix: event.target.value })} />)}
        {field("Access key id", <input className={`${FIELD} w-full`} value={form.accessKeyId} autoComplete="off" onChange={(event) => set({ accessKeyId: event.target.value })} />)}
        {field(
          "Access key secret",
          <input type="password" className={`${FIELD} w-full`} value={form.secretAccessKey} autoComplete="new-password" placeholder={view?.settings?.secretSaved ? "Saved. Type a new one to change it." : ""} onChange={(event) => set({ secretAccessKey: event.target.value })} />,
          "Kept in Catervas's locked store and never shown again.",
        )}
      </div>
      <div className="flex flex-wrap items-end gap-3">
        {field(
          "How often",
          <Chooser
            look="field"
            label="How often"
            value={form.frequency}
            onChange={(next) => set({ frequency: next as "daily" | "weekly" })}
            choices={[{ value: "daily", name: "Every day" }, { value: "weekly", name: "Every week" }]}
          />,
        )}
        {form.frequency === "weekly" &&
          field(
            "On",
            <Chooser
              look="field"
              label="On"
              value={String(form.weekday)}
              onChange={(next) => set({ weekday: Number(next) })}
              choices={DAYS.map((name, index) => ({ value: String(index), name }))}
            />,
          )}
        {field("At", <input type="time" className={`${FIELD} w-28`} value={form.time} onChange={(event) => event.target.value && set({ time: event.target.value })} />)}
        {field("Keep the newest", <input type="number" min={1} max={365} className={`${FIELD} w-20`} value={form.keep} onChange={(event) => set({ keep: Number(event.target.value) || 30 })} />)}
      </div>
      <fieldset className="space-y-2 rounded-lg border border-line p-3">
        <legend className="px-1 text-[12px] font-medium text-ink-2">Passphrase</legend>
        <p className="text-[12px] text-ink-3">
          {view?.settings?.locked ? "Exports are locked with a passphrase." : "Exports are not locked."} With a passphrase, nobody can open an export without it, Catervas included. Catervas does not keep it, so a lost
          passphrase means exports nobody can open.
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-1.5">
            <input type="radio" name="lock" checked={form.lockChange === "keep"} onChange={() => set({ lockChange: "keep" })} />
            Keep as it is
          </label>
          <label className="flex items-center gap-1.5">
            <input type="radio" name="lock" checked={form.lockChange === "set"} onChange={() => set({ lockChange: "set" })} />
            {view?.settings?.locked ? "Use a new passphrase" : "Lock with a passphrase"}
          </label>
          {view?.settings?.locked && (
            <label className="flex items-center gap-1.5">
              <input type="radio" name="lock" checked={form.lockChange === "remove"} onChange={() => set({ lockChange: "remove" })} />
              Stop locking
            </label>
          )}
        </div>
        {form.lockChange === "set" && (
          <input type="password" aria-label="Passphrase" placeholder="At least 12 characters" autoComplete="new-password" className={`${FIELD} w-full`} value={form.passphrase} onChange={(event) => set({ passphrase: event.target.value })} />
        )}
      </fieldset>
      {said && <p className={said.ok ? "text-ink-2" : "text-fail-ink"}>{said.words}</p>}
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" disabled={busy !== null} onClick={() => void save()}>
          {busy === "save" ? "Saving…" : view?.settings ? "Save changes" : "Set up the export"}
        </Button>
        {view?.settings && (
          <Button disabled={busy !== null} onClick={() => void runNow()}>
            {busy === "run" ? "Exporting…" : "Export now"}
          </Button>
        )}
        {view?.settings && (
          <ConfirmButton confirmLabel="Stop exporting" question="Exports already in your storage stay there." onConfirm={() => void call<ExportView>("DELETE", `/api/groups/${group.id}/export`).then((read) => (setView(read), setForm(EMPTY)))}>
            Stop exporting
          </ConfirmButton>
        )}
      </div>
    </div>
  );
}
