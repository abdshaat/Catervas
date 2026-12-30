import { createHash } from "node:crypto";
import fs from "node:fs";
import zlib from "node:zlib";
import { partChange, partView, type PartChange, type PartRow, type PartView } from "./page-part.js";
import { CatervasError } from "./errors.js";
import type { SqlDatabase } from "./sql.js";
import { blocksToMarkdown, editorSafe, joinPassages, markdownToBlocks, newBlockId, passageOf, standAlone, type NameOf, type PageBlock } from "./page-markdown.js";

/*
 * Pages stored as blocks, with every version kept the way Git keeps files (connected pages, stage 1,
 * 2026-11-18).
 *
 * - Each block of a page as it is now is a record of its own in `page_blocks`: its id, its page,
 *   the block it sits inside, its place, its kind, and the fingerprint of its content.
 * - The content itself is in `page_objects`, stored once per workspace under its fingerprint and compressed,
 *   so a block that did not change between two versions is stored only once.
 * - A version, in `page_versions`, is a small record: who made it and when, the name, the emoji, and the
 *   list of its blocks' fingerprints. The list is kept whole every LIST_EVERY versions, and in between only what
 *   changed in it since the version before, which is Git's packing idea applied to the list.
 * - `pages` holds what a page has beyond its name: its emoji and its current version.
 * - `page_parents` says which page a page sits inside (connected pages, stage 2), and `artifact_order` where it sits
 *   among the pages beside it: inside the same page, or at the top level. Adding, moving or removing a page inside a
 *   parent makes no version of the parent and does not count as a change to it.
 * - Every page stands alone (owner, 18 December 2026), so that it exports on its own: its text never shows another
 *   page. Until then a page inside another was also a block of the kind "page" in its parent's text, and a page could
 *   link to another inside a sentence, with the links kept in `page_links`. Every save now goes through
 *   `standAlone`, and `standAloneChangeover` turned the pages stored before once. Old versions keep what they held;
 *   reading one shows it standing alone.
 */

/** A whole list of blocks is kept every this many versions, so that opening an old version stays quick. */
export const LIST_EVERY = 50;
/** The owner's own saves are gathered into one version until this long passes with no change. */
export const SITTING_MS = 10 * 60 * 1000;

/**
 * The most characters of pages' Markdown kept in memory. Writing a page's Markdown from its blocks takes far longer
 * than reading it, and a search needs that of every page that may hold its words.
 */
export const KEPT_MARKDOWN = 12_000_000;

/**
 * The most characters of pages' stored text kept in memory for searches, of the pages that held none of the words.
 * Unpacking the blocks of every such page was most of the time of a search.
 */
export const KEPT_STORED_TEXT = 16_000_000;

/** From this length on, an agent's change of one passage reads and stores only what is around it (page-part.ts). */
const PART_FROM = 8_000;
/** How many pages, and how many characters of them, are kept ready for the next such change. */
const PART_PAGES = 20;
const PART_CHARACTERS = 1_000_000;

/** How deep pages, sheets and design systems can sit inside each other. */
const MOST_DEEP = 20;

/** Props that every block has unless set otherwise, which are not stored, because the editor fills them in. */
const DEFAULT_PROPS: Record<string, unknown> = { textColor: "default", backgroundColor: "default", textAlignment: "left", isToggleable: false };

/**
 * Words the stored content of most blocks begins and ends with. Compressing each small piece with these known
 * beforehand saves most of what the wrapping around a paragraph's text would otherwise cost.
 */
const DICTIONARY = Buffer.from(
  '{"content":[{"styles":{},"text":"","type":"text"}],"type":"paragraph"}{"content":[{"styles":{"bold":true},"text":"' +
    '","type":"text"},{"styles":{"italic":true},"text":"{"content":[],"props":{"level":2},"type":"heading"}' +
    '{"content":[{"styles":{},"text":"","type":"text"}],"type":"bulletListItem"}{"type":"numberedListItem"}' +
    '{"props":{"checked":false},"type":"checkListItem"}{"type":"link","href":"https://"}{"styles":{"code":true}' +
    ' the and of to in that is for with as on it be are this was by not or from at which an have',
);

export interface VersionInfo {
  number: number;
  madeBy: string | null;
  /** The person who made it, when a person did and Catervas knew who. */
  madeByPerson?: { id: string; name: string } | null;
  madeAt: number;
  name: string;
  emoji: string | null;
}

/** A page in the Deleted list. */
export interface DeletedRow {
  pageId: string;
  /** The page that was deleted, with which this one went; itself when it is the one deleted. */
  rootId: string;
  deletedAt: number;
  /** The agent that deleted it, or null for the owner. */
  deletedBy: string | null;
  /** The page it sat inside when it was deleted, or null at the top level. */
  parentId: string | null;
  /**
   * For the page deleted: where it sat among the pages beside it, as "pos:" and its place in `artifact_order`. A row
   * kept before 18 December 2026 holds the block its line followed in that page instead, "" when it was first. Null
   * when not known.
   */
  afterBlock: string | null;
}

interface DeletedRowData {
  page_id: string;
  root_id: string;
  deleted_at: number;
  deleted_by: string | null;
  parent_id: string | null;
  after_block: string | null;
}

function toDeleted(row: DeletedRowData): DeletedRow {
  return { pageId: row.page_id, rootId: row.root_id, deletedAt: row.deleted_at, deletedBy: row.deleted_by, parentId: row.parent_id, afterBlock: row.after_block };
}

/** What someone else changed in a page since a person last saw it. */
export interface PageChange {
  /** The version the person saw last, 0 when never. */
  seenVersion: number;
  /** Who made the versions since, in the order of their first one; null is the owner. Empty when only pages inside changed. */
  by: (string | null)[];
  /** The first and last version since, when someone else made one. */
  versions: { from: number; to: number } | null;
  /** Pages someone else put inside or took out since, by who did it. */
  filed: { by: string | null; added: number; removed: number }[];
}

/** One entry of a version's list of blocks: how deep it sits, and its content's fingerprint. */
type Entry = string;

interface BlockRow {
  id: string;
  parent_id: string | null;
  position: number;
  kind: string;
  hash: string;
}

/** Write a value with its keys always in the same order, so that the same content always gives the same text. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const keys = Object.keys(value as Record<string, unknown>)
      .filter((key) => (value as Record<string, unknown>)[key] !== undefined)
      .sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/** What of a block is its content: everything but its id and what sits inside it, without props left at their defaults. */
function contentOf(block: PageBlock): Record<string, unknown> {
  const props = Object.fromEntries(Object.entries(block.props ?? {}).filter(([key, value]) => DEFAULT_PROPS[key] !== value));
  return {
    type: block.type,
    ...(Object.keys(props).length > 0 && { props }),
    ...(block.content !== undefined && { content: block.content }),
    ...(block.raw !== undefined && { raw: block.raw }),
  };
}

export function fingerprint(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 24);
}

/** A key for a page's blocks, each given as the block it sits inside and its fingerprint. */
function blocksKey(entries: string[]): string {
  return createHash("sha1").update(entries.join("\n")).digest("base64");
}

export function pack(text: string): Buffer {
  return zlib.deflateRawSync(Buffer.from(text), { level: 9, dictionary: DICTIONARY });
}

function unpack(data: Buffer): string {
  return zlib.inflateRawSync(data, { dictionary: DICTIONARY }).toString();
}

/** What changed from one version's list to the next: how many entries went at a place, and those that came there. */
interface Change {
  at: number;
  remove: number;
  add: Entry[];
}

const withChange = (list: Entry[], { at, remove, add }: Change): Entry[] => [...list.slice(0, at), ...add, ...list.slice(at + remove)];

const hashOf = (entry: Entry): string => entry.slice(entry.indexOf(":") + 1);

/** The blocks that a list stands for, with new ids. A block whose content is not there any more is an empty paragraph. */
function blocksOfList(list: Entry[], contentOf: (hash: string) => Record<string, unknown> | undefined): PageBlock[] {
  const root: PageBlock[] = [];
  const stack: PageBlock[][] = [root];
  for (const entry of list) {
    const depth = Number(entry.slice(0, entry.indexOf(":")));
    const block = { id: newBlockId(), ...(contentOf(hashOf(entry)) ?? { type: "paragraph" }) } as PageBlock;
    const at = Math.min(depth, stack.length - 1);
    stack.length = at + 1;
    stack[at]!.push(block);
    block.children = [];
    stack.push(block.children);
  }
  const prune = (list: PageBlock[]) => {
    for (const block of list) {
      if (block.children && block.children.length === 0) delete block.children;
      else if (block.children) prune(block.children);
    }
  };
  prune(root);
  return root;
}

