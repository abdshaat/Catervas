import fs from "node:fs";
import path from "node:path";
import type { GroupSpec } from "@catervas/core";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { WorkspaceItems } from "../src/items.js";
import { blocksToMarkdown, type PageBlock } from "../src/page-markdown.js";
import { Store } from "../src/store.js";
import { tempHome } from "./helpers.js";

/*
 * An agent's change of one passage read, wrote and stored the whole page: 0.9 seconds for one word in a page of
 * 400 KB, in which nobody else was answered (26 December 2026). Only what is around the passage is read and stored
 * now. The result must be the one of the whole page, which the random changes at the end compare.
 */

const group = "grp_part";
let home: string;

/** A store of its own. With `whole`, every page is read and stored whole, as before; else every page goes by its part. */
function open(name: string, whole: boolean) {
  const store = new Store(path.join(home, `${name}.db`));
  store.saveGroup({ id: group, ownerId: "owner", name: "Catervas website" } as GroupSpec);
  store.pages.partFrom = whole ? Number.POSITIVE_INFINITY : 0;
  const items = new WorkspaceItems(store);
  /** How many rows of the database `work` changed. */
  const changes = (work: () => unknown): number => {
    const count = () => (store.db.prepare(`SELECT total_changes() AS n`).get() as { n: number }).n;
    const before = count();
    work();
    return count() - before;
  };
  return { store, items, changes, parts: vi.spyOn(store.pages, "savePart") };
}

type Copy = ReturnType<typeof open>;
let copy: Copy;

beforeAll(() => {
  home = tempHome();
  copy = open("one", false);
});

afterAll(() => {
  copy.store.close();
  fs.rmSync(home, { recursive: true, force: true });
});

const long = (paragraphs: number) => Array.from({ length: paragraphs }, (_, at) => `Paragraph number ${at} says **something** of its own.`).join("\n\n");
const make = (markdown: string, guide = false, of = copy) => of.items.createPage(group, "Plan", "agent", markdown, null, null, guide).id;
const read = (id: string, of = copy) => of.items.readPage(group, id).markdown;
const flat = (blocks: PageBlock[]): PageBlock[] => blocks.flatMap((block) => [block, ...flat(block.children ?? [])]);

