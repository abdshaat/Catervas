import { placeAt } from "./address";
/**
 * A small reader for the Markdown that agents write: headings, paragraphs,
 * lists, quotes, tables, code blocks, and bold, italic, code and links inside
 * a line. It produces plain data, never HTML, so nothing an agent writes can
 * run as code in the dashboard.
 */

export type Inline =
  | { kind: "text"; text: string }
  | { kind: "code"; text: string }
  | { kind: "bold"; children: Inline[] }
  | { kind: "italic"; children: Inline[] }
  /**
   * A link to a place in the dashboard itself, such as /workspaces/grp_1/jobs, has `inside`. A link to another file of
   * the skill whose card is open has `file`, and its href is that file's path.
   */
  | { kind: "link"; href: string; children: Inline[]; inside?: true; file?: true };

/** Finds the file a link or a name in code stands for, or null. Given only where files can be opened, as on a skill's card. */
export type FindFile = (target: string) => string | null;

export interface ListItem {
  /** How far the item is indented under the one above it. */
  depth: number;
  /** True for a numbered item, false for a bulleted one. */
  ordered: boolean;
  /** The number written before a numbered item, such as 6 for "6.". */
  number?: number;
  content: Inline[];
}

export type Side = "left" | "right" | "center";

export type Block =
  | { kind: "heading"; level: number; content: Inline[] }
  | { kind: "paragraph"; content: Inline[] }
  | { kind: "code"; language: string; text: string }
  | { kind: "list"; items: ListItem[] }
  | { kind: "quote"; content: Inline[] }
  /** `align` has the side of each column that its divider names, and null for one that it leaves open. */
  | { kind: "table"; header: Inline[][]; rows: Inline[][][]; align: (Side | null)[] }
  | { kind: "rule" };

/** Only ordinary web and mail links are followed. Anything else is shown as plain text. */
function safeLink(href: string): boolean {
  return /^(https?:\/\/|mailto:)/i.test(href);
}

/**
 * A link to a place in the dashboard, which an agent gives to lead the person there, such as a link to the
 * workspace's board. Only an address that names a dashboard place counts, never one to another site.
 */
export function dashboardLink(href: string): boolean {
  if (!href.startsWith("/") || href.startsWith("//") || href.includes("\\")) return false;
  const [path, search = ""] = href.split("?", 2);
  return placeAt(path!, search ? `?${search}` : "") !== null;
}

/**
 * Code, bold, italic and links inside a line. A star or an underscore counts
 * as a mark only where it is not inside a word or a number, so that "2*3*4"
 * stays a sum and "snake_case" stays a name. A name wrapped in double
 * underscores, such as "__init__", is a name in programming languages, not
 * bold, so double underscores make bold only around text with a space or
 * punctuation in it.
 */
const INLINE =
  /(`+)([^`]|[^`].*?[^`])\1|(?<![\p{L}\p{N}*])\*\*(?!\s)(.+?)(?<!\s)\*\*(?![\p{L}\p{N}*])|(?<![\p{L}\p{N}_])__(?=[^_]*[^\p{L}\p{N}_])(?!\s)([^_]+?)(?<!\s)__(?![\p{L}\p{N}_])|(?<![\p{L}\p{N}*])\*(?![\s*])(.+?)(?<![\s*])\*(?![\p{L}\p{N}*])|(?<![\p{L}\p{N}_])_(?![\s_])(.+?)(?<![\s_])_(?![\p{L}\p{N}_])|\[([^\]]+)\]\(([^)\s]+)\)|(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])/gu;

/** The most of one line that is read at a time for bold, links and code. The time grows with the square of it. */
const MOST_INLINE = 4000;

/** A very long line in pieces, each cut at a space where it has one, so that a hostile page cannot stop the browser. */
function piecesOf(line: string): string[] {
  const pieces: string[] = [];
  let from = 0;
  while (line.length - from > MOST_INLINE) {
    const space = line.lastIndexOf(" ", from + MOST_INLINE);
    const to = space > from ? space : from + MOST_INLINE;
    pieces.push(line.slice(from, to));
    from = to;
  }
  return [...pieces, line.slice(from)];
}

/*
 * A page's Markdown comes from the page editor, which writes a backslash before a mark that is not formatting and
 * "&#x20;" for a space beside one. The dashboard's reader shows both as typed, as it must for a chat. pageMarkdown puts
 * a stand-in from Unicode's private range in place of each such character, so that none of them counts as a mark, and
 * parseInline puts the character itself back.
 */