/** Only what changed between two lists: the common start and end are kept, and the middle is given. */
function delta(before: Entry[], after: Entry[]): { at: number; remove: number; add: Entry[] } {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  let end = 0;
  while (end < before.length - start && end < after.length - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
  return { at: start, remove: before.length - start - end, add: after.slice(start, after.length - end) };
}

function sameRows(a: PartRow[], b: PartRow[]): boolean {
  return a.length === b.length && a.every((row, at) => row.id === b[at]!.id && row.hash === b[at]!.hash && row.parent_id === b[at]!.parent_id && row.kind === b[at]!.kind);
}

export class PageStore {
  /** The person whose change is being saved, while `Store.asPerson` runs it; null for an agent or Catervas itself. */
  acting: { id: string; name: string } | null = null;

  constructor(private readonly db: SqlDatabase) {}

  /** The Markdown of pages read lately, the one used longest ago first, each with the key of the blocks it was written from. */
  private readonly kept = new Map<string, { key: string; markdown: string }>();
  private keptCharacters = 0;

  // ---- What a page is now ------------------------------------------------------------------------

  /** Whether a page is stored as blocks. Every page is, once the changeover has run. */
  has(pageId: string): boolean {
    return this.db.prepare(`SELECT 1 FROM pages WHERE id = ?`).get(pageId) !== undefined;
  }

  /** A page's blocks as they are now, with what sits inside each. */
  blocks(pageId: string): PageBlock[] {
    const rows = this.db
      .prepare(`SELECT id, parent_id, position, kind, hash FROM page_blocks WHERE page_id = ? ORDER BY position`)
      .all(pageId) as BlockRow[];
    const group = this.groupOf(pageId);
    const contents = this.contents(group, [...new Set(rows.map((row) => row.hash))]);
    const byParent = new Map<string | null, BlockRow[]>();
    for (const row of rows) {
      const inside = byParent.get(row.parent_id);
      if (inside) inside.push(row);
      else byParent.set(row.parent_id, [row]);
    }
    const build = (parent: string | null): PageBlock[] =>
      (byParent.get(parent) ?? []).map((row) => {
        const content = contents.get(row.hash) ?? { type: row.kind };
        const children = build(row.id);
        // A record's id is the page's and the block's together, so that two pages may hold blocks of one id.
        return { id: row.id.slice(pageId.length + 1), ...content, ...(children.length > 0 && { children }) } as PageBlock;
      });
    return build(null);
  }

  /**
   * A page's Markdown as it is now. It is kept until the page's blocks are others: the key comes from the stored blocks
   * themselves, so a save and a save that was undone both count.
   */
  markdown(pageId: string): string {
    const had = this.kept.get(pageId);
    const key = this.blockKey(pageId);
    const markdown = had?.key === key ? had.markdown : blocksToMarkdown(this.blocks(pageId));
    this.keepMarkdown(pageId, key, markdown);
    return markdown;
  }

  private keepMarkdown(pageId: string, key: string, markdown: string): void {
    this.keptCharacters -= this.kept.get(pageId)?.markdown.length ?? 0;
    this.kept.delete(pageId);
    // A search looks through kept Markdown, so the page's stored text is not needed beside it.
    this.forgetStoredText(pageId);
    this.kept.set(pageId, { key, markdown });
    this.keptCharacters += markdown.length;
    for (const [id, oldest] of this.kept) {
      if (this.keptCharacters <= KEPT_MARKDOWN) break;
      this.kept.delete(id);
      this.keptCharacters -= oldest.markdown.length;
    }
  }

  /** Whether the Markdown of a page as it is now is kept, so that reading it costs nothing. */
  keepsMarkdown(pageId: string): boolean {
    return this.kept.get(pageId)?.key === this.blockKey(pageId);
  }

  /** The stored text of pages that searches looked through, each with the key of its blocks. */
  private readonly storedTexts = new Map<string, { key: string; text: string }>();
  private storedCharacters = 0;
  /** The pages of the search that made room last. */
  private roomFor: ReadonlySet<string> | null = null;
  /** A test sets it lower. */
  keptStoredText = KEPT_STORED_TEXT;

  private forgetStoredText(pageId: string): void {
    this.storedCharacters -= this.storedTexts.get(pageId)?.text.length ?? 0;
    this.storedTexts.delete(pageId);
  }

  /** One page's stored text for a search of the pages `all`, as `storedTextIn` gives it, kept until the page's blocks are others. */
  storedText(groupId: string, pageId: string, all: ReadonlySet<string>): string {
    const key = this.blockKey(pageId);
    const had = this.storedTexts.get(pageId);
    if (had?.key === key) return had.text;
    this.forgetStoredText(pageId);
    const text = this.storedTextIn(groupId, [pageId]).get(pageId) ?? "";
    const fits = () => this.storedCharacters + text.length <= this.keptStoredText;
    // Room comes only from pages that this search does not look through: those of another workspace, or removed ones.
    // Its own stay. It takes the pages in the same order each time, so with the oldest removed for the newest, no page
    // of a very large workspace would be there when the next search asks for it.
    if (!fits() && this.roomFor !== all) {
      for (const id of [...this.storedTexts.keys()]) if (!all.has(id)) this.forgetStoredText(id);
      this.roomFor = all;
    }
    if (fits()) {
      this.storedTexts.set(pageId, { key, text });
      this.storedCharacters += text.length;
    }
    return text;
  }

  /** The key of each page's blocks as they are now, from its first read until its blocks are written again. */
  private readonly keys = new Map<string, string>();
  /** The pages whose blocks were written in the work that runs now, which can still be undone. */
  private readonly changing = new Set<string>();

  /**
   * Say it before each write to a page's blocks. A change to the database that is undone is undone before the work that
   * runs now ends, so until then the page's key is read each time and not kept.
   */
  private blocksChange(pageId: string): void {
    this.keys.delete(pageId);
    if (this.changing.size === 0) queueMicrotask(() => this.changing.clear());
    this.changing.add(pageId);
  }

  /** A key that is another one when the blocks of the page are others. */
  private blockKey(pageId: string): string {
    const had = this.keys.get(pageId);
    if (had !== undefined) return had;
    const rows = this.db.prepare(`SELECT parent_id, hash FROM page_blocks WHERE page_id = ? ORDER BY position`).all(pageId) as Pick<BlockRow, "parent_id" | "hash">[];
    const key = blocksKey(rows.map((row) => `${row.parent_id ?? ""}:${row.hash}`));
    if (!this.changing.has(pageId)) this.keys.set(pageId, key);
    return key;
  }

  /**
   * The first blocks at the top of every page of a workspace, without what sits inside them, in one read: enough to
   * read each page's first line, as the index of a workspace's knowledge pages does at the start of each conversation.
   */
  firstBlocksIn(groupId: string, count: number): Map<string, PageBlock[]> {
    // Only the top-level rows are read here, without their contents, and the first few of each page are kept; then only
    // those few blocks' contents are read.
    const rows = this.db
      .prepare(
        `SELECT page_id, id, kind, hash FROM page_blocks
         WHERE parent_id IS NULL AND page_id IN (SELECT id FROM workspace_items WHERE group_id = ?) ORDER BY page_id, position`,
      )
      .all(groupId) as { page_id: string; id: string; kind: string; hash: string }[];
    const kept = new Map<string, typeof rows>();
    for (const row of rows) {
      const first = kept.get(row.page_id) ?? [];
      if (first.length < count) kept.set(row.page_id, [...first, row]);
    }
    const contents = this.contents(groupId, [...new Set([...kept.values()].flat().map((row) => row.hash))]);
    const out = new Map<string, PageBlock[]>();
    for (const [pageId, first] of kept) {
      out.set(pageId, first.map((row) => ({ id: row.id.slice(pageId.length + 1), ...(contents.get(row.hash) ?? { type: row.kind }) }) as PageBlock));
    }
    return out;
  }

  /**
   * The stored text of every block of these pages of a workspace, page by page, in lower case, read in one go: what a
   * search looks through first, so that only a page that holds the words is turned into Markdown.
   */
  storedTextIn(groupId: string, pageIds: string[]): Map<string, string> {
    const read = this.db.prepare(
      `SELECT b.page_id, b.hash, o.data FROM page_blocks b JOIN page_objects o ON o.group_id = ? AND o.hash = b.hash WHERE b.page_id = ?`,
    );
    const rows = pageIds.flatMap((pageId) => read.all(groupId, pageId) as { page_id: string; hash: string; data: Buffer }[]);
    const unpacked = new Map<string, string>();
    const out = new Map<string, string>();
    for (const row of rows) {
      let text = unpacked.get(row.hash);
      if (text === undefined) {
        text = unpack(row.data).toLowerCase();
        unpacked.set(row.hash, text);
      }
      out.set(row.page_id, `${out.get(row.page_id) ?? ""}\n${text}`);
    }
    return out;
  }

  /** A page's emoji and current version. */
  info(pageId: string): { emoji: string | null; version: number } | null {
    const row = this.db.prepare(`SELECT emoji, version FROM pages WHERE id = ?`).get(pageId) as { emoji: string | null; version: number } | undefined;
    return row ?? null;
  }

  /**
   * Store a page's blocks as they are now, and record the change as a version. `by` is the agent that made
   * the change, or null for the owner, whose saves are gathered into one version for each sitting.
   */
  save(pageId: string, given: PageBlock[], name: string, by: string | null, now = Date.now(), fresh = false): void {
    const group = this.groupOf(pageId);
    // A page stands alone, whoever saves it: an old editor or agent cannot bring a link or a page inside back.
    const entries = this.writeBlocks(pageId, group, standAlone(given, this.namesIn(group)));
    this.record(pageId, entries, name, by, now, fresh);
  }

  /**
   * The name of each page of a workspace as it is now, by its id, read when asked for: what a link to a page becomes.
   * A page in the Deleted list still has its name; a page of another workspace is not found.
   */
  namesIn(group: string): NameOf {
    const read = this.db.prepare(`SELECT name FROM workspace_items WHERE id = ? AND group_id = ?`);
    return (pageId) => (read.get(pageId, group) as { name: string } | undefined)?.name ?? null;
  }

  /** Store a page's blocks as they are now, keeping their ids, and give the list of entries a version keeps. */
  private writeBlocks(pageId: string, group: string, blocks: PageBlock[]): Entry[] {
    const rows: BlockRow[] = [];
    const entries: Entry[] = [];
    const seen = new Set<string>();
    const walk = (list: PageBlock[], parent: string | null, depth: number) => {
      for (const block of list) {
        // An id given twice, as a copied block can be, is made new, so that every record has its own.
        let id = typeof block.id === "string" && block.id !== "" && !seen.has(block.id) ? block.id : newBlockId();
        if (id.length > 64) id = newBlockId();
        seen.add(id);
        const text = canonical(contentOf(block));
        const hash = this.keep(group, text);
        rows.push({ id, parent_id: parent, position: rows.length, kind: block.type, hash });
        entries.push(`${depth}:${hash}`);
        walk(block.children ?? [], id, depth + 1);
      }
    };
    walk(blocks, null, 0);
    this.blocksChange(pageId);
    this.db.prepare(`DELETE FROM page_blocks WHERE page_id = ?`).run(pageId);
    const insert = this.db.prepare(`INSERT INTO page_blocks (id, page_id, parent_id, position, kind, hash) VALUES (?, ?, ?, ?, ?, ?)`);
    for (const row of rows) insert.run(`${pageId}/${row.id}`, pageId, row.parent_id === null ? null : `${pageId}/${row.parent_id}`, row.position, row.kind, row.hash);
    return entries;
  }

  // ---- A change of one passage ---------------------------------------------------------------------

  /** From which length a page takes a change by its part. A test sets it to 0. */
  partFrom = PART_FROM;
  /** Pages ready for a change of a part, the one used longest ago first. Each holds only for the rows it was made from. */
  private readonly views = new Map<string, PartView>();
  /** For each page, how many changes in a row had to read it whole. */
  private readonly misses = new Map<string, number>();

  /**
   * What an agent's change of one passage stores, worked out from the blocks around it, or null when the page is to be
   * read whole, as with any doubt. It stores nothing. `next` is the whole Markdown after the change.
   */
  planPart(pageId: string, next: string): PartChange | null {
    if (next.length < this.partFrom) return null;
    const missed = this.misses.get(pageId) ?? 0;
    this.misses.delete(pageId);
    this.misses.set(pageId, missed + 1);
    if (this.misses.size > 1000) this.misses.delete(this.misses.keys().next().value!);
    // A page that is not made for this way is looked at again only now and then, so that it costs nearly nothing.
    if (missed >= 2 && missed % 20 !== 0) return null;
    let plan: PartChange | null = null;
    try {
      const view = this.viewOf(pageId);
      plan = view && partChange(pageId, view, next, (block) => {
        const words = canonical(contentOf(block));
        return { words, hash: fingerprint(words) };
      });
    } catch {
      // Reading the page whole decides, and says what is wrong when something is.
    }
    if (plan) this.misses.delete(pageId);
    else this.views.delete(pageId);
    return plan;
  }

  private rowsOf(pageId: string): (PartRow & { position: number })[] {
    return this.db
      .prepare(`SELECT id, parent_id, position, kind, hash FROM page_blocks WHERE page_id = ? ORDER BY position`)
      .all(pageId) as (PartRow & { position: number })[];
  }

  private viewOf(pageId: string): PartView | null {
    const rows = this.rowsOf(pageId);
    if (rows.some((row, index) => row.position !== index)) return null;
    const had = this.views.get(pageId);
    if (had && sameRows(had.rows, rows)) return had;
    return partView(rows, this.blocks(pageId), this.markdown(pageId));
  }

  /**
   * Store a planned change and record it as a version, as `save` does for a whole page. Runs inside a transaction. It
   * throws when the stored rows are then not the planned ones, so that nothing of it stays.
   */
  savePart(pageId: string, plan: PartChange, name: string, by: string, now = Date.now()): void {
    const group = this.groupOf(pageId);
    this.blocksChange(pageId);
    this.db.prepare(`DELETE FROM page_blocks WHERE page_id = ? AND position >= ? AND position < ?`).run(pageId, plan.at, plan.at + plan.remove);
    const moved = plan.add.length - plan.remove;
    if (moved !== 0) this.db.prepare(`UPDATE page_blocks SET position = position + ? WHERE page_id = ? AND position >= ?`).run(moved, pageId, plan.at + plan.remove);
    const insert = this.db.prepare(`INSERT INTO page_blocks (id, page_id, parent_id, position, kind, hash) VALUES (?, ?, ?, ?, ?, ?)`);
    plan.add.forEach(({ row, words }, index) => {
      this.keep(group, words);
      insert.run(row.id, pageId, row.parent_id, plan.at + index, row.kind, row.hash);
    });
    const rows = this.rowsOf(pageId);
    if (!sameRows(plan.rows, rows) || rows.some((row, index) => row.position !== index)) throw new Error("A change of one passage did not store what it planned.");
    this.record(pageId, this.currentList(pageId), name, by, now);
    // Both are used only for as long as the page's rows are these, so a change that is undone leaves nothing wrong.
    this.keepMarkdown(pageId, blocksKey(rows.map((row) => `${row.parent_id ?? ""}:${row.hash}`)), plan.markdown);
    this.views.delete(pageId);
    if (!plan.view) return;
    this.views.set(pageId, plan.view);
    let characters = 0;
    for (const [id, view] of [...this.views].reverse()) {
      characters += view.markdown.length;
      if (id !== pageId && characters > PART_CHARACTERS) this.views.delete(id);
    }
    if (this.views.size > PART_PAGES) this.views.delete(this.views.keys().next().value!);
  }

  /** Record a change of name, which is a version of its own, as a version holds the name. */
  renamed(pageId: string, name: string, by: string | null, now = Date.now()): void {
    if (!this.has(pageId)) return;
    this.record(pageId, this.currentList(pageId), name, by, now);
  }

  /** Make a page's first version, with its emoji, which the first version holds. */
  create(pageId: string, blocks: PageBlock[], name: string, by: string | null, emoji: string | null, now = Date.now()): void {
    this.db.prepare(`INSERT INTO pages (id, emoji, version) VALUES (?, ?, 0)`).run(pageId, emoji);
    this.save(pageId, blocks, name, by, now);
  }

  /** Set or remove a page's emoji. A version holds the emoji, so this is a version of its own. */
  setEmoji(pageId: string, emoji: string | null, name: string, by: string | null, now = Date.now()): void {
    this.db.prepare(`UPDATE pages SET emoji = ? WHERE id = ?`).run(emoji, pageId);
    this.record(pageId, this.currentList(pageId), name, by, now);
  }

  // ---- Pages inside pages --------------------------------------------------------------------------

  /** The page a page sits inside, or null at the top level. */
  parentOf(pageId: string): string | null {
    const row = this.db.prepare(`SELECT parent_id FROM page_parents WHERE page_id = ?`).get(pageId) as { parent_id: string } | undefined;
    return row?.parent_id ?? null;
  }

  /** The pages that sit straight inside a page. Those in the Deleted list are left out unless `withDeleted` asks for them. */
  childrenOf(pageId: string, withDeleted = false): string[] {
    const live = withDeleted ? "" : "AND page_id NOT IN (SELECT page_id FROM page_deleted)";
    return (this.db.prepare(`SELECT page_id FROM page_parents WHERE parent_id = ? ${live}`).all(pageId) as { page_id: string }[]).map((row) => row.page_id);
  }

  /**
   * Every live artifact of a workspace and the artifact it sits inside.
   * A sheet has no emoji and uses its revision as its version. A design system has neither.
   */
  placesIn(groupId: string): Map<string, { emoji: string | null; parentId: string | null; version: number }> {
    const rows = this.db
      .prepare(
        `SELECT i.id, p.emoji, IFNULL(p.version, i.revision) AS version, pp.parent_id FROM workspace_items i LEFT JOIN pages p ON p.id = i.id
         LEFT JOIN page_parents pp ON pp.page_id = i.id
         WHERE i.group_id = ? AND (p.id IS NOT NULL OR i.kind IN ('design_system', 'sheet', 'whiteboard')) AND i.id NOT IN (SELECT page_id FROM page_deleted)`,
      )
      .all(groupId) as { id: string; emoji: string | null; version: number; parent_id: string | null }[];
    return new Map(rows.map((row) => [row.id, { emoji: row.emoji, parentId: row.parent_id, version: row.version }]));
  }

  /**
   * Put a page inside another, or at the top level with null, at `position` in `artifact_order` among the pages beside
   * it, or after them when no position is given. A page already there keeps its place unless a position is given.
   * Neither parent gets a version or counts as changed.
   */
  place(pageId: string, parentId: string | null, by: string | null = null, now = Date.now(), position?: number): void {
    const before = this.parentOf(pageId);
    if (before === parentId) {
      if (position !== undefined) this.setPosition(pageId, position);
      return;
    }
    if (parentId !== null && this.tooDeep(pageId, parentId)) throw new CatervasError(400, `Artifacts can sit at most ${MOST_DEEP} deep inside each other. Put this one higher up.`);
    // Who put it where it now is, so that a page someone else filed inside another marks that other one as changed.
    this.db
      .prepare(
        `INSERT INTO page_filed (page_id, parent_id, filed_by, filed_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(page_id) DO UPDATE SET parent_id = excluded.parent_id, filed_by = excluded.filed_by, filed_at = excluded.filed_at`,
      )
      .run(pageId, parentId, by, now);
    if (parentId === null) this.db.prepare(`DELETE FROM page_parents WHERE page_id = ?`).run(pageId);
    else {
      this.db
        .prepare(`INSERT INTO page_parents (page_id, parent_id) VALUES (?, ?) ON CONFLICT(page_id) DO UPDATE SET parent_id = excluded.parent_id`)
        .run(pageId, parentId);
    }
    this.setPosition(pageId, position ?? this.endOf(pageId, parentId));
  }

  /** Whether a page and what sits inside it would be too deep inside `parentId`. Each path holds all the names above it. */
  private tooDeep(pageId: string, parentId: string): boolean {
    const walk = (from: string, to: string, id: string) =>
      (
        this.db
          .prepare(
            `WITH RECURSIVE way(id, deep) AS (SELECT ?, 1 UNION SELECT p.${to}, deep + 1 FROM page_parents p JOIN way ON p.${from} = way.id WHERE deep <= ${MOST_DEEP})
             SELECT MAX(deep) AS deep FROM way`,
          )
          .get(id) as { deep: number }
      ).deep;
    return walk("page_id", "parent_id", parentId) + walk("parent_id", "page_id", pageId) > MOST_DEEP;
  }

  /** Put a page after the pages beside it, where it sits now: what a new page does. */
  placeAtEnd(pageId: string): void {
    this.setPosition(pageId, this.endOf(pageId, this.parentOf(pageId)));
  }

  /** A page's place in `artifact_order`, or null when it has none. */
  positionOf(pageId: string): number | null {
    return (this.db.prepare(`SELECT position FROM artifact_order WHERE id = ?`).get(pageId) as { position: number } | undefined)?.position ?? null;
  }

  /** When an artifact was pinned, or null when it is not pinned. */
  pinnedAt(id: string): number | null {
    return (this.db.prepare(`SELECT pinned_at FROM artifact_pins WHERE id = ?`).get(id) as { pinned_at: number } | undefined)?.pinned_at ?? null;
  }

  /** The pinned artifacts of a workspace, each with when it was pinned. */
  pinsIn(groupId: string): Map<string, number> {
    const rows = this.db
      .prepare(`SELECT p.id, p.pinned_at FROM artifact_pins p JOIN workspace_items i ON i.id = p.id WHERE i.group_id = ?`)
      .all(groupId) as { id: string; pinned_at: number }[];
    return new Map(rows.map((row) => [row.id, row.pinned_at]));
  }

  /**
   * Pin an artifact, or take its pin away. Pins show in the order they were made, so each new one gets a later time
   * than every other pin of its workspace, also within one millisecond. One pinned already keeps its place.
   */
  setPinned(id: string, groupId: string, on: boolean, now = Date.now()): void {
    if (!on) {
      this.db.prepare(`DELETE FROM artifact_pins WHERE id = ?`).run(id);
      return;
    }
    const at = Math.max(now, ...[...this.pinsIn(groupId).values()].map((each) => each + 1));
    this.db.prepare(`INSERT OR IGNORE INTO artifact_pins (id, pinned_at) VALUES (?, ?)`).run(id, at);
  }

  private setPosition(pageId: string, position: number): void {
    this.db
      .prepare(`INSERT INTO artifact_order (id, position) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET position = excluded.position`)
      .run(pageId, position);
  }

  /**
   * Give each design system with no place in `artifact_order` one after the artifacts beside it, in the order of its
   * workspace's library, as a design system made before 19 December 2026 has none. Runs at every start, after the
   * changeover of pages that standing alone may still run, so that it never takes a place a page gets there. Gives how
   * many got a place.
   */
  placeDesignSystems(): number {
    const waiting = this.db
      .prepare(
        `SELECT i.id FROM workspace_items i JOIN design_systems d ON d.id = i.id
         WHERE i.kind = 'design_system' AND i.id NOT IN (SELECT id FROM artifact_order) ORDER BY i.group_id, d.position, d.created_at, d.id`,
      )
      .all() as { id: string }[];
    if (waiting.length === 0) return 0;
    this.db.transaction(() => {
      for (const { id } of waiting) this.placeAtEnd(id);
    });
    return waiting.length;
  }

  /** A place after every artifact beside one inside `parentId`, or at the top level of its workspace with null. */
  private endOf(pageId: string, parentId: string | null): number {
    const row = (
      parentId === null
        ? this.db
            .prepare(
              `SELECT MAX(o.position) AS at FROM artifact_order o JOIN workspace_items i ON i.id = o.id
               WHERE i.group_id = ? AND i.kind IN ('page', 'design_system', 'sheet', 'whiteboard') AND o.id <> ? AND o.id NOT IN (SELECT page_id FROM page_parents)`,
            )
            .get(this.groupOf(pageId), pageId)
        : this.db
            .prepare(`SELECT MAX(o.position) AS at FROM artifact_order o JOIN page_parents pp ON pp.page_id = o.id WHERE pp.parent_id = ? AND o.id <> ?`)
            .get(parentId, pageId)
    ) as { at: number | null };
    return row.at === null ? 0 : Math.floor(row.at) + 1;
  }

  /**
   * Where each page of a workspace sits among the pages beside it, from `artifact_order`. A page missing here has no
   * known place, and comes after the others, by name.
   */
  ordersIn(groupId: string): Map<string, number> {
    const rows = this.db
      .prepare(`SELECT o.id, o.position FROM artifact_order o JOIN workspace_items i ON i.id = o.id WHERE i.group_id = ?`)
      .all(groupId) as { id: string; position: number }[];
    return new Map(rows.map((row) => [row.id, row.position]));
  }

  /**
   * Put a page just before another page beside it, or after the last of them with null. `siblings` is every page
   * beside it in the order shown. The page gets a place between its new neighbours, and no other page moves, so that
   * a deleted page keeps a place that still means something when it comes back. Only when no such place is left, or
   * a page beside it has none, are they all given places again, in the order shown.
   */
  reorder(pageId: string, before: string | null, siblings: string[]): void {
    const rest = siblings.filter((id) => id !== pageId);
    let at = before === null ? rest.length : rest.indexOf(before);
    if (at < 0) at = rest.length;
    const places = rest.map((id) => this.positionOf(id));
    const previous = at > 0 ? places[at - 1]! : null;
    const next = at < rest.length ? places[at]! : null;
    let position: number | null = null;
    if (places.every((place) => place !== null)) {
      if (previous !== null && next !== null) position = (previous + next) / 2;
      else if (previous !== null) position = Math.floor(previous) + 1;
      else if (next !== null) position = Math.ceil(next) - 1;
      else position = 0;
      if ((previous !== null && !(position > previous)) || (next !== null && !(position < next))) position = null;
    }
    if (position !== null) {
      this.setPosition(pageId, position);
      return;
    }
    const order = [...rest];
    order.splice(at, 0, pageId);
    order.forEach((id, index) => this.setPosition(id, index));
  }

  // ---- Versions ------------------------------------------------------------------------------------

  versions(pageId: string): VersionInfo[] {
    return (
      this.db
        .prepare(
          `SELECT v.number, v.made_by, v.made_at, v.name, v.emoji, p.person_id, p.name AS person_name FROM page_versions v
           LEFT JOIN page_version_people p ON p.page_id = v.page_id AND p.number = v.number WHERE v.page_id = ? ORDER BY v.number DESC`,
        )
        .all(pageId) as VersionRow[]
    ).map(versionOf);
  }

  /** A version's blocks, as they were, with new ids. */
  versionBlocks(pageId: string, number: number): PageBlock[] | null {
    const list = this.listOf(pageId, number);
    if (list === null) return null;
    const contents = this.contents(this.groupOf(pageId), [...new Set(list.map((entry) => entry.slice(entry.indexOf(":") + 1)))]);
    return blocksOfList(list, (hash) => contents.get(hash));
  }

  /**
   * Every version of a page with its Markdown, the oldest first, for work on the whole history. A version's Markdown is
   * that of its blocks standing alone, and null when the version cannot be read. Each version is read once: its list
   * is the one before it with its change, and a passage that did not change is not written again.
   *
   * All that the versions hold is read from the database now, and turned into Markdown one version at a time. So the
   * caller can let other work run between two versions: what that work changes or removes is not in what this gives.
   */
  history(pageId: string): Generator<VersionInfo & { markdown: string | null }> {
    const group = this.groupOf(pageId);
    const infos = new Map(this.versions(pageId).map((info) => [info.number, info]));
    const read = this.db.prepare(`SELECT data FROM page_objects WHERE group_id = ? AND hash = ?`);
    const packed = new Map<string, Buffer | null>();
    const versions = this.changesOf(pageId).map(({ number, change }) => {
      for (const entry of change === null ? [] : Array.isArray(change) ? change : change.add) {
        const hash = hashOf(entry);
        if (!packed.has(hash)) packed.set(hash, (read.get(group, hash) as { data: Buffer } | undefined)?.data ?? null);
      }
      return { info: infos.get(number)!, change };
    });
    const nameOf = this.namesIn(group);
    const contentOf = (hash: string) => {
      const data = packed.get(hash);
      return data ? (JSON.parse(unpack(data)) as Record<string, unknown>) : undefined;
    };
    const passages = new Map<string, string | null>();
    const passage = (entries: Entry[], apart: boolean): string | null => {
      const key = `${apart ? "apart" : "beside"} ${entries.join(" ")}`;
      let text = passages.get(key);
      if (text === undefined) passages.set(key, (text = passageOf(standAlone(blocksOfList(entries, contentOf), nameOf), apart)));
      return text;
    };
    const markdownOf = (list: Entry[]): string => {
      const out: string[] = [];
      // The blocks side by side that cannot be written apart from each other, such as the items of a list.
      let beside: Entry[] = [];
      const writeBeside = () => {
        const text = beside.length > 0 ? passage(beside, false) : null;
        if (text !== null) out.push(text);
        beside = [];
      };
      for (let from = 0; from < list.length; ) {
        // A block at the top of the page, with those inside it.
        let to = from + 1;
        while (to < list.length && !list[to]!.startsWith("0:")) to++;
        const entries = list.slice(from, to);
        const text = passage(entries, true);
        if (text === null) beside.push(...entries);
        else {
          writeBeside();
          out.push(text);
        }
        from = to;
      }
      writeBeside();
      return joinPassages(out);
    };
    return (function* () {
      let list: Entry[] | null = null;
      for (const { info, change } of versions) {
        // Without a version that cannot be read, those after it are not known either, until the next whole list.
        if (change === null) list = null;
        else if (Array.isArray(change)) list = change;
        else if (list !== null) list = withChange(list, change);
        let markdown: string | null = null;
        try {
          if (list !== null) markdown = markdownOf(list);
        } catch {
          // The content of one of its blocks cannot be read.
        }
        yield { ...info, markdown };
      }
    })();
  }

  /** What each version of a page keeps, the oldest first: its whole list, or its change to the list before. Null when it cannot be read. */
  private changesOf(pageId: string): { number: number; change: Entry[] | Change | null }[] {
    const rows = this.db.prepare(`SELECT number, whole, list FROM page_versions WHERE page_id = ? ORDER BY number`).all(pageId) as { number: number; whole: number; list: Buffer }[];
    return rows.map(({ number, whole, list }) => {
      try {
        const change = JSON.parse(unpack(list)) as Entry[] | Change;
        const entries = whole === 1 ? change : (change as Change).add;
        return { number, change: Array.isArray(entries) && entries.every((entry) => typeof entry === "string") ? change : null };
      } catch {
        return { number, change: null };
      }
    });
  }

  /** How many bytes are stored for a page: its blocks, the content only it uses, and its versions. */
  storedBytes(pageId: string): number {
    const blocks = this.db
      .prepare(`SELECT SUM(LENGTH(id) + LENGTH(page_id) + IFNULL(LENGTH(parent_id), 0) + LENGTH(kind) + LENGTH(hash) + 8) AS bytes FROM page_blocks WHERE page_id = ?`)
      .get(pageId) as { bytes: number | null };
    const versions = this.db
      .prepare(`SELECT SUM(LENGTH(list) + LENGTH(name) + IFNULL(LENGTH(made_by), 0) + IFNULL(LENGTH(emoji), 0) + 24) AS bytes FROM page_versions WHERE page_id = ?`)
      .get(pageId) as { bytes: number | null };
    const hashes = new Set<string>();
    for (const version of this.versions(pageId)) for (const entry of this.listOf(pageId, version.number) ?? []) hashes.add(entry.slice(entry.indexOf(":") + 1));
    const group = this.groupOf(pageId);
    let objects = 0;
    const read = this.db.prepare(`SELECT LENGTH(data) + LENGTH(hash) AS bytes FROM page_objects WHERE group_id = ? AND hash = ?`);
    for (const hash of hashes) objects += (read.get(group, hash) as { bytes: number } | undefined)?.bytes ?? 0;
    return (blocks.bytes ?? 0) + (versions.bytes ?? 0) + objects;
  }

  /**
   * Remove the stored content of a workspace's blocks that no page and no version still uses, after a
   * page was removed for good.
   *
   * A version's list is made only of what the stored texts of its page's versions say. So every word of each of these
   * texts, between its quote marks and colons, counts as in use, whatever its place in the text means. This can find
   * more in use than the lists hold, and never less, and it reads each version once. A version that cannot be read
   * stops this before anything is removed.
   */
  sweep(groupId: string): number {
    const used = new Set<string>();
    for (const row of this.db.prepare(`SELECT b.hash FROM page_blocks b JOIN workspace_items i ON i.id = b.page_id WHERE i.group_id = ?`).all(groupId) as { hash: string }[]) {
      used.add(row.hash);
    }
    const pages = this.db
      .prepare(`SELECT DISTINCT v.page_id AS id FROM page_versions v JOIN workspace_items i ON i.id = v.page_id WHERE i.group_id = ?`)
      .all(groupId) as { id: string }[];
    for (const doc of pages) {
      const versions = this.db.prepare(`SELECT number, whole, list FROM page_versions WHERE page_id = ?`).all(doc.id) as { number: number; whole: number; list: Buffer }[];
      for (const { number, whole, list } of versions) {
        const text = unpack(list);
        const kept = JSON.parse(text) as Entry[] | { add: Entry[] };
        if (!Array.isArray(whole === 1 ? kept : (kept as { add: Entry[] }).add)) throw new Error(`Version ${number} of the page ${doc.id} cannot be read.`);
        for (const word of text.match(/[^":]+/g) ?? []) used.add(word);
      }
    }
    const all = this.db.prepare(`SELECT hash FROM page_objects WHERE group_id = ?`).all(groupId) as { hash: string }[];
    const remove = this.db.prepare(`DELETE FROM page_objects WHERE group_id = ? AND hash = ?`);
    let removed = 0;
    for (const { hash } of all) {
      if (!used.has(hash)) {
        remove.run(groupId, hash);
        removed += 1;
      }
    }
    return removed;
  }

  // ---- The Deleted list (stage 4) ------------------------------------------------------------------

  /** Whether a page is in the Deleted list, by itself or with the page it was inside. */
  isDeleted(pageId: string): boolean {
    return this.db.prepare(`SELECT 1 FROM page_deleted WHERE page_id = ?`).get(pageId) !== undefined;
  }

  /** A deleted page's row: the page it went with (itself when it was the one deleted), who and when, and where it sat. */
  deletedRow(pageId: string): DeletedRow | null {
    const row = this.db
      .prepare(`SELECT page_id, root_id, deleted_at, deleted_by, parent_id, after_block FROM page_deleted WHERE page_id = ?`)
      .get(pageId) as DeletedRowData | undefined;
    return row ? toDeleted(row) : null;
  }

  /** Every row of a workspace's Deleted list, the pages deleted and those that went with them. */
  deletedIn(groupId: string): DeletedRow[] {
    return (
      this.db
        .prepare(
          `SELECT d.page_id, d.root_id, d.deleted_at, d.deleted_by, d.parent_id, d.after_block FROM page_deleted d
           JOIN workspace_items i ON i.id = d.page_id WHERE i.group_id = ? ORDER BY d.deleted_at DESC`,
        )
        .all(groupId) as DeletedRowData[]
    ).map(toDeleted);
  }

  /**
   * Put a page in the Deleted list, with the pages inside it (`within`, which the caller found). Nothing of them is
   * removed: their rows, versions and blocks stay. The deleted page's line leaves the page it sat in, and where it
   * sat is kept, so that bringing it back puts it there again.
   */
  softDelete(rootId: string, within: string[], by: string | null, now = Date.now()): void {
    const parentId = this.parentOf(rootId);
    // Where it sat among the pages beside it, as "pos:" and its place in `artifact_order`. Rows kept before
    // 18 December 2026 hold the block its line followed in its parent's text instead.
    const position = this.positionOf(rootId);
    if (parentId !== null) this.db.prepare(`DELETE FROM page_parents WHERE page_id = ?`).run(rootId);
    const insert = this.db.prepare(
      `INSERT OR REPLACE INTO page_deleted (page_id, root_id, deleted_at, deleted_by, parent_id, after_block) VALUES (?, ?, ?, ?, ?, ?)`,
    );
    insert.run(rootId, rootId, now, by, parentId, position === null ? null : `pos:${position}`);
    for (const id of within) insert.run(id, rootId, now, by, this.parentOf(id), null);
  }

  /**
   * Take a page out of the Deleted list, with the pages inside it that went with it. The page deleted goes back to
   * the page it sat in, where its line was, when that page is still there and not deleted; otherwise to the top
   * level. A page that went with another and is brought back by itself goes to the top level. Gives the pages
   * brought back, the first being the one asked for, and where it went.
   */
  undelete(pageId: string, by: string | null, now = Date.now()): { pages: string[]; parentId: string | null } {
    const row = this.deletedRow(pageId);
    if (!row) return { pages: [], parentId: this.parentOf(pageId) };
    const group = new Set(this.db.prepare(`SELECT page_id FROM page_deleted WHERE root_id = ?`).all(row.rootId).map((each) => (each as { page_id: string }).page_id));
    // The page and those inside it, among the ones that went with the same deleted page.
    const pages = [pageId];
    for (let at = 0; at < pages.length; at++) {
      for (const child of this.childrenOf(pages[at]!, true)) if (group.has(child) && !pages.includes(child)) pages.push(child);
    }
    const remove = this.db.prepare(`DELETE FROM page_deleted WHERE page_id = ?`);
    for (const id of pages) remove.run(id);
    // What stays of the same deleted page is now held by the one asked for no longer.
    let parentId: string | null = null;
    if (row.rootId === pageId && row.parentId !== null) {
      const parent = this.db.prepare(`SELECT 1 FROM workspace_items WHERE id = ?`).get(row.parentId);
      if (parent && !this.isDeleted(row.parentId) && !this.tooDeep(pageId, row.parentId)) parentId = row.parentId;
    }
    if (row.rootId !== pageId) this.db.prepare(`DELETE FROM page_parents WHERE page_id = ?`).run(pageId);
    // Back where it sat, when it goes back beside the same pages: by the place kept when it was deleted, or the one
    // the changeover of 18 December 2026 gave a page deleted before it. Anywhere else, or when its place is not known,
    // after the pages beside it.
    const kept = /^pos:(-?[\d.e+-]+)$/.exec(row.afterBlock ?? "");
    const back = row.rootId === pageId && parentId === row.parentId ? (kept ? Number(kept[1]) : this.positionOf(pageId)) : null;
    if (parentId !== null) this.place(pageId, parentId, by, now, back ?? undefined);
    else this.setPosition(pageId, back ?? this.endOf(pageId, null));
    return { pages, parentId };
  }

  // ---- What changed since a person last looked (stage 4) ---------------------------------------------

  /** Record that a person has seen a page as it is now: its version, and the pages inside it. The owner is "". */
  markSeen(pageId: string, viewer: string, now = Date.now()): void {
    const version = this.info(pageId)?.version ?? 0;
    this.db
      .prepare(
        `INSERT INTO page_seen (page_id, viewer, version, inside, seen_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(page_id, viewer) DO UPDATE SET version = excluded.version, inside = excluded.inside, seen_at = excluded.seen_at`,
      )
      .run(pageId, viewer, version, JSON.stringify(this.childrenOf(pageId).sort()), now);
  }

  /** When an agent last read each page of a workspace that an agent has read, in one query. */
  agentReadTimesIn(groupId: string): Map<string, number> {
    const rows = this.db
      .prepare(
        `SELECT page_id, MAX(seen_at) AS at FROM page_seen WHERE viewer <> '' AND page_id IN (SELECT id FROM workspace_items WHERE group_id = ?) GROUP BY page_id`,
      )
      .all(groupId) as { page_id: string; at: number }[];
    return new Map(rows.map((row) => [row.page_id, row.at]));
  }

  /** The version of a page a person last saw, 0 when never. */
  seenVersion(pageId: string, viewer: string): number {
    const row = this.db.prepare(`SELECT version FROM page_seen WHERE page_id = ? AND viewer = ?`).get(pageId, viewer) as { version: number } | undefined;
    return row?.version ?? 0;
  }

  /**
   * The pages of a workspace that someone other than `viewer` changed since `viewer` last saw them: a new version of
   * the text, name or emoji, or a page put inside or taken out. `viewer` is "" for the owner, or an agent's name, as
   * versions record who made them. A person's own changes never mark a page. Only pages someone has seen, or that
   * were made after this was built, can be marked; a page with no record of being seen counts from its first version.
   */
  changesFor(groupId: string, viewer: string): Map<string, PageChange> {
    const self = viewer === "" ? null : viewer;
    const others = (by: string | null) => by !== self;
    const seen = new Map(
      (
        this.db
          .prepare(`SELECT s.page_id, s.version, s.inside FROM page_seen s JOIN workspace_items i ON i.id = s.page_id WHERE i.group_id = ? AND s.viewer = ?`)
          .all(groupId, viewer) as { page_id: string; version: number; inside: string }[]
      ).map((row) => [row.page_id, { version: row.version, inside: JSON.parse(row.inside) as string[] }]),
    );
    const pages = this.db
      .prepare(
        `SELECT p.id, p.version FROM pages p JOIN workspace_items i ON i.id = p.id
         WHERE i.group_id = ? AND p.id NOT IN (SELECT page_id FROM page_deleted)`,
      )
      .all(groupId) as { id: string; version: number }[];
    const since = new Map<string, { number: number; by: string | null }[]>();
    for (const row of this.db
      .prepare(
        `SELECT v.page_id, v.number, v.made_by FROM page_versions v JOIN workspace_items i ON i.id = v.page_id
         LEFT JOIN page_seen s ON s.page_id = v.page_id AND s.viewer = ?
         WHERE i.group_id = ? AND v.number > IFNULL(s.version, 0) ORDER BY v.page_id, v.number`,
      )
      .all(viewer, groupId) as { page_id: string; number: number; made_by: string | null }[]) {
      since.set(row.page_id, [...(since.get(row.page_id) ?? []), { number: row.number, by: row.made_by }]);
    }
    const children = new Map<string, string[]>();
    for (const row of this.db
      .prepare(
        `SELECT pp.page_id, pp.parent_id FROM page_parents pp JOIN workspace_items i ON i.id = pp.page_id
         WHERE i.group_id = ? AND pp.page_id NOT IN (SELECT page_id FROM page_deleted)`,
      )
      .all(groupId) as { page_id: string; parent_id: string }[]) {
      children.set(row.parent_id, [...(children.get(row.parent_id) ?? []), row.page_id]);
    }
    const filed = new Map(
      (
        this.db.prepare(`SELECT f.page_id, f.parent_id, f.filed_by FROM page_filed f JOIN workspace_items i ON i.id = f.page_id WHERE i.group_id = ?`).all(groupId) as {
          page_id: string;
          parent_id: string | null;
          filed_by: string | null;
        }[]
      ).map((row) => [row.page_id, row]),
    );
    const deleted = new Map(this.deletedIn(groupId).map((row) => [row.pageId, row]));
    const out = new Map<string, PageChange>();
    for (const page of pages) {
      const saw = seen.get(page.id) ?? { version: 0, inside: [] };
      const versions = (since.get(page.id) ?? []).filter((each) => others(each.by));
      const by = [...new Set(versions.map((each) => each.by))];
      const now = new Set(children.get(page.id) ?? []);
      const before = new Set(saw.inside);
      const moves = new Map<string | null, { added: number; removed: number }>();
      const count = (who: string | null, key: "added" | "removed") => {
        if (!others(who)) return;
        const entry = moves.get(who) ?? { added: 0, removed: 0 };
        entry[key] += 1;
        moves.set(who, entry);
      };
      for (const child of now) {
        if (before.has(child)) continue;
        const row = filed.get(child);
        if (row && row.parent_id === page.id) count(row.filed_by, "added");
      }
      for (const child of before) {
        if (now.has(child)) continue;
        const gone = deleted.get(child);
        if (gone) count(gone.deletedBy, "removed");
        else {
          const row = filed.get(child);
          if (row && row.parent_id !== page.id) count(row.filed_by, "removed");
        }
      }
      if (by.length === 0 && moves.size === 0) continue;
      out.set(page.id, {
        seenVersion: saw.version,
        by,
        versions: versions.length > 0 ? { from: saw.version + 1, to: page.version } : null,
        filed: [...moves].map(([who, entry]) => ({ by: who, ...entry })),
      });
    }
    return out;
  }

  /**
   * The blocks of a page as it is now whose content was not in an earlier version, by their ids: those a person who
   * saw that version has not read.
   */
  blocksChangedSince(pageId: string, number: number): string[] {
    if (number <= 0) return [];
    const list = this.listOf(pageId, number);
    if (list === null) return [];
    const old = new Map<string, number>();
    for (const entry of list) {
      const hash = entry.slice(entry.indexOf(":") + 1);
      old.set(hash, (old.get(hash) ?? 0) + 1);
    }
    const rows = this.db.prepare(`SELECT id, kind, hash FROM page_blocks WHERE page_id = ? ORDER BY position`).all(pageId) as { id: string; kind: string; hash: string }[];
    const out: string[] = [];
    for (const row of rows) {
      const left = old.get(row.hash) ?? 0;
      if (left > 0) old.set(row.hash, left - 1);
      else out.push(row.id.slice(pageId.length + 1));
    }
    return out;
  }

  /**
   * The blocks of an earlier version whose content the page no longer has, by the ids that `blocks` gives them: the
   * version as `versionBlocks` reads it.
   */
  blocksGoneSince(pageId: string, number: number, blocks: PageBlock[]): string[] {
    const list = this.listOf(pageId, number);
    if (list === null) return [];
    const now = new Map<string, number>();
    for (const { hash } of this.db.prepare(`SELECT hash FROM page_blocks WHERE page_id = ?`).all(pageId) as { hash: string }[]) now.set(hash, (now.get(hash) ?? 0) + 1);
    // The blocks come in the order of the list, each before the blocks inside it.
    const ids: string[] = [];
    const walk = (each: PageBlock[]) => {
      for (const block of each) {
        ids.push(block.id!);
        walk(block.children ?? []);
      }
    };
    walk(blocks);
    return ids.filter((_, at) => {
      const hash = hashOf(list[at]!);
      const left = now.get(hash) ?? 0;
      if (left > 0) now.set(hash, left - 1);
      return left === 0;
    });
  }

  /** When the owner last looked at a workspace's Deleted list, 0 when never. */
  deletedSeenAt(groupId: string): number {
    return (this.db.prepare(`SELECT seen_at FROM deleted_seen WHERE group_id = ?`).get(groupId) as { seen_at: number } | undefined)?.seen_at ?? 0;
  }

  markDeletedSeen(groupId: string, now = Date.now()): void {
    this.db
      .prepare(`INSERT INTO deleted_seen (group_id, seen_at) VALUES (?, ?) ON CONFLICT(group_id) DO UPDATE SET seen_at = excluded.seen_at`)
      .run(groupId, now);
  }

  // ---- Restoring a version (stage 4) -----------------------------------------------------------------

  /**
   * Make a new version with an earlier version's text, name and emoji together. `blocks` is that version's text,
   * which `save` makes stand alone. It is always a version of its own, even for the owner.
   */
  restore(pageId: string, blocks: PageBlock[], name: string, emoji: string | null, by: string | null, now = Date.now()): void {
    this.db.prepare(`UPDATE pages SET emoji = ? WHERE id = ?`).run(emoji, pageId);
    this.save(pageId, blocks, name, by, now, true);
  }

  /** One version's record, without its text. */
  version(pageId: string, number: number): VersionInfo | null {
    const row = this.db
      .prepare(
        `SELECT v.number, v.made_by, v.made_at, v.name, v.emoji, p.person_id, p.name AS person_name FROM page_versions v
         LEFT JOIN page_version_people p ON p.page_id = v.page_id AND p.number = v.number WHERE v.page_id = ? AND v.number = ?`,
      )
      .get(pageId, number) as VersionRow | undefined;
    return row ? versionOf(row) : null;
  }

  // ---- Inside ------------------------------------------------------------------------------------

  private groupOf(pageId: string): string {
    const row = this.db.prepare(`SELECT group_id FROM workspace_items WHERE id = ?`).get(pageId) as { group_id: string } | undefined;
    if (!row) throw new Error(`There is no page ${pageId}.`);
    return row.group_id;
  }

  /** Store a block's content once in its workspace, under its fingerprint, and give the fingerprint. */
  private keep(group: string, text: string): string {
    const hash = fingerprint(text);
    this.db.prepare(`INSERT OR IGNORE INTO page_objects (group_id, hash, data) VALUES (?, ?, ?)`).run(group, hash, pack(text));
    return hash;
  }

  private contents(group: string, hashes: string[]): Map<string, Record<string, unknown>> {
    const out = new Map<string, Record<string, unknown>>();
    const read = this.db.prepare(`SELECT data FROM page_objects WHERE group_id = ? AND hash = ?`);
    for (const hash of hashes) {
      const row = read.get(group, hash) as { data: Buffer } | undefined;
      if (row) out.set(hash, JSON.parse(unpack(row.data)) as Record<string, unknown>);
    }
    return out;
  }

  private currentList(pageId: string): Entry[] {
    const rows = this.db
      .prepare(`SELECT id, parent_id, hash FROM page_blocks WHERE page_id = ? ORDER BY position`)
      .all(pageId) as { id: string; parent_id: string | null; hash: string }[];
    const depth = new Map<string, number>();
    return rows.map((row) => {
      const at = row.parent_id === null ? 0 : (depth.get(row.parent_id) ?? 0) + 1;
      depth.set(row.id, at);
      return `${at}:${row.hash}`;
    });
  }

  /** A version's list of blocks: from the nearest whole list at or before it, with each change after applied. */
  private listOf(pageId: string, number: number): Entry[] | null {
    const base = this.db
      .prepare(`SELECT number, list FROM page_versions WHERE page_id = ? AND number <= ? AND whole = 1 ORDER BY number DESC LIMIT 1`)
      .get(pageId, number) as { number: number; list: Buffer } | undefined;
    if (!base) return null;
    let list = JSON.parse(unpack(base.list)) as Entry[];
    const changes = this.db
      .prepare(`SELECT list FROM page_versions WHERE page_id = ? AND number > ? AND number <= ? ORDER BY number`)
      .all(pageId, base.number, number) as { list: Buffer }[];
    for (const change of changes) {
      const step = JSON.parse(unpack(change.list)) as { at: number; remove: number; add: Entry[] };
      list = [...list.slice(0, step.at), ...step.add, ...list.slice(step.at + step.remove)];
    }
    return list;
  }

  /**
   * Record the page as it is now as a version. The owner's save goes into the version the owner began, when
   * that is the newest, was begun by the owner, and was last changed less than SITTING_MS ago; anything else is a
   * new version.
   */
  private record(pageId: string, entries: Entry[], name: string, by: string | null, now: number, fresh = false): void {
    const info = this.info(pageId);
    const emoji = info?.emoji ?? null;
    const latest = this.db
      .prepare(`SELECT number, made_by, touched_at FROM page_versions WHERE page_id = ? ORDER BY number DESC LIMIT 1`)
      .get(pageId) as { number: number; made_by: string | null; touched_at: number } | undefined;
    // A sitting is one person's: a save by someone else, or by an agent, begins a version of its own.
    const sameSitter =
      latest !== undefined &&
      ((this.db.prepare(`SELECT person_id FROM page_version_people WHERE page_id = ? AND number = ?`).get(pageId, latest.number) as { person_id: string } | undefined)
        ?.person_id ?? null) === (this.acting?.id ?? null);
    const gather = !fresh && by === null && latest !== undefined && latest.made_by === null && sameSitter && now - latest.touched_at < SITTING_MS;
    const number = gather ? latest.number : (latest?.number ?? 0) + 1;
    const whole = number % LIST_EVERY === 1;
    const previous = whole ? null : this.listOf(pageId, number - 1);
    const list = whole || previous === null ? pack(JSON.stringify(entries)) : pack(JSON.stringify(delta(previous, entries)));
    if (gather) {
      this.db
        .prepare(`UPDATE page_versions SET list = ?, whole = ?, name = ?, emoji = ?, touched_at = ? WHERE page_id = ? AND number = ?`)
        .run(list, whole || previous === null ? 1 : 0, name, emoji, now, pageId, number);
    } else {
      this.db
        .prepare(
          `INSERT INTO page_versions (page_id, number, made_by, made_at, touched_at, name, emoji, whole, list) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(pageId, number, by, now, now, name, emoji, whole || previous === null ? 1 : 0, list);
    }
    this.db
      .prepare(`INSERT INTO pages (id, emoji, version) VALUES (?, NULL, ?) ON CONFLICT(id) DO UPDATE SET version = excluded.version`)
      .run(pageId, number);
    if (by === null && this.acting) {
      this.db
        .prepare(`INSERT OR REPLACE INTO page_version_people (page_id, number, person_id, name) VALUES (?, ?, ?, ?)`)
        .run(pageId, number, this.acting.id, this.acting.name);
    } else if (!gather) {
      this.db.prepare(`DELETE FROM page_version_people WHERE page_id = ? AND number = ?`).run(pageId, number);
    }
  }

  // ---- Code the editor refuses -----------------------------------------------------------------------

  /**
   * Repair every stored page that holds a run of code the editor refuses (see `editorSafe`), such as code inside bold
   * text, which Catervas wrote from an agent's Markdown before 3 December 2026. Each repaired page gets a version of
   * its own, by Catervas. A person who had seen the page as it was is counted as having seen the repair too, as
   * nothing they read changed. Gives back the names of the pages repaired. `Store` runs it once, at the start after
   * the step of the database's layout that asks for it.
   */
  repairCodeStyles(now = Date.now()): string[] {
    const pages = this.db
      .prepare(`SELECT p.id, i.name FROM pages p JOIN workspace_items i ON i.id = p.id ORDER BY i.name`)
      .all() as { id: string; name: string }[];
    const repaired: string[] = [];
    for (const page of pages) {
      // Each page on its own, so that a page that cannot be repaired leaves the others repaired. The editor still shows
      // it, built from its Markdown.
      try {
        this.db.transaction(() => {
          const blocks = this.blocks(page.id);
          const safe = editorSafe(blocks);
          if (JSON.stringify(safe) === JSON.stringify(blocks)) return;
          const before = this.info(page.id)?.version ?? 0;
          this.save(page.id, safe, page.name, "Catervas", now, true);
          const after = this.info(page.id)?.version ?? before;
          this.db.prepare(`UPDATE page_seen SET version = ? WHERE page_id = ? AND version = ?`).run(after, page.id, before);
          repaired.push(page.name);
        });
      } catch (error) {
        console.error(`Catervas could not repair the page ${page.name} (${page.id}): ${(error as Error).message}`);
      }
    }
    return repaired;
  }

  // ---- The changeover ------------------------------------------------------------------------------

  /**
   * Store every page not yet stored as blocks, as the changeover of 2026-11-18 asks. It runs after the step of
   * the database's layout that renames the kind "document" to "page", so it looks for both, and a page that has
   * a row in `pages` was converted already and is never converted again. The database is copied
   * first, beside itself, when it is a file. Each page is built from the editor's saved blocks when it has
   * them, and from its Markdown otherwise, and becomes Version 1 by whoever last changed it, with no emoji. A
   * page that cannot be converted is kept as plain lines, and is named in what this gives back.
   */
  changeover(file: string | null): { converted: number; asPlainLines: string[]; copy: string | null } {
    const waiting = this.db
      .prepare(
        `SELECT id, name, content, updated_by, updated_at FROM workspace_items
         WHERE kind IN ('page', 'document') AND id NOT IN (SELECT id FROM pages)`,
      )
      .all() as { id: string; name: string; content: string; updated_by: string | null; updated_at: number }[];
    if (waiting.length === 0) return { converted: 0, asPlainLines: [], copy: null };
    let copy: string | null = null;
    if (file !== null && file !== ":memory:" && fs.existsSync(file)) {
      copy = `${file}.before-connected-pages`;
      if (fs.existsSync(copy)) copy = `${file}.before-connected-pages-${Date.now()}`;
      this.db.prepare(`VACUUM INTO ?`).run(copy);
    }
    const asPlainLines: string[] = [];
    this.db.transaction(() => {
      for (const doc of waiting) {
        let blocks: PageBlock[];
        let markdown = "";
        try {
          const content = JSON.parse(doc.content) as { markdown?: unknown; blocks?: unknown };
          markdown = typeof content.markdown === "string" ? content.markdown : "";
          blocks = Array.isArray(content.blocks) && content.blocks.length > 0 ? (content.blocks as PageBlock[]) : markdownToBlocks(markdown);
        } catch {
          // Kept as plain lines, one paragraph each, so that nothing it said is lost.
          const text = markdown !== "" ? markdown : doc.content;
          blocks = text.split("\n").map((line) => ({ id: newBlockId(), type: "paragraph", content: line === "" ? [] : [{ type: "text" as const, text: line, styles: {} }] }));
          asPlainLines.push(`${doc.name} (${doc.id})`);
        }
        this.save(doc.id, blocks, doc.name, doc.updated_by, doc.updated_at);
        // The changeover marks nothing as changed: every page starts as already seen by the owner (stage 4).
        this.markSeen(doc.id, "", doc.updated_at);
        // A page is at the top level, as no page goes in a folder (stage 2), and of the kind "page".
        this.db.prepare(`UPDATE workspace_items SET content = '', kind = 'page', folder_id = NULL WHERE id = ?`).run(doc.id);
      }
    });
    return { converted: waiting.length, asPlainLines, copy };
  }

  // ---- Pages stand alone (18 December 2026) --------------------------------------------------------

  /**
   * Make every page stand alone, once (owner, 18 December 2026). The database is copied first, beside itself, when it
   * is a file and holds pages. Then, all at once:
   * - the order of the pages beside each other, which lived in the blocks of the kind "page" in each parent's text and
   *   in `page_top_order`, is written to `artifact_order` (see `fillOrder`), so that nothing moves, and `page_links`
   *   is emptied, together;
   * - each page's blocks as they are now go through `standAlone`: each link to a page becomes that page's name, and
   *   each block of the kind "page" goes. This makes no version and marks no page as changed, and the versions keep
   *   what they held. Each page is changed on its own.
   * `Store` runs it at the first start after the step of the database's layout that makes `artifact_order`.
   */
  standAloneChangeover(file: string | null): { pages: number; changed: number; copy: string | null } {
    const pages = this.db.prepare(`SELECT p.id, i.group_id FROM pages p JOIN workspace_items i ON i.id = p.id ORDER BY p.id`).all() as { id: string; group_id: string }[];
    if (pages.length === 0) {
      this.db.prepare(`DELETE FROM page_links`).run();
      return { pages: 0, changed: 0, copy: null };
    }
    let copy: string | null = null;
    if (file !== null && file !== ":memory:" && fs.existsSync(file)) {
      copy = `${file}.before-standalone-pages`;
      if (fs.existsSync(copy)) copy = `${file}.before-standalone-pages-${Date.now()}`;
      this.db.prepare(`VACUUM INTO ?`).run(copy);
    }
    // The order first, all at once, as it lives in the blocks that the next part drops.
    this.db.transaction(() => {
      this.fillOrder();
      this.db.prepare(`DELETE FROM page_links`).run();
    });
    // Then each page on its own, so that a page that cannot be changed leaves the others changed. Such a page is still
    // shown, standing alone, as every read of it and its next save make it stand alone.
    let changed = 0;
    const names = new Map<string, NameOf>();
    for (const page of pages) {
      try {
        this.db.transaction(() => {
          const blocks = this.blocks(page.id);
          let nameOf = names.get(page.group_id);
          if (!nameOf) names.set(page.group_id, (nameOf = this.namesIn(page.group_id)));
          const alone = standAlone(blocks, nameOf);
          if (JSON.stringify(alone) === JSON.stringify(blocks)) return;
          this.writeBlocks(page.id, page.group_id, alone);
          changed += 1;
        });
      } catch (error) {
        console.error(`Catervas could not make the page ${page.id} stand alone: ${(error as Error).message}`);
      }
    }
    return { pages: pages.length, changed, copy };
  }

  /**
   * Write to `artifact_order` the order of every page beside the others as it was shown before 18 December 2026: a
   * page inside another by where its block sat in the parent's text, a top-level page by `page_top_order`, and after
   * those, the pages of no known place by name, as the store lists them. Each page gets its place among those beside
   * it, from 0. Pages in the Deleted list get one too: those that went with a deleted page by their blocks, which
   * stayed in its text, and a deleted page by the block its line followed (`after_block`), so that it comes back
   * there. A deleted page whose place is not known gets none, and comes back after the pages beside it.
   */
  private fillOrder(): void {
    // Each page's place by where its block sits in a parent's text, counted as the dashboard counted it: in each
    // parent, the first block of each page, in the order of the blocks, the page store's whole list in one pass.
    const rows = this.db
      .prepare(
        `SELECT b.page_id, b.id, b.hash, i.group_id FROM page_blocks b JOIN workspace_items i ON i.id = b.page_id
         WHERE b.kind = 'page' AND b.parent_id IS NULL ORDER BY b.page_id, b.position`,
      )
      .all() as { page_id: string; id: string; hash: string; group_id: string }[];
    const contents = new Map<string, Map<string, Record<string, unknown>>>();
    for (const group of new Set(rows.map((row) => row.group_id))) {
      contents.set(group, this.contents(group, [...new Set(rows.filter((row) => row.group_id === group).map((row) => row.hash))]));
    }
    const known = new Map<string, number>();
    const blockPlace = new Map<string, number>();
    const counted = new Map<string, number>();
    for (const row of rows) {
      const pageId = (contents.get(row.group_id)?.get(row.hash)?.props as { pageId?: unknown } | undefined)?.pageId;
      if (typeof pageId !== "string" || known.has(pageId)) continue;
      const at = counted.get(row.page_id) ?? 0;
      counted.set(row.page_id, at + 1);
      known.set(pageId, at);
      blockPlace.set(row.id, at);
    }
    const parents = new Map(
      (this.db.prepare(`SELECT page_id, parent_id FROM page_parents`).all() as { page_id: string; parent_id: string }[]).map((row) => [row.page_id, row.parent_id]),
    );
    for (const row of this.db.prepare(`SELECT page_id, position FROM page_top_order`).all() as { page_id: string; position: number }[]) {
      if (!parents.has(row.page_id)) known.set(row.page_id, row.position);
    }
    // A deleted page goes just after the page whose block came last before the block its line followed.
    const deleted = this.db
      .prepare(`SELECT page_id, parent_id, after_block FROM page_deleted WHERE root_id = page_id AND parent_id IS NOT NULL`)
      .all() as { page_id: string; parent_id: string; after_block: string | null }[];
    const unknownDeleted = new Set<string>();
    for (const row of deleted) {
      parents.set(row.page_id, row.parent_id);
      known.delete(row.page_id);
      if (row.after_block === null) {
        unknownDeleted.add(row.page_id);
        continue;
      }
      if (row.after_block === "") {
        known.set(row.page_id, -0.5);
        continue;
      }
      const blocks = this.db
        .prepare(`SELECT id FROM page_blocks WHERE page_id = ? AND parent_id IS NULL ORDER BY position`)
        .all(row.parent_id) as { id: string }[];
      const found = blocks.findIndex((block) => block.id === `${row.parent_id}/${row.after_block}`);
      if (found < 0) {
        unknownDeleted.add(row.page_id);
        continue;
      }
      let last = -1;
      for (const block of blocks.slice(0, found + 1)) last = blockPlace.get(block.id) ?? last;
      known.set(row.page_id, last + 0.5);
    }
    // The pages beside each other, by name as the store lists them, then each by its known place.
    const pages = this.db
      .prepare(`SELECT p.id, i.group_id FROM pages p JOIN workspace_items i ON i.id = p.id ORDER BY i.group_id, i.name COLLATE NOCASE`)
      .all() as { id: string; group_id: string }[];
    const siblings = new Map<string, string[]>();
    for (const page of pages) {
      if (unknownDeleted.has(page.id)) continue;
      const key = `${page.group_id}\n${parents.get(page.id) ?? ""}`;
      siblings.set(key, [...(siblings.get(key) ?? []), page.id]);
    }
    const write = this.db.prepare(`INSERT INTO artifact_order (id, position) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET position = excluded.position`);
    for (const ids of siblings.values()) {
      // The sort is stable, so those of no known place keep the order by name.
      const sorted = [...ids].sort((a, b) => (known.get(a) ?? Number.MAX_SAFE_INTEGER) - (known.get(b) ?? Number.MAX_SAFE_INTEGER));
      sorted.forEach((id, index) => write.run(id, index));
    }
  }
}

interface VersionRow {
  number: number;
  made_by: string | null;
  made_at: number;
  name: string;
  emoji: string | null;
  person_id: string | null;
  person_name: string | null;
}

function versionOf(row: VersionRow): VersionInfo {
  return {
    number: row.number,
    madeBy: row.made_by,
    madeAt: row.made_at,
    name: row.name,
    emoji: row.emoji,
    // Only a version a person made says so, so that a version's record is as it was for everything else.
    ...(row.person_id && { madeByPerson: { id: row.person_id, name: row.person_name ?? "" } }),
  };
}
