import { describe, expect, it } from "vitest";
import { listNumbers, pageMarkdown, parseBlocks, parseInline } from "../src/markdownLogic.js";

describe("reading the formatting inside a line", () => {
  it("recognises code, bold, italic and links", () => {
    expect(parseInline("Run `npm test` and **wait**, then *read* [the docs](https://example.com).")).toEqual([
      { kind: "text", text: "Run " },
      { kind: "code", text: "npm test" },
      { kind: "text", text: " and " },
      { kind: "bold", children: [{ kind: "text", text: "wait" }] },
      { kind: "text", text: ", then " },
      { kind: "italic", children: [{ kind: "text", text: "read" }] },
      { kind: "text", text: " " },
      {
        kind: "link",
        href: "https://example.com",
        children: [{ kind: "text", text: "the docs" }],
      },
      { kind: "text", text: "." },
    ]);
  });

  it("turns a bare web address into a link, without its trailing full stop", () => {
    expect(parseInline("See https://example.com/a.")).toEqual([
      { kind: "text", text: "See " },
      {
        kind: "link",
        href: "https://example.com/a",
        children: [{ kind: "text", text: "https://example.com/a" }],
      },
      { kind: "text", text: "." },
    ]);
  });

  it("does not follow a link that could run code", () => {
    expect(parseInline("[click](javascript:alert(1))")[0]).toMatchObject({ kind: "text" });
  });

  it("follows a link to a place in the dashboard inside the dashboard, and no other address without a scheme", () => {
    expect(parseInline("[Open the board](/workspaces/grp_1/board)")).toEqual([
      { kind: "link", href: "/workspaces/grp_1/board", children: [{ kind: "text", text: "Open the board" }], inside: true },
    ]);
    expect(parseInline("[x](//evil.example/workspaces/grp_1)")[0]).toMatchObject({ kind: "text" });
    expect(parseInline("[x](/no-such-place/at-all)")[0]).toMatchObject({ kind: "text" });
    expect(parseInline("[x](/api/groups)")[0]).toMatchObject({ kind: "text" });
  });

  it("leaves underscores inside names alone", () => {
    expect(parseInline("the file my_long_name.txt")).toEqual([
      { kind: "text", text: "the file my_long_name.txt" },
    ]);
  });

  it("leaves a multiplication alone", () => {
    expect(parseInline("2 * 3 * 4")).toEqual([{ kind: "text", text: "2 * 3 * 4" }]);
  });
});

