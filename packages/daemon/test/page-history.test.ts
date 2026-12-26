import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WorkspaceItems } from "../src/items.js";
import type { PageBlock } from "../src/page-markdown.js";
import { SITTING_MS } from "../src/page-store.js";
import type { SqlDatabase } from "../src/sql.js";
import { Store } from "../src/store.js";
import { buildExport, exportSourceOf, type ExportParts, type ExportSource } from "../src/workspace-export.js";
import { tempHome } from "./helpers.js";

/*
 * Work on the whole history of pages: the workspace export, which gives every version as Markdown, and the removal of
 * the stored content that nothing uses. Both read each version once. What they give is held against the plain way,
 * which builds each version's list again (`readVersion`, and `usedPlainly` below).
 */

const homes: string[] = [];
const stores: Store[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const store of stores.splice(0)) store.close();
  for (const home of homes.splice(0)) fs.rmSync(home, { recursive: true, force: true });
});

const inside = (store: Store) =>
  store.pages as unknown as {
    db: SqlDatabase;
    listOf(pageId: string, number: number): string[] | null;
    writeBlocks(pageId: string, group: string, blocks: PageBlock[]): string[];
    record(pageId: string, entries: string[], name: string, by: string | null, now: number, fresh?: boolean): void;
  };

function opened(file?: string): { store: Store; items: WorkspaceItems } {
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

function workspace(store: Store, id = "grp_docs"): string {
  store.saveGroup({ id, ownerId: "local", name: `Docs ${id}`, connectors: [], skills: [], github: null } as never);
  return id;
}

const partsOf = (store: Store, items: WorkspaceItems) => ({ store, items, threads: () => [], jobBook: { summary: () => ({}) }, files: { list: () => [] } }) as unknown as ExportParts;
const exported = async (store: Store, items: WorkspaceItems, group: string, limit?: number): Promise<ExportSource> => exportSourceOf(partsOf(store, items), group, "Docs", [], limit);

/** Every version's Markdown as the page history shows it, each read on its own; "" for one that cannot be read. */
function readPlainly(items: WorkspaceItems, group: string, pageId: string): [number, string][] {
  return items.versions(pageId, group).map(({ number }) => {
    try {
      return [number, items.readVersion(pageId, number, group).content.markdown];
    } catch {
      return [number, ""];
    }
  });
}

/** The content that the pages of a workspace use, with each version's list built again from the whole list before it. */
function usedPlainly(store: Store, group: string): Set<string> {
  const { db } = inside(store);
  const used = new Set((db.prepare(`SELECT b.hash FROM page_blocks b JOIN workspace_items i ON i.id = b.page_id WHERE i.group_id = ?`).all(group) as { hash: string }[]).map((row) => row.hash));
  for (const { id, number } of db.prepare(`SELECT v.page_id AS id, v.number FROM page_versions v JOIN workspace_items i ON i.id = v.page_id WHERE i.group_id = ?`).all(group) as { id: string; number: number }[]) {
    for (const entry of inside(store).listOf(id, number) ?? []) used.add(entry.slice(entry.indexOf(":") + 1));
  }
  return used;
}

const storedIn = (store: Store, group: string) => (inside(store).db.prepare(`SELECT hash FROM page_objects WHERE group_id = ?`).all(group) as { hash: string }[]).map((row) => row.hash).sort();

/** How many rows of `page_versions` are read while `work` runs. */
async function versionRowsRead(store: Store, work: () => unknown): Promise<number> {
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

const text = (value: string, styles: Record<string, unknown> = {}) => ({ type: "text" as const, text: value, styles });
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
function live(store: Store, items: WorkspaceItems, groups: string[], seed: number, steps: number, aroundRemoval: (group: string, remove: () => void) => void): void {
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

describe("made-up histories", () => {
  it.each([1, 2, 3, 4])("keep the same content and give the same text as each version read on its own (history %i)", async (seed) => {
    const { store, items } = opened();
    const groups = [workspace(store, "grp_one"), workspace(store, "grp_two")];
    let removals = 0;
    live(store, items, groups, seed, 500, (group, remove) => {
      const stored = storedIn(store, group);
      remove();
      removals += 1;
      const used = usedPlainly(store, group);
      expect(storedIn(store, group)).toEqual(stored.filter((hash) => used.has(hash)));
    });
    expect(removals).toBeGreaterThan(0);
    let versions = 0;
    for (const group of groups) {
      const pages = items.summaries(group);
      const { pages: out } = await exported(store, items, group);
      expect(out.map((page) => page.id)).toEqual(pages.map((page) => page.id));
      for (const page of out) {
        expect(page.versions.map((version) => [version.number, version.markdown])).toEqual(readPlainly(items, group, page.id));
        versions += page.versions.length;
      }
      // What is stored and used by nothing goes, and all that a version uses stays.
      const used = usedPlainly(store, group);
      const expected = storedIn(store, group).filter((hash) => used.has(hash));
      store.pages.sweep(group);
      expect(storedIn(store, group)).toEqual(expected);
    }
    expect(versions).toBeGreaterThan(200);
  });

  const samples = path.join(path.dirname(fileURLToPath(import.meta.url)), "old-data");
  it.each(fs.readdirSync(samples).filter((name) => name.endsWith(".sql.gz")))("hold for the data of an earlier release (%s)", async (sample) => {
    const home = tempHome();
    homes.push(home);
    const file = path.join(home, "catervas.db");
    const db = new Database(file);
    db.pragma("foreign_keys = OFF");
    // The rows go in one by one, and each one waits for the disk otherwise.
    db.pragma("synchronous = OFF");
    db.exec(gunzipSync(fs.readFileSync(path.join(samples, sample))).toString("utf8"));
    db.close();
    const { store, items } = opened(file);
    let versions = 0;
    for (const { spec } of store.listGroups()) {
      const { pages } = await exported(store, items, spec.id);
      for (const page of pages) {
        expect(page.versions.map((version) => [version.number, version.markdown])).toEqual(readPlainly(items, spec.id, page.id));
        versions += page.versions.length;
      }
      const used = usedPlainly(store, spec.id);
      const expected = storedIn(store, spec.id).filter((hash) => used.has(hash));
      store.pages.sweep(spec.id);
      expect(storedIn(store, spec.id)).toEqual(expected);
    }
    expect(versions).toBeGreaterThan(0);
  });
});

/** A page with a version for each of `count` changes of its last line. */
function longPage(store: Store, items: WorkspaceItems, group: string, name: string, count: number): string {
  const page = items.createPage(group, name, "alice", `# ${name}\n\nThe same line.\n\nThe last line.`);
  for (let version = 2; version <= count; version++) {
    const blocks = store.pages.blocks(page.id);
    store.pages.save(page.id, [...blocks.slice(0, -1), { type: "paragraph", content: [text(`${name}, line ${version}.`)] }], name, "alice", Date.now(), true);
  }
  return page.id;
}

describe("a long history", () => {
  it("is read once when another page is removed for good", async () => {
    const { store, items } = opened();
    const group = workspace(store);
    longPage(store, items, group, "Long", 120);
    const gone = items.createPage(group, "Gone", "alice", "Only here.");
    items.remove(gone.id);
    expect(await versionRowsRead(store, () => items.removeForGood(gone.id))).toBeLessThanOrEqual(2 * 120);
  });

  it("is read once by an export", async () => {
    const { store, items } = opened();
    const group = workspace(store);
    longPage(store, items, group, "Long", 120);
    // Once for who made each version and when, and once for its text.
    expect(await versionRowsRead(store, () => exported(store, items, group))).toBeLessThanOrEqual(3 * 120);
  });
});

describe("a damaged version", () => {
  /** Two pages, one with a change (version 5 of 60) that cannot be read. */
  const damaged = () => {
    const { store, items } = opened();
    const group = workspace(store);
    const bad = longPage(store, items, group, "Bad", 60);
    longPage(store, items, group, "Good", 3);
    inside(store).db.prepare(`UPDATE page_versions SET list = ? WHERE page_id = ? AND number = 5`).run(Buffer.from("not packed"), bad);
    return { store, items, group, bad };
  };

  it("is given without its text, and so are those that need it, until the next whole list", async () => {
    const { store, items, group, bad } = damaged();
    const page = (await exported(store, items, group)).pages.find((each) => each.id === bad)!;
    expect(page.versions.map((version) => [version.number, version.markdown])).toEqual(readPlainly(items, group, bad));
    expect(page.versions.filter((version) => version.markdown === "").map((version) => version.number)).toEqual(Array.from({ length: 46 }, (_, at) => 50 - at));
  });

  it("never lets content go, as what it used is not known", () => {
    const { store, items, group } = damaged();
    const gone = items.createPage(group, "Gone", "alice", "Only here.");
    items.remove(gone.id);
    const before = storedIn(store, group);
    expect(() => items.removeForGood(gone.id)).toThrow();
    expect(storedIn(store, group)).toEqual(before);
  });
});

/** How many turns other work gets while `work` runs. */
async function turnsDuring(work: () => Promise<unknown>): Promise<number> {
  let turns = 0;
  let done = false;
  const other = () => {
    turns += 1;
    if (!done) setImmediate(other);
  };
  setImmediate(other);
  await work();
  done = true;
  return turns;
}

describe("an export", () => {
  it("gives other work a turn between pages", async () => {
    const { store, items } = opened();
    const group = workspace(store);
    for (let at = 0; at < 8; at++) items.createPage(group, `Page ${at}`, "alice", "Words.");
    const source = await exported(store, items, group);
    expect(await turnsDuring(() => exported(store, items, group))).toBeGreaterThanOrEqual(8);
    // Its files are written in the same way, and the history is one list whatever the number of pages.
    let built: Awaited<ReturnType<typeof buildExport>> | undefined;
    expect(await turnsDuring(async () => (built = await buildExport(source, new Date(0))))).toBeGreaterThanOrEqual(8);
    const historyOf = (files: Map<string, Uint8Array>) => Buffer.from(files.get("pages/history.json")!).toString("utf8");
    const listed = source.pages.map(({ id, path, versions }) => ({ id, path, versions }));
    expect(historyOf(built!.files)).toBe(`${JSON.stringify(listed, null, 2)}\n`);
    expect(historyOf((await buildExport({ ...source, pages: [] }, new Date(0))).files)).toBe("[]\n");
  });

  /** Makes every look at the clock a long time after the last, so that an export gives others a turn after each version. */
  const slowClock = () => {
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => (now += 1000));
  };

  it("holds each page as it was at one moment, when pages change and go while it runs", async () => {
    const { store, items } = opened();
    const group = workspace(store);
    const [first, second, third] = ["A", "B", "C"].map((name) => longPage(store, items, group, name, 20));
    const texts = new Map([first!, second!].map((id) => [id, readPlainly(items, group, id)]));
    slowClock();
    const making = exported(store, items, group);
    // After a few turns the first page's versions are half made. It goes for good, the second changes and the third goes.
    for (let at = 0; at < 5; at++) await new Promise((resolve) => setImmediate(resolve));
    for (const id of [first!, third!]) {
      items.remove(id);
      items.removeForGood(id);
    }
    store.pages.save(second!, [{ type: "paragraph", content: [text("Changed meanwhile.")] }], "B", "bob", Date.now(), true);
    const { pages } = await making;
    expect(pages.map((page) => page.id)).toEqual([first, second]);
    const given = (id: string) => pages.find((page) => page.id === id)!.versions.map((version) => [version.number, version.markdown]);
    expect(given(first!)).toEqual(texts.get(first!));
    expect(given(second!)).toEqual([[21, "Changed meanwhile."], ...texts.get(second!)!]);
    expect(pages[1]!.markdown).toBe("Changed meanwhile.");
  });

  it("fails when its workspace is deleted while it runs, so that no empty export takes the place of a full one", async () => {
    const { store, items } = opened();
    const group = workspace(store);
    for (const name of ["A", "B", "C"]) items.createPage(group, name, "alice", "Words.");
    const making = exported(store, items, group);
    store.deleteGroup(group);
    await expect(making).rejects.toMatchObject({ status: 404 });
  });

  it("stops at the page that makes it too large, and does not read the rest", async () => {
    const { store, items } = opened();
    const group = workspace(store);
    for (let at = 0; at < 10; at++) items.createPage(group, `Page ${at}`, "alice", "x".repeat(1000));
    const read = vi.spyOn(items, "history");
    await expect(exported(store, items, group, 7000)).rejects.toMatchObject({ status: 413, message: expect.stringContaining("too much text") });
    expect(read).toHaveBeenCalledTimes(3);
  });
});
