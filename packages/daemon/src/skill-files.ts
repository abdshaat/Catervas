import fs from "node:fs";
import path from "node:path";
import { agentPlace, listAgentFolder, openAgentFile } from "@catervas/core/agent-files";
import { CatervasError } from "./errors.js";

/**
 * The one reader of the folders that hold skills: the shelf's, the ready-made ones, an agent's copies and what an
 * agent keeps in its own home folder. An agent writes the last of these itself, and one in a container must not reach
 * this computer through them (audit of 26 November 2026, finding 10). So nothing here follows a link, and only
 * ordinary files are opened.
 */

/**
 * The folder of a skill. One that an agent can change, in its home or project folder, comes with that folder, `within`:
 * the agent can put a link in its place at any moment, and nothing outside `within` is read then.
 */
export type SkillFolder = string | { dir: string; within: string };

/** One file of a skill, by its path inside the skill's folder, always with "/" between its parts. */
export interface SkillFile {
  path: string;
  bytes: number;
}

/** A skill as its card shows it: every file, and one of them opened. */
export interface SkillContents {
  name: string;
  description: string;
  /** The instructions first, then the others by path. */
  files: SkillFile[];
  /** True when the skill holds more files than are listed. */
  more: boolean;
  /** `text` for a text, `picture` (a data address) for a picture, and neither for anything else or anything large. */
  file: SkillFile & { text: string | null; picture: string | null };
}

export const SKILL_TEXT = "SKILL.md";
/** The name of a skill's folder. */
export const SKILL_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;

const MOST_FILES = 500;
const MOST_DEPTH = 12;
const MOST_BYTES = 25 * 1024 * 1024;
const MOST_TEXT = 1024 * 1024;
const MOST_PICTURE = 3 * 1024 * 1024;
/** Downloads, records of a version program and marks of the system, which are no part of a skill. */
const LEFT_OUT = new Set(["node_modules", ".git", "__pycache__", ".venv", ".DS_Store", "Thumbs.db"]);
export const PICTURES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp" };

const partOfSkill = (name: string) => !LEFT_OUT.has(name) && !name.startsWith(".catervas-");

/** Whether `inner` is `outer` or inside it. Both are real paths. */
export function isInside(outer: string, inner: string): boolean {
  const relative = path.relative(outer, inner);
  return relative === "" || (relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative));
}

/** Open an ordinary file for reading, and nothing else: no link, and no pipe, which never ends. Null when it is none. */
function openFile(file: string, within: string | null): { descriptor: number; stat: fs.Stats } | null {
  const { O_RDONLY, O_NOFOLLOW = 0, O_NONBLOCK = 0 } = fs.constants;
  let descriptor: number;
  try {
    const opened = within === null ? fs.openSync(file, O_RDONLY | O_NOFOLLOW | O_NONBLOCK) : openAgentFile(within, file);
    if (opened === null) return null;
    descriptor = opened;
  } catch {
    return null;
  }
  const stat = fs.fstatSync(descriptor);
  if (stat.isFile()) return { descriptor, stat };
  fs.closeSync(descriptor);
  return null;
}

/** What is at a place in an agent's folder, or null too when the place is not in it any more. */
function placeOrNull(within: string, place: string): fs.Stats | null {
  try {
    return agentPlace(within, place);
  } catch {
    return null;
  }
}

/** The files of a skill's folder, without links, downloads and Catervas's own marks. */
export function listSkillFiles(folder: SkillFolder): { files: SkillFile[]; more: boolean } {
  const { dir: root, within } = typeof folder === "string" ? { dir: folder, within: null } : folder;
  const files: SkillFile[] = [];
  let more = false;
  let folders = 0;
  const walk = (dir: string, prefix: string, depth: number) => {
    let entries: fs.Dirent[];
    try {
      entries = within === null ? fs.readdirSync(dir, { withFileTypes: true }) : listAgentFolder(within, dir);
    } catch {
      return;
    }
    for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (!partOfSkill(entry.name)) continue;
      const relative = prefix + entry.name;
      if (entry.isDirectory()) {
        if (depth < MOST_DEPTH && ++folders <= MOST_FILES) walk(path.join(dir, entry.name), `${relative}/`, depth + 1);
        else more = true;
      } else if (entry.isFile()) {
        if (files.length >= MOST_FILES) {
          more = true;
          return;
        }
        const full = path.join(dir, entry.name);
        const stat = within === null ? fs.lstatSync(full, { throwIfNoEntry: false }) : placeOrNull(within, full);
        if (stat?.isFile()) files.push({ path: relative, bytes: stat.size });
      }
    }
  };
  walk(root, "", 0);
  const first = (file: SkillFile) => (file.path === SKILL_TEXT ? 0 : 1);
  files.sort((a, b) => first(a) - first(b) || (a.path < b.path ? -1 : 1));
  return { files, more };
}

