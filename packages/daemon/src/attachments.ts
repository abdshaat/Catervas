import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  MAX_ATTACHMENTS,
  MAX_ATTACHMENT_BYTES,
  VIDEO_OPENING_BYTES,
  attachmentBytesProblem,
  attachmentKind,
  attachmentLimit,
  attachmentNoteLine,
  attachmentProblem,
  attachmentSize,
  safeAttachmentName,
  tooLargeSentence,
  tooManySentence,
  type AttachmentGroup,
} from "@catervas/core";
import { UnsafePlace, agentPlace, inAgentFolder, listAgentFolder, writeAgentFile } from "@catervas/core/agent-files";
import { CatervasError } from "./errors.js";

/** Where in an agent's project folder the files a person attaches are kept. */
export const ATTACHMENTS_FOLDER = "attachments";

/**
 * A file a person attached, checked and waiting among the uploads: the name their computer gave it, where it
 * waits, and its size. It is named by its place and not held in memory, because a video can be large.
 */
export interface AttachmentFile {
  name: string;
  path: string;
  bytes: number;
}

export interface SavedAttachment {
  /** The name the person's file had, as it is shown in the chat. */
  name: string;
  /** Where the file is, inside the project folder, such as `attachments/3f9a1c2b/notes.md`. */
  relative: string;
  /** Its size in bytes. */
  bytes: number;
}

/**
 * "Save these files as attachments for this agent." This is the one piece that writes a person's files into an
 * agent's project folder. `FolderAttachments` writes the disk.
 */
export interface AttachmentDrop {
  save(agentId: string, files: AttachmentFile[]): Promise<SavedAttachment[]>;
}

/** Attachments written straight into each agent's project folder on this computer. */
export class FolderAttachments implements AttachmentDrop {
  constructor(private readonly folderOf: (agentId: string) => string) {}

  async save(agentId: string, files: AttachmentFile[]): Promise<SavedAttachment[]> {
    return saveAttachments(this.folderOf(agentId), files);
  }
}

/** The folder of one attached file, as `saveAttachments` names it. */
const ONE_ATTACHMENT = /^[0-9a-f]{8}$/;

/**
 * Keep an attached file out of git: a contract or a list of customers must not reach GitHub because the agent added
 * all files to a commit (29 December 2026). The mark sits in the file's own folder, which Catervas made, so the
 * project's `.gitignore` stays as it is, and so does a folder "attachments" that the project itself has.
 */
function keepOutOfGit(workspace: string, folder: string): void {
  writeAgentFile(workspace, path.join(ATTACHMENTS_FOLDER, folder, ".gitignore"), "# Catervas keeps attached files out of git.\n*\n");
}

/** Do the same for the files that a person attached before Catervas did so by itself. A file that git already holds stays there. */
export function keepAttachmentsOutOfGit(workspace: string): void {
  try {
    for (const entry of listAgentFolder(workspace, ATTACHMENTS_FOLDER)) {
      if (!entry.isDirectory() || !ONE_ATTACHMENT.test(entry.name)) continue;
      if (!agentPlace(workspace, path.join(ATTACHMENTS_FOLDER, entry.name, ".gitignore"))) keepOutOfGit(workspace, entry.name);
    }
  } catch (error) {
    // The agent starts all the same: its attachments folder can lead elsewhere, or the disk can be full.
    console.error(`Could not keep the attached files in ${workspace} out of git: ${(error as Error).message}`);
  }
}

/**
 * Copy each file into a folder of its own inside the agent's project folder. Each was checked when it was
 * uploaded, and has waited outside every agent's folder since. The name a person's computer gave is never used as
 * a path: it is cut to its last part and cleaned, and the folder around it is made by Catervas. An attachments folder
 * that leads outside the project folder, such as one the agent replaced with a link, is not written to.
 */
export async function saveAttachments(workspace: string, files: AttachmentFile[]): Promise<SavedAttachment[]> {
  if (files.length > MAX_ATTACHMENTS) throw new CatervasError(400, tooManySentence());
  fs.mkdirSync(workspace, { recursive: true });
  const saved: SavedAttachment[] = [];
  for (const file of files) {
    const folder = randomBytes(4).toString("hex");
    const name = safeAttachmentName(file.name);
    try {
      keepOutOfGit(workspace, folder);
      await inAgentFolder(workspace, path.join(ATTACHMENTS_FOLDER, folder), (at) => fs.promises.copyFile(file.path, at(name), fs.constants.COPYFILE_EXCL));
    } catch (error) {
      if (error instanceof UnsafePlace) throw new CatervasError(400, "The agent's attachments folder leads outside its project folder, so nothing was saved.");
      diskFull(error);
    }
    saved.push({ name: file.name, relative: path.posix.join(ATTACHMENTS_FOLDER, folder, name), bytes: file.bytes });
  }
  return saved;
}

