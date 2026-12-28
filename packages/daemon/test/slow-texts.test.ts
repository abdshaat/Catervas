import { describe, expect, it, vi } from "vitest";
import { askedBy } from "../src/asker.js";
import { WorkspaceItems } from "../src/items.js";
import { Store } from "../src/store.js";
import { parseFiles } from "../src/context/codemap/read.js";
import { treeSitterParser } from "../src/context/codemap/tree-sitter.js";
import { reactCode } from "../src/react-code.js";
import { headingOf, markdownHeading } from "@catervas/core";
import { checksOf, namesOutside } from "../src/design-system-check.js";
import { modulesOf } from "../src/design-system-modules.js";
import { motionOutside, withAssets, type DesignEntry } from "../src/design-system.js";
import { blocksToMarkdown, keepUnchanged, markdownToBlocks } from "../src/page-markdown.js";
import { findSection, outlineOf, placeOfPassage, searchPages, useWhenOf, withPassage } from "../src/page-search.js";
import { tomlProblem } from "../src/settings-text.js";
import { toSlack } from "../src/slack-format.js";
import { CatervasError } from "../src/errors.js";
import { withLesson } from "../src/knowledge-base.js";

/*
 * Agents, and the repositories that they read, write the texts that Catervas looks through. Some patterns took hours for
 * one hostile text, and nobody got an answer in that time (25 December 2026). Each text here has 200,000 characters,
 * and with those patterns one of these tests did not end.
 */
const LONG = 200_000;
const many = (piece: string) => piece.repeat(Math.ceil(LONG / piece.length));

/** The work's answer, which must come soon. A pattern that is slow takes from a minute to days. */
async function soon<T>(work: () => T | Promise<T>): Promise<T> {
  const start = performance.now();
  const answer = await work();
  expect(performance.now() - start).toBeLessThan(5_000);
  return answer;
}

const item = (data: Record<string, unknown>) => ({ id: "dse_1", section: "components", name: "Card", slug: "card", data }) as unknown as DesignEntry;