describe("an agent's change of one passage in a long page", () => {
  it("stores only what is around the passage, also the first time", () => {
    const id = make(long(500));
    const edit = copy.changes(() => copy.items.editPage(group, id, "number 250 says", "number 250 tells", "agent"));
    expect(edit).toBeLessThan(30);
    const add = copy.changes(() => copy.items.appendToPage(group, id, "One more.", "agent"));
    expect(add).toBeLessThan(30);
    expect(read(id)).toBe(`${long(500).replace("number 250 says", "number 250 tells")}\n\nOne more.`);
  });

  it("leaves a short page to the way it always went", () => {
    const store = new Store(path.join(home, "short.db"));
    store.saveGroup({ id: group, ownerId: "owner", name: "Catervas website" } as GroupSpec);
    const items = new WorkspaceItems(store);
    const part = vi.spyOn(store.pages, "savePart");
    const short = items.createPage(group, "Short", "agent", long(20)).id;
    items.editPage(group, short, "number 3 says", "number 3 tells", "agent");
    expect(part).not.toHaveBeenCalled();
    const large = items.createPage(group, "Long", "agent", long(300)).id;
    items.editPage(group, large, "number 3 says", "number 3 tells", "agent");
    expect(part).toHaveBeenCalledTimes(1);
    store.close();
  });

  it("gives back what the page then holds, and keeps the text for the search", () => {
    const id = make(long(100));
    const item = copy.items.editPage(group, id, "number 50 says", "number 50 mentions kangaroos and says", "agent");
    expect(item).toEqual(copy.items.get(id));
    const blocks = vi.spyOn(copy.store.pages, "blocks");
    expect(copy.items.searchPages(group, "kangaroos").found.map((page) => page.id)).toEqual([id]);
    expect(blocks).not.toHaveBeenCalled();
    blocks.mockRestore();
    copy.items.editPage(group, id, "kangaroos", "wallabies", "agent");
    expect(copy.items.searchPages(group, "kangaroos").found).toEqual([]);
  });

  it("makes a version that can be read, restored and followed by a save of the editor", () => {
    const id = make(long(100));
    const first = read(id);
    copy.items.editPage(group, id, "number 7 says", "number 7 tells", "agent");
    const second = read(id);
    copy.items.appendToPage(group, id, "- a\n- b", "agent");
    const third = read(id);
    const versions = copy.store.pages.versions(id).map((version) => version.number);
    expect(versions).toEqual([3, 2, 1]);
    expect([1, 2, 3].map((number) => blocksToMarkdown(copy.store.pages.versionBlocks(id, number)!))).toEqual([first, second, third]);
    // The editor sets a word in colour, which Markdown cannot hold. A change elsewhere leaves it.
    const page = copy.items.get(id);
    const blocks = structuredClone(page.content.blocks!);
    (blocks[20]!.content as { styles: Record<string, unknown> }[])[0]!.styles = { textColor: "red" };
    copy.items.saveFromDashboard(id, { markdown: "", blocks }, page.revision);
    copy.items.editPage(group, id, "number 40 says", "number 40 tells", "agent");
    expect(copy.store.pages.blocks(id)[20]).toEqual(blocks[20]);
    expect(copy.parts).toHaveBeenLastCalledWith(id, expect.anything(), "Plan", "agent");
  });

  it("takes only additions at the end of an append-only guide", () => {
    const id = make(long(100), true);
    copy.items.setAppendOnly(id, true, group);
    expect(() => copy.items.editPage(group, id, "number 7 says", "number 7 tells", "agent")).toThrow("append-only");
    expect(read(id)).toBe(long(100));
    copy.items.appendToPage(group, id, "Added.", "agent");
    expect(read(id)).toBe(`${long(100)}\n\nAdded.`);
  });

  it("stores the page whole when the change by its part fails in the middle", () => {
    const id = make(long(100));
    const failing = vi.spyOn(copy.store.pages as unknown as { currentList: () => string[] }, "currentList").mockImplementationOnce(() => {
      throw new Error("stopped in the middle");
    });
    copy.items.editPage(group, id, "number 7 says", "number 7 tells", "agent");
    failing.mockRestore();
    expect(read(id)).toBe(long(100).replace("number 7 says", "number 7 tells"));
    expect(copy.store.pages.versions(id)).toHaveLength(2);
    expect(copy.items.get(id).revision).toBe(2);
    copy.items.editPage(group, id, "number 8 says", "number 8 tells", "agent");
    expect(read(id)).toContain("number 8 tells");
  });

  it("reads the page whole for marks that reach further than a passage", () => {
    for (const reaching of ["[shop]: https://example.com", "```\nnever closed", "<!-- never closed", "<script>\nnever closed"]) {
      const id = make(long(100));
      const other = open(`reach-${id}`, true);
      const twin = make(long(100), false, other);
      const count = copy.parts.mock.calls.length;
      copy.items.editPage(group, id, "Paragraph number 50 ", `${reaching}\n\nParagraph number 50 `, "agent");
      other.items.editPage(group, twin, "Paragraph number 50 ", `${reaching}\n\nParagraph number 50 `, "agent");
      expect(read(id)).toBe(read(twin, other));
      expect(copy.parts.mock.calls.length, reaching).toBe(count);
      other.store.close();
    }
  });

  it("proves a changed passage again when it is written in another way than the agent wrote it", () => {
    // A list in a quote is kept as the line "- milk" and written as that, which reads as an item of a list. So the
    // next change of the page, wherever it is, makes it one. The part must not leave it as the kept line.
    const whole = open("proof", true);
    const [wanted, got] = [whole, copy].map((of) => {
      const id = make(long(100), false, of);
      of.items.editPage(group, id, "Paragraph number 50 ", "> - milk\n\nParagraph number 50 ", "agent");
      const kept = of.store.pages.blocks(id)[50]!;
      expect(kept).toMatchObject({ type: "paragraph", raw: "- milk" });
      of.items.editPage(group, id, "number 90 says", "number 90 tells", "agent");
      return of.store.pages.blocks(id).map(({ id: _id, ...block }) => block);
    });
    whole.store.close();
    expect(wanted![50]).toMatchObject({ type: "bulletListItem" });
    expect(got).toEqual(wanted);
  });
});

