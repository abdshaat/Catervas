import { atOnce } from "./asker.js";
import { EventEmitter } from "node:events";
import { z } from "zod";
import { DEFAULT_OWNER } from "@catervas/core";
import { CatervasError } from "./errors.js";
import { holdsNothing, nearestPassage, placeOfPassage, searchSteps, searchWords, useWhenOf, withPassage, type KnowledgePage, type PageFound, type SearchablePage } from "./page-search.js";
import { newId } from "./names.js";
import type { ItemRecord, Store } from "./store.js";
import type { PageChange, VersionInfo } from "./page-store.js";
import { blocksToMarkdown, INNER_PAGE_MARK, keepUnchanged, markdownToBlocks, standAlone, type PageBlock } from "./page-markdown.js";
import { DESIGN_SYSTEMS_MAX, designSystemSearchText, openAddress, unusedDesignSystemName } from "./design-system.js";
import { type SnapshotStore, type Snapshot, type WhiteboardItem, sheetSearchText, type SheetItem, type SheetVersion } from "./sheet-store.js";
export type { WhiteboardItem, SheetItem, SheetVersion } from "./sheet-store.js";

/**
 * What a workspace holds besides its board of cards: documents, sheets and design systems (plan "Artifacts",
 * 19 December 2026). Slides and creatives (kind "design") left Catervas on 13 December 2026, and a step of the
 * database's layout deleted every one, with no copy. Spreadsheets and their folders left Catervas after them: the rows
 * kept from before stay in the database until a later step removes them, and nothing here gives them, so asked for by
 * id one is not found. A new sheet has kind "sheet", distinct from the old "spreadsheet".
 *
 * A design system's row (kind "design_system") only places it among the artifacts: it can sit inside a page or hold
 * pages, go to the Deleted list and be found by search. Its content stays in the Design System (design-system.ts), and
 * every page tool, read and save here refuses it, as it is not a page. The kind is always read from the row, never
 * from the id: some pages have ids that start with "doc_", and a workspace's first design system has "dsy_" and the
 * workspace's id.
 */
export type ItemKind = "page" | "design_system" | "sheet" | "whiteboard";
export type ItemChange = Pick<WorkspaceItem, "groupId" | "id" | "revision">;

/** The kinds of row that are artifacts. */
function isArtifact(record: Pick<ItemRecord, "kind"> | undefined): record is ItemRecord {
  return record !== undefined && (record.kind === "page" || record.kind === "design_system" || record.kind === "sheet" || record.kind === "whiteboard");
}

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

/**
 * An artifact as the sidebar lists it. `summaries` gives pages only. `artifacts` gives every kind.
 */
export interface WorkspaceItemSummary {
  id: string;
  kind: ItemKind;
  name: string;
  /** For a page: its emoji, or null when it has none. A design system has none: the dashboard draws its own symbol. */
  emoji?: string | null;
  /** The artifact it sits inside, a page or a design system, or null at the top level. */
  parentId?: string | null;
  /** Its name and the names of the artifacts it sits inside, from the top down, such as "Board/Design". */
  path?: string;
  /** Its place among the artifacts beside it (inside the same one, or at the top level), from 0. */
  position?: number;
  /** The current version of a page or sheet. */
  version?: number;
  /** When it was pinned, by a person or an agent. Left out when it is not pinned. */
  pinned?: number;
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
  /**
   * For a page: true when it is a guide of the Context center, a page for agents (owner, 20 December 2026). A guide
   * is not among the artifacts: the Context center lists it, and the Artifacts tree does not.
   */
  guide?: boolean;
  /** For a guide: true when Catervas refuses every change but an addition at its end, as for a decision log. */
  appendOnly?: boolean;
}

/** A page with its content. */
export interface WorkspaceItem extends WorkspaceItemSummary {
  groupId: string;
  revision: number;
  /** For a page in the Deleted list: who deleted it and when, and the page it went with (itself when it was the one deleted). */
  deleted?: { by: string | null; at: number; rootId: string };
  /** The page's Markdown and blocks. */
  content: PageContent;
}

/** Says that the pages for agents of a workspace moved into the Context center, which happens once. */
const guidesMovedKey = (groupId: string): string => `context-guides-moved/${groupId}`;

/** The most a page may hold, so one save cannot fill the disk. */
const MAX_CONTENT = 8 * 1024 * 1024;

/** What a page has beyond what every item has. */
interface PageFacts {
  emoji: string | null;
  parentId: string | null;
  path: string;
  position: number;
  version: number;
  pinned: number | null;
  changed?: PageChange;
}

/** An artifact in a workspace's Deleted list, as the dashboard lists it (stage 4). */
export interface DeletedPage {
  id: string;
  /** Only a page can open in the Deleted list. */
  kind: ItemKind;
  name: string;
  emoji: string | null;
  /** The page that was deleted, with which this one went; its own id when it is the one deleted. */
  rootId: string;
  /** For the one deleted: the artifact it sat inside, by id and name, or null at the top level or when that one is gone. */
  wasInside: { id: string; name: string } | null;
  /** For the one deleted: how many artifacts went with it, pages and design systems. */
  pagesInside: number;
  deletedBy: string | null;
  deletedAt: number;
  /** Deleted by someone else since the owner last looked at the Deleted list. */
  isNew: boolean;
}

/** A version of a page as the dashboard and agents read it. */
export interface PageVersion extends VersionInfo {
  content: PageContent;
  /** For the dashboard: the blocks of it, by id, whose content the page no longer has. */
  goneBlocks?: string[];
}

function summary(record: ItemRecord, page?: PageFacts): WorkspaceItemSummary {
  return {
    id: record.id,
    kind: "page",
    name: record.name,
    emoji: page?.emoji ?? null,
    parentId: page?.parentId ?? null,
    path: page?.path ?? record.name,
    position: page?.position ?? 0,
    version: page?.version ?? 1,
    ...(page && page.pinned !== null && { pinned: page.pinned }),
    ...(page?.changed && { changed: page.changed }),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    updatedBy: record.updatedBy,
  };
}

/**
 * A page's emoji, the artifact it sits inside, and its path through its parents, which may be pages or design systems.
 * The walk up stops at one it has seen already, so that a damaged chain cannot go round for ever.
 */
function pageFacts(store: Store, record: ItemRecord): PageFacts {
  const parentId = store.pages.parentOf(record.id);
  const names = [record.name];
  const seen = new Set([record.id]);
  for (let at = parentId; at !== null && !seen.has(at); at = store.pages.parentOf(at)) {
    seen.add(at);
    const parent = store.getItem(at);
    if (!isArtifact(parent)) break;
    names.unshift(parent.name);
  }
  const position = pagePositions(store, record.groupId).get(record.id) ?? 0;
  const info = store.pages.info(record.id);
  return { emoji: info?.emoji ?? null, parentId, path: names.join("/"), position, version: info?.version ?? 1, pinned: store.pages.pinnedAt(record.id) };
}

/**
 * Each artifact's place among the artifacts beside it, pages and design systems together, from 0: by its place in
 * `artifact_order`, and after those, by name. `records` is the workspace's items, sorted by name, when the caller has
 * them already; only its artifacts count.
 */
function pagePositions(
  store: Store,
  groupId: string,
  records = store.listItems(groupId),
  places = store.pages.placesIn(groupId),
): Map<string, number> {
  const known = store.pages.ordersIn(groupId);
  const pages = records.filter(isArtifact);
  const ids = new Set(pages.map((page) => page.id));
  const bySiblings = new Map<string | null, string[]>();
  for (const page of pages) {
    const parent = places.get(page.id)?.parentId ?? null;
    const key = parent !== null && ids.has(parent) ? parent : null;
    const beside = bySiblings.get(key);
    if (beside) beside.push(page.id);
    else bySiblings.set(key, [page.id]);
  }
  const out = new Map<string, number>();
  for (const siblings of bySiblings.values()) {
    // The sort is stable, so those of no known place keep the order by name.
    const sorted = [...siblings].sort((a, b) => (known.get(a) ?? Number.MAX_SAFE_INTEGER) - (known.get(b) ?? Number.MAX_SAFE_INTEGER));
    sorted.forEach((id, index) => out.set(id, index));
  }
  return out;
}

function summaryOf(store: Store, record: ItemRecord): WorkspaceItemSummary {
  const person = record.updatedBy === null ? store.workspaces.itemPerson(record.id) : null;
  const mark = record.kind === "page" ? store.workspaces.guideMark(record.id) : null;
  return {
    ...summary(record, record.kind === "page" ? pageFacts(store, record) : undefined),
    updatedByPerson: person,
    ...(mark && { guide: true, appendOnly: mark.appendOnly }),
  };
}

