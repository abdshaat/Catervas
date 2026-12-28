/**
 * The copy of the data that Catervas makes before another version of it changes that data, and the way back.
 *
 * Every start compares the layout of the data with the one that the starting version knows. So the copy is made
 * however the new version came: the Update button and `catervas update`, the desktop app, or `git pull`. A version that
 * leaves the layout as it is gets no copy, because the earlier one can go on with the data as it is, and a copy of
 * much data takes a while: 10 seconds for 3 GB (owner, 26 December 2026). A start counts as good once
 * Catervas worked for a moment (`confirmUpdate`). When it ends before that, the program that started it brings the
 * copy back, where there is one, and starts the earlier version again.
 *
 * It holds the database and the saved keys, which are what a start can change. The agents' own folders are left out:
 * agents go on during an update, and what they did meanwhile must stay. What they said is not lost either, because
 * the runner of each keeps its events in a journal, and Catervas reads there on from the last one in the database.
 */
import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { dbFile } from "@catervas/core/paths";

/** An update that nobody knows to work yet. */
export interface UnprovenUpdate {
  /** The version that worked before, or null for one that left no name (0.1.12 and earlier). */
  from: string | null;
  to: string;
  at: number;
  /** How often the new version was started since. */
  tries: number;
}

interface State {
  /** The version that worked last on this data. */
  version?: string;
  waiting?: UnprovenUpdate;
}

export interface CopyOptions {
  /** The free room on the disk of a folder, in bytes. A test gives its own. */
  free?: (dir: string) => number;
  say?: (line: string) => void;
}

/** Room on the disk that the copy never takes. */
const SPARE = 1_000_000_000;
/** The end of a copy's name. Settings counts such files as copies, and offers to delete old ones (storage.ts). */
const COPY = ".before-update";

const stateFile = (home: string) => path.join(home, "before-update.json");
/** What is copied: each file and its copy. */
const files = (home: string) => [dbFile(home), path.join(home, "vault.enc")].map((file) => ({ file, copy: `${file}${COPY}` }));
const freeRoom = (dir: string) => {
  const disk = fs.statfsSync(dir);
  return disk.bavail * disk.bsize;
};
const gigabytes = (bytes: number) => `${(bytes / 1_000_000_000).toFixed(1)} GB`;

function read(home: string): State {
  try {
    const state = JSON.parse(fs.readFileSync(stateFile(home), "utf8")) as State | null;
    return typeof state === "object" && state !== null ? state : {};
  } catch {
    return {};
  }
}

function write(home: string, state: State): void {
  const file = stateFile(home);
  fs.writeFileSync(`${file}.new`, JSON.stringify(state), { mode: 0o600 });
  fs.renameSync(`${file}.new`, file);
}

const sizeOf = (file: string) => fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0;

/** Why the copy does not fit on the disk, in words for the person, or null when it does. */
export function roomForUpdate(home: string, free: (dir: string) => number = freeRoom): string | null {
  const needs = sizeOf(dbFile(home)) + sizeOf(`${dbFile(home)}-wal`) + sizeOf(path.join(home, "vault.enc"));
  if (needs === 0) return null;
  const room = free(home);
  return needs + SPARE <= room ? null : `The copy needs ${gigabytes(needs + SPARE)}, and ${gigabytes(room)} is free.`;
}

/**
 * Copy the data before `version` opens it, when its layout is another one than this version knows. `layout` is the
 * number of steps it knows. With the same layout only the update is written down, so that it still has to prove itself.
 * Nothing else may have the database open. Answers whether a good copy is there. Without room for one it goes on all
 * the same, as a full disk must not lock a person out of their work.
 */
