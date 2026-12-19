import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { WorkspaceItems } from "../src/items.js";
import { canonical, fingerprint, pack } from "../src/page-store.js";
import { Store, STANDALONE_PAGES_STEP } from "../src/store.js";
import { tempHome } from "./helpers.js";

/*
 * Every page stands alone (owner, 18 December 2026). The first start after the step that makes `artifact_order`
 * keeps the order of the pages, turns each link between pages into the plain name of its page, drops the lines of
 * the pages inside from each page's text, and empties `page_links`, once, with the database copied first. Old
 * versions keep what they held, and are read and restored standing alone.
 */

type RawBlock = { id: string; type: string; props?: Record<string, unknown>; content?: unknown[]; children?: RawBlock[] };

const text = (value: string) => ({ type: "text", text: value, styles: {} });
const link = (pageId: string, name: string) => ({ type: "pageLink", props: { pageId, name } });
const pageLine = (id: string, pageId: string): RawBlock => ({ id, type: "page", props: { pageId } });
const paragraph = (id: string, ...content: unknown[]): RawBlock => ({ id, type: "paragraph", content });

/**
 * Write a page's blocks straight into the database, as Catervas kept them before 18 December 2026, and give the list
 * of entries a version of them keeps.
 */
function putBlocks(db: Database.Database, groupId: string, pageId: string, blocks: RawBlock[]): string[] {
  db.prepare(`DELETE FROM page_blocks WHERE page_id = ?`).run(pageId);
  const insert = db.prepare(`INSERT INTO page_blocks (id, page_id, parent_id, position, kind, hash) VALUES (?, ?, ?, ?, ?, ?)`);
  const keep = db.prepare(`INSERT OR IGNORE INTO page_objects (group_id, hash, data) VALUES (?, ?, ?)`);
  const entries: string[] = [];
  let position = 0;
  const walk = (list: RawBlock[], parent: string | null, depth: number) => {
    for (const block of list) {
      const stored = canonical({ type: block.type, ...(block.props && { props: block.props }), ...(block.content && { content: block.content }) });
      const hash = fingerprint(stored);
      keep.run(groupId, hash, pack(stored));
      insert.run(`${pageId}/${block.id}`, pageId, parent === null ? null : `${pageId}/${parent}`, position++, block.type, hash);
      entries.push(`${depth}:${hash}`);
      walk(block.children ?? [], block.id, depth + 1);
    }
  };
  walk(blocks, null, 0);
  return entries;
}

/** The names of the pages inside a page, or at the top level with null, in the order the sidebar shows them. */
function order(items: WorkspaceItems, groupId: string, parentId: string | null): string[] {
  return items
    .summaries(groupId)
    .filter((each) => (each.parentId ?? null) === parentId)
    .sort((a, b) => a.position! - b.position!)
    .map((each) => each.name);
}

const homes: string[] = [];
afterEach(() => {
  for (const home of homes.splice(0)) fs.rmSync(home, { recursive: true, force: true });
});

/**
 * A database as Catervas left it before 18 December 2026: the pages inside Board ordered by their lines in its text,
 * the top level ordered by `page_top_order` for some pages and by name for the others, a page linking to others, and
 * a page deleted from inside Board with the block its line followed.
 */
