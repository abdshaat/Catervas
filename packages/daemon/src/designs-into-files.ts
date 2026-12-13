import { imageSize } from "image-size";
import pptxgenjs from "pptxgenjs";
import { LETTER_WIDTHS } from "./design-widths.js";
import type { WorkspaceFiles } from "./files.js";
import type { Store } from "./store.js";

/*
 * Slides and creatives left Catervas (owner, 13 December 2026). Nobody's work is lost: at each start, every item of
 * kind "design" that is still kept becomes a PowerPoint file in the workspace's files, with the same name and
 * ".pptx", and only after that file exists is the design's row deleted. A design whose file cannot be made stays,
 * and the error goes in the log; the next start tries again. It runs in code, not in a step of the database's
 * layout, because it writes files: on a person's computer in the daemon, and in the cloud in each workspace's object.
 *
 * Everything this needs of the old design editor is here, and nothing else in Catervas reads a design any more: how
 * a kept design reads, the typefaces' names for PowerPoint, how tall a text box is (from the width of each letter,
 * as the editor drew it), and how each page becomes a slide. The workspace's files hold no folders, so the folder a
 * design sat in is not kept.
 */

/** The name of the file a design becomes: its own name, made fit for a file, and ".pptx". */
export function designFileName(name: string): string {
  const clean = name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 150) || "Slides";
  return `${clean}.pptx`;
}

/** The name the files made here are kept as added by. */
export const DESIGN_FILE_MAKER = "Catervas";

type Font = keyof typeof LETTER_WIDTHS;
/** The typefaces' names in a PowerPoint file. A PowerPoint file names its typefaces and does not carry them. */
const OFFICE_NAMES: Record<string, string> = {
  "space-grotesk": "Space Grotesk",
  geist: "Geist",
  "geist-mono": "Geist Mono",
  inter: "Inter",
  "source-serif": "Source Serif 4",
  playfair: "Playfair Display",
  "dm-sans": "DM Sans",
  fraunces: "Fraunces",
  archivo: "Archivo",
  "jetbrains-mono": "JetBrains Mono",
  arial: "Arial",
  times: "Times New Roman",
  courier: "Courier New",
};

interface TextPiece {
  kind: "text";
  x: number;
  y: number;
  w: number;
  text: string;
  font: Font;
  size: number;
  weight: number;
  color: string;
  align: "left" | "center" | "right";
  lineHeight: number;
}
interface ShapePiece {
  kind: "shape";
  x: number;
  y: number;
  w: number;
  h: number;
  shape: "box" | "ellipse";
  fill: string | null;
  border: string | null;
  borderWidth: number;
  radius: number;
}
interface LinePiece {
  kind: "line";
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  thickness: number;
}
interface PicturePiece {
  kind: "picture";
  x: number;
  y: number;
  w: number;
  h: number;
  file: string;
  fit: "fill" | "fit";
}
type Piece = TextPiece | ShapePiece | LinePiece | PicturePiece;
/** A kept design, as far as a PowerPoint file needs it. */
export interface KeptDesign {
  size: { w: number; h: number };
  pages: { background: string; pieces: Piece[] }[];
}

const num = (value: unknown, fallback: number) => (typeof value === "number" && Number.isFinite(value) ? value : fallback);
const colour = (value: unknown, fallback: string) => (typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value) ? value : fallback);
const colourOrNull = (value: unknown, fallback: string | null) => (value === null ? null : typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value) ? value : fallback);

/**
 * Read a kept design, with the same defaults the editor gave a piece. A piece that cannot be read is left out. A
 * design without a size or without pages cannot become slides, and is refused with the reason.
 */
