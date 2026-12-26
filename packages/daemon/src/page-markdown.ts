import { randomBytes } from "node:crypto";
import type { Blockquote, List, ListItem, Nodes, PhrasingContent, Root, RootContent, Table, TableCell as MdTableCell } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown, gfmToMarkdown } from "mdast-util-gfm";
import { toMarkdown } from "mdast-util-to-markdown";
import { gfm } from "micromark-extension-gfm";
import { CatervasError } from "./errors.js";
import { limited, NoTimeLeft, TooLong, type LimitedAnswer } from "./limited.js";

/*
 * Turning a page's Markdown into blocks and blocks into Markdown (connected pages, stage 1,
 * 2026-11-18). The blocks are in the shape the dashboard's editor (BlockNote) keeps, so that the editor
 * loads them as they are, and agents keep reading and writing Markdown. Until then the daemon kept the
 * Markdown and threw the editor's blocks away whenever an agent wrote, so formatting Markdown cannot hold,
 * such as a coloured word, was lost from the whole page. Now only the blocks an agent changed are made
 * anew; see `keepUnchanged`.
 *
 * Markdown is read and written by mdast-util-from-markdown and mdast-util-to-markdown, with mdast-util-gfm and
 * micromark-extension-gfm for tables, check lists and struck-through text. All four are MIT.
 */

/** Inline text with its styles, as the editor keeps it. */
export interface StyledText {
  type: "text";
  text: string;
  styles: Record<string, unknown>;
}

/** A link inside a block's text. */
export interface LinkContent {
  type: "link";
  href: string;
  content: StyledText[];
}

/**
 * A link to another page inside a sentence, as pages kept it from 18 November to 18 December 2026 (connected pages,
 * stage 3). Links between pages left Catervas on 18 December 2026 (owner): every page stands alone, so that it can
 * be exported on its own. Such a link is still read from old versions and old editors, and `standAlone` turns it
 * into the plain name of the page it named.
 */
export interface PageLinkContent {
  type: "pageLink";
  props: { pageId: string; name?: string; ref?: string };
}

/**
 * A formula inside a sentence, written in LaTeX (inline formulas, 22 November 2026). In Markdown it is the LaTeX
 * between single dollar signs, such as `$E = mc^2$`; see `FORMULA` for when dollar signs make one.
 */
export interface FormulaContent {
  type: "formula";
  props: { latex: string };
}

export type InlineContent = StyledText | LinkContent | PageLinkContent | FormulaContent;

export interface TableCellContent {
  type: "tableCell";
  props?: Record<string, unknown>;
  content: InlineContent[];
}

export interface TableContent {
  type: "tableContent";
  columnWidths?: (number | null | undefined)[];
  headerRows?: number;
  headerCols?: number;
  rows: { cells: (TableCellContent | InlineContent[])[] }[];
}

/**
 * One block of a page. `raw` holds a line that has no block of its own to live in, such as a picture or
 * raw HTML, exactly as it was written, so that it is written back unchanged.
 */
export interface PageBlock {
  id?: string;
  type: string;
  props?: Record<string, unknown>;
  content?: InlineContent[] | TableContent | string;
  children?: PageBlock[];
  raw?: string;
}

/**
 * Until 18 December 2026 a page inside another was also a block of the kind "page" in its parent's text, with props
 * { pageId }. Pages still sit inside other pages, but only as an order (`artifact_order`): the text of a page never
 * shows another page, and `standAlone` drops such a block. read_page lists the pages inside under the text, each on a
 * line of its own that starts with this mark, such as "↳ Design"; Catervas leaves such lines out when they come back.
 */
export const INNER_PAGE_MARK = "↳";

/** The page a block of the kind "page" stood for. */
export function innerPageOf(block: PageBlock): string | null {
  return block.type === "page" && typeof block.props?.pageId === "string" ? block.props.pageId : null;
}

/** A new block's id: short, because a long page has many blocks. */
export function newBlockId(): string {
  return randomBytes(8).toString("base64url");
}

// ---- Formulas -------------------------------------------------------------------------------------------------

/**
 * When dollar signs make a formula. A formula is LaTeX between two dollar signs on one line, where:
 * - the opening `$` is not written as `\$`, and is followed straight away by something other than a space;
 * - the closing `$` comes straight after something other than a space, and is not followed by a digit;
 * - there is something between them, and no other `$` unless it is written `\$`.
 * So "it costs $5 and $10" stays text (no closing `$` follows a non-space), and so do "$ x $" and "\$5". A `\$` is
 * always a plain dollar sign.
 */
