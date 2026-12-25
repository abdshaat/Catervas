import { createRequire } from "node:module";
import { finished } from "node:stream/promises";
import zlib from "node:zlib";
import { Aside, TooMany, TooMuch } from "./aside.js";
import { CatervasError } from "./errors.js";
import { downloadDisposition, type WorkspaceFiles } from "./files.js";
import type { WorkspaceItems } from "./items.js";
import { innerPageOf, type InlineContent, type PageBlock, type TableContent } from "./page-markdown.js";

/*
 * One page as a Word file (.docx) or a PDF file, made from the page's stored blocks (the editor's own form, see
 * page-markdown.ts), for the dashboard's "Export as Word" and "Export as PDF" and the agent tool export_page. Word
 * files are written with `docx` and PDF files with `pdfmake` (on `pdfkit`), both MIT. Both are loaded only when a
 * page is exported, so the daemon does not start slower.
 *
 * The blocks are first read into one plain list of parts (`partsOf`), so that both formats follow the same rules,
 * and then each format writes the parts. How each kind of block looks:
 *
 * | Block                       | Word (.docx)                                          | PDF                                                  |
 * | --------------------------- | ----------------------------------------------------- | ---------------------------------------------------- |
 * | The page's name and emoji   | Title style, emoji first                              | Large bold line; the emoji is left out (see fonts)   |
 * | Heading 1 to 6              | Word's Heading 1 to 6                                 | Bold, 20 to 11 pt                                    |
 * | Paragraph, toggle, callout  | Plain paragraph                                       | Plain paragraph                                      |
 * | Bold, italic, underline,    | The same run styles                                   | The same styles (bold, italics, underline, struck)   |
 * |   strike                    |                                                       |                                                      |
 * | Inline code                 | Consolas on grey shading                              | Courier on grey                                      |
 * | Link to a web address       | A real hyperlink (http, https and mailto only)        | A clickable link, in blue                            |
 * | Other links                 | Their text only                                       | Their text only                                      |
 * | Link to another page        | Its shown text, as plain text                         | The same                                             |
 * | Formula                     | Its LaTeX between $ signs, as inline code             | The same                                             |
 * | Bulleted list               | Word bullets, a level for each step in                | "•", "–", "·" by level, indented                     |
 * | Numbered list               | Word numbering 1. a. i. by level; each list from 1    | The same numbers, worked out here                    |
 * |                             |   (or from its own start)                             |                                                      |
 * | Checklist                   | "☐ " or "☑ " before the text                          | A drawn box, ticked when done                        |
 * | Quote                       | Grey bar on the left, grey italic text                | The same                                             |
 * | Code block                  | Consolas, on a grey shaded paragraph                  | Courier 9 pt in a grey box, spaces kept              |
 * | Table                       | A Word table, full width; header rows bold and grey   | The same, with thin grey lines                       |
 * | Picture of this workspace   | The picture itself (PNG or JPEG), at most 6.5 inches  | The same                                             |
 * |   (PNG or JPEG)             |   wide, its caption under it                          |                                                      |
 * | Any other picture           | Its caption, or else its address, in italics          | The same                                             |
 * | Video, audio or file        | Its name, linked when its address is a web address    | The same                                             |
 * | Divider                     | A thin line                                           | A thin grey line                                     |
 * | Page inside (kind "page")   | Left out, with everything under it                    | Left out                                             |
 * | Blocks under a block        | Written after it, indented one step                   | The same                                             |
 *
 * Both are US Letter (Catervas Solutions is in Maryland) with 1-inch margins, and show the page number in the footer.
 *
 * Fonts. A PDF holds its fonts, and the only font files the daemon can count on wherever it is installed are the
 * Roboto files that come with pdfmake (SIL Open Font License 1.1). Roboto shows Latin, Greek and Cyrillic letters with their
 * accents. It has no Arabic or Chinese letters and no emoji. Emoji are left out of the PDF, and every other letter
 * Roboto lacks, such as Arabic or Chinese, is written as "�", the sign for a letter that cannot be shown. (Left to
 * pdfkit, such letters were empty boxes, and right-to-left Arabic boxes were drawn over the words after them.) Code uses pdfkit's built-in Courier, which knows only
 * Western letters, so code holding other letters is written in Roboto instead. A Word file holds no fonts: Word shows
 * every letter with the fonts of the computer it runs on.
 *
 * Nothing in a page decides what pdfmake reads: pictures are given to it as bytes read here from the workspace's own
 * files, it is told to fetch no web address, and it may open only its own font files.
 */

export type ExportFormat = "docx" | "pdf";

