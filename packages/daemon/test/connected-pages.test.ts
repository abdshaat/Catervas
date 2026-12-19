import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import type { Nodes, Root } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";
import { afterEach, describe, expect, it } from "vitest";
import { blocksToMarkdown, markdownToBlocks } from "../src/page-markdown.js";
import { LIST_EVERY, SITTING_MS } from "../src/page-store.js";
import { WorkspaceItems } from "../src/items.js";
import { Store } from "../src/store.js";
import { tempHome } from "./helpers.js";

/*
 * Connected documents, stage 1 (2026-11-18): documents stored as blocks, the changeover of existing documents,
 * and versions stored the way Git stores files.
 */

const homes: string[] = [];
afterEach(() => {
  for (const home of homes.splice(0)) fs.rmSync(home, { recursive: true, force: true });
});

function freshStore(): { store: Store; file: string } {
  const home = tempHome();
  homes.push(home);
  const file = path.join(home, "catervas.db");
  return { store: new Store(file), file };
}

function workspace(store: Store, id = "grp_docs"): string {
  store.saveGroup({ id, ownerId: "local", name: "Docs", connectors: [], skills: [], github: null } as never);
  return id;
}

/**
 * What a passage of Markdown says, apart from how it is written: each piece of text in order, with the kinds of
 * the parts it sits in, such as a heading of level 2 or the second cell of a table's row. Read by mdast alone, so
 * that the test does not trust the converter it checks.
 */
function says(markdown: string): string[] {
  const tree: Root = fromMarkdown(markdown, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] });
  const out: string[] = [];
  const walk = (node: Nodes, around: string[]) => {
    const here =
      node.type === "heading"
        ? `heading${node.depth}`
        : node.type === "list"
          ? node.ordered
            ? "numbered"
            : "list"
          : node.type === "listItem"
            ? `item${node.checked === true ? "[x]" : node.checked === false ? "[ ]" : ""}`
            : node.type === "link"
              ? `link(${node.url})`
              : node.type === "code"
                ? `code(${node.lang ?? ""})`
                : node.type === "paragraph" || node.type === "root" || node.type === "tableRow"
                  ? null
                  : node.type;
    const path = here ? [...around, here] : around;
    if (node.type === "text" || node.type === "inlineCode" || node.type === "code" || node.type === "html") {
      for (const word of node.value.split(/\s+/).filter(Boolean)) out.push(`${path.join(">")}:${word}`);
    }
    if ("children" in node) for (const child of node.children as Nodes[]) walk(child, path);
  };
  walk(tree, []);
  return out;
}

const SAMPLES: Record<string, string> = {
  headings: "# Plan\n\nSome **bold** and *italic* words, `code`, ~~struck~~ and [a link](https://example.com/a).\n\n## Next\n\n### Third level\n\nText.",
  lists: "* one\n* two\n  * two and a half\n* three\n\n1. first\n2. second\n\n- [ ] to do\n- [x] done",
  table: "| Who | Count | Note |\n|:---|---:|:-:|\n| Ada | 3 | fine |\n| Bo | 12 | **late** |",
  quoteAndCode: "> A quote that runs\n> over two lines.\n\n```ts\nconst a = 1;\n\nconsole.log(a);\n```\n\n---\n\nAfter the rule.",
  kept: 'Before.\n\n<div class="note">raw html</div>\n\n![a picture](https://example.com/p.png)\n\nAfter.',
};

describe("documents as blocks", () => {
  it("turn Markdown into blocks and back without changing what it says", () => {
    for (const [name, markdown] of Object.entries(SAMPLES)) {
      const back = blocksToMarkdown(markdownToBlocks(markdown));
      expect(says(back), name).toEqual(says(markdown));
      // Written in one standard way, it comes back the same the next time round.
      expect(blocksToMarkdown(markdownToBlocks(back)), name).toBe(back);
    }
  });

  it("keep a line that has no block to live in exactly as it was written", () => {
    const back = blocksToMarkdown(markdownToBlocks(SAMPLES.kept!));
    expect(back).toContain('<div class="note">raw html</div>');
    expect(back).toContain("![a picture](https://example.com/p.png)");
  });
});

