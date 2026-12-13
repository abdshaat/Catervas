import { createCipheriv, createDecipheriv, createHash, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, randomBytes, scryptSync, type KeyObject } from "node:crypto";
import { describeWorkflow, excelParts, zipFiles, zipStream, type TableBook } from "@catervas/core";
import { CatervasError } from "./errors.js";
import type { WorkspaceFiles } from "./files.js";
import type { WorkspaceItems } from "./items.js";
import type { JobBook } from "./job-book.js";
import type { CardMoves, CardPack } from "./kanban-moves.js";
import type { Kanban, KanbanBoard } from "./kanban.js";
import type { Store } from "./store.js";

/*
 * The workspace export: a full copy of a workspace's content, written into storage the company owns (workspace-
 * exports.ts runs it on a schedule). It is a new thing, kept apart from the backup. And here is the trap: a backup
 * holds the key that opens every password and sign-in Catervas keeps, because it must bring everything back, so it
 * never leaves the computer. The export holds no key, password or sign-in at all, and nothing of anyone's private
 * side; it is built only from the workspace's content, read through the same calls the dashboard uses.
 *
 * What it holds, each in a form people open without Catervas:
 *   pages/            each page as Markdown, named by its path, and history.json with every version
 *   spreadsheets/     each spreadsheet as an Excel file
 *   board.md          the board, with sub-cards and comments, as a list to read
 *   whiteboards/      each whiteboard, as JSON
 *   jobs/             each job and loop: when it wakes, its steps and settings
 *   files/            pictures and attached files, as they are
 *   people.csv        the people of the workspace and their roles
 *   catervas.json     the machine copy, which Catervas can read back later
 *   manifest.json     every file with its size and checksum, written last
 *
 * An export may be locked with a passphrase. Catervas never keeps the passphrase: when it is set, a key pair is made
 * from it, and only its public half is kept. Each export is then sealed to that public half (X25519 with a key made
 * for the export, then AES-256-GCM for each file), so Catervas can lock exports on its schedule but cannot open them.
 * The files' names are hidden too: they go in a sealed index. `unlockExport` opens a locked export with the
 * passphrase, and the guide says how.
 */

/** What an export is built from: the workspace's content, read as the dashboard reads it. Nothing secret is offered. */
export interface ExportSource {
  workspace: { id: string; name: string };
  pages: { id: string; name: string; path: string; emoji: string | null; parentId: string | null; markdown: string; versions: { number: number; madeAt: number; madeBy: string | null; name: string; markdown: string }[] }[];
  spreadsheets: { id: string; name: string; book: TableBook | null }[];
  board: KanbanBoard;
  /** The board's cards with everything kept about them, packed as for a move. Null for a board with no cards. */
  pack: CardPack | null;
  whiteboards: { id: string; name: string; doc: unknown }[];
  jobs: { id: string; name: string; on: boolean; wakes: string; runsAs: string | null; effort: string; model: string | null; connectors: string[]; skills: string[]; loop: boolean; steps: unknown[] }[];
  /** Each file with its size in bytes, as the database lists it, and a way to read its bytes when they are needed. */
  files: { id: string; name: string; type: string; size: number; bytes: () => Promise<Uint8Array> }[];
  people: { name: string; email: string | null; role: string }[];
}

/** The parts of a workspace an export reads, which the daemon's manager and the cloud's workspace object both hold. */
export interface ExportParts {
  store: Store;
  items: WorkspaceItems;
  kanban: Kanban;
  cardMoves: CardMoves;
  jobBook: JobBook;
  files: WorkspaceFiles;
}

/**
 * What a workspace's export is built from, read through the same calls the dashboard uses. The people are given by
 * the host, which keeps them: the daemon in its account tables, the cloud in its account database.
 */