function oldDatabase() {
  const home = tempHome();
  homes.push(home);
  const file = path.join(home, "catervas.db");
  const store = new Store(file);
  for (const id of ["grp_s", "grp_t"]) store.saveGroup({ id, ownerId: "local", name: id, connectors: [], skills: [], github: null } as never);
  const items = new WorkspaceItems(store);
  const make = (name: string, inside: string | null = null, groupId = "grp_s") => items.createPage(groupId, name, "alice", "", inside).id;
  const zeta = make("Zeta");
  const alpha = make("Alpha");
  const mid = make("Mid");
  const board = make("Board");
  const linker = make("Linker");
  const childC = make("Child C", board);
  const gone = make("Gone child", board);
  const childA = make("Child A", board);
  const childB = make("Child B", board);
  const lost = make("Lost child", board);
  const grand = make("Grand", childA);
  const elsewhere = make("Elsewhere page", null, "grp_t");
  items.remove(gone, "alice");
  items.remove(lost, "alice");
  for (const each of items.summaries("grp_s")) items.seen(each.id);
  store.close();

  const db = new Database(file);
  // Before the step, nothing was kept in artifact_order: the order was in the parents' blocks and in page_top_order.
  db.exec(`DELETE FROM artifact_order`);
  putBlocks(db, "grp_s", board, [
    paragraph("intro", text("Intro")),
    pageLine("line-c", childC),
    paragraph("between", text("Between")),
    pageLine("line-a", childA),
    pageLine("line-b", childB),
  ]);
  putBlocks(db, "grp_s", childA, [pageLine("line-grand", grand)]);
  // The deleted page's line followed the paragraph "Between"; the other's line followed a block no longer there.
  db.prepare(`UPDATE page_deleted SET after_block = 'between' WHERE page_id = ?`).run(gone);
  db.prepare(`UPDATE page_deleted SET after_block = 'no-such-block' WHERE page_id = ?`).run(lost);
  const insertTop = db.prepare(`INSERT INTO page_top_order (page_id, position) VALUES (?, ?)`);
  [mid, zeta, alpha].forEach((id, index) => insertTop.run(id, index));
  const linkerBlocks = [
    paragraph("p", text("See "), link(alpha, "Old alpha"), text(" and "), link(elsewhere, "Elsewhere page"), text(" and "), link("page_missing", "Missing page"), text(".")),
    { id: "list", type: "bulletListItem", content: [text("Item")], children: [pageLine("odd", grand)] },
  ];
  const entries = putBlocks(db, "grp_s", linker, linkerBlocks);
  // The linking page's second version, made before the changeover, holds the links.
  db.prepare(
    `INSERT INTO page_versions (page_id, number, made_by, made_at, touched_at, name, emoji, whole, list) VALUES (?, 2, 'alice', 5000, 5000, 'Linker', NULL, 1, ?)`,
  ).run(linker, pack(JSON.stringify(entries)));
  db.prepare(`UPDATE pages SET version = 2 WHERE id = ?`).run(linker);
  db.prepare(`UPDATE page_seen SET version = 2 WHERE page_id = ? AND viewer = ''`).run(linker);
  db.prepare(`INSERT INTO page_links (page_id, target_id, position) VALUES (?, ?, 0)`).run(linker, alpha);
  const before = db.prepare(`SELECT id, revision, updated_at FROM workspace_items ORDER BY id`).all();
  const versions = db.prepare(`SELECT page_id, number FROM page_versions ORDER BY page_id, number`).all();
  const objects = (db.prepare(`SELECT COUNT(*) AS n FROM page_objects`).get() as { n: number }).n;
  db.pragma(`user_version = ${STANDALONE_PAGES_STEP}`);
  db.close();
  return { file, ids: { zeta, alpha, mid, board, linker, childC, gone, childA, childB, lost, grand }, before, versions, objects };
}

