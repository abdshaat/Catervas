import { EventEmitter } from "node:events";
import { DEFAULT_OWNER } from "@catervas/core";
import { CatervasError } from "./errors.js";
import { holdsNothing, nearestPassage, searchPages, searchWords, useWhenOf, type KnowledgePage, type PageFound, type SearchablePage } from "./page-search.js";
import { newId } from "./names.js";
import {
  applyChange,
  blankBook,
  bookProblem,
  Design as DesignForm,
  inverseOf,
  describePage,
  DesignError,
  parseBook,
  parseDesign,
  type ChangeResult,
  type Design,
  type DesignChange,
  type TableBook,
} from "@catervas/core";
import { addField, addRecords, addTable, changeField, deleteRecords, readTable, updateRecords, type TableRead } from "./tables.js";
import type { FolderRecord, ItemRecord, Store } from "./store.js";
import type { PageChange, VersionInfo } from "./page-store.js";
import {
  blocksToMarkdown,
  INNER_PAGE_MARK,
  innerPageBlock,
  innerPageLine,
  innerPageOf,
  keepUnchanged,
  mapInline,
  markdownToBlocks,
  type LinkLabel,
  type PageBlock,
  type PageLabel,
} from "./page-markdown.js";

/** What a workspace holds besides its whiteboards and board: pages, spreadsheets, and designs (slides and creatives). */
export type ItemKind = "page" | "spreadsheet" | "design";

/**
 * A page as the dashboard and agents see it: its Markdown and its blocks. Since 2026-11-18 a page is stored as
 * blocks (page-store.ts), and the daemon writes the Markdown from them.
 */
export interface PageContent {
  markdown: string;
  /**
   * The page as the dashboard's editor describes it, which also remembers what
   * Markdown cannot, such as coloured text. When the dashboard saves null, the
   * daemon builds the blocks from the Markdown.
   */
  blocks: unknown[] | null;
}

/** A page, spreadsheet or design as the sidebar lists it. */
export interface WorkspaceItemSummary {
  id: string;
  kind: ItemKind;
  name: string;
  /** The folder it is in, or null at the top of the workspace. A page is never in a folder. */
  folderId: string | null;
  /** For a page: its emoji, or null when it has none. */
  emoji?: string | null;
  /** For a page: the page it sits inside, or null at the top level. */
  parentId?: string | null;
  /** For a page: its name and the names of the pages it sits inside, from the top down, such as "Board/Design". */
  path?: string;
  /** For a page: its place among the pages beside it (inside the same page, or at the top level), from 0. */
  position?: number;
  /** For a page: its current version. */
  version?: number;
  /**
   * For a page, on the dashboard: what someone else changed in it since the owner last opened it. Left out when
   * nothing did (stage 4).
   */
  changed?: PageChange;
  /** When it was made. */
  createdAt: number;
  updatedAt: number;
  /** The agent that changed it last, or null when the owner did. */
  updatedBy: string | null;
  /** The person who saved it last, when a person did and Catervas knew who; `updatedBy` is then null. */
  updatedByPerson?: { id: string; name: string } | null;
  /** For a design: whether it was made as slides or as a creative, which is what Catervas calls it. */
  madeAs?: "slides" | "creative";
}

/** A folder of a workspace, for sorting its spreadsheets, slides and creatives. Pages do not go in folders. */
export interface FolderSummary {
  id: string;
  name: string;
  /** The folder it sits in, or null at the top of the workspace. */
  parentId: string | null;
  /** Its names from the top down, such as "Research/2026". */
  path: string;
}

/** A page, spreadsheet or design with its content. */
export interface WorkspaceItem extends WorkspaceItemSummary {
  groupId: string;
  revision: number;
  /** For a page in the Deleted list: who deleted it and when, and the page it went with (itself when it was the one deleted). */
  deleted?: { by: string | null; at: number; rootId: string };
  /**
   * A page's Markdown and blocks, a spreadsheet's tables, or a design. A spreadsheet
   * saved in the earlier, cell-by-cell form comes back as it was kept, which
   * the dashboard says it cannot show.
   */
  content: PageContent | TableBook | Design;
}

/** The most a page or spreadsheet may hold, so one save cannot fill the disk. */
const MAX_CONTENT = 8 * 1024 * 1024;

/** What a page has beyond what every item has. */
interface PageFacts {
  emoji: string | null;
  parentId: string | null;
  path: string;
  position: number;
  version: number;
  changed?: PageChange;
}

/** A page in a workspace's Deleted list, as the dashboard lists it (stage 4). */
export interface DeletedPage {
  id: string;
  name: string;
  emoji: string | null;
  /** The page that was deleted, with which this one went; its own id when it is the one deleted. */
  rootId: string;
  /** For the page deleted: the page it sat inside, by id and name, or null at the top level or when that page is gone. */
  wasInside: { id: string; name: string } | null;
  /** For the page deleted: how many pages went with it. */
  pagesInside: number;
  deletedBy: string | null;
  deletedAt: number;
  /** Deleted by someone else since the owner last looked at the Deleted list. */
  isNew: boolean;
}

/** A version of a page as the dashboard and agents read it. */
export interface PageVersion extends VersionInfo {
  content: PageContent;
}

function summary(record: ItemRecord, page?: PageFacts): WorkspaceItemSummary {
  return {
    id: record.id,
    kind: record.kind,
    name: record.name,
    folderId: record.folderId,
    ...(record.kind === "page" && {
      emoji: page?.emoji ?? null,
      parentId: page?.parentId ?? null,
      path: page?.path ?? record.name,
      position: page?.position ?? 0,
      version: page?.version ?? 1,
      ...(page?.changed && { changed: page.changed }),
    }),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    updatedBy: record.updatedBy,
    ...(record.kind === "design" && { madeAs: madeAs(record) }),
  };
}

/**
 * A page's emoji, the page it sits inside, and its path through its parents. The walk up stops at a page it has
 * seen already, so that a damaged chain cannot go round for ever.
 */
function pageFacts(store: Store, record: ItemRecord): PageFacts {
  const parentId = store.pages.parentOf(record.id);
  const names = [record.name];
  const seen = new Set([record.id]);
  for (let at = parentId; at !== null && !seen.has(at); at = store.pages.parentOf(at)) {
    seen.add(at);
    const parent = store.getItem(at);
    if (!parent) break;
    names.unshift(parent.name);
  }
  const position = pagePositions(store, record.groupId).get(record.id) ?? 0;
  const info = store.pages.info(record.id);
  return { emoji: info?.emoji ?? null, parentId, path: names.join("/"), position, version: info?.version ?? 1 };
}

/**
 * Each page's place among the pages beside it, from 0: by where the page store says it sits, and after those, by
 * name. `records` is the workspace's items, sorted by name, when the caller has them already.
 */
function pagePositions(
  store: Store,
  groupId: string,
  records = store.listItems(groupId),
  places = store.pages.placesIn(groupId),
): Map<string, number> {
  const known = store.pages.ordersIn(groupId);
  const pages = records.filter((record) => record.kind === "page");
  const ids = new Set(pages.map((page) => page.id));
  const bySiblings = new Map<string | null, string[]>();
  for (const page of pages) {
    const parent = places.get(page.id)?.parentId ?? null;
    const key = parent !== null && ids.has(parent) ? parent : null;
    bySiblings.set(key, [...(bySiblings.get(key) ?? []), page.id]);
  }
  const out = new Map<string, number>();
  for (const siblings of bySiblings.values()) {
    // The sort is stable, so those of no known place keep the order by name.
    const sorted = [...siblings].sort((a, b) => (known.get(a) ?? Number.MAX_SAFE_INTEGER) - (known.get(b) ?? Number.MAX_SAFE_INTEGER));
    sorted.forEach((id, index) => out.set(id, index));
  }
  return out;
}

/** The pages inside a page, in the order its blocks place them. */
function innerPageOrder(blocks: readonly PageBlock[]): string[] {
  const ids: string[] = [];
  const walk = (list: readonly PageBlock[]) => {
    for (const block of list) {
      const pageId = (block.props as { pageId?: unknown } | undefined)?.pageId;
      if (block.type === "page" && typeof pageId === "string") ids.push(pageId);
      if (Array.isArray(block.children)) walk(block.children as PageBlock[]);
    }
  };
  walk(blocks);
  return ids;
}

function summaryOf(store: Store, record: ItemRecord): WorkspaceItemSummary {
  const person = record.updatedBy === null ? store.workspaces.itemPerson(record.id) : null;
  return { ...summary(record, record.kind === "page" ? pageFacts(store, record) : undefined), updatedByPerson: person };
}

/**
 * What to call each page inside a page in that page's Markdown: its name, unless another page inside the same
 * parent has that name too, or the name cannot sit between double square brackets, when it is called by its id.
 * So what an agent reads is exactly what it can write back.
 */
function innerLabels(store: Store, pageId: string): PageLabel {
  const names = new Map<string, string>();
  for (const child of store.pages.childrenOf(pageId)) {
    const record = store.getItem(child);
    if (record) names.set(child, record.name);
  }
  const counts = new Map<string, number>();
  for (const name of names.values()) counts.set(name, (counts.get(name) ?? 0) + 1);
  return (id) => {
    const name = names.get(id);
    if (name === undefined || counts.get(name) !== 1 || /\]|\n/.test(name) || name !== name.trim() || names.has(name)) return id;
    return name;
  };
}

/** A page as the "Connected" lists name it. */
export interface ConnectedPage {
  id: string;
  name: string;
  emoji: string | null;
  /** Its name and the names of the pages it sits inside, from the top down, such as "Board/Design". */
  path: string;
}

/** What a page is connected to: the page it sits inside, the pages inside it, those it links to and those linking to it. */
export interface PageConnections {
  page: ConnectedPage;
  inside: ConnectedPage | null;
  pagesInside: ConnectedPage[];
  linksTo: ConnectedPage[];
  linkedFrom: ConnectedPage[];
}