/** What each format is called, its file ending and the type a browser is told. */
export const EXPORT_FORMATS: Readonly<Record<ExportFormat, { label: string; extension: string; type: string }>> = {
  docx: { label: "Word", extension: ".docx", type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" },
  pdf: { label: "PDF", extension: ".pdf", type: "application/pdf" },
};

/** A format asked for, or a sentence that says which there are. */
export function exportFormatOf(value: unknown): ExportFormat {
  if (value === "docx" || value === "pdf") return value;
  throw new CatervasError(400, 'Choose the format "docx", for a Word file, or "pdf", for a PDF file.');
}

/** A text run, with its styles. `href` is set only for a web address. */
interface Run {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  code?: boolean;
  href?: string;
}

/** A picture of the workspace, read to put in the file. */
interface Picture {
  bytes: Uint8Array;
  type: "png" | "jpg";
  /** Its size in pixels. */
  width: number;
  height: number;
}

/** One part of the exported page, with how far it is indented, in steps. */
type Part =
  | { kind: "heading"; level: number; runs: Run[] }
  | { kind: "paragraph"; runs: Run[]; depth: number }
  | { kind: "item"; list: "bullet" | "number" | "check"; runs: Run[]; depth: number; checked: boolean; listId: number; number: number; start: number }
  | { kind: "quote"; runs: Run[]; depth: number }
  | { kind: "code"; text: string; depth: number }
  | { kind: "table"; rows: Run[][][]; headerRows: number; depth: number }
  | { kind: "picture"; picture: Picture | null; caption: string; address: string; depth: number }
  | { kind: "divider" };

/** A page ready to be written in either format. */
export interface PageForExport {
  name: string;
  emoji: string | null;
  parts: Part[];
}

/** An exported page: its file name, its type and its bytes. */
export interface ExportedPage {
  name: string;
  type: string;
  bytes: Uint8Array;
}

/**
 * The most bytes of pictures one export holds; the pictures after it are written as their captions. It stays under
 * the 20 MB a file given to the person may hold, with room for the words.
 */
const MOST_PICTURE_BYTES = 16 * 1024 * 1024;

/**
 * Whether a PNG holds what its size says. The writer believes the last size in the file and unpacks all that is packed,
 * and a hostile file can give a second size, or some gigabytes in two megabytes.
 */
export async function soundPng(bytes: Buffer, width: number, height: number): Promise<boolean> {
  // At most eight bytes for each dot, and one more for each line in each of seven passes.
  const most = width * height * 8 + height * 7 + 1_024;
  // The unpacked bytes are only counted, and none is kept.
  const unpack = zlib.createInflate();
  let unpacked = 0;
  unpack.on("data", (part: Buffer) => {
    if ((unpacked += part.length) > most) unpack.destroy(new Error("too much"));
  });
  const ended = finished(unpack).then(() => true, () => false);
  let heads = 0;
  let parts = 0;
  for (let at = 8; at + 8 <= bytes.length; ) {
    // An honest picture of the largest size has some thousand parts.
    if (++parts > 20_000) {
      unpack.destroy();
      return false;
    }
    const length = bytes.readUInt32BE(at);
    const type = bytes.toString("latin1", at + 4, at + 8);
    const body = bytes.subarray(at + 8, at + 8 + length);
    if (type === "IHDR" && (++heads > 1 || body.length < 8 || body.readUInt32BE(0) !== width || body.readUInt32BE(4) !== height)) {
      unpack.destroy();
      return false;
    }
    if (type === "IDAT" && !unpack.destroyed) unpack.write(body);
    if (type === "IEND") break;
    at += length + 12;
  }
  unpack.end();
  return (await ended) && heads === 1;
}

/** The most dots of all pictures together, about ten photos of a phone. */
const MOST_PICTURE_DOTS = 120_000_000;

const WEB_ADDRESS = /^(https?:|mailto:)/i;
const webAddress = (href: string): string | undefined => (WEB_ADDRESS.test(href.trim()) ? href.trim() : undefined);

/** What reading the blocks needs: the names of the workspace's pages and its pictures. */
interface Readers {
  pageName: (pageId: string) => string | null;
  picture: (address: string) => Promise<Picture | null>;
}

function runsOf(content: unknown, readers: Readers): Run[] {
  if (typeof content === "string") return content === "" ? [] : [{ text: content }];
  if (!Array.isArray(content)) return [];
  const runs: Run[] = [];
  for (const each of content as InlineContent[]) {
    if (!each || typeof each !== "object") continue;
    switch (each.type) {
      case "text": {
        const styles = each.styles ?? {};
        runs.push({
          text: each.text ?? "",
          ...(styles.bold === true && { bold: true }),
          ...(styles.italic === true && { italic: true }),
          ...(styles.underline === true && { underline: true }),
          ...(styles.strike === true && { strike: true }),
          ...(styles.code === true && { code: true }),
        });
        break;
      }
      case "link": {
        const href = webAddress(each.href ?? "");
        for (const run of runsOf(each.content, readers)) runs.push(href ? { ...run, href } : run);
        break;
      }
      case "pageLink": {
        // Links between pages are leaving Catervas: a link is written as the words it shows.
        const props = each.props ?? { pageId: "" };
        const text = readers.pageName(props.pageId) ?? props.name ?? props.ref ?? "";
        if (text !== "") runs.push({ text });
        break;
      }
      case "formula": {
        const latex = each.props?.latex ?? "";
        if (latex !== "") runs.push({ text: `$${latex}$`, code: true });
        break;
      }
    }
  }
  return runs.filter((run) => run.text !== "");
}

const plainText = (runs: Run[]) => runs.map((run) => run.text).join("");

/** A picture written in Markdown, alone on its line: `![caption](address)`. */
const MARKDOWN_PICTURE = /^!\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)$/;

