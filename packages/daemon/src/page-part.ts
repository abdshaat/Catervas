import { blocksToMarkdown, keepUnchanged, partsIn, readPart, shapeKey, type PageBlock } from "./page-markdown.js";

/*
 * An agent's change of one passage, worked out from the blocks around it (26 December 2026). Reading, writing and
 * storing a page of 400 KB whole took 900 ms for one changed word, all of it time in which nobody else is answered.
 *
 * The result must be the one that `keepUnchanged(before, markdownToBlocks(next))` gives. So the way through here is
 * narrow, and `null` at any doubt means that the page is read whole, as before:
 *
 * - A page is a row of units: a plain block, such as a paragraph, a heading, a table or a code block, alone; anything
 *   else, such as a list, with all up to the next plain block. A blank line beside a plain block ends what is before
 *   it, so the Markdown of one unit does not change how the next one is read.
 * - Every unit was proved to read back as its own blocks before the first change goes this way, and again when changed.
 * - What is read again holds one unit on each side that did not change. Both must come back as they were, and the last
 *   one at its own place.
 * - Marks that reach over blank lines, such as a comment of HTML or the address of a named link, end this way.
 */

/** A stored block of a page: a row of `page_blocks`. */
export interface PartRow {
  id: string;
  parent_id: string | null;
  kind: string;
  hash: string;
}

interface Unit {
  /** The blocks at the top of the page that it holds, `to` not included. */
  from: number;
  to: number;
  text: string;
  plain: boolean;
}

/** A page as it is stored, in units that read back as they are. */
export interface PartView {
  rows: PartRow[];
  blocks: PageBlock[];
  units: Unit[];
  markdown: string;
}

/** What to store for a change: `add` in the place of the rows from `at`, `remove` of them. */
export interface PartChange {
  at: number;
  remove: number;
  add: { row: PartRow; words: string }[];
  /** Every row of the page after the change. */
  rows: PartRow[];
  /** The page after the change. */
  blocks: PageBlock[];
  markdown: string;
  /** For the next change; null when the page has to be proved anew. */
  view: PartView | null;
}

/** How a block is stored: its content in one fixed way, and the fingerprint of that. */
export type Stored = (block: PageBlock) => { words: string; hash: string };

const PLAIN = new Set(["paragraph", "heading", "quote", "codeBlock", "divider", "table"]);
/** Marks the reader of formulas uses itself, and HTML that goes on after a blank line. */
const OWN_MARKS = /[\uE000-\uF8FF\uFEFF\0\r]/;
const LONG_HTML = /^[ \t>*+\-\d.)]*<(?:script|pre|style|textarea|!|\?)/im;
/** Units are proved together up to this length, as many small readings take longer than one. */
const TOGETHER = 4_000;
/** Less than a page may hold (`refuseMany` with 20,000 parts, and a save of 8 MB), so that this way never has to refuse one. */
const MOST_PARTS = 19_000;
const MOST_JSON = 4_000_000;

interface Weight {
  rows: number;
  parts: number;
  json: number;
  links: boolean;
}

// Blocks of a view never change (`frozen`), so what is worked out about one holds for as long as it is there.
const weights = new WeakMap<PageBlock, Weight>();
const keys = new WeakMap<PageBlock, string>();

function weightOf(block: PageBlock): Weight {
  let weight = weights.get(block);
  if (!weight) {
    const json = JSON.stringify(block);
    weight = { rows: 1, parts: 1 + (block.type === "codeBlock" ? 0 : partsIn(block.content)), json: json.length + 1, links: block.type === "page" || json.includes('"pageLink"') };
    for (const child of block.children ?? []) {
      const inside = weightOf(child);
      weight.rows += inside.rows;
      weight.parts += inside.parts;
      weight.links ||= inside.links;
    }
    weights.set(block, weight);
  }
  return weight;
}

function keyOf(block: PageBlock): string {
  let key = keys.get(block);
  if (key === undefined) keys.set(block, (key = shapeKey(block)));
  return key;
}

function frozen<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const each of Object.values(value)) frozen(each);
  }
  return value;
}

