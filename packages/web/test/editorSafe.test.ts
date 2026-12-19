import { BlockNoteEditor } from "@blocknote/core";
import { describe, expect, it } from "vitest";
import { editorSafe } from "../src/editorSafe";

/*
 * Pages that could not be shown, 3 December 2026: the editor refuses a whole page whose code also has another style or
 * sits inside a link. These checks open the real editor, so they show what it refuses and that the safe blocks open.
 */

const paragraph = (content: unknown[]) => [{ type: "paragraph", content }];
const CASES: Record<string, unknown[]> = {
  "bold code": paragraph([{ type: "text", text: "main", styles: { bold: true, code: true } }]),
  "italic code": paragraph([{ type: "text", text: "a", styles: { italic: true, code: true } }]),
  "struck-through code": paragraph([{ type: "text", text: "b", styles: { strike: true, code: true } }]),
  "coloured code": paragraph([{ type: "text", text: "c", styles: { textColor: "red", code: true } }]),
  "code inside a link": paragraph([{ type: "link", href: "https://example.com", content: [{ type: "text", text: "x", styles: { code: true } }] }]),
  "code in a table": [
    {
      type: "table",
      content: { type: "tableContent", rows: [{ cells: [{ type: "tableCell", content: [{ type: "text", text: "d", styles: { bold: true, code: true } }] }] }] },
    },
  ],
};

const opens = (blocks: unknown[]) => {
  try {
    BlockNoteEditor.create({ initialContent: blocks as never });
    return true;
  } catch {
    return false;
  }
};

describe("a page's saved blocks, made safe for the editor", () => {
  it("open, where the editor refuses them as they were", () => {
    for (const [name, blocks] of Object.entries(CASES)) {
      expect(opens(blocks), `${name} as it was`).toBe(false);
      expect(opens(editorSafe(blocks)), `${name} made safe`).toBe(true);
    }
  });

  it("keep the text and its code, and leave a page that opens unchanged", () => {
    expect(editorSafe(CASES["bold code"]!)).toEqual(paragraph([{ type: "text", text: "main", styles: { code: true } }]));
    const fine = paragraph([{ type: "text", text: "Bold", styles: { bold: true } }, { type: "text", text: "code", styles: { code: true } }]);
    expect(editorSafe(fine)).toEqual(fine);
    expect(opens(fine)).toBe(true);
  });
});

describe("links between pages and lines of pages inside kept from before 18 December 2026", () => {
  const old = [
    { type: "paragraph", content: [{ type: "text", text: "See ", styles: {} }, { type: "pageLink", props: { pageId: "page_1", name: "Cloud plan" } }, { type: "pageLink", props: { pageId: "page_2", name: "" } }] },
    { type: "page", props: { pageId: "page_3" } },
    { type: "bulletListItem", content: [{ type: "text", text: "Item", styles: {} }], children: [{ type: "page", props: { pageId: "page_4" } }] },
    { type: "table", content: { type: "tableContent", rows: [{ cells: [[{ type: "pageLink", props: { pageId: "page_5", name: "Budget" } }]] }] } },
  ];

  it("open as plain text, where the editor, which no longer knows them, refuses them as they were", () => {
    expect(opens(old)).toBe(false);
    const safe = editorSafe(old);
    expect(opens(safe)).toBe(true);
    expect(safe.map((block) => (block as { type: string }).type)).toEqual(["paragraph", "bulletListItem", "table"]);
    expect((safe[0] as { content: unknown[] }).content).toEqual([
      { type: "text", text: "See ", styles: {} },
      { type: "text", text: "Cloud plan", styles: {} },
    ]);
    expect((safe[1] as { children: unknown[] }).children).toEqual([]);
    expect(JSON.stringify(safe[2])).toContain('{"type":"text","text":"Budget","styles":{}}');
  });
});
