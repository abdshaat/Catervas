/**
 * The copy of the database that an update makes while Catervas is stopped. A new version changes the database at its
 * first start, and the version from before cannot use it afterwards. So the way back needs the database as it was.
 *
 * It is not a backup of the workspaces: a backup copies each agent's folder too, which can be many gigabytes, and an
 * update changes nothing in there.
 */
import fs from "node:fs";
import path from "node:path";
import { daemonPaths } from "@catervas/core";

/** Room on the disk that the copy never takes. */
const SPARE = 1_000_000_000;

const folderOf = (home: string) => path.join(home, "before-update");
/** The database and the two files that SQLite keeps beside it when it was not closed in the usual way. */
const filesOf = (home: string) => ["", "-wal", "-shm"].map((end) => daemonPaths(home).db + end);

const size = (file: string) => fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0;

export async function keepData(home: string): Promise<void> {
  const folder = folderOf(home);
  await fs.promises.rm(folder, { recursive: true, force: true });
  const files = filesOf(home).filter((file) => fs.existsSync(file));
  const disk = fs.statfsSync(home);
  const needed = files.reduce((sum, file) => sum + size(file), 0);
  if (needed + SPARE > disk.bavail * disk.bsize) throw new Error("There is not enough room on the disk.");
  await fs.promises.mkdir(folder, { recursive: true, mode: 0o700 });
  // Where the disk can, the copy shares its room with the file until one of them changes.
  for (const file of files) await fs.promises.copyFile(file, path.join(folder, path.basename(file)), fs.constants.COPYFILE_FICLONE);
}

export async function returnData(home: string): Promise<void> {
  const folder = folderOf(home);
  const names = await fs.promises.readdir(folder);
  for (const file of filesOf(home)) {
    if (names.includes(path.basename(file))) await fs.promises.copyFile(path.join(folder, path.basename(file)), file, fs.constants.COPYFILE_FICLONE);
    else await fs.promises.rm(file, { force: true });
  }
  await dropData(home);
}

export async function dropData(home: string): Promise<void> {
  await fs.promises.rm(folderOf(home), { recursive: true, force: true });
}
