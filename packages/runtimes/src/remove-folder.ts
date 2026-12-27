import fs from "node:fs";
import path from "node:path";
import { Worker } from "node:worker_threads";

const REMOVE = `require("node:fs").rmSync(require("node:worker_threads").workerData, { recursive: true, force: true });`;

/** How many folders are unlocked at the same time. */
const AT_ONCE = 64;

/** Remove as much of the folder as can be removed, in a second thread. */
function inThread(folder: string): Promise<void> {
  return new Promise<void>((resolve) => {
    try {
      const thread = new Worker(REMOVE, { eval: true, workerData: folder });
      thread.on("error", () => resolve());
      thread.on("exit", () => resolve());
    } catch {
      // The computer has no room for another thread.
      resolve();
    }
  });
}

/**
 * How a folder is held open. On Linux that works for a folder that nobody may read too, with a number that Node has no
 * name for. Another system leaves such a folder locked.
 */
const LINUX = process.platform === "linux";
const O_PATH = 0o10000000;
const HOLD = (LINUX ? O_PATH : fs.constants.O_RDONLY) | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW;

/**
 * Let the owner change every folder in this one. Some programs lock the folders they make: Go does so with the packages
 * it downloads, and then nothing in them can be removed. A link is never followed, so nothing outside is touched. What
 * cannot be changed is left, and the removal that follows says why.
 */
async function unlock(folder: string): Promise<void> {
  let folders: string[];
  try {
    // The way to the folder can go through a link. Below it, a link is somebody else's folder.
    folders = [path.join(await fs.promises.realpath(path.dirname(folder)), path.basename(folder))];
  } catch {
    return;
  }
  // Many at once, because a store of packages holds thousands of folders. A folder names those in it only once it is open.
  while (folders.length > 0) {
    const inside = await Promise.all(folders.splice(-AT_ONCE).map(unlockOne));
    for (const found of inside) for (const one of found) folders.push(one);
  }
}

/**
 * Let the owner change this one folder, and name the folders in it. A program of the agent can still run and put a link
 * in the place of a folder at any moment. So the folder is held open first, and the change goes to what is held, not to
 * what the path leads to by then.
 */
async function unlockOne(folder: string): Promise<string[]> {
  let held: fs.promises.FileHandle | undefined;
  try {
    held = await fs.promises.open(folder, HOLD);
    // A link higher up in the path can still have led outside.
    if (!(await isAt(held, folder))) return [];
    const mode = (await held.stat()).mode & 0o777;
    const itself = LINUX ? `/proc/self/fd/${held.fd}` : folder;
    if ((mode & 0o700) !== 0o700) await (LINUX ? fs.promises.chmod(itself, mode | 0o700) : held.chmod(mode | 0o700));
    const entries = await fs.promises.readdir(itself, { withFileTypes: true });
    return entries.filter((entry) => entry.isDirectory()).map((entry) => path.join(folder, entry.name));
  } catch {
    // It is gone, it is a link, or it belongs to somebody else.
    return [];
  } finally {
    await held?.close().catch(() => {});
  }
}

/** Whether what is held open is at this path, with no link on the way. */
async function isAt(held: fs.promises.FileHandle, folder: string): Promise<boolean> {
  if (LINUX) return (await fs.promises.readlink(`/proc/self/fd/${held.fd}`)) === folder;
  if ((await fs.promises.realpath(folder)) !== folder) return false;
  const [one, other] = await Promise.all([held.stat(), fs.promises.lstat(folder)]);
  return one.ino === other.ino && one.dev === other.dev;
}

/**
 * Remove a folder and everything in it. A project can hold 100,000 files, and Catervas would stand still for more than a
 * second while it removed them itself. So a second thread does it. It ends with Catervas, so when Catervas is killed in
 * the middle, nothing goes on removing files behind the back of the next start.
 *
 * What is left then goes the way it always did. That call also gives the error when the folder cannot be removed, and
 * what the caller does next follows it at once: nothing can come into the folder in between.
 */
export async function removeFolder(folder: string): Promise<void> {
  await inThread(folder);
  try {
    fs.rmSync(folder, { recursive: true, force: true });
    return;
  } catch (error) {
    if (!["EACCES", "EPERM"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
  }
  await unlock(folder);
  await inThread(folder);
  fs.rmSync(folder, { recursive: true, force: true });
}