/** Say in plain words that a file did not fit on the disk; any other fault goes on as it is. */
function diskFull(error: unknown): never {
  if ((error as { code?: string }).code !== "ENOSPC") throw error;
  throw new CatervasError(507, "The disk of this computer is full, so the file was not saved. Make some room, then try again.");
}

/** A name fit to show in the note: one line, without the marks the note itself uses to separate its parts. */
function shownName(name: string): string {
  return name.replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, " ").trim() || "file";
}

/**
 * The lines added to a message, telling the agent which files came with it and where they are. An agent in a
 * workspace is told to give a changed file back with give_file; one in no workspace has no such tool, and is told
 * to say where the result is instead.
 */
export function attachmentNote(saved: SavedAttachment[], projectFolder: string, canGive: boolean): string {
  const lines = saved.map((file) =>
    attachmentNoteLine({ name: shownName(file.name), size: attachmentSize(file.bytes), path: path.posix.join(projectFolder, file.relative) }),
  );
  const one = saved.length === 1;
  const video = saved.some((file) => attachmentKind(file.name)?.group === "video");
  return [
    `The person attached ${one ? "this file" : "these files"} to the message. Read ${one ? "it" : "them"} before you answer:`,
    ...lines,
    // Most models see still pictures only, and none can read a video as text.
    ...(video
      ? [
          "If you cannot play a video, use ffprobe and ffmpeg to learn its length and save still pictures from it, then look at those. If ffmpeg is missing, tell the person, and install it only if they agree. Still pictures hold no sound, so say so when the answer needs what is said in the video.",
        ]
      : []),
    `Git ignores ${one ? "this file" : "these files"} where ${one ? "it is" : "they are"}. If the project needs ${one ? "it" : "one"}, such as a picture for a page, copy it to a place of its own in the project.`,
    canGive
      ? "If you change a file, save the result under a new name beside it and give it to the person with give_file. Never overwrite the file the person sent."
      : "If you change a file, save the result under a new name beside it and say in your reply where it is. Never overwrite the file the person sent.",
  ].join("\n");
}

/** A file uploaded for a message that has not been sent yet, as the chat is told of it. */
export interface UploadView {
  id: string;
  name: string;
  bytes: number;
  group: AttachmentGroup;
}

/** One piece of a file that comes in several calls, as from a phone, whose calls are too small for a whole file. */
export interface UploadPart {
  name: string;
  /** The size of the whole file. */
  size: number;
  /** Where in the file this piece begins. */
  at: number;
}

interface UploadRecord {
  agentId: string;
  name: string;
  bytes: number;
  createdAt: number;
}

/** How long an uploaded file waits for the message it was meant for, before it is removed. */
export const UPLOAD_LIFETIME_MS = 24 * 60 * 60 * 1000;
/** How often the uploads are looked through for ones nobody used. */
const SWEEP_EVERY_MS = 60 * 60 * 1000;
const UPLOAD_ID = /^[0-9a-f]{24}$/;
/** How many files may come in pieces at the same time. */
const MOST_PARTED = 40;
const BEGIN_AGAIN = "The file did not arrive whole, so it was not attached. Attach it again.";

/**
 * Write a body to a new file as it comes, and give its size. When the disk takes no more, the rest is still read
 * and let go, because an answer given while the browser is sending is lost, and the person would not learn why.
 */
async function writePieces(file: string, body: AsyncIterable<Uint8Array>, most: number): Promise<number> {
  const out = await fs.promises.open(file, "wx", 0o600);
  let bytes = 0;
  let failed: unknown = null;
  try {
    for await (const piece of body) {
      bytes += piece.byteLength;
      if (bytes > most) throw new CatervasError(413, tooLargeSentence(most));
      if (failed === null) await out.appendFile(piece).catch((error: unknown) => (failed = error));
    }
  } finally {
    await out.close();
  }
  if (failed !== null) throw failed;
  return bytes;
}

/** What of a kept file says its kind: the opening of a video, and the whole of any other, which is small. */
async function openingOf(file: string, name: string, bytes: number): Promise<Uint8Array> {
  if (attachmentKind(name)?.group !== "video") return fs.promises.readFile(file);
  const opened = await fs.promises.open(file, "r");
  try {
    const opening = Buffer.alloc(Math.min(bytes, VIDEO_OPENING_BYTES));
    await opened.read(opening, 0, opening.length, 0);
    return opening;
  } finally {
    await opened.close();
  }
}

