import { describe, expect, it } from "vitest";
import { findSection, nearestPassage, outlineOf, pageTextAnswer, PAGE_TEXT_HITS, placeOfPassage, searchPages, searchWords, sectionsOf, useWhenOf, withPassage } from "../src/page-search.js";

/*
 * Finding things in a workspace's pages, for agents (29 November 2026): plain word search, and reading one part of
 * a long page by its heading. Before this an agent could only list every page or read one whole, and the owner's
 * 95,000-character code map could not be read in one answer at all.
 */

const GUIDE = [
  "Use when: changing the product.",
  "",
  "# Product guide",
  "",
  "Intro text.",
  "",
  "## Starting an agent",
  "",
  "How an agent starts.",
  "",
  "```sh",
  "# not a heading: a comment in a shell example",
  "pnpm build",
  "```",
  "",
  "### The **runner**",
  "",
  "The runner keeps the journal.",
  "",
  "## Invoices",
  "",
  "Invoices are sent on the first of the month.",
].join("\n");

describe("the sections of a page", () => {
  it("are its headings, never a line inside a code block, each running to the next heading as high", () => {
    const sections = sectionsOf(GUIDE);
    expect(sections.map((each) => [each.number, each.level, each.heading])).toEqual([
      [1, 1, "Product guide"],
      [2, 2, "Starting an agent"],
      [3, 3, "The runner"],
      [4, 2, "Invoices"],
    ]);
    const starting = findSection(GUIDE, "Starting an agent");
    expect("section" in starting && starting.markdown).toContain("pnpm build");
    expect("section" in starting && starting.markdown).toContain("The runner keeps the journal.");
    expect("section" in starting && starting.markdown).not.toContain("Invoices");
    expect(outlineOf(GUIDE).map((each) => each.heading)).toEqual(["Product guide", "Starting an agent", "The runner", "Invoices"]);
  });

  it("are found by number, by heading in any case, or by the start of one heading", () => {
    const byNumber = findSection(GUIDE, 4);
    expect("section" in byNumber && byNumber.markdown).toBe("## Invoices\n\nInvoices are sent on the first of the month.");
    expect("section" in findSection(GUIDE, "3") && (findSection(GUIDE, "3") as { section: { heading: string } }).section.heading).toBe("The runner");
    expect("section" in findSection(GUIDE, "## invoices")).toBe(true);
    expect("section" in findSection(GUIDE, "Start")).toBe(true);
  });

  it("refuse a heading that is not there, or that more than one starts with, naming the choices", () => {
    const missing = findSection(GUIDE, "Costs");
    expect("refused" in missing && missing.refused).toContain("2. Starting an agent");
    const twice = findSection("## Plan A\n\nx\n\n## Plan B\n\ny", "Plan");
    expect("refused" in twice && twice.refused).toContain("Give its number");
    expect("refused" in findSection("No headings here.", "Intro")).toBe(true);
    expect("refused" in findSection(GUIDE, 9)).toBe(true);
  });
});

describe("searching pages", () => {
  const pages = [
    { id: "page_a", name: "Invoices", path: "Money/Invoices", markdown: "We send invoices on the first.\n\n## Late payers\n\nA reminder goes after 14 days." },
    { id: "page_b", name: "Product guide", path: "Product guide", markdown: GUIDE },
    { id: "page_c", name: "Holidays", path: "Holidays", markdown: "The office is closed in August." },
  ];

  it("ranks pages that hold more of the words first, a name above the text, and quotes the lines with their heading", () => {
    const { words, found } = searchPages(pages, "invoice reminder");
    expect(words).toEqual(["invoice", "reminder"]);
    expect(found.map((each) => each.id)).toEqual(["page_a", "page_b"]);
    expect(found[0]!.matched).toBe(2);
    expect(found[0]!.lines).toContainEqual({ section: "Late payers", text: "A reminder goes after 14 days." });
    expect(found[1]!.lines[0]).toEqual({ section: "Invoices", text: expect.stringContaining("Invoices are sent") });
  });

  it("matches the start of a word only, in any language, and finds nothing for no words", () => {
    expect(searchPages(pages, "voice").found).toEqual([]);
    expect(searchWords("Prix, café; ÉTÉ 2026!")).toEqual(["prix", "café", "été", "2026"]);
    expect(searchPages(pages, "  ,.; ").found).toEqual([]);
    expect(searchPages(pages, "AUGUST").found.map((each) => each.id)).toEqual(["page_c"]);
  });

  it("quotes a long line around the word it holds", () => {
    const long = [{ id: "page_l", name: "Long", path: "Long", markdown: `${"word ".repeat(200)}needle ${"word ".repeat(200)}` }];
    const quoted = searchPages(long, "needle").found[0]!.lines[0]!.text;
    expect(quoted.length).toBeLessThan(240);
    expect(quoted).toContain("needle");
    expect(quoted.startsWith("…")).toBe(true);
  });

  it("answers the command bar with the best pages, one line each, and no line for a page found by its name only", () => {
    const answer = pageTextAnswer(searchPages(pages, "invoice"));
    expect(answer.pages[0]).toEqual({ id: "page_a", name: "Invoices", path: "Money/Invoices", line: { section: null, text: "We send invoices on the first." } });
    const named = pageTextAnswer(searchPages([{ id: "page_n", name: "Penguins", path: "Penguins", markdown: "" }], "penguins"));
    expect(named.pages).toEqual([{ id: "page_n", name: "Penguins", path: "Penguins", line: null }]);
    const many = Array.from({ length: 20 }, (_, at) => ({ id: `page_${at}`, name: `Page ${at}`, path: `Page ${at}`, markdown: "apples" }));
    expect(pageTextAnswer(searchPages(many, "apples")).pages).toHaveLength(PAGE_TEXT_HITS);
  });
});