describe("reading the blocks of a reply", () => {
  it("recognises headings, paragraphs, lists and code", () => {
    const blocks = parseBlocks(
      ["# Plan", "", "First line", "second line", "", "- one", "  - nested", "- two", "", "```ts", "const a = 1;", "", "b();", "```"].join(
        "\n",
      ),
    );
    expect(blocks.map((block) => block.kind)).toEqual(["heading", "paragraph", "list", "code"]);
    expect(blocks[0]).toMatchObject({ level: 1 });
    expect(blocks[2]).toMatchObject({
      items: [
        { depth: 0, ordered: false },
        { depth: 1, ordered: false },
        { depth: 0, ordered: false },
      ],
    });
    expect(blocks[3]).toEqual({ kind: "code", language: "ts", text: "const a = 1;\n\nb();" });
  });

  it("keeps formatting marks inside a code block as they are", () => {
    const [code] = parseBlocks("```\n**not bold** # not a heading\n```");
    expect(code).toEqual({ kind: "code", language: "", text: "**not bold** # not a heading" });
  });

  it("reads the language of a code block with other marks or words after it", () => {
    expect(parseBlocks('```ts title="a.ts"\nconst a = 1;\n```\nAfter')).toMatchObject([{ kind: "code", language: "ts", text: "const a = 1;" }, { kind: "paragraph" }]);
    expect(parseBlocks("```c#\nvar a = 1;\n```")).toMatchObject([{ kind: "code", language: "c#", text: "var a = 1;" }]);
    // Three marks around words in a line are no block.
    expect(parseBlocks("```npm test``` runs the tests")).toMatchObject([{ kind: "paragraph" }]);
  });

  it("shows a code block under a step of a list as code, without the indent of the list", () => {
    const blocks = parseBlocks("1. Run this:\n   ```bash\n   npm test\n     --watch\n   ```\n2. Then stop.");
    expect(blocks.map((each) => each.kind)).toEqual(["list", "code", "list"]);
    expect(blocks[1]).toMatchObject({ language: "bash", text: "npm test\n  --watch" });
    expect(blocks[2]).toMatchObject({ items: [{ number: 2 }] });
  });

  it("shows a code block that is still being written", () => {
    expect(parseBlocks("```py\nprint(1)")).toEqual([{ kind: "code", language: "py", text: "print(1)" }]);
  });

  it("recognises numbered lists, quotes and rules", () => {
    const blocks = parseBlocks("1. first\n2. second\n\n> a quote\n> continued\n\n---");
    expect(blocks.map((block) => block.kind)).toEqual(["list", "quote", "rule"]);
    expect(blocks[0]).toMatchObject({ items: [{ ordered: true }, { ordered: true }] });
  });

  it("keeps a bulleted note under a numbered step apart from the numbering", () => {
    const [list] = parseBlocks("1. first\n   - a note\n2. second");
    expect(list).toMatchObject({
      items: [
        { depth: 0, ordered: true },
        { depth: 1, ordered: false },
        { depth: 0, ordered: true },
      ],
    });
  });

  it("recognises a table", () => {
    const [table] = parseBlocks("| Name | State |\n|---|---|\n| a | ready |\n| b | stopped |");
    expect(table).toMatchObject({ kind: "table" });
    if (table?.kind !== "table") throw new Error("not a table");
    expect(table.header).toHaveLength(2);
    expect(table.rows).toHaveLength(2);
  });

  it("recognises a table right under a sentence, and one inside a list", () => {
    expect(parseBlocks("The rows are:\n| Name | State |\n|---|---|\n| a | ready |\nThat is all.").map((each) => each.kind)).toEqual(["paragraph", "table", "paragraph"]);
    const [list, table, more] = parseBlocks("1. Read the rows:\n   | Name | State |\n   |---|---|\n   | a | ready |\n2. Correct them");
    expect(list).toMatchObject({ kind: "list", items: [{ content: [{ kind: "text", text: "Read the rows:" }] }] });
    expect(table).toMatchObject({ kind: "table", rows: [[[{ text: "a" }], [{ text: "ready" }]]] });
    expect(more).toMatchObject({ kind: "list", items: [{ number: 2 }] });
  });

  it("reads the side of each column, a divider of one dash, and a new line inside a cell", () => {
    const [table] = parseBlocks("| Name | Rows | State |\n|:-|-:|:-:|\n| a | 1,077 | ready<br>today |");
    expect(table).toMatchObject({ kind: "table", align: ["left", "right", "center"] });
    if (table?.kind !== "table") throw new Error("not a table");
    expect(table.rows[0]![2]).toEqual([{ kind: "text", text: "ready\ntoday" }]);
  });

  it("does not take a line of dashes under words with a bar for a table", () => {
    expect(parseBlocks("a | b\n---").map((each) => each.kind)).toEqual(["paragraph", "rule"]);
  });

  it("treats a line with a bar but no divider as ordinary text", () => {
    expect(parseBlocks("a | b")[0]).toMatchObject({ kind: "paragraph" });
  });
});