export function exportSourceOf(parts: ExportParts, groupId: string, name: string, people: ExportSource["people"]): ExportSource {
  const { store, items, kanban, cardMoves, jobBook } = parts;
  const summaries = items.summaries(groupId);
  const markdownOf = (content: unknown) => (content && typeof (content as { markdown?: unknown }).markdown === "string" ? (content as { markdown: string }).markdown : "");
  const pages = summaries
    .filter((item) => item.kind === "page")
    .map((item) => {
      const full = items.get(item.id, groupId);
      const versions = items.versions(item.id, groupId).map((version) => {
        let markdown = "";
        try {
          markdown = items.readVersion(item.id, version.number, groupId).content.markdown;
        } catch {
          // A version that cannot be read is listed without its text.
        }
        return { number: version.number, madeAt: version.madeAt, madeBy: version.madeByPerson?.name ?? version.madeBy, name: version.name, markdown };
      });
      return { id: item.id, name: item.name, path: item.path ?? item.name, emoji: item.emoji ?? null, parentId: item.parentId ?? null, markdown: markdownOf(full.content), versions };
    });
  const spreadsheets = summaries
    .filter((item) => item.kind === "spreadsheet")
    .map((item) => {
      const content = items.get(item.id, groupId).content as TableBook;
      return { id: item.id, name: item.name, book: content && Array.isArray((content as TableBook).tables) ? content : null };
    });
  const board = kanban.board(groupId);
  const pack = board.cards.length > 0 ? cardMoves.pack(groupId, name, [], true, true) : null;
  const whiteboards = store.listBoards(groupId).map((entry) => ({ id: entry.id, name: entry.name, doc: store.getBoard({ kind: "board", id: entry.id })?.doc ?? null }));
  const jobs = store
    .listJobs()
    .filter((job) => job.groupId === groupId)
    .map((job) => {
      const summary = jobBook.summary(job);
      return {
        id: job.id,
        name: summary.name,
        on: summary.on,
        wakes: summary.scheduleWords,
        runsAs: summary.agent?.name ?? null,
        effort: summary.effort,
        model: summary.model,
        connectors: summary.connectors,
        skills: summary.skills,
        loop: job.loop !== null,
        steps: describeWorkflow(job.workflow).steps,
      };
    });
  const files = parts.files.list(groupId).map((file) => ({
    id: file.id,
    name: file.name,
    type: file.type,
    size: file.bytes,
    bytes: async () => {
      const stream = await parts.files.open(file.id, groupId);
      const chunks: Uint8Array[] = [];
      const reader = stream.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
      }
      return new Uint8Array(Buffer.concat(chunks));
    },
  }));
  return { workspace: { id: groupId, name }, pages, spreadsheets, board, pack, whiteboards, jobs, files, people };
}

/** One file of an export, by its path inside the export's folder. */
export type ExportFiles = Map<string, Uint8Array>;

/** The list an export carries of its own files, so that it can be checked once it is written. */
export interface ExportManifest {
  version: 1;
  workspace: { id: string; name: string };
  madeAt: string;
  /** For a locked export: what opening it needs, besides the passphrase. */
  lock: { kind: "x25519-aes256gcm"; salt: string; exportKey: string } | null;
  files: { path: string; bytes: number; sha256: string }[];
}

/** The key pair a passphrase makes, of which only the public half and the salt are kept. */
export interface ExportLock {
  salt: string;
  publicKey: string;
}

const encoder = new TextEncoder();
const text = (value: string) => encoder.encode(value);
const json = (value: unknown) => text(`${JSON.stringify(value, null, 2)}\n`);
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** A name fit for a file in any computer's folders. */
export function fileSafe(name: string, fallback: string): string {
  return name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 100) || fallback;
}

/** Give each name once: a second "Notes" becomes "Notes (2)". */
function uniqueNames(): (name: string) => string {
  const seen = new Map<string, number>();
  return (name) => {
    const key = name.toLowerCase();
    const count = (seen.get(key) ?? 0) + 1;
    seen.set(key, count);
    return count === 1 ? name : `${name} (${count})`;
  };
}