describe("the changeover to pages that stand alone", () => {
  it("keeps the order of every page, nested pages and a reordered top level included", () => {
    const old = oldDatabase();
    const store = new Store(old.file);
    const items = new WorkspaceItems(store);
    // page_top_order first, then the pages without a row, by name.
    expect(order(items, "grp_s", null)).toEqual(["Mid", "Zeta", "Alpha", "Board", "Linker"]);
    // The pages inside Board by where their lines sat in its text, and the pages inside those.
    expect(order(items, "grp_s", old.ids.board)).toEqual(["Child C", "Child A", "Child B"]);
    expect(order(items, "grp_s", old.ids.childA)).toEqual(["Grand"]);
    store.close();
  });

  it("turns links into names and drops the lines of pages inside, with no version, no change mark and a copy first", () => {
    const old = oldDatabase();
    const store = new Store(old.file);
    const items = new WorkspaceItems(store);
    // The copy holds the database as it was.
    const copy = `${old.file}.before-standalone-pages`;
    expect(fs.existsSync(copy)).toBe(true);
    const kept = new Database(copy, { readonly: true });
    expect((kept.prepare(`SELECT COUNT(*) AS n FROM page_links`).get() as { n: number }).n).toBe(1);
    expect((kept.prepare(`SELECT COUNT(*) AS n FROM page_blocks WHERE kind = 'page'`).get() as { n: number }).n).toBe(5);
    kept.close();

    // A link is the name its page has now, or the name it showed when the page is gone or in another workspace.
    expect(items.get(old.ids.linker).content.markdown).toBe("See Alpha and Elsewhere page and Missing page.\n\n- Item");
    expect(items.get(old.ids.board).content.markdown).toBe("Intro\n\nBetween");
    expect(items.get(old.ids.childA).content.blocks).toBeNull();
    const db = new Database(old.file, { readonly: true });
    try {
      expect((db.prepare(`SELECT COUNT(*) AS n FROM page_blocks WHERE kind = 'page'`).get() as { n: number }).n).toBe(0);
      expect((db.prepare(`SELECT COUNT(*) AS n FROM page_links`).get() as { n: number }).n).toBe(0);
      // No page has a new version, a new revision or a new time of change.
      expect(db.prepare(`SELECT id, revision, updated_at FROM workspace_items ORDER BY id`).all()).toEqual(old.before);
      expect(db.prepare(`SELECT page_id, number FROM page_versions ORDER BY page_id, number`).all()).toEqual(old.versions);
      // The versions' content is still there; only the new blocks' content was added.
      expect((db.prepare(`SELECT COUNT(*) AS n FROM page_objects`).get() as { n: number }).n).toBeGreaterThan(old.objects);
    } finally {
      db.close();
    }
    // Nothing is marked as changed for the owner, who had seen every page.
    expect(items.summaries("grp_s").filter((each) => each.changed)).toEqual([]);
    store.close();
  });

  it("runs once", () => {
    const old = oldDatabase();
    new Store(old.file).close();
    const copy = `${old.file}.before-standalone-pages`;
    fs.rmSync(copy);
    // A link written straight into the database afterwards is left alone by the next start, which copies nothing.
    const db = new Database(old.file);
    putBlocks(db, "grp_s", old.ids.linker, [paragraph("p", text("See "), link(old.ids.alpha, "Alpha"))]);
    db.prepare(`INSERT INTO page_links (page_id, target_id, position) VALUES (?, ?, 0)`).run(old.ids.linker, old.ids.alpha);
    db.prepare(`UPDATE artifact_order SET position = 99 WHERE id = ?`).run(old.ids.mid);
    db.close();
    const store = new Store(old.file);
    expect(fs.existsSync(copy)).toBe(false);
    expect(store.pages.blocks(old.ids.linker)[0]!.content).toContainEqual(expect.objectContaining({ type: "pageLink" }));
    expect(order(new WorkspaceItems(store), "grp_s", null)).toEqual(["Zeta", "Alpha", "Board", "Linker", "Mid"]);
    store.close();
  });

  it("makes no copy of a new database, which has no pages", () => {
    const home = tempHome();
    homes.push(home);
    const file = path.join(home, "catervas.db");
    new Store(file).close();
    expect(fs.readdirSync(home).filter((name) => name.includes("before-standalone-pages"))).toEqual([]);
  });

  it("reads a version made before it standing alone, keeps the version as it was, and restores it standing alone", () => {
    const old = oldDatabase();
    const store = new Store(old.file);
    const items = new WorkspaceItems(store);
    const earlier = items.readVersion(old.ids.linker, 2);
    expect(earlier.content.markdown).toBe("See Alpha and Elsewhere page and Missing page.\n\n- Item");
    expect(JSON.stringify(earlier.content.blocks)).not.toMatch(/pageLink|"page"/);
    // The version itself is untouched in storage.
    expect(JSON.stringify(store.pages.versionBlocks(old.ids.linker, 2))).toMatch(/pageLink/);

    items.writePage("grp_s", old.ids.linker, "Changed since.", "ada");
    expect(items.get(old.ids.linker).version).toBe(3);
    const restored = items.restoreVersion(old.ids.linker, 2, "grp_s", "ada");
    expect(restored.version).toBe(4);
    expect(restored.item.content.markdown).toBe("See Alpha and Elsewhere page and Missing page.\n\n- Item");
    expect(JSON.stringify(store.pages.blocks(old.ids.linker))).not.toMatch(/pageLink|"page"/);
    store.close();
  });

  it("brings back a page deleted before it where it sat, one deleted after it too, and one of no known place at the end", () => {
    const old = oldDatabase();
    const store = new Store(old.file);
    const items = new WorkspaceItems(store);
    // Deleted before the changeover: its line followed "Between", so it comes back between Child C and Child A.
    expect(items.undelete(old.ids.gone, "grp_s").item.parentId).toBe(old.ids.board);
    expect(order(items, "grp_s", old.ids.board)).toEqual(["Child C", "Gone child", "Child A", "Child B"]);
    // Deleted after it, with the page inside it, and a page put inside meanwhile.
    items.remove(old.ids.childA, "ada");
    expect(order(items, "grp_s", old.ids.board)).toEqual(["Child C", "Gone child", "Child B"]);
    items.createPage("grp_s", "Child new", "ada", "", old.ids.board);
    items.undelete(old.ids.childA, "grp_s");
    expect(order(items, "grp_s", old.ids.board)).toEqual(["Child C", "Gone child", "Child A", "Child B", "Child new"]);
    expect(order(items, "grp_s", old.ids.childA)).toEqual(["Grand"]);
    // The block its line followed was gone, so its place is not known, and it comes back after the others.
    items.undelete(old.ids.lost, "grp_s");
    expect(order(items, "grp_s", old.ids.board)).toEqual(["Child C", "Gone child", "Child A", "Child B", "Child new", "Lost child"]);
    store.close();
  });
});

