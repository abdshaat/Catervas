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
 * Let the owner change every folder in this one. Some programs lock the folders they make: Go does so with the packages
 * it downloads, and then nothing in them can be removed. A link is never followed, so nothing outside is touched. What
 * cannot be changed is left, and the removal that follows says why.
 */
async function unlock(folder: string): Promise<void> {
  const folders = [folder];
  // Many at once, because a store of packages holds thousands of folders. A folder names those in it only once it is open.
  while (folders.length > 0) {
    const inside = await Promise.all(folders.splice(-AT_ONCE).map(unlockOne));
    for (const found of inside) folders.push(...found);
  }
}

/** Let the owner change this one folder, and name the folders in it. */
async function unlockOne(folder: string): Promise<string[]> {
  try {
    const found = await fs.promises.lstat(folder);
    if (!found.isDirectory()) return [];
    if ((found.mode & 0o700) !== 0o700) await fs.promises.chmod(folder, (found.mode & 0o777) | 0o700);
    const entries = await fs.promises.readdir(folder, { withFileTypes: true });
    return entries.filter((entry) => entry.isDirectory()).map((entry) => path.join(folder, entry.name));
  } catch {
    // It is gone, or it belongs to somebody else.
    return [];
  }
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
