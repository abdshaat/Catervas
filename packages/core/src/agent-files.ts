import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/*
 * The one way in which Catervas reads, writes, lists and deletes inside a folder that an agent can change: its home
 * folder, its project folder and its run folder. An agent in a container can put a link, a pipe or a folder of
 * another name there at any moment, also between two calls of Catervas, and Catervas runs outside the container with
 * the person's own rights. So everything here takes the folder that is trusted, `root`, and a place inside it:
 *
 * - a place that a link leads out of `root` is refused, and a link that stays inside is allowed;
 * - only ordinary files are opened, and nothing waits, as the opening of a pipe does;
 * - a file is read up to a limit;
 * - a file is written beside its place and then moved there, so a link at that place is replaced and not followed;
 * - nothing is deleted through a link: the link itself goes.
 *
 * What was checked is what is used. On Linux a folder is opened once, the system says where the opened folder really
 * is, and the work then goes through that opening (`/proc/self/fd`), so a folder that is changed for a link later
 * changes nothing. Other systems have no such way in Node.js: there the real path is checked before and after.
 */

/** A place that leads out of the agent's folder, or that is no ordinary file or folder. */
export class UnsafePlace extends Error {
  override name = "UnsafePlace";
}

const { O_RDONLY = 0, O_WRONLY = 1, O_CREAT = 0, O_EXCL = 0, O_DIRECTORY = 0, O_NOFOLLOW = 0, O_NONBLOCK = 0 } = fs.constants ?? {};

let openingsAt: string | null | undefined;
/** Where the system shows what is open, or null. Asked at the first use: this file is also loaded where there are no files. */
function openings(): string | null {
  if (openingsAt === undefined) openingsAt = process.platform === "linux" && fs.existsSync("/proc/self/fd") ? "/proc/self/fd" : null;
  return openingsAt;
}

/** The most that a file is read of, unless the caller says otherwise. */
const MOST_BYTES = 16 * 1024 * 1024;

const codeOf = (error: unknown): string | undefined => (error as NodeJS.ErrnoException | null)?.code;
const isGone = (error: unknown): boolean => codeOf(error) === "ENOENT" || codeOf(error) === "ENOTDIR";

function isInside(outer: string, inner: string): boolean {
  const relative = path.relative(outer, inner);
  return relative === "" || (relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative));
}

const leadsOut = (place: string) => new UnsafePlace(`${place} leads outside the agent's own folder, so Catervas does not use it.`);

/** `place` as a path from `root`. It can be given as such, or as a full path, also one below the real path of `root`. */
function within(root: string, place: string): string {
  const full = path.resolve(root, place);
  if (isInside(root, full)) return path.relative(root, full);
  let realRoot: string | null = null;
  try {
    realRoot = fs.realpathSync(root);
  } catch {
    // Not there yet, so nothing has a path below it.
  }
  if (realRoot === null || !isInside(realRoot, full)) throw leadsOut(place);
  return path.relative(realRoot, full);
}

/** Refuse an opening that is not really inside `realRoot`. `asked` is the path it was opened by. */
function checkOpening(realRoot: string, opened: number, asked: string): string {
  const shown = openings();
  if (shown) {
    const real = fs.readlinkSync(`${shown}/${opened}`);
    if (!isInside(realRoot, real)) throw leadsOut(asked);
    return real;
  }
  const real = fs.realpathSync(asked);
  if (!isInside(realRoot, real)) throw leadsOut(asked);
  const there = fs.statSync(real);
  const mine = fs.fstatSync(opened);
  if (there.ino !== mine.ino || there.dev !== mine.dev) throw leadsOut(asked);
  return real;
}

/** A folder that is open and was found inside the agent's folder. */
class OpenFolder {
  private constructor(
    private readonly realRoot: string,
    private readonly opened: number,
    private readonly real: string,
  ) {}