/** The board as a list to read: each column, its cards with their details, sub-cards under them, and comments. */
export function boardText(board: KanbanBoard, pack: CardPack | null): string {
  const lines: string[] = [`# Board`, ""];
  const comments = new Map<string, { by: string; body: string; at: number }[]>();
  for (const row of pack?.rows.comments ?? []) {
    const list = comments.get(row.card_id as string) ?? [];
    list.push({ by: (row.author_name as string) ?? "", body: (row.body as string) ?? "", at: (row.created_at as number) ?? 0 });
    comments.set(row.card_id as string, list);
  }
  const who = (card: KanbanBoard["cards"][number]) => (card.assignee === null ? "nobody" : card.assignee.kind === "owner" ? "the Owners" : card.assignee.name);
  const describe = (card: KanbanBoard["cards"][number], depth: number) => {
    const pad = "  ".repeat(depth);
    const facts = [`given to ${who(card)}`, card.dueDate ? `due ${card.dueDate}` : null, card.startDate ? `starts ${card.startDate}` : null, card.priority ? `priority ${card.priority}` : null, card.labels.length > 0 ? `labels ${card.labels.join(", ")}` : null].filter(Boolean);
    lines.push(`${pad}- **${card.title}** (${card.id}): ${facts.join(", ")}`);
    if (card.description.trim()) for (const line of card.description.trim().split("\n")) lines.push(`${pad}  > ${line}`);
    for (const comment of comments.get(card.id) ?? []) lines.push(`${pad}  - ${comment.by}, ${new Date(comment.at).toISOString()}: ${comment.body.replace(/\n/g, " ")}`);
  };
  for (const column of board.columns) {
    lines.push(`## ${column.name}`, "");
    const top = board.cards.filter((card) => card.columnId === column.id && card.parentId === null);
    if (top.length === 0) lines.push("No cards.");
    // Each card with the cards under it, every level one step further in.
    const withSubs = (card: KanbanBoard["cards"][number], depth: number) => {
      describe(card, depth);
      if (depth < 8) for (const sub of board.cards.filter((each) => each.parentId === card.id)) withSubs(sub, depth + 1);
    };
    for (const card of top) withSubs(card, 0);
    lines.push("");
  }
  return lines.join("\n");
}

/**
 * Build every file of an export, in memory, with its manifest last. With `filesApart`, the workspace's own files are
 * left out of `files` and of the manifest, for `clientExport`, which sends them one at a time.
 */