/** What a kind of item is called to a person. */
export function kindName(record: Pick<ItemRecord, "kind">): string {
  return record.kind;
}

function artifactName(record: ItemRecord): string {
  return record.kind === "design_system" ? "design system" : record.kind;
}

function full(record: ItemRecord, store: Store, content = pageContent(record, store)): WorkspaceItem {
  const deleted = record.kind === "page" ? store.pages.deletedRow(record.id) : null;
  return {
    ...summaryOf(store, record),
    groupId: record.groupId,
    revision: record.revision,
    ...(deleted && { deleted: { by: deleted.deletedBy, at: deleted.deletedAt, rootId: deleted.rootId } }),
    content,
  };
}

// Check the shapes used by the Markdown writer before any revision is stored.
// Keep the original blocks so editor-specific formatting survives the check.
const EditorText = z.object({ type: z.literal("text"), text: z.string(), styles: z.record(z.string(), z.unknown()) });
const EditorLine = z.array(z.union([
  EditorText,
  z.object({ type: z.literal("link"), href: z.string(), content: z.array(EditorText) }),
  z.object({ type: z.literal("formula"), props: z.object({ latex: z.string() }) }),
  z.object({
    type: z.literal("pageLink"),
    props: z.object({ pageId: z.string(), name: z.string().optional(), ref: z.string().optional() }),
  }),
]));
const EditorCell = z.union([EditorLine, z.object({ type: z.literal("tableCell"), content: EditorLine })]);
const EditorTable = z.object({ type: z.literal("tableContent"), rows: z.array(z.object({ cells: z.array(EditorCell) })) });
const EditorBlock = z.object({
  type: z.string().min(1),
  id: z.string().optional(),
  raw: z.string().optional(),
  props: z.record(z.string(), z.unknown()).optional(),
  content: z.union([z.string(), EditorLine, EditorTable]).optional(),
  children: z.array(z.unknown()).optional(),
});

function validBlocks(blocks: unknown[]): blocks is PageBlock[] {
  return blocks.every((block) => {
    const result = EditorBlock.safeParse(block);
    return result.success && (!result.data.children || validBlocks(result.data.children));
  });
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
  return { markdown: blocksToMarkdown(blocks), blocks: blocks.length > 0 ? blocks : null };
}

/** A line read_page gives under a page's text for each page inside it, such as "↳ Design", and the line read back. */
const INNER_LINE = /^[ \t]*↳(.+)$/;
const OLD_INNER_NAME = /^\[\[([^\]\n]+)\]\]$/;

/**
 * Markdown an agent wrote without the lines that name a page inside this one, such as "↳ Design", which read_page
 * gives under the text, or "↳ [[Design]]", as such a line was written until 18 December 2026. They only say which
 * pages sit inside, so they are left out when an agent gives them back. A line that names no page inside is text,
 * and so is any line inside a block of code.
 */