describe("a hostile text does not stop Catervas", () => {
  it("in the headings of a page", async () => {
    const page = `# a${many(" ")}b\n\nwords here\n`;
    expect(await soon(() => outlineOf(page))).toHaveLength(1);
    expect(await soon(() => findSection(page, 1))).toHaveProperty("section");
    const pages = [{ id: "page_1", name: "Notes", path: "Notes", markdown: page }];
    expect((await soon(() => searchPages(pages, "words"))).found).toHaveLength(1);
    expect(await soon(() => headingOf(`# a${many(" ")}b`))).toMatch(/^a +b$/);
    expect(await soon(() => toSlack(`# a${many(" ")}b\n${many("[")}`))).toContain("*a ");
  });

  it("in a page of very many headings that hold the words", async () => {
    const page = many("# words\n");
    const { found } = await soon(() => searchPages([{ id: "page_1", name: "Notes", path: "Notes", markdown: `${page}words\n` }], "words"));
    expect(found[0]!.lines).toEqual([{ section: "words", text: "words" }]);
  });

  it("in a line that names a page inside", async () => {
    const store = new Store(":memory:");
    store.saveGroup({ id: "grp_a", name: "A", ownerId: "owner", createdAt: 1 } as Parameters<Store["saveGroup"]>[0]);
    const items = new WorkspaceItems(store);
    const page = items.createPage("grp_a", "Plan", "Bot");
    items.createPage("grp_a", "Design", "Bot", "", page.id);
    await soon(() => items.writePage("grp_a", page.id, `Words.\n\n↳ x${many(" ")}y`, "Bot"));
    // The lines that read_page gives, today and until 18 December 2026, are no text of the page.
    items.writePage("grp_a", page.id, "Words.\n\n\t↳  Design \n\n↳ [[Design]]\n\n↳ [[Other]]", "Bot");
    expect(items.get(page.id).content.markdown).toBe("Words.\n\n↳ Other");
  });

  it("in the first line of a guide", async () => {
    expect(await soon(() => useWhenOf(`Use when: a${many("*")}b`))).toMatch(/^a\*+b$/);
    expect(await soon(() => useWhenOf(`Use when: a${many(" ")}b`))).toMatch(/^a +b$/);
    expect(useWhenOf("> **Use when:** __changing it__")).toBe("changing it");
  });

  it("in the empty lines of a page", async () => {
    const blocks = await soon(() => markdownToBlocks(`\`\`\`\n${many("\n")}a\n\`\`\``));
    expect(await soon(() => blocksToMarkdown(blocks))).toContain("\na\n");
    expect((await soon(() => withLesson(`Use when: a.\n\n${many(" ")}b`, "- A lesson."))).markdown).toContain("- A lesson.");
  });

  it("in the code of a design system", async () => {
    for (const css of [many("-"), many("a"), many("1"), `font: ${many("1px ")}\n1`, many("/*"), many("--ds-"), many("--ds-a:"), many("url("), many("rgb("), `transition: ${many("var(--a,")}`, `transition: ${many("steps(")}`]) {
      const entry = item({ css, html: "" });
      await soon(() => checksOf([entry]));
      await soon(() => namesOutside(entry, [entry]));
      await soon(() => motionOutside(entry, [entry]));
    }
    for (const html of [many("<style"), many("<style>")]) {
      const entry = item({ css: "", html });
      await soon(() => namesOutside(entry, [entry]));
      await soon(() => motionOutside(entry, [entry]));
    }
    expect(motionOutside(item({ css: "a { transition: color .15s }", html: "<style>b { transition: color 2s }</style>" }), [])).toHaveLength(2);
  });

  it("in the settings of a project", async () => {
    for (const settings of [many("/* "), many('"\\'), `${many('"\\\n')}`]) {
      const folder = {
        read: async (file: string) => {
          if (file !== "tsconfig.json") throw new CatervasError(404, "not there");
          return { name: file, bytes: new TextEncoder().encode(settings) };
        },
        names: async () => [],
      };
      await soon(() => modulesOf("Card.tsx", "export default () => <b>Card</b>;", folder, () => false, null));
    }
    expect(await soon(() => tomlProblem(many("a.")))).toContain("line 1");
    expect(tomlProblem('a.b.c = 1\na . b = 2\na. b .c = 3\n"x y" = 4')).toBeNull();
  });
});

describe("a page of very many lines", () => {
  const pages = () => {
    const store = new Store(":memory:");
    store.saveGroup({ id: "grp_a", name: "A", ownerId: "owner", createdAt: 1 } as Parameters<Store["saveGroup"]>[0]);
    return new WorkspaceItems(store);
  };

  it("is written, read and changed in a few seconds, up to a limit", { timeout: 60_000 }, async () => {
    const items = pages();
    const page = await soon(() => items.createPage("grp_a", "Lines", "Bot", "---\n".repeat(20_000)));
    expect(await soon(() => items.get(page.id).content.markdown.length)).toBeGreaterThan(20_000);
    await soon(() => keepUnchanged(markdownToBlocks("---\n".repeat(20_000)), markdownToBlocks("#\n".repeat(20_000))));
    expect(() => items.createPage("grp_a", "More lines", "Bot", "---\n".repeat(20_001))).toThrow("too many lines");
    // One paragraph of very many lines was saved, and then nothing was able to read it, or any page beside it.
    expect(() => items.createPage("grp_a", "One paragraph", "Bot", "a\\\n".repeat(80_000))).toThrow("too many lines");
    const long = items.createPage("grp_a", "Long paragraph", "Bot", "a\\\n".repeat(9_000));
    expect(items.get(long.id).content.markdown.length).toBeGreaterThan(9_000);
  });

  it("keeps each block that says the same, in order", () => {
    const before = markdownToBlocks("one\n\ntwo\n\none\n\nthree");
    const ids = (text: string) => keepUnchanged(before, markdownToBlocks(text)).map((block) => before.findIndex(({ id }) => id === block.id));
    expect(ids("one\n\nnew\n\none\n\none\n\nthree")).toEqual([0, -1, 2, -1, 3]);
    expect(ids("three\n\none")).toEqual([3, -1]);
  });
});