export const FORMULA = /(?<![\\$])\$(?=[^\s$])((?:\\[^\n]|[^$\n\\])*?(?:\\[^\n]|[^\s$\\]))\$(?![\d$])/g;

/** What stands for a formula while the rest of the Markdown is read: characters no page uses. */
const MASK_START = "";
const MASK_END = "";
const MASKED = /(\d+)/g;

/** The formulas taken out of the Markdown being read, by number, as each was written with its dollar signs. */
let maskedFormulas: string[] = [];

/**
 * The Markdown with each formula put aside, so that the Markdown reader does not take a `*` or `_` inside one for
 * emphasis or a `\{` for an escape. Markdown that already holds the marks' characters is read as it is.
 */
function maskFormulas(markdown: string): string {
  maskedFormulas = [];
  if (markdown.includes(MASK_START) || markdown.includes(MASK_END) || !markdown.includes("$")) return markdown;
  return markdown.replace(FORMULA, (written) => `${MASK_START}${maskedFormulas.push(written) - 1}${MASK_END}`);
}

/** Text with each formula put back as it was written, for code and for lines kept as written. */
function unmask(text: string): string {
  return maskedFormulas.length === 0 ? text : text.replace(MASKED, (_all, index: string) => maskedFormulas[Number(index)] ?? "");
}

/** The pieces of a passage of text: plain text and formulas. */
function withFormulas(value: string): ({ text: string } | { latex: string })[] {
  if (maskedFormulas.length === 0 || !value.includes(MASK_START)) return [{ text: value }];
  const out: ({ text: string } | { latex: string })[] = [];
  let from = 0;
  for (const found of value.matchAll(MASKED)) {
    if (found.index > from) out.push({ text: value.slice(from, found.index) });
    const written = maskedFormulas[Number(found[1])] ?? "";
    out.push({ latex: written.slice(1, -1) });
    from = found.index + found[0].length;
  }
  if (from < value.length) out.push({ text: value.slice(from) });
  return out;
}

/**
 * A formula's LaTeX as it can be written back between dollar signs: on one line, without spaces at its ends, and with
 * any dollar sign inside written as `\$`.
 */
export function cleanLatex(latex: string): string {
  return latex.replace(/\s+/g, (space) => (space.includes("\n") ? " " : space)).trim().replace(/(?<!\\)\$/g, "\\$");
}

// ---- Markdown into blocks --------------------------------------------------------------------------------

function parse(markdown: string): Root {
  return fromMarkdown(markdown, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] });
}

/** The text of a node exactly as it was written in the Markdown. */
function source(node: Nodes, markdown: string): string {
  const start = node.position?.start.offset;
  const end = node.position?.end.offset;
  return start === undefined || end === undefined ? "" : unmask(markdown.slice(start, end));
}

/** What was written between double square brackets: anything but brackets and line breaks. */
const LINK = /\[\[([^\[\]\n]+)\]\]/g;

/**
 * A passage of text with each name written between double square brackets, such as [[Cloud plan]], as the name
 * alone. Until 18 December 2026 that made a link to the page of that name; links between pages left Catervas, and an
 * agent that still writes one gets the name as plain text, with nothing looked up and nothing refused. Brackets count
 * only where they were written as they are in the Markdown, so text that says "[[X]]" with its brackets escaped, as
 * Catervas writes such text, keeps them. The brackets in the text are matched in order with those written in its source.
 */
function withoutLinks(value: string, written: string): string {
  const inSource = [...written.matchAll(/(?<!\\)\[\[([^\[\]\n]+)\]\]/g)].map((found) => found[1]!);
  let out = "";
  let from = 0;
  let next = 0;
  for (const found of value.matchAll(LINK)) {
    const at = inSource.indexOf(found[1]!, next);
    if (at < 0) continue;
    next = at + 1;
    out += value.slice(from, found.index) + found[1]!.trim();
    from = found.index + found[0].length;
  }
  return out + value.slice(from);
}

