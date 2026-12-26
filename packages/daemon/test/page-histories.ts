import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import Database from "better-sqlite3";
import { afterEach, expect, vi } from "vitest";
import { WorkspaceItems } from "../src/items.js";
import type { PageBlock } from "../src/page-markdown.js";
import { SITTING_MS } from "../src/page-store.js";
import type { SqlDatabase } from "../src/sql.js";
import { Store } from "../src/store.js";
import { tempHome } from "./helpers.js";

/*
 * Pages with made-up histories, and the data of earlier releases, for the tests of work on the whole history of pages.
 * Such work is held against the plain way, which reads each version on its own.
 */

const homes: string[] = [];
const stores: Store[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const store of stores.splice(0)) store.close();
  for (const home of homes.splice(0)) fs.rmSync(home, { recursive: true, force: true });
});

export const inside = (store: Store) =>
  store.pages as unknown as {
    db: SqlDatabase;
    listOf(pageId: string, number: number): string[] | null;
    writeBlocks(pageId: string, group: string, blocks: PageBlock[]): string[];
    record(pageId: string, entries: string[], name: string, by: string | null, now: number, fresh?: boolean): void;
  };

export function opened(file?: string): { store: Store; items: WorkspaceItems } {
  let at = file;
  if (at === undefined) {
    const home = tempHome();
    homes.push(home);
    at = path.join(home, "catervas.db");
  }
  const store = new Store(at);
  stores.push(store);
  return { store, items: new WorkspaceItems(store) };
}

export function workspace(store: Store, id = "grp_docs"): string {
  store.saveGroup({ id, ownerId: "local", name: `Docs ${id}`, connectors: [], skills: [], github: null } as never);
  return id;
}

const samples = path.join(path.dirname(fileURLToPath(import.meta.url)), "old-data");
/** The data of each earlier release that the repository holds. */
export const SAMPLES = fs.readdirSync(samples).filter((name) => name.endsWith(".sql.gz"));

export function openedSample(sample: string): { store: Store; items: WorkspaceItems } {
  const home = tempHome();
  homes.push(home);
  const file = path.join(home, "catervas.db");
  const db = new Database(file);
  db.pragma("foreign_keys = OFF");
  // The rows go in one by one, and each one waits for the disk otherwise.
  db.pragma("synchronous = OFF");
  db.exec(gunzipSync(fs.readFileSync(path.join(samples, sample))).toString("utf8"));
  db.close();
  return opened(file);
}

/** How many rows of `page_versions` are read while `work` runs. */
export async function versionRowsRead(store: Store, work: () => unknown): Promise<number> {
  const { db } = inside(store);
  const prepare = db.prepare.bind(db);
  let rows = 0;
  const spy = vi.spyOn(db, "prepare").mockImplementation((sql) => {
    const statement = prepare(sql);
    if (!/FROM page_versions/.test(sql)) return statement;
    return {
      run: (...values) => statement.run(...values),
      get: (...values) => {
        rows += 1;
        return statement.get(...values);
      },
      all: (...values) => {
        const found = statement.all(...values);
        rows += found.length;
        return found;
      },
    };
  });
  await work();
  spy.mockRestore();
  return rows;
}

// ---- Made-up histories -------------------------------------------------------------------------------------------

