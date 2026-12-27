import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { DB_NAME, daemonPaths, dbFile } from "@catervas/core/paths";
import { UnsafePlace, listAgentFolder, openAgentFile } from "@catervas/core/agent-files";
import { systemKeyStore } from "./keychain.js";

/**
 * A backup holds everything needed to bring Catervas back as it was: the record of
 * agents and conversations, the encrypted keys and sign-ins together with the
 * key that opens them, the shelf of skills, the skills of each group, the pictures each
 * workspace keeps, and each agent's own folder. Agents' project folders are left out: they can be large, and the code in them
 * belongs in its repository. So are the downloads that programs keep in an agent's folder and fetch again by themselves.
 *
 * Because it contains the key that opens the vault, a backup is as sensitive as
 * the Catervas folder itself and stays inside it. This holds even where the key is
 * kept in the operating system's keychain: the backup gets a copy of it in a
 * file, so that it can be put back on its own. After a restore, Catervas moves the
 * key into the keychain again at its next start.
 *
 * A backup can hold many gigabytes, and Catervas makes it while people and agents work. So no step here may hold the
 * process for long: on 22 December 2026 a copy of 51 GB in one piece stopped a whole Catervas for 15 minutes.
 *
 * A file whose bytes are the same as in the backup before the newest is not stored again: it gets a second name in the
 * new backup (a hard link). The newest itself never shares with the new one. So the two newest hold a file of their own
 * each, and a damaged place on the disk leaves a good copy in the other. Each backup stays whole on its own, whichever
 * other is deleted. Only backups ever share a file, never a backup and what Catervas or an agent works on. So nothing may
 * write to a file inside a finished backup, and a restore copies. The bytes are compared, because size and time do not
 * tell: npm gives every file the same time.
 */
export interface BackupInfo {
  name: string;
  createdAt: number;
  /** Null for a backup of an earlier version, which did not write its size down. */
  bytes: number | null;
  /** How many files could not be read, so that the backup does not hold them. */
  unread: number;
}

/** How far a backup is. */
export interface BackupProgress {
  /** Catervas first counts the files, so that it can say how much there is. */
  stage: "counting" | "copying";
  /** From 0 to 1. Always 0 while it counts. */
  done: number;
  files: number;
  totalFiles: number;
  bytes: number;
  totalBytes: number;
}

export interface BackupOptions {
  onProgress?: (progress: BackupProgress) => void;
  /** Stops the backup, which then removes what it copied. */
  signal?: AbortSignal;
  /** The free room on the disk of a folder, in bytes. A test gives its own. */
  free?: (dir: string) => number;
}

/** Top-level files and folders that are copied whole. */
const WHOLE = ["vault.enc", "vault.key", "config.json", "library", "manifests", "groups", "files"];
/** The parts of each agent's folder that are kept. */
const PER_AGENT = ["home", "skills"];
/**
 * Folders in an agent's home that hold only downloads, which a program fetches again when it needs them. They were
 * 22 of the 49 GB of the backup of 22 December 2026. Only exact places are named: a sign-in, a setting, a
 * conversation or an installed program must never be left out because its folder has a common name.
 */
export const DOWNLOADS = [
  ".cache",
  ".npm",
  ".bun/install/cache",
  ".cargo/git",
  ".cargo/registry",
  ".gradle/caches",
  ".local/share/Trash",
  ".local/share/pnpm/store",
  ".nuget/packages",
  "Library/Caches",
  "Library/pnpm/store",
  "go/pkg/mod",
];
/** The start of the name of a backup that is not finished. It has its process's number at its end. */
export const UNFINISHED = ".unfinished-";
/** What a finished backup says of itself. Backups of earlier versions do not have it. */
const ABOUT = "backup.json";
/** Room on the disk that a backup never takes. */
const SPARE = 1_000_000_000;
/** How many files are copied at once. Node reads and writes with four threads, and one stays free for the rest of Catervas. */
const AT_ONCE = 3;
/** What a file costs beside its bytes, so that the bar also moves evenly through many small files. */
const FILE_COST = 32_768;
/** Files are compared in parts of this size. */
const COMPARED_PART = 1024 * 1024;
/** The database is written to the disk in parts of this size, so that its end does not wait for all of it. */
const DATABASE_PART = 64 * 1024 * 1024;

