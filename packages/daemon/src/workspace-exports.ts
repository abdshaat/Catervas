import { previousWake } from "@catervas/core";
import { z } from "zod";
import { CatervasError } from "./errors.js";
import { S3Bucket, type S3Place } from "./s3.js";
import type { Store } from "./store.js";
import type { Secrets, Vault } from "./vault.js";
import { buildExport, CLIENT_EXPORT_TEXT_LIMIT, clientExport, fileSafe, lockExport, lockFor, type ExportLock, type ExportSource } from "./workspace-export.js";

/*
 * Exports on a schedule: each workspace may have one, set by an Owner, into storage that speaks S3 (workspace-export.ts
 * says what goes in). In order, at each minute's check: an export whose time has come since its last one is built,
 * locked when a passphrase was set, and written under a folder named after the moment it was made. Its manifest is
 * written last, and the folder is then listed to check that every file arrived with its size. Only then is it done,
 * and the oldest exports beyond the number to keep are removed. An export missed while Catervas was off runs at the
 * next start. A failed export is tried again an hour later, and the Export settings show the failure.
 *
 * The storage's secret key is kept in the vault, like every other key, and never shown again. The passphrase is
 * never kept: only the public half of the key pair it makes.
 */

export const ExportSettingsInput = z.object({
  endpoint: z.string().trim().url("The storage's address is a web address, such as https://s3.eu-west-1.amazonaws.com.").max(300),
  region: z.string().trim().min(1).max(60).default("auto"),
  bucket: z.string().trim().min(3, "Give the bucket's name.").max(63),
  prefix: z.string().trim().max(200).default("catervas"),
  accessKeyId: z.string().trim().min(1, "Give the access key's id.").max(200),
  /** Left out to keep the secret already saved. */
  secretAccessKey: z.string().trim().min(1).max(500).optional(),
  frequency: z.enum(["daily", "weekly"]).default("daily"),
  /** For a weekly export: the day, 0 for Sunday. */
  weekday: z.number().int().min(0).max(6).default(1),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "A time is written as hours and minutes, such as 02:00.").default("02:00"),
  keep: z.number().int().min(1).max(365).default(30),
  /** A passphrase to lock the exports with, null to stop locking, left out to keep things as they are. */
  passphrase: z.string().max(500).nullable().optional(),
});

/** An export's settings as kept: everything but the secret key and the passphrase. */
export interface ExportSettings {
  endpoint: string;
  region: string;
  bucket: string;
  prefix: string;
  accessKeyId: string;
  frequency: "daily" | "weekly";
  weekday: number;
  time: string;
  keep: number;
  lock: ExportLock | null;
}

/** How a workspace's export stands, as the dashboard shows it. */
export interface ExportView {
  settings: (Omit<ExportSettings, "lock"> & { locked: boolean; secretSaved: boolean }) | null;
  lastSuccessAt: number | null;
  lastAttemptAt: number | null;
  lastError: string | null;
  /** The folder of the last export that worked, inside the bucket. */
  lastFolder: string | null;
  failures: number;
}

export interface ExportRecord {
  groupId: string;
  settings: ExportSettings;
  setBy: string | null;
  failures: number;
  lastAttemptAt: number | null;
  lastSuccessAt: number | null;
  lastError: string | null;
  lastFolder: string | null;
  noticeCard: string | null;
  createdAt: number;
}

const HOUR_MS = 60 * 60_000;
const SECRETS = "export:";
const secretName = (groupId: string) => `${SECRETS}${groupId}:secret`;

/** Forget the storage keys of workspaces that are gone. Until 27 December 2026 a deleted workspace left its key here. */
export function forgetLeftExportKeys(vault: Pick<Vault, "names" | "removePrefix">, exists: (groupId: string) => boolean): void {
  for (const name of vault.names(SECRETS)) if (!exists(name.split(":")[1]!)) vault.removePrefix(name);
}

/** The id of the notice of an export that failed three times in a row. */
export const EXPORT_NOTICE = "export-failed";

export class WorkspaceExports {
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly going = new Set<string>();

