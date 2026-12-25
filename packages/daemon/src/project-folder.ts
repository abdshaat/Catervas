import fs from "node:fs";
import path from "node:path";
import { CatervasError } from "./errors.js";

/** One file read from an agent's project folder: the last part of its name, and its bytes. */
export interface ReadFile {
  name: string;
  bytes: Uint8Array;
}

/**
 * Reads a file an agent names from its own project folder. This is the one place where the workspace's tools
 * (add_picture and give_file) reach into that folder. On a person's own computer it reads the disk; the cloud
 * gives a piece of its own, because there the folder is inside the agent's container.
 */
export interface ProjectFolder {
  /**
   * The file at `file`, a path the agent gave, absolute as the agent sees it or starting from its project folder.
   * Refused, with a sentence the agent can act on: a path that leads outside the project folder, also through a
   * link; anything that is not an ordinary file; and a file of more than `most` bytes, with `tooLarge`'s error.
   * `what` names what the file is for in those sentences, such as "a picture".
   */
  read(file: string, options: { most: number; tooLarge: () => Error; what: string }): Promise<ReadFile>;
  /** The names of the ordinary files in a folder of the project, or none when the folder is not there or leads outside. */
  names(folder: string): Promise<string[]>;
}

/** An agent's project folder on this computer. `seen` is where the agent itself sees it, which differs in a container. */
export class DiskProjectFolder implements ProjectFolder {
  constructor(
    private readonly root: string,
    private readonly seen: string = root,
  ) {}

  async names(folder: string): Promise<string[]> {
    try {
      const root = fs.realpathSync(this.root);
      const real = fs.realpathSync(path.resolve(root, folder));
      if (real !== root && !real.startsWith(root + path.sep)) return [];
      return fs.readdirSync(real, { withFileTypes: true }).flatMap((each) => (each.isFile() ? [each.name] : [])).sort();
    } catch {
      return [];
    }
  }

  async read(file: string, { most, tooLarge, what }: { most: number; tooLarge: () => Error; what: string }): Promise<ReadFile> {
    let asked = file;
    // An agent in a container names the file as it sees it; the same file is in its project folder on this computer.
    const seen = this.seen.replace(/\/+$/, "");
    if (seen !== "" && seen !== this.root && (asked === seen || asked.startsWith(`${seen}/`))) {
      asked = path.join(this.root, asked.slice(seen.length));
    }
    const resolved = path.resolve(this.root, asked);
    let real: string;
    try {
      real = fs.realpathSync(resolved);
    } catch {
      throw new CatervasError(404, `There is no file at "${file}" in your project folder.`);
    }
    const inside = path.relative(fs.realpathSync(this.root), real);
    if (inside === "" || inside === ".." || inside.startsWith(".." + path.sep) || path.isAbsolute(inside)) {
      throw new CatervasError(403, `"${file}" is not inside your project folder. ${capital(what)} can only come from a file inside your project folder.`);
    }
    // Opened once and then read through that opening, so that what was checked is what is read.
    // A link put in its place meanwhile is not followed, and a pipe, which never ends, is not waited for.
    const { O_RDONLY, O_NOFOLLOW = 0, O_NONBLOCK = 0 } = fs.constants;
    let opened: number;
    try {
      opened = fs.openSync(real, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
    } catch {
      throw new CatervasError(404, `There is no file at "${file}" in your project folder.`);
    }
    try {
      const stat = fs.fstatSync(opened);
      if (stat.isDirectory()) throw new CatervasError(400, `"${file}" is a folder. Name the file inside it.`);
      if (!stat.isFile()) throw new CatervasError(400, `"${file}" is not an ordinary file, so it cannot be used as ${what}.`);
      if (stat.size > most) throw tooLarge();
      const bytes = fs.readFileSync(opened);
      // The file may have grown between the look at its size and the reading.
      if (bytes.length > most) throw tooLarge();
      return { name: path.basename(resolved), bytes };
    } finally {
      fs.closeSync(opened);
    }
  }
}

function capital(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