/** The reason given to a backup that must stop because Catervas stops. What it copied is cleared away at the next start. */
const CLOSING = "closing";

/** The unfinished backups of this process. */
const own = new Set<string>();

export function backupsDir(home: string): string {
  return path.join(home, "backups");
}

function gigabytes(bytes: number): string {
  return bytes < 1_000_000_000 ? `${Math.max(1, Math.round(bytes / 1_000_000))} MB` : `${(bytes / 1_000_000_000).toFixed(1)} GB`;
}

function codeOf(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException | null)?.code;
}

/**
 * One file, folder or link to copy. `rel` is its place in an agent's home, or null anywhere else. `root` is the folder
 * it is in that an agent can change while the backup is made, or null. `earlier` is its place in the backup to share
 * with, or null where that has no such folder.
 */
interface Part {
  from: string;
  to: string;
  rel: string | null;
  root: string | null;
  earlier: string | null;
}

/** The files and folders of a backup, apart from the database. */
async function partsOf(home: string, dir: string, last: string | null): Promise<Part[]> {
  const before = (...place: string[]) => (last === null ? null : path.join(last, ...place));
  const parts: Part[] = WHOLE.map((entry) => ({
    from: path.join(home, entry),
    to: path.join(dir, entry),
    rel: null,
    root: null,
    // Every backup has its own copy of the saved keys, because all of them together are only a few KB.
    earlier: entry.startsWith("vault.") ? null : before(entry),
  }));
  const agents = path.join(home, "agents");
  for (const agentId of await fs.promises.readdir(agents).catch(() => [])) {
    for (const part of PER_AGENT) {
      const from = path.join(agents, agentId, part);
      parts.push({ from, to: path.join(dir, "agents", agentId, part), rel: part === "home" ? "" : null, root: from, earlier: before("agents", agentId, part) });
    }
  }
  return parts;
}

interface Visitor {
  folder(part: Part, mode: number): Promise<void>;
  file(part: Part, bytes: number): Promise<void>;
  link(part: Part): Promise<void>;
  /** A file or folder that is there and cannot be read. */
  unread(): void;
}

/**
 * Walk through files and folders, a few at once. Something that is gone when its turn comes is passed over, because
 * agents work during a backup. So is what cannot be copied at all, such as the socket of a program that runs.
 */
async function walk(parts: Part[], visitor: Visitor, signal?: AbortSignal): Promise<void> {
  const waiting = [...parts].reverse();
  while (waiting.length > 0) {
    signal?.throwIfAborted();
    // Each group ends before an error goes on, so that nothing still writes while the unfinished copy is removed.
    const ended = await Promise.allSettled(waiting.splice(-AT_ONCE).map((part) => visit(part, visitor)));
    for (const each of ended) {
      if (each.status === "rejected") throw each.reason;
      for (const inside of each.value) waiting.push(inside);
    }
  }
}

/** What the files of a backup need to know to be shared. `dir` is the backup that is made. */
interface Links {
  /** False once the disk refused a second name. */
  work: boolean;
  dir: string;
  newest: string;
}

const readPart = promisify(fs.read);

/** Whether two open files hold the same `size` bytes and no more. It ends at the first part that differs. */
async function sameBytes(one: number, other: number, size: number): Promise<boolean> {
  // One byte more than there was, to see that a file grew meanwhile.
  const length = Math.min(size + 1, COMPARED_PART);
  const [mine, its] = [Buffer.allocUnsafe(length), Buffer.allocUnsafe(length)];
  for (let at = 0; ; at += length) {
    const [read, itsRead] = await Promise.all([readPart(one, mine, 0, length, at), readPart(other, its, 0, length, at)]);
    if (read.bytesRead !== itsRead.bytesRead || !mine.subarray(0, read.bytesRead).equals(its.subarray(0, read.bytesRead))) return false;
    if (read.bytesRead < length) return at + read.bytesRead === size;
  }
}

/**
 * Give the file of an earlier backup a second name, when it holds the same as the file to copy. Answers whether it did.
 * Any problem here means a copy, as in the first backup.
 */