export async function buildExport(source: ExportSource, madeAt: Date, options: { filesApart?: boolean } = {}): Promise<{ files: ExportFiles; manifest: ExportManifest }> {
  const files: ExportFiles = new Map();
  const put = (path: string, bytes: Uint8Array) => files.set(path, bytes);

  put(
    "README.txt",
    text(
      [
        `This is an export of the Catervas workspace "${source.workspace.name}", made ${madeAt.toISOString()}.`,
        "",
        "pages/ holds each page as a Markdown text file, named by the pages it sits inside, and history.json every version.",
        "spreadsheets/ holds each spreadsheet as an Excel file.",
        "board.md is the board, with its cards, sub-cards and comments.",
        "whiteboards/ and jobs/ hold the whiteboards and the jobs.",
        "files/ holds the pictures and attached files as they are, and people.csv the people of the workspace.",
        "catervas.json is the copy Catervas can read back. manifest.json lists every file with its checksum.",
        "",
        "It holds no passwords, keys or sign-ins, and nothing of anyone's private agent.",
      ].join("\n"),
    ),
  );

  const pageName = uniqueNames();
  const history: unknown[] = [];
  for (const page of source.pages) {
    const name = pageName(page.path.split("/").map((part) => fileSafe(part, "Page")).join("/"));
    put(`pages/${name}.md`, text(`${page.emoji ? `${page.emoji} ` : ""}# ${page.name}\n\n${page.markdown}\n`));
    history.push({ id: page.id, path: page.path, versions: page.versions });
  }
  put("pages/history.json", json(history));

  const sheetName = uniqueNames();
  for (const sheet of source.spreadsheets) {
    if (!sheet.book || !Array.isArray(sheet.book.tables)) continue;
    put(`spreadsheets/${sheetName(fileSafe(sheet.name, "Spreadsheet"))}.xlsx`, zipFiles(excelParts(sheet.book)));
  }


  put("board.md", text(boardText(source.board, source.pack)));

  const boardName = uniqueNames();
  for (const board of source.whiteboards) put(`whiteboards/${boardName(fileSafe(board.name, "Whiteboard"))}.json`, json(board.doc));
  const jobName = uniqueNames();
  for (const job of source.jobs) put(`jobs/${jobName(fileSafe(job.name, "Job"))}.json`, json(job));

  if (!options.filesApart) {
    const fileName = uniqueNames();
    for (const file of source.files) put(`files/${fileName(fileSafe(file.name, file.id))}`, await file.bytes());
  }

  const csv = (value: string) => (/[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);
  put("people.csv", text(["name,email,role", ...source.people.map((person) => [person.name, person.email ?? "", person.role].map(csv).join(","))].join("\n") + "\n"));

  put(
    "catervas.json",
    json({
      version: 1,
      workspace: source.workspace,
      madeAt: madeAt.toISOString(),
      pages: source.pages.map(({ versions: _versions, ...page }) => page),
      spreadsheets: source.spreadsheets,
      board: { columns: source.board.columns.map((column) => column.name), pack: source.pack },
      whiteboards: source.whiteboards,
      jobs: source.jobs,
      files: source.files.map((file) => ({ id: file.id, name: file.name, type: file.type })),
      people: source.people,
    }),
  );

  const manifest: ExportManifest = {
    version: 1,
    workspace: source.workspace,
    madeAt: madeAt.toISOString(),
    lock: null,
    files: [...files].map(([path, bytes]) => ({ path, bytes: bytes.length, sha256: sha256(bytes) })),
  };
  return { files, manifest };
}

/** The most text a handover export holds before its files, as pages, their versions, the board and the rest. */
export const CLIENT_EXPORT_TEXT_LIMIT = 48 * 1024 * 1024;

/** The most a zip file without zip64 holds: under 4 GB in all, and 65,535 files. A little is kept free for headers. */
const ZIP_MOST_BYTES = 4_000_000_000;
const ZIP_MOST_FILES = 65_000;

/** The size of the text an export will hold besides the workspace's files, counted before anything is built. */
function textSize(source: ExportSource): number {
  let size = 0;
  for (const page of source.pages) {
    size += page.markdown.length * 2;
    for (const version of page.versions) size += version.markdown.length;
  }
  size += JSON.stringify(source.spreadsheets).length * 2;
  size += JSON.stringify(source.pack ?? null).length * 2 + JSON.stringify(source.whiteboards).length * 2 + JSON.stringify(source.jobs).length;
  return size;
}

/**
 * The whole workspace as one zip file for its client, when the work ends: the same files as the export, sent as the
 * zip is made. The workspace's own files are read one at a time, after the rest, so that a workspace with many large
 * files never has them all in memory at once, which matters in the cloud, where a workspace's object has little
 * memory. The manifest, with every file's size and checksum, comes last. A workspace whose text alone is larger than
 * `textLimit` is refused before anything is built.
 */
export async function clientExport(source: ExportSource, madeAt: Date, textLimit = CLIENT_EXPORT_TEXT_LIMIT): Promise<{ name: string; body: ReadableStream<Uint8Array> }> {
  if (textSize(source) > textLimit) {
    throw new CatervasError(413, "This workspace holds too much text to download as one file. Delete pages it no longer needs, and try again.");
  }
  const fileBytes = source.files.reduce((sum, file) => sum + file.size, 0);
  if (fileBytes + textSize(source) > ZIP_MOST_BYTES || source.files.length + source.pages.length + source.spreadsheets.length > ZIP_MOST_FILES) {
    throw new CatervasError(413, "This workspace holds more files than one zip file can hold. Delete files it no longer needs, and try again.");
  }
  const built = await buildExport(source, madeAt, { filesApart: true });
  const listed = [...built.manifest.files];
  async function* entries(): AsyncGenerator<{ path: string; bytes: Uint8Array }> {
    for (const [path, bytes] of built.files) yield { path, bytes };
    built.files.clear();
    const fileName = uniqueNames();
    for (const file of source.files) {
      const bytes = await file.bytes();
      const path = `files/${fileName(fileSafe(file.name, file.id))}`;
      listed.push({ path, bytes: bytes.length, sha256: sha256(bytes) });
      yield { path, bytes };
    }
    yield { path: "manifest.json", bytes: json({ ...built.manifest, files: listed }) };
  }
  const name = `${fileSafe(source.workspace.name, "workspace").replace(/\s+/g, "-")}-${madeAt.toISOString().slice(0, 10)}.zip`;
  return { name, body: zipStream(entries()) };
}

/* ---------- The lock ---------- */

const X25519_PKCS8 = Buffer.from("302e020100300506032b656e04220420", "hex");

function privateFromSeed(seed: Buffer): KeyObject {
  return createPrivateKey({ key: Buffer.concat([X25519_PKCS8, seed]), format: "der", type: "pkcs8" });
}

function publicRaw(key: KeyObject): string {
  return createPublicKey(key).export({ format: "jwk" }).x!;
}

function publicFromRaw(raw: string): KeyObject {
  return createPublicKey({ key: { kty: "OKP", crv: "X25519", x: raw }, format: "jwk" });
}

/** The private half a passphrase makes with a salt. Slow on purpose, so that guessing passphrases is slow too. */
function passphraseKey(passphrase: string, salt: string): KeyObject {
  return privateFromSeed(scryptSync(passphrase.normalize("NFC"), Buffer.from(salt, "base64url"), 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }));
}