function inline(nodes: PhrasingContent[], markdown: string, styles: Record<string, unknown> = {}, links = true): InlineContent[] {
  const out: InlineContent[] = [];
  const text = (value: string, with_: Record<string, unknown>) => {
    if (value === "") return;
    const last = out[out.length - 1];
    if (last?.type === "text" && sameStyles(last.styles, with_)) last.text += value;
    else out.push({ type: "text", text: value, styles: { ...with_ } });
  };
  const plain = (value: string) => {
    for (const piece of withFormulas(value)) {
      if ("text" in piece) text(piece.text, styles);
      // Inside a link to a website, a formula stays as it was written.
      else if (!links) text(`$${piece.latex}$`, styles);
      else out.push({ type: "formula", props: { latex: piece.latex } });
    }
  };
  for (const node of nodes) {
    switch (node.type) {
      case "text":
        plain(links && node.value.includes("[[") ? withoutLinks(node.value, source(node, markdown)) : node.value);
        break;
      case "strong":
        for (const run of joinTo(out, inline(node.children, markdown, { ...styles, bold: true }, links))) out.push(run);
        break;
      case "emphasis":
        for (const run of joinTo(out, inline(node.children, markdown, { ...styles, italic: true }, links))) out.push(run);
        break;
      case "delete":
        for (const run of joinTo(out, inline(node.children, markdown, { ...styles, strike: true }, links))) out.push(run);
        break;
      case "inlineCode":
        // Code keeps no other style: the editor refuses a whole page whose code is also bold, italic or struck through.
        text(unmask(node.value), { code: true });
        break;
      case "break":
        text("\n", styles);
        break;
      case "link": {
        // A link to a website holds text only, so brackets inside it stay text. Code inside it becomes plain link
        // text, as the editor refuses a page with code inside a link.
        const content = inline(node.children, markdown, styles, false)
          .flatMap((each) => (each.type === "text" ? [each] : each.type === "link" ? each.content : []))
          .map(withoutCode);
        out.push({ type: "link", href: unmask(node.url), content });
        break;
      }
      default:
        // A picture, raw HTML or a footnote has no place in the editor's text, so it is kept as written.
        text(source(node, markdown), styles);
    }
  }
  return out;
}

/** Add runs to the end of a list, joining the first to the last one already there when their styles match. */
function joinTo(out: InlineContent[], runs: InlineContent[]): InlineContent[] {
  const last = out[out.length - 1];
  const first = runs[0];
  if (last?.type === "text" && first?.type === "text" && sameStyles(last.styles, first.styles)) {
    last.text += first.text;
    return runs.slice(1);
  }
  return runs;
}

function sameStyles(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) if ((a[key] ?? false) !== (b[key] ?? false)) return false;
  return true;
}

/** A block that keeps a line exactly as written, because it has no block of its own to live in. */
function kept(text: string): PageBlock {
  return { id: newBlockId(), type: "paragraph", content: text === "" ? [] : [{ type: "text", text, styles: {} }], raw: text };
}

function listItems(list: List, markdown: string): PageBlock[] {
  return list.children.map((item: ListItem, index) => {
    const type = list.ordered ? "numberedListItem" : typeof item.checked === "boolean" ? "checkListItem" : "bulletListItem";
    const [first, ...rest] = item.children;
    const block: PageBlock = { id: newBlockId(), type, content: [] };
    if (type === "checkListItem") block.props = { checked: item.checked === true };
    if (type === "numberedListItem" && index === 0 && typeof list.start === "number" && list.start !== 1) block.props = { start: list.start };
    let inner = rest;
    if (first?.type === "paragraph") block.content = inline(first.children, markdown);
    else if (first) inner = item.children;
    const children = inner.flatMap((child) => blocksOf(child, markdown));
    if (children.length > 0) block.children = children;
    return block;
  });
}

function quote(node: Blockquote, markdown: string): PageBlock[] {
  // The editor's quote holds one passage of text; a quote of several paragraphs becomes one quote for each.
  return node.children.map((child) =>
    child.type === "paragraph" ? { id: newBlockId(), type: "quote", content: inline(child.children, markdown) } : kept(source(child, markdown)),
  );
}

function table(node: Table, markdown: string): PageBlock {
  const align = node.align ?? [];
  const rows = node.children.map((row) => ({
    cells: row.children.map((cell: MdTableCell, column) => {
      const alignment = align[column];
      return {
        type: "tableCell" as const,
        ...(alignment && alignment !== "left" && { props: { textAlignment: alignment } }),
        content: inline(cell.children, markdown),
      };
    }),
  }));
  return { id: newBlockId(), type: "table", content: { type: "tableContent", headerRows: 1, rows } };
}