/** Read a page's blocks into the parts both formats write. */
async function partsOf(blocks: PageBlock[], readers: Readers): Promise<Part[]> {
  const parts: Part[] = [];
  let lists = 0;
  const walk = async (list: PageBlock[], depth: number) => {
    // The numbered list the blocks just before belong to, so that each list counts from its own start.
    let numbered: { listId: number; start: number; next: number } | null = null;
    for (const block of list) {
      if (!block || typeof block !== "object") continue;
      if (block.type !== "numberedListItem") numbered = null;
      // A page inside is left out, with whatever sits under it.
      if (block.type === "page" || innerPageOf(block) !== null) continue;
      const props = block.props ?? {};
      const runs = block.type === "table" || block.type === "codeBlock" ? [] : runsOf(block.content, readers);
      // A line kept exactly as written, such as a picture in Markdown, which has no block of its own.
      const kept = typeof block.raw === "string" && plainText(runs) === block.raw ? block.raw.trim() : null;
      const pictured = kept === null ? null : MARKDOWN_PICTURE.exec(kept);
      if (pictured) {
        parts.push({ kind: "picture", picture: await readers.picture(pictured[2]!), caption: pictured[1]!.trim(), address: pictured[2]!, depth });
      } else if (kept !== null) {
        // Raw HTML or a line with pictures among words: its words, with each picture as its caption.
        const text = kept.replace(/!\[((?:(?!!\[)[^\]])*)\]\((?:(?!\]\()[^)])*\)/g, "$1");
        if (text.trim() !== "") parts.push({ kind: "paragraph", runs: [{ text }], depth });
      } else {
        switch (block.type) {
          case "heading": {
            const level = Math.min(6, Math.max(1, Math.round(Number(props.level ?? 1)) || 1));
            parts.push({ kind: "heading", level, runs });
            break;
          }
          case "bulletListItem":
            parts.push({ kind: "item", list: "bullet", runs, depth, checked: false, listId: 0, number: 0, start: 1 });
            break;
          case "checkListItem":
            parts.push({ kind: "item", list: "check", runs, depth, checked: props.checked === true, listId: 0, number: 0, start: 1 });
            break;
          case "numberedListItem": {
            if (numbered === null) {
              // At most nine digits, as in Markdown.
              const given = Math.round(Number(props.start ?? 1));
              const start = Number.isSafeInteger(given) ? Math.min(999_999_999, Math.max(0, given || 1)) : 1;
              numbered = { listId: ++lists, start, next: start };
            }
            parts.push({ kind: "item", list: "number", runs, depth, checked: false, listId: numbered.listId, number: numbered.next++, start: numbered.start });
            break;
          }
          case "quote":
            parts.push({ kind: "quote", runs, depth });
            break;
          case "codeBlock":
            parts.push({ kind: "code", text: plainText(runsOf(block.content, readers)), depth });
            break;
          case "divider":
            parts.push({ kind: "divider" });
            break;
          case "table": {
            const table = block.content as TableContent | undefined;
            if (!table || table.type !== "tableContent" || !Array.isArray(table.rows) || table.rows.length === 0) break;
            const rows = table.rows.map((row) =>
              (Array.isArray(row?.cells) ? row.cells : []).map((cell) => runsOf(Array.isArray(cell) ? cell : cell?.content, readers)),
            );
            const columns = Math.max(1, ...rows.map((row) => row.length));
            for (const row of rows) while (row.length < columns) row.push([]);
            parts.push({ kind: "table", rows, headerRows: Math.min(rows.length, Math.max(0, Number(table.headerRows ?? 0) || 0)), depth });
            break;
          }
          case "image": {
            const address = typeof props.url === "string" ? props.url : "";
            const caption = [props.caption, props.name].find((each): each is string => typeof each === "string" && each.trim() !== "")?.trim() ?? "";
            if (address !== "" || caption !== "") parts.push({ kind: "picture", picture: address === "" ? null : await readers.picture(address), caption, address, depth });
            break;
          }
          case "video":
          case "audio":
          case "file": {
            const address = typeof props.url === "string" ? props.url : "";
            const name = typeof props.name === "string" && props.name.trim() !== "" ? props.name.trim() : address;
            const href = webAddress(address);
            if (name !== "") parts.push({ kind: "paragraph", runs: [{ text: name, ...(href && { href }) }], depth });
            break;
          }
          default:
            // A paragraph, a toggle, a callout or any other block with words: a plain paragraph.
            if (Array.isArray(block.content) || typeof block.content === "string") parts.push({ kind: "paragraph", runs, depth });
        }
      }
      if (Array.isArray(block.children) && block.children.length > 0) await walk(block.children, depth + 1);
    }
  };
  await walk(blocks, 0);
  return parts;
}

