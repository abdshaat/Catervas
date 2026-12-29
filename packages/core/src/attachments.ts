import { withoutWorkspaceNote } from "./workspace-note.js";

/**
 * The files a person can attach to a message. This is the one place that says which kinds are accepted, how
 * large they may be, how each kind is recognised from its bytes and how names are cleaned, for the chat in the
 * browser and for the daemon alike. To accept another kind, add a line to `ACCEPTED_ATTACHMENTS`.
 *
 * A file's name is never trusted to say what the file is. Its ending only says what it claims to be; its first
 * bytes must then show that it is that kind, or it is refused.
 */

/** What a kind is, for the icon the chat shows beside it. */
export type AttachmentGroup = "document" | "table" | "slides" | "text" | "code" | "archive" | "picture" | "video";

/** How a kind is recognised from its bytes. */
export type AttachmentSignature =
  | "pdf"
  | "word"
  | "excel"
  | "powerpoint"
  | "older-office"
  | "text"
  | "zip"
  | "png"
  | "jpeg"
  | "webp"
  | "gif"
  | "mp4"
  | "quicktime"
  | "webm"
  | "matroska"
  | "avi"
  | "wmv"
  | "mpeg";

export interface AcceptedAttachment {
  /** The end of the file's name, in lower case, with its dot. */
  extension: string;
  /** What the kind is called in a sentence to the person. */
  label: string;
  group: AttachmentGroup;
  signature: AttachmentSignature;
  /** The type a browser is told the file is, when Catervas hands it to the person as a download. */
  type: string;
}

/**
 * Code, and what programs write and read: text that an agent works with. The browser is told that each one is plain
 * text, so that a page or a script in one never runs. What a computer starts with one press, such as `.bat`, and
 * `.svg`, a drawing that can hold a script, are not among them.
 */
const CODE_KINDS: Readonly<Record<string, string>> = {
  ".js": "JavaScript", ".mjs": "JavaScript", ".cjs": "JavaScript", ".jsx": "JavaScript", ".ts": "TypeScript", ".tsx": "TypeScript",
  ".vue": "Vue", ".svelte": "Svelte", ".html": "HTML", ".htm": "HTML", ".css": "CSS", ".scss": "Sass", ".py": "Python",
  ".ipynb": "notebook", ".java": "Java", ".kt": "Kotlin", ".swift": "Swift", ".go": "Go", ".rs": "Rust", ".rb": "Ruby",
  ".php": "PHP", ".c": "C", ".h": "C", ".cpp": "C++", ".hpp": "C++", ".cs": "C#", ".r": "R", ".lua": "Lua", ".sql": "SQL", ".sh": "shell",
  ".yml": "YAML", ".yaml": "YAML", ".toml": "TOML", ".ini": "settings", ".xml": "XML", ".log": "log", ".diff": "diff", ".patch": "patch",
};

