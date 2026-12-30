import { createCipheriv, createDecipheriv, createHash, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, randomBytes, scryptSync, type KeyObject } from "node:crypto";
import { describeWorkflow, OWNER, sheetExcel, shownTitle, whiteboardSvg, zipStream } from "@catervas/core";
import { turn } from "./asker.js";
import { designFiles, type ExportDesign } from "./design-system-export.js";
import { CatervasError } from "./errors.js";
import type { WorkspaceFiles } from "./files.js";
import type { WorkspaceItems } from "./items.js";
import type { JobBook } from "./job-book.js";
import type { ThreadRequest } from "@catervas/core";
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
 *   sheets/           each sheet as an Excel file, as it is now
 *   whiteboards/      current system diagrams as SVG
 *   design-systems/   a folder for each design system: its words, values, code and pictures (design-system-export.ts)
 *   threads.md        every thread with its requests, their states and results, as a list to read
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
  whiteboards?: { name: string; svg: string; drawing: ReturnType<WorkspaceItems["readWhiteboard"]> }[];
  sheets?: ReturnType<WorkspaceItems["readSheet"]>[];
  designSystems?: ExportDesign[];
  pages: { id: string; name: string; path: string; emoji: string | null; parentId: string | null; markdown: string; versions: { number: number; madeAt: number; madeBy: string | null; name: string; markdown: string }[] }[];
  /** Every thread of the workspace's agents with its requests (threads, 19 December 2026; before, the board). */
  threads: ExportThread[];
  jobs: { id: string; name: string; on: boolean; wakes: string; runsAs: string | null; effort: string; model: string | null; skills: string[]; loop: boolean; steps: unknown[] }[];
  /** Each file with its size in bytes, as the database lists it, and a way to read its bytes when they are needed. */
  files: { id: string; name: string; type: string; size: number; bytes: () => Promise<Uint8Array> }[];
  people: { name: string; email: string | null; role: string }[];
}

/** A thread as an export holds it. */
export interface ExportThread {
  agentName: string;
  title: string | null;
  createdAt: number;
  settled: boolean;
  requests: Pick<ThreadRequest, "words" | "state" | "code" | "result" | "pullRequests" | "createdAt" | "endedAt">[];
}

export interface ExportParts {
  store: Store;
  items: WorkspaceItems;
  /** Every thread of the workspace's agents with its requests. */
  threads: (groupId: string) => ExportThread[];
  jobBook: JobBook;
  files: WorkspaceFiles;
  /** A design system with everything that it holds. */
  design: (groupId: string, systemId: string) => ExportDesign;
}

/** How long an export works on the versions of one page before other work of Catervas gets its turn. */
const TURN_MS = 10;

/**
 * What a workspace's export is built from, read through the same calls the dashboard uses.
 *
 * Other work gets its turn between two pages and inside a page with a long history, so the workspace can change
 * meanwhile. The export holds the pages there were when it began, each as it was at one moment, without those removed
 * for good before their turn. A workspace deleted meanwhile is an error, so that no export of what was left of it is
 * kept in the place of a full one. A workspace with more text than `textLimit` is refused as soon as that is known.
 */