async function shareEarlier({ from, to, earlier }: Part, opened: number | null, links: Links): Promise<boolean> {
  if (earlier === null || !links.work) return false;
  let mine: number | null = null;
  let its: number | null = null;
  try {
    its = fs.openSync(earlier, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    mine = opened ?? fs.openSync(from, "r");
    const [there, now] = [fs.fstatSync(its), fs.fstatSync(mine)];
    // A person can have moved a file out of a backup by hand. What is in use is never shared.
    if (!there.isFile() || there.size !== now.size || there.mode !== now.mode || (there.ino === now.ino && there.dev === now.dev)) return false;
    // The newest can have this very file: an earlier Catervas shared with the newest, and a backup between can be deleted.
    const newest = fs.statSync(path.join(links.newest, path.relative(links.dir, to)), { throwIfNoEntry: false });
    if (newest && newest.ino === there.ino && newest.dev === there.dev) return false;
    if (!(await sameBytes(mine, its, now.size))) return false;
    // A disk that knows no second names refuses every one, so the other files are not compared for nothing.
    links.work = false;
    fs.linkSync(earlier, to);
    links.work = true;
    return true;
  } catch {
    return false;
  } finally {
    if (its !== null) fs.closeSync(its);
    if (mine !== null && opened === null) fs.closeSync(mine);
  }
}

/**
 * Copy a file, or share it with an earlier backup. One that an agent can change is opened first and then read from that
 * opening, so that a link the agent puts there meanwhile does not bring a file of this computer into the backup, and
 * with it later into the agent's folder.
 */
async function copyPart(part: Part, links: Links): Promise<void> {
  const { from, to, root } = part;
  const opened = root === null ? null : openAgentFile(root, from);
  if (root !== null && opened === null) throw Object.assign(new Error(`${from} is gone.`), { code: "ENOENT" });
  try {
    if (await shareEarlier(part, opened, links)) return;
    // Where the disk can, the copy shares its room with the file until one of them changes.
    const source = opened !== null && process.platform === "linux" ? `/proc/self/fd/${opened}` : from;
    await fs.promises.copyFile(source, to, fs.constants.COPYFILE_FICLONE);
  } finally {
    if (opened !== null) fs.closeSync(opened);
  }
}

/** Handle one file, folder or link. Answers with what is in a folder. */
async function visit(part: Part, visitor: Visitor): Promise<Part[]> {
  try {
    const stat = await fs.promises.lstat(part.from);
    // Links are copied as links, so a backup cannot pull in files from elsewhere.
    if (stat.isSymbolicLink()) await visitor.link(part);
    else if (stat.isFile()) await visitor.file(part, stat.size);
    else if (stat.isDirectory() && !(part.rel !== null && DOWNLOADS.includes(part.rel))) {
      const entries = part.root === null ? await fs.promises.readdir(part.from) : listAgentFolder(part.root, part.from).map((entry) => entry.name);
      await visitor.folder(part, stat.mode);
      const inside = part.rel === null ? () => null : (entry: string) => (part.rel ? `${part.rel}/${entry}` : entry);
      // Only a real folder: a link there can lead to what an agent works on.
      const earlier = part.earlier !== null && (await fs.promises.lstat(part.earlier).catch(() => null))?.isDirectory() ? part.earlier : null;
      return entries.map((entry) => ({ from: path.join(part.from, entry), to: path.join(part.to, entry), rel: inside(entry), root: part.root, earlier: earlier && path.join(earlier, entry) }));
    }
  } catch (error) {
    const code = codeOf(error);
    // An agent can put a link in the place of a folder meanwhile. What it leads to is not the agent's, so it is left
    // out. The same goes for a link that is none any more when it is read, or a folder that is a file now.
    const changed = error instanceof UnsafePlace || (part.root !== null && (code === "EINVAL" || code === "ENOTDIR"));
    if (code === "EACCES" || code === "EPERM" || changed) visitor.unread();
    else if (code !== "ENOENT") throw error;
  }
  return [];
}

/** Remove what backups that were cut off left behind, such as when the computer went off in the middle of one. */
export async function clearUnfinishedBackups(home: string): Promise<void> {
  for (const name of await fs.promises.readdir(backupsDir(home)).catch(() => [])) {
    if (!name.startsWith(UNFINISHED)) continue;
    const dir = path.join(backupsDir(home), name);
    const pid = Number(name.split("-").at(-1));
    if (pid === process.pid ? own.has(dir) : isAlive(pid)) continue;
    await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

function isAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return codeOf(error) === "EPERM";
  }
}

/** The backups that are finished, newest first. It reads no backup's files, because there can be a million of them. */
export function listBackups(home: string): BackupInfo[] {
  let names: string[] = [];
  try {
    names = fs.readdirSync(backupsDir(home));
  } catch {
    return [];
  }
  return names
    .filter((name) => !name.startsWith(".") && fs.existsSync(dbFile(path.join(backupsDir(home), name))))
    .map((name) => {
      const dir = path.join(backupsDir(home), name);
      try {
        const about = JSON.parse(fs.readFileSync(path.join(dir, ABOUT), "utf8")) as Omit<BackupInfo, "name">;
        return { name, createdAt: about.createdAt, bytes: about.bytes, unread: about.unread };
      } catch {
        return { name, createdAt: fs.statSync(dir).mtimeMs, bytes: null, unread: 0 };
      }
    })
    .sort((a, b) => b.createdAt - a.createdAt);
}

/**
 * Write the vault's key into a backup when it is kept in the keychain and not
 * in Catervas's folder, so that the backup can be opened on its own, on any machine.
 */
function keepKey(home: string, dir: string, key: Buffer | undefined): void {
  if (!fs.existsSync(path.join(dir, "vault.enc")) || fs.existsSync(path.join(dir, "vault.key"))) return;
  const hex = key?.toString("hex") ?? systemKeyStore(home)?.read()?.trim();
  if (!hex) {
    throw new Error(
      "The backup could not be finished: the key that opens the saved keys and sign-ins could not be read from the keychain.",
    );
  }
  fs.writeFileSync(path.join(dir, "vault.key"), hex, { mode: 0o600 });
}

/**
 * Copy the database through SQLite itself, which gives a consistent copy even while it is written to.
 *
 * SQLite starts such a copy again from its first page whenever another connection writes, so beside agents that work
 * the copy would never end. An open transaction holds one view of the database, and the copy is made from that view.
 */
async function copyDatabase(from: string, to: string, onShare: (share: number) => void, signal?: AbortSignal): Promise<void> {
  const db = new Database(from, { readonly: true });
  let out: number | null = null;
  let syncing = false;
  let next = DATABASE_PART;
  try {
    const page = db.pragma("page_size", { simple: true }) as number;
    db.exec("BEGIN");
    db.prepare("SELECT count(*) FROM sqlite_master").get();
    await db.backup(to, {
      progress: ({ totalPages, remainingPages }) => {
        signal?.throwIfAborted();
        const copied = (totalPages - remainingPages) * page;
        if (copied >= next && !syncing) {
          // Off this thread, so that SQLite finds little left to write when it closes the copy.
          next = copied + DATABASE_PART;
          syncing = true;
          out ??= fs.openSync(to, "r");
          fs.fdatasync(out, () => (syncing = false));
        }
        onShare(totalPages === 0 ? 1 : (totalPages - remainingPages) / totalPages);
        return 256;
      },
    });
  } finally {
    while (syncing) await new Promise((resolve) => setTimeout(resolve, 5));
    if (out !== null) fs.closeSync(out);
    db.close();
  }
}

/**
 * Make a backup. Safe while Catervas is running. A running Catervas passes the vault's
 * key; without it the key is read from the keychain when it is kept there.
 *
 * It grows under a name that says it is not finished, and gets its own name as the last step. So a backup in the list
 * is always a whole one.
 */
export async function createBackup(home: string, key?: Buffer, options: BackupOptions = {}): Promise<BackupInfo> {
  const { signal, onProgress } = options;
  const free = options.free ?? ((dir) => { const disk = fs.statfsSync(dir); return disk.bavail * disk.bsize; });
  await fs.promises.mkdir(backupsDir(home), { recursive: true, mode: 0o700 });
  await clearUnfinishedBackups(home);

  const createdAt = Date.now();
  const stamp = new Date(createdAt).toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
  let dir = path.join(backupsDir(home), `${UNFINISHED}${stamp}-${process.pid}`);
  for (let count = 2; own.has(dir); count++) dir = path.join(backupsDir(home), `${UNFINISHED}${stamp}-${count}-${process.pid}`);
  own.add(dir);
  try {
    const [newest, before] = listBackups(home).map((backup) => path.join(backupsDir(home), backup.name));
    const parts = await partsOf(home, dir, before ?? null);
    const links: Links = { work: true, dir, newest: newest ?? dir };
    const database = (await fs.promises.stat(daemonPaths(home).db)).size;
    const progress: BackupProgress = { stage: "counting", done: 0, files: 0, totalFiles: 0, bytes: 0, totalBytes: database };
    const say = () => onProgress?.({ ...progress });
    say();
    await walk(parts, {
      folder: async () => undefined,
      link: async () => undefined,
      unread: () => undefined,
      file: async (_part, bytes) => {
        progress.files += 1;
        progress.totalBytes += bytes;
        say();
      },
    }, signal);
    progress.totalFiles = progress.files;
    const room = free(backupsDir(home));
    if (progress.totalBytes + SPARE > room) {
      throw new Error(`There is not enough room on the disk. The backup is ${gigabytes(progress.totalBytes)}, ${gigabytes(room)} is free, and Catervas always leaves ${gigabytes(SPARE)} free.`);
    }

    Object.assign(progress, { stage: "copying", files: 0 });
    const all = progress.totalBytes + progress.totalFiles * FILE_COST;
    const step = () => {
      // Files can grow during the backup, so what is done can pass what was counted.
      progress.bytes = Math.min(progress.bytes, progress.totalBytes);
      progress.done = Math.max(progress.done, Math.min(1, (progress.bytes + Math.min(progress.files, progress.totalFiles) * FILE_COST) / all));
      say();
    };
    let unread = 0;
    let written = 0;
    await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
    await copyDatabase(daemonPaths(home).db, path.join(dir, DB_NAME), (share) => {
      progress.bytes = Math.round(database * share);
      step();
    }, signal);
    written += (await fs.promises.stat(path.join(dir, DB_NAME))).size;
    progress.bytes = database;
    await walk(parts, {
      folder: async ({ to }, mode) => {
        // Its owner can always write to it, or its files could not be put in, and it could not be removed.
        await fs.promises.mkdir(to, { recursive: true, mode: (mode & 0o777) | 0o700 });
      },
      link: async ({ from, to }) => fs.promises.symlink(await fs.promises.readlink(from), to),
      unread: () => void (unread += 1),
      file: async (part, bytes) => {
        await copyPart(part, links);
        written += bytes;
        progress.files += 1;
        progress.bytes += bytes;
        step();
      },
    }, signal);
    // A backup that cannot be opened is worse than none, because it looks like one.
    keepKey(home, dir, key);

    signal?.throwIfAborted();
    const about = { createdAt, bytes: written, unread };
    await fs.promises.writeFile(path.join(dir, ABOUT), JSON.stringify(about), { mode: 0o600 });
    let name = stamp;
    for (let count = 2; fs.existsSync(path.join(backupsDir(home), name)); count++) name = `${stamp}-${count}`;
    fs.renameSync(dir, path.join(backupsDir(home), name));
    return { name, ...about };
  } catch (error) {
    if (signal?.reason !== CLOSING) await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => undefined);
    if (codeOf(error) === "ENOSPC" || codeOf(error) === "SQLITE_FULL") {
      throw new Error("The disk became full during the backup. Catervas removed the unfinished copy. Make room on the disk, then try again.");
    }
    throw error;
  } finally {
    own.delete(dir);
  }
}