/**
 * A page of a workspace, read for export. A page in the Deleted list, or something that is not a page, is not
 * found. Its pictures are read when they are this workspace's own PNG or JPEG files.
 */
export async function pageForExport(items: WorkspaceItems, files: WorkspaceFiles, pageId: string, groupId?: string): Promise<PageForExport> {
  const page = items.get(pageId, groupId);
  if (page.kind !== "page") throw new CatervasError(404, `This workspace has nothing with the id "${pageId}".`);
  if (page.deleted) throw new CatervasError(404, `The page "${page.name}" is in the Deleted list. Bring it back before you export it.`);
  const names = new Map(items.summaries(page.groupId).map((each) => [each.id, each.name]));
  let pictureBytes = 0;
  let pictureDots = 0;
  const readers: Readers = {
    pageName: (id) => names.get(id) ?? null,
    picture: async (address) => {
      let path: string;
      try {
        path = new URL(address, "http://catervas.invalid").pathname;
      } catch {
        return null;
      }
      const found = /^\/api\/groups\/([^/]+)\/files\/([^/]+)$/.exec(path);
      if (!found || decodeURIComponent(found[1]!) !== page.groupId) return null;
      try {
        const file = files.get(decodeURIComponent(found[2]!), page.groupId);
        const type = file.type === "image/png" ? "png" : file.type === "image/jpeg" ? "jpg" : null;
        if (type === null || pictureBytes + file.bytes > MOST_PICTURE_BYTES) return null;
        // A small file can say that it is a very large picture, and the writer then takes the memory for all of it.
        const dots = (file.width ?? Infinity) * (file.height ?? Infinity);
        if (!(pictureDots + dots <= MOST_PICTURE_DOTS)) return null;
        pictureDots += dots;
        pictureBytes += file.bytes;
        const stream = await files.open(file.id, page.groupId);
        const chunks: Uint8Array[] = [];
        const reader = stream.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
        }
        const bytes = new Uint8Array(Buffer.concat(chunks));
        if (type === "png" && !(await soundPng(Buffer.from(bytes.buffer), file.width!, file.height!))) return null;
        return { bytes, type, width: file.width ?? 600, height: file.height ?? 400 };
      } catch {
        // A picture that is gone is written as its caption.
        return null;
      }
    },
  };
  const blocks = Array.isArray(page.content.blocks) ? (page.content.blocks as PageBlock[]) : [];
  return { name: page.name, emoji: page.emoji ?? null, parts: await partsOf(blocks, readers) };
}

/**
 * The page's name as a file name, keeping every letter, with the format's ending. It is cut to 100 letters, never
 * inside a letter such as an emoji, which is two parts in JavaScript and cannot be written in a header cut in half.
 */
export function exportFileName(name: string, format: ExportFormat): string {
  // The same marks as the workspace export's `fileSafe` are taken out, as no computer's folders allow them.
  const safe = name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim();
  const cut = Array.from(safe).slice(0, 100).join("").trim();
  return `${cut || "Page"}${EXPORT_FORMATS[format].extension}`;
}

/** The page with each picture written as its caption, for when a picture's bytes cannot be read as a picture. */
function withoutPictures(page: PageForExport): PageForExport {
  return { ...page, parts: page.parts.map((part) => (part.kind === "picture" ? { ...part, picture: null } : part)) };
}

/** Export a page of a workspace in a format. */
export async function exportPage(items: WorkspaceItems, files: WorkspaceFiles, pageId: string, format: ExportFormat, groupId?: string): Promise<ExportedPage> {
  const { name } = items.get(pageId, groupId);
  let bytes: Uint8Array;
  try {
    bytes = await beside.run<Uint8Array>(async () => [await pageForExport(items, files, pageId, groupId), format]);
  } catch (error) {
    if (error instanceof TooMany) throw new CatervasError(429, "Catervas still writes other files that you asked for. Try again when they are done.");
    if (error instanceof TooMuch) throw new CatervasError(400, `"${name}" takes too long to write as a file. Very long words and very long code blocks are slow. Divide the page, or put that part in a file.`);
    throw error;
  }
  return { name: exportFileName(name, format), type: EXPORT_FORMATS[format].type, bytes };
}

/**
 * The writers run beside Catervas (aside.ts), because a page can hold something that takes them many minutes, such as one
 * very long word. The program starts from the built files, also when a test runs the source.
 */
const beside = new Aside({ module: new URL("../dist/page-export.js", import.meta.url), work: "written", ms: 60_000, memory: 1536, most: 300 * 1024 * 1024, once: true, waiting: 3 });