function isPlain(block: PageBlock): boolean {
  if (!PLAIN.has(block.type) || block.raw !== undefined || (block.children?.length ?? 0) > 0) return false;
  return block.type === "divider" || block.type === "table" || (Array.isArray(block.content) && block.content.length > 0);
}

const joined = (units: Unit[]) => units.map((unit) => unit.text).join("\n\n");

/** Whether these blocks can be a whole page here: not near what a page may hold, and without links from before pages stood alone. */
function fits(blocks: PageBlock[]): boolean {
  let parts = 0;
  let json = 0;
  for (const block of blocks) {
    const weight = weightOf(block);
    if (weight.links) return false;
    parts += weight.parts;
    json += weight.json;
  }
  return parts <= MOST_PARTS && json <= MOST_JSON;
}

/** Blocks as units, or null when one of them cannot stand alone: one that writes nothing, or that ends in the middle of a line break. */
function unitsOf(blocks: PageBlock[], first = 0): Unit[] | null {
  const units: Unit[] = [];
  for (let from = 0; from < blocks.length; ) {
    let to = from + 1;
    const plain = isPlain(blocks[from]!);
    if (!plain) while (to < blocks.length && !isPlain(blocks[to]!)) to++;
    const list = blocks.slice(from, to);
    const text = blocksToMarkdown(list);
    const last = list[list.length - 1]!;
    const run = Array.isArray(last.content) ? last.content.at(-1) : undefined;
    if (text === "" || text.endsWith("\n") || /(?<!\\)(?:\\\\)*\\$/.test(text)) return null;
    if (last.type !== "codeBlock" && run?.type === "text" && run.text.endsWith("\n")) return null;
    const code = plain && last.type === "codeBlock";
    if (OWN_MARKS.test(text) || (!code && (LONG_HTML.test(text) || text.includes("]:")))) return null;
    units.push({ from: first + from, to: first + to, text, plain });
    from = to;
  }
  return units;
}

/** Whether the Markdown of each unit reads as exactly its blocks. `blocks` are the page's, which the units count in. */
function readBack(units: Unit[], blocks: PageBlock[]): boolean {
  for (let at = 0; at < units.length; ) {
    let end = at + 1;
    let length = units[at]!.text.length;
    while (end < units.length && length + units[end]!.text.length < TOGETHER) length += units[end++]!.text.length;
    const got = readPart(joined(units.slice(at, end)))?.blocks;
    const from = units[at]!.from;
    if (!got || got.length !== units[end - 1]!.to - from || got.some((block, index) => keyOf(block) !== keyOf(blocks[from + index]!))) return false;
    at = end;
  }
  return true;
}

/** A page ready for changes of a part, or null when it has to be read whole. `markdown` is the whole page as written. */
export function partView(rows: PartRow[], blocks: PageBlock[], markdown: string): PartView | null {
  // The rows of a block and of all inside it are side by side, in the order of the page.
  let row = 0;
  const inOrder = (list: PageBlock[]): boolean => list.every((block) => rows[row++]?.id.endsWith(`/${block.id}`) === true && inOrder(block.children ?? []));
  if (!inOrder(blocks) || row !== rows.length || !fits(blocks)) return null;
  const units = unitsOf(blocks);
  if (!units || joined(units) !== markdown || !readBack(units, blocks)) return null;
  return { rows, blocks: frozen(blocks), units, markdown };
}