/** Numbers that are the same at each run, so that a history that fails can be made again. */
function numbers(seed: number) {
  let at = seed;
  const next = () => (at = (Math.imul(at, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff;
  const below = (most: number) => Math.floor(next() * most);
  return { below, one: <T>(list: readonly T[]): T => list[below(list.length)]!, chance: (of: number) => next() < of };
}
type Numbers = ReturnType<typeof numbers>;

export const text = (value: string, styles: Record<string, unknown> = {}) => ({ type: "text" as const, text: value, styles });
const WORDS = ["Bread first", "- cake later", "We open in May", "$5 and $x$", "* star", "1. one", "line\n", "a\nb", " end ", "# no heading"];

/** A block of any kind. Few words, so that pages share content, and the kinds that change how the ones beside them are written. */
function block({ one, below, chance }: Numbers, pages: string[], deep = 0): PageBlock {
  const type = one(["paragraph", "paragraph", "bulletListItem", "bulletListItem", "numberedListItem", "checkListItem", "toggleListItem", "heading", "quote", "codeBlock", "divider", "table", "empty", "raw", "page", "file"]);
  const words = [text(one(WORDS), chance(0.2) ? { bold: true } : {})];
  const link = chance(0.15) ? [{ type: "pageLink" as const, props: { pageId: one([...pages, "page_gone"]), name: "Old name" } }] : [];
  const children = deep < 3 && chance(0.25) ? { children: Array.from({ length: 1 + below(3) }, () => block({ one, below, chance }, pages, deep + 1)) } : {};
  if (type === "empty") return { type: "paragraph", content: [], ...children };
  if (type === "raw") return { type: "paragraph", content: [text("<b>as written</b>")], raw: "<b>as written</b>" };
  if (type === "page") return { type, props: { pageId: one([...pages, "page_gone"]) } };
  if (type === "file") return { type, props: { url: "https://example.com/a.pdf", name: chance(0.5) ? "a.pdf" : "" } };
  if (type === "divider") return { type };
  if (type === "heading") return { type, props: { level: 1 + below(4) }, content: words, ...children };
  if (type === "checkListItem") return { type, props: { checked: chance(0.5) }, content: words, ...children };
  if (type === "numberedListItem") return { type, ...(chance(0.2) && { props: { start: 4 } }), content: words, ...children };
  if (type === "codeBlock") return { type, props: { language: one(["text", "ts"]) }, content: [text("const a = 1;\n\n- b")] };
  if (type === "table") return { type, content: { type: "tableContent", headerRows: 1, rows: [{ cells: [words, [text("b")]] }, { cells: [[text("c")], link] }] } };
  return { type, content: [...words, ...link], ...children };
}

/** The blocks with one change: an edit, a new block, a block that goes, one that moves, or one that goes inside another. */
function changed(list: PageBlock[], numbersOf: Numbers, pages: string[]): PageBlock[] {
  const { below, one } = numbersOf;
  const out = structuredClone(list);
  const what = one(["edit", "add", "add", "remove", "move", "inside", "swap"]);
  if (out.length === 0 || what === "add") out.splice(below(out.length + 1), 0, block(numbersOf, pages));
  else if (what === "edit") out[below(out.length)] = block(numbersOf, pages);
  else if (what === "remove") out.splice(below(out.length), 1 + below(3));
  else if (what === "swap") out.reverse();
  else {
    const [moved] = out.splice(below(out.length), 1);
    if (what === "move" || out.length === 0) out.splice(below(out.length + 1), 0, moved!);
    else {
      const into = one(out);
      into.children = [...(into.children ?? []), moved!];
    }
  }
  return out;
}

/** Many changes to the pages of two workspaces, each at random. `check` runs before and after each page is removed for good. */
export function live(store: Store, items: WorkspaceItems, groups: string[], seed: number, steps: number, aroundRemoval: (group: string, remove: () => void) => void): void {
  const numbersOf = numbers(seed);
  const { below, one, chance } = numbersOf;
  const pages = new Map(groups.map((group) => [group, [] as string[]]));
  let now = 1_700_000_000_000;
  for (let step = 0; step < steps; step++) {
    const group = one(groups);
    const mine = pages.get(group)!;
    const by = one([null, "alice", "bob"]);
    now += chance(0.5) ? 1000 : SITTING_MS + 1;
    if (mine.length < 3 || chance(0.03)) {
      mine.push(items.createPage(group, `Page ${step}`, by ?? "alice", one(["", "- one\n- two\n\n* three", "Words.\n\n# Head\n\n1. a\n2. b"]), chance(0.4) ? one([...mine.filter((each) => !store.pages.isDeleted(each)), null]) : null).id);
      continue;
    }
    const id = one(mine);
    const deleted = store.pages.deletedRow(id);
    const name = store.getItem(id)!.name;
    const what = below(20);
    if (what === 0 && !deleted) items.remove(id);
    else if (what <= 2 && deleted) items.undelete(id);
    else if (what === 3 && deleted?.rootId === id) {
      aroundRemoval(group, () => items.removeForGood(id));
      pages.set(group, mine.filter((each) => store.getItem(each)));
    } else if (deleted) continue;
    else if (what === 4) store.pages.setEmoji(id, one(["🚀", null]), name, by, now);
    else if (what === 5) store.pages.renamed(id, name, by, now);
    else if (what <= 7) {
      const version = 1 + below(store.pages.info(id)!.version);
      if (version !== store.pages.info(id)!.version) items.restoreVersion(id, version, group, by);
    } else if (what === 8) {
      // A save that was undone leaves the page and its versions as they were.
      expect(() =>
        store.inTransaction(() => {
          store.pages.save(id, changed(store.pages.blocks(id), numbersOf, mine), name, by, now, chance(0.5));
          throw new Error("undone");
        }),
      ).toThrow("undone");
    } else if (what <= 11) {
      // Until 18 December 2026 a version could hold links to pages and pages inside it.
      const entries = inside(store).writeBlocks(id, group, changed(store.pages.blocks(id), numbersOf, mine));
      inside(store).record(id, entries, name, by, now);
    } else store.pages.save(id, changed(store.pages.blocks(id), numbersOf, mine), name, by, now, chance(0.2));
  }
}

/** A page with a version for each of `count` changes of its last line. */
export function longPage(store: Store, items: WorkspaceItems, group: string, name: string, count: number): string {
  const page = items.createPage(group, name, "alice", `# ${name}\n\nThe same line.\n\nThe last line.`);
  for (let version = 2; version <= count; version++) {
    const blocks = store.pages.blocks(page.id);
    store.pages.save(page.id, [...blocks.slice(0, -1), { type: "paragraph", content: [text(`${name}, line ${version}.`)] }], name, "alice", Date.now(), true);
  }
  return page.id;
}
