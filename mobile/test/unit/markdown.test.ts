import { describe, expect, it } from "vitest";
import { parseBlocks, parseInline, type Inline } from "../../../packages/web/src/markdownLogic";
import { pageText } from "../../src/pageText";

/* The app reads Markdown with the dashboard's own reader. These hold what its screens rely on. */
const words = (parts: Inline[]): string => parts.map((part) => ("text" in part ? part.text : words(part.children))).join("");

describe("an agent's Markdown", () => {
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
  it("opens in a moment, whatever an agent wrote in it", () => {
    const start = Date.now();
    for (const piece of ["![", "![a](", "![a]", "!["  + "b".repeat(9)]) pageText(`\`\`\`\n${piece.repeat(Math.ceil(200_000 / piece.length))}\n\`\`\``);
    expect(Date.now() - start).toBeLessThan(2_000);
  });

  it("shows no marks of the page editor, and names its pictures", () => {
    const [line] = parseBlocks(pageText("Merged&#x20;by 2 \\* 3\n"));
    expect(line?.kind === "paragraph" && words(line.content)).toBe("Merged by 2 * 3");
    const [picture] = parseBlocks(pageText("![The front page](files/f_1.png)"));
    expect(picture?.kind === "paragraph" && words(picture.content)).toBe("Picture: The front page");
    expect(pageText("![a](x.png) and ![b](y.png)")).toBe("*Picture: a* and *Picture: b*");
  });
});