export const ACCEPTED_ATTACHMENTS: readonly AcceptedAttachment[] = [
  { extension: ".pdf", label: "PDF", group: "document", signature: "pdf", type: "application/pdf" },
  { extension: ".docx", label: "Word", group: "document", signature: "word", type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" },
  { extension: ".doc", label: "older Word", group: "document", signature: "older-office", type: "application/msword" },
  { extension: ".xlsx", label: "Excel", group: "table", signature: "excel", type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
  { extension: ".xls", label: "older Excel", group: "table", signature: "older-office", type: "application/vnd.ms-excel" },
  { extension: ".csv", label: "comma-separated table", group: "table", signature: "text", type: "text/csv" },
  { extension: ".tsv", label: "tab-separated table", group: "table", signature: "text", type: "text/tab-separated-values" },
  { extension: ".pptx", label: "PowerPoint", group: "slides", signature: "powerpoint", type: "application/vnd.openxmlformats-officedocument.presentationml.presentation" },
  { extension: ".ppt", label: "older PowerPoint", group: "slides", signature: "older-office", type: "application/vnd.ms-powerpoint" },
  { extension: ".txt", label: "plain text", group: "text", signature: "text", type: "text/plain" },
  { extension: ".md", label: "Markdown", group: "text", signature: "text", type: "text/markdown" },
  { extension: ".json", label: "JSON", group: "text", signature: "text", type: "application/json" },
  ...Object.entries(CODE_KINDS).map(([extension, label]): AcceptedAttachment => ({ extension, label, group: "code", signature: "text", type: "text/plain" })),
  { extension: ".zip", label: "zip archive", group: "archive", signature: "zip", type: "application/zip" },
  { extension: ".png", label: "PNG picture", group: "picture", signature: "png", type: "image/png" },
  { extension: ".jpg", label: "JPEG picture", group: "picture", signature: "jpeg", type: "image/jpeg" },
  { extension: ".jpeg", label: "JPEG picture", group: "picture", signature: "jpeg", type: "image/jpeg" },
  { extension: ".webp", label: "WebP picture", group: "picture", signature: "webp", type: "image/webp" },
  { extension: ".gif", label: "GIF picture", group: "picture", signature: "gif", type: "image/gif" },
  { extension: ".mp4", label: "MP4 video", group: "video", signature: "mp4", type: "video/mp4" },
  { extension: ".m4v", label: "M4V video", group: "video", signature: "mp4", type: "video/x-m4v" },
  { extension: ".mov", label: "QuickTime video", group: "video", signature: "quicktime", type: "video/quicktime" },
  { extension: ".webm", label: "WebM video", group: "video", signature: "webm", type: "video/webm" },
  { extension: ".mkv", label: "Matroska video", group: "video", signature: "matroska", type: "video/x-matroska" },
  { extension: ".avi", label: "AVI video", group: "video", signature: "avi", type: "video/x-msvideo" },
  { extension: ".wmv", label: "Windows Media video", group: "video", signature: "wmv", type: "video/x-ms-wmv" },
  { extension: ".mpg", label: "MPEG video", group: "video", signature: "mpeg", type: "video/mpeg" },
  { extension: ".mpeg", label: "MPEG video", group: "video", signature: "mpeg", type: "video/mpeg" },
  { extension: ".3gp", label: "3GP video", group: "video", signature: "mp4", type: "video/3gpp" },
];

/**
 * The Office kinds that carry macros, which are small programs inside a file. They are refused with a sentence
 * of their own, naming the kind to save the file as instead.
 */
const WITH_MACROS: Readonly<Record<string, string>> = { ".docm": ".docx", ".xlsm": ".xlsx", ".pptm": ".pptx" };

/** The largest file that can be attached, in bytes, unless it is a video. It is the limit the workspace's picture store uses. */
export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;
/** The largest video that can be attached, in bytes. A minute from a phone is often more than 100 MB. */
export const MAX_VIDEO_BYTES = 500 * 1024 * 1024;
/** How many of a video's first bytes are enough to know its kind, so that a large one is never held in memory. */
export const VIDEO_OPENING_BYTES = 1024;
/** The most files one message can carry. */
export const MAX_ATTACHMENTS = 10;

/** The accepted kind a name claims to be, by its ending, or null. A name that is only an ending claims nothing. */
export function attachmentKind(name: string): AcceptedAttachment | null {
  const found = endingOf(name);
  return found && name.length > found.extension.length ? found : null;
}

/** The accepted kind whose ending the name has, even when the name is nothing else. */
function endingOf(name: string): AcceptedAttachment | null {
  const lower = name.toLowerCase();
  // `.jpeg` is looked for before a shorter ending could match part of it.
  return [...ACCEPTED_ATTACHMENTS].sort((a, b) => b.extension.length - a.extension.length).find((each) => lower.endsWith(each.extension)) ?? null;
}

/** The largest a file of this name may be, in bytes: only a video may be larger than the other kinds. */
export function attachmentLimit(name: string): number {
  return attachmentKind(name)?.group === "video" ? MAX_VIDEO_BYTES : MAX_ATTACHMENT_BYTES;
}

/** The value for a file chooser's `accept`, such as ".pdf,.docx". */
export function acceptedExtensions(): string {
  return ACCEPTED_ATTACHMENTS.map((each) => each.extension).join(",");
}

/** The accepted kinds as a short phrase, for a hint beside the button that attaches a file. */
export function acceptedKinds(): string {
  return "PDF, Word, Excel, PowerPoint, tables, text, code, zip, pictures and videos";
}

/** The sentence for a file of a kind that is not accepted. */
export function wrongKindSentence(): string {
  return kindsSentence("code and similar text files (such as .js, .ts, .py, .html, .css, .yml and .log), zip archives (.zip), ");
}

/** The kinds that an agent can give to the person, which are the ones a person opens: no code and no archives. */
export function givenKindsSentence(): string {
  return kindsSentence("");
}

/** Whether an agent can give a file of this kind to the person. */
export function canBeGiven(kind: AcceptedAttachment): boolean {
  return kind.group !== "code" && kind.group !== "archive";
}

function kindsSentence(more: string): string {
  return (
    "Catervas accepts PDF, Word, Excel and PowerPoint files (.pdf, .docx, .xlsx, .pptx, .doc, .xls, .ppt), " +
    `tables (.csv, .tsv), text (.txt, .md, .json), ${more}pictures (.png, .jpg, .webp, .gif) ` +
    "and videos (.mp4, .m4v, .mov, .webm, .mkv, .avi, .wmv, .mpg, .3gp)."
  );
}

/** The sentence for an Office file that carries macros. */
export function macrosSentence(extension: string): string {
  const instead = WITH_MACROS[extension] ?? "a file without macros";
  return `That file can hold macros, which are small programs inside a file, and Catervas does not accept those. Save it as ${instead} first, and attach that.`;
}

/** The sentence for a file over its limit, which is the smaller one unless a video's is given. */
export function tooLargeSentence(most = MAX_ATTACHMENT_BYTES): string {
  return `That ${most > MAX_ATTACHMENT_BYTES ? "video" : "file"} is larger than ${most / (1024 * 1024)} MB, which is the most that can be attached.`;
}

export function tooManySentence(): string {
  return `A message can carry at most ${MAX_ATTACHMENTS} files.`;
}

/** "an Excel", "a PDF", "an MP4 video": a kind's label with the word that goes before it. */
export function withArticle(label: string): string {
  return /^([aeiou]|MP|M4)/i.test(label) ? `an ${label}` : `a ${label}`;
}

/** The sentence for a file whose bytes are not the kind its name ends with. */
export function notThatKindSentence(kind: AcceptedAttachment): string {
  return `That file's name ends in ${kind.extension}, but the file inside is not ${withArticle(kind.label)} file, so it was not attached.`;
}

/** The sentence for an Office file that turns out to carry macros although its name says it does not. */
function hiddenMacrosSentence(kind: AcceptedAttachment): string {
  return `That file's name ends in ${kind.extension}, but it holds macros, which are small programs inside a file, and Catervas does not accept those. Save it again without macros, and attach that.`;
}

/**
 * A sentence saying why a file cannot be attached, by its name and size alone, or null when it may be. The
 * browser asks this before it sends anything; the daemon asks it again, and then looks at the bytes.
 * `most` holds it to another limit than its kind's own, where the way it comes in carries less.
 */
export function attachmentProblem(name: string, bytes: number, most = attachmentLimit(name)): string | null {
  const lower = name.toLowerCase();
  const macro = Object.keys(WITH_MACROS).find((extension) => lower.endsWith(extension));
  if (macro) return macrosSentence(macro);
  if (!attachmentKind(name)) return wrongKindSentence();
  if (bytes > most) return tooLargeSentence(most);
  return null;
}

/**
 * A sentence saying why a file cannot be attached, by its name and its bytes, or null when it may be. The bytes
 * must be the kind the name ends with: a program renamed to `.pdf` is refused, and so is a `.docx` that holds
 * macros. Of a video, `bytes` may be only its opening, of VIDEO_OPENING_BYTES, with its whole size in `size`.
 */
export function attachmentBytesProblem(name: string, bytes: Uint8Array, size = bytes.byteLength): string | null {
  const early = attachmentProblem(name, size);
  if (early) return early;
  const found = fileKind(name, bytes);
  // A name that ends in a kind with macros was refused above, so here the macros were hidden inside.
  if (found.problem === "macros") return hiddenMacrosSentence(found.kind!);
  if (found.problem === "not-that-kind") return notThatKindSentence(found.kind);
  return null;
}

/**
 * What a file is, by its name and its bytes, or what is wrong with it: its name ends in no accepted kind
 * ("unknown"), it is a kind that carries macros ("macros", with the kind to save it as in `instead`), or its
 * bytes are not the kind its name ends with ("not-that-kind"). The size is not looked at here.
 */
export function fileKind(
  name: string,
  bytes: Uint8Array,
):
  | { problem: null; kind: AcceptedAttachment }
  | { problem: "unknown"; kind: null }
  | { problem: "macros"; kind: AcceptedAttachment | null; instead: string }
  | { problem: "not-that-kind"; kind: AcceptedAttachment } {
  const lower = name.toLowerCase();
  const macro = Object.keys(WITH_MACROS).find((extension) => lower.endsWith(extension));
  if (macro) return { problem: "macros", kind: null, instead: WITH_MACROS[macro]! };
  const kind = attachmentKind(name);
  if (!kind) return { problem: "unknown", kind: null };
  const found = recognise(kind.signature, bytes);
  if (found === "macros") return { problem: "macros", kind, instead: kind.extension };
  return found ? { problem: null, kind } : { problem: "not-that-kind", kind };
}

/** Whether `bytes` begins with `prefix`. */
function startsWith(bytes: Uint8Array, prefix: readonly number[], at = 0): boolean {
  if (bytes.byteLength < at + prefix.length) return false;
  return prefix.every((value, index) => bytes[at + index] === value);
}

const ascii = (text: string) => Array.from(text, (each) => each.charCodeAt(0));

/** The eight bytes every older Office file (`.doc`, `.xls`, `.ppt`) opens with. */
const OLDER_OFFICE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
/** A zip archive's first bytes, which every newer Office file is. */
const ZIP = [0x50, 0x4b, 0x03, 0x04];

/** The first bytes of a Matroska or WebM file. Which of the two it is comes a little after them, as a word. */
const EBML = [0x1a, 0x45, 0xdf, 0xa3];
/** The first bytes of a Windows Media file. */
const WINDOWS_MEDIA = [0x30, 0x26, 0xb2, 0x75, 0x8e, 0x66, 0xcf, 0x11, 0xa6, 0xd9, 0x00, 0xaa, 0x00, 0x62, 0xce, 0x6c];

/** The part inside each newer Office kind that shows what it is. */
const OFFICE_PART: Readonly<Record<string, { main: string; folder: string }>> = {
  word: { main: "word/document.xml", folder: "word/" },
  excel: { main: "xl/workbook.xml", folder: "xl/" },
  powerpoint: { main: "ppt/presentation.xml", folder: "ppt/" },
};

/** Whether the bytes are the kind the signature names: true, false, or "macros" for an Office file that holds them. */
function recognise(signature: AttachmentSignature, bytes: Uint8Array): boolean | "macros" {
  switch (signature) {
    case "pdf":
      // A PDF opens with `%PDF-`, though some programs put a few bytes before it, which readers allow.
      return indexOf(bytes.subarray(0, 1024), ascii("%PDF-")) !== -1;
    case "older-office":
      return startsWith(bytes, OLDER_OFFICE);
    case "word":
    case "excel":
    case "powerpoint": {
      if (!startsWith(bytes, ZIP)) return false;
      const names = zipEntryNames(bytes);
      if (names === null) return false;
      const part = OFFICE_PART[signature]!;
      if (!names.includes(part.main)) return false;
      // A file saved with macros keeps them in a part of its own.
      if (names.some((each) => each.startsWith(part.folder) && /vbaproject\.bin$/i.test(each))) return "macros";
      return true;
    }
    case "png":
      return startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case "jpeg":
      return startsWith(bytes, [0xff, 0xd8, 0xff]);
    case "gif":
      return startsWith(bytes, ascii("GIF87a")) || startsWith(bytes, ascii("GIF89a"));
    case "webp":
      return startsWith(bytes, ascii("RIFF")) && startsWith(bytes, ascii("WEBP"), 8);
    case "mp4":
      return startsWith(bytes, ascii("ftyp"), 4);
    case "quicktime":
      // Older QuickTime files do not open with their type, but with one of the parts a film is made of.
      return ["ftyp", "moov", "mdat", "wide", "free", "skip", "pnot"].some((part) => startsWith(bytes, ascii(part), 4));
    case "webm":
      return startsWith(bytes, EBML) && indexOf(bytes.subarray(0, 256), ascii("webm")) !== -1;
    case "matroska":
      // A WebM file is a Matroska file of a narrower kind, so it may carry either name.
      return startsWith(bytes, EBML) && ["matroska", "webm"].some((type) => indexOf(bytes.subarray(0, 256), ascii(type)) !== -1);
    case "avi":
      return startsWith(bytes, ascii("RIFF")) && startsWith(bytes, ascii("AVI "), 8);
    case "wmv":
      return startsWith(bytes, WINDOWS_MEDIA);
    case "mpeg":
      // A film with sound opens with a pack, and one of pictures alone with a sequence.
      return startsWith(bytes, [0x00, 0x00, 0x01, 0xba]) || startsWith(bytes, [0x00, 0x00, 0x01, 0xb3]);
    case "text":
      return looksLikeText(bytes);
    case "zip":
      return startsWith(bytes, ZIP) && zipEntryNames(bytes) !== null;
  }
}

/** Where `needle` first appears in `bytes`, or -1. */
function indexOf(bytes: Uint8Array, needle: readonly number[]): number {
  outer: for (let at = 0; at + needle.length <= bytes.byteLength; at += 1) {
    for (let index = 0; index < needle.length; index += 1) if (bytes[at + index] !== needle[index]) continue outer;
    return at;
  }
  return -1;
}

/**
 * Whether the bytes could be a text file. Text is not required to be UTF-8: a table saved from Excel on Windows
 * is often in an older way of storing text, and it is accepted unchanged. A file is refused only when it holds
 * bytes no text file holds, the control characters other than tab, line ends, form feed, escape and the old
 * end-of-file mark, which show it is another kind of file under a text name. Text stored in two bytes a
 * character (UTF-16) holds zero bytes, and is recognised by the mark it opens with.
 */
function looksLikeText(bytes: Uint8Array): boolean {
  if (startsWith(bytes, [0xff, 0xfe]) || startsWith(bytes, [0xfe, 0xff])) return bytes.byteLength % 2 === 0;
  for (const value of bytes) {
    if (value < 0x09 || (value > 0x0d && value < 0x1a) || (value > 0x1b && value < 0x20)) return false;
  }
  return true;
}

/**
 * The names of the entries in a zip archive, read from its central directory, which a zip keeps at its end. Null
 * when the bytes are not a whole zip archive.
 */
export function zipEntryNames(bytes: Uint8Array): string[] | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // The end record is the last 22 bytes, unless the archive has a comment, of at most 65535 bytes, after it.
  let end = -1;
  for (let at = bytes.byteLength - 22; at >= Math.max(0, bytes.byteLength - 22 - 65535); at -= 1) {
    if (view.getUint32(at, true) === 0x06054b50) {
      end = at;
      break;
    }
  }
  if (end === -1) return null;
  let count = view.getUint16(end + 10, true);
  let offset = view.getUint32(end + 16, true);
  // A large archive keeps its numbers in a second, wider end record, which a small locator before the end points to.
  if ((count === 0xffff || offset === 0xffffffff) && end >= 20 && view.getUint32(end - 20, true) === 0x07064b50) {
    const wide = Number(view.getBigUint64(end - 12, true));
    if (wide + 56 > bytes.byteLength || view.getUint32(wide, true) !== 0x06064b50) return null;
    count = Number(view.getBigUint64(wide + 32, true));
    offset = Number(view.getBigUint64(wide + 48, true));
  }
  const names: string[] = [];
  const decoder = new TextDecoder();
  let at = offset;
  for (let index = 0; index < count; index += 1) {
    if (at + 46 > bytes.byteLength || view.getUint32(at, true) !== 0x02014b50) return null;
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const commentLength = view.getUint16(at + 32, true);
    if (at + 46 + nameLength > bytes.byteLength) return null;
    names.push(decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength)));
    at += 46 + nameLength + extraLength + commentLength;
  }
  return names;
}