export function readDesign(content: string): KeptDesign {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new Error("its content is not readable");
  }
  const design = parsed as { size?: { w?: unknown; h?: unknown }; pages?: unknown };
  const w = num(design?.size?.w, NaN);
  const h = num(design?.size?.h, NaN);
  if (!(w >= 1 && h >= 1)) throw new Error("it has no page size");
  if (!Array.isArray(design.pages) || design.pages.length === 0) throw new Error("it has no pages");
  const pages = design.pages.map((page: any) => {
    const pieces: Piece[] = [];
    for (const each of Array.isArray(page?.pieces) ? page.pieces : []) {
      if (!each || typeof each !== "object") continue;
      if (each.kind === "text" && typeof each.text === "string") {
        pieces.push({
          kind: "text",
          x: num(each.x, 0),
          y: num(each.y, 0),
          w: Math.max(1, num(each.w, 400)),
          text: each.text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ""),
          font: (typeof each.font === "string" && each.font in LETTER_WIDTHS ? each.font : "geist") as Font,
          size: Math.max(1, num(each.size, 40)),
          weight: num(each.weight, 400),
          color: colour(each.color, "#0C0E10"),
          align: each.align === "center" || each.align === "right" ? each.align : "left",
          lineHeight: num(each.lineHeight, 1.25),
        });
      } else if (each.kind === "shape") {
        pieces.push({
          kind: "shape",
          x: num(each.x, 0),
          y: num(each.y, 0),
          w: Math.max(1, num(each.w, 100)),
          h: Math.max(1, num(each.h, 100)),
          shape: each.shape === "ellipse" ? "ellipse" : "box",
          fill: colourOrNull(each.fill, "#697C70"),
          border: colourOrNull(each.border, null),
          borderWidth: num(each.borderWidth, 0),
          radius: num(each.radius, 0),
        });
      } else if (each.kind === "line") {
        pieces.push({ kind: "line", x1: num(each.x1, 0), y1: num(each.y1, 0), x2: num(each.x2, 0), y2: num(each.y2, 0), color: colour(each.color, "#0C0E10"), thickness: Math.max(1, num(each.thickness, 3)) });
      } else if (each.kind === "picture" && typeof each.file === "string") {
        pieces.push({ kind: "picture", x: num(each.x, 0), y: num(each.y, 0), w: Math.max(1, num(each.w, 100)), h: Math.max(1, num(each.h, 100)), file: each.file, fit: each.fit === "fit" ? "fit" : "fill" });
      }
    }
    return { background: colour(page?.background, "#E6E4DF"), pieces };
  });
  return { size: { w, h }, pages };
}

// ---------------------------------------------------------------------------
// How tall a text box is. The editor's browser decided this when it drew the words; here it is worked out from the
// width of each letter, the same way the daemon did for the editor's agents.

function letterWidth(font: Font, weight: number, code: number): number {
  const table = LETTER_WIDTHS[font]!;
  if (code < 32 || code > 126) return code >= 0x2e80 ? 1000 : 560;
  const regular = table.regular[code - 32]!;
  const bold = table.bold[code - 32]!;
  return weight >= 700 ? bold : weight >= 500 ? regular + (bold - regular) / 3 : regular;
}

function wordWidth(word: string, piece: TextPiece): number {
  let units = 0;
  for (const letter of word) units += letterWidth(piece.font, piece.weight, letter.codePointAt(0)!);
  return (units / 1000) * piece.size;
}

/** The lines a text box's words take, broken the way a browser breaks them. */
function textLines(piece: TextPiece): string[] {
  const lines: string[] = [];
  const space = wordWidth(" ", piece);
  for (const paragraph of piece.text.split("\n")) {
    let line = "";
    let width = 0;
    for (const word of paragraph.split(" ")) {
      let rest = word;
      let restWidth = wordWidth(rest, piece);
      const joined = line === "" ? restWidth : width + space + restWidth;
      if (line !== "" && joined > piece.w) {
        lines.push(line);
        line = "";
        width = 0;
      }
      // A word wider than the box is cut where the box ends.
      while (restWidth > piece.w && [...rest].length > 1) {
        let cut = "";
        let cutWidth = 0;
        for (const letter of rest) {
          const next = wordWidth(letter, piece);
          if (cut !== "" && cutWidth + next > piece.w) break;
          cut += letter;
          cutWidth += next;
        }
        lines.push(cut);
        rest = rest.slice(cut.length);
        restWidth = wordWidth(rest, piece);
      }
      width = line === "" ? restWidth : width + space + restWidth;
      line = line === "" ? rest : `${line} ${rest}`;
    }
    lines.push(line);
  }
  return lines;
}