/** What the dashboard shows of the backup that is made now, or of the last one since Catervas started. */
export type BackupState =
  | { phase: "idle" }
  | ({ phase: "running"; startedAt: number } & BackupProgress)
  | { phase: "done"; backup: BackupInfo }
  | { phase: "failed"; error: string }
  | { phase: "stopped" };

/**
 * The backups that the dashboard asks for, one at a time. A backup belongs to Catervas and not to the page that
 * started it, so the person can leave the page, load it again or open a second one, and still sees how far it is.
 */
export class Backups {
  private now: BackupState = { phase: "idle" };
  private work: Promise<void> | null = null;
  private control = new AbortController();

  constructor(
    private readonly home: string,
    private readonly key: Buffer,
  ) {
    void clearUnfinishedBackups(home);
  }

  state(): BackupState {
    return this.now;
  }

  /** Start a backup, or answer with the one that is made already. */
  start(): BackupState {
    if (this.work) return this.now;
    const startedAt = Date.now();
    this.control = new AbortController();
    const { signal } = this.control;
    this.now = { phase: "running", startedAt, stage: "counting", done: 0, files: 0, totalFiles: 0, bytes: 0, totalBytes: 0 };
    this.work = createBackup(this.home, this.key, { signal, onProgress: (progress) => (this.now = { phase: "running", startedAt, ...progress }) })
      .then(
        (backup) => void (this.now = { phase: "done", backup }),
        (error: Error) => {
          this.now = signal.aborted ? { phase: "stopped" } : { phase: "failed", error: error.message };
          if (!signal.aborted) console.error("The backup was not made:", error);
        },
      )
      .finally(() => (this.work = null));
    return this.now;
  }