/** The page in a format. Only `exportPage` calls it, in the program beside Catervas. */
export async function written(page: PageForExport, format: ExportFormat): Promise<Uint8Array> {
  const write = format === "docx" ? toDocx : toPdf;
  // A file that only claims to be a picture, such as one cut short, stops the writer: then the pictures are captions.
  return write(page).catch(() => write(withoutPictures(page)));
}

/** The headers of an exported page sent to a browser as a download. */
export function exportHeaders(file: ExportedPage): Record<string, string> {
  return {
    "content-type": file.type,
    "content-length": String(file.bytes.length),
    "content-disposition": downloadDisposition(file.name),
    "x-content-type-options": "nosniff",
    "cache-control": "no-store",
  };
}

/** A picture's size in points, at most `most` wide and `tallest` tall, never larger than it is. */
function fitted(picture: Picture, most: number, tallest: number): { width: number; height: number } {
  // A picture's pixels are shown at 96 to the inch, as a browser shows them: 0.75 points each.
  let width = Math.max(1, picture.width * 0.75);
  let height = Math.max(1, picture.height * 0.75);
  const scale = Math.min(1, most / width, tallest / height);
  width *= scale;
  height *= scale;
  return { width: Math.round(width), height: Math.round(height) };
}

// ---- Word -------------------------------------------------------------------------------------------------------