function withoutInnerLines(markdown: string, inside: { id: string; name: string }[]): string {
  if (inside.length === 0 || !markdown.includes(INNER_PAGE_MARK)) return markdown;
  const names = new Set(inside.flatMap((page) => [page.id, page.name, `${page.name} (${page.id})`]));
  let fence: string | null = null;
  return markdown
    .split("\n")
    .filter((line) => {
      const opens = /^[ \t]*(`{3,}|~{3,})/.exec(line);
      if (opens) {
        if (fence === null) fence = opens[1]![0]!;
        else if (opens[1]![0] === fence) fence = null;
        return true;
      }
      if (fence !== null) return true;
      // The spaces go first, because a pattern that looks for their end reads a long row of them again for each one.
      const name = INNER_LINE.exec(line)?.[1]?.trim();
      return name === undefined || !names.has((OLD_INNER_NAME.exec(name)?.[1] ?? name).trim());
    })
    .join("\n");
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
 * The pages of every workspace. Each belongs to one
 * workspace; whoever asks for one has already been checked to be allowed into
 * that workspace, by the dashboard's secret or by the agent's own.
 */
export class WorkspaceItems extends EventEmitter<{
  /** An item's content changed. */
  item: [item: ItemChange];
  /** An item was made, renamed or deleted in this workspace. */
  list: [groupId: string];
  /** A design system of this workspace was moved, deleted, brought back or removed for good, here. */
  designSystem: [groupId: string];
}> {
  constructor(private readonly store: Store) {
    super();
  }

  /**
   * A page's row, or undefined. A spreadsheet kept from before spreadsheets left Catervas is not given, so it is not
   * found by its id, its name or anything else here.
   */
  private pageRow(id: string): ItemRecord | undefined {
    const record = this.store.getItem(id);
    return record?.kind === "page" ? record : undefined;
  }

  /** A workspace's pages, as `pageRow` gives each: no spreadsheet kept from before, and no design system, is among them. */
  private pageRows(groupId: string, withDeleted = false): ItemRecord[] {
    return this.store.listItems(groupId, withDeleted).filter((record) => record.kind === "page");
  }

  /** An artifact's row, a page's or a design system's, or undefined. */
  private artifactRow(id: string): ItemRecord | undefined {
    const record = this.store.getItem(id);
    return isArtifact(record) ? record : undefined;
  }

  /** A workspace's artifacts, pages and design systems, by name. */
  private artifactRows(groupId: string, withDeleted = false): ItemRecord[] {
    return this.store.listItems(groupId, withDeleted).filter(isArtifact);
  }

  /** The dashboard was told that the workspace's list changed, as when a design system was made or renamed. */
  listChanged(groupId: string): void {
    this.emit("list", groupId);
  }

  /** One item's entry in the sidebar, as `summaries` gives it, or null when it is gone. */
  summaryOne(id: string): WorkspaceItemSummary | null {
    const record = this.artifactRow(id);
    if (!record) return null;
    if (record.kind === "sheet" || record.kind === "whiteboard") {
      if (this.store.pages.isDeleted(id)) return null;
      return { ...summary(record, pageFacts(this.store, record)), kind: record.kind, version: record.revision };
    }
    return this.summaries(record.groupId).find((each) => each.id === id) ?? null;
  }

  /**
   * What a design system holds changed: tell the open dashboards its new entry, with its new last change, as a saved
   * page or sheet does, so that the Artifacts place and Home move it up at once (owner, 20 December 2026). A design
   * system has no revision, so no dashboard reads it again because of this.
   */
  designSystemSaved(groupId: string, id: string): void {
    this.emit("item", { id, groupId, revision: 0 });
  }

  /**
   * The items of a workspace, each page with what someone other than `viewer` changed in it since `viewer` last saw it:
   * "" is the owner, as the dashboard shows it; an agent's name for that agent.
   */
  summaries(groupId: string, viewer = "", tree = this.pageTree(groupId)): WorkspaceItemSummary[] {
    const records = this.pageRows(groupId);
    const changes = this.store.pages.changesFor(groupId, viewer);
    const guides = this.store.workspaces.guideMarks(groupId);
    return records.map((record) => {
      const facts = tree.facts(record.id);
      const changed = changes.get(record.id);
      const mark = guides.get(record.id);
      return { ...summary(record, facts && changed ? { ...facts, changed } : facts), ...(mark && { guide: true, appendOnly: mark.appendOnly }) };
    });
  }

  /**
   * The guides of the Context center, in the order of the tree, each as `summaries` gives it (owner, 20 December 2026:
   * every agent-facing page goes to the Context center). A guide sits only inside another guide or at the top level.
   */
  guides(groupId: string, viewer = ""): WorkspaceItemSummary[] {
    return this.summaries(groupId, viewer).filter((each) => each.guide === true);
  }

  /** Whether a page is a guide of the Context center. */
  isGuide(id: string): boolean {
    return this.store.workspaces.guideMark(id) !== null;
  }

  /** The sidebar tree lists pages first, then sheets and design systems. Only pages have an emoji. */
  artifacts(groupId: string, viewer = "", withGuides = false): WorkspaceItemSummary[] {
    const tree = this.pageTree(groupId);
    const changed = new Map<string, number>();
    for (const row of this.store.designSystemCounts(groupId)) changed.set(row.system_id, Math.max(changed.get(row.system_id) ?? 0, row.changed_at));
    const others = this.artifactRows(groupId)
      .filter((record) => record.kind !== "page")
      .map((record): WorkspaceItemSummary => {
        const facts = tree.facts(record.id);
        return {
          id: record.id,
          kind: record.kind === "whiteboard" ? "whiteboard" : record.kind === "sheet" ? "sheet" : "design_system",
          ...(record.kind !== "design_system" && { version: record.revision }),
          name: record.name,
          emoji: null,
          parentId: facts?.parentId ?? null,
          path: facts?.path ?? record.name,
          position: facts?.position ?? 0,
          ...(facts && facts.pinned !== null && { pinned: facts.pinned }),
          createdAt: record.createdAt,
          updatedAt: Math.max(record.updatedAt, changed.get(record.id) ?? 0),
          updatedBy: record.kind === "design_system" ? null : record.updatedBy,
        };
      });
    // A guide belongs to the Context center, not to the Artifacts tree. The dashboard asks for them too, each marked as
    // a guide, so that it opens a guide's page and lists it in the Context center.
    return [...this.summaries(groupId, viewer, tree).filter((each) => withGuides || each.guide !== true), ...others];
  }

  /** The workspace of an artifact, a page or a design system, or null when there is none by that id. */
  workspaceOf(id: string): string | null {
    return this.artifactRow(id)?.groupId ?? null;
  }

  /** Whether an id is a page's or a design system's, as its row says, or null when it is neither. */
  kindOf(id: string): ItemKind | null {
    return (this.artifactRow(id)?.kind as ItemKind | undefined) ?? null;
  }

  /** One artifact's entry as `artifacts` gives it, or null when it is gone or in the Deleted list. */
  artifactSummary(id: string): WorkspaceItemSummary | null {
    const record = this.artifactRow(id);
    if (!record) return null;
    return this.artifacts(record.groupId).find((each) => each.id === id) ?? null;
  }

  /**
   * The artifacts of a workspace as a tree: for each its emoji, the artifact it sits inside,
   * its path and its place among those beside it. Worked out once for the whole workspace, with a guard against a chain
   * that goes round.
   */
  private pageTree(groupId: string) {
    const records = this.artifactRows(groupId);
    const places = this.store.pages.placesIn(groupId);
    const names = new Map(records.map((record) => [record.id, record.name]));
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
    const pins = this.store.pages.pinsIn(groupId);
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
              pinned: pins.get(id) ?? null,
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
    const record = this.pageRow(id);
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
   * Find a page by its id, or else by its exact name, as agents sometimes know one only by what it is called.
   * A page is also found by its path through the pages it sits inside, such as "Board/Design".
   */
  resolve(groupId: string, given: string, _kind?: ItemKind): ItemRecord {
    const idOrName = withoutInvisible(given);
    const byId = this.pageRow(idOrName);
    // A deleted page is not found by its id, its name or its path; the agent is told where it is.
    if (byId && byId.groupId === groupId && byId.kind === "page" && this.store.pages.isDeleted(byId.id)) throw this.inDeletedList(byId);
    const all = this.pageRows(groupId);
    let candidates = byId && byId.groupId === groupId ? [byId] : all.filter((item) => item.name === idOrName);
    const tree = this.pageTree(groupId);
    if (candidates.length === 0 && idOrName.includes("/")) {
      // A page's path through its parents. It may start with a page's id instead of its path, such as
      // "page_1a2b3c4d5e/Design" for the page "Design" inside that page.
      const parts = idOrName.split("/").map((part) => part.trim());
      const root = this.pageRow(parts[0]!);
      if (root && root.groupId === groupId && root.kind === "page" && !this.store.pages.isDeleted(root.id)) {
        parts.splice(0, 1, tree.facts(root.id)?.path ?? root.name);
      }
      const wanted = parts.join("/");
      candidates = all.filter((item) => tree.facts(item.id)?.path === wanted);
    }
    const matching = candidates;
    if (matching.length === 0) {
      const deleted = this.pageRows(groupId, true).find((each) => each.name === idOrName && this.store.pages.isDeleted(each.id));
      if (deleted) throw this.inDeletedList(deleted);
      throw new CatervasError(404, `This workspace has nothing called "${idOrName}". Use list_items to see what it has.`);
    }
    if (matching.length > 1) {
      // Pages of the same name in different places are usual, so the way to name each one is offered.
      const ways = matching.map((item) => `"${tree.facts(item.id)?.path ?? item.name}" (${item.id})`);
      throw new CatervasError(409, `More than one item is called "${idOrName}"; name it by its path through the pages it sits inside, or by its id: ${ways.join(", ")}.`);
    }
    return matching[0]!;
  }

  /** Said to an agent that names an artifact in the Deleted list with an artifact tool. */
  private artifactInDeletedList(record: ItemRecord): CatervasError {
    const word = record.kind === "page" ? "document" : artifactName(record);
    return new CatervasError(404, `The ${word} "${record.name}" (${record.id}) is in the Deleted list. To use it again, bring it back with delete_artifact and "restore": true.`);
  }

  /**
   * Find an artifact, a page or a design system, for the artifact tools (plan "Artifacts", 19 December 2026): by its
   * id, by a name that only one live artifact has, or by its path through the artifacts it sits inside, such as
   * "Plan/Brand". A design system is also found by its name in other letter cases, as the Design System's own tools
   * find it. The kind is the row's. One in the Deleted list is refused with words that say how to bring it back.
   */
  resolveArtifact(groupId: string, given: string): ItemRecord {
    const idOrName = withoutInvisible(given).trim();
    if (idOrName === "") throw new CatervasError(400, 'Name the artifact: its id, its name or its path, such as "Plan/Brand".');
    const byId = this.artifactRow(idOrName);
    if (byId && byId.groupId === groupId) {
      if (this.store.pages.isDeleted(byId.id)) throw this.artifactInDeletedList(byId);
      return byId;
    }
    const all = this.artifactRows(groupId);
    const tree = this.pageTree(groupId);
    let candidates = all.filter((each) => each.name === idOrName);
    if (candidates.length === 0) {
      const lower = idOrName.toLowerCase();
      candidates = all.filter((each) => each.kind === "design_system" && each.name.toLowerCase() === lower);
    }
    if (candidates.length === 0 && idOrName.includes("/")) {
      // A path may start with an artifact's id instead of its own path, such as "page_1a2b3c4d5e/Design".
      const parts = idOrName.split("/").map((part) => part.trim());
      const root = this.artifactRow(parts[0]!);
      if (root && root.groupId === groupId && !this.store.pages.isDeleted(root.id)) parts.splice(0, 1, tree.facts(root.id)?.path ?? root.name);
      const wanted = parts.join("/");
      candidates = all.filter((each) => tree.facts(each.id)?.path === wanted);
    }
    if (candidates.length === 0) {
      const deleted = this.artifactRows(groupId, true).find((each) => each.name === idOrName && this.store.pages.isDeleted(each.id));
      if (deleted) throw this.artifactInDeletedList(deleted);
      const kinds = all.some((each) => each.kind === "sheet") ? "document, sheet or design system" : "document or design system";
      throw new CatervasError(404, `This workspace has no ${kinds} called "${idOrName}". Use list_artifacts to see what it has.`);
    }
    if (candidates.length > 1) {
      const ways = candidates.map((each) => `"${tree.facts(each.id)?.path ?? each.name}" (${each.kind === "page" ? "document" : artifactName(each)}, ${each.id})`);
      throw new CatervasError(409, `More than one artifact is called "${idOrName}"; name it by its path through the artifacts it sits inside, or by its id: ${ways.join(", ")}.`);
    }
    return candidates[0]!;
  }

  /**
   * An artifact in a workspace's Deleted list, a page or a design system, by its id or its exact name, for
   * delete_artifact with "restore". Gives its id.
   */
  findDeletedArtifact(groupId: string, ref: string): string {
    const given = withoutInvisible(ref).trim();
    const deleted = this.deletedPages(groupId);
    const byId = deleted.find((each) => each.id === given);
    if (byId) return byId.id;
    const named = deleted.filter((each) => each.name === given);
    if (named.length === 1) return named[0]!.id;
    if (named.length > 1) {
      throw new CatervasError(409, `More than one artifact called "${given}" is in the Deleted list; name it by its id: ${named.map((each) => each.id).join(", ")}.`);
    }
    const live = this.artifactRow(given) ?? this.artifactRows(groupId).find((each) => each.name === given);
    if (live && live.groupId === groupId) throw new CatervasError(409, `"${live.name}" is not in the Deleted list.`);
    throw new CatervasError(404, `Nothing called "${given}" is in the Deleted list. Use list_artifacts with "deleted": true to see what is there.`);
  }

  /**
   * The artifacts inside an artifact, pages and design systems, or at the top level with null, in the order the
   * sidebar shows them.
   */
  private siblingOrder(groupId: string, parentId: string | null): string[] {
    const records = this.artifactRows(groupId);
    const places = this.store.pages.placesIn(groupId);
    const positions = pagePositions(this.store, groupId, records, places);
    return records
      .filter((each) => (places.get(each.id)?.parentId ?? null) === parentId)
      .map((each) => each.id)
      .sort((a, b) => (positions.get(a) ?? 0) - (positions.get(b) ?? 0));
  }

  private createSnapshot<T>(store: SnapshotStore<T>, groupId: string, name: string, data: unknown, by: string | null, parentId: string | null = null): Snapshot<T> {
    const clean = cleanName(name);
    if (parentId !== null) this.artifactRecord(parentId, groupId);
    // A snapshot is an artifact, so one asked for inside a guide of the Context center goes to the top of the artifacts.
    if (parentId !== null && this.isGuide(parentId)) parentId = null;
    const content = store.parse(data);
    const id = newId(store.kind);
    const item = this.store.inTransaction(() => {
      const record = this.store.insertItem({ id, groupId, kind: store.kind, name: clean, content: "", updatedBy: by }, DEFAULT_OWNER);
      if (parentId === null) this.store.pages.placeAtEnd(id);
      else this.store.pages.place(id, parentId, by);
      return store.save(record, content);
    });
    this.emit("list", groupId);
    return item;
  }

  private snapshotRecord(kind: "sheet" | "whiteboard", id: string, groupId?: string, revision?: number): ItemRecord {
    const record = this.artifactRecord(id, groupId);
    if (record.kind !== kind) throw new CatervasError(404, `This artifact is not a ${kind}.`);
    if (revision !== undefined && record.revision !== revision) throw stale(record);
    return record;
  }

  private saveSnapshot<T>(store: SnapshotStore<T>, record: ItemRecord, content: T, name: string, by: string | null): Snapshot<T> {
    const { id, groupId } = record;
    const item = this.store.inTransaction(() => {
      const saved = this.store.saveItemContent(id, "", by, record.revision);
      if (!saved) throw stale(this.artifactRecord(id, groupId));
      if (name !== record.name) this.store.renameItem(id, name);
      return store.save({ ...saved, name }, content);
    });
    if (name !== record.name) this.emit("list", groupId);
    this.emit("item", { id, groupId, revision: item.revision });
    return item;
  }

  createSheet(groupId: string, name: string, data: unknown, by: string | null, parentId: string | null = null): SheetItem {
    return this.createSnapshot(this.store.sheets, groupId, name, data, by, parentId);
  }

  readSheet(id: string, groupId?: string, version?: number): SheetItem {
    return this.store.sheets.read(this.snapshotRecord("sheet", id, groupId), version);
  }

  sheetVersions(id: string, groupId?: string): SheetVersion[] {
    return this.store.sheets.versions(this.snapshotRecord("sheet", id, groupId).id);
  }

  editSheet(id: string, revision: number, changes: unknown, by: string | null, groupId?: string): SheetItem {
    const record = this.snapshotRecord("sheet", id, groupId, revision);
    const content = this.store.sheets.parse(changes, this.store.sheets.read(record).content);
    return this.saveSnapshot(this.store.sheets, record, content, record.name, by);
  }

  renameSheet(id: string, name: string, groupId?: string, by: string | null = null): SheetItem {
    const record = this.snapshotRecord("sheet", id, groupId);
    const clean = cleanName(name);
    const current = this.store.sheets.read(record);
    return clean === record.name ? current : this.saveSnapshot(this.store.sheets, record, current.content, clean, by);
  }

  restoreSheet(id: string, version: number, revision: number, by: string | null, groupId?: string): SheetItem {
    const record = this.snapshotRecord("sheet", id, groupId, revision);
    if (version === record.revision) throw new CatervasError(409, `Version ${version} is the current version.`);
    const earlier = this.store.sheets.read(record, version);
    return this.saveSnapshot(this.store.sheets, record, earlier.content, earlier.name, by);
  }

  createWhiteboard(groupId: string, name: string, data: unknown, by: string | null, parentId: string | null = null): WhiteboardItem {
    return this.createSnapshot(this.store.whiteboards, groupId, name, data, by, parentId);
  }

  readWhiteboard(id: string, groupId?: string, version?: number): WhiteboardItem {
    return this.store.whiteboards.read(this.snapshotRecord("whiteboard", id, groupId), version);
  }

  whiteboardVersions(id: string, groupId?: string): SheetVersion[] {
    return this.store.whiteboards.versions(this.snapshotRecord("whiteboard", id, groupId).id);
  }

  editWhiteboard(id: string, revision: number, changes: unknown, by: string | null, groupId?: string): WhiteboardItem {
    const record = this.snapshotRecord("whiteboard", id, groupId, revision);
    const content = this.store.whiteboards.parse(changes, this.store.whiteboards.read(record).content);
    return this.saveSnapshot(this.store.whiteboards, record, content, record.name, by);
  }

  renameWhiteboard(id: string, name: string, groupId?: string, by: string | null = null): WhiteboardItem {
    const record = this.snapshotRecord("whiteboard", id, groupId);
    const clean = cleanName(name);
    const current = this.store.whiteboards.read(record);
    return clean === record.name ? current : this.saveSnapshot(this.store.whiteboards, record, current.content, clean, by);
  }

  restoreWhiteboard(id: string, version: number, revision: number, by: string | null, groupId?: string): WhiteboardItem {
    const record = this.snapshotRecord("whiteboard", id, groupId, revision);
    if (version === record.revision) throw new CatervasError(409, `Version ${version} is the current version.`);
    const earlier = this.store.whiteboards.read(record, version);
    return this.saveSnapshot(this.store.whiteboards, record, earlier.content, earlier.name, by);
  }

  /**
   * Make a page. It is a guide of the Context center when `guide` asks for one, when it goes inside a guide, or when
   * its first line starts with "Use when:", which marks a page that agents work from (owner, 20 December 2026). A guide
   * goes only inside another guide: one asked for inside an artifact goes to the top level of the Context center. A
   * page that is not a guide cannot go inside a guide.
   */
  createPage(groupId: string, name: string, by: string | null, markdown = "", inside: string | null = null, emoji: unknown = null, guide = false): WorkspaceItem {
    const clean = cleanName(name);
    const mark = cleanEmoji(emoji);
    // A page can also go inside a design system.
    let parent = inside === null ? null : this.artifactRecord(inside, groupId);
    const parentIsGuide = parent !== null && this.isGuide(parent.id);
    const isGuide = guide || parentIsGuide || useWhenOf(markdown) !== null;
    if (isGuide && parent !== null && !parentIsGuide) parent = null;
    const id = newId("page");
    const record = this.store.inTransaction(() => {
      // A new page goes after the pages beside it, at the top level or at the end of its parent.
      const made = this.store.insertItem({ id, groupId, kind: "page", name: clean, content: "", updatedBy: by }, DEFAULT_OWNER);
      this.store.pages.create(id, markdownToBlocks(by !== null && !isGuide ? withoutOwnName(markdown, clean) : markdown), clean, by, mark);
      if (parent) this.store.pages.place(id, parent.id, by);
      else this.store.pages.placeAtEnd(id);
      if (isGuide) this.store.workspaces.markGuides(groupId, [id], true);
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

  /**
   * Put new words in place of old ones that Catervas itself wrote, such as the workspace's name on the page "Welcome".
   * Only a page with that name, and a passage that still says exactly the old words, change. It counts as the person's
   * change, because they gave the workspace its new name.
   */
  replaceOwnWords(groupId: string, pageName: string, before: string, after: string): void {
    const words = (markdown: string) => blocksToMarkdown(markdownToBlocks(markdown)).trim();
    const old = words(before);
    for (const record of this.store.listItems(groupId)) {
      if (record.kind !== "page" || record.name !== pageName) continue;
      const blocks = this.store.pages.blocks(record.id);
      const at = blocks.findIndex((block) => blocksToMarkdown([block]).trim() === old);
      if (at < 0) continue;
      const next = blocks.map((block, index) => (index === at ? { ...block, content: markdownToBlocks(after)[0]!.content } : block));
      this.savePage(record, next, null);
    }
  }

  /**
   * Pin an artifact to the top of the Artifacts place and to Home, for everyone in the workspace, or take its pin
   * away. A pin is no change to the artifact: it makes no version, and its last change stays where it was.
   */
  setPinned(id: string, pinned: boolean, groupId?: string): void {
    const record = this.artifactRecord(id, groupId);
    this.store.pages.setPinned(record.id, record.groupId, pinned);
    this.emit("list", record.groupId);
  }

  /** The artifacts inside an artifact, pages and design systems, and those inside them, to any depth. */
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
   * Delete a page or a design system. It is not removed: it goes to the Deleted list with every artifact inside it,
   * keeping its versions or its sections, and leaves the artifact it sat in; `inside` says how many went with it
   * (stage 4).
   */
  remove(id: string, by: string | null = null): { inside: number } {
    const record = this.artifactRecord(id);
    let inside = 0;
    let systems = record.kind === "design_system";
    this.store.inTransaction(() => {
      const within = this.pagesInside(id);
      inside = within.length;
      systems ||= within.some((each) => this.artifactRow(each)?.kind === "design_system");
      this.store.pages.softDelete(id, within, by);
    });
    this.emit("list", record.groupId);
    if (systems) this.emit("designSystem", record.groupId);
    return { inside };
  }

  /**
   * Bring a page back from the Deleted list, with the artifacts that went with it, to the artifact it sat in, or to the
   * top level when that one is gone. `inside` says how many came back with it.
   */
  undelete(id: string, groupId?: string, by: string | null = null): { item: WorkspaceItem; inside: number } {
    const record = this.record(id, groupId, true);
    if (record.kind !== "page") throw new CatervasError(400, `"${record.name}" is not a page.`);
    const { inside } = this.bringBack(id, groupId, by);
    return { item: this.get(id), inside };
  }

  /**
   * Bring an artifact back from the Deleted list, a page or a design system, with those that went with it, to where it
   * sat, or to the top level when that one is gone. A design system that comes back with a name a live one has taken
   * gets a free name, such as "Brand 2", and none comes back when the workspace would then hold more than
   * DESIGN_SYSTEMS_MAX of them. `inside` says how many came back with it.
   */
  bringBack(id: string, groupId?: string, by: string | null = null): { id: string; kind: ItemKind; inside: number } {
    const record = this.artifactRecord(id, groupId, true);
    const word = artifactName(record);
    const row = this.store.pages.deletedRow(id);
    if (!row) throw new CatervasError(409, `The ${word} "${record.name}" is not in the Deleted list.`);
    // The design systems that would come back: this one, or those inside it that went with the same deleted one.
    const group = this.store.pages.deletedIn(record.groupId).filter((each) => each.rootId === row.rootId).map((each) => each.pageId);
    const coming = new Set([id]);
    for (let grew = true; grew; ) {
      grew = false;
      for (const each of group) {
        const parent = this.store.pages.parentOf(each);
        if (!coming.has(each) && parent !== null && coming.has(parent)) {
          coming.add(each);
          grew = true;
        }
      }
    }
    const systems = [...coming].map((each) => this.artifactRow(each)).filter((each): each is ItemRecord => each?.kind === "design_system");
    if (systems.length > 0) {
      const live = this.store.designSystems(record.groupId);
      if (live.length + systems.length > DESIGN_SYSTEMS_MAX) {
        throw new CatervasError(
          400,
          `A workspace holds at most ${DESIGN_SYSTEMS_MAX} design systems, and this one holds ${live.length}. Delete one first, then bring "${record.name}" back.`,
        );
      }
    }
    const back = this.store.inTransaction(() => {
      const taken = this.store.designSystems(record.groupId).map((each) => each.name);
      for (const system of systems) {
        const kept = this.store.designSystems(record.groupId, true).find((each) => each.id === system.id);
        if (!kept) continue;
        const name = unusedDesignSystemName(taken, kept.name);
        taken.push(name);
        if (name !== kept.name) this.store.putDesignSystem(record.groupId, { ...kept, name });
      }
      return this.store.pages.undelete(id, by);
    });
    this.emit("list", record.groupId);
    if (systems.length > 0) this.emit("designSystem", record.groupId);
    return { id, kind: record.kind as ItemKind, inside: back.pages.length - 1 };
  }

  /**
   * Remove an artifact in the Deleted list for good, with those that went with it: a page's versions and every stored
   * piece of text that nothing else uses, and a design system's sections, entries and comments. Only the owner does
   * this, from the dashboard; no agent tool can.
   */
  removeForGood(id: string): { removed: number } {
    const record = this.artifactRecord(id, undefined, true);
    const row = this.store.pages.deletedRow(id);
    if (!row || row.rootId !== id) {
      throw new CatervasError(409, `"${record.name}" is not a ${artifactName(record)} in the Deleted list, so it cannot be removed for good.`);
    }
    const gone = this.store.pages.deletedIn(record.groupId).filter((each) => each.rootId === id).map((each) => each.pageId);
    let systems = false;
    this.store.inTransaction(() => {
      for (const each of gone) {
        if (this.store.getItem(each)?.kind === "design_system") {
          this.store.deleteDesignSystem(record.groupId, each);
          systems = true;
        } else this.store.deleteItem(each);
      }
    });
    this.store.pages.sweep(record.groupId);
    this.emit("list", record.groupId);
    if (systems) this.emit("designSystem", record.groupId);
    return { removed: gone.length };
  }

  /**
   * A workspace's Deleted list: each artifact deleted, newest first, and after them those that went with them. Each
   * says whether it is a page or a design system.
   */
  deletedPages(groupId: string): DeletedPage[] {
    const rows = this.store.pages.deletedIn(groupId);
    const seenAt = this.store.pages.deletedSeenAt(groupId);
    const out: DeletedPage[] = [];
    const roots = rows.filter((row) => row.rootId === row.pageId);
    const ordered = [...roots, ...rows.filter((row) => row.rootId !== row.pageId)];
    for (const row of ordered) {
      const record = this.artifactRow(row.pageId);
      if (!record) continue;
      const root = row.rootId === row.pageId;
      const parent = root && row.parentId !== null ? this.artifactRow(row.parentId) : undefined;
      out.push({
        id: record.id,
        kind: record.kind as ItemKind,
        name: record.name,
        emoji: record.kind === "page" ? (this.store.pages.info(record.id)?.emoji ?? null) : null,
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

  /** A page in a workspace's Deleted list, by its id or its exact name, for undelete_page. A design system is not one. */
  findDeletedPage(groupId: string, ref: string): string {
    const deleted = this.deletedPages(groupId).filter((page) => page.kind === "page");
    const byId = deleted.find((page) => page.id === ref);
    if (byId) return byId.id;
    const named = deleted.filter((page) => page.name === ref);
    if (named.length === 1) return named[0]!.id;
    if (named.length > 1) {
      throw new CatervasError(409, `More than one page called "${ref}" is in the Deleted list; name it by its id: ${named.map((page) => page.id).join(", ")}.`);
    }
    const live = this.pageRow(ref) ?? this.pageRows(groupId).find((each) => each.name === ref);
    if (live && live.groupId === groupId && live.kind === "page") throw new CatervasError(409, `The page "${live.name}" is not in the Deleted list.`);
    throw new CatervasError(404, `No page called "${ref}" is in the Deleted list. Use list_items with "deleted" to see it.`);
  }

  /** The owner has looked at the Deleted list, so the pages deleted until now are no longer new. */
  deletedListSeen(groupId: string): void {
    this.store.pages.markDeletedSeen(groupId);
    this.emit("list", groupId);
  }

  // ---- Pages inside pages ----------------------------------------------------

  private pageRecord(id: string, groupId?: string, deleted = false): ItemRecord {
    const record = this.record(id, groupId, deleted);
    if (record.kind !== "page") throw new CatervasError(400, `"${record.name}" is a ${artifactName(record)}, not a page.`);
    return record;
  }

  /**
   * An artifact to move, delete or bring back, a page or a design system. One in the Deleted list is refused unless
   * `deleted` allows it.
   */
  private artifactRecord(id: string, groupId?: string, deleted = false): ItemRecord {
    const record = this.artifactRow(id);
    if (!record || (groupId !== undefined && record.groupId !== groupId)) {
      throw new CatervasError(404, `This workspace has nothing with the id "${id}".`);
    }
    if (!deleted && this.store.pages.isDeleted(id)) {
      const word = record.kind === "page" ? "" : `The ${artifactName(record)} `;
      throw new CatervasError(409, `${word}"${record.name}" is in the Deleted list, so it cannot be changed until it is brought back.`);
    }
    return record;
  }

  /**
   * Put a page inside another page or a design system, or at the top level with null. It moves with every artifact
   * inside it. Gives the page as it is then.
   */
  movePage(id: string, parentId: string | null, groupId?: string, before?: string | null, by: string | null = null): WorkspaceItem {
    this.pageRecord(id, groupId);
    this.move(id, parentId, groupId, before, by);
    return this.get(id);
  }

  /**
   * Put an artifact, a page or a design system, inside another, or at the top level with null, and with `before` just
   * before an artifact beside it there (null for after the last). It moves with every artifact inside it. One cannot
   * go inside itself or inside one that is inside it. Neither the artifact it leaves nor the one it joins gets a
   * version or counts as changed, so someone typing in either is not refused. A design system holds others only in
   * this tree: it has no text.
   */
  move(id: string, parentId: string | null, groupId?: string, before?: string | null, by: string | null = null): void {
    const record = this.artifactRecord(id, groupId);
    // Into a guide, it becomes a guide with every page inside it; out of the Context center into an artifact, it
    // becomes an artifact again. At the top level it stays where it is, in the Context center or among the artifacts.
    let toGuide: boolean | null = null;
    if (parentId !== null) {
      const parent = this.artifactRecord(parentId, record.groupId);
      if (parent.id === id || this.pagesInside(id).includes(parent.id)) {
        const target = parent.kind === "whiteboard" ? "whiteboard" : parent.kind === "sheet" ? "sheet" : "page or design system";
        throw new CatervasError(400, `"${record.name}" cannot go inside itself or inside a ${target} that is inside it.`);
      }
      const parentIsGuide = this.isGuide(parent.id);
      if (parentIsGuide !== this.isGuide(id)) toGuide = parentIsGuide;
      if (toGuide === true && record.kind !== "page") {
        const word = record.kind === "whiteboard" ? "a whiteboard" : record.kind === "sheet" ? "a sheet" : "a design system";
        throw new CatervasError(400, `"${record.name}" is ${word}, so it cannot go inside a guide of the Context center.`);
      }
    }
    if (toGuide !== null) {
      this.store.inTransaction(() => {
        this.setPlace(record, toGuide!, by);
        this.store.pages.place(id, parentId, by);
      });
      this.emit("list", record.groupId);
      return;
    }
    // The artifact it is to go before must sit beside it once it has moved.
    if (before !== undefined && before !== null && before !== id) {
      this.artifactRecord(before, record.groupId);
      if (this.store.pages.parentOf(before) !== parentId) {
        throw new CatervasError(400, `The one to put "${record.name}" before is not in the place it is moving to.`);
      }
    }
    this.store.inTransaction(() => {
      this.store.pages.place(id, parentId, by);
      if (before === undefined) return;
      // The artifacts beside it in the order the sidebar shows them, so that the order kept is the one the owner saw.
      this.store.pages.reorder(id, before, this.siblingOrder(record.groupId, parentId));
    });
    this.emit("list", record.groupId);
    if (record.kind === "design_system") this.emit("designSystem", record.groupId);
  }

  /**
   * Mark a page and every page inside it as guides of the Context center, or as artifacts again. A design system
   * inside goes to the top level of the artifacts, as no guide holds one. Runs inside the caller's transaction.
   */
  private setPlace(record: ItemRecord, guide: boolean, by: string | null): void {
    const pages: string[] = [record.id];
    for (const each of this.pagesInside(record.id)) {
      const row = this.artifactRow(each);
      if (row?.kind === "page") pages.push(each);
      // A sheet or a design system is an artifact, so it goes to the top of the artifacts.
      else if (row !== undefined && guide) this.store.pages.place(each, null, by);
    }
    this.store.workspaces.markGuides(record.groupId, pages, guide);
  }

  /**
   * Move a page, with every page inside it, to the top level of the Context center (`"context"`), where it becomes a
   * guide, or to the top level of the artifacts (`"artifacts"`). Its id, text and versions stay, so a page named by
   * its old id is still found. Gives how many pages moved.
   */
  moveToPlace(id: string, place: "context" | "artifacts", groupId?: string, by: string | null = null): { moved: number } {
    const record = this.pageRecord(id, groupId);
    const guide = place === "context";
    const pages = [record.id, ...this.pagesInside(record.id).filter((each) => this.artifactRow(each)?.kind === "page")];
    if (this.isGuide(record.id) === guide) return { moved: 0 };
    this.store.inTransaction(() => {
      this.setPlace(record, guide, by);
      this.store.pages.place(record.id, null, by);
    });
    this.emit("list", record.groupId);
    return { moved: pages.length };
  }

  /** Set whether a guide takes only additions at its end. */
  setAppendOnly(id: string, appendOnly: boolean, groupId?: string): WorkspaceItem {
    const record = this.pageRecord(id, groupId);
    if (!this.store.workspaces.setGuideAppendOnly(record.id, appendOnly)) {
      throw new CatervasError(400, `"${record.name}" is not a guide of the Context center, so it cannot be append-only.`);
    }
    this.emit("list", record.groupId);
    return this.get(record.id);
  }

  /**
   * Leave a new workspace out of that move: it has no page from before the guides. Without this, the first start after
   * the workspace was made made a guide of each document that an agent had given such a first line.
   */
  nothingToMove(groupId: string): void {
    this.store.setHostSetting(guidesMovedKey(groupId), String(Date.now()));
  }

  /**
   * Move each page whose first line starts with "Use when:" into the Context center, with every page inside it, once
   * for each workspace (owner, 20 December 2026). A page inside another that moves goes with it and keeps its place.
   * Gives the ids of the pages that moved at the top. A workspace done before is left alone, so a page a person moved
   * back to the artifacts stays there.
   */
  moveKnowledgePagesOnce(groupId: string): string[] {
    const key = guidesMovedKey(groupId);
    if (this.store.hostSetting(key) !== null) return [];
    const records = this.pageRows(groupId).filter((record) => !this.store.pages.isDeleted(record.id) && !this.isGuide(record.id));
    const first = this.store.pages.firstBlocksIn(groupId, 2);
    const knowledge = new Set(
      records.filter((record) => {
        const blocks = first.get(record.id) ?? [];
        return /use[\s*_]*when/i.test(JSON.stringify(blocks)) && useWhenOf(blocksToMarkdown(blocks)) !== null;
      }).map((record) => record.id),
    );
    // Only the highest of them move by name; those inside go with them.
    const topmost = [...knowledge].filter((id) => {
      const seen = new Set([id]);
      for (let at = this.store.pages.parentOf(id); at !== null && !seen.has(at); at = this.store.pages.parentOf(at)) {
        seen.add(at);
        if (knowledge.has(at)) return false;
      }
      return true;
    });
    this.store.inTransaction(() => {
      for (const id of topmost) {
        const record = this.pageRow(id)!;
        this.setPlace(record, true, "Catervas");
        const parent = this.store.pages.parentOf(id);
        if (parent !== null && !this.isGuide(parent)) this.store.pages.place(id, null, "Catervas");
      }
      this.store.setHostSetting(key, String(Date.now()));
    });
    if (topmost.length > 0) this.emit("list", groupId);
    return topmost;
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

  /** Save content the dashboard sends. It says which revision it started from. */
  saveFromDashboard(id: string, content: unknown, baseRevision: number): WorkspaceItem {
    const record = this.record(id);
    if (record.kind === "page") {
      const page = content as PageContent;
      if (typeof page?.markdown !== "string" || !(page.blocks === null || Array.isArray(page.blocks))) {
        throw new CatervasError(400, "A page is saved as its Markdown and its blocks.");
      }
      if (page.blocks !== null && !validBlocks(page.blocks)) {
        throw new CatervasError(400, "The page contains an invalid block. The last saved version is unchanged.");
      }
      // The editor's own blocks are kept as they are; without them the blocks are built from the Markdown. Either way
      // the page store makes them stand alone.
      const before = this.store.pages.blocks(record.id);
      const blocks =
        page.blocks !== null && page.blocks.length > 0 ? stillKeptLines(before, page.blocks) : markdownToBlocks(page.markdown);
      return this.savePage(record, blocks, null, baseRevision);
    }
    // Every item given out is a page (see `record`), so nothing else reaches this.
    throw new CatervasError(400, "Catervas saves pages only.");
  }

  /**
   * Store a page's blocks, as one change that a save started from an older revision cannot make. Every
   * change is recorded as a version; the owner's own saves are gathered into one for each sitting.
   */
  private savePage(record: ItemRecord, blocks: PageBlock[], by: string | null, baseRevision?: number): WorkspaceItem {
    if (JSON.stringify(blocks).length > MAX_CONTENT) {
      throw new CatervasError(413, "That is too large to save; a page may hold up to 8 MB.");
    }
    // The rule holds for agents; a person may change an append-only guide in the editor.
    if (by !== null) this.refuseUnlessAppended(record, blocksToMarkdown(blocks));
    const saved = this.store.inTransaction(() => {
      const bumped = this.store.saveItemContent(record.id, "", by, baseRevision);
      if (bumped) this.store.pages.save(record.id, blocks, bumped.name, by);
      return bumped;
    });
    if (!saved) throw stale(this.record(record.id));
    const item = full(saved, this.store);
    // A save changes only this item's entry in the sidebar, such as when it last changed, so the whole list of the
    // workspace is not sent again (scaling study, step 2); the entry goes with the note that the item changed.
    this.emit("item", item);
    return item;
  }

  /**
   * An append-only guide takes only text added at its end: what it held must stay the same, word for word (white
   * space at the end aside). Anything else is refused, with what to do instead.
   */
  private refuseUnlessAppended(record: ItemRecord, next: string): void {
    if (this.store.workspaces.guideMark(record.id)?.appendOnly !== true) return;
    const before = this.markdownOf(record).trimEnd();
    if (next.trimEnd().startsWith(before)) return;
    throw new CatervasError(
      409,
      `"${record.name}" is an append-only guide of the Context center: only text added at its end is kept. Add your text at its end with edit_artifact and \"append\", or with append_to_page.`,
    );
  }

  /** The Markdown of a page of this workspace by its id, its text alone, for a caller that just listed the page. */
  textOf(pageId: string): string {
    return this.store.pages.markdown(pageId);
  }

  /** A page's Markdown as it is now: its text alone. */
  private markdownOf(record: ItemRecord): string {
    return this.store.pages.markdown(record.id);
  }

  /** A page's Markdown as read_page gives it: its text, and under it a line for each page inside. */
  private readMarkdownOf(record: ItemRecord): string {
    const text = this.markdownOf(record);
    const lines = this.innerLines(record);
    return lines === "" ? text : text === "" ? lines : `${text}\n\n${lines}`;
  }

  /** The pages inside a page, in the order the sidebar shows them, with their names. A design system inside is left out. */
  private insideOf(record: ItemRecord): { id: string; name: string }[] {
    return this.siblingOrder(record.groupId, record.id).flatMap((id) => {
      const page = this.pageRow(id);
      return page ? [{ id, name: page.name }] : [];
    });
  }

  /**
   * The lines read_page gives under a page's text, one for each page inside it, in their order, such as "↳ Design".
   * A name two pages inside share is followed by the page's id, so that an agent can tell them apart. They are not
   * part of the text: the page stands alone, and the lines are left out when an agent gives them back.
   */
  private innerLines(record: ItemRecord): string {
    const inside = this.insideOf(record);
    const counts = new Map<string, number>();
    for (const page of inside) counts.set(page.name, (counts.get(page.name) ?? 0) + 1);
    return inside.map((page) => `${INNER_PAGE_MARK} ${counts.get(page.name) === 1 ? page.name : `${page.name} (${page.id})`}`).join("\n");
  }

  /**
   * Store what an agent wrote, keeping each block that says the same as before as that block. The lines that name the
   * pages inside are left out, and each name an agent wrote between double square brackets is plain text.
   */
  private saveMarkdown(record: ItemRecord, markdown: string, by: string, revision?: number): WorkspaceItem {
    const before = this.store.pages.blocks(record.id);
    const blocks = keepUnchanged(before, markdownToBlocks(withoutInnerLines(markdown, this.insideOf(record))));
    return this.savePage(record, blocks, by, revision);
  }

  /**
   * Store a page in which an agent changed one passage: only what is around the passage is read and stored
   * (page-part.ts), with the same result as `saveMarkdown`, which stores the page whenever that is in doubt.
   */
  private savePassage(record: ItemRecord, markdown: string, by: string): WorkspaceItem {
    const pages = this.store.pages;
    const plan = pages.planPart(record.id, withoutInnerLines(markdown, this.insideOf(record)));
    if (!plan) return this.saveMarkdown(record, markdown, by, record.revision);
    this.refuseUnlessAppended(record, plan.markdown);
    let saved: ItemRecord | undefined;
    try {
      saved = this.store.inTransaction(() => {
        const bumped = this.store.saveItemContent(record.id, "", by, record.revision);
        if (bumped) pages.savePart(record.id, plan, bumped.name, by);
        return bumped;
      });
    } catch {
      // Nothing of it stayed. The page is stored whole, or the error comes again from there.
      return this.saveMarkdown(record, markdown, by, record.revision);
    }
    if (!saved) throw stale(this.record(record.id));
    const item = full(saved, this.store, { markdown: plan.markdown, blocks: plan.blocks.length > 0 ? plan.blocks : null });
    this.emit("item", item);
    return item;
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
        markdown: this.readMarkdownOf(record),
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
   * (nothing). Used to note which version a change by an agent started from.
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

  /**
   * An earlier version of a page: its text, name and emoji as they were, and who made it and when. The version is kept
   * as it was made, but it is read standing alone: a link it held is the name of its page as it is now, and a page
   * inside it held a line for is left out.
   */
  readVersion(id: string, number: number, groupId?: string): PageVersion {
    return this.versionParts(id, number, groupId).version;
  }

  /** An earlier version for the dashboard, which marks in it what the page no longer has. */
  versionBesideCurrent(id: string, number: number): PageVersion {
    const { version, kept } = this.versionParts(id, number);
    return { ...version, goneBlocks: this.store.pages.blocksGoneSince(id, number, kept) };
  }

  private versionParts(id: string, number: number, groupId?: string): { version: PageVersion; kept: PageBlock[] } {
    const record = this.pageRecord(id, groupId, true);
    if (!Number.isInteger(number) || number < 1) throw new CatervasError(400, "A version is a whole number from 1.");
    const info = this.store.pages.version(record.id, number);
    const kept = info ? this.store.pages.versionBlocks(record.id, number) : null;
    if (!info || !kept) {
      const latest = this.store.pages.info(record.id)?.version ?? 1;
      throw new CatervasError(404, `"${record.name}" has no version ${number}. Its versions go from 1 to ${latest}.`);
    }
    const blocks = standAlone(kept, this.store.pages.namesIn(record.groupId));
    return { version: { ...info, content: { markdown: blocksToMarkdown(blocks), blocks: blocks.length > 0 ? blocks : null } }, kept };
  }

  /** Every version of a page, the oldest first, each with its Markdown as `readVersion` gives it (`PageStore.history`). */
  history(id: string, groupId?: string): Generator<VersionInfo & { markdown: string | null }> {
    return this.store.pages.history(this.pageRecord(id, groupId, true).id);
  }

  /**
   * Make a new version with an earlier version's text, name and emoji together, standing alone as `readVersion` reads
   * it. Nothing is lost: the versions after it stay, and the pages inside stay where they are, as they are not part of
   * the text. It asks nobody. Gives the page and the new version's number.
   */
  restoreVersion(id: string, number: number, groupId?: string, by: string | null = null): { item: WorkspaceItem; restored: number; version: number } {
    const record = this.pageRecord(id, groupId);
    const earlier = this.readVersion(record.id, number, groupId);
    if (by !== null) this.refuseUnlessAppended(record, earlier.content.markdown);
    const latest = this.store.pages.info(record.id)?.version ?? 1;
    if (number === latest) throw new CatervasError(409, `Version ${number} is the current version of "${record.name}", so there is nothing to restore.`);
    const before = this.store.pages.blocks(record.id);
    const kept = keepUnchanged(before, (earlier.content.blocks ?? []) as PageBlock[]);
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

  /** Run a change a person makes, so that what it saves keeps their name. */
  asPerson<T>(person: { id: string; name: string } | null, work: () => T): T {
    return this.store.asPerson(person, work);
  }

  /**
   * The owner has opened a page. Gives what someone else changed since the owner last saw it, if anything, and the
   * ids of the blocks of its text that are new since, and then records the page as seen as it is now.
   */
  seen(id: string): { change: PageChange | null; changedBlocks: string[] } {
    const record = this.pageRecord(id);
    const change = this.store.pages.changesFor(record.groupId, "").get(record.id) ?? null;
    const changedBlocks = change?.versions ? this.store.pages.blocksChangedSince(record.id, change.seenVersion) : [];
    this.store.pages.markSeen(record.id, "");
    if (change) this.emit("list", record.groupId);
    return { change, changedBlocks };
  }

  /** When to use each knowledge page, how long it is and whether it holds anything yet, as read for one revision of it. */
  private readonly knowledgeSizes = new Map<string, { stamp: string; useWhen: string; characters: number; empty: boolean }>();

  private markdownIfAny(id: string, write = () => this.store.pages.markdown(id)): string | null {
    try {
      return write();
    } catch (error) {
      console.error(`The page ${id} cannot be written as Markdown:`, error);
      return null;
    }
  }

  /**
   * The workspace's knowledge pages: those whose first line says when an agent should read them, such as "Use when:
   * writing to a client". Each comes with that line, its path and when it last changed, in the order of the pages'
   * paths. Only each page's first two blocks are read, so this is quick enough for every conversation's first message:
   * about 50 milliseconds for 500 pages.
   */
  knowledgePages(groupId: string): KnowledgePage[] {
    // Since 20 December 2026 the knowledge pages are the guides of the Context center; a guide with no "Use when"
    // line is listed with an empty one.
    const guides = this.store.workspaces.guideMarks(groupId);
    const records = this.pageRows(groupId).filter((record) => guides.has(record.id) && !this.store.pages.isDeleted(record.id));
    const tree = this.pageTree(groupId);
    const found: KnowledgePage[] = [];
    // Only a page whose first blocks hold the words "use when" can be a knowledge page, so only those are turned into
    // Markdown; and only the first line matters.
    let first: Map<string, PageBlock[]> | null = null;
    const read = this.store.pages.agentReadTimesIn(groupId);
    for (const record of records) {
      // This runs for each message of a thread, so each guide is read only once for each revision.
      const stamp = `${record.revision} ${record.updatedAt}`;
      let measured = this.knowledgeSizes.get(record.id);
      if (measured?.stamp !== stamp) {
        first ??= this.store.pages.firstBlocksIn(groupId, 2);
        const blocks = first.get(record.id) ?? [];
        const useWhen = (/use[\s*_]*when/i.test(JSON.stringify(blocks)) ? useWhenOf(this.markdownIfAny(record.id, () => blocksToMarkdown(blocks)) ?? "") : null) ?? "";
        const markdown = this.markdownIfAny(record.id);
        measured = { stamp, useWhen, characters: markdown?.length ?? 0, empty: markdown !== null && holdsNothing(markdown) };
        this.knowledgeSizes.set(record.id, measured);
      }
      found.push({
        id: record.id,
        name: record.name,
        path: tree.facts(record.id)?.path ?? record.name,
        useWhen: measured.useWhen,
        revision: record.revision,
        changedAt: record.updatedAt,
        characters: measured.characters,
        empty: measured.empty,
        readAt: read.get(record.id) ?? null,
      });
    }
    return found.sort((a, b) => a.path.localeCompare(b.path));
  }

  /**
   * The artifacts of a workspace that hold some words, best first, as search_pages gives them. Those in
   * the Deleted list are left out. Every page's Markdown is read for it, and kept, so that only the first search after a
   * start or a change writes it. A design system is read as the words of its sections (`designSystemSearchText`): its name, its
   * Overview, the notes of each section and the names, descriptions and uses of its items; it is found with its kind
   * and the address that opens it.
   */
  searchPages(groupId: string, query: string): { words: string[]; found: PageFound[] } {
    return atOnce(this.searchSteps(groupId, query));
  }

  /**
   * The same search, one page for each step, so that a search of many long pages gives other work its turn. With
   * `withGuides` false it leaves out the guides of the Context center, as the person's search does: they are for agents.
   */
  *searchSteps(groupId: string, query: string, withGuides = true): Generator<undefined, { words: string[]; found: PageFound[] }> {
    const marks = withGuides ? null : this.store.workspaces.guideMarks(groupId);
    const records = this.artifactRows(groupId).filter((record) => !marks?.has(record.id));
    const tree = this.pageTree(groupId);
    // A page whose name and stored text hold none of the words is never turned into Markdown at all.
    const words = searchWords(query);
    if (!words.length) return { words, found: [] };
    const holdsLower = (text: string) => words.some((word) => text.includes(word));
    const holds = (text: string) => holdsLower(text.toLowerCase());
    const sheets = new Set<string>();
    const boards = new Set<string>();
    const systems = new Set<string>();
    const { pages: store, sheets: sheetStore, whiteboards } = this.store;
    const all = new Set(records.map((record) => record.id));
    // Something can go away between two steps, or hold what cannot be written. The others are still found.
    const ifAny = (id: string, read: () => string) => this.markdownIfAny(id, read);
    const designSystems = () => designSystemSearchText(this.store, groupId);
    // One text at a time, which goes again before the next one is read. All texts together can be more than the memory.
    function* texts(): Generator<SearchablePage | null> {
      for (const record of records) {
        yield null;
        const { id, name } = record;
        const path = tree.facts(id)?.path ?? name;
        if (record.kind === "whiteboard") {
          const markdown = ifAny(id, () => {
            const { nodes, edges } = whiteboards.read(record).content;
            return [...nodes.map(n => n.label + " " + n.type), ...edges.map(e => e.label)].join("\n");
          });
          if (markdown === null || (!holds(path) && !holds(markdown))) continue;
          boards.add(id);
          yield { id, name, path, markdown };
        } else if (record.kind === "sheet") {
          const markdown = ifAny(id, () => sheetSearchText(sheetStore.read(record).content));
          if (markdown === null || (!holds(path) && !holds(markdown))) continue;
          sheets.add(id);
          yield { id, name, path, markdown };
        } else if (record.kind === "page") {
          // A page whose Markdown is kept is looked through as it is, which costs less than its stored text.
          if (!store.keepsMarkdown(id)) {
            if (!holds(path) && !holdsLower(store.storedText(groupId, id, all))) continue;
            if (!store.has(id)) continue;
          }
          const markdown = ifAny(id, () => store.markdown(id));
          if (markdown !== null) yield { id, name, path, markdown };
        }
      }
      for (const system of designSystems()) {
        const path = tree.facts(system.id)?.path ?? system.name;
        if (!holds(path) && !holds(system.markdown)) continue;
        systems.add(system.id);
        yield { id: system.id, name: system.name, path, markdown: system.markdown };
      }
    }
    const result = yield* searchSteps(texts(), query);
    const guides = this.store.workspaces.guideMarks(groupId);
    return {
      words: result.words,
      found: result.found.map((each) => {
        if (boards.has(each.id)) return { ...each, kind: "whiteboard" };
        if (sheets.has(each.id)) return { ...each, kind: "sheet" };
        if (systems.has(each.id)) return { ...each, kind: "design_system", open: openAddress(groupId, each.id) };
        return guides.has(each.id) ? { ...each, guide: true } : each;
      }),
    };
  }

  writePage(groupId: string, idOrName: string, markdown: string, by: string, revision?: number): WorkspaceItem {
    const record = this.resolve(groupId, idOrName, "page");
    const before = this.markdownIfAny(record.id) ?? "";
    // A document that already begins with its name keeps that heading, and so does a guide, which agents read as text.
    const kept = this.isGuide(record.id) || withoutOwnName(before, record.name) !== before;
    return this.saveMarkdown(record, kept ? markdown : withoutOwnName(markdown, record.name), by, revision);
  }

  /**
   * Replace one exact passage with another, on the newest version, as read_page gives it, so that a passage copied
   * with the lines of the pages inside is found too; those lines are left out again when it is saved. A passage that
   * differs only in the spaces inside its lines, as a row of a table does, is found as well.
   */
  editPage(groupId: string, idOrName: string, find: string, replace: string, by: string): WorkspaceItem {
    const record = this.resolve(groupId, idOrName, "page");
    const markdown = this.readMarkdownOf(record);
    if (find === "") throw new CatervasError(400, "Say which passage to replace.");
    const place = placeOfPassage(markdown, find);
    if (place === null) {
      const near = nearestPassage(markdown, find);
      const hint =
        near === null
          ? " Read it again; it may have changed."
          : near.kind === "spacing"
            ? ` The same words are there with other spaces, line breaks or quote marks, near: "${near.passage}". Copy the passage exactly as read_page gives it.`
            : ` The nearest line is: "${near.passage}". Read the page again and copy the passage exactly.`;
      throw new CatervasError(404, `That passage is not in "${record.name}".${hint}`);
    }
    if (place === "many") {
      throw new CatervasError(409, `That passage appears more than once in "${record.name}". Include more of the text around it so it appears only once.`);
    }
    return this.savePassage(record, withPassage(markdown, place, find, replace), by);
  }

  /** Add Markdown at the end of a page's text. */
  appendToPage(groupId: string, idOrName: string, text: string, by: string): WorkspaceItem {
    const record = this.resolve(groupId, idOrName, "page");
    const markdown = this.markdownOf(record);
    const joined = markdown.trim() === "" ? text : `${markdown.trimEnd()}\n\n${text}`;
    return this.savePassage(record, joined, by);
  }

}

/**
 * An agent's text without a first heading that only repeats the document's name, which stands above the text on every
 * screen and in every export. An emoji before the name, or bold, makes no other name of it.
 */
export function withoutOwnName(markdown: string, name: string): string {
  const text = markdown.trimStart();
  const end = text.indexOf("\n");
  const line = end < 0 ? text : text.slice(0, end);
  const plain = (words: string) => words.replace(/[*_`\\]/g, "").replace(/^[^\p{L}\p{N}]+/u, "").trim().toLowerCase();
  if (!/^#[ \t]/.test(line) || plain(line) === "" || plain(line) !== plain(name)) return markdown;
  return end < 0 ? "" : text.slice(end).trimStart();
}

/**
 * A name or id as an agent gave it, without the spaces at its ends and the characters that show as nothing, such as
 * a zero-width space. An agent sent "page_369e78794b" followed by a space and two zero-width spaces
 * (12 December 2026), so that its first read_page found nothing.
 */
export function withoutInvisible(given: string): string {
  return given.replace(/[\u200B-\u200D\u2060\uFEFF]/g, "").trim();
}