  constructor(
    private readonly store: Store,
    private readonly vault: Secrets,
    /** What a workspace's export is built from. A workspace with more text than the limit, when one is given, is refused. */
    private readonly source: (groupId: string, textLimit?: number) => Promise<ExportSource>,
    private readonly now: () => number = Date.now,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  start(everyMs = 60_000): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), everyMs);
    this.timer.unref?.();
  }

  close(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  view(groupId: string): ExportView {
    const record = this.store.getWorkspaceExport(groupId);
    if (!record) return { settings: null, lastSuccessAt: null, lastAttemptAt: null, lastError: null, lastFolder: null, failures: 0 };
    const { lock, ...rest } = record.settings;
    return {
      settings: { ...rest, locked: lock !== null, secretSaved: this.vault.has(secretName(groupId)) },
      lastSuccessAt: record.lastSuccessAt,
      lastAttemptAt: record.lastAttemptAt,
      lastError: record.lastError,
      lastFolder: record.lastFolder,
      failures: record.failures,
    };
  }

  /** Set a workspace's export. The secret key is kept in the vault; a passphrase becomes a lock and is forgotten. */
  save(groupId: string, body: unknown, personId: string | null): ExportView {
    const input = ExportSettingsInput.parse(body);
    const before = this.store.getWorkspaceExport(groupId);
    if (!input.secretAccessKey && !this.vault.has(secretName(groupId))) throw new CatervasError(400, "Give the access key's secret.");
    const lock = input.passphrase === undefined ? (before?.settings.lock ?? null) : input.passphrase === null || input.passphrase === "" ? null : lockFor(input.passphrase);
    const settings: ExportSettings = {
      endpoint: input.endpoint.replace(/\/$/, ""),
      region: input.region,
      bucket: input.bucket,
      prefix: input.prefix.replace(/^\/+|\/+$/g, ""),
      accessKeyId: input.accessKeyId,
      frequency: input.frequency,
      weekday: input.weekday,
      time: input.time,
      keep: input.keep,
      lock,
    };
    if (input.secretAccessKey) this.vault.set(secretName(groupId), input.secretAccessKey);
    this.store.saveWorkspaceExport(groupId, settings, personId, this.now());
    return this.view(groupId);
  }

  remove(groupId: string): ExportView {

    this.store.deleteWorkspaceExport(groupId);
    this.vault.removePrefix(secretName(groupId));
    return this.view(groupId);
  }

  /** Look at every workspace's export, and run those whose time has come or whose retry is due. */
  async tick(): Promise<void> {
    for (const record of this.store.listWorkspaceExports()) {
      if (this.going.has(record.groupId) || !this.due(record)) continue;
      await this.run(record.groupId).catch(() => undefined);
    }
  }

  /** Whether an export's time has come: a scheduled moment passed since its last one worked, and no retry is waiting. */
  due(record: ExportRecord): boolean {
    const now = this.now();
    const days = record.settings.frequency === "daily" ? [0, 1, 2, 3, 4, 5, 6] : [record.settings.weekday];
    const last = previousWake({ days, time: record.settings.time }, new Date(now))?.getTime() ?? null;
    if (last === null || last <= record.createdAt) return false;
    if ((record.lastSuccessAt ?? 0) >= last) return false;
    if (record.lastAttemptAt !== null && record.lastAttemptAt >= last && now - record.lastAttemptAt < HOUR_MS) return false;
    return true;
  }

  /**
   * The whole workspace as one zip file for its client, when the work ends: the same export as
   * the scheduled one, made now, never locked and written to no storage, sent as it is made (`clientExport`). It
   * holds no key, password or sign-in.
   */
  async forClient(groupId: string): Promise<{ name: string; body: ReadableStream<Uint8Array> }> {
    return clientExport(await this.source(groupId, CLIENT_EXPORT_TEXT_LIMIT), new Date(this.now()));
  }

  /** Told when a workspace's notices change, so that Waiting on you reads them again. The manager sets it. */
  noticesChanged: (groupId: string) => void = () => undefined;

  /** Make an export now, whatever the schedule says. Answers the folder it was written to. */
  async run(groupId: string): Promise<{ folder: string; files: number }> {
    const record = this.store.getWorkspaceExport(groupId);
    if (!record) throw new CatervasError(404, "This workspace has no export set up.");
    if (this.going.has(groupId)) throw new CatervasError(409, "An export of this workspace is being made already.");
    this.going.add(groupId);
    const at = this.now();
    try {
      const result = await this.write(groupId, record, at);
      this.store.noteWorkspaceExport(groupId, { at, ok: true, error: null, folder: result.folder });
      // An export that works again takes its notice away.
      if (this.store.removeWorkspaceNotice(groupId, EXPORT_NOTICE)) this.noticesChanged(groupId);
      return result;
    } catch (error) {
      const message = (error as Error).message;
      this.store.noteWorkspaceExport(groupId, { at, ok: false, error: message, folder: null });
      // The failure shows under the workspace's Export settings, and after three in a row on Waiting on you too, under
      // "From Catervas" (before threads, as a card on the board).
      const after = this.store.getWorkspaceExport(groupId);
      if (after && after.failures >= 3) {
        this.store.putWorkspaceNotice(groupId, {
          id: EXPORT_NOTICE,
          title: "The workspace's export failed three times in a row",
          text: `The last try said: ${message.slice(0, 500)} Catervas tries again every hour. Check the storage's address, bucket and keys in the Export settings. This notice goes away by itself once an export works again.`,
          action: "settings:export",
          createdAt: at,
        });
        this.noticesChanged(groupId);
      }
      throw error;
    } finally {
      this.going.delete(groupId);
    }
  }

  private async write(groupId: string, record: ExportRecord, at: number): Promise<{ folder: string; files: number }> {
    const secret = this.vault.get(secretName(groupId));
    if (!secret) throw new CatervasError(400, "The storage's secret key is missing. Give it again under the workspace's Export settings.");
    const place: S3Place = { endpoint: record.settings.endpoint, region: record.settings.region, bucket: record.settings.bucket, accessKeyId: record.settings.accessKeyId, secretAccessKey: secret };
    const bucket = new S3Bucket(place, () => new Date(this.now()), this.fetcher);
    const source = await this.source(groupId);
    const built = await buildExport(source, new Date(at));
    const ready = record.settings.lock ? lockExport(built, record.settings.lock) : built;
    const named = [record.settings.prefix, `${fileSafe(source.workspace.name, "workspace").replace(/\s+/g, "-")}-${groupId}`].filter(Boolean).join("/");
    // The workspace's name can say who a client is, so a locked export does not show it to whoever keeps the storage.
    const base = record.settings.lock ? [record.settings.prefix, groupId].filter(Boolean).join("/") : named;
    const folder = `${base}/${new Date(at).toISOString().replace(/[:.]/g, "-")}`;
    for (const [path, bytes] of ready.files) await bucket.put(`${folder}/${path}`, bytes);
    const manifest = new TextEncoder().encode(`${JSON.stringify(ready.manifest, null, 2)}\n`);
    await bucket.put(`${folder}/manifest.json`, manifest, "application/json");
    // Every file must be there, with its size, before the export counts.
    const found = new Map((await bucket.list(`${folder}/`)).map((object) => [object.key, object.size]));
    const missing = [...ready.files].filter(([path, bytes]) => found.get(`${folder}/${path}`) !== bytes.length);
    if (missing.length > 0 || found.get(`${folder}/manifest.json`) !== manifest.length) {
      throw new CatervasError(502, `The storage did not keep ${missing.length === 1 ? "one file" : `${missing.length} files`} of the export whole, such as ${missing[0]?.[0] ?? "manifest.json"}.`);
    }
    // Both folders, because the workspace possibly got its lock, or lost it, after its first exports.
    await this.prune(bucket, [...new Set([base, named, [record.settings.prefix, groupId].filter(Boolean).join("/")])], record.settings.keep);
    return { folder, files: ready.files.size + 1 };
  }

  /** Remove the oldest exports beyond the number to keep. Folders are named by the moment, so their names sort in time. */
  private async prune(bucket: S3Bucket, bases: string[], keep: number): Promise<void> {
    const objects: { key: string; folder: string; moment: string }[] = [];
    for (const base of bases) {
      for (const { key } of await bucket.list(`${base}/`)) {
        const moment = key.slice(base.length + 1).split("/")[0]!;
        objects.push({ key, folder: `${base}/${moment}`, moment });
      }
    }
    const folders = [...new Map(objects.map(({ folder, moment }) => [folder, moment]))].sort(([, a], [, b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([folder]) => folder);
    const old = new Set(folders.slice(0, Math.max(0, folders.length - keep)));
    for (const { key, folder } of objects) if (old.has(folder)) await bucket.delete(key);
  }

}