const STAND_IN = 0xe000;
const PAGE_ESCAPES = /(`+)(?:[^`]|[^`].*?[^`])\1|\\([!-/:-@[-`{-~])|&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(amp|lt|gt|quot|nbsp));|<(https?:\/\/[^\s<>]+|[^\s<>@]+@[^\s<>@]+)>/gi;
const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', nbsp: " " };

const standIn = (character: string) => (/^[ -~]$/.test(character) ? String.fromCharCode(STAND_IN + character.charCodeAt(0)) : character);
const putBack = (text: string) => text.replace(/[\ue020-\ue07e]/g, (each) => String.fromCharCode(each.charCodeAt(0) - STAND_IN));

/** The Markdown of a page as parseBlocks reads it, with the page editor's escapes outside code read as the characters they stand for. */
export function pageMarkdown(source: string): string {
  let fence: string | null = null;
  return source
    .split("\n")
    .map((line) => {
      const mark = /^\s*(```+|~~~+)/.exec(line)?.[1] ?? null;
      if (fence !== null) {
        if (mark?.startsWith(fence)) fence = null;
        return line;
      }
      if (mark !== null) {
        fence = mark;
        return line;
      }
      const plain = (piece: string) => piece.replace(PAGE_ESCAPES, (whole, code, escaped, hex, decimal, named, address) => {
        if (code !== undefined) return whole;
        if (escaped !== undefined) return standIn(escaped);
        if (address !== undefined) return address;
        if (named !== undefined) return standIn(NAMED[named.toLowerCase()]!);
        const point = hex !== undefined ? Number.parseInt(hex, 16) : Number.parseInt(decimal, 10);
        return point >= 0x20 && point <= 0x10ffff ? standIn(String.fromCodePoint(point)) : whole;
      });
      return piecesOf(line).map(plain).join("");
    })
    .join("\n");
}

/** Code, which stays as written, or a page's name between double square brackets, with other words for it after a bar. */
const PAGE_NAME = /(`{3,}[^]*?(?:`{3,}|$)|(`+)(?:[^`]|[^`].*?[^`])\2)|\[\[([^\s[\]|][^[\]|\n]*)(?:\|([^[\]|\n]+))?\]\](?!\()/g;

/**
 * The Markdown of a question's details with each [[Page name]] as the plain name. Pages hold no links to each other
 * since December 2026, but agents still write names this way, and the brackets say nothing to the person.
 */
export function plainPageNames(source: string): string {
  return source.replace(PAGE_NAME, (_whole, code: string | undefined, _marks, name: string | undefined, words: string | undefined) => code ?? (words ?? name)!.trim());
}

export function parseInline(source: string, files?: FindFile): Inline[] {
  return withCharacters(piecesOf(source).flatMap((piece) => readInline(piece, files)));
}

/**
 * A page's text for a reader away from the computer: the phone app and the dashboard in a browser. Its pictures stay on
 * the computer, so their captions stand in their place. A picture ends before the next one, so that each letter is read once.
 * The marks inside an address have a limit, because each one costs memory.
 */
export const pageText = (markdown: string): string =>
  pageMarkdown(markdown.replace(/!\[([^[\]]*)\]\([^)!]*(?:!(?!\[)[^)!]*){0,10000}\)/g, (_, caption: string) => `*Picture${caption.trim() ? `: ${caption.trim()}` : ""}*`));

/** The pieces with each stand-in of pageMarkdown put back as its character. */
function withCharacters(nodes: Inline[]): Inline[] {
  return nodes.map((node) => {
    if (node.kind === "text") return { ...node, text: putBack(node.text) };
    if (node.kind === "link") return { ...node, href: putBack(node.href) };
    return node;
  });
}

function readInline(text: string, files?: FindFile): Inline[] {
  const out: Inline[] = [];
  let last = 0;
  for (const match of text.matchAll(INLINE)) {
    const index = match.index ?? 0;
    if (index > last) out.push({ kind: "text", text: text.slice(last, index) });
    const [whole, , code, strong, strongAlt, em, emAlt, label, href, bare] = match;
    if (code !== undefined) {
      const file = files?.(code) ?? null;
      const shown: Inline = { kind: "code", text: code };
      out.push(file === null ? shown : { kind: "link", href: file, file: true, children: [shown] });
    }
    else if (strong !== undefined || strongAlt !== undefined) {
      out.push({ kind: "bold", children: parseInline((strong ?? strongAlt)!, files) });
    } else if (em !== undefined || emAlt !== undefined) {
      out.push({ kind: "italic", children: parseInline((em ?? emAlt)!, files) });
    } else if (label !== undefined && href !== undefined) {
      if (safeLink(href)) out.push({ kind: "link", href, children: parseInline(label) });
      else if (files?.(href)) out.push({ kind: "link", href: files(href)!, file: true, children: parseInline(label) });
      else if (dashboardLink(href)) out.push({ kind: "link", href, children: parseInline(label), inside: true });
      // A file that the skill does not hold: its words say what is meant, and there is nothing to open. An address that
      // no link can have stays as it was written, so that who reads the skill sees it.
      else if (files && !/^[a-z][a-z0-9+.-]*:/i.test(putBack(href))) out.push(...parseInline(label));
      else out.push({ kind: "text", text: whole });
    } else if (bare !== undefined) {
      out.push({ kind: "link", href: bare, children: [{ kind: "text", text: putBack(bare) }] });
    }
    last = index + whole.length;
  }
  if (last < text.length) out.push({ kind: "text", text: text.slice(last) });
  return out;
}