/** The change that turns the page into `next`, or null when `next` has to be read whole. */
export function partChange(pageId: string, view: PartView, next: string, stored: Stored): PartChange | null {
  const { units, blocks, markdown } = view;
  if (units.length < 3 || next === markdown) return null;

  // The letters that stay at the start and at the end.
  const most = Math.min(markdown.length, next.length);
  let start = 0;
  while (start + 1024 <= most && markdown.slice(start, start + 1024) === next.slice(start, start + 1024)) start += 1024;
  while (start < most && markdown[start] === next[start]) start++;
  const before = markdown.length;
  const after = next.length;
  let end = 0;
  while (end + 1024 <= most - start && markdown.slice(before - end - 1024, before - end) === next.slice(after - end - 1024, after - end)) end += 1024;
  while (end < most - start && markdown[before - 1 - end] === next[after - 1 - end]) end++;
  const changedTo = before - end;

  const starts: number[] = [];
  for (let at = 0, index = 0; index < units.length; at += units[index++]!.text.length + 2) starts.push(at);

  // From one unit before the changed one, each with a plain one before it, which ends all that came before.
  let first = 0;
  while (first + 1 < units.length && starts[first + 1]! <= start) first++;
  const toBorder = () => {
    while (first > 0 && !units[first - 1]!.plain) first--;
  };
  toBorder();
  const guarded = first > 0;
  if (guarded) {
    first--;
    toBorder();
  }
  // To the first plain unit that begins after the change, or to the end of the page.
  let last = first;
  while (last < units.length - 1 && !(starts[last]! >= changedTo && last > first && units[last]!.plain && !units[last]!.text.includes("$"))) last++;
  const ends = starts[last]! >= changedTo && last > first && units[last]!.plain && !units[last]!.text.includes("$");

  const lastTo = starts[last]! + units[last]!.text.length;
  const text = next.slice(starts[first], after - (before - lastTo));
  if (OWN_MARKS.test(text) || LONG_HTML.test(text) || text.includes("]:")) return null;
  const got = readPart(text);
  if (!got) return null;

  const from = units[first]!.from;
  const to = units[last]!.to;
  const old = blocks.slice(from, to);
  const now = keepUnchanged(old, got.blocks);
  if (guarded && old.slice(0, units[first]!.to - from).some((block, index) => now[index] !== block)) return null;
  if (ends && (got.lastLength !== units[last]!.text.length || now.at(-1) !== old.at(-1))) return null;
  // A new block that says the same as one further down is taken for that one when the page is read whole.
  const had = new Set(old);
  const fresh = new Set(now.filter((block) => !had.has(block)).map(keyOf));
  if (fresh.size > 0 && blocks.slice(to).some((block) => fresh.has(keyOf(block)))) return null;

  // The blocks as they are read back from the store, and their rows.
  const add: PartChange["add"] = [];
  const store = (block: PageBlock, parent: string | null): PageBlock => {
    const { words, hash } = stored(block);
    const id = `${pageId}/${block.id}`;
    add.push({ row: { id, parent_id: parent, kind: block.type, hash }, words });
    const children = (block.children ?? []).map((child) => store(child, id));
    return had.has(block) ? block : ({ id: block.id, ...JSON.parse(words), ...(children.length > 0 && { children }) } as PageBlock);
  };
  const made = frozen(now.map((block) => store(block, null)));
  const all = [...blocks.slice(0, from), ...made, ...blocks.slice(to)];
  if (!fits(all)) return null;

  // The Markdown after the change, with the units on both sides written once more together with what changed.
  const changed = unitsOf(made, from);
  if (!changed) return null;
  const moved = made.length - old.length;
  const nextUnits = [...units.slice(0, first), ...changed, ...units.slice(last + 1).map((unit) => ({ ...unit, from: unit.from + moved, to: unit.to + moved }))];
  const around = nextUnits.slice(Math.max(0, first - 1), first + changed.length + 1);
  if (around.length > 0 && blocksToMarkdown(all.slice(around[0]!.from, around.at(-1)!.to)) !== joined(around)) return null;

  const rowsIn = (list: PageBlock[]) => list.reduce((sum, block) => sum + weightOf(block).rows, 0);
  const at = rowsIn(blocks.slice(0, from));
  const remove = rowsIn(old);
  const rows = [...view.rows.slice(0, at), ...add.map((each) => each.row), ...view.rows.slice(at + remove)];
  const whole = joined(nextUnits);
  const proved = joined(changed) === text || readBack(changed, all);
  return { at, remove, add, rows, blocks: all, markdown: whole, view: proved ? { rows, blocks: all, units: nextUnits, markdown: whole } : null };
}
