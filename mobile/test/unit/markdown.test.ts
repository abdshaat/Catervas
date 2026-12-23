import { describe, expect, it } from "vitest";
import { parseBlocks, parseInline, type Inline } from "../../../packages/web/src/markdownLogic";
import { pageText } from "../../src/pageText";

/* The app reads Markdown with the dashboard's own reader. These hold what its screens rely on. */
const words = (parts: Inline[]): string => parts.map((part) => ("text" in part ? part.text : words(part.children))).join("");

describe("an agent's Markdown", () => {
  it("reads headings, lists, code and paragraphs", () => {
    const blocks = parseBlocks("# Done\n\nI changed **two** files.\nThey pass.\n\n- one\n  - inner\n\n2. two\n\n```ts\nconst a = 1;\n\nb();\n```\n---\n> note");
    expect(blocks.map((block) => block.kind)).toEqual(["heading", "paragraph", "list", "list", "code", "rule", "quote"]);
    expect(blocks[2]).toMatchObject({ items: [{ depth: 0 }, { depth: 1 }] });
    expect(blocks[4]).toMatchObject({ text: "const a = 1;\n\nb();" });
  });

  it("shows code whose end is not written yet", () => {
    expect(parseBlocks("```\nhalf")).toMatchObject([{ kind: "code", text: "half" }]);
  });

  it("keeps the columns of a table", () => {
    expect(parseBlocks("| a | b |\n| -- | -- |\n| 1 | 2 |")).toMatchObject([{ kind: "table", header: [[{ text: "a" }], [{ text: "b" }]], rows: [[[{ text: "1" }], [{ text: "2" }]]] }]);
  });

  it("opens only web and mail addresses", () => {
    expect(parseInline("[site](https://a.example/x) [bad](javascript:alert(1))").filter((part) => part.kind === "link")).toMatchObject([{ href: "https://a.example/x" }]);
  });

  it("loses no word", () => {
    const text = "a * b ** c ` d [e] (f) _g_h";
    expect(words(parseInline(text))).toBe(text);
  });
});

describe("a page of the workspace", () => {
  it("shows no marks of the page editor, and names its pictures", () => {
    const [line] = parseBlocks(pageText("Merged&#x20;by 2 \\* 3\n"));
    expect(line?.kind === "paragraph" && words(line.content)).toBe("Merged by 2 * 3");
    const [picture] = parseBlocks(pageText("![The front page](files/f_1.png)"));
    expect(picture?.kind === "paragraph" && words(picture.content)).toBe("Picture: The front page");
  });
});