  /** Open a folder by its path, and close it again when it is not inside `realRoot`. */
  static open(realRoot: string, folder: string, flags = 0): OpenFolder {
    let opened: number;
    try {
      opened = fs.openSync(folder, O_RDONLY | O_DIRECTORY | O_NONBLOCK | flags);
    } catch (error) {
      if (codeOf(error) === "ELOOP") throw leadsOut(folder);
      throw error;
    }
    try {
      return new OpenFolder(realRoot, opened, checkOpening(realRoot, opened, folder));
    } catch (error) {
      fs.closeSync(opened);
      throw error;
    }
  }

  /** The path by which something directly in this folder is reached. */
  at(name: string): string {
    if (name === "" || name === "." || name === ".." || name.includes("/") || name.includes(path.sep)) throw leadsOut(name);
    return openings() ? `${openings()}/${this.opened}/${name}` : path.join(this.real, name);
  }

  /** What is directly in this folder. */
  entries(): fs.Dirent[] {
    const entries = fs.readdirSync(openings() ? `${openings()}/${this.opened}` : this.real, { withFileTypes: true });
    this.stillThere();
    return entries;
  }

  names(): string[] {
    return this.entries().map((entry) => entry.name);
  }

  /** Give Catervas the right to change what is in this folder. */
  allowChange(): void {
    fs.fchmodSync(this.opened, 0o700);
  }

  /** Where there is no way through the opening: look again that the path still leads to the same folder. */
  stillThere(): void {
    if (!openings()) checkOpening(this.realRoot, this.opened, this.real);
  }

  /** A folder directly in this one. A link there is not followed. */
  inside(name: string): OpenFolder {
    return OpenFolder.open(this.realRoot, this.at(name), O_NOFOLLOW);
  }

  close(): void {
    fs.closeSync(this.opened);
  }
}

/** Open the folder at `place`, made first where `make` is given. Null when it is not there. */
function openFolder(root: string, place: string, make = false): OpenFolder | null {
  const relative = within(root, place);
  if (make) fs.mkdirSync(root, { recursive: true });
  let realRoot: string;
  try {
    realRoot = fs.realpathSync(root);
    return OpenFolder.open(realRoot, path.join(realRoot, relative));
  } catch (error) {
    if (!isGone(error)) throw error;
    if (!make) return null;
    if (codeOf(error) === "ENOTDIR") throw new UnsafePlace(`${path.join(root, relative)} is not a folder, so Catervas cannot write there.`);
  }
  // Made one after the other, each through the opening of the one it is in.
  const above = openFolder(root, path.dirname(relative), true)!;
  try {
    const name = path.basename(relative);
    try {
      fs.mkdirSync(above.at(name));
    } catch (error) {
      if (codeOf(error) !== "EEXIST") throw error;
    }
    above.stillThere();
    // A link that leads nowhere is there for the making, and yet is no folder.
    return above.inside(name);
  } catch (error) {
    if (codeOf(error) === "ENOTDIR") throw leadsOut(path.join(root, relative));
    throw error;
  } finally {
    above.close();
  }
}

/**
 * Work in a folder inside the agent's folder, made first where it is not there. `work` is given the path by which a
 * name in that folder is reached. The path holds only while `work` goes on.
 */
export async function inAgentFolder<T>(root: string, place: string, work: (at: (name: string) => string) => Promise<T>): Promise<T> {
  const folder = openFolder(root, place, true)!;
  try {
    return await work((name) => {
      folder.stillThere();
      return folder.at(name);
    });
  } finally {
    folder.close();
  }
}

/** Make a folder, and the ones above it, where they are not there yet. */
export function makeAgentFolder(root: string, place: string): void {
  openFolder(root, place, true)!.close();
}

/**
 * Open an ordinary file for reading, or null when there is none. The caller closes it. Anything else, such as a pipe
 * or a file that a link outside leads to, is refused.
 */
