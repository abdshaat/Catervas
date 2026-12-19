import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { editorSafe, markdownToBlocks, type PageBlock } from "../src/page-markdown.js";
import { WorkspaceItems } from "../src/items.js";
import { CODE_STYLES_STEP, Store } from "../src/store.js";
import { tempHome } from "./helpers.js";

/*
 * Pages that could not be shown, 3 December 2026. The editor allows no other style on code, so it refused a whole
 * page whose code was also bold, italic, struck through or inside a link, and the page showed "This page could not
 * be shown". Catervas wrote such runs from an agent's Markdown, such as "**The rules on `main` are…**".
 */

const runsOf = (markdown: string) => markdownToBlocks(markdown)[0]!.content;
const code = (text: string) => ({ type: "text", text, styles: { code: true } });

describe("code in a page's Markdown", () => {
  it("keeps only being code inside bold, italic and struck-through text", () => {
    expect(runsOf("**The rules on `main` are**")).toEqual([
      { type: "text", text: "The rules on ", styles: { bold: true } },
      code("main"),
      { type: "text", text: " are", styles: { bold: true } },
    ]);
    expect(runsOf("*see `a`*")).toEqual([{ type: "text", text: "see ", styles: { italic: true } }, code("a")]);
    expect(runsOf("~~old `b`~~")).toEqual([{ type: "text", text: "old ", styles: { strike: true } }, code("b")]);
  });

  it("becomes plain link text inside a link", () => {
    expect(runsOf("[`pnpm test`](https://example.com)")).toEqual([
      { type: "link", href: "https://example.com", content: [{ type: "text", text: "pnpm test", styles: {} }] },
    ]);
  });

  it("stays code on its own", () => {
    expect(runsOf("Run `pnpm test` now")).toEqual([
      { type: "text", text: "Run ", styles: {} },
      code("pnpm test"),
      { type: "text", text: " now", styles: {} },
    ]);
  });
});

/** Blocks as Catervas stored them before the fix: code together with other styles, in a table and a list too. */
const BROKEN: PageBlock[] = [
  { id: "b1", type: "paragraph", content: [{ type: "text", text: "main", styles: { bold: true, code: true } }] },
  { id: "b2", type: "paragraph", content: [{ type: "text", text: "a", styles: { italic: true, strike: true, code: true } }] },
  { id: "b3", type: "paragraph", content: [{ type: "link", href: "https://example.com", content: [{ type: "text", text: "x", styles: { code: true } }] }] },
  {
    id: "b4",
    type: "table",
    content: { type: "tableContent", rows: [{ cells: [{ type: "tableCell", content: [{ type: "text", text: "c", styles: { textColor: "red", code: true } }] }] }] },
  },
  { id: "b5", type: "bulletListItem", content: [], children: [{ id: "b6", type: "paragraph", content: [{ type: "text", text: "d", styles: { bold: true, code: true } }] }] },
];

const REPAIRED: PageBlock[] = [
  { id: "b1", type: "paragraph", content: [code("main") as never] },
  { id: "b2", type: "paragraph", content: [code("a") as never] },
  { id: "b3", type: "paragraph", content: [{ type: "link", href: "https://example.com", content: [{ type: "text", text: "x", styles: {} }] }] },
  { id: "b4", type: "table", content: { type: "tableContent", rows: [{ cells: [{ type: "tableCell", content: [code("c") as never] }] }] } },
  { id: "b5", type: "bulletListItem", content: [], children: [{ id: "b6", type: "paragraph", content: [code("d") as never] }] },
];

describe("blocks the editor accepts", () => {
  it("keep only code on a run of code, and no code inside a link, in tables and inner blocks too", () => {
    expect(editorSafe(BROKEN)).toEqual(REPAIRED);
  });

  it("leave a page without such runs as it is", () => {
    const fine = markdownToBlocks("# Plan\n\n**Bold** and `code` and [a link](https://example.com).");
    expect(editorSafe(fine)).toEqual(fine);
  });
});

describe("the repair of pages stored before the fix", () => {
  const homes: string[] = [];
  afterEach(() => {
    for (const home of homes.splice(0)) fs.rmSync(home, { recursive: true, force: true });
  });

  it("repairs each such page once, in a version by Catervas, and leaves the others alone", () => {
    const home = tempHome();
    homes.push(home);
    const file = path.join(home, "catervas.db");
    let store = new Store(file);
    store.saveGroup({ id: "grp_code", ownerId: "local", name: "Code", connectors: [], skills: [], github: null } as never);
    const items = new WorkspaceItems(store);
    const broken = items.createPage("grp_code", "Broken", "alice", "Before.");
    const fine = items.createPage("grp_code", "Fine", "alice", "**Bold** and `code`.");
    store.pages.save(broken.id, BROKEN, "Broken", "alice", 1000, true);
    store.pages.markSeen(broken.id, "");
    const brokenBefore = store.pages.info(broken.id)!.version;
    const fineBefore = store.pages.info(fine.id)!.version;
    store.close();

    // Opened as by a Catervas from before the step that asks for the repair.
    const db = new Database(file);
    db.pragma(`user_version = ${CODE_STYLES_STEP}`);
    db.close();
    store = new Store(file);
    try {
      expect(store.pages.blocks(broken.id)).toEqual(REPAIRED);
      expect(store.pages.info(broken.id)!.version).toBe(brokenBefore + 1);
      expect(store.pages.versions(broken.id)[0]).toMatchObject({ number: brokenBefore + 1, madeBy: "Catervas" });
      // The owner had seen the page, and nothing they read changed, so the repair is not marked as new to them.
      expect(store.pages.seenVersion(broken.id, "")).toBe(brokenBefore + 1);
      expect(store.pages.info(fine.id)!.version).toBe(fineBefore);
    } finally {
      store.close();
    }

    // It runs once: opened again, no page gets another version.
    store = new Store(file);
    try {
      expect(store.pages.info(broken.id)!.version).toBe(brokenBefore + 1);
    } finally {
      store.close();
    }
  });
});