describe("marks inside words and numbers", () => {
  const text = (source: string) => parseInline(source);

  it("leaves names and sums as they were written", () => {
    expect(text("call __init__ first")).toEqual([{ kind: "text", text: "call __init__ first" }]);
    expect(text("2*3*4 is 24")).toEqual([{ kind: "text", text: "2*3*4 is 24" }]);
    expect(text("use snake_case_names here")).toEqual([{ kind: "text", text: "use snake_case_names here" }]);
    expect(text("a**b**c")).toEqual([{ kind: "text", text: "a**b**c" }]);
  });

  it("still makes bold and italic where the marks stand around words", () => {
    expect(text("this is **bold** and *slanted* and _also_ and __two words__")).toEqual([
      { kind: "text", text: "this is " },
      { kind: "bold", children: [{ kind: "text", text: "bold" }] },
      { kind: "text", text: " and " },
      { kind: "italic", children: [{ kind: "text", text: "slanted" }] },
      { kind: "text", text: " and " },
      { kind: "italic", children: [{ kind: "text", text: "also" }] },
      { kind: "text", text: " and " },
      { kind: "bold", children: [{ kind: "text", text: "two words" }] },
    ]);
    expect(text("(**note**)")).toEqual([
      { kind: "text", text: "(" },
      { kind: "bold", children: [{ kind: "text", text: "note" }] },
      { kind: "text", text: ")" },
    ]);
  });
});

describe("the numbers before list items", () => {
  const numbers = (source: string) => {
    const [list] = parseBlocks(source);
    return list?.kind === "list" ? listNumbers(list.items) : [];
  };

  it("begin where they were written, also after bullets", () => {
    expect(numbers("- a\n- b\n1. one\n2. two")).toEqual([0, 0, 1, 2]);
    expect(numbers("6. six\n7. seven")).toEqual([6, 7]);
    expect(numbers("1. one\n1. again\n1. and again")).toEqual([1, 2, 3]);
  });

  it("are counted per level, so a note under a step does not use up a number", () => {
    expect(numbers("1. one\n  - note\n2. two")).toEqual([1, 0, 2]);
  });
});

describe("the Markdown of a page, which the page editor writes with escapes", () => {
  const paragraph = (source: string) => {
    const [first] = parseBlocks(pageMarkdown(source));
    return first?.kind === "paragraph" ? first.content : first;
  };

  it("shows an escaped mark as the mark itself, and never as formatting", () => {
    expect(paragraph("local/\\*.mjs and \\*not italic\\* \\<version>")).toEqual([{ kind: "text", text: "local/*.mjs and *not italic* <version>" }]);
    expect(paragraph("\\- not a list")).toEqual([{ kind: "text", text: "- not a list" }]);
  });

  it("reads a written space, so that bold words that end in a space stay bold", () => {
    expect(paragraph("**The product is&#x20;**`shop`")).toEqual([
      { kind: "bold", children: [{ kind: "text", text: "The product is " }] },
      { kind: "code", text: "shop" },
    ]);
  });

  it("shows an email address without its angle brackets", () => {
    expect(paragraph("Write to <hello@example.com>.")).toEqual([{ kind: "text", text: "Write to hello@example.com." }]);
  });

  it("leaves code as it is written", () => {
    expect(paragraph("`a\\*b&#x20;`")).toEqual([{ kind: "code", text: "a\\*b&#x20;" }]);
    expect(parseBlocks(pageMarkdown("```sh\nls \\*.ts\n```"))).toEqual([{ kind: "code", language: "sh", text: "ls \\*.ts" }]);
  });
});

describe("a hostile text", () => {
  it("does not stop the browser", () => {
    // With one pattern over the whole line, each of these took from half a minute to days.
    for (const line of ["`".repeat(100_000), `# a${" ".repeat(100_000)}b`, "**a ".repeat(25_000), "[a](".repeat(25_000), "a_".repeat(50_000)]) {
      const start = performance.now();
      expect(parseBlocks(pageMarkdown(line)).length).toBeGreaterThan(0);
      expect(performance.now() - start).toBeLessThan(5_000);
    }
  });

  it("keeps each word of a very long line", () => {
    const words = Array.from({ length: 3_000 }, (_, at) => `word${at}`).join(" ");
    const text = parseInline(`${words} **end**`).map((node) => (node.kind === "text" ? node.text : node.kind === "bold" ? "end" : "?")).join("");
    expect(text).toBe(`${words} end`);
  });
});