  /** Stop the backup that is made now, and answer when its unfinished copy is gone. */
  async stop(reason?: string): Promise<BackupState> {
    this.control.abort(reason);
    await this.work;
    return this.now;
  }

  /** Catervas stops. */
  async close(): Promise<void> {
    if (this.work) await this.stop(CLOSING);
  }
}

/** Empty an agent's home, except the downloads that the backup left out: nothing would bring them back. */
function clearHome(target: string, saved: string, rel = ""): void {
  for (const entry of fs.readdirSync(target)) {
    const place = rel ? `${rel}/${entry}` : entry;
    const here = path.join(target, entry);
    const there = fs.lstatSync(path.join(saved, entry), { throwIfNoEntry: false });
    if (DOWNLOADS.includes(place) && !there) continue;
    const leadsToDownloads = DOWNLOADS.some((each) => each.startsWith(`${place}/`));
    if (leadsToDownloads && (!there || there.isDirectory()) && fs.lstatSync(here).isDirectory()) clearHome(here, path.join(saved, entry), place);
    else fs.rmSync(here, { recursive: true, force: true });
  }
}

function copy(from: string, to: string): void {
  if (!fs.existsSync(from)) return;
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.cpSync(from, to, { recursive: true, verbatimSymlinks: true });
}

/**
 * Put a backup back. Catervas must be stopped, and so must its agents, because this
 * replaces files they have open. Workspaces are not touched.
 */