export function keepBeforeUpdate(home: string, version: string, layout: number, options: CopyOptions = {}): boolean {
  const say = options.say ?? ((line: string) => console.error(line));
  const database = dbFile(home);
  if (!fs.existsSync(database)) return false;
  const state = read(home);
  const before = state.waiting;
  const worked = state.version !== undefined && { version: state.version };
  const open = new Database(database);
  try {
    const steps = open.pragma("user_version", { simple: true }) as number;
    if (!before && state.version === version && steps >= layout) return false;
    // A copy that is there belongs to an update that is not proven, and can be the only good one. So it is kept below.
    // Data with more steps than this version knows is copied too: an earlier version writes to it without knowing them.
    if (steps === layout && !(before && fs.existsSync(`${database}${COPY}`))) {
      // An older copy goes first: brought back, it would replace the work since then.
      for (const { copy } of files(home)) for (const file of [copy, `${copy}.new`]) fs.rmSync(file, { force: true });
      const again = before?.to === version;
      write(home, { ...worked, waiting: again ? { ...before, tries: before.tries + 1 } : { from: state.version ?? null, to: version, at: Date.now(), tries: 1 } });
      return false;
    }
    // What the journal beside the database still holds goes into it first, so that one file is the whole of it.
    open.pragma("wal_checkpoint(TRUNCATE)");
  } finally {
    open.close();
  }

  const copied = files(home).every(({ file, copy }) => fs.existsSync(copy) || !fs.existsSync(file));
  // The same version tries again. What is there now can be half changed, so the first copy stays the good one. Only a
  // version that writes its name here tells that nobody worked in between.
  if (before && before.to === version && before.from !== null && copied) {
    write(home, { ...state, waiting: { ...before, tries: before.tries + 1 } });
    return true;
  }
  // Somebody can have worked with an earlier version since that try, so what is there now is copied. The first copy is
  // kept beside it, for a person who needs it.
  if (before) {
    for (const { copy } of files(home)) if (fs.existsSync(copy) && !fs.existsSync(`${copy}-first`)) fs.renameSync(copy, `${copy}-first`);
  }
  const waiting: UnprovenUpdate = { from: state.version ?? null, to: version, at: Date.now(), tries: 1 };
  try {
    const problem = roomForUpdate(home, options.free);
    if (problem) throw new Error(`There is not enough room on the disk. ${problem}`);
    for (const { copy } of files(home)) fs.rmSync(copy, { force: true });
    // Said before the copy is made, because much data takes a while, and who started Catervas must know to wait. Until
    // the copy has its name, the data is as it was.
    write(home, { ...worked, waiting });
    for (const { file, copy } of files(home).reverse()) {
      if (!fs.existsSync(file)) continue;
      const fresh = `${copy}.new`;
      // Where the disk can, the copy shares its room with the file until one of them changes.
      fs.copyFileSync(file, fresh, fs.constants.COPYFILE_FICLONE);
      fs.chmodSync(fresh, 0o600);
      fs.renameSync(fresh, copy);
    }
  } catch (error) {
    for (const { copy } of files(home)) for (const file of [copy, `${copy}.new`]) fs.rmSync(file, { force: true });
    // No update waits, so nothing is brought back from a copy that is not there.
    write(home, { ...worked });
    say(`Catervas ${version} starts without a copy of your data from before the update: ${(error as Error).message}`);
    return false;
  }
  say(`Catervas copied its data before version ${version} opens it for the first time.`);
  return true;
}

/** Whether a copy of the data from before the last update is there. */
export function copyBeforeUpdate(home: string): boolean {
  return fs.existsSync(`${dbFile(home)}${COPY}`);
}

/** The version that runs works. From here on its data is the person's work, and nothing brings the copy back. */
export function confirmUpdate(home: string, version: string): void {
  const state = read(home);
  if (state.version !== version || state.waiting) write(home, { version });
  // The copy of the saved keys goes, because it would keep each key and sign-in that the person deletes from now on.
  // The copy of the database stays until the person deletes it in Settings, Storage.
  const keys = `${path.join(home, "vault.enc")}${COPY}`;
  for (const copy of [keys, `${keys}-first`]) fs.rmSync(copy, { force: true });
}

/** The version that worked last on this data, or null when it left no name. */
export function workedVersion(home: string): string | null {
  return read(home).version ?? null;
}

/** The update that is not known to work yet, or null. */
export function unprovenUpdate(home: string): UnprovenUpdate | null {
  return read(home).waiting ?? null;
}

/**
 * Put the data back as it was before an update that did not work. Catervas must not run. Answers false when there is
 * nothing to put back: no such update waits, it left the layout of the data as it was, or it ended before its copy was
 * whole, and so before it opened the data.
 */
export function bringBack(home: string): boolean {
  const { waiting } = read(home);
  const [database] = files(home);
  if (!waiting) return false;
  const back = { ...(waiting.from !== null && { version: waiting.from }) };
  // The database is copied last, so without its copy the new version did not come to the data, or it kept its layout.
  if (!fs.existsSync(database!.copy)) {
    write(home, back);
    return false;
  }
  // The journal belongs to the database that goes. Beside the older one it would damage it.
  for (const leftover of ["-wal", "-shm"]) fs.rmSync(`${database!.file}${leftover}`, { force: true });
  for (const { file, copy } of files(home)) if (fs.existsSync(copy)) fs.renameSync(copy, file);
  write(home, back);
  return true;
}
