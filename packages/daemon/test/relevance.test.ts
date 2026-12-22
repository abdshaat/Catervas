import { describe, expect, it } from "vitest";
import { bestFits, fitScores, subjectWords } from "../src/relevance.js";

/* Which guides and lessons fit the words of a request, by plain words and with no model (22 December 2026). */

describe("the words of a request", () => {
  it("are taken without their endings and without words that say nothing", () => {
    expect(new Set(subjectWords("release releases released releasing")).size).toBe(1);
    expect(subjectWords("Please make the invoices work, and test the invoice")).toEqual([...subjectWords("invoice"), "test", ...subjectWords("invoice")]);
    expect(subjectWords("the and of to")).toEqual([]);
  });

  it("read any language and no marks", () => {
    expect(subjectWords("Prüfe die Rechnung: `gh pr edit`")).toEqual(expect.arrayContaining(["rechnung", "edit"]));
  });
});

describe("how well a text fits", () => {
  const texts = ["the sign-in of a connector fails", "a page of the website changes", "the website goes down", "a sheet of numbers"];

  it("gives 0 without a shared word, and more for a word that few texts hold", () => {
    const [connector, page, down, sheet] = fitScores("The website sign-in of the connector is broken", texts);
    expect(sheet).toBe(0);
    expect(connector).toBeGreaterThan(page!);
    expect(page).toBeGreaterThan(0);
    expect(down).toBeGreaterThan(0);
  });

  it("gives nothing for an empty request, and picks no text under the least score", () => {
    expect(fitScores("", texts)).toEqual([0, 0, 0, 0]);
    expect(bestFits("", texts, 3, 0.1)).toEqual([]);
    expect(bestFits("connector", texts, 3, 100)).toEqual([]);
    expect(bestFits("connector website", texts, 1, 0.1)).toHaveLength(1);
  });

  it("is quick for a long request and many texts", () => {
    const start = performance.now();
    fitScores("word another release ".repeat(20_000), Array.from({ length: 500 }, (_, i) => `guide ${i} about releases and words`));
    expect(performance.now() - start).toBeLessThan(1_000);
  });
});