function blocksOf(node: RootContent, markdown: string): PageBlock[] {
  switch (node.type) {
    case "paragraph": {
      // A paragraph holding a picture, raw HTML or a footnote is kept exactly as written, all of it.
      if (hasUnshown(node.children)) return [kept(source(node, markdown))];
      return [{ id: newBlockId(), type: "paragraph", content: inline(node.children, markdown) }];
    }
    case "heading":
      return [{ id: newBlockId(), type: "heading", props: { level: node.depth }, content: inline(node.children, markdown) }];
    case "list":
      return listItems(node, markdown);
    case "blockquote":
      return quote(node, markdown);
    case "code":
      return [{ id: newBlockId(), type: "codeBlock", props: { language: node.lang ?? "text" }, content: [{ type: "text", text: unmask(node.value), styles: {} }] }];
    case "thematicBreak":
      return [{ id: newBlockId(), type: "divider" }];
    case "table":
      return [table(node, markdown)];
    default:
      // Raw HTML, a link definition, a footnote: kept exactly as written.
      return [kept(source(node, markdown))];
  }
}

const SHOWN = new Set(["text", "strong", "emphasis", "delete", "inlineCode", "break", "link"]);

/** Whether a passage holds something the editor's text cannot show. */
function hasUnshown(nodes: PhrasingContent[]): boolean {
  return nodes.some((node) => !SHOWN.has(node.type) || ("children" in node && hasUnshown(node.children as PhrasingContent[])));
}