/**
 * Files a person uploaded while writing a message, waiting for the message that names them. The chat uploads
 * each file on its own, as raw bytes, as soon as it is attached, and the message then names the ids it got back,
 * so that no one request carries more than one file. Each file is checked when it arrives, so a refusal is shown
 * at once. A file is kept here, outside every agent's folder, until its message is sent, also when that
 * message waits for a busy agent; one that no message used is removed after a day. What is kept survives a restart of Catervas.
 */
export class Uploads {
  private timer: NodeJS.Timeout | null = null;
  /** The files that come in pieces, by the id that their sender gave, each with what is here. */
  private readonly parted = new Map<string, { agentId: string; name: string; size: number; have: number }>();

  constructor(
    private readonly folder: string,
    private readonly now: () => number = Date.now,
    /** The files that wait with a message for a busy agent, however long that takes. */
    private readonly waiting: () => ReadonlySet<string> = () => new Set(),
  ) {}

  /**
   * Keep a file for a message to come as it arrives, piece by piece, so that a video is never whole in memory.
   * A file that says it is over its kind's limit, or that is of no accepted kind, is refused before it is read.
   * `declared` is the size the sender says it has, where it says one.
   */
  async receive(agentId: string, name: string, body: AsyncIterable<Uint8Array>, declared: number | undefined): Promise<UploadView> {
    const most = attachmentLimit(name);
    const early = attachmentProblem(name, 0);
    if (early) throw new CatervasError(400, early);
    if (declared !== undefined && declared > most) throw new CatervasError(413, tooLargeSentence(most));
    this.sweep();
    fs.mkdirSync(this.folder, { recursive: true, mode: 0o700 });
    const id = randomBytes(12).toString("hex");
    const file = path.join(this.folder, id);
    try {
      const bytes = await writePieces(file, body, most);
      const problem = attachmentBytesProblem(name, await openingOf(file, name, bytes), bytes);
      if (problem) throw new CatervasError(400, problem);
      return this.keep(agentId, id, name, bytes);
    } catch (error) {
      this.remove(id);
      // The browser went away while it was sending, which is no fault of Catervas.
      if ((error as { code?: string }).code === "ECONNRESET") throw new CatervasError(400, "The file did not arrive whole, so it was not attached. Attach it again.");
      return diskFull(error);
    }
  }

  /** Check a file that is already in memory, as one from Slack or Discord is, and keep it for a message to come. */
  take(agentId: string, name: string, bytes: Uint8Array): UploadView {
    const problem = attachmentBytesProblem(name, bytes);
    if (problem) throw new CatervasError(400, problem);
    this.sweep();
    fs.mkdirSync(this.folder, { recursive: true, mode: 0o700 });
    const id = randomBytes(12).toString("hex");
    fs.writeFileSync(path.join(this.folder, id), bytes, { flag: "wx", mode: 0o600 });
    return this.keep(agentId, id, name, bytes.byteLength);
  }

  /**
   * Take one piece of a file. The sender names the file with an id of its own, so that a piece whose answer was lost
   * can be sent again: the answer says how much is here, and the sender goes on from there. The last piece gives the
   * file as `receive` does. Everything here happens in one go, so two calls never write the same file at once.
   */
  part(agentId: string, id: string, { name, size, at }: UploadPart, piece: Uint8Array): { have: number } | UploadView {
    if (!UPLOAD_ID.test(id)) throw new CatervasError(400, BEGIN_AGAIN);
    const whole = this.record(id);
    if (whole) {
      if (whole.agentId !== agentId || whole.name !== name || whole.bytes !== size) throw new CatervasError(409, BEGIN_AGAIN);
      return { id, name, bytes: size, group: attachmentKind(name)!.group };
    }
    let part = this.parted.get(id);
    const file = path.join(this.folder, id);
    if (!part) {
      // Also after a restart of Catervas, which forgets what came before it.
      if (at !== 0) return { have: 0 };
      const problem = attachmentProblem(name, size, MAX_ATTACHMENT_BYTES);
      if (problem) throw new CatervasError(size > MAX_ATTACHMENT_BYTES ? 413 : 400, problem);
      this.sweep();
      // The one that waits longest for its next piece makes room. Its sender, if there is one, begins it again.
      const [oldest] = this.parted.keys();
      if (this.parted.size >= MOST_PARTED && oldest !== undefined) {
        this.parted.delete(oldest);
        this.remove(oldest);
      }
      fs.mkdirSync(this.folder, { recursive: true, mode: 0o700 });
      fs.rmSync(file, { force: true });
      part = { agentId, name, size, have: 0 };
      this.parted.set(id, part);
    }
    if (part.agentId !== agentId || part.name !== name || part.size !== size) throw new CatervasError(409, BEGIN_AGAIN);
    if (at !== part.have) return { have: part.have };
    if (at + piece.byteLength > size || (piece.byteLength === 0 && size > 0)) throw new CatervasError(400, BEGIN_AGAIN);
    try {
      fs.writeFileSync(file, piece, { flag: at === 0 ? "wx" : "a", mode: 0o600 });
      part.have += piece.byteLength;
      // The last to get a piece stands last.
      this.parted.delete(id);
      if (part.have < size) {
        this.parted.set(id, part);
        return { have: part.have };
      }
      const problem = attachmentBytesProblem(name, fs.readFileSync(file), size);
      if (problem) throw new CatervasError(400, problem);
      return this.keep(agentId, id, name, size);
    } catch (error) {
      this.parted.delete(id);
      this.remove(id);
      return diskFull(error);
    }
  }

