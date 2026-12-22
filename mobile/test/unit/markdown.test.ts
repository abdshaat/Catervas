import { describe, expect, it } from "vitest";
import { readInline, readMarkdown } from "../../src/markdown";

describe("an agent's Markdown", () => {
  it("reads headings, lists, code and paragraphs", () => {
    const blocks = readMarkdown("# Done\n\nI changed **two** files.\nThey pass.\n\n- one\n  - inner\n2. two\n\n```ts\nconst a = 1;\n\nb();\n```\n---\n> note");
    expect(blocks.map((block) => block.kind)).toEqual(["heading", "paragraph", "item", "item", "item", "code", "rule", "quote"]);
    expect(blocks[1]).toEqual({ kind: "paragraph", inline: [{ kind: "text", text: "I changed " }, { kind: "bold", text: "two" }, { kind: "text", text: " files.\nThey pass." }] });
    expect(blocks[3]).toMatchObject({ depth: 1, mark: "•" });
    expect(blocks[4]).toMatchObject({ mark: "2." });
    expect(blocks[5]).toEqual({ kind: "code", text: "const a = 1;\n\nb();" });
  });

  it("shows code whose end is not written yet", () => {
    expect(readMarkdown("```\nhalf")).toEqual([{ kind: "code", text: "half" }]);
  });

  it("keeps the rows of a table together", () => {
    expect(readMarkdown("| a | b |\n| - | - |\n| 1 | 2 |")).toEqual([{ kind: "code", text: "| a | b |\n| - | - |\n| 1 | 2 |" }]);
  });

  it("opens only web addresses", () => {
    expect(readInline("[site](https://a.example/x) [bad](javascript:alert(1))")).toEqual([
      { kind: "link", text: "site", url: "https://a.example/x" },
      { kind: "text", text: " [bad](javascript:alert(1))" },
    ]);
  });

  it("loses no word", () => {
    const text = "a * b ** c ` d [e] (f) _g_";
    expect(readInline(text).map((part) => part.text).join("")).toBe(text);
  });
});