describe("a line kept exactly as written", () => {
  it("stays as written when the owner saves the page in the editor, which does not keep the note, and the line is unchanged", () => {
    const { store } = freshStore();
    const group = workspace(store);
    const items = new WorkspaceItems(store);
    const doc = items.createPage(group, "Raw", "alice", "<div>raw html</div>\n\nText.");
    // What the editor sends back: the same blocks, without the daemon's note.
    const fromEditor = (items.get(doc.id).content as { blocks: { raw?: string }[] }).blocks.map(({ raw: _raw, ...rest }) => rest);
    const saved = items.saveFromDashboard(doc.id, { markdown: "ignored", blocks: [...fromEditor, { type: "paragraph", content: "More." }] }, 1);
    expect((saved.content as { markdown: string }).markdown).toBe("<div>raw html</div>\n\nText.\n\nMore.");
    store.close();
  });
});

describe("the changeover of documents saved before they were stored as blocks", () => {
  it("copies the database first, then stores every document as blocks, saying the same as before and keeping its id", async () => {
    const { store, file } = freshStore();
    const group = workspace(store);
    store.close();
    // Documents as Catervas kept them until now: Markdown, and the editor's blocks for one the owner saved.
    const db = new Database(file);
    const insert = db.prepare(
      `INSERT INTO workspace_items (id, owner_id, group_id, folder_id, kind, name, content, revision, updated_by, created_at, updated_at)
       VALUES (?, 'local', ?, NULL, 'document', ?, ?, 4, ?, 1000, 2000)`,
    );
    for (const [name, markdown] of Object.entries(SAMPLES)) insert.run(`doc_${name}`, group, name, JSON.stringify({ markdown, blocks: null }), "alice");
    const edited = [{ id: "e1", type: "paragraph", props: { textColor: "red" }, content: [{ type: "text", text: "Red words", styles: {} }] }];
    insert.run("doc_edited", group, "Edited", JSON.stringify({ markdown: "Red words", blocks: edited }), null);
    insert.run("doc_broken", group, "Broken", "not json at all\nsecond line", "bob");
    db.close();

    const reopened = new Store(file);
    try {
      expect(fs.existsSync(`${file}.before-connected-pages`)).toBe(true);
      const copy = new Database(`${file}.before-connected-pages`, { readonly: true });
      expect((copy.prepare(`SELECT COUNT(*) AS n FROM workspace_items WHERE kind = 'document'`).get() as { n: number }).n).toBe(7);
      copy.close();

      const items = new WorkspaceItems(reopened);
      for (const [name, markdown] of Object.entries(SAMPLES)) {
        const read = items.readPage(group, `doc_${name}`);
        expect(says(read.markdown), name).toEqual(says(markdown));
        // Its id, name, last change, author and revision stay; it becomes Version 1 with no emoji.
        expect(read.item).toMatchObject({ id: `doc_${name}`, name, updatedAt: 2000, updatedBy: "alice" });
        expect(read.revision).toBe(4);
        expect(reopened.pages.info(`doc_${name}`)).toEqual({ emoji: null, version: 1 });
        expect(reopened.pages.versions(`doc_${name}`)).toEqual([{ number: 1, madeBy: "alice", madeAt: 2000, name, emoji: null }]);
      }
      // The editor's saved blocks are used where there are some, so the colour stays.
      expect(items.get("doc_edited").content).toMatchObject({ markdown: "Red words", blocks: [{ id: "e1", props: { textColor: "red" } }] });
      // A document that cannot be read is kept as plain lines.
      expect(items.readPage(group, "doc_broken").markdown).toBe("not json at all\n\nsecond line");
    } finally {
      reopened.close();
    }
    // The changeover runs once: opened again, nothing is converted or copied again.
    fs.rmSync(`${file}.before-connected-pages`);
    new Store(file).close();
    expect(fs.existsSync(`${file}.before-connected-pages`)).toBe(false);
  });
});

/** Words to write paragraphs of ordinary length from, chosen the same way every time. */
function paragraphs(count: number, seed = 7): string[] {
  const words = "the plan for next week is to finish the board and then write to every customer about the new price list with care because some of them asked for a call and others want a written note before the end of the month".split(" ");
  let state = seed;
  const next = () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state;
  };
  return Array.from({ length: count }, (_, index) => {
    const length = 45 + (next() % 15);
    const said = Array.from({ length }, () => words[next() % words.length]).join(" ");
    return `Paragraph ${index + 1}: ${said[0]!.toUpperCase()}${said.slice(1)}.`;
  });
}

