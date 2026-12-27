import fs from "node:fs";
import path from "node:path";
import { listAgentFolder, openAgentFile } from "@catervas/core/agent-files";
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
      return listAgentFolder(this.root, folder).flatMap((each) => (each.isFile() ? [each.name] : [])).sort();
    } catch {
      return [];
    }
  }

  async read(file: string, { most, tooLarge, what }: { most: number; tooLarge: () => Error; what: string }): Promise<ReadFile> {
    let asked = file;
    // An agent in a container names the file as it sees it; the same file is in its project folder on this computer.
    const seen = this.seen.replace(/(?<!\/)\/+$/, "");
    if (seen !== "" && seen !== this.root && (asked === seen || asked.startsWith(`${seen}/`))) {
      asked = path.join(this.root, asked.slice(seen.length));
    }
    const resolved = path.resolve(this.root, asked);
    let realRoot = this.root;
    try {
      realRoot = fs.realpathSync(this.root);
    } catch {
      // No project folder yet, so there is no file in it either.
    }
    const outside = () => new CatervasError(403, `"${file}" is not inside your project folder. ${capital(what)} can only come from a file inside your project folder.`);
    let real: string;
    try {
      real = fs.realpathSync(resolved);
    } catch {
      // A place outside is refused as such, so that nobody takes the answer for "there is no such file": an agent in a container can have one there.
      if (!holds(this.root, resolved) && !holds(realRoot, resolved)) throw outside();
      throw new CatervasError(404, `There is no file at "${file}" in your project folder.`);
    }
    if (!holds(realRoot, real)) throw outside();
    const found = fs.statSync(real, { throwIfNoEntry: false });
    if (found?.isDirectory()) throw new CatervasError(400, `"${file}" is a folder. Name the file inside it.`);
    if (found && !found.isFile()) throw new CatervasError(400, `"${file}" is not an ordinary file, so it cannot be used as ${what}.`);
    // Opened once and then read through that opening, so that what was checked is what is read. What the agent puts in
    // its place meanwhile, such as a link in place of a folder on the way, is not followed.
    let opened: number | null = null;
    try {
      opened = openAgentFile(this.root, real);
    } catch {
      // Not the file that was looked at any more.
    }
    if (opened === null) throw new CatervasError(404, `There is no file at "${file}" in your project folder.`);
    try {
      const stat = fs.fstatSync(opened);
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

/** Whether `place` is inside `folder`, and not the folder itself. */
function holds(folder: string, place: string): boolean {
  const inside = path.relative(folder, place);
  return inside !== "" && inside !== ".." && !inside.startsWith(".." + path.sep) && !path.isAbsolute(inside);
}

function capital(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