/** The page as a Word file. */
async function toDocx(page: PageForExport): Promise<Uint8Array> {
  const d = await import("docx");
  type Child = InstanceType<typeof d.TextRun> | InstanceType<typeof d.ExternalHyperlink> | InstanceType<typeof d.ImageRun>;
  const STEP = 360; // twips, a quarter of an inch, for each step in

  const textRuns = (run: Run, extra: { bold?: boolean } = {}): InstanceType<typeof d.TextRun>[] =>
    run.text.split("\n").map(
      (line, index) =>
        new d.TextRun({
          text: line,
          ...(index > 0 && { break: 1 }),
          ...((run.bold || extra.bold) && { bold: true }),
          ...(run.italic && { italics: true }),
          ...((run.underline || run.href) && { underline: {} }),
          ...(run.strike && { strike: true }),
          ...(run.href && { color: "0563C1" }),
          ...(run.code && { font: "Consolas", shading: { type: d.ShadingType.CLEAR, color: "auto", fill: "EFEFEF" } }),
        }),
    );
  const children = (runs: Run[], extra: { bold?: boolean } = {}): Child[] => {
    const out: Child[] = [];
    for (let index = 0; index < runs.length; ) {
      const run = runs[index]!;
      if (!run.href) {
        out.push(...textRuns(run, extra));
        index += 1;
        continue;
      }
      // Runs next to each other with the same address are one link.
      const linked: InstanceType<typeof d.TextRun>[] = [];
      while (index < runs.length && runs[index]!.href === run.href) linked.push(...textRuns(runs[index++]!, extra));
      out.push(new d.ExternalHyperlink({ link: run.href, children: linked }));
    }
    return out;
  };

  const headings = [d.HeadingLevel.HEADING_1, d.HeadingLevel.HEADING_2, d.HeadingLevel.HEADING_3, d.HeadingLevel.HEADING_4, d.HeadingLevel.HEADING_5, d.HeadingLevel.HEADING_6];
  const BULLETS = ["•", "◦", "▪"];
  const NUMBER_FORMATS = [d.LevelFormat.DECIMAL, d.LevelFormat.LOWER_LETTER, d.LevelFormat.LOWER_ROMAN];
  const levels = (kind: "bullet" | "number", start = 1) =>
    Array.from({ length: 9 }, (_, level) => ({
      level,
      format: kind === "bullet" ? d.LevelFormat.BULLET : NUMBER_FORMATS[level % 3]!,
      text: kind === "bullet" ? BULLETS[level % 3]! : `%${level + 1}.`,
      start,
      alignment: d.AlignmentType.LEFT,
      style: { paragraph: { indent: { left: STEP * (level + 1), hanging: STEP } } },
    }));
  // Each start a numbered list has needs a numbering of its own, as Word keeps the start with the numbering.
  const starts = new Set<number>();
  for (const part of page.parts) if (part.kind === "item" && part.list === "number" && part.start !== 1) starts.add(part.start);
  const numbering = [
    { reference: "bullets", levels: levels("bullet") },
    { reference: "numbers", levels: levels("number") },
    ...[...starts].map((start) => ({ reference: `numbers-from-${start}`, levels: levels("number", start) })),
  ];

  const body: (InstanceType<typeof d.Paragraph> | InstanceType<typeof d.Table>)[] = [];
  const title = `${page.emoji ? `${page.emoji} ` : ""}${page.name}`;
  body.push(new d.Paragraph({ heading: d.HeadingLevel.TITLE, children: [new d.TextRun(title)] }));
  const grey = { style: d.BorderStyle.SINGLE, size: 4, color: "BFBFBF" };
  for (const part of page.parts) {
    switch (part.kind) {
      case "heading":
        body.push(new d.Paragraph({ heading: headings[part.level - 1]!, children: children(part.runs) }));
        break;
      case "paragraph":
        body.push(new d.Paragraph({ children: children(part.runs), ...(part.depth > 0 && { indent: { left: STEP * part.depth } }) }));
        break;
      case "item": {
        const level = Math.min(8, part.depth);
        if (part.list === "check") {
          body.push(new d.Paragraph({ children: [new d.TextRun(part.checked ? "☑ " : "☐ "), ...children(part.runs)], indent: { left: STEP * (part.depth + 1), hanging: STEP } }));
        } else if (part.list === "bullet") {
          body.push(new d.Paragraph({ children: children(part.runs), numbering: { reference: "bullets", level } }));
        } else {
          const reference = part.start === 1 ? "numbers" : `numbers-from-${part.start}`;
          body.push(new d.Paragraph({ children: children(part.runs), numbering: { reference, level, instance: part.listId } }));
        }
        break;
      }
      case "quote":
        body.push(
          new d.Paragraph({
            children: children(part.runs.map((run) => ({ ...run, italic: true }))),
            indent: { left: STEP * (part.depth + 1) },
            border: { left: { ...grey, size: 18, space: 8 } },
          }),
        );
        break;
      case "code":
        body.push(
          new d.Paragraph({
            children: part.text.split("\n").map((line, index) => new d.TextRun({ text: line, font: "Consolas", size: 19, ...(index > 0 && { break: 1 }) })),
            shading: { type: d.ShadingType.CLEAR, color: "auto", fill: "F2F2F2" },
            ...(part.depth > 0 && { indent: { left: STEP * part.depth } }),
          }),
        );
        break;
      case "table":
        body.push(
          new d.Table({
            width: { size: 100, type: d.WidthType.PERCENTAGE },
            ...(part.depth > 0 && { indent: { size: STEP * part.depth, type: d.WidthType.DXA } }),
            borders: { top: grey, bottom: grey, left: grey, right: grey, insideHorizontal: grey, insideVertical: grey },
            rows: part.rows.map(
              (cells, row) =>
                new d.TableRow({
                  tableHeader: row < part.headerRows,
                  children: cells.map(
                    (cell) =>
                      new d.TableCell({
                        children: [new d.Paragraph({ children: children(cell, { bold: row < part.headerRows }) })],
                        ...(row < part.headerRows && { shading: { type: d.ShadingType.CLEAR, color: "auto", fill: "F2F2F2" } }),
                      }),
                  ),
                }),
            ),
          }),
          // Word needs a paragraph between two tables, and the space reads better.
          new d.Paragraph({}),
        );
        break;
      case "picture": {
        const indent = part.depth > 0 ? { indent: { left: STEP * part.depth } } : {};
        if (part.picture) {
          // Word's sizes for a picture are in pixels at 96 to the inch: at most 6.5 inches wide and 8 tall.
          const size = fitted(part.picture, 468, 576);
          body.push(
            new d.Paragraph({
              ...indent,
              children: [new d.ImageRun({ type: part.picture.type, data: part.picture.bytes, transformation: { width: Math.round(size.width / 0.75), height: Math.round(size.height / 0.75) }, altText: { name: part.caption || "Picture", description: part.caption, title: part.caption } })],
            }),
          );
          if (part.caption) body.push(new d.Paragraph({ ...indent, children: [new d.TextRun({ text: part.caption, italics: true, size: 18, color: "595959" })] }));
        } else {
          const href = webAddress(part.address);
          body.push(new d.Paragraph({ ...indent, children: children([{ text: part.caption || part.address, italic: true, ...(href && { href }) }]) }));
        }
        break;
      }
      case "divider":
        body.push(new d.Paragraph({ thematicBreak: true, children: [] }));
        break;
    }
  }

  const document = new d.Document({
    creator: "Catervas",
    title: page.name,
    numbering: { config: numbering },
    sections: [
      {
        properties: { page: { size: { width: 12240, height: 15840 }, margin: { top: 1440, right: 1440, bottom: 1440, left: 1440 } } },
        footers: {
          default: new d.Footer({
            children: [new d.Paragraph({ alignment: d.AlignmentType.CENTER, children: [new d.TextRun({ children: [d.PageNumber.CURRENT], size: 18, color: "595959" })] })],
          }),
        },
        children: body,
      },
    ],
  });
  return new Uint8Array(await d.Packer.toBuffer(document));
}

// ---- PDF --------------------------------------------------------------------------------------------------------

/** What of pdfmake is used here. It comes without its own descriptions of its types. */
interface PdfMake {
  setFonts(fonts: Record<string, Record<string, string>>): void;
  setUrlAccessPolicy(allowed: (url: string) => boolean): void;
  setLocalAccessPolicy(allowed: (path: string) => boolean): void;
  createPdf(document: Record<string, unknown>): { getBuffer(): Promise<Uint8Array> };
}

/** pdfkit's own Courier, which needs no font file. */
const COURIER = { normal: "Courier", bold: "Courier-Bold", italics: "Courier-Oblique", bolditalics: "Courier-BoldOblique" };