const textHeight = (piece: TextPiece) => Math.ceil(textLines(piece).length * piece.size * piece.lineHeight);

// ---------------------------------------------------------------------------
// Each page as a slide. A slide of 1920 by 1080 units is PowerPoint's usual wide slide, 13.33 by 7.5 inches.

interface SlideFile {
  title: string;
  layout: string;
  defineLayout(layout: { name: string; width: number; height: number }): void;
  addSlide(): { background?: unknown; addText(text: string, options: unknown): unknown; addShape(shape: unknown, options: unknown): unknown; addImage(options: unknown): unknown };
  write(options: { outputType: "nodebuffer" }): Promise<unknown>;
}

// pptxgenjs's types are written for require(): imported, its default is the class itself or the whole module.
const PptxGenJS = ((pptxgenjs as unknown as { default?: unknown }).default ?? pptxgenjs) as new () => SlideFile;

const PER_INCH = 144;
const inches = (units: number) => units / PER_INCH;
const points = (units: number) => (units * 72) / PER_INCH;
const hex = (value: string) => value.slice(1).toUpperCase();

/**
 * A design as a PowerPoint file. Each text box, shape, line and picture becomes PowerPoint's own kind of thing at the
 * same place and size, so every text box can still be retyped. `picture` gives a picture's bytes, or null when its
 * file is gone, and then the picture is left out. Rounded corners of pictures are left square.
 */
export async function designPowerPoint(name: string, design: KeptDesign, picture: (fileId: string) => Promise<Uint8Array | null>): Promise<Uint8Array> {
  const file = new PptxGenJS();
  file.title = name;
  file.defineLayout({ name: "Catervas", width: inches(design.size.w), height: inches(design.size.h) });
  file.layout = "Catervas";
  for (const page of design.pages) {
    const slide = file.addSlide();
    slide.background = { color: hex(page.background) };
    for (const piece of page.pieces) {
      if (piece.kind === "text") {
        if (piece.text === "") continue;
        slide.addText(piece.text, {
          x: inches(piece.x),
          y: inches(piece.y),
          w: inches(piece.w),
          h: inches(textHeight(piece)),
          fontFace: OFFICE_NAMES[piece.font] ?? "Arial",
          fontSize: points(piece.size),
          bold: piece.weight >= 700,
          color: hex(piece.color),
          align: piece.align,
          valign: "top",
          margin: 0,
          lineSpacing: points(piece.size * piece.lineHeight),
          wrap: true,
          fit: "none",
        });
      } else if (piece.kind === "shape") {
        const edge = piece.border && piece.borderWidth > 0 ? piece.borderWidth : 0;
        // The editor drew a border inside the box; PowerPoint draws it half inside and half outside.
        const box = { x: piece.x + edge / 2, y: piece.y + edge / 2, w: Math.max(1, piece.w - edge), h: Math.max(1, piece.h - edge) };
        const round = piece.shape === "box" && piece.radius > 0;
        slide.addShape(piece.shape === "ellipse" ? "ellipse" : round ? "roundRect" : "rect", {
          x: inches(box.x),
          y: inches(box.y),
          w: inches(box.w),
          h: inches(box.h),
          fill: piece.fill ? { color: hex(piece.fill) } : { color: "FFFFFF", transparency: 100 },
          line: edge > 0 ? { color: hex(piece.border!), width: points(edge) } : { color: "FFFFFF", width: 0, transparency: 100 },
          rectRadius: round ? Math.min(1, piece.radius / (Math.min(box.w, box.h) / 2)) : undefined,
        });
      } else if (piece.kind === "line") {
        slide.addShape("line", {
          x: inches(Math.min(piece.x1, piece.x2)),
          y: inches(Math.min(piece.y1, piece.y2)),
          w: inches(Math.abs(piece.x2 - piece.x1)),
          h: inches(Math.abs(piece.y2 - piece.y1)),
          // A line that climbs from left to right is PowerPoint's falling line turned over.
          flipV: (piece.x2 - piece.x1) * (piece.y2 - piece.y1) < 0,
          line: { color: hex(piece.color), width: points(piece.thickness) },
        });
      } else {
        const bytes = await picture(piece.file);
        if (!bytes) continue;
        let size: { width?: number; height?: number; type?: string };
        try {
          size = imageSize(bytes);
        } catch {
          continue;
        }
        const type = size.type === "svg" ? "svg+xml" : size.type === "jpg" ? "jpeg" : size.type;
        if (!type) continue;
        const data = `image/${type};base64,${Buffer.from(bytes).toString("base64")}`;
        const place = { x: inches(piece.x), y: inches(piece.y) };
        if (size.width && size.height) {
          // pptxgenjs reads the picture's own shape from w and h, and the box from sizing.
          const scale = inches(piece.w) / size.width;
          slide.addImage({ data, ...place, w: size.width * scale, h: size.height * scale, sizing: { type: piece.fit === "fill" ? "cover" : "contain", w: inches(piece.w), h: inches(piece.h) } });
        } else {
          slide.addImage({ data, ...place, w: inches(piece.w), h: inches(piece.h) });
        }
      }
    }
  }
  return new Uint8Array((await file.write({ outputType: "nodebuffer" })) as Buffer);
}

