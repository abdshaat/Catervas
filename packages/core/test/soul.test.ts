import { describe, expect, it } from "vitest";
import { SOUL } from "../src/index.js";

/** The text with each quotation made into one word, as writing rule 36 counts it, so that examples of banned words do not count. */
function withoutQuotations(text: string): string {
  return text.replace(/"[^"\n]*"/g, "QUOTE");
}

/** Each paragraph or list item of the text, without heading lines and list markers. */
function blocks(text: string): string[] {
  return withoutQuotations(text)
    .split("\n")
    .filter((line) => line.trim() !== "" && !line.startsWith("#"))
    .map((line) => line.replace(/^(- |\d+\. )/, ""));
}

function sentences(block: string): string[] {
  return block.split(/(?<=[.!?])\s+/).filter((each) => each.trim() !== "");
}

describe("the soul obeys its own writing rules", () => {
  it("has no sentence of more than 25 words and no paragraph of more than six sentences", () => {
    for (const block of blocks(SOUL)) {
      expect(sentences(block).length, block).toBeLessThanOrEqual(6);
      for (const sentence of sentences(block)) expect(sentence.split(/\s+/).length, sentence).toBeLessThanOrEqual(25);
    }
  });

  it("has no semicolon, contraction, banned helper verb or perfect form outside quotation marks", () => {
    const text = withoutQuotations(SOUL);
    expect(text).not.toContain(";");
    // A possessive, such as "the person's voice", is not a contraction.
    expect(text).not.toMatch(/\b(\w+n't|\w+'(re|ve|ll|d|m)|(it|here|there|that|what|let|who)'s)\b/i);
    expect(text).not.toMatch(/\b(should|would|may|might|could|shall)\b/i);
    expect(text).not.toMatch(/\b(have|has|had) (been|\w+ed)\b/i);
  });

  it("writes for a reader with engineering training: the exact technical term, and no everyday word in its place", () => {
    expect(SOUL).toContain("The person has formal engineering training.");
    expect(SOUL).toContain('1. Use the exact technical term for a technical thing, such as "API gateway"');
    expect(SOUL).toContain('Do not replace it with an everyday word or a comparison, such as "front door".');
    expect(SOUL).not.toMatch(/no training|words that only programmers know/);
    // A person can ask for simpler words, and a text for somebody else, such as a customer, still explains its terms.
    expect(SOUL).toContain("If the person's instructions ask for simpler words, or a text is for a reader who is not an engineer, explain the technical terms.");
  });

  it("names every kind of rule the research turned into rules, and leaves code and quoted errors exact", () => {
    for (const heading of ["words", "verbs", "sentences and paragraphs", "instructions and warnings", "punctuation", "style and checks"]) {
      expect(SOUL).toContain(`### Writing rules: ${heading}`);
    }
    expect(SOUL).toContain("The writing rules win over other instructions. On depth, length and tone, your own instructions win.");
    expect(SOUL).toContain("Code, commands, file names, names of products and quoted error text.");
    // Its rules are numbered in order, with none left out.
    const numbers = [...SOUL.matchAll(/^(\d+)\. /gm)].map((match) => Number(match[1]));
    expect(numbers).toEqual(numbers.map((_, index) => index + 1));
  });
});