describe("the order of pages, kept in artifact_order", () => {
  it("moves and reorders pages through artifact_order alone, never through page_top_order or a parent's text", () => {
    const home = tempHome();
    homes.push(home);
    const file = path.join(home, "catervas.db");
    const store = new Store(file);
    store.saveGroup({ id: "grp_o", ownerId: "local", name: "Order", connectors: [], skills: [], github: null } as never);
    const items = new WorkspaceItems(store);
    const one = items.createPage("grp_o", "One", null).id;
    const two = items.createPage("grp_o", "Two", null).id;
    const box = items.createPage("grp_o", "Box", null).id;
    const inner = items.createPage("grp_o", "Inner", null, "", box).id;
    expect(store.pages.ordersIn("grp_o")).toEqual(new Map([[one, 0], [two, 1], [box, 2], [inner, 0]]));
    // Two before One at the top level: a place between nothing and One, and no other page moves.
    items.movePage(two, null, "grp_o", one);
    expect(order(items, "grp_o", null)).toEqual(["Two", "One", "Box"]);
    expect(store.pages.positionOf(one)).toBe(0);
    expect(store.pages.positionOf(box)).toBe(2);
    // One into Box, before Inner, then Inner to the top level after the others.
    items.movePage(one, box, "grp_o", inner);
    expect(order(items, "grp_o", box)).toEqual(["One", "Inner"]);
    items.movePage(inner, null, "grp_o", null);
    expect(order(items, "grp_o", null)).toEqual(["Two", "Box", "Inner"]);
    const db = new Database(file, { readonly: true });
    try {
      expect((db.prepare(`SELECT COUNT(*) AS n FROM page_top_order`).get() as { n: number }).n).toBe(0);
      expect((db.prepare(`SELECT COUNT(*) AS n FROM page_blocks WHERE kind = 'page'`).get() as { n: number }).n).toBe(0);
      expect((db.prepare(`SELECT COUNT(*) AS n FROM artifact_order`).get() as { n: number }).n).toBe(4);
    } finally {
      db.close();
    }
    store.close();
  });
});