export async function exportSourceOf(parts: ExportParts, groupId: string, name: string, textLimit = Infinity): Promise<ExportSource> {
  const { store, items, jobBook } = parts;
  // One snapshot for the whole export. Asking for the list twice would also read page history twice.
  const summaries = items.artifacts(groupId, "", true);
  const whiteboards: NonNullable<ExportSource["whiteboards"]> = [];
  const sheets: NonNullable<ExportSource["sheets"]> = [];
  const designSystems: NonNullable<ExportSource["designSystems"]> = [];
  /** A version's Markdown as the dashboard reads it: that version alone, which takes much longer. */
  const readAlone = (pageId: string, version: number): string => {
    try {
      return items.readVersion(pageId, version, groupId).content.markdown;
    } catch {
      // A version that cannot be read is listed without its text.
      return "";
    }
  };
  const pages: ExportSource["pages"] = [];
  let size = 0;
  for (const item of summaries) {
    await turn();
    if (store.getItem(item.id)?.groupId !== groupId) continue;
    if (item.kind === "whiteboard") {
      if (store.pages.isDeleted(item.id)) continue;
      const drawing = items.readWhiteboard(item.id, groupId);
      const svg = whiteboardSvg(drawing.content);
      size += svg.length + JSON.stringify(drawing).length;
      if (size > textLimit) throw tooMuchText();
      whiteboards.push({ name: drawing.name, svg, drawing });
      continue;
    }
    if (item.kind === "sheet" || item.kind === "design_system") {
      if (store.pages.isDeleted(item.id)) continue;
      const one = item.kind === "sheet" ? items.readSheet(item.id, groupId) : parts.design(groupId, item.id);
      size += dataSize(one);
      if (size > textLimit) throw tooMuchText();
      if ("revision" in one) sheets.push(one);
      else designSystems.push(one);
      continue;
    }
    const markdown = items.textOf(item.id);
    const history = items.history(item.id, groupId);
    size += pageTextSize({ markdown, versions: [] });
    const versions: ExportSource["pages"][number]["versions"] = [];
    let since = performance.now();
    for (const version of history) {
      const markdown = version.markdown ?? readAlone(item.id, version.number);
      versions.push({ number: version.number, madeAt: version.madeAt, madeBy: version.madeByPerson?.name ?? version.madeBy, name: version.name, markdown });
      size += markdown.length;
      if (size > textLimit) throw tooMuchText();
      if (performance.now() - since < TURN_MS) continue;
      await turn();
      since = performance.now();
    }
    // The newest version is the page as it is. When it is not, and is not what it is when read alone either, then each
    // version is read alone, unless the page was removed for good meanwhile.
    const newest = versions.at(-1);
    if (newest && newest.markdown !== markdown && store.getItem(item.id) && newest.markdown !== readAlone(item.id, newest.number)) {
      for (const version of versions) version.markdown = readAlone(item.id, version.number);
    }
    // The newest first, as the dashboard lists them.
    versions.reverse();
    pages.push({ id: item.id, name: item.name, path: item.path ?? item.name, emoji: item.emoji ?? null, parentId: item.parentId ?? null, markdown, versions });
  }
  if (!store.getGroup(groupId)) throw new CatervasError(404, "This workspace was deleted while its export was made.");
  const threads = parts.threads(groupId);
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
  return {
    workspace: { id: groupId, name },
    ...(whiteboards.length && { whiteboards }),
    ...(sheets.length && { sheets }),
    ...(designSystems.length && { designSystems }),
    pages,
    threads,
    jobs,
    files,
    people: [{ name: OWNER.name, email: null, role: "owner" }],
  };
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

/** A name fit for a file in any computer's folders. A name of only dots, such as "..", would lead to another folder. */
export function fileSafe(name: string, fallback: string): string {
  const safe = name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 100).trim();
  return (/^[. ]+$/.test(safe) ? safe.replace(/[. ]/g, "_") : safe) || fallback;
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

/**
 * The threads as a list to read: each thread with its state, then its requests with their results. A thread with no
 * request says nothing about the work, so only their number is there. The copy that Catervas reads back has them all.
 */
export function threadsText(threads: readonly ExportThread[]): string {
  const lines: string[] = ["# Threads", ""];
  if (threads.length === 0) lines.push("No threads.");
  const told = threads.filter((thread) => thread.requests.length > 0);
  for (const thread of told) {
    lines.push(`## ${shownTitle(thread.title) ?? "New thread"}`, "", `${thread.agentName}, opened ${new Date(thread.createdAt).toISOString()}, ${thread.settled ? "settled" : "not settled"}.`, "");
    for (const request of thread.requests) {
      const pulls = request.pullRequests.map((pull) => `${pull.url} (${pull.state})`).join(", ");
      lines.push(`- **${request.words}**: ${request.state}${request.code ? ", changes code" : ""}${pulls ? `, ${pulls}` : ""}`);
      if (request.result) for (const line of request.result.trim().split("\n")) lines.push(`  > ${line}`);
    }
    lines.push("");
  }
  const others = threads.length - told.length;
  if (others > 0) lines.push(`${others}${told.length > 0 ? " more" : ""} ${others === 1 ? "thread holds" : "threads hold"} no request.`);
  return lines.join("\n");
}

/**
 * Build every file of an export, in memory, with its manifest last. With `filesApart`, the workspace's own files are
 * left out of `files` and of the manifest, for `clientExport`, which sends them one at a time. Other work gets its turn
 * between two pages.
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
        "sheets/ holds each sheet as an Excel file, as it was at that moment.",
        "design-systems/ holds a folder for each design system: README.md with its words and values, its styles, code and pictures.",
        "whiteboards/ holds the current diagrams as SVG files. Their editable data is in catervas.json.",
        "threads.md lists the threads that have requests, with the states and results of those requests.",
        "jobs/ holds the jobs.",
        "files/ holds the pictures and attached files as they are, and people.csv the people of the workspace.",
        "catervas.json is the copy Catervas can read back. manifest.json lists every file with its checksum.",
        "",
        "It holds no passwords, keys or sign-ins, and nothing of anyone's private agent.",
      ].join("\n"),
    ),
  );

  const boardName = uniqueNames();
  for (const board of source.whiteboards ?? []) put("whiteboards/" + boardName(fileSafe(board.name, "Whiteboard")) + ".svg", text(board.svg));
  const sheetName = uniqueNames();
  for (const sheet of source.sheets ?? []) {
    await turn();
    put(`sheets/${sheetName(fileSafe(sheet.name, "Sheet").replace(/\.xlsx$/i, "") || "Sheet")}.xlsx`, sheetExcel(sheet.content));
  }
  const designName = uniqueNames();
  for (const design of source.designSystems ?? []) {
    await turn();
    const folder = `design-systems/${designName(fileSafe(design.name, "Design system"))}`;
    for (const [path, bytes] of designFiles(design, fileSafe)) put(`${folder}/${path}`, bytes);
  }
  const pageName = uniqueNames();
  // The history of all pages is by far the largest text of an export, so it is written one page at a time.
  const history: Uint8Array[] = [];
  for (const page of source.pages) {
    await turn();
    const name = pageName(page.path.split("/").map((part) => fileSafe(part, "Page")).join("/"));
    put(`pages/${name}.md`, text(`${page.emoji ? `${page.emoji} ` : ""}# ${page.name}\n\n${page.markdown}\n`));
    // One page of the list, as it is written inside the whole list: without the list's own brackets and line breaks.
    const entry = JSON.stringify([{ id: page.id, path: page.path, versions: page.versions }], null, 2).slice(2, -2);
    history.push(text(`${history.length === 0 ? "[\n" : ",\n"}${entry}`));
  }
  put("pages/history.json", history.length === 0 ? json([]) : Buffer.concat([...history, text("\n]\n")]));
  await turn();

  put("threads.md", text(threadsText(source.threads)));

  const jobName = uniqueNames();
  for (const job of source.jobs) put(`jobs/${jobName(fileSafe(job.name, "Job"))}.json`, json(job));

  if (!options.filesApart) {
    const fileName = uniqueNames();
    for (const file of source.files) put(`files/${fileName(fileSafe(file.name, file.id))}`, await file.bytes());
  }

  // Excel reads a value that starts with one of these marks as a formula, so such a name or address gets a mark before it.
  const plain = (value: string) => (/^[=+\-@\t\r]/.test(value) ? `'${value}` : value);
  const csv = (value: string) => (/[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);
  put("people.csv", text(["name,email,role", ...source.people.map((person) => [person.name, person.email ?? "", person.role].map(plain).map(csv).join(","))].join("\n") + "\n"));

  put(
    "catervas.json",
    json({
      version: 1,
      workspace: source.workspace,
      madeAt: madeAt.toISOString(),
      ...(source.whiteboards && { whiteboards: source.whiteboards.map((b) => b.drawing) }),
      ...(source.sheets && { sheets: source.sheets }),
      ...(source.designSystems && { designSystems: source.designSystems }),
      pages: source.pages.map(({ versions: _versions, ...page }) => page),
      threads: source.threads,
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

/** The most text a handover export holds before its files, as pages, their versions, the threads and the rest. */
export const CLIENT_EXPORT_TEXT_LIMIT = 48 * 1024 * 1024;

/** The most a zip file without zip64 holds: under 4 GB in all, and 65,535 files. A little is kept free for headers. */
const ZIP_MOST_BYTES = 4_000_000_000;
const ZIP_MOST_FILES = 65_000;

const tooMuchText = () => new CatervasError(413, "This workspace holds too much text to download as one file. Delete pages, sheets or design systems that it no longer needs, and try again.");

/** The size of a page's text in an export, which holds it two times, and that of its versions. */
const pageTextSize = (page: Pick<ExportSource["pages"][number], "markdown" | "versions">) => page.versions.reduce((size, version) => size + version.markdown.length, page.markdown.length * 2);

/** The size of a sheet or a design system in an export, which holds it two times: as files, and in catervas.json. */
const dataSize = (one: unknown) => JSON.stringify(one).length * 2;

/** The size of the text an export will hold besides the workspace's files, counted before anything is built. */
function textSize(source: ExportSource): number {
  let size =
    (source.whiteboards ?? []).reduce((sum, b) => sum + b.svg.length + JSON.stringify(b.drawing).length, 0) +
    [...(source.sheets ?? []), ...(source.designSystems ?? [])].reduce((sum, one) => sum + dataSize(one), 0) +
    source.pages.reduce((sum, page) => sum + pageTextSize(page), 0);
  size += JSON.stringify(source.threads).length * 2 + JSON.stringify(source.jobs).length;
  return size;
}

/**
 * The whole workspace as one zip file for its client, when the work ends: the same files as the export, sent as the
 * zip is made. The workspace's own files are read one at a time, after the rest, so that a workspace with many large
 * files never has them all in memory at once. The manifest, with every file's size and checksum, comes last. A workspace whose text alone is larger than
 * `textLimit` is refused before anything is built.
 */
export async function clientExport(source: ExportSource, madeAt: Date, textLimit = CLIENT_EXPORT_TEXT_LIMIT): Promise<{ name: string; body: ReadableStream<Uint8Array> }> {
  const size = textSize(source);
  if (size > textLimit) throw tooMuchText();
  const fileBytes = source.files.reduce((sum, file) => sum + file.size, 0);
  const tooManyFiles = () => new CatervasError(413, "This workspace holds more files than one zip file can hold. Delete files it no longer needs, and try again.");
  if (fileBytes + size > ZIP_MOST_BYTES || source.files.length + source.pages.length > ZIP_MOST_FILES) throw tooManyFiles();
  const built = await buildExport(source, madeAt, { filesApart: true });
  if (source.files.length + built.files.size > ZIP_MOST_FILES) throw tooManyFiles();
  const listed = [...built.manifest.files];
  async function* entries(): AsyncGenerator<{ path: string; bytes: Uint8Array }> {
    for (const [path, bytes] of built.files) {
      await turn();
      yield { path, bytes };
    }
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
