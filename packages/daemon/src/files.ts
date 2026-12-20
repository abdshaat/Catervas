import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { imageSize } from "image-size";
import { DEFAULT_OWNER, fileKind, wrongKindSentence } from "@catervas/core";
import { CatervasError } from "./errors.js";
import { newId } from "./names.js";
import type { ProjectFolder } from "./project-folder.js";
import { noLimits, type Limits, type Usage } from "./sockets.js";
import type { FileRecord, Store } from "./store.js";

/** The kinds of picture a workspace keeps. */
export type PictureType = "image/png" | "image/jpeg" | "image/webp" | "image/gif" | "image/svg+xml";

/** The most one file may hold, so one file cannot fill the disk. */
export const MAX_FILE_BYTES = 20 * 1024 * 1024;

/**
 * A file kept for a workspace: a picture a design shows, or a file an agent gave to the person with give_file.
 */
export interface WorkspaceFileSummary {
  id: string;
  groupId: string;
  name: string;
  /** What kind of file it is, as a browser is told, such as "image/png" or "application/pdf". */
  type: string;
  bytes: number;
  /** Its size as a picture, or null where the file does not say. */
  width: number | null;
  height: number | null;
  /** The name of the agent that added it, or null when the owner did. */
  addedBy: string | null;
  createdAt: number;
}

/** What the picture reader calls each kind, and the type Catervas keeps for it. */
const TYPES: Record<string, PictureType> = {
  png: "image/png",
  jpg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  svg: "image/svg+xml",
};

export const tooLarge = () => new CatervasError(413, "That picture is too large to keep; a picture may be up to 20 MB.");

/** The sentence an agent is given for a file too large to give to the person. */
const tooLargeToGive = () =>
  new CatervasError(413, "That file is larger than 20 MB, which is the most that can be given to the person. Make it smaller, or tell the person where it is in your project folder.");

/** "an Excel", "a PDF": a kind's name with the word that goes before it. */
function withArticle(label: string): string {
  return /^[aeiou]/i.test(label) ? `an ${label}` : `a ${label}`;
}

/** Whether a kept file is a picture, which a design can show. */
export function isPicture(type: string): boolean {
  return type.startsWith("image/");
}

/**
 * The header that tells a browser to save a file under its name rather than show it. The name is given twice:
 * plainly, for old browsers, with anything unusual replaced, and in full in the form that carries any letter.
 */