/** The signs that Markdown looks at. The reader's time grows with the square of their number, and of nothing else. */
const SIGNS = /[*_~[\]<>&`!$+\-|\\#=:@"'(){}^%;/?]|\d[.)]/g;
/** With at most so many of them, a page of any kind is read in some tens of milliseconds. */
const FEW_SIGNS = 1_000;
const SHORT = 20_000;

function hasFewSigns(markdown: string): boolean {
  if (markdown.length > SHORT) return false;
  let count = 0;
  for (const _sign of markdown.matchAll(SIGNS)) if (++count > FEW_SIGNS) return false;
  return true;
}

/**
 * The most parts of one text: its blocks, those inside others too, its cells, and each run of words with a look of its
 * own or on a line of its own. A page of this length has some hundreds of sheets of paper.
 */
const MOST_PARTS = 20_000;

export function partsIn(content: PageBlock["content"]): number {
  if (typeof content !== "object") return 0;
  if (!Array.isArray(content)) return content.rows.reduce((sum, row) => sum + cellsOf(row).reduce((all, cell) => all + 1 + partsIn(cell), 0), 0);
  let count = content.length;
  for (const run of content) {
    if (run.type === "link") count += partsIn(run.content);
    else if (run.type === "text") for (let at = run.text.indexOf("\n"); at !== -1; at = run.text.indexOf("\n", at + 1)) count += 1;
  }
  return count;
}

function refuseMany(blocks: PageBlock[]): PageBlock[] {
  let count = 0;
  const lists = [blocks];
  for (let list = lists.pop(); list; list = lists.pop()) {
    count += list.length;
    for (const { type, content, children } of list) {
      if (type !== "codeBlock") count += partsIn(content);
      if (children) lists.push(children);
    }
    if (count > MOST_PARTS) throw new CatervasError(400, "This text has too many lines, links and other parts for one page. Divide it into several pages.");
  }
  return blocks;
}

/** A page's Markdown as blocks. A long one is read with a limit of time (limited.ts), and refused when it takes more. */
export function markdownToBlocks(markdown: string): PageBlock[] {
  if (hasFewSigns(markdown)) return refuseMany(readMarkdown(markdown));
  let answer: LimitedAnswer;
  try {
    answer = limited("markdown", markdown);
  } catch (error) {
    if (error instanceof TooLong) throw new CatervasError(400, "This text takes too long to read. Use fewer marks, such as * and [, in one paragraph, or put the text in a code block.");
    if (error instanceof NoTimeLeft) throw new CatervasError(429, error.message);
    throw error;
  }
  if ("value" in answer) return refuseMany(answer.value as PageBlock[]);
  if (answer.deep) throw new CatervasError(400, "The lists or quotes of this text are too deep to read.");
  throw new Error(answer.problem);
}

/** The reading itself. Only `markdownToBlocks` and its thread call it. */
export function readMarkdown(markdown: string): PageBlock[] {
  const masked = maskFormulas(markdown);
  try {
    return parse(masked).children.flatMap((node) => blocksOf(node, masked));
  } finally {
    maskedFormulas = [];
  }
}

/**
 * A part of a page as blocks, for a change that reads only what is around it (page-part.ts), with how long the last
 * thing at its top is as written. Null when the part is too long or has too many signs to be read at once.
 */
export function readPart(markdown: string): { blocks: PageBlock[]; lastLength: number } | null {
  if (!hasFewSigns(markdown)) return null;
  const masked = maskFormulas(markdown);
  try {
    const nodes = parse(masked).children;
    const from = nodes.at(-1)?.position?.start.offset;
    return { blocks: nodes.flatMap((node) => blocksOf(node, masked)), lastLength: from === undefined ? 0 : masked.length - from };
  } finally {
    maskedFormulas = [];
  }
}

// ---- Blocks into Markdown --------------------------------------------------------------------------------

function textOf(content: PageBlock["content"]): InlineContent[] {
  if (typeof content === "string") return content === "" ? [] : [{ type: "text", text: content, styles: {} }];
  return Array.isArray(content) ? content : [];
}

/**
 * A block's text without the spaces at its very end, which Markdown cannot show and would write as "&#x20;". The
 * editor leaves one there after a link it puts in, so that typing can carry on.
 */
function withoutEndSpaces(content: InlineContent[]): InlineContent[] {
  const last = content[content.length - 1];
  if (last?.type !== "text" || last.styles.code === true || !/[ \t]$/.test(last.text)) return content;
  const text = last.text.replace(/(?<![ \t])[ \t]+$/, "");
  return text === "" ? withoutEndSpaces(content.slice(0, -1)) : [...content.slice(0, -1), { ...last, text }];
}

function phrasing(given: InlineContent[]): PhrasingContent[] {
  const content = withoutEndSpaces(given);
  const out: PhrasingContent[] = [];
  const styled = (run: StyledText): PhrasingContent[] => {
    const parts = run.text.split("\n");
    const pieces: PhrasingContent[] = [];
    parts.forEach((part, index) => {
      if (index > 0) pieces.push({ type: "break" });
      if (part === "") return;
      let node: PhrasingContent = run.styles.code ? { type: "inlineCode", value: part } : textNode(part);
      if (run.styles.strike) node = { type: "delete", children: [node] };
      if (run.styles.italic) node = { type: "emphasis", children: [node] };
      if (run.styles.bold) node = { type: "strong", children: [node] };
      pieces.push(node);
    });
    return pieces;
  };
  for (const run of content) {
    if (run.type === "formula") {
      // Written as it is, so that the dollar signs and the LaTeX are not marked as plain text.
      const latex = cleanLatex(run.props.latex);
      if (latex !== "") out.push({ type: "html", value: `$${latex}$` });
    } else if (run.type === "link") out.push({ type: "link", url: run.href, children: run.content.flatMap(styled) });
    else if (run.type === "text") for (const node of styled(run)) out.push(node);
    // A link to a page kept from before links left Catervas is the page's name in plain text.
    else if (run.type === "pageLink") {
      const name = run.props.name || run.props.ref;
      if (name) out.push(textNode(name));
    }
  }
  return out;
}

/**
 * Plain text as Markdown. Text that would read back as a formula, such as "$x$" typed as plain words, is written with
 * its dollar signs as `\$` and Markdown's other marks escaped, so that it stays plain text. Other dollar signs, as in
 * prices, are left as they are.
 */
function textNode(value: string): PhrasingContent {
  FORMULA.lastIndex = 0;
  const looksLikeOne = FORMULA.test(value);
  FORMULA.lastIndex = 0;
  if (!looksLikeOne) return { type: "text", value };
  return { type: "html", value: value.replace(/[\\`*_[\]<>&$]/g, (char) => `\\${char}`) };
}

function cellsOf(row: TableContent["rows"][number]): InlineContent[][] {
  return row.cells.map((cell) => (Array.isArray(cell) ? cell : cell.content ?? []));
}