/**
 * A file name that is safe to write in a folder of Catervas's choosing. Only the last part of what was given is
 * kept, so that no folder in it, and no `..`, can lead out of the folder; anything but letters, digits and a few
 * marks becomes a dash; and the name is kept short. The result always keeps the accepted ending.
 */
export function safeAttachmentName(given: string): string {
  const last = given.split(/[\\/]/).pop() ?? "";
  const extension = endingOf(last)?.extension ?? "";
  const stem = last.slice(0, last.length - extension.length);
  const cleaned = stem
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N}._ ()-]/gu, "-")
    .replace(/^[.\s-]+/, "")
    .slice(0, 100)
    .trim();
  return `${cleaned === "" ? "document" : cleaned}${extension}`;
}

/** A size in the words the chat shows, such as "820 KB" or "2.4 MB". */
export function attachmentSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  const megabytes = bytes / (1024 * 1024);
  return `${megabytes < 10 ? megabytes.toFixed(1) : Math.round(megabytes)} MB`;
}

/** One file named in the note Catervas adds to a message that carried files. */
export interface NotedAttachment {
  name: string;
  /** Its size in words, as the note gives it, such as "2.4 MB". */
  size: string;
  /** Where the agent finds it. */
  path: string;
}

/** How the note on attached files begins. */
export const ATTACHMENT_NOTE_START = "The person attached ";

/** One line of the note: the file's name, its size, and where it is. */
export function attachmentNoteLine(file: NotedAttachment): string {
  return `- ${file.name} (${file.size}): ${file.path}`;
}

/**
 * A message read back into what the person wrote and the files Catervas noted under it, so that the chat shows
 * the files as files and not as the note's text. A message with no note comes back unchanged, with no files.
 */
export function readAttachmentNote(message: string): { body: string; files: NotedAttachment[] } {
  // The note on what is going on in the workspace comes last, after the files; it is never part of what was typed.
  const text = withoutWorkspaceNote(message).body;
  const at = text.startsWith(ATTACHMENT_NOTE_START) ? 0 : text.lastIndexOf(`\n\n${ATTACHMENT_NOTE_START}`);
  if (at === -1) return { body: text, files: [] };
  const note = text.slice(at === 0 ? 0 : at + 2);
  const files: NotedAttachment[] = [];
  for (const line of note.split("\n")) {
    const match = /^- (.+?) \(([^()]+)\): (.+)$/.exec(line);
    if (match) files.push({ name: match[1]!, size: match[2]!, path: match[3]! });
  }
  if (files.length === 0) return { body: text, files: [] };
  return { body: text.slice(0, at), files };
}