let pdfmakeReady: PdfMake | null = null;

/** The letters Roboto has, read from its file once; null when they could not be read, and every letter is kept. */
let robotoLetters: Set<number> | null = null;

/** pdfmake, made ready once: its fonts, and no reading of any web address or file but its own fonts. */
function pdfmake(): PdfMake {
  if (pdfmakeReady) return pdfmakeReady;
  const require = createRequire(import.meta.url);
  const made = require("pdfmake") as PdfMake;
  const roboto = (require("pdfmake/fonts/Roboto.js") as { Roboto: Record<string, string> }).Roboto;
  const allowed = new Set([...Object.values(roboto), ...Object.values(COURIER)]);
  made.setFonts({ Roboto: roboto, Courier: COURIER });
  made.setUrlAccessPolicy(() => false);
  made.setLocalAccessPolicy((path) => allowed.has(path));
  try {
    // fontkit, which pdfkit reads fonts with, says which letters Roboto has.
    const fontkit = createRequire(createRequire(require.resolve("pdfmake")).resolve("pdfkit"))("fontkit") as { openSync(path: string): { characterSet: number[] } };
    robotoLetters = new Set(fontkit.openSync(roboto.normal!).characterSet);
  } catch {
    robotoLetters = null;
  }
  pdfmakeReady = made;
  return made;
}

/** Letters Courier can show: those of Western languages. */
const WESTERN = /^[\t\n\r -~ -ÿ–—‘’“”•…€]*$/;

/** Emoji, which no font in the PDF has, with what joins and changes them. */
const EMOJI = /(?:[\u{1F000}-\u{1FAFF}]|[\u{2600}-\u{27BF}]|[\u{2B00}-\u{2BFF}]|[\u{1F1E6}-\u{1F1FF}])[\u{FE0F}\u{1F3FB}-\u{1F3FF}]?|[\u{FE0F}\u{200D}\u{20E3}]/gu;
/** Text as the PDF can show it: without emoji, and with "�" for each other letter Roboto lacks. */
function printable(text: string): string {
  const letters = robotoLetters;
  // An accent written as its own mark after the letter, as macOS often writes one, is put together with it first.
  const left = text.normalize("NFC").replace(EMOJI, "");
  if (letters === null) return left;
  // An invisible mark the font lacks, such as the one that sets the direction of text, is left out.
  return left.replace(/[^\s]/gu, (letter) => (letters.has(letter.codePointAt(0)!) ? letter : /\p{Cf}/u.test(letter) ? "" : "\uFFFD"));
}