/** The first bytes of one file of a skill, up to `most`, or null when there is no such file. */
function readInside(folder: SkillFolder, file: string, most: number): { bytes: Buffer; size: number; mode: number } | null {
  const { dir: root, within } = typeof folder === "string" ? { dir: folder, within: null } : folder;
  const full = path.join(root, file);
  try {
    // A folder on the way that became a link since the list was made leads elsewhere.
    if (!isInside(fs.realpathSync(root), fs.realpathSync(path.dirname(full)))) return null;
  } catch {
    return null;
  }
  const opened = openFile(full, within);
  if (!opened) return null;
  try {
    const bytes = Buffer.alloc(Math.min(opened.stat.size, most));
    let read = 0;
    while (read < bytes.length) {
      const got = fs.readSync(opened.descriptor, bytes, read, bytes.length - read, read);
      if (got === 0) break;
      read += got;
    }
    return { bytes: bytes.subarray(0, read), size: opened.stat.size, mode: opened.stat.mode };
  } finally {
    fs.closeSync(opened.descriptor);
  }
}

/** The start of a skill's instructions, which hold its name and description, or null when the folder is no skill. */
export function skillInstructions(root: SkillFolder): string | null {
  return readInside(root, SKILL_TEXT, MOST_TEXT)?.bytes.toString("utf8") ?? null;
}

/** The words of a text file, or null for a file that is no text. */
export function textOf(bytes: Buffer): string | null {
  if (bytes.includes(0)) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/** What a skill's card shows, with `file` opened, or its instructions. */
export function readSkill(root: SkillFolder, about: { name: string; description: string }, file: string = SKILL_TEXT): SkillContents {
  const { files, more } = listSkillFiles(root);
  // Only a file of the list is opened, so a path that leads anywhere else is simply not there.
  const found = files.find((each) => each.path === file);
  if (!found) throw new CatervasError(404, `The skill "${about.name}" has no file "${file}".`);
  const type = PICTURES[path.extname(file).slice(1).toLowerCase()];
  const read = found.bytes <= (type ? MOST_PICTURE : MOST_TEXT) ? readInside(root, file, type ? MOST_PICTURE : MOST_TEXT) : null;
  return {
    ...about,
    files,
    more,
    file: {
      ...found,
      text: read && !type ? textOf(read.bytes) : null,
      picture: read && type ? `data:${type};base64,${read.bytes.toString("base64")}` : null,
    },
  };
}

/** Whether two folders hold the same skill, file for file. */
export function sameSkill(one: SkillFolder, other: SkillFolder): boolean {
  const mine = listSkillFiles(one);
  const theirs = listSkillFiles(other);
  return (
    !mine.more &&
    !theirs.more &&
    mine.files.length === theirs.files.length &&
    mine.files.every((file, at) => {
      if (file.path !== theirs.files[at]!.path || file.bytes !== theirs.files[at]!.bytes) return false;
      const a = readInside(one, file.path, MOST_BYTES);
      const b = readInside(other, file.path, MOST_BYTES);
      return a !== null && b !== null && a.bytes.equals(b.bytes);
    })
  );
}

/**
 * Copy a skill into a new folder, its ordinary files only. Refused, with a sentence an agent or a person can act on:
 * a folder that is too large, and one with a file of keys, because what is on the shelf is kept as plain text and can
 * be given to any agent.
 */
export function copySkill(from: SkillFolder, to: string): void {
  const { files, more } = listSkillFiles(from);
  if (more || files.reduce((sum, file) => sum + file.bytes, 0) > MOST_BYTES) {
    throw new CatervasError(413, `This skill is too large. A skill can hold ${MOST_FILES} files and ${MOST_BYTES / 1024 / 1024} MB. Take out what the skill does not need, such as finished work or downloads.`);
  }
  const keys = files.find((file) => /(^|\/)\.env(\.(?!example$|sample$|template$)[^/]*)?$/.test(file.path));
  if (keys) {
    throw new CatervasError(400, `This skill holds the file "${keys.path}", which usually keeps keys. Take it out of the skill first, and let the skill say which keys it needs.`);
  }
  for (const file of files) {
    const read = readInside(from, file.path, MOST_BYTES);
    if (!read) continue;
    const target = path.join(to, file.path);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, read.bytes, { mode: read.mode & 0o111 ? 0o755 : 0o644 });
  }
}