describe("the passage nearest to one an agent could not find", () => {
  it("names the same words with other spaces or quote marks", () => {
    const page = "The owner’s rule:\nkeep  it short.";
    expect(nearestPassage(page, "The owner's rule: keep it short.")).toEqual({ kind: "spacing", passage: "The owner’s rule:" });
  });

  it("names the line that starts as the passage did, or nothing when none is close", () => {
    const page = "## Costs\n\nThe server costs 5 dollars a month, paid yearly.";
    expect(nearestPassage(page, "The server costs 5 dollars a week")).toEqual({ kind: "line", passage: "The server costs 5 dollars a month, paid yearly." });
    expect(nearestPassage(page, "Something else entirely")).toBeNull();
  });
});

describe("a page's \"Use when\" line, which makes it a knowledge page", () => {
  it("is read from the page's first line, however a person wrote it", () => {
    expect(useWhenOf("Use when: writing to a client.\n\n# Tone")).toBe("writing to a client.");
    expect(useWhenOf("\n\n**Use when:** answering about refunds")).toBe("answering about refunds");
    expect(useWhenOf("> use WHEN： planning a launch")).toBe("planning a launch");
    expect(useWhenOf("*Use when*: on call")).toBe("on call");
  });

  it("is not found anywhere but the first line, nor when it says nothing", () => {
    expect(useWhenOf("# Tone\n\nUse when: writing")).toBeNull();
    expect(useWhenOf("Use when:   ")).toBeNull();
    expect(useWhenOf("")).toBeNull();
    expect(useWhenOf("Used whenever we can")).toBeNull();
  });
});

describe("the place of a passage", () => {
  const page = "Top.\n\n| Step   | Who       |\n| ------ | :-------: |\n| 1      | The owner |\n\n    code  here\n\nEnd.";
  const change = (find: string, replace: string) => {
    const place = placeOfPassage(page, find);
    return place === null || place === "many" ? place : withPassage(page, place, find, replace);
  };

  it("is found with other spaces inside its lines, and leaves everything around it", () => {
    expect(change("| 1 | The owner |", "| 1 | You |")).toBe(page.replace("| 1      | The owner |", "| 1 | You |"));
    expect(change("| Step | Who |\n| --- | :---: |\n| 1 |", "| 2 |")).toBe("Top.\n\n| 2 | The owner |\n\n    code  here\n\nEnd.");
  });

  it("keeps the blank lines around a passage that came with some of its own", () => {
    expect(change("| 1 | The owner |\n", "| 1 | You |\n")).toBe(page.replace("| 1      | The owner |", "| 1 | You |"));
    expect(change("\n| 1 | The owner |", "")).toBe(page.replace("\n| 1      | The owner |", ""));
    expect(change("  | 1 | The owner |  ", "  | 1 | You |  ")).toBe(page.replace("| 1      | The owner |", "| 1 | You |"));
  });

  it("is not found with another line break or another start of a line", () => {
    expect(change("Top. | Step", "x")).toBeNull();
    expect(change("Top.\n| Step", "x")).toBeNull();
    expect(change("\n\n  code here", "x")).not.toContain("    x");
    expect(change("End.\nMore", "x")).toBeNull();
    expect(change("   ", "x")).not.toBe("x");
  });

  it("takes little time on a long page", () => {
    const long = `${page}\n`.repeat(4_000);
    const began = performance.now();
    expect(placeOfPassage(`${long}| last    | row |`, "| last | row |")).toMatchObject({ end: long.length + 19 });
    expect(performance.now() - began).toBeLessThan(2_000);
  });
});
