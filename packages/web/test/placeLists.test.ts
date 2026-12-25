import { describe, expect, it } from "vitest";
import { pageExcerpt } from "../src/placeLists";

describe("a page's first lines on its card", () => {
  it("keeps the words and leaves out the marks of headings, lists, links, emphasis and inner pages", () => {
    const markdown = [
      "# The plan",
      "",
      "↳ [[Design]]",
      "- [x] Ship **the first** part, see [[Plan/Costs]] and [the site](https://catervas.com)",
      "> A quote with `code` and $E = mc^2$",
      "---",
      "| a | b |",
      "|---|---|",
    ].join("\n");
    expect(pageExcerpt(markdown)).toBe("The plan Ship the first part, see Costs and the site A quote with code and E = mc^2 a b");
  });

  it("leaves out a first heading that only repeats the page's name", () => {
    expect(pageExcerpt("# Launch plan\n\nWe launch in December.", 220, "Launch plan")).toBe("We launch in December.");
    expect(pageExcerpt("# Another title\n\nText", 220, "Launch plan")).toBe("Another title Text");
  });

  it("ends a long page with an ellipsis, and an empty page gives nothing", () => {
    const text = pageExcerpt("word ".repeat(200), 50);
    expect(text.length).toBe(50);
    expect(text.endsWith("…")).toBe(true);
    expect(pageExcerpt("")).toBe("");
  });
});