/** Make the lock of a passphrase: a salt and the public half. The passphrase itself is not kept anywhere. */
export function lockFor(passphrase: string): ExportLock {
  if (passphrase.trim().length < 12) throw new CatervasError(400, "A passphrase needs at least 12 characters. A short sentence works well.");
  const salt = randomBytes(16).toString("base64url");
  return { salt, publicKey: publicRaw(passphraseKey(passphrase, salt)) };
}

function fileKey(shared: Buffer, salt: string): Buffer {
  return Buffer.from(hkdfSync("sha256", shared, Buffer.from(salt, "base64url"), "catervas export", 32));
}

function seal(key: Buffer, bytes: Uint8Array): Uint8Array {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  const body = Buffer.concat([cipher.update(bytes), cipher.final()]);
  return Buffer.concat([nonce, body, cipher.getAuthTag()]);
}

function open(key: Buffer, bytes: Uint8Array): Uint8Array {
  const data = Buffer.from(bytes);
  const decipher = createDecipheriv("aes-256-gcm", key, data.subarray(0, 12));
  decipher.setAuthTag(data.subarray(data.length - 16));
  return Buffer.concat([decipher.update(data.subarray(12, data.length - 16)), decipher.final()]);
}

/**
 * Seal an export to a lock: each file under a number, the index of names sealed too, and a manifest of the sealed
 * files that says what opening them needs.
 */
export function lockExport(built: { files: ExportFiles; manifest: ExportManifest }, lock: ExportLock): { files: ExportFiles; manifest: ExportManifest } {
  const mine = generateKeyPairSync("x25519").privateKey;
  const shared = diffieHellman({ privateKey: mine, publicKey: publicFromRaw(lock.publicKey) });
  const key = fileKey(shared, lock.salt);
  const out: ExportFiles = new Map();
  const index: Record<string, string> = {};
  let number = 0;
  for (const [path, bytes] of built.files) {
    const name = `data/${String(++number).padStart(6, "0")}.bin`;
    index[name] = path;
    out.set(name, seal(key, bytes));
  }
  out.set("index.bin", seal(key, json({ index, manifest: built.manifest })));
  const manifest: ExportManifest = {
    ...built.manifest,
    workspace: { id: built.manifest.workspace.id, name: "(locked)" },
    lock: { kind: "x25519-aes256gcm", salt: lock.salt, exportKey: publicRaw(mine) },
    files: [...out].map(([path, bytes]) => ({ path, bytes: bytes.length, sha256: sha256(bytes) })),
  };
  return { files: out, manifest };
}

/** Open a locked export with its passphrase: its files under their own names again. A wrong passphrase is said so. */
export function unlockExport(files: ExportFiles, manifest: ExportManifest, passphrase: string): ExportFiles {
  if (!manifest.lock) return files;
  const shared = diffieHellman({ privateKey: passphraseKey(passphrase, manifest.lock.salt), publicKey: publicFromRaw(manifest.lock.exportKey) });
  const key = fileKey(shared, manifest.lock.salt);
  let index: Record<string, string>;
  try {
    index = (JSON.parse(Buffer.from(open(key, files.get("index.bin")!)).toString("utf8")) as { index: Record<string, string> }).index;
  } catch {
    throw new CatervasError(400, "That passphrase does not open this export.");
  }
  const out: ExportFiles = new Map();
  for (const [name, path] of Object.entries(index)) {
    const sealed = files.get(name);
    if (!sealed) throw new CatervasError(400, `The export is missing ${name}, which held ${path}.`);
    out.set(path, open(key, sealed));
  }
  return out;
}