/** Whether a block still holds exactly the line it kept, so that the line is written back as it was. */
function stillKept(block: PageBlock): boolean {
  if (block.raw === undefined) return false;
  const runs = textOf(block.content);
  const text = runs.map((run) => (run.type === "text" ? run.text : "")).join("");
  return runs.every((run) => run.type === "text" && Object.keys(run.styles).length === 0) && text === block.raw;
}

function toNodes(blocks: PageBlock[]): RootContent[] {
  const out: RootContent[] = [];
  let index = 0;
  while (index < blocks.length) {
    const block = blocks[index]!;
    const listKind = block.type === "bulletListItem" || block.type === "numberedListItem" || block.type === "checkListItem" || block.type === "toggleListItem";
    if (listKind) {
      // Items of the same kind side by side are one list.
      const kind = block.type === "toggleListItem" ? "bulletListItem" : block.type;
      const items: ListItem[] = [];
      const start = kind === "numberedListItem" && typeof block.props?.start === "number" ? block.props.start : null;
      while (index < blocks.length) {
        const next = blocks[index]!;
        const nextKind = next.type === "toggleListItem" ? "bulletListItem" : next.type;
        if (nextKind !== kind) break;
        items.push({
          type: "listItem",
          spread: false,
          checked: kind === "checkListItem" ? next.props?.checked === true : null,
          children: [{ type: "paragraph", children: phrasing(textOf(next.content)) }, ...(toNodes(next.children ?? []) as ListItem["children"])],
        });
        index += 1;
      }
      out.push({ type: "list", ordered: kind === "numberedListItem", start: start ?? (kind === "numberedListItem" ? 1 : null), spread: false, children: items });
      continue;
    }
    index += 1;
    for (const node of nodesOf(block)) out.push(node);
    // What sits inside a block that is not a list item follows it.
    for (const node of toNodes(block.children ?? [])) out.push(node);
  }
  return out;
}

function nodesOf(block: PageBlock): RootContent[] {
  if (stillKept(block)) return block.raw === "" ? [] : [{ type: "html", value: block.raw! }];
  switch (block.type) {
    // A page inside kept in the text from before 18 December 2026 is not text, so it is not written.
    case "page":
      return [];
    case "heading": {
      const level = Math.min(6, Math.max(1, Number(block.props?.level ?? 1))) as 1 | 2 | 3 | 4 | 5 | 6;
      return [{ type: "heading", depth: level, children: phrasing(textOf(block.content)) }];
    }
    case "quote":
      return [{ type: "blockquote", children: [{ type: "paragraph", children: phrasing(textOf(block.content)) }] }];
    case "codeBlock": {
      const language = typeof block.props?.language === "string" && block.props.language !== "text" ? block.props.language : null;
      const value = textOf(block.content).map((run) => (run.type === "text" ? run.text : "")).join("");
      return [{ type: "code", lang: language, value }];
    }
    case "divider":
      return [{ type: "thematicBreak" }];
    case "table": {
      const content = block.content as TableContent | undefined;
      if (!content || content.type !== "tableContent" || content.rows.length === 0) return [];
      const first = content.rows[0]!.cells;
      const align = first.map((cell) => {
        const alignment = Array.isArray(cell) ? undefined : cell.props?.textAlignment;
        return alignment === "center" || alignment === "right" ? alignment : null;
      });
      return [
        {
          type: "table",
          align,
          children: content.rows.map((row) => ({
            type: "tableRow",
            children: cellsOf(row).map((cell) => ({ type: "tableCell", children: phrasing(cell) })),
          })),
        },
      ];
    }
    case "image":
    case "video":
    case "audio":
    case "file": {
      // Kept for pages saved when the editor still offered them: written as a link to the file.
      const url = typeof block.props?.url === "string" ? block.props.url : "";
      const name = typeof block.props?.name === "string" && block.props.name !== "" ? block.props.name : url;
      return url === "" ? [] : [{ type: "paragraph", children: [{ type: "link", url, children: [{ type: "text", value: name }] }] }];
    }
    default: {
      const children = phrasing(textOf(block.content));
      return children.length === 0 ? [] : [{ type: "paragraph", children }];
    }
  }
}

function written(children: RootContent[]): string {
  return toMarkdown({ type: "root", children }, { extensions: [gfmToMarkdown()], bullet: "-", listItemIndent: "one", fences: true, rule: "-" });
}