async function bytesOf(files: WorkspaceFiles, groupId: string, fileId: string): Promise<Uint8Array | null> {
  if (!files.has(fileId, groupId)) return null;
  const stream = await files.open(fileId, groupId);
  const chunks: Uint8Array[] = [];
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

/** What one turn of the change did: the designs that became files, and the ones kept, with why. */
export interface DesignsIntoFiles {
  made: { designId: string; groupId: string; fileId: string; name: string }[];
  kept: { designId: string; groupId: string; name: string; reason: string }[];
}

/**
 * Make a PowerPoint file of each design still kept, of one workspace or of every one, and delete each design only
 * after its file exists. A design that fails is kept, and the error goes in the log, so that the next start tries it
 * again.
 */
export async function designsIntoFiles(store: Store, files: WorkspaceFiles, groupId?: string): Promise<DesignsIntoFiles> {
  const done: DesignsIntoFiles = { made: [], kept: [] };
  for (const row of store.designRows(groupId)) {
    try {
      const design = readDesign(row.content);
      const bytes = await designPowerPoint(row.name, design, (fileId) => bytesOf(files, row.groupId, fileId));
      const file = await files.give(row.groupId, designFileName(row.name), bytes, DESIGN_FILE_MAKER);
      store.deleteItem(row.id);
      done.made.push({ designId: row.id, groupId: row.groupId, fileId: file.id, name: file.name });
    } catch (error) {
      const reason = (error as Error).message;
      done.kept.push({ designId: row.id, groupId: row.groupId, name: row.name, reason });
      console.error(`Catervas could not make a PowerPoint file of the design "${row.name}" (${row.id}) in the workspace ${row.groupId}: ${reason}. The design is kept, and the next start tries again.`);
    }
  }
  if (done.made.length > 0) console.log(`Catervas made ${done.made.length === 1 ? "1 PowerPoint file" : `${done.made.length} PowerPoint files`} of slides and creatives, which left Catervas, and deleted the designs.`);
  return done;
}