describe("versions, stored the way Git stores files", () => {
  it("keep 100 one-paragraph changes to a document of 300 paragraphs in under twice the size of one copy", () => {
    const { store } = freshStore();
    const group = workspace(store);
    const items = new WorkspaceItems(store);
    const lines = paragraphs(300);
    const doc = items.createPage(group, "Long", "alice", lines.join("\n\n"));
    const oneCopy = Buffer.byteLength(items.readPage(group, doc.id).markdown);
    for (let change = 0; change < 100; change++) {
      const at = (change * 37) % 300;
      const before = lines[at]!;
      lines[at] = `${before.slice(0, -1)} (changed ${change + 1}).`;
      items.editPage(group, doc.id, before, lines[at]!, "alice");
    }
    const stored = store.pages.storedBytes(doc.id);
    expect(store.pages.versions(doc.id)).toHaveLength(101);
    expect(stored).toBeLessThan(2 * oneCopy);
    // Each version is still there to read: the first, one between two whole lists, and the newest.
    const markdownOf = (number: number) => blocksToMarkdown(store.pages.versionBlocks(doc.id, number)!);
    expect(markdownOf(1)).toBe(paragraphs(300).join("\n\n"));
    expect(markdownOf(101)).toBe(lines.join("\n\n"));
    expect(markdownOf(LIST_EVERY + 7)).toContain(`(changed ${LIST_EVERY + 6}).`);
    expect(markdownOf(LIST_EVERY + 7)).not.toContain(`(changed ${LIST_EVERY + 7}).`);
    store.close();
  });

  it("make a version for each agent's change, and gather the owner's saves into one for each sitting", () => {
    const { store } = freshStore();
    const group = workspace(store);
    const items = new WorkspaceItems(store);
    const doc = items.createPage(group, "Notes", "alice", "One");
    const pages = store.pages;
    const save = (text: string, by: string | null, at: number) => pages.save(doc.id, markdownToBlocks(text), "Notes", by, at);
    const start = Date.now() + 1000;
    save("One two", null, start);
    save("One two three", null, start + 60_000);
    // Ten quiet minutes end the sitting.
    save("One two three four", null, start + 60_000 + SITTING_MS + 1);
    // Someone else's change ends it too.
    save("Five", "bob", start + 60_000 + SITTING_MS + 2);
    save("Five six", null, start + 60_000 + SITTING_MS + 3);
    expect(pages.versions(doc.id).map((version) => [version.number, version.madeBy])).toEqual([
      [5, null],
      [4, "bob"],
      [3, null],
      [2, null],
      [1, "alice"],
    ]);
    expect(blocksToMarkdown(pages.versionBlocks(doc.id, 2)!)).toBe("One two three");
    // A new name is a version of its own.
    items.rename(doc.id, "Better notes", undefined, "bob");
    expect(pages.versions(doc.id)[0]).toMatchObject({ number: 6, madeBy: "bob", name: "Better notes" });
    store.close();
  });

  it("give up the stored content only that page used when it is removed for good", () => {
    const { store } = freshStore();
    const group = workspace(store);
    const items = new WorkspaceItems(store);
    const shared = "A paragraph both documents hold.";
    const keep = items.createPage(group, "Keep", "alice", `${shared}\n\nOnly in Keep.`);
    const gone = items.createPage(group, "Gone", "alice", `${shared}\n\nOnly in Gone.`);
    const count = () => (store as unknown as { db: Database.Database }).db.prepare(`SELECT COUNT(*) AS n FROM page_objects`).get() as { n: number };
    expect(count().n).toBe(3);
    // In the Deleted list, everything it used is kept, so that it can be brought back.
    items.remove(gone.id);
    expect(count().n).toBe(3);
    items.removeForGood(gone.id);
    expect(count().n).toBe(2);
    expect(items.readPage(group, keep.id).markdown).toBe(`${shared}\n\nOnly in Keep.`);
    store.close();
  });
});