/** Without the line break the writer puts at the end, as a document's Markdown was kept before. */
const withoutEnd = (markdown: string) => markdown.replace(/(?<!\n)\n+$/, "");

/** A page's blocks as Markdown, written in one standard way. */
export function blocksToMarkdown(blocks: PageBlock[]): string {
  const children = toNodes(blocks);
  return children.length === 0 ? "" : withoutEnd(written(children));
}

/** What is written after a passage, to know where the passage ends: it possibly ends with a line break of its own. */
const AFTER: RootContent = { type: "html", value: "-" };
const AFTER_WRITTEN = "\n\n-\n";

/**
 * Blocks side by side in a page as a passage of its Markdown, for `joinPassages`, or null when they write nothing. The
 * writer looks from one part of a page to the next only where two lists meet, which get different marks. So with
 * `apart`, blocks that write a list give null too: only a passage without one can be written without those beside it.
 */
export function passageOf(blocks: PageBlock[], apart: boolean): string | null {
  const children = toNodes(blocks);
  if (children.length === 0 || (apart && children.some((node) => node.type === "list"))) return null;
  return written([...children, AFTER]).slice(0, -AFTER_WRITTEN.length);
}

/** The passages of a page as its whole Markdown, the same as `blocksToMarkdown` gives for all of its blocks. */
export function joinPassages(passages: string[]): string {
  return withoutEnd(passages.join("\n\n"));
}

// ---- Keeping what an agent did not change ----------------------------------------------------------------

const PLAIN_STYLES = ["bold", "italic", "strike", "code"];

/** What of a block Markdown can hold: what an agent sees of it, and so all an agent can have changed. */
function shape(block: PageBlock): unknown {
  const runs = (content: InlineContent[]): unknown[] =>
    content.map((run) =>
      run.type === "link"
        ? { link: run.href, text: runs(run.content) }
        : run.type === "pageLink"
          ? { text: run.props.name || run.props.ref || "", styles: [] }
          : run.type === "formula"
            ? { formula: cleanLatex(run.props.latex) }
            : { text: run.text, styles: PLAIN_STYLES.filter((style) => run.styles[style] === true) },
    );
  const props: Record<string, unknown> = {};
  if (block.type === "heading") props.level = Number(block.props?.level ?? 1);
  if (block.type === "checkListItem") props.checked = block.props?.checked === true;
  if (block.type === "codeBlock") props.language = block.props?.language ?? "text";
  let content: unknown = null;
  if (block.type === "table") {
    const table = block.content as TableContent | undefined;
    content = table?.rows?.map((row) => cellsOf(row).map((cell) => runs(withoutEndSpaces(cell)))) ?? [];
  } else {
    content = runs(block.type === "codeBlock" ? textOf(block.content) : withoutEndSpaces(textOf(block.content)));
  }
  return { type: block.type === "toggleListItem" ? "bulletListItem" : block.type, props, content, children: (block.children ?? []).map(shape) };
}

/** What `keepUnchanged` goes by: two blocks with the same key say the same to an agent. */
export function shapeKey(block: PageBlock): string {
  return JSON.stringify(shape(block));
}

/**
 * Blocks an agent wrote, with each one that says the same as a block of the page before kept as that
 * block, with its id and whatever Markdown cannot hold, such as a coloured word. Blocks are matched in order,
 * so a passage an agent moved is made anew.
 */
export function keepUnchanged(before: PageBlock[], after: PageBlock[]): PageBlock[] {
  // The places of each block of before, with those that are used up or passed taken off its end.
  const places = new Map<string, number[]>();
  for (let at = before.length - 1; at >= 0; at--) {
    const key = shapeKey(before[at]!);
    const same = places.get(key);
    if (same) same.push(at);
    else places.set(key, [at]);
  }
  let from = 0;
  return after.map((block) => {
    const same = places.get(shapeKey(block));
    while (same && same.length > 0 && same[same.length - 1]! < from) same.pop();
    const at = same?.pop();
    if (at === undefined) return block;
    from = at + 1;
    return before[at]!;
  });
}

// ---- Every run of text -------------------------------------------------------------------------------------