export function downloadDisposition(name: string): string {
  const plain = name.replace(/[^\x20-\x7e]|["\\%]/g, "_");
  const full = encodeURIComponent(name).replace(/['()*]/g, (mark) => `%${mark.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${plain}"; filename*=UTF-8''${full}`;
}

/**
 * Whether the bytes are an SVG drawing: text whose first element is `<svg`,
 * after whatever an XML file may open with. The picture reader only knows an
 * SVG that states its size near the top, and many drawings do not.
 */
function looksLikeSvg(bytes: Uint8Array): boolean {
  const opening = Buffer.from(bytes.subarray(0, 256 * 1024))
    .toString("utf8")
    .replace(/^\uFEFF/, "")
    .replace(/^(\s+|<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>\[]*(\[[\s\S]*?\])?\s*>)+/i, "");
  return /^<svg[\s>]/i.test(opening);
}

/** What a file is, read from its bytes. Its name is never trusted for this. */
function inspect(bytes: Uint8Array): { type: PictureType; width: number | null; height: number | null } {
  let found: { type?: string; width?: number; height?: number };
  try {
    found = imageSize(bytes);
  } catch {
    found = {};
  }
  let type = found.type === undefined ? undefined : TYPES[found.type];
  // A drawing with no stated size, or one that opens with a long comment, is still a picture.
  if (!type && looksLikeSvg(bytes)) type = "image/svg+xml";
  if (!type) {
    throw new CatervasError(415, "That file is not a picture Catervas can keep. It keeps PNG, JPEG, WebP, GIF and SVG pictures.");
  }
  // A file can claim any size in its opening bytes; one that no picture has is not kept.
  const whole = (value: number | undefined) =>
    typeof value === "number" && Number.isFinite(value) && value > 0 && value <= 100_000 ? Math.round(value) : null;
  return { type, width: whole(found.width), height: whole(found.height) };
}

/** A name fit to show: the last part of a path, not too long, never empty. */
function cleanName(name: string): string {
  const last = name.split(/[\\/]/).pop()!.trim();
  if (last === "") return "Picture";
  if (last.length <= 200) return last;
  // The ending says what kind of file it is, so it is kept when a long name is shortened.
  const ending = path.extname(last).slice(0, 10);
  return last.slice(0, 200 - ending.length) + ending;
}

/**
 * Where the bytes of a workspace's pictures are kept. The database lists what
 * each picture is; a piece of this kind keeps only the bytes, under the
 * workspace's id and the picture's id. On one machine the bytes are files on
 * disk; another host may keep them in a store of its own. Every method may
 * take its time, because such a store is reached over the network.
 */
export interface FileBytes {
  /** Keep the bytes under this id, whole or not at all: bytes cut short are never found. */
  write(groupId: string, id: string, bytes: Uint8Array): Promise<void>;
  /** The bytes kept under this id, to be read as they come, or null when there are none. */
  open(groupId: string, id: string): Promise<ReadableStream<Uint8Array> | null>;
  /** Forget the bytes kept under this id. Bytes that are not there are not a fault. */
  remove(groupId: string, id: string): Promise<void>;
  /** Forget every picture of a workspace. A workspace with none is not a fault. */
  removeGroup(groupId: string): Promise<void>;
}

/** Pictures kept as files on this computer, in a folder for each workspace. */
export class DiskFileBytes implements FileBytes {
  constructor(private readonly dir: string) {}

  private folder(groupId: string): string {
    return path.join(this.dir, path.basename(groupId));
  }

  /** Where a picture's bytes are on this computer. */
  pathOf(groupId: string, id: string): string {
    return path.join(this.folder(groupId), path.basename(id));
  }

  async write(groupId: string, id: string, bytes: Uint8Array): Promise<void> {
    const target = this.pathOf(groupId, id);
    fs.mkdirSync(this.folder(groupId), { recursive: true });
    // Written under another name first, so a picture cut short by a crash is never found under its id.
    const partial = `${target}.partial`;
    try {
      fs.writeFileSync(partial, bytes);
      fs.renameSync(partial, target);
    } catch (error) {
      fs.rmSync(partial, { force: true });
      throw error;
    }
  }

  async open(groupId: string, id: string): Promise<ReadableStream<Uint8Array> | null> {
    let opened: fs.promises.FileHandle;
    try {
      opened = await fs.promises.open(this.pathOf(groupId, id), "r");
    } catch {
      return null;
    }
    return Readable.toWeb(opened.createReadStream()) as ReadableStream<Uint8Array>;
  }

  async remove(groupId: string, id: string): Promise<void> {
    fs.rmSync(this.pathOf(groupId, id), { force: true });
  }

  async removeGroup(groupId: string): Promise<void> {
    fs.rmSync(this.folder(groupId), { recursive: true, force: true });
  }
}

/**
 * The pictures of every workspace. The database lists what each one is, and a
 * piece of the kind `FileBytes` keeps the bytes. A picture belongs to one
 * workspace; whoever asks for one has already been checked to be allowed into
 * that workspace.
 */
export class WorkspaceFiles {
  constructor(
    private readonly store: Store,
    private readonly bytes: FileBytes,
    /** Whether a workspace may keep another picture, and who hears that it did. Left out, every picture is kept and nobody hears. */
    private readonly sockets: { limits: Limits; usage?: Usage } = { limits: noLimits },
  ) {}

  /** Keep a picture. Its kind is read from its bytes. */
  async add(groupId: string, name: string, bytes: Uint8Array, addedBy: string | null): Promise<WorkspaceFileSummary> {
    if (bytes.length === 0) throw new CatervasError(400, "That file is empty, so there is no picture to keep.");
    if (bytes.length > MAX_FILE_BYTES) throw tooLarge();
    const { type, width, height } = inspect(bytes);
    return this.keep(groupId, cleanName(name), bytes, type, width, height, addedBy);
  }

  /**
   * Keep a copy of a file an agent gives to the person. It must be one of the kinds a person can attach in the
   * chat, by its bytes and not only its name, and at most 20 MB. Each call keeps a copy of its own, so that a
   * file given twice is two files, and a later change to the agent's file changes neither.
   */
  async give(groupId: string, name: string, bytes: Uint8Array, addedBy: string | null): Promise<WorkspaceFileSummary> {
    if (bytes.length > MAX_FILE_BYTES) throw tooLargeToGive();
    if (bytes.length === 0) throw new CatervasError(400, `"${name}" is empty. Give the person a file that holds what they asked for.`);
    const found = fileKind(name, bytes);
    switch (found.problem) {
      case "unknown":
        throw new CatervasError(415, `"${name}" is not a kind of file Catervas can give to the person. ${wrongKindSentence()} Save the result as one of those, or tell the person where the file is in your project folder.`);
      case "macros":
        throw new CatervasError(415, `"${name}" can hold macros, which are small programs inside a file, and Catervas does not give those to the person. Save it as ${found.instead} without macros, and give that.`);
      case "not-that-kind":
        throw new CatervasError(415, `"${name}" ends in ${found.kind.extension}, but the file inside is not ${withArticle(found.kind.label)} file. Save it again as a real ${found.kind.label} file, or give it a name that says what it is.`);
    }
    let width: number | null = null;
    let height: number | null = null;
    if (found.kind.group === "picture") ({ width, height } = inspect(bytes));
    return this.keep(groupId, cleanName(name), bytes, found.kind.type, width, height, addedBy);
  }

  /**
   * Copy a file of another workspace into this one, bytes and all, for a board card that moves here. `file` says
   * what the file is, as the other workspace keeps it. Answers the copy, which has an id of its own.
   */
  async copyFrom(fromGroupId: string, file: { id: string; name: string; type: string; width: number | null; height: number | null; addedBy: string | null }, toGroupId: string): Promise<WorkspaceFileSummary> {
    const stream = await this.bytes.open(fromGroupId, file.id);
    if (!stream) throw new CatervasError(404, `The file "${file.name}" could not be found, so the card was not moved.`);
    const parts: Uint8Array[] = [];
    const reader = stream.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
    }
    const bytes = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
    let at = 0;
    for (const part of parts) {
      bytes.set(part, at);
      at += part.length;
    }
    return this.keep(toGroupId, file.name, bytes, file.type, file.width, file.height, file.addedBy);
  }

  /** Forget a copy made for a move that did not happen: its bytes and its line. */
  async forget(groupId: string, fileId: string): Promise<void> {
    this.store.deleteFile(fileId);
    await this.bytes.remove(groupId, fileId);
  }

  /** Copy a file from an agent's project folder and keep it as given to the person. */
  async giveFromPath(groupId: string, file: string, folder: ProjectFolder, addedBy: string | null): Promise<WorkspaceFileSummary> {
    const read = await folder.read(file, { most: MAX_FILE_BYTES, tooLarge: tooLargeToGive, what: "a file to give to the person" });
    return this.give(groupId, read.name, read.bytes, addedBy);
  }

  private async keep(
    groupId: string,
    name: string,
    bytes: Uint8Array,
    type: string,
    width: number | null,
    height: number | null,
    addedBy: string | null,
  ): Promise<WorkspaceFileSummary> {
    if (!this.store.listGroups().some((group) => group.spec.id === groupId)) {
      throw new CatervasError(404, `There is no workspace with the id "${groupId}".`);
    }
    const verdict = await this.sockets.limits.check({ kind: "file.add", groupId, bytes: bytes.length });
    if (!verdict.allowed) throw new CatervasError(403, verdict.reason);
    const id = newId("file");
    // The bytes are kept before the picture is listed, so a listed picture always has its bytes.
    await this.bytes.write(groupId, id, bytes);
    let kept: WorkspaceFileSummary;
    try {
      kept = this.store.insertFile(
        { id, groupId, name, type, bytes: bytes.length, width, height, addedBy },
        DEFAULT_OWNER,
      ) as WorkspaceFileSummary;
    } catch (error) {
      await this.bytes.remove(groupId, id).catch(() => undefined);
      throw error;
    }
    this.sockets.usage?.record({ kind: "file.add", groupId, bytes: bytes.length, at: kept.createdAt });
    return kept;
  }

  /** Copy a picture from an agent's project folder into the workspace, so that a design can show it. */
  async addFromPath(groupId: string, file: string, folder: ProjectFolder, addedBy: string | null): Promise<WorkspaceFileSummary> {
    const read = await folder.read(file, { most: MAX_FILE_BYTES, tooLarge, what: "a picture" });
    return this.add(groupId, read.name, read.bytes, addedBy);
  }

  /** A workspace's files, pictures and given files alike, oldest first. */
  list(groupId: string): WorkspaceFileSummary[] {
    return this.store.listFiles(groupId) as WorkspaceFileSummary[];
  }

  /** One picture of this workspace. A picture of another workspace is not found. */
  get(id: string, groupId: string): WorkspaceFileSummary {
    const record: FileRecord | undefined = this.store.getFile(id);
    if (!record || record.groupId !== groupId) {
      throw new CatervasError(404, `There is no file with the id "${id}" in this workspace.`);
    }
    return record as WorkspaceFileSummary;
  }

  /** Whether this workspace keeps a picture with this id, which a design may show. A given PDF is not one. */
  has(id: string, groupId: string): boolean {
    const record = this.store.getFile(id);
    return record?.groupId === groupId && isPicture(record.type);
  }

  /** A picture's bytes, to be read as they come. */
  async open(id: string, groupId: string): Promise<ReadableStream<Uint8Array>> {
    const file = this.get(id, groupId);
    const stream = await this.bytes.open(groupId, file.id);
    if (!stream) {
      throw new CatervasError(404, `The file "${file.name}" is no longer on this computer, so it cannot be opened.`);
    }
    return stream;
  }

  /** Delete every picture of a workspace that is being deleted. */
  removeGroup(groupId: string): Promise<void> {
    return this.bytes.removeGroup(groupId);
  }
}