describe("a passage with very many spaces", () => {
  it("is found and replaced in one pass", async () => {
    const find = `a${many(" ")}b`;
    const place = placeOfPassage("x a b y", find);
    expect(await soon(() => withPassage("x a b y", place as { start: number; end: number }, find, "new"))).toBe("x new y");
  });
});

describe("the pictures of a preview", () => {
  it("are found in one pass, also with spaces in the name", async () => {
    const logo = { section: "assets", slug: "logo-mark", data: { dataUrl: "data:logo" } } as unknown as DesignEntry;
    await soon(() => withAssets(`<img src="asset:a${many(" ")}>`, [logo]));
    expect(withAssets(`<img src="asset: Logo mark "><img src='var( --ds-asset-logo-mark )'><img src="a.png">`, [logo])).toBe(`<img src="data:logo"><img src='data:logo'><img src="a.png">`);
    expect(withAssets('<img src="asset:other">', [logo])).toBe('<img src="asset:other">');
  });
});

describe("a text that a library reads too slowly", () => {
  it("is refused after a time, and the next text is read", { timeout: 60_000 }, () => {
    const start = performance.now();
    expect(() => markdownToBlocks("*a_".repeat(60_000))).toThrow("too long to read");
    expect(performance.now() - start).toBeLessThan(40_000);
    expect(markdownToBlocks(`${"a **b** ".repeat(700)}`)).toHaveLength(1);
    expect(() => markdownToBlocks("+ ".repeat(20_000))).toThrow(/too deep|too long/);

    let nested = "class extends B{}";
    for (let level = 0; level < 20; level += 1) nested = `class extends B{constructor(private a){super(${nested})}}`;
    // As another asker, because the texts before used up the time of this one.
    askedBy("ag_react", () => {
      expect(() => reactCode(`const a = ${nested};`)).toThrow("too long to read");
      expect(reactCode("export const Card = () => <b>Card</b>;").exports).toEqual(["Card"]);
      expect(() => reactCode("const a = 1;\nexport default () => <b>;")).toThrow("Line 2: <b> is not closed.");
    });
  });

  it("charges long texts to one agent for ten minutes", () => {
    const long = "a **b** ".repeat(700);
    const start = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(start);
    // The preceding case checks the real timeout. Charge three reads just over ten seconds each.
    let elapsed = 0;
    const timer = vi.spyOn(performance, "now").mockImplementation(() => (elapsed += 10_100));
    try {
      askedBy("ag_one", () => {
        for (let count = 0; count < 3; count++) expect(markdownToBlocks(long)).toHaveLength(1);
        expect(() => markdownToBlocks(long)).toThrow("Try again in some minutes");
        expect(markdownToBlocks("A **short** text.")).toHaveLength(1);
      });
      expect(askedBy("ag_two", () => markdownToBlocks(long))).toHaveLength(1);
      clock.mockReturnValue(start + 10 * 60_000);
      expect(askedBy("ag_one", () => markdownToBlocks(long))).toHaveLength(1);
    } finally {
      timer.mockRestore();
      clock.mockRestore();
    }
  });

  it("gives other work a turn while a code map is built", { timeout: 60_000 }, async () => {
    const text = '<?php "'.repeat(6_000);
    const files = Array.from({ length: 20 }, (_, at) => ({ path: `src/${at}.php`, size: text.length, text }));
    let turns = 0;
    await parseFiles(files, await treeSitterParser(), async () => void (turns += 1));
    expect(turns).toBeGreaterThanOrEqual(10);
  });

  it("is left out of a code map", async () => {
    const files = [
      { path: "a.js", size: LONG, text: many("'") },
      { path: "b.js", size: 26, text: "export function hello() {}" },
    ];
    const parsed = await soon(async () => parseFiles(files, await treeSitterParser(), async () => undefined));
    expect([...parsed.keys()]).toEqual(["b.js"]);
  });
});

describe("the words of a heading", () => {
  it("leave out the marks at both ends", () => {
    for (const [line, text] of [["# One", "One"], ["## Two ##", "Two"], ["### C# and F# ###  ", "C# and F#"], ["# #", "#"]]) {
      expect(markdownHeading(line!)?.text).toBe(text);
    }
    for (const line of ["#", "# ", "#one", "####### seven", "one"]) expect(markdownHeading(line)).toBeNull();
  });
});