/** Each run of a block's text, its table's cells included, changed by `change`, in every block and those inside. */
export function mapInline(blocks: PageBlock[], change: (run: InlineContent) => InlineContent[]): PageBlock[] {
  const each = (content: InlineContent[]): InlineContent[] => content.flatMap(change);
  return blocks.map((block) => {
    let content = block.content;
    if (Array.isArray(content)) content = each(content);
    else if (content && typeof content === "object" && content.type === "tableContent") {
      content = {
        ...content,
        rows: content.rows.map((row) => ({ ...row, cells: row.cells.map((cell) => (Array.isArray(cell) ? each(cell) : { ...cell, content: each(cell.content ?? []) })) })),
      };
    }
    const children = block.children ? mapInline(block.children, change) : undefined;
    return { ...block, ...(content !== undefined && { content }), ...(children && { children }) };
  });
}

// ---- What the editor accepts -------------------------------------------------------------------------------

/** A run of text that is not code, with its other styles. */
function withoutCode(run: StyledText): StyledText {
  if (run.styles?.code !== true) return run;
  const { code: _code, ...styles } = run.styles;
  return { ...run, styles };
}

/**
 * Blocks the editor accepts. The editor allows no other style on code, so it refuses a whole page that holds a run of
 * code that is also bold, italic, struck through or coloured, or that sits inside a link, and shows "This page could
 * not be shown". Such a run keeps only being code, and code inside a link becomes plain link text. Pages written
 * from Markdown before 3 December 2026 can hold such runs; `PageStore.repairCodeStyles` repairs them once.
 */
export function editorSafe(blocks: PageBlock[]): PageBlock[] {
  return mapInline(blocks, (run) => {
    if (run.type === "text" && run.styles?.code === true && Object.entries(run.styles).some(([key, value]) => key !== "code" && value !== false && value != null)) {
      return [{ ...run, styles: { code: true } }];
    }
    if (run.type === "link" && Array.isArray(run.content) && run.content.some((each) => each.styles?.code === true)) return [{ ...run, content: run.content.map(withoutCode) }];
    return [run];
  });
}

// ---- Pages stand alone ---------------------------------------------------------------------------------------

/**
 * The name of a page by its id, as it is now, or null when no page of that id is there any more.
 */
export type NameOf = (pageId: string) => string | null;

/** A block's text with each link to a page as plain text, and the runs of plain text side by side joined. */
function linksAsNames(content: InlineContent[], nameOf: NameOf): InlineContent[] {
  if (!content.some((run) => run.type === "pageLink")) return content;
  const out: InlineContent[] = [];
  for (const run of content) {
    let next: InlineContent | null = run;
    if (run.type === "pageLink") {
      const text = (run.props.pageId ? nameOf(run.props.pageId) : null) ?? (run.props.name || run.props.ref || "");
      next = text === "" ? null : { type: "text", text, styles: {} };
    }
    if (next === null) continue;
    const last = out[out.length - 1];
    if (last?.type === "text" && next.type === "text" && sameStyles(last.styles, next.styles)) out[out.length - 1] = { ...last, text: last.text + next.text };
    else out.push(next);
  }
  return out;
}

/**
 * A page's blocks as a page that stands alone (owner, 18 December 2026): each link to another page becomes the plain
 * name of that page as it is now, or the name the link showed when the page is gone, and each block of the kind
 * "page", which marked where a page inside sat in the text until then, is left out. So a page holds nothing that
 * needs another page to be read, and it exports on its own. Blocks that held neither come back as they were.
 */
export function standAlone(blocks: PageBlock[], nameOf: NameOf): PageBlock[] {
  const cell = (cell: TableCellContent | InlineContent[]) => (Array.isArray(cell) ? linksAsNames(cell, nameOf) : { ...cell, content: linksAsNames(cell.content ?? [], nameOf) });
  const walk = (list: PageBlock[]): PageBlock[] =>
    list
      .filter((block) => block.type !== "page")
      .map((block) => {
        let content = block.content;
        if (Array.isArray(content)) content = linksAsNames(content, nameOf);
        else if (content && typeof content === "object" && content.type === "tableContent") {
          content = { ...content, rows: content.rows.map((row) => ({ ...row, cells: row.cells.map(cell) })) };
        }
        const out: PageBlock = { ...block, ...(content !== undefined && { content }) };
        if (block.children) {
          const children = walk(block.children);
          if (children.length > 0) out.children = children;
          else delete out.children;
        }
        return out;
      });
  return walk(blocks);
}