  /** List a file whose bytes are here, which makes it one that a message can name. */
  private keep(agentId: string, id: string, name: string, bytes: number): UploadView {
    const record: UploadRecord = { agentId, name, bytes, createdAt: this.now() };
    fs.writeFileSync(path.join(this.folder, `${id}.json`), JSON.stringify(record), { flag: "wx", mode: 0o600 });
    return { id, name, bytes, group: attachmentKind(name)!.group };
  }

  /**
   * The files with these ids, for a message to this agent. An id that is unknown, has been removed, or was
   * uploaded for another agent is refused, and then none of the files is given.
   */
  claim(agentId: string, ids: readonly string[]): AttachmentFile[] {
    if (ids.length > MAX_ATTACHMENTS) throw new CatervasError(400, tooManySentence());
    return ids.map((id) => {
      const record = UPLOAD_ID.test(id) ? this.record(id) : null;
      if (!record || record.agentId !== agentId) {
        throw new CatervasError(400, "One of the attached files is no longer waiting to be sent. Remove it and attach it again.");
      }
      return { name: record.name, path: path.join(this.folder, id), bytes: record.bytes };
    });
  }

  /** Remove files once the message that named them has been sent. */
  forget(ids: readonly string[]): void {
    for (const id of ids) if (UPLOAD_ID.test(id)) this.remove(id);
  }

  /** Give files that a person took back with their message a new day to wait. */
  renew(ids: readonly string[]): void {
    for (const id of ids) {
      const record = UPLOAD_ID.test(id) ? this.record(id) : null;
      if (record) fs.writeFileSync(path.join(this.folder, `${id}.json`), JSON.stringify({ ...record, createdAt: this.now() }), { mode: 0o600 });
    }
  }

  /** Remove every upload older than a day, unless a message waits with it, and any half-written one left behind. */
  sweep(): void {
    let names: string[];
    try {
      names = fs.readdirSync(this.folder);
    } catch {
      return;
    }
    const oldest = this.now() - UPLOAD_LIFETIME_MS;
    const waiting = this.waiting();
    for (const name of names) {
      const id = name.replace(/\.json$/, "");
      if (!UPLOAD_ID.test(id) || waiting.has(id)) continue;
      const record = this.record(id);
      if (record ? record.createdAt < oldest : this.modifiedBefore(path.join(this.folder, name), oldest)) {
        this.parted.delete(id);
        this.remove(id);
      }
    }
  }

  /** Begin looking for unused uploads now, and every hour after. */
  start(): void {
    this.sweep();
    if (this.timer) return;
    this.timer = setInterval(() => this.sweep(), SWEEP_EVERY_MS);
    this.timer.unref();
  }

  close(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private record(id: string): UploadRecord | null {
    try {
      const record = JSON.parse(fs.readFileSync(path.join(this.folder, `${id}.json`), "utf8")) as UploadRecord;
      return fs.existsSync(path.join(this.folder, id)) ? record : null;
    } catch {
      return null;
    }
  }

  private modifiedBefore(file: string, time: number): boolean {
    try {
      return fs.statSync(file).mtimeMs < time;
    } catch {
      return false;
    }
  }

  private remove(id: string): void {
    fs.rmSync(path.join(this.folder, id), { force: true });
    fs.rmSync(path.join(this.folder, `${id}.json`), { force: true });
  }
}