export function openAgentFile(root: string, place: string): number | null {
  const relative = within(root, place);
  let realRoot: string;
  let opened: number;
  try {
    realRoot = fs.realpathSync(root);
    const real = fs.realpathSync(path.join(realRoot, relative));
    if (!isInside(realRoot, real)) throw leadsOut(place);
    opened = fs.openSync(real, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
    try {
      checkOpening(realRoot, opened, real);
      if (!fs.fstatSync(opened).isFile()) throw new UnsafePlace(`${place} is not an ordinary file, so Catervas does not read it.`);
    } catch (error) {
      fs.closeSync(opened);
      throw error;
    }
    return opened;
  } catch (error) {
    if (isGone(error)) return null;
    // A socket cannot be opened, and a link was put there since the look at the real path.
    if (codeOf(error) === "ENXIO" || codeOf(error) === "ELOOP") throw new UnsafePlace(`${place} is not an ordinary file, so Catervas does not read it.`);
    throw error;
  }
}

/** Read an ordinary file whole, or null when there is none. One with more than `most` bytes is refused. */
export function readAgentFile(root: string, place: string, most = MOST_BYTES): Buffer | null {
  const opened = openAgentFile(root, place);
  if (opened === null) return null;
  try {
    const tooLarge = () => new UnsafePlace(`${place} is larger than ${most} bytes, so Catervas does not read it.`);
    const { size } = fs.fstatSync(opened);
    if (size > most) throw tooLarge();
    // One byte more than there was, to see that the file grew meanwhile.
    const bytes = Buffer.allocUnsafe(size + 1);
    let read = 0;
    while (read < bytes.length) {
      const got = fs.readSync(opened, bytes, read, bytes.length - read, read);
      if (got === 0) break;
      read += got;
    }
    if (read > most) throw tooLarge();
    return bytes.subarray(0, Math.min(read, size));
  } finally {
    fs.closeSync(opened);
  }
}

/** The same as a text. */
export function readAgentText(root: string, place: string, most?: number): string | null {
  return readAgentFile(root, place, most)?.toString("utf8") ?? null;
}

/** The same for what an agent may have changed into anything: null too when it is no ordinary file inside the folder. */
export function readAgentTextIfSafe(root: string, place: string, most?: number): string | null {
  try {
    return readAgentText(root, place, most);
  } catch {
    return null;
  }
}

/**
 * Write a file whole, with the folders above it. It is written beside its place under a name of its own and then
 * moved there, so nobody reads half a file, and a link or a pipe at its place is replaced.
 */
export function writeAgentFile(root: string, place: string, data: string | Uint8Array, mode = 0o644): void {
  const relative = within(root, place);
  const folder = openFolder(root, path.dirname(relative), true)!;
  try {
    const temporary = `.catervas-${randomBytes(6).toString("hex")}.tmp`;
    const opened = fs.openSync(folder.at(temporary), O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, mode);
    try {
      try {
        fs.writeFileSync(opened, data);
      } finally {
        fs.closeSync(opened);
      }
      folder.stillThere();
      fs.renameSync(folder.at(temporary), folder.at(path.basename(relative)));
    } catch (error) {
      fs.rmSync(folder.at(temporary), { force: true });
      throw error;
    }
  } finally {
    folder.close();
  }
}

/** What is at a place, itself and not what a link there leads to. Null when nothing is there. */
export function agentPlace(root: string, place: string): fs.Stats | null {
  const relative = within(root, place);
  if (relative === "") return fs.statSync(root, { throwIfNoEntry: false }) ?? null;
  const folder = openFolder(root, path.dirname(relative));
  if (!folder) return null;
  try {
    return fs.lstatSync(folder.at(path.basename(relative)), { throwIfNoEntry: false }) ?? null;
  } finally {
    folder.close();
  }
}

/** What is directly in a folder: nothing when the folder is not there. */
export function listAgentFolder(root: string, place: string): fs.Dirent[] {
  const folder = openFolder(root, place);
  if (!folder) return [];
  try {
    return folder.entries();
  } finally {
    folder.close();
  }
}

/**
 * A mark of a folder and all that is in it, or null when it is not there. It changes with every change to a file, a folder or
 * a link in there. No file is opened: the system notes when each last changed, and no program can set that time back.
 */
export function agentFolderMark(root: string, place: string): string | null {
  const top = openFolder(root, place);
  if (!top) return null;
  const mark = createHash("sha256");
  const add = (folder: OpenFolder, at: string) => {
    try {
      for (const name of folder.names().sort()) {
        const found = fs.lstatSync(folder.at(name), { bigint: true });
        mark.update(`${at}/${name}\0${found.dev} ${found.ino} ${found.mode} ${found.size} ${found.mtimeNs} ${found.ctimeNs}\n`);
        if (found.isDirectory()) add(folder.inside(name), `${at}/${name}`);
      }
      folder.stillThere();
    } finally {
      folder.close();
    }
  };
  add(top, "");
  return mark.digest("hex");
}

/** Delete one thing in an open folder: a folder with all that is in it, and of a link only the link. Stops after each. */
function* removing(folder: OpenFolder, name: string): Generator<void, boolean> {
  const found = fs.lstatSync(folder.at(name), { throwIfNoEntry: false });
  if (!found) return false;
  folder.stillThere();
  if (found.isDirectory()) {
    const inner = folder.inside(name);
    try {
      // Some programs, such as Go, take the right to change their downloads away.
      if ((found.mode & 0o200) === 0) inner.allowChange();
      for (const each of inner.names()) yield* removing(inner, each);
    } finally {
      inner.close();
    }
    folder.stillThere();
    fs.rmdirSync(folder.at(name));
  } else {
    try {
      fs.unlinkSync(folder.at(name));
    } catch (error) {
      if (!isGone(error)) throw error;
    }
  }
  yield;
  return true;
}

/** Delete a file, a link or a whole folder. Says whether anything was there. */
export function removeAgentPlace(root: string, place: string): boolean {
  const relative = within(root, place);
  if (relative === "") throw leadsOut(place);
  const folder = openFolder(root, path.dirname(relative));
  if (!folder) return false;
  try {
    const work = removing(folder, path.basename(relative));
    for (;;) {
      const step = work.next();
      if (step.done) return step.value;
    }
  } finally {
    folder.close();
  }
}

/** The same for a folder that can hold very many files: everybody else's work goes on meanwhile. */
export async function removeLargeAgentPlace(root: string, place: string): Promise<boolean> {
  const relative = within(root, place);
  if (relative === "") throw leadsOut(place);
  const folder = openFolder(root, path.dirname(relative));
  if (!folder) return false;
  try {
    const work = removing(folder, path.basename(relative));
    for (let count = 1; ; count++) {
      const step = work.next();
      if (step.done) return step.value;
      if (count % 50 === 0) await new Promise((resolve) => setImmediate(resolve));
    }
  } finally {
    folder.close();
  }
}

/**
 * Copy a folder of Catervas's own, such as a skill, into the agent's folder. `from` is trusted: a link in it is made
 * again as a link to the same place, as the copying of Node.js does it.
 */
export function copyToAgentFolder(from: string, root: string, place: string): void {
  makeAgentFolder(root, place);
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const source = path.join(from, entry.name);
    const target = path.join(within(root, place), entry.name);
    if (entry.isDirectory()) copyToAgentFolder(source, root, target);
    else if (entry.isFile()) writeAgentFile(root, target, fs.readFileSync(source), fs.statSync(source).mode & 0o777);
    else if (entry.isSymbolicLink()) {
      const folder = openFolder(root, path.dirname(target), true)!;
      try {
        fs.symlinkSync(path.resolve(from, fs.readlinkSync(source)), folder.at(entry.name));
      } finally {
        folder.close();
      }
    }
  }
}