/** The start of a block of code: its indent, its marks and its language. Words after the language, such as a title, are left out. */
const FENCE = /^(\s*)(```+|~~~+(?!~))(?=[^`]*$)\s*([^\s`{]*)/;
const HEADING = /^(#{1,6})\s+(.*)$/;
const BULLET = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const TABLE_DIVIDER = /^\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?$/;

function cells(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim().replaceAll("\\|", "|"));
}

/** Whether a table begins at this line. A line of dashes alone is a rule, unless the line above it has one column. */
function beginsTable(lines: readonly string[], at: number): boolean {
  const [header, divider] = [lines[at]!, lines[at + 1]?.trim()];
  return divider !== undefined && header.includes("|") && TABLE_DIVIDER.test(divider) && (divider.includes("|") || cells(header).length === 1);
}

function sideOf(divider: string): Side | null {
  const [first, last] = [divider.startsWith(":"), divider.endsWith(":")];
  return first && last ? "center" : last ? "right" : first ? "left" : null;
}

/** Agents write a new line inside a cell as in HTML. */
const NEW_LINE = /\s*<br\s*\/?>\s*/gi;

export function parseBlocks(source: string, files?: FindFile): Block[] {
  const read = (text: string) => parseInline(text, files);
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;

    if (line.trim() === "") {
      i++;
      continue;
    }

    const fence = FENCE.exec(line);
    if (fence) {
      const marker = fence[2]!;
      // Under a step of a list the whole block is indented, and that indent is no part of the code.
      const indent = new RegExp(`^\\s{0,${fence[1]!.length}}`);
      const body: string[] = [];
      i++;
      // A reply still being written may not have closed its code block yet.
      while (i < lines.length && !lines[i]!.trim().startsWith(marker)) body.push(lines[i++]!.replace(indent, ""));
      i++;
      blocks.push({ kind: "code", language: fence[3] ?? "", text: body.join("\n") });
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      blocks.push({ kind: "heading", level: heading[1]!.length, content: read(heading[2]!.trimEnd().replace(/(?<!#)#+$/, "").trimEnd()) });
      i++;
      continue;
    }

    if (RULE.test(line)) {
      blocks.push({ kind: "rule" });
      i++;
      continue;
    }

    if (beginsTable(lines, i)) {
      const cell = (text: string) => read(text.replace(NEW_LINE, "\n"));
      const header = cells(line).map(cell);
      const align = cells(lines[i + 1]!).map(sideOf);
      const rows: Inline[][][] = [];
      i += 2;
      while (i < lines.length && lines[i]!.includes("|") && lines[i]!.trim() !== "") {
        rows.push(cells(lines[i++]!).map(cell));
      }
      blocks.push({ kind: "table", header, rows, align });
      continue;
    }

    const bullet = BULLET.exec(line);
    if (bullet) {
      const items: ListItem[] = [];
      while (i < lines.length) {
        const item = BULLET.exec(lines[i]!);
        if (item) {
          const ordered = /\d/.test(item[2]!);
          items.push({
            depth: Math.min(3, Math.floor(item[1]!.length / 2)),
            ordered,
            ...(ordered && { number: Number.parseInt(item[2]!, 10) }),
            content: read(item[3]!),
          });
          i++;
        } else if (lines[i]!.trim() !== "" && /^\s+/.test(lines[i]!) && !FENCE.test(lines[i]!) && !beginsTable(lines, i) && items.length > 0) {
          // An indented line carries on the item above it.
          const previous = items[items.length - 1]!;
          previous.content = [...previous.content, ...read(` ${lines[i]!.trim()}`)];
          i++;
        } else break;
      }
      blocks.push({ kind: "list", items });
      continue;
    }

    if (/^\s*>/.test(line)) {
      const body: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i]!)) body.push(lines[i++]!.replace(/^\s*>\s?/, ""));
      blocks.push({ kind: "quote", content: read(body.join(" ")) });
      continue;
    }

    const paragraph: string[] = [];
    while (
      i < lines.length &&
      lines[i]!.trim() !== "" &&
      !FENCE.test(lines[i]!) &&
      !HEADING.test(lines[i]!) &&
      !BULLET.test(lines[i]!) &&
      !RULE.test(lines[i]!) &&
      !/^\s*>/.test(lines[i]!) &&
      !beginsTable(lines, i)
    ) {
      paragraph.push(lines[i++]!);
    }
    blocks.push({ kind: "paragraph", content: read(paragraph.join("\n")) });
  }
  return blocks;
}

/**
 * The number to show before each item of a list (0 for a bulleted one).
 * Numbers are counted per level of indentation, so a bulleted note under step
 * 2 does not use up the number 3. A run of numbered items begins at the number
 * written before its first item, so a list that starts at 6 is shown from 6,
 * and numbers that follow bullets begin again where they were written, not
 * after the bullets.
 */
export function listNumbers(items: ListItem[]): number[] {
  const counters: (number | null)[] = [];
  return items.map((item) => {
    counters.length = item.depth + 1;
    if (!item.ordered) {
      counters[item.depth] = null;
      return 0;
    }
    const before = counters[item.depth];
    const next = before === null || before === undefined ? (item.number ?? 1) : before + 1;
    counters[item.depth] = next;
    return next;
  });
}
