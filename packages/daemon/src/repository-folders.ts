import fs from "node:fs";
import path from "node:path";

/** A folder that changed less than this ago is read again, because its next change can carry the same time. */
const SETTLED_MS = 2_000;

/**
 * Finds the git repositories at the top of project folders. Every look at an agent asks for them, and all of Catervas
 * waits for the answer. So the names of a folder are read again only when the folder changed, and plain files, which
 * can be many thousands, are not looked at. Whether a folder is a repository is asked each time, because a repository
 * that begins or ends in it does not change the folder above it.
 */
export class RepositoryFolders {
  /**
   * For each project folder, when it changed last and what is in it that is not a plain file. The time is the one that
   * the system keeps by itself (ctime). A program such as rsync or tar can set the other one (mtime) back.
   */
  private readonly known = new Map<string, { changed: number; names: string[] }>();

  constructor(private readonly now: () => number = Date.now) {}

  in(folder: string): string[] {
    try {
      const changed = fs.statSync(folder).ctimeMs;
      let names = this.known.get(folder)?.changed === changed ? this.known.get(folder)!.names : null;
      if (!names) {
        names = fs.readdirSync(folder, { withFileTypes: true }).filter((entry) => !entry.isFile()).map((entry) => entry.name).sort();
        if (Math.abs(this.now() - changed) > SETTLED_MS) this.known.set(folder, { changed, names });
        else this.known.delete(folder);
      }
      return names.filter((name) => fs.existsSync(path.join(folder, name, ".git")));
    } catch {
      this.known.delete(folder);
      return [];
    }
  }
}