/** A page's name that can sit between double square brackets and be read back as the same name. */
const LINKABLE_NAME = /^[^[\]\n\\`*_<>&~|]+$/;

/** How far apart two names are: the fewest letters to add, remove or change to make one the other, ignoring case. */
function distance(a: string, b: string): number {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  let row = Array.from({ length: y.length + 1 }, (_, index) => index);
  for (let i = 1; i <= x.length; i++) {
    const next = [i];
    for (let j = 1; j <= y.length; j++) next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (x[i - 1] === y[j - 1] ? 0 : 1));
    row = next;
  }
  return row[y.length]!;
}

/** The names of up to three pages closest to a name that matched none, nearest first. */
export function closestNames(wanted: string, names: string[]): string[] {
  const lower = wanted.toLowerCase();
  const scored = [...new Set(names)].map((name) => {
    const other = name.toLowerCase();
    const near = other === lower ? -2 : other.includes(lower) || lower.includes(other) ? -1 : distance(name, wanted);
    return { name, near };
  });
  return scored
    .filter((each) => each.near < 0 || each.near <= Math.max(2, Math.floor(wanted.length / 2)))
    .sort((a, b) => a.near - b.near || a.name.localeCompare(b.name))
    .slice(0, 3)
    .map((each) => each.name);
}

function madeAs(record: ItemRecord): "slides" | "creative" {
  try {
    return (JSON.parse(record.content) as Design).as === "creative" ? "creative" : "slides";
  } catch {
    return "slides";
  }
}

/** What a kind of item is called to a person. A design is called by what it was made as. */
export function kindName(record: Pick<ItemRecord, "kind" | "content">): string {
  return record.kind === "design" ? madeAs(record as ItemRecord) : record.kind;
}

function full(record: ItemRecord, store: Store): WorkspaceItem {
  const deleted = record.kind === "page" ? store.pages.deletedRow(record.id) : null;
  return {
    ...summaryOf(store, record),
    groupId: record.groupId,
    revision: record.revision,
    ...(deleted && { deleted: { by: deleted.deletedBy, at: deleted.deletedAt, rootId: deleted.rootId } }),
    content: record.kind === "page" ? pageContent(record, store) : (JSON.parse(record.content) as TableBook | Design),
  };
}

/**
 * The editor does not keep the daemon's note that a block holds a line exactly as it was written, such as raw
 * HTML. A block the owner saved with the same id and the same text as before gets its note back, so that the
 * line is still written back unchanged; one the owner changed is plain text from then on.
 */
function stillKeptLines(before: PageBlock[], after: PageBlock[]): PageBlock[] {
  const raw = new Map<string, string>();
  const collect = (list: PageBlock[]) => {
    for (const block of list) {
      if (block.id && block.raw !== undefined) raw.set(block.id, block.raw);
      collect(block.children ?? []);
    }
  };
  collect(before);
  if (raw.size === 0) return after;
  const textOf = (block: PageBlock) =>
    Array.isArray(block.content) ? block.content.map((run) => (run.type === "text" ? run.text : "")).join("") : typeof block.content === "string" ? block.content : null;
  const restore = (list: PageBlock[]): PageBlock[] =>
    list.map((block) => {
      const kept = block.id ? raw.get(block.id) : undefined;
      const children = block.children ? restore(block.children) : undefined;
      const back = kept !== undefined && block.raw === undefined && block.type === "paragraph" && textOf(block) === kept ? { ...block, raw: kept } : block;
      return children ? { ...back, children } : back;
    });
  return restore(after);
}

/** A page's blocks, and the Markdown written from them. */
function pageContent(record: ItemRecord, store: Store): PageContent {
  const blocks = store.pages.blocks(record.id);
  // An empty page has no blocks, which the editor is told as before, by null.
  return { markdown: blocksToMarkdown(blocks, innerLabels(store, record.id), linkLabels(store, record.groupId)), blocks: blocks.length > 0 ? blocks : null };
}

/**
 * What to write between the double square brackets of each link to a page: the page's name when no other page has
 * it, else its path through its parents when no other page has that, else its id; and the id too for a name that
 * would not read back the same. So the link an agent reads finds the same page when it writes it back. A page that
 * is no longer in the workspace gives null, and its link is written as plain text.
 */
function linkLabels(store: Store, groupId: string): LinkLabel {
  const records = store.listItems(groupId).filter((record) => record.kind === "page");
  const places = store.pages.placesIn(groupId);
  const byId = new Map(records.map((record) => [record.id, record]));
  const nameCount = new Map<string, number>();
  for (const record of records) nameCount.set(record.name, (nameCount.get(record.name) ?? 0) + 1);
  const pathOf = (id: string): string[] => {
    const parts: string[] = [];
    const seen = new Set<string>();
    for (let at: string | null = id; at !== null && !seen.has(at) && byId.has(at); at = places.get(at)?.parentId ?? null) {
      seen.add(at);
      parts.unshift(byId.get(at)!.name);
    }
    return parts;
  };
  let pathCount: Map<string, number> | null = null;
  const fits = (text: string) => LINKABLE_NAME.test(text) && text === text.trim() && store.getItem(text) === undefined;
  return (pageId) => {
    const record = byId.get(pageId);
    if (!record) return null;
    if (nameCount.get(record.name) === 1 && fits(record.name)) return record.name;
    pathCount ??= (() => {
      const counts = new Map<string, number>();
      for (const each of records) {
        const path = pathOf(each.id).join("/");
        counts.set(path, (counts.get(path) ?? 0) + 1);
      }
      return counts;
    })();
    const parts = pathOf(pageId);
    const path = parts.join("/");
    if (parts.length > 1 && parts.every((part) => fits(part) && !part.includes("/")) && pathCount.get(path) === 1 && !nameCount.has(path)) return path;
    return pageId;
  };
}

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/**
 * A page's emoji: exactly one emoji, such as 📘, a flag such as 🇳🇴, or a keycap such as 1️⃣. Empty or null
 * removes it. Anything else is refused.
 */
export function cleanEmoji(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") throw new CatervasError(400, "A page's emoji is given as text, such as 📘.");
  const trimmed = value.trim();
  if (trimmed === "") return null;
  const graphemes = [...segmenter.segment(trimmed)];
  const one = graphemes.length === 1 ? graphemes[0]!.segment : null;
  const isEmoji =
    one !== null && (/\p{Extended_Pictographic}/u.test(one) || /^\p{Regional_Indicator}{2}$/u.test(one) || /^[0-9#*]\uFE0F?\u20E3$/u.test(one));
  if (!isEmoji) {
    throw new CatervasError(
      400,
      graphemes.length > 1
        ? `"${trimmed}" is more than one thing. A page has exactly one emoji, such as 📘; give one, or nothing to remove it.`
        : `"${trimmed}" is not an emoji. A page has exactly one emoji, such as 📘; give one, or nothing to remove it.`,
    );
  }
  return one;
}

function cleanName(name: string): string {
  const trimmed = name.trim();
  if (trimmed === "") throw new CatervasError(400, "Give it a name.");
  if (trimmed.length > 200) throw new CatervasError(400, "That name is too long; keep it under 200 characters.");
  return trimmed;
}

/** Said when a page is to be put in a folder. */
const PAGES_NOT_IN_FOLDERS = "Pages do not go in folders. A page is at the top level of the workspace or inside another page.";

/** How deep folders may sit inside each other, so a path stays readable. */
const MAX_DEPTH = 8;

function cleanFolderName(name: string): string {
  const trimmed = name.trim();
  if (trimmed === "") throw new CatervasError(400, "A folder needs a name.");
  if (trimmed.length > 120) throw new CatervasError(400, "That name is too long; keep a folder's name under 120 characters.");
  // A path such as "Research/2026" names folders inside each other, so a name cannot hold the mark between them.
  if (trimmed.includes("/")) throw new CatervasError(400, 'A folder\'s name cannot contain "/".');
  return trimmed;
}

function encode(content: PageContent | TableBook | Design): string {
  const text = JSON.stringify(content);
  if (text.length > MAX_CONTENT) {
    throw new CatervasError(413, "That is too large to save; a page or spreadsheet may hold up to 8 MB.");
  }
  return text;
}

function stale(record: ItemRecord): CatervasError {
  return Object.assign(
    new CatervasError(
      409,
      `"${record.name}" was changed by ${record.updatedBy ?? "the owner"} since you read it. Read it again and make the change on what it says now.`,
    ),
    { revision: record.revision },
  );
}

/**
 * The pages, spreadsheets and designs of every workspace. Each belongs to one
 * workspace; whoever asks for one has already been checked to be allowed into
 * that workspace, by the dashboard's secret or by the agent's own.
 */
export class WorkspaceItems extends EventEmitter<{
  /** An item's content changed. */
  item: [item: WorkspaceItem];
  /** An item was made, renamed or deleted in this workspace. */
  list: [groupId: string];
}> {
  constructor(
    private readonly store: Store,
    /** Whether a workspace keeps a picture with this id. A design's pictures must be ones it keeps. */
    private readonly hasPicture: (groupId: string, fileId: string) => boolean = () => true,
  ) {
    super();
  }

  /**
   * The items of a workspace, each page with what someone other than `viewer` changed in it since `viewer` last saw it:
   * "" is the owner, as the dashboard shows it; an agent's name for that agent.
   */
  /** One item's entry in the sidebar, as `summaries` gives it, or null when it is gone. */
  summaryOne(id: string): WorkspaceItemSummary | null {
    const record = this.store.getItem(id);
    if (!record) return null;
    return this.summaries(record.groupId).find((each) => each.id === id) ?? null;
  }

  summaries(groupId: string, viewer = ""): WorkspaceItemSummary[] {
    const records = this.store.listItems(groupId);
    const tree = this.pageTree(groupId, records);
    const changes = this.store.pages.changesFor(groupId, viewer);
    return records.map((record) => {
      const facts = tree.facts(record.id);
      const changed = changes.get(record.id);
      return summary(record, facts && changed ? { ...facts, changed } : facts);
    });
  }

  /**
   * The pages of a workspace as a tree: for each page its emoji, the page it sits inside and its path. Worked out
   * once for the whole workspace, with a guard against a chain that goes round.
   */
  private pageTree(groupId: string, records = this.store.listItems(groupId)) {
    const places = this.store.pages.placesIn(groupId);
    const names = new Map(records.filter((record) => record.kind === "page").map((record) => [record.id, record.name]));
    const paths = new Map<string, string>();
    const pathOf = (id: string): string => {
      const known = paths.get(id);
      if (known !== undefined) return known;
      const parts: string[] = [];
      const seen = new Set<string>();
      for (let at: string | null = id; at !== null && !seen.has(at) && names.has(at); at = places.get(at)?.parentId ?? null) {
        seen.add(at);
        parts.unshift(names.get(at)!);
      }
      const path = parts.join("/");
      paths.set(id, path);
      return path;
    };
    const positions = pagePositions(this.store, groupId, records, places);
    return {
      ids: [...names.keys()],
      facts: (id: string): PageFacts | undefined =>
        names.has(id)
          ? {
              emoji: places.get(id)?.emoji ?? null,
              parentId: places.get(id)?.parentId ?? null,
              path: pathOf(id),
              position: positions.get(id) ?? 0,
              version: places.get(id)?.version ?? 1,
            }
          : undefined,
    };
  }

  /**
   * One item. When a workspace is named, an item of another workspace is not found. A page in the Deleted list is
   * given too, with who deleted it, so that the dashboard can show it read-only.
   */
  get(id: string, groupId?: string): WorkspaceItem {
    return full(this.record(id, groupId, true), this.store);
  }

  /** An item to read or change. A page in the Deleted list cannot be changed, so it is refused unless `deleted` allows it. */
  private record(id: string, groupId?: string, deleted = false): ItemRecord {
    const record = this.store.getItem(id);
    if (!record || (groupId !== undefined && record.groupId !== groupId)) {
      throw new CatervasError(404, `This workspace has nothing with the id "${id}".`);
    }
    if (!deleted && record.kind === "page" && this.store.pages.isDeleted(id)) {
      throw new CatervasError(409, `"${record.name}" is in the Deleted list, so it cannot be changed until it is brought back.`);
    }
    return record;
  }

  /** Said to an agent that names a page in the Deleted list. */
  private inDeletedList(record: ItemRecord): CatervasError {
    return new CatervasError(
      404,
      `The page "${record.name}" (${record.id}) is in the Deleted list. To use it again, bring it back with undelete_page.`,
    );
  }

  /**
   * Find an item by its id, or else by its exact name, as agents sometimes know one only by what it is called.
   * A page is also found by its path through the pages it sits inside, such as "Board/Design"; a spreadsheet or
   * design by its folder path and name, such as "Research/Notes".
   */
  resolve(groupId: string, given: string, kind?: ItemKind): ItemRecord {
    const idOrName = withoutInvisible(given);
    const byId = this.store.getItem(idOrName);
    // A deleted page is not found by its id, its name or its path; the agent is told where it is.
    if (byId && byId.groupId === groupId && byId.kind === "page" && this.store.pages.isDeleted(byId.id)) throw this.inDeletedList(byId);
    const all = this.store.listItems(groupId);
    let candidates = byId && byId.groupId === groupId ? [byId] : all.filter((item) => item.name === idOrName);
    const tree = this.pageTree(groupId, all);
    let folderPath = false;
    if (candidates.length === 0 && idOrName.includes("/")) {
      // A page's path through its parents. It may start with a page's id instead of its path, such as
      // "page_1a2b3c4d5e/Design" for the page "Design" inside that page.
      const parts = idOrName.split("/").map((part) => part.trim());
      const root = this.store.getItem(parts[0]!);
      if (root && root.groupId === groupId && root.kind === "page" && !this.store.pages.isDeleted(root.id)) {
        parts.splice(0, 1, tree.facts(root.id)?.path ?? root.name);
      }
      const wanted = parts.join("/");
      candidates = all.filter((item) => item.kind === "page" && tree.facts(item.id)?.path === wanted);
      // Failing that, a path such as "Research/Notes" names an item inside a folder.
      if (candidates.length === 0) {
        const cut = idOrName.lastIndexOf("/");
        const folder = this.findFolderByPath(groupId, idOrName.slice(0, cut));
        const name = idOrName.slice(cut + 1);
        if (folder) {
          folderPath = true;
          candidates = all.filter((item) => item.folderId === folder.id && item.name === name);
        }
      }
    }
    const matching = kind ? candidates.filter((item) => item.kind === kind) : candidates;
    if (matching.length === 0) {
      if (candidates.length > 0) {
        const what = kind === "design" ? "set of slides or a creative" : kind;
        const is = kindName(candidates[0]!);
        throw new CatervasError(400, `"${idOrName}" is ${is === "slides" ? is : `a ${is}`}, not a ${what}.`);
      }
      if (folderPath || (idOrName.includes("/") && this.findFolderByPath(groupId, idOrName.slice(0, idOrName.lastIndexOf("/"))))) {
        if (kind === "page" || kind === undefined) {
          throw new CatervasError(
            404,
            `"${idOrName}" is a folder path, and pages are not in folders. Name a page by its id, by its name, or by its path through the pages it sits inside, such as "Board/Design". Use list_items to see them.`,
          );
        }
      }
      if (kind === "page" || kind === undefined) {
        const deleted = this.store.listItems(groupId, true).find((each) => each.kind === "page" && each.name === idOrName && this.store.pages.isDeleted(each.id));
        if (deleted) throw this.inDeletedList(deleted);
      }
      throw new CatervasError(404, `This workspace has nothing called "${idOrName}". Use list_items to see what it has.`);
    }
    if (matching.length > 1) {
      // Items of the same name in different places are usual, so the way to name each one is offered.
      const paths = new Map(this.folders(groupId).map((folder) => [folder.id, folder.path]));
      const ways = matching.map((item) => {
        if (item.kind === "page") return `"${tree.facts(item.id)?.path ?? item.name}" (${item.id})`;
        const path = item.folderId === null ? null : paths.get(item.folderId);
        return path ? `"${path}/${item.name}" (${item.id})` : `${item.id} at the top of the workspace`;
      });
      const how = matching.every((item) => item.kind === "page") ? "by its path through the pages it sits inside" : "by its path and name";
      throw new CatervasError(409, `More than one item is called "${idOrName}"; name it ${how}, or by its id: ${ways.join(", ")}.`);
    }
    return matching[0]!;
  }

  /**
   * Make a page or a spreadsheet. A page is never made in a folder. A spreadsheet made with `fields` has
   * those fields in its first table and no empty records; otherwise it starts as a new table does in the
   * dashboard, with a name, notes and a status.
   */
  create(
    groupId: string,
    kind: ItemKind,
    name: string,
    by: string | null,
    markdown = "",
    tables?: string[],
    fields?: { name?: unknown; type?: unknown; choices?: unknown }[],
    folderId: string | null = null,
  ): WorkspaceItem {
    if (kind === "page") {
      if (folderId !== null) throw new CatervasError(400, PAGES_NOT_IN_FOLDERS);
      return this.createPage(groupId, name, by, markdown);
    }
    if (kind !== "spreadsheet") throw new CatervasError(400, "Make slides and creatives as designs.");
    const id = newId("sht");
    const clean = cleanName(name);
    this.folderIn(groupId, folderId);
    let content: TableBook = blankBook(tables && tables.length > 0 ? tables : undefined);
    if (fields && fields.length > 0) {
      const first = content.tables[0]!;
      // The fields given replace the usual ones; the first of them is the primary field.
      let shaped: TableBook = { ...content, tables: [{ ...first, fields: [], records: [] }, ...content.tables.slice(1)] };
      for (const spec of fields) shaped = addField(shaped, undefined, spec);
      content = shaped;
    }
    const record = this.store.insertItem(
      { id, groupId, folderId, kind, name: clean, content: encode(content), updatedBy: by },
      DEFAULT_OWNER,
    );
    this.emit("list", groupId);
    return full(record, this.store);
  }

  /**
   * Make a page, at the top level or inside another page, with an emoji if one is given. It is stored as blocks,
   * made from the Markdown it is given, and its first version is made with it. Filing it inside a parent makes no
   * version of the parent and does not count as a change to it.
   */
  /** The workspace's top-level pages in the order the sidebar shows them. */
  private topLevelOrder(groupId: string): string[] {
    const records = this.store.listItems(groupId);
    const places = this.store.pages.placesIn(groupId);
    const positions = pagePositions(this.store, groupId, records, places);
    return records
      .filter((each) => each.kind === "page" && (places.get(each.id)?.parentId ?? null) === null)
      .map((each) => each.id)
      .sort((a, b) => (positions.get(a) ?? 0) - (positions.get(b) ?? 0));
  }

  createPage(groupId: string, name: string, by: string | null, markdown = "", inside: string | null = null, emoji: unknown = null): WorkspaceItem {
    const clean = cleanName(name);
    const mark = cleanEmoji(emoji);
    const parent = inside === null ? null : this.pageRecord(inside, groupId);
    const id = newId("page");
    const record = this.store.inTransaction(() => {
      // A new top-level page goes after the others, as a new page inside goes at the end of its parent. Until the owner
      // has dragged a page, the top level is kept by name, so the order shown now is written down first.
      const topLevel = parent === null ? this.topLevelOrder(groupId) : null;
      const made = this.store.insertItem({ id, groupId, folderId: null, kind: "page", name: clean, content: "", updatedBy: by }, DEFAULT_OWNER);
      // A new page has no pages inside, so a line for one is refused here as anywhere else.
      const blocks = this.findLinks(made, this.placeInnerPages(made, markdownToBlocks(markdown), "agent", []), by === null ? "owner" : "agent");
      this.store.pages.create(id, blocks, clean, by, mark);
      if (parent) this.store.pages.place(id, parent.id, by);
      if (topLevel !== null) this.store.pages.reorder(id, null, topLevel);
      return made;
    });
    this.emit("list", groupId);
    return full(record, this.store);
  }

  rename(id: string, name: string, groupId?: string, by: string | null = null): WorkspaceItem {
    const record = this.record(id, groupId);
    const clean = cleanName(name);
    this.store.inTransaction(() => {
      this.store.renameItem(id, clean);
      // A version holds a page's name, so a new name is a new version.
      if (record.kind === "page" && clean !== record.name) this.store.pages.renamed(id, clean, by);
    });
    this.emit("list", record.groupId);
    return this.get(id);
  }

  /** The pages inside a page, and those inside them, to any depth. */
  private pagesInside(pageId: string): string[] {
    const found: string[] = [];
    const seen = new Set([pageId]);
    const waiting = [pageId];
    while (waiting.length > 0) {
      for (const child of this.store.pages.childrenOf(waiting.shift()!)) {
        if (seen.has(child)) continue;
        seen.add(child);
        found.push(child);
        waiting.push(child);
      }
    }
    return found;
  }

  /**
   * Delete an item. A page is not removed: it goes to the Deleted list with every page inside it, keeping its
   * versions, and its line leaves the page it sat in; `inside` says how many pages went with it (stage 4). A
   * spreadsheet or design is deleted for good, as it keeps no versions.
   */
  remove(id: string, by: string | null = null): { inside: number } {
    const record = this.record(id);
    let inside = 0;
    this.store.inTransaction(() => {
      if (record.kind === "page") {
        const within = this.pagesInside(id);
        inside = within.length;
        this.store.pages.softDelete(id, within, by);
      } else this.store.deleteItem(id);
    });
    this.emit("list", record.groupId);
    return { inside };
  }

  /**
   * Bring a page back from the Deleted list, with the pages that went with it, to the page it sat in, or to the top
   * level when that page is gone. `inside` says how many came back with it.
   */
  undelete(id: string, groupId?: string, by: string | null = null): { item: WorkspaceItem; inside: number } {
    const record = this.record(id, groupId, true);
    if (record.kind !== "page") throw new CatervasError(400, `"${record.name}" is not a page.`);
    if (!this.store.pages.isDeleted(id)) throw new CatervasError(409, `The page "${record.name}" is not in the Deleted list.`);
    const back = this.store.inTransaction(() => this.store.pages.undelete(id, by));
    this.emit("list", record.groupId);
    return { item: this.get(id), inside: back.pages.length - 1 };
  }

  /**
   * Remove a page in the Deleted list for good, with the pages that went with it: their versions, and every stored
   * piece of text that nothing else uses. Only the owner does this, from the dashboard; no agent tool can.
   */
  removeForGood(id: string, groupId?: string): { removed: number } {
    const record = this.record(id, groupId, true);
    const row = record.kind === "page" ? this.store.pages.deletedRow(id) : null;
    if (!row || row.rootId !== id) throw new CatervasError(409, `"${record.name}" is not a page in the Deleted list, so it cannot be removed for good.`);
    const pages = this.store.pages.deletedIn(record.groupId).filter((each) => each.rootId === id).map((each) => each.pageId);
    this.store.inTransaction(() => {
      for (const each of pages) this.store.deleteItem(each);
    });
    this.store.pages.sweep(record.groupId);
    this.emit("list", record.groupId);
    return { removed: pages.length };
  }

  /** A workspace's Deleted list: each page deleted, newest first, and after them the pages that went with them. */
  deletedPages(groupId: string): DeletedPage[] {
    const rows = this.store.pages.deletedIn(groupId);
    const seenAt = this.store.pages.deletedSeenAt(groupId);
    const out: DeletedPage[] = [];
    const roots = rows.filter((row) => row.rootId === row.pageId);
    const ordered = [...roots, ...rows.filter((row) => row.rootId !== row.pageId)];
    for (const row of ordered) {
      const record = this.store.getItem(row.pageId);
      if (!record) continue;
      const root = row.rootId === row.pageId;
      const parent = root && row.parentId !== null ? this.store.getItem(row.parentId) : undefined;
      out.push({
        id: record.id,
        name: record.name,
        emoji: this.store.pages.info(record.id)?.emoji ?? null,
        rootId: row.rootId,
        wasInside: parent ? { id: parent.id, name: parent.name } : null,
        pagesInside: root ? rows.filter((each) => each.rootId === row.pageId).length - 1 : 0,
        deletedBy: row.deletedBy,
        deletedAt: row.deletedAt,
        isNew: root && row.deletedBy !== null && row.deletedAt > seenAt,
      });
    }
    return out;
  }

  /** A page in a workspace's Deleted list, by its id or its exact name, for undelete_page. */
  findDeletedPage(groupId: string, ref: string): string {
    const deleted = this.deletedPages(groupId);
    const byId = deleted.find((page) => page.id === ref);
    if (byId) return byId.id;
    const named = deleted.filter((page) => page.name === ref);
    if (named.length === 1) return named[0]!.id;
    if (named.length > 1) {
      throw new CatervasError(409, `More than one page called "${ref}" is in the Deleted list; name it by its id: ${named.map((page) => page.id).join(", ")}.`);
    }
    const live = this.store.getItem(ref) ?? this.store.listItems(groupId).find((each) => each.name === ref);
    if (live && live.groupId === groupId && live.kind === "page") throw new CatervasError(409, `The page "${live.name}" is not in the Deleted list.`);
    throw new CatervasError(404, `No page called "${ref}" is in the Deleted list. Use list_items with "deleted" to see it.`);
  }

  /** The owner has looked at the Deleted list, so the pages deleted until now are no longer new. */
  deletedListSeen(groupId: string): void {
    this.store.pages.markDeletedSeen(groupId);
    this.emit("list", groupId);
  }

  /** How many pages sit inside a page, to any depth. */
  countInside(id: string): number {
    return this.pagesInside(id).length;
  }

  /** Put a spreadsheet or design in a folder of its own workspace, or at the top with null. Pages do not go in folders. */
  moveItem(id: string, folderId: string | null, groupId?: string): WorkspaceItem {
    const record = this.record(id, groupId);
    if (record.kind === "page") throw new CatervasError(400, PAGES_NOT_IN_FOLDERS);
    this.folderIn(record.groupId, folderId);
    this.store.moveItem(id, folderId);
    this.emit("list", record.groupId);
    return this.get(id);
  }

  // ---- Pages inside pages ----------------------------------------------------

  private pageRecord(id: string, groupId?: string, deleted = false): ItemRecord {
    const record = this.record(id, groupId, deleted);
    if (record.kind !== "page") throw new CatervasError(400, `"${record.name}" is ${kindName(record) === "slides" ? "slides" : `a ${kindName(record)}`}, not a page.`);
    return record;
  }

  /**
   * Put a page inside another page, or at the top level with null. It moves with every page inside it. A page
   * cannot go inside itself or inside a page that is inside it. Neither the page it leaves nor the one it joins
   * gets a version or counts as changed, so someone typing in either is not refused.
   */
  movePage(id: string, parentId: string | null, groupId?: string, before?: string | null, by: string | null = null): WorkspaceItem {
    const record = this.pageRecord(id, groupId);
    if (parentId !== null) {
      const parent = this.pageRecord(parentId, record.groupId);
      if (parent.id === id || this.pagesInside(id).includes(parent.id)) {
        throw new CatervasError(400, `"${record.name}" cannot go inside itself or inside a page that is inside it.`);
      }
    }
    // The page it is to go before must sit beside it once it has moved.
    if (before !== undefined && before !== null && before !== id) {
      this.pageRecord(before, record.groupId);
      if (this.store.pages.parentOf(before) !== parentId) {
        throw new CatervasError(400, `The page to put "${record.name}" before is not in the place it is moving to.`);
      }
    }
    const orderBefore = parentId !== null && before !== undefined ? this.innerOrder(parentId) : null;
    this.store.inTransaction(() => {
      this.store.pages.place(id, parentId, by);
      if (before === undefined) return;
      // The top level in the order the sidebar shows it, so that the order kept is the one the owner saw.
      this.store.pages.reorder(id, before, this.topLevelOrder(record.groupId));
    });
    if (parentId !== null && orderBefore !== null) this.movedOrders.set(parentId, { before: orderBefore, after: this.innerOrder(parentId) });
    this.emit("list", record.groupId);
    return this.get(id);
  }

  /**
   * For a page whose inner pages were put in a new order by a move (dragging in the sidebar), the order before and
   * after that move. Kept in memory only: it is there for an editor that had the page open during the move and
   * saves before it has caught up, which takes seconds, not a restart.
   */
  private readonly movedOrders = new Map<string, { before: string[]; after: string[] }>();

  /** The pages inside a page, in the order of their lines in its text. */
  private innerOrder(pageId: string): string[] {
    return this.store.pages.blocks(pageId).flatMap((block) => {
      const inner = innerPageOf(block);
      return inner === null ? [] : [inner];
    });
  }

  /**
   * The owner's save of a page whose inner pages were reordered by a move since the editor last caught up: when the
   * save still has the inner pages in the order from before the move, the move wins, and the lines are given the
   * order after it, each line keeping its place in the text. A save with any other order is the owner's own
   * reordering, and wins; the move is then forgotten.
   */
  private keepMovedOrder(pageId: string, blocks: PageBlock[]): PageBlock[] {
    const moved = this.movedOrders.get(pageId);
    if (!moved) return blocks;
    const saved = blocks.flatMap((block) => {
      const inner = innerPageOf(block);
      return inner === null ? [] : [inner];
    });
    const present = new Set(saved);
    const before = moved.before.filter((id) => present.has(id));
    const after = moved.after.filter((id) => present.has(id));
    const same = (a: string[], b: string[]) => a.length === b.length && a.every((id, index) => id === b[index]);
    if (!same(saved, before)) {
      this.movedOrders.delete(pageId);
      return blocks;
    }
    if (same(saved, after)) return blocks;
    let next = 0;
    return blocks.map((block) => (innerPageOf(block) === null ? block : innerPageBlock(after[next++]!)));
  }

  /** Set or remove a page's emoji. A version holds the emoji, so a new emoji is a new version. */
  setEmoji(id: string, emoji: unknown, groupId?: string, by: string | null = null): WorkspaceItem {
    const record = this.pageRecord(id, groupId);
    const mark = cleanEmoji(emoji);
    if (mark !== (this.store.pages.info(id)?.emoji ?? null)) {
      this.store.inTransaction(() => this.store.pages.setEmoji(id, mark, record.name, by));
    }
    this.emit("list", record.groupId);
    const item = this.get(id);
    this.emit("item", item);
    return item;
  }

  /**
   * Put a page's inner pages where its new blocks say, and keep those the blocks leave out.
   *
   * An inner page is a block of the kind "page". In an agent's Markdown it is a line such as "↳ [[Design]]",
   * which comes here as a paragraph of that text and is made into the page's block; the name, or id, is looked up
   * among the pages inside this one only. A line for a page that is not inside is refused for an agent, and kept as
   * the owner's own words when the owner wrote it. An inner page the blocks leave out stays inside: for an agent it
   * is put at the end, and for the owner after the block it followed before, or at the end when that one is gone.
   */
  private placeInnerPages(record: ItemRecord, blocks: PageBlock[], who: "agent" | "owner", before: PageBlock[]): PageBlock[] {
    const children = this.store.pages.childrenOf(record.id);
    const inside = new Set(children);
    const names = new Map(children.map((child) => [child, this.store.getItem(child)?.name ?? child]));
    const find = (named: string): string | null => {
      if (inside.has(named)) return named;
      const matching = children.filter((child) => names.get(child) === named);
      if (matching.length === 1) return matching[0]!;
      if (matching.length > 1 && who === "agent") {
        throw new CatervasError(
          409,
          `More than one page inside "${record.name}" is called "${named}". Write the line with the page's id instead: ${matching.map((child) => `${INNER_PAGE_MARK} [[${child}]]`).join(" or ")}.`,
        );
      }
      return null;
    };
    const placed = new Set<string>();
    // A page's block anywhere but at the top of the page is not where an inner page sits, so it is left out here.
    const withoutPages = (list: PageBlock[] | undefined): PageBlock[] | undefined =>
      list?.filter((block) => block.type !== "page").map((block) => ({ ...block, ...(block.children && { children: withoutPages(block.children) }) }));
    const out: PageBlock[] = [];
    for (const block of blocks) {
      const pageId = innerPageOf(block);
      if (pageId !== null || block.type === "page") {
        if (pageId !== null && inside.has(pageId) && !placed.has(pageId)) {
          placed.add(pageId);
          out.push(innerPageBlock(pageId, block.id));
        }
        continue;
      }
      const named = innerPageLine(block);
      if (named !== null) {
        const found = find(named);
        if (found !== null) {
          if (!placed.has(found)) out.push(innerPageBlock(found, block.id));
          placed.add(found);
          continue;
        }
        if (who === "agent") {
          throw new CatervasError(
            400,
            `"${named}" is not a page inside "${record.name}", so the line ${INNER_PAGE_MARK} [[${named}]] cannot be written there. Such a line only marks where a page that is already inside sits. To put an existing page inside this one, use move_page; to make a new page inside it, use create_page with "inside".`,
          );
        }
      }
      const children = withoutPages(block.children);
      out.push(children ? { ...block, children } : block);
    }
    // The inner pages left out stay inside.
    const oldIds = new Map<string, string | undefined>();
    const follows = new Map<string, string | null>();
    let previous: string | null = null;
    for (const block of before) {
      const pageId = innerPageOf(block);
      if (pageId !== null) {
        oldIds.set(pageId, block.id);
        follows.set(pageId, previous);
      }
      previous = block.id ?? null;
    }
    for (const child of children) {
      if (placed.has(child)) continue;
      const block = innerPageBlock(child, oldIds.get(child));
      const after = who === "owner" ? follows.get(child) : undefined;
      const at = after === null ? 0 : after === undefined ? -1 : out.findIndex((each) => each.id === after) + 1;
      if (who === "owner" && at >= 0 && (after === null || at > 0)) out.splice(at, 0, block);
      else out.push(block);
    }
    return out;
  }

  // ---- Links between pages ----------------------------------------------------

  /**
   * Find the page of each link in a page's new blocks, and keep it by that page's id.
   *
   * A link read from an agent's Markdown, such as [[Design]], names its page by id, by a name only one page of the
   * workspace has, or by its path through its parents, such as "Board/Design". One that finds no page, or several,
   * is refused for an agent with a sentence that offers the closest names or the choices; from the owner it is
   * kept as the text it was. A link the editor saved must open a page of this workspace, or it becomes its name in
   * plain text, so a page never links into another workspace.
   */
  private findLinks(record: ItemRecord, blocks: PageBlock[], who: "agent" | "owner"): PageBlock[] {
    const pages = this.store.listItems(record.groupId).filter((each) => each.kind === "page");
    const byId = new Map(pages.map((page) => [page.id, page]));
    // A link already kept to a page in the Deleted list stays a link, shown greyed, until the page is removed for good.
    const kept = new Map(this.store.listItems(record.groupId, true).filter((each) => each.kind === "page").map((page) => [page.id, page]));
    let tree: ReturnType<WorkspaceItems["pageTree"]> | null = null;
    const pathOf = (id: string) => (tree ??= this.pageTree(record.groupId)).facts(id)?.path ?? byId.get(id)?.name ?? id;
    const problems: string[] = [];
    const find = (ref: string): string | null => {
      if (byId.has(ref)) return ref;
      const named = pages.filter((page) => page.name === ref);
      const wanted = ref.split("/").map((part) => part.trim()).join("/");
      const matching = named.length > 0 ? named : ref.includes("/") ? pages.filter((page) => pathOf(page.id) === wanted) : [];
      if (matching.length === 1) return matching[0]!.id;
      if (matching.length > 1) {
        problems.push(
          `More than one page is called "${ref}", so [[${ref}]] could open any of them. Write the link with the page's path or its id instead: ${matching
            .map((page) => `"${pathOf(page.id)}" (${page.id})`)
            .join(", ")}.`,
        );
        return null;
      }
      const other = this.store.getItem(ref) ?? this.store.listItems(record.groupId).find((each) => each.name === ref);
      if (other && other.groupId === record.groupId && other.kind !== "page") {
        problems.push(`"${ref}" is ${kindName(other) === "slides" ? "slides" : `a ${kindName(other)}`}, and a page links only to other pages.`);
        return null;
      }
      const near = closestNames(ref.includes("/") ? ref.slice(ref.lastIndexOf("/") + 1).trim() : ref, pages.map((page) => page.name));
      const offered = near.map((name) => {
        const all = pages.filter((page) => page.name === name);
        return all.length === 1 ? `"${name}"` : all.map((page) => `"${pathOf(page.id)}" (${page.id})`).join(", ");
      });
      problems.push(
        near.length > 0
          ? `There is no page called "${ref}" to link to with [[${ref}]]. The closest ${near.length === 1 ? "is" : "are"} ${offered.join(", ")}. Write the link with one of those, or make the page first with create_page.`
          : `There is no page called "${ref}" to link to with [[${ref}]], and no page has a name close to it. Use list_items to see the pages, or make the page first with create_page.`,
      );
      return null;
    };
    const out = mapInline(blocks, (run) => {
      if (run.type !== "pageLink") return [run];
      if (run.props.ref !== undefined && !run.props.pageId) {
        const found = find(run.props.ref);
        // A link not found stays text: the owner's as it was written, and an agent's is refused below.
        if (found === null) return [{ type: "text", text: `[[${run.props.ref}]]`, styles: {} }];
        return [{ type: "pageLink", props: { pageId: found, name: byId.get(found)!.name } }];
      }
      const target = kept.get(run.props.pageId);
      if (!target) return run.props.name ? [{ type: "text", text: run.props.name, styles: {} }] : [];
      return [{ type: "pageLink", props: { pageId: target.id, name: run.props.name || target.name } }];
    });
    if (who === "agent" && problems.length > 0) throw new CatervasError(problems.length === 1 && problems[0]!.startsWith("More") ? 409 : 400, [...new Set(problems)].join(" "));
    return out;
  }

  /**
   * What a page is connected to: the page it sits inside, the pages inside it in their order, the pages it links to
   * in the order of their first link in its text, and the pages that link to it, by name.
   */
  connections(id: string, groupId?: string): PageConnections {
    const record = this.pageRecord(id, groupId);
    const records = this.store.listItems(record.groupId);
    const tree = this.pageTree(record.groupId, records);
    const names = new Map(records.filter((each) => each.kind === "page").map((each) => [each.id, each.name]));
    const entry = (pageId: string): ConnectedPage | null => {
      const facts = tree.facts(pageId);
      const name = names.get(pageId);
      return facts && name !== undefined ? { id: pageId, name, emoji: facts.emoji, path: facts.path } : null;
    };
    const entries = (ids: string[]) => ids.map(entry).filter((each): each is ConnectedPage => each !== null);
    const parentId = this.store.pages.parentOf(record.id);
    const inside = this.store.pages
      .childrenOf(record.id)
      .sort((a, b) => (tree.facts(a)?.position ?? 0) - (tree.facts(b)?.position ?? 0));
    const linkedFrom = entries(this.store.pages.linksTo(record.id)).sort(
      (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) || a.path.localeCompare(b.path),
    );
    return {
      page: entry(record.id)!,
      inside: parentId === null ? null : entry(parentId),
      pagesInside: entries(inside),
      linksTo: entries(this.store.pages.linksFrom(record.id)),
      linkedFrom,
    };
  }

  // ---- Folders ---------------------------------------------------------------

  /** A workspace's folders, each with its path, sorted by path. */
  folders(groupId: string): FolderSummary[] {
    const records = this.store.listFolders(groupId);
    const byId = new Map(records.map((folder) => [folder.id, folder]));
    const pathOf = (folder: FolderRecord): string => {
      const names: string[] = [];
      let at: FolderRecord | undefined = folder;
      // The guard stops a damaged chain from going round for ever.
      for (let step = 0; at && step <= MAX_DEPTH + 1; step++) {
        names.unshift(at.name);
        at = at.parentId === null ? undefined : byId.get(at.parentId);
      }
      return names.join("/");
    };
    return records
      .map((folder) => ({ id: folder.id, name: folder.name, parentId: folder.parentId, path: pathOf(folder) }))
      .sort((a, b) => a.path.localeCompare(b.path, undefined, { sensitivity: "base" }));
  }

  private folderRecord(id: string, groupId?: string): FolderRecord {
    const folder = this.store.getFolder(id);
    if (!folder || (groupId !== undefined && folder.groupId !== groupId)) {
      throw new CatervasError(404, `There is no folder with the id "${id}" in this workspace.`);
    }
    return folder;
  }

  /**
   * Check that a folder belongs to this workspace. Null, the top of the
   * workspace, always does. A folder of another workspace is not found, so
   * one workspace can never put things into another's.
   */
  private folderIn(groupId: string, folderId: string | null): void {
    if (folderId !== null) this.folderRecord(folderId, groupId);
  }

  /** Refuse a name that a folder beside it already has, so that every path names one folder. */
  private uniqueName(groupId: string, parentId: string | null, name: string, except?: string): void {
    const clash = this.store
      .listFolders(groupId)
      .find((folder) => folder.parentId === parentId && folder.id !== except && folder.name.toLowerCase() === name.toLowerCase());
    if (clash) throw new CatervasError(409, `A folder called "${clash.name}" is already there. Choose another name.`);
  }

  /** How many folders deep a folder sits; one at the top is at depth 1. */
  private depth(groupId: string, folderId: string | null): number {
    let depth = 0;
    let at = folderId;
    while (at !== null && depth <= MAX_DEPTH + 1) {
      depth++;
      at = this.folderRecord(at, groupId).parentId;
    }
    return depth;
  }

  /** How many levels a folder and the folders inside it take up, itself included. */
  private height(groupId: string, folderId: string): number {
    const children = this.store.listFolders(groupId).filter((folder) => folder.parentId === folderId);
    return 1 + Math.max(0, ...children.map((child) => this.height(groupId, child.id)));
  }

  createFolder(groupId: string, name: string, parentId: string | null = null): FolderSummary {
    const clean = cleanFolderName(name);
    this.folderIn(groupId, parentId);
    if (this.depth(groupId, parentId) + 1 > MAX_DEPTH) {
      throw new CatervasError(400, `Folders can sit at most ${MAX_DEPTH} deep.`);
    }
    this.uniqueName(groupId, parentId, clean);
    const folder = this.store.insertFolder({ id: newId("fld"), groupId, parentId, name: clean }, DEFAULT_OWNER);
    this.emit("list", groupId);
    return this.folders(groupId).find((each) => each.id === folder.id)!;
  }

  /**
   * Rename a folder or move it into another folder of the same workspace, or
   * both. A folder cannot go inside itself or a folder inside it.
   */
  updateFolder(id: string, change: { name?: string; parentId?: string | null }, groupId?: string): FolderSummary {
    const folder = this.folderRecord(id, groupId);
    const name = change.name === undefined ? folder.name : cleanFolderName(change.name);
    const parentId = change.parentId === undefined ? folder.parentId : change.parentId;
    if (parentId !== folder.parentId) {
      this.folderIn(folder.groupId, parentId);
      for (let at = parentId; at !== null; at = this.folderRecord(at, folder.groupId).parentId) {
        if (at === id) throw new CatervasError(400, `"${folder.name}" cannot go inside itself or a folder inside it.`);
      }
      if (this.depth(folder.groupId, parentId) + this.height(folder.groupId, id) > MAX_DEPTH) {
        throw new CatervasError(400, `Folders can sit at most ${MAX_DEPTH} deep.`);
      }
    }
    this.uniqueName(folder.groupId, parentId, name, id);
    this.store.updateFolder(id, name, parentId);
    this.emit("list", folder.groupId);
    return this.folders(folder.groupId).find((each) => each.id === id)!;
  }

  /**
   * Delete a folder. Nothing in it is lost: its spreadsheets, designs and
   * folders move up into the folder it was in. A folder that moves up beside
   * one with the same name is given a number, such as "Notes (2)".
   */
  removeFolder(id: string, groupId?: string): { moved: number } {
    const folder = this.folderRecord(id, groupId);
    const all = this.store.listFolders(folder.groupId);
    const taken = new Set(
      all.filter((each) => each.parentId === folder.parentId && each.id !== id).map((each) => each.name.toLowerCase()),
    );
    const renames = new Map<string, string>();
    const children = all.filter((each) => each.parentId === id);
    for (const child of children) {
      let name = child.name;
      for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${child.name} (${n})`;
      taken.add(name.toLowerCase());
      if (name !== child.name) renames.set(child.id, name);
    }
    const items = this.store.listItems(folder.groupId).filter((item) => item.folderId === id).length;
    this.store.deleteFolder(id, folder.parentId, renames);
    this.emit("list", folder.groupId);
    return { moved: children.length + items };
  }

  private findFolderByPath(groupId: string, path: string): FolderSummary | undefined {
    const wanted = path.split("/").map((part) => part.trim()).filter(Boolean).join("/").toLowerCase();
    return this.folders(groupId).find((folder) => folder.path.toLowerCase() === wanted);
  }

  /**
   * Find a folder by its id, its path such as "Research/2026", or its name
   * when only one folder in the workspace has it. An empty reference is the
   * top of the workspace.
   */
  resolveFolder(groupId: string, ref: string): FolderSummary | null {
    const trimmed = ref.trim().replace(/^\/+|\/+$/g, "");
    if (trimmed === "") return null;
    const folders = this.folders(groupId);
    const byId = folders.find((folder) => folder.id === trimmed);
    if (byId) return byId;
    if (trimmed.includes("/")) {
      const byPath = this.findFolderByPath(groupId, trimmed);
      if (byPath) return byPath;
      throw new CatervasError(404, `This workspace has no folder at "${trimmed}". Use list_folders to see its folders.`);
    }
    const byName = folders.filter((folder) => folder.name.toLowerCase() === trimmed.toLowerCase());
    if (byName.length === 1) return byName[0]!;
    if (byName.length > 1) {
      throw new CatervasError(409, `More than one folder is called "${trimmed}"; give its path instead: ${byName.map((folder) => folder.path).join(", ")}.`);
    }
    throw new CatervasError(404, `This workspace has no folder called "${trimmed}". Use list_folders to see its folders.`);
  }

  /** Save content the dashboard sends. It says which revision it started from. */
  saveFromDashboard(id: string, content: unknown, baseRevision: number): WorkspaceItem {
    const record = this.record(id);
    if (record.kind === "page") {
      const page = content as PageContent;
      if (typeof page?.markdown !== "string" || !(page.blocks === null || Array.isArray(page.blocks))) {
        throw new CatervasError(400, "A page is saved as its Markdown and its blocks.");
      }
      // The editor's own blocks are kept as they are; without them the blocks are built from the Markdown.
      const before = this.store.pages.blocks(record.id);
      const blocks =
        page.blocks !== null && page.blocks.length > 0 ? stillKeptLines(before, page.blocks as PageBlock[]) : markdownToBlocks(page.markdown);
      // Until the editor shows the pages inside (stage 2b), those it leaves out are kept where they were.
      const placed = this.findLinks(record, this.placeInnerPages(record, blocks, "owner", before), "owner");
      return this.savePage(record, this.keepMovedOrder(record.id, placed), null, baseRevision);
    }
    if (record.kind === "design") {
      const design = parseDesign(content);
      if (!design) throw new CatervasError(400, "That is not a design Catervas can keep.");
      this.checkPictures(record.groupId, design);
      return this.save(record, design, null, baseRevision);
    }
    const book = parseBook(content);
    if (!book) throw new CatervasError(400, bookProblem(content) ?? "That is not a spreadsheet.");
    return this.save(record, book, null, baseRevision);
  }

  /**
   * Store a page's blocks, as one change that a save started from an older revision cannot make. Every
   * change is recorded as a version; the owner's own saves are gathered into one for each sitting.
   */
  private savePage(record: ItemRecord, blocks: PageBlock[], by: string | null, baseRevision?: number): WorkspaceItem {
    if (JSON.stringify(blocks).length > MAX_CONTENT) {
      throw new CatervasError(413, "That is too large to save; a page may hold up to 8 MB.");
    }
    const innerBefore = innerPageOrder(this.store.pages.blocks(record.id));
    const saved = this.store.inTransaction(() => {
      const bumped = this.store.saveItemContent(record.id, "", by, baseRevision);
      if (bumped) this.store.pages.save(record.id, blocks, bumped.name, by);
      return bumped;
    });
    if (!saved) throw stale(this.record(record.id));
    const item = full(saved, this.store);
    // A save changes only this item's entry in the sidebar, such as when it last changed, so the whole list of the
    // workspace is not sent again (scaling study, step 2); the entry goes with the note that the item changed. A save
    // that moved the pages inside it changes their order in the sidebar, so the list is sent then.
    this.emit("item", item);
    if (innerPageOrder(blocks).join("\n") !== innerBefore.join("\n")) this.emit("list", record.groupId);
    return item;
  }

  /** A page's Markdown as it is now, as an agent reads it, with a line for each page inside. */
  private markdownOf(record: ItemRecord): string {
    return blocksToMarkdown(this.store.pages.blocks(record.id), innerLabels(this.store, record.id), linkLabels(this.store, record.groupId));
  }

  /**
   * Store what an agent wrote, keeping each block that says the same as before as that block. Its lines for the
   * pages inside place them; an inner page whose line it left out stays inside, at the end.
   */
  private saveMarkdown(record: ItemRecord, markdown: string, by: string, revision?: number): WorkspaceItem {
    const before = this.store.pages.blocks(record.id);
    const blocks = keepUnchanged(before, this.findLinks(record, this.placeInnerPages(record, markdownToBlocks(markdown), "agent", before), "agent"));
    return this.savePage(record, blocks, by, revision);
  }

  private save(
    record: ItemRecord,
    content: PageContent | TableBook | Design,
    by: string | null,
    baseRevision?: number,
  ): WorkspaceItem {
    const saved = this.store.saveItemContent(record.id, encode(content), by, baseRevision);
    if (!saved) throw stale(this.record(record.id));
    const item = full(saved, this.store);
    // The sidebar shows when each item last changed: its entry goes with the note that the item changed.
    this.emit("item", item);
    return item;
  }

  // ---- Designs: slides and creatives ----------------------------------------

  /** Make slides or a creative. */
  createDesign(groupId: string, name: string, by: string | null, design: Design, folderId: string | null = null): WorkspaceItem {
    const clean = cleanName(name);
    this.folderIn(groupId, folderId);
    this.checkPictures(groupId, design);
    const record = this.store.insertItem(
      { id: newId("dsn"), groupId, folderId, kind: "design", name: clean, content: encode(design), updatedBy: by },
      DEFAULT_OWNER,
    );
    this.emit("list", groupId);
    return full(record, this.store);
  }

  private checkPictures(groupId: string, design: Design): void {
    for (const page of design.pages) {
      for (const piece of page.pieces) {
        if (piece.kind === "picture" && !this.hasPicture(groupId, piece.file)) {
          throw new CatervasError(404, `This workspace keeps no picture with the id "${piece.file}". Add the picture first, and use the id that gives back.`);
        }
      }
    }
  }

  private design(record: ItemRecord): Design {
    const design = parseDesign(JSON.parse(record.content));
    if (!design) throw new CatervasError(409, `"${record.name}" was saved in a form Catervas cannot read as a design.`);
    return design;
  }

  /** A design as an agent reads it: every page, or one, with what looks wrong on each. */
  readDesign(groupId: string, idOrName: string, page?: string) {
    const record = this.resolve(groupId, idOrName, "design");
    const design = this.design(record);
    const pages = design.pages.map((each, index) => describePage(each, index + 1, design.size));
    const wanted = page === undefined ? pages : pages.filter((each) => each.id === page || String(each.page) === page);
    if (wanted.length === 0) throw new CatervasError(404, `There is no slide "${page}". This design has ${pages.length === 1 ? "one slide" : `${pages.length} slides`}.`);
    return {
      item: summaryOf(this.store, record),
      revision: record.revision,
      madeAs: design.as,
      size: design.size,
      colours: design.colours,
      pageCount: pages.length,
      pages: wanted,
    };
  }

  /**
   * Make one small change to a design, on its newest version, whoever asks.
   * Because a change names the pieces it touches, a change by an agent and a
   * change by the owner to different pieces both stay.
   */
  private applyToDesign(record: ItemRecord, change: DesignChange, by: string | null): { item: WorkspaceItem; result: ChangeResult } {
    const before = this.design(record);
    let result: ChangeResult;
    try {
      result = applyChange(before, change);
    } catch (error) {
      if (error instanceof DesignError) throw new CatervasError(400, error.message);
      throw error;
    }
    this.checkPictures(record.groupId, result.design);
    // Nothing is kept that could not be opened again.
    const fits = DesignForm.safeParse(result.design);
    if (!fits.success) throw new CatervasError(400, `That change would leave a design Catervas cannot keep. ${fits.error.issues[0]?.message ?? ""}`.trim());
    const earlier = before.agentChange;
    if (by !== null) {
      // What an agent changes is kept with how to put it back. Changes it makes one
      // after another are gathered, so that the owner undoes them together.
      const gathered = earlier && earlier.by === by ? earlier : undefined;
      result.design.agentChange = {
        by,
        at: Date.now(),
        pageId: result.pageId ?? gathered?.pageId ?? null,
        pieceIds: [...new Set([...(gathered?.pieceIds ?? []), ...result.pieceIds])].slice(-2000),
        undo: [...inverseOf(before, change, result), ...(gathered?.undo ?? [])].slice(0, 500),
      };
    } else if (earlier) {
      // Once the owner changes what the agent changed, putting the agent's change back would undo the owner's too.
      const gone = change.op === "deletePieces" ? change.ids : change.op === "deletePage" ? [change.page] : [];
      const touched = [...result.pieceIds, ...gone];
      // The same holds for a page the agent added: putting its change back deletes the page, with whatever the owner has put on it since.
      const onAddedPage = earlier.undo.some((step) => {
        const undo = step as { op?: string; page?: string };
        return undo.op === "deletePage" && undo.page === result.pageId;
      });
      if (onAddedPage || touched.some((id) => earlier.pieceIds.includes(id) || id === earlier.pageId)) delete result.design.agentChange;
    }
    const item = this.save(record, result.design, by, record.revision);
    return { item, result };
  }

  /** Put back what an agent last changed in a design. A step that no longer fits, because the owner changed things since, is left out. */
  undoAgentChange(id: string): WorkspaceItem {
    const record = this.record(id);
    if (record.kind !== "design") throw new CatervasError(400, `"${record.name}" is a ${record.kind}, which keeps no change to undo.`);
    let design = this.design(record);
    const kept = design.agentChange;
    if (!kept) throw new CatervasError(409, "There is no change by an agent left to undo here.");
    for (const step of kept.undo) {
      try {
        design = applyChange(design, step as DesignChange).design;
      } catch {
        // A step that no longer fits the design, or was never a change at all, is left out.
      }
    }
    delete design.agentChange;
    if (!DesignForm.safeParse(design).success) throw new CatervasError(409, "The agent's change can no longer be put back, because the design has changed too much since.");
    return this.save(record, design, null, record.revision);
  }

  /** The owner has seen what the agent changed and keeps it. */
  keepAgentChange(id: string): WorkspaceItem {
    const record = this.record(id);
    if (record.kind !== "design") throw new CatervasError(400, `"${record.name}" is a ${record.kind}.`);
    const design = this.design(record);
    if (!design.agentChange) return full(record, this.store);
    delete design.agentChange;
    return this.save(record, design, record.updatedBy, record.revision);
  }

  changeDesign(groupId: string, idOrName: string, change: DesignChange, by: string) {
    return this.applyToDesign(this.resolve(groupId, idOrName, "design"), change, by);
  }

  changeDesignFromDashboard(id: string, change: DesignChange): WorkspaceItem {
    const record = this.record(id);
    if (record.kind !== "design") throw new CatervasError(400, `"${record.name}" is a ${record.kind}, which is not changed piece by piece.`);
    return this.applyToDesign(record, change, null).item;
  }

  // ---- What agents do ------------------------------------------------------

  /**
   * A page as an agent reads it: its Markdown, with its emoji, path, version and revision. With `version`, an earlier
   * version: its Markdown, name and emoji as they were. `reader`, an agent's name, is recorded as having seen the page
   * as it is now, when the newest version is read.
   */
  readPage(
    groupId: string,
    idOrName: string,
    version?: number,
    reader?: string,
  ): { item: WorkspaceItemSummary; revision: number; version: number; latest: number; markdown: string; name: string; emoji: string | null; madeBy: string | null; madeAt: number } {
    const record = this.resolve(groupId, idOrName, "page");
    const item = summaryOf(this.store, record);
    const latest = this.store.pages.info(record.id)?.version ?? 1;
    if (version === undefined || version === latest) {
      if (reader !== undefined) this.store.pages.markSeen(record.id, reader);
      const info = this.store.pages.version(record.id, latest);
      return {
        item,
        revision: record.revision,
        version: latest,
        latest,
        markdown: this.markdownOf(record),
        name: record.name,
        emoji: item.emoji ?? null,
        madeBy: info?.madeBy ?? record.updatedBy,
        madeAt: info?.madeAt ?? record.updatedAt,
      };
    }
    const earlier = this.readVersion(record.id, version, groupId);
    return { item, revision: record.revision, latest, ...earlier, version: earlier.number, markdown: earlier.content.markdown };
  }

  // ---- Versions (stage 4) -----------------------------------------------------

  /**
   * The page a name or id points to in a workspace, and its current version number, or null when it names no page
   * (a spreadsheet, a design, or nothing). Used to note which version a change by an agent started from.
   */
  pageVersionOf(groupId: string, idOrName: string): { id: string; version: number } | null {
    try {
      const record = this.resolve(groupId, idOrName);
      if (record.kind !== "page") return null;
      const info = this.store.pages.info(record.id);
      return info ? { id: record.id, version: info.version } : null;
    } catch {
      return null;
    }
  }

  /** A page's versions, newest first: each one's number, who made it and when, and its name and emoji. */
  versions(id: string, groupId?: string): VersionInfo[] {
    const record = this.pageRecord(id, groupId, true);
    return this.store.pages.versions(record.id);
  }

  /** An earlier version of a page: its text, name and emoji as they were, and who made it and when. */
  readVersion(id: string, number: number, groupId?: string): PageVersion {
    const record = this.pageRecord(id, groupId, true);
    if (!Number.isInteger(number) || number < 1) throw new CatervasError(400, "A version is a whole number from 1.");
    const info = this.store.pages.version(record.id, number);
    const blocks = info ? this.store.pages.versionBlocks(record.id, number) : null;
    if (!info || !blocks) {
      const latest = this.store.pages.info(record.id)?.version ?? 1;
      throw new CatervasError(404, `"${record.name}" has no version ${number}. Its versions go from 1 to ${latest}.`);
    }
    const markdown = blocksToMarkdown(blocks, innerLabels(this.store, record.id), linkLabels(this.store, record.groupId));
    return { ...info, content: { markdown, blocks: blocks.length > 0 ? blocks : null } };
  }

  /**
   * Make a new version with an earlier version's text, name and emoji together. Nothing is lost: the versions after it
   * stay, and no page inside is removed or moved out. Those still inside go back to where the earlier version had
   * them, those put inside since go at the end, and those moved away or deleted since are not brought back. It asks
   * nobody. Gives the page and the new version's number.
   */
  restoreVersion(id: string, number: number, groupId?: string, by: string | null = null): { item: WorkspaceItem; restored: number; version: number } {
    const record = this.pageRecord(id, groupId);
    const earlier = this.readVersion(record.id, number, groupId);
    const latest = this.store.pages.info(record.id)?.version ?? 1;
    if (number === latest) throw new CatervasError(409, `Version ${number} is the current version of "${record.name}", so there is nothing to restore.`);
    const before = this.store.pages.blocks(record.id);
    const inside = new Set(this.store.pages.childrenOf(record.id));
    const placed = new Set<string>();
    const oldIds = new Map<string, string | undefined>();
    for (const block of before) {
      const pageId = innerPageOf(block);
      if (pageId !== null) oldIds.set(pageId, block.id);
    }
    const blocks: PageBlock[] = [];
    for (const block of (earlier.content.blocks ?? []) as PageBlock[]) {
      const pageId = innerPageOf(block);
      if (pageId === null && block.type !== "page") blocks.push(block);
      else if (pageId !== null && inside.has(pageId) && !placed.has(pageId)) {
        placed.add(pageId);
        blocks.push(innerPageBlock(pageId, oldIds.get(pageId)));
      }
    }
    // Those put inside since go at the end, in the order they are in now.
    for (const child of [...this.innerOrder(record.id), ...inside]) {
      if (placed.has(child) || !inside.has(child)) continue;
      placed.add(child);
      blocks.push(innerPageBlock(child, oldIds.get(child)));
    }
    const kept = keepUnchanged(before, this.findLinks(record, blocks, "owner"));
    const saved = this.store.inTransaction(() => {
      if (earlier.name !== record.name) this.store.renameItem(record.id, earlier.name);
      const bumped = this.store.saveItemContent(record.id, "", by);
      this.store.pages.restore(record.id, kept, earlier.name, earlier.emoji, by);
      return bumped!;
    });
    const item = full(saved, this.store);
    this.emit("item", item);
    this.emit("list", record.groupId);
    return { item, restored: number, version: this.store.pages.info(record.id)?.version ?? latest + 1 };
  }

  // ---- What changed since the owner last looked (stage 4) ---------------------

  /**
   * The owner has opened a page. Gives what someone else changed since the owner last saw it, if anything, and the
   * ids of the blocks of its text that are new since, and then records the page as seen as it is now.
   */
  /** Run a change a person makes, so that what it saves keeps their name. */
  asPerson<T>(person: { id: string; name: string } | null, work: () => T): T {
    return this.store.asPerson(person, work);
  }

  /** The agents that read a page in the last few minutes, by name, the latest reader first. */
  agentReaders(id: string, withinMs = 5 * 60_000): { name: string; at: number }[] {
    const record = this.record(id);
    return record.kind === "page" ? this.store.pages.agentReaders(record.id, Date.now() - withinMs) : [];
  }

  seen(id: string): { change: PageChange | null; changedBlocks: string[] } {
    const record = this.pageRecord(id);
    const change = this.store.pages.changesFor(record.groupId, "").get(record.id) ?? null;
    const changedBlocks = change?.versions ? this.store.pages.blocksChangedSince(record.id, change.seenVersion) : [];
    this.store.pages.markSeen(record.id, "");
    if (change) this.emit("list", record.groupId);
    return { change, changedBlocks };
  }

  /**
   * The workspace's knowledge pages: those whose first line says when an agent should read them, such as "Use when:
   * writing to a client". Each comes with that line, its path and when it last changed, in the order of the pages'
   * paths. Only each page's first two blocks are read, so this is quick enough for every conversation's first message:
   * about 50 milliseconds for 500 pages.
   */
  /** How long each knowledge page is and whether it holds anything yet, as measured for one revision of it. */
  private readonly knowledgeSizes = new Map<string, { stamp: string; characters: number; empty: boolean }>();

  knowledgePages(groupId: string): KnowledgePage[] {
    const records = this.store.listItems(groupId).filter((record) => record.kind === "page");
    const tree = this.pageTree(groupId, records);
    const found: KnowledgePage[] = [];
    // Only a page whose first blocks hold the words "use when" can be a knowledge page, so only those are turned into
    // Markdown; and only the first line matters, so the names of what a page links to are not looked up.
    const first = this.store.pages.firstBlocksIn(groupId, 2);
    const read = this.store.pages.agentReadTimesIn(groupId);
    for (const record of records) {
      const blocks = first.get(record.id) ?? [];
      const useWhen = /use[\s*_]*when/i.test(JSON.stringify(blocks)) ? useWhenOf(blocksToMarkdown(blocks)) : null;
      if (useWhen === null) continue;
      // Only knowledge pages are read whole, without the names their links point to, to measure them, and each only
      // once for each revision.
      const stamp = `${record.revision} ${record.updatedAt}`;
      let measured = this.knowledgeSizes.get(record.id);
      if (measured?.stamp !== stamp) {
        const markdown = blocksToMarkdown(this.store.pages.blocks(record.id));
        measured = { stamp, characters: markdown.length, empty: holdsNothing(markdown) };
        this.knowledgeSizes.set(record.id, measured);
      }
      found.push({
        id: record.id,
        name: record.name,
        path: tree.facts(record.id)?.path ?? record.name,
        useWhen,
        changedAt: record.updatedAt,
        characters: measured.characters,
        empty: measured.empty,
        readAt: read.get(record.id) ?? null,
      });
    }
    return found.sort((a, b) => a.path.localeCompare(b.path));
  }

  /**
   * The pages of a workspace that hold some words, best first, as search_pages gives them. Pages in the Deleted list
   * are left out. Every page's Markdown is read for it, which is quick for the hundreds of pages a workspace holds.
   */
  searchPages(groupId: string, query: string): { words: string[]; found: PageFound[] } {
    const records = this.store.listItems(groupId).filter((record) => record.kind === "page");
    const tree = this.pageTree(groupId);
    // The names links are written with are worked out once for the whole workspace, not once for each page, and a page
    // whose name and stored text hold none of the words is never turned into Markdown at all.
    const links = linkLabels(this.store, groupId);
    const words = searchWords(query);
    const holds = (text: string) => words.some((word) => text.toLowerCase().includes(word));
    const stored = this.store.pages.storedTextIn(groupId);
    const pages: SearchablePage[] = [];
    for (const record of records) {
      const path = tree.facts(record.id)?.path ?? record.name;
      if (!holds(path) && !holds(stored.get(record.id) ?? "")) continue;
      pages.push({ id: record.id, name: record.name, path, markdown: blocksToMarkdown(this.store.pages.blocks(record.id), innerLabels(this.store, record.id), links) });
    }
    return searchPages(pages, query);
  }

  /**
   * Every page of a workspace with its path, its Markdown and when it last changed, for a reader that needs the
   * workspace's documents as text, such as Visibility describing the brand. Pages in the Deleted list are left out.
   */
  pageTexts(groupId: string): (SearchablePage & { changedAt: number })[] {
    const records = this.store.listItems(groupId).filter((record) => record.kind === "page");
    const tree = this.pageTree(groupId, records);
    const links = linkLabels(this.store, groupId);
    return records.map((record) => ({
      id: record.id,
      name: record.name,
      path: tree.facts(record.id)?.path ?? record.name,
      markdown: blocksToMarkdown(this.store.pages.blocks(record.id), innerLabels(this.store, record.id), links),
      changedAt: record.updatedAt,
    }));
  }

  writePage(groupId: string, idOrName: string, markdown: string, by: string, revision?: number): WorkspaceItem {
    const record = this.resolve(groupId, idOrName, "page");
    return this.saveMarkdown(record, markdown, by, revision);
  }

  /** Replace one exact passage with another, on the newest version. */
  editPage(groupId: string, idOrName: string, find: string, replace: string, by: string): WorkspaceItem {
    const record = this.resolve(groupId, idOrName, "page");
    const markdown = this.markdownOf(record);
    if (find === "") throw new CatervasError(400, "Say which passage to replace.");
    const first = markdown.indexOf(find);
    if (first < 0) {
      const near = nearestPassage(markdown, find);
      const hint =
        near === null
          ? " Read it again; it may have changed."
          : near.kind === "spacing"
            ? ` The same words are there with other spaces, line breaks or quote marks, near: "${near.passage}". Copy the passage exactly as read_page gives it.`
            : ` The nearest line is: "${near.passage}". Read the page again and copy the passage exactly.`;
      throw new CatervasError(404, `That passage is not in "${record.name}".${hint}`);
    }
    if (markdown.indexOf(find, first + 1) >= 0) {
      throw new CatervasError(409, `That passage appears more than once in "${record.name}". Include more of the text around it so it appears only once.`);
    }
    const next = markdown.slice(0, first) + replace + markdown.slice(first + find.length);
    return this.saveMarkdown(record, next, by, record.revision);
  }

  appendToPage(groupId: string, idOrName: string, text: string, by: string): WorkspaceItem {
    const record = this.resolve(groupId, idOrName, "page");
    const markdown = this.markdownOf(record);
    const joined = markdown.trim() === "" ? text : `${markdown.replace(/\s+$/, "")}\n\n${text}`;
    return this.saveMarkdown(record, joined, by, record.revision);
  }

  /** A spreadsheet's tables, for an agent to change. An older spreadsheet that is not kept as tables is refused. */
  private book(groupId: string, idOrName: string): { record: ItemRecord; book: TableBook } {
    const record = this.resolve(groupId, idOrName, "spreadsheet");
    const book = parseBook(JSON.parse(record.content));
    if (!book) {
      throw new CatervasError(409, `"${record.name}" was saved in an older form that Catervas no longer reads. Make a new spreadsheet instead.`);
    }
    return { record, book };
  }

  /** Change a spreadsheet and save it on the version that was read. */
  private change(groupId: string, idOrName: string, by: string, edit: (book: TableBook) => TableBook): WorkspaceItem {
    const { record, book } = this.book(groupId, idOrName);
    return this.save(record, edit(book), by, record.revision);
  }

  readTable(groupId: string, idOrName: string, table?: string, offset?: number, limit?: number): TableRead & { revision: number } {
    const { record, book } = this.book(groupId, idOrName);
    return { ...readTable(book, table, offset, limit), revision: record.revision };
  }

  addRecords(groupId: string, idOrName: string, table: string | undefined, records: unknown[], by: string): { ids: string[]; revision: number } {
    let ids: string[] = [];
    const saved = this.change(groupId, idOrName, by, (book) => {
      const result = addRecords(book, table, records);
      ids = result.ids;
      return result.book;
    });
    return { ids, revision: saved.revision };
  }

  updateRecords(groupId: string, idOrName: string, table: string | undefined, records: unknown[], by: string): WorkspaceItem {
    return this.change(groupId, idOrName, by, (book) => updateRecords(book, table, records));
  }

  deleteRecords(groupId: string, idOrName: string, table: string | undefined, ids: string[], by: string): { deleted: number; revision: number } {
    let deleted = 0;
    const saved = this.change(groupId, idOrName, by, (book) => {
      const result = deleteRecords(book, table, ids);
      deleted = result.deleted;
      return result.book;
    });
    return { deleted, revision: saved.revision };
  }

  addField(groupId: string, idOrName: string, table: string | undefined, spec: { name?: unknown; type?: unknown; choices?: unknown }, by: string): WorkspaceItem {
    return this.change(groupId, idOrName, by, (book) => addField(book, table, spec));
  }

  changeField(
    groupId: string,
    idOrName: string,
    table: string | undefined,
    field: string,
    spec: { name?: unknown; type?: unknown; choices?: unknown },
    by: string,
  ): WorkspaceItem {
    return this.change(groupId, idOrName, by, (book) => changeField(book, table, field, spec));
  }

  addTable(groupId: string, idOrName: string, name: unknown, by: string): WorkspaceItem {
    return this.change(groupId, idOrName, by, (book) => addTable(book, name));
  }
}

/**
 * A name or id as an agent gave it, without the spaces at its ends and the characters that show as nothing, such as
 * a zero-width space. A Cato agent in the cloud sent "page_369e78794b" followed by a space and two zero-width spaces
 * (12 December 2026), so that its first read_page found nothing.
 */
export function withoutInvisible(given: string): string {
  return given.replace(/[\u200B-\u200D\u2060\uFEFF]/g, "").trim();
}