// ---- Random changes, by the part and by the whole page side by side ------------------------------------------------

/** Numbers that look random and are the same in every run. */
function numbers(seed: number) {
  let at = seed;
  const next = () => (at = (Math.imul(at, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff;
  const between = (low: number, high: number) => low + Math.floor(next() * (high - low + 1));
  return { next, between, one: <T>(list: T[]): T => list[between(0, list.length - 1)]! };
}

const WORDS =
  'invoice form booking shop menu page *star* _under_ `code` **bold words** $5 $x^2$ [link](https://a.b/c) https://auto.link www.site.com me@x.org <b>raw</b> a_b_c 3*4 1. 2) - + # > | ~~gone~~ [[Name]] [ref] &amp; é 漢字 🚀 \\* ![pic](x.png) "q" it\'s end. two:'.split(" ");
const RARE = ["<div>\nraw\n\nx</div>", "[ref]: https://r.e/f", "[^1]: note", "text[^1]", "    indented code", "<!-- c", "```\nopen fence", "a\n===", "\\", "* star list\n* two", "+ plus", "$a$ and $b$", "&#x20;x", "\t tab", "~~~\nq\n~~~", "***", "1) one", "- ", "#", "↳ Design"];

function writer({ next, between, one }: ReturnType<typeof numbers>) {
  const words = (count: number) => Array.from({ length: count }, () => (next() < 0.75 ? one(WORDS.slice(0, 6)) : one(WORDS))).join(" ");
  const cell = (count: number) => words(count).replace(/\|/g, "");
  const kinds = [
    () => words(between(1, 30)),
    () => words(between(3, 30)),
    () => words(between(3, 30)),
    () => `${"#".repeat(between(1, 6))} ${words(between(1, 5))}`,
    () =>
      Array.from({ length: between(1, 5) }, () => `- ${words(between(1, 8))}${next() < 0.3 ? `\n  - ${words(3)}` : ""}${next() < 0.1 ? `\n\n  ${words(4)}` : ""}`).join("\n"),
    () => Array.from({ length: between(1, 4) }, (_, at) => `${at + 1}. ${words(between(1, 8))}`).join("\n"),
    () => `- [${one([" ", "x"])}] ${words(4)}\n- [ ] ${words(2)}`,
    () => `\`\`\`${one(["", "ts", "py"])}\n${words(5)}\n\n${one(["x[1]: 2", "  indented", "# not", "<!-- c", "<script>"])}\n\`\`\``,
    () => `| a | b |\n| --- | ${one(["---", ":-:", "--:"])} |\n${Array.from({ length: between(1, 4) }, () => `| ${cell(2)} | ${cell(1)} |`).join("\n")}`,
    () => `> ${words(6)}${next() < 0.3 ? `\n>\n> ${words(4)}` : ""}`,
    () => "---",
    () => `${words(3)}\\\n${words(3)}`,
  ];
  const block = () => one(kinds)();
  return { words, block, page: (count: number) => Array.from({ length: count }, () => (next() < 0.004 ? one(RARE) : block())).join("\n\n") };
}

/** Changes only the editor can make: a colour, a place, a toggle and an empty line. */
function asInTheEditor(blocks: PageBlock[], { next, between }: ReturnType<typeof numbers>): PageBlock[] {
  return blocks.flatMap((given) => {
    const block = structuredClone(given);
    const run = Array.isArray(block.content) ? block.content[0] : undefined;
    if (next() < 0.05 && run?.type === "text" && block.raw === undefined && run.styles.code !== true) run.styles = { ...run.styles, textColor: "red" };
    if (next() < 0.03 && block.type === "paragraph") block.props = { textAlignment: "center" };
    if (next() < 0.02 && block.type === "bulletListItem") block.type = "toggleListItem";
    return next() < 0.002 ? [block, { id: `empty${between(1, 1e9)}`, type: "paragraph", content: [] }] : [block];
  });
}

describe("random changes of random pages", () => {
  /** Everything of a page that a person or an agent can meet, without the ids and times that differ between two stores. */
  const seen = ({ store, items }: Copy, id: string, before: string[]) => {
    const { pages } = store;
    const blocks = pages.blocks(id);
    const bare = (block: PageBlock): unknown => ({ ...block, id: "", children: block.children?.map(bare) });
    const item = items.get(id);
    return {
      blocks: blocks.map(bare),
      kept: flat(blocks).map((block) => before.indexOf(block.id)),
      markdown: read(id, { store, items } as Copy),
      version: pages.versionBlocks(id, pages.info(id)!.version)!.map(bare),
      versions: pages.versions(id).map(({ number, madeBy, name }) => ({ number, madeBy, name })),
      places: (store.db.prepare(`SELECT position FROM page_blocks WHERE page_id = ? ORDER BY position`).all(id) as { position: number }[]).map((row) => row.position),
      revision: item.revision,
      by: item.updatedBy,
    };
  };

  it.each([11, 22])(
    "give the same page by the part as by the whole page (numbers from %i)",
    (seed) => {
      const whole = open(`whole-${seed}`, true);
      const part = open(`part-${seed}`, false);
      const random = numbers(seed);
      const { next, between, one } = random;
      const { words, block, page } = writer(random);
      const until = Date.now() + 20_000;
      let done = 0;
      for (let round = 0; round < 7 && Date.now() < until; round++) {
        const text = page(between(4, 50));
        const ids = new Map([whole, part].map((of) => [of, make(text, false, of)]));
        if (next() < 0.7) {
          const blocks = asInTheEditor(whole.store.pages.blocks(ids.get(whole)!), random);
          for (const of of [whole, part]) of.store.pages.save(ids.get(of)!, structuredClone(blocks), "Plan", null);
        }
        for (let change = 0; change < 35; change++) {
          const now = read(ids.get(whole)!, whole);
          const at = between(0, now.length);
          const line = now.indexOf("\n", at) + 1;
          const cut = one([0, 0, between(1, 10), between(1, 10), between(1, 80), between(1, 400)]);
          const kind = between(0, 9);
          const nextText =
            kind < 4
              ? now.slice(0, at) + one([words(between(1, 5)), words(2), "", "\n", "\n\n", `\n\n${block()}\n\n`, "x"]) + now.slice(at + cut)
              : kind < 6
                ? now.slice(0, line) + one([block(), `${block()}\n\n`, next() < 0.2 ? one(RARE) : words(3)]) + now.slice(line)
                : kind < 8
                  ? `${now.trimEnd()}\n\n${block()}`
                  : kind === 8
                    ? now.slice(0, line) + (now.indexOf("\n\n", line) > 0 ? now.slice(now.indexOf("\n\n", line) + 2) : "")
                    : now.slice(0, at) + one(["*", "_", "`", "[", "]", "#", "-", "|", "$", "<", ">", "\\", " ", "\t"]) + now.slice(at);
          // A page that was read whole a few times is tried again less often. Here each change tries.
          (part.store.pages as unknown as { misses: Map<string, number> }).misses.clear();
          const [wanted, got] = [whole, part].map((of) => {
            const id = ids.get(of)!;
            const before = flat(of.store.pages.blocks(id)).map((each) => each.id);
            const { items } = of as unknown as { items: { pageRecord: (id: string) => unknown; savePassage: (record: unknown, markdown: string, by: string) => unknown } };
            let refused: string | null = null;
            try {
              const answer = items.savePassage(items.pageRecord(id), nextText, "agent");
              expect(answer).toEqual(of.items.get(id));
            } catch (error) {
              if (!(error instanceof Error) || error.name === "AssertionError") throw error;
              refused = error.message;
            }
            return { refused, ...seen(of, id, before) };
          });
          // The text kept for the search and for the next change is what the writer makes of the stored blocks.
          expect(got!.markdown).toBe(blocksToMarkdown(part.store.pages.blocks(ids.get(part)!)));
          expect(got, `${JSON.stringify(now)} => ${JSON.stringify(nextText)}`).toEqual(wanted);
          done++;
        }
      }
      expect(done).toBeGreaterThan(30);
      // Enough of them did go by the part, or this compared nothing. These pages are far stranger than real ones.
      expect(part.parts.mock.calls.length).toBeGreaterThan(done / 5);
      expect(whole.parts).not.toHaveBeenCalled();
      whole.store.close();
      part.store.close();
    },
    60_000,
  );
});