export function restoreBackup(home: string, name: string): void {
  const plain = path.basename(name);
  const dir = path.join(backupsDir(home), plain);
  // A name that starts with a dot is no backup: it leads out of the folder, or it is an unfinished one.
  if (!plain || plain.startsWith(".") || !fs.existsSync(dbFile(dir))) {
    throw new Error(`There is no backup named "${name}".`);
  }
  const paths = daemonPaths(home);
  // The database is copied beside the one in use and opened, before anything of today's is removed.
  const coming = `${paths.db}.restoring`;
  try {
    fs.copyFileSync(dbFile(dir), coming);
    const db = new Database(coming, { readonly: true });
    try {
      db.prepare("SELECT count(*) FROM sqlite_master").get();
    } finally {
      db.close();
    }
  } catch (error) {
    for (const leftover of [coming, `${coming}-wal`, `${coming}-shm`]) fs.rmSync(leftover, { force: true });
    throw new Error(`The backup "${name}" could not be opened, so nothing was changed. ${(error as Error).message}`);
  }
  for (const leftover of [paths.db, `${paths.db}-wal`, `${paths.db}-shm`, `${coming}-wal`, `${coming}-shm`]) {
    fs.rmSync(leftover, { force: true });
  }
  fs.renameSync(coming, paths.db);
  for (const entry of WHOLE) {
    fs.rmSync(path.join(home, entry), { recursive: true, force: true });
    copy(path.join(dir, entry), path.join(home, entry));
  }
  const saved = path.join(dir, "agents");
  if (fs.existsSync(saved)) {
    for (const agentId of fs.readdirSync(saved)) {
      for (const part of PER_AGENT) {
        const target = path.join(home, "agents", agentId, part);
        if (part === "home" && fs.existsSync(target)) clearHome(target, path.join(saved, agentId, part));
        else fs.rmSync(target, { recursive: true, force: true });
        copy(path.join(saved, agentId, part), target);
      }
    }
  }
}