/** The page as a PDF file. */
async function toPdf(page: PageForExport): Promise<Uint8Array> {
  // Made ready first, as it reads which letters Roboto has.
  const maker = pdfmake();
  const STEP = 18; // points, a quarter of an inch, for each step in
  const WIDTH = 468; // the width of the text on US Letter with 1-inch margins
  const GREY = "#BFBFBF";
  const codeFont = (text: string) => (WESTERN.test(text) ? "Courier" : "Roboto");

  const inline = (runs: Run[], extra: { bold?: boolean; italic?: boolean } = {}) =>
    runs
      .map((run) => ({ ...run, text: run.code && WESTERN.test(run.text) ? run.text : printable(run.text) }))
      .filter((run) => run.text !== "")
      .map((run) => {
        const decoration = [run.underline || run.href ? "underline" : null, run.strike ? "lineThrough" : null].filter((each): each is string => each !== null);
        return {
          text: run.text,
          ...((run.bold || extra.bold) && { bold: true }),
          ...((run.italic || extra.italic) && { italics: true }),
          ...(decoration.length > 0 && { decoration: decoration.length === 1 ? decoration[0] : decoration }),
          ...(run.href && { link: run.href, color: "#0B5CAD" }),
          ...(run.code && { font: codeFont(run.text), background: "#EFEFEF" }),
        };
      });
  /** A line's words; an empty line keeps its height. */
  const words = (runs: Run[], extra: { bold?: boolean; italic?: boolean } = {}) => {
    const out = inline(runs, extra);
    return out.length > 0 ? out : " ";
  };

  // Roboto has no "◦" or "▪", which Word uses for the second and third levels.
  const BULLETS = ["•", "–", "·"];
  const label = (number: number, depth: number) => {
    const kind = depth % 3;
    if (kind === 0) return `${number}.`;
    if (kind === 1) {
      let letters = "";
      for (let left = Math.max(1, number); left > 0; left = Math.floor((left - 1) / 26)) letters = String.fromCharCode(97 + ((left - 1) % 26)) + letters;
      return `${letters}.`;
    }
    const romans: [number, string][] = [[1000, "m"], [900, "cm"], [500, "d"], [400, "cd"], [100, "c"], [90, "xc"], [50, "l"], [40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"]];
    let left = Math.max(1, Math.min(3999, number));
    let roman = "";
    for (const [value, letters] of romans) while (left >= value) {
      roman += letters;
      left -= value;
    }
    return `${roman}.`;
  };
  const box = (checked: boolean) => ({
    width: 16,
    canvas: [
      { type: "rect", x: 0, y: 3, w: 8.5, h: 8.5, r: 1, lineWidth: 0.8, lineColor: "#555555" },
      ...(checked ? [{ type: "polyline", points: [{ x: 1.8, y: 7.2 }, { x: 3.8, y: 9.6 }, { x: 7.2, y: 4.4 }], lineWidth: 1.2, lineColor: "#222222" }] : []),
    ],
  });

  const content: unknown[] = [{ text: printable(page.name).trim() || "Page", fontSize: 24, bold: true, margin: [0, 0, 0, 14] }];
  const sizes = [20, 16, 14, 12, 11, 11];
  for (const part of page.parts) {
    switch (part.kind) {
      case "heading":
        content.push({ text: words(part.runs), fontSize: sizes[part.level - 1], bold: true, margin: [0, part.level === 1 ? 14 : 10, 0, 5] });
        break;
      case "paragraph":
        content.push({ text: words(part.runs), margin: [STEP * part.depth, 0, 0, 6] });
        break;
      case "item": {
        const marker = part.list === "check" ? box(part.checked) : { width: 16, text: part.list === "bullet" ? BULLETS[part.depth % 3] : label(part.number, part.depth) };
        content.push({ columns: [marker, { width: "*", text: words(part.runs) }], columnGap: 2, margin: [STEP * part.depth, 0, 0, 3] });
        break;
      }
      case "quote":
        content.push({
          table: { widths: ["*"], body: [[{ text: words(part.runs, { italic: true }), color: "#444444" }]] },
          layout: { hLineWidth: () => 0, vLineWidth: (index: number) => (index === 0 ? 2.5 : 0), vLineColor: () => GREY, paddingLeft: () => 10, paddingTop: () => 2, paddingBottom: () => 2 },
          margin: [STEP * part.depth, 2, 0, 8],
        });
        break;
      case "code":
        content.push({
          table: { widths: ["*"], body: [[{ text: part.text === "" ? " " : codeFont(part.text) === "Courier" ? part.text : printable(part.text), font: codeFont(part.text), fontSize: 9, preserveLeadingSpaces: true, lineHeight: 1.15 }]] },
          layout: { hLineWidth: () => 0, vLineWidth: () => 0, fillColor: () => "#F2F2F2", paddingLeft: () => 8, paddingRight: () => 8, paddingTop: () => 6, paddingBottom: () => 6 },
          margin: [STEP * part.depth, 2, 0, 8],
        });
        break;
      case "table":
        content.push({
          table: {
            headerRows: part.headerRows,
            widths: part.rows[0]!.map(() => "*"),
            body: part.rows.map((cells, row) => cells.map((cell) => ({ text: words(cell, { bold: row < part.headerRows }), ...(row < part.headerRows && { fillColor: "#F2F2F2" }) }))),
          },
          layout: { hLineWidth: () => 0.5, vLineWidth: () => 0.5, hLineColor: () => GREY, vLineColor: () => GREY, paddingLeft: () => 5, paddingRight: () => 5, paddingTop: () => 3, paddingBottom: () => 3 },
          fontSize: 10,
          margin: [STEP * part.depth, 2, 0, 10],
        });
        break;
      case "picture":
        if (part.picture) {
          const size = fitted(part.picture, WIDTH - STEP * part.depth, 560);
          const data = `data:image/${part.picture.type === "png" ? "png" : "jpeg"};base64,${Buffer.from(part.picture.bytes).toString("base64")}`;
          content.push({ image: data, width: size.width, height: size.height, margin: [STEP * part.depth, 4, 0, part.caption ? 2 : 8] });
          if (part.caption) content.push({ text: printable(part.caption), italics: true, fontSize: 9, color: "#595959", margin: [STEP * part.depth, 0, 0, 8] });
        } else {
          const href = webAddress(part.address);
          content.push({ text: words([{ text: part.caption || part.address, italic: true, ...(href && { href }) }]), margin: [STEP * part.depth, 0, 0, 6] });
        }
        break;
      case "divider":
        content.push({ canvas: [{ type: "line", x1: 0, y1: 0, x2: WIDTH, y2: 0, lineWidth: 0.5, lineColor: GREY }], margin: [0, 6, 0, 10] });
        break;
    }
  }

  const document = {
    pageSize: "LETTER",
    pageMargins: [72, 72, 72, 72],
    info: { title: page.name, creator: "Catervas", producer: "Catervas" },
    defaultStyle: { font: "Roboto", fontSize: 11, lineHeight: 1.2 },
    content,
    footer: (current: number, count: number) => ({ text: `${current} / ${count}`, alignment: "center", fontSize: 9, color: "#666666", margin: [0, 30, 0, 0] }),
  };
  // A Buffer from pdfkit, given as plain bytes.
  return new Uint8Array(await maker.createPdf(document).getBuffer());
}
