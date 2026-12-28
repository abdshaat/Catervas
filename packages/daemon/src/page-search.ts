/*
 * Reading pages the way an agent needs to when a workspace holds many of them, or long ones: finding the pages that
 * hold some words, and reading one part of a page by its heading. Both work on a page's Markdown, as agents read it.
 * A line inside a fenced code block is never a heading, so a "#" comment in a shell example does not split a page.
 *
 * Search is plain word search, done here, with no AI model: Catervas provides none, and a person's own key is never
 * spent on it.
 */

import { markdownHeading } from "@catervas/core";
import { atOnce } from "./asker.js";

/** One part of a page: a heading and everything under it until the next heading of the same or a higher level. */
export interface PageSection {
  /** Counted from 1 in the order the headings appear. */
  number: number;
  heading: string;
  /** 1 for "#", 2 for "##", and so on. */
  level: number;
  /** Where its heading line starts and where the section ends, in characters of the page's Markdown. */
  start: number;
  end: number;
}

/** The longest page, in characters of Markdown, that read_page gives whole without being asked to. */
export const WHOLE_PAGE_LIMIT = 40_000;

/** The most pages a search answers with, and the most lines it quotes from each. */
export const SEARCH_LIMITS = { results: 10, most: 25, snippets: 3, snippet: 220, words: 12 } as const;

/** A heading as Markdown writes it, with up to three spaces before it. */
const headingAt = (line: string) => markdownHeading(line.replace(/^ {1,3}(?=#)/, ""));
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/** A page's lines, each with where it starts and whether it sits inside a fenced code block. */
function lines(markdown: string): { text: string; at: number; fenced: boolean }[] {
  const out: { text: string; at: number; fenced: boolean }[] = [];
  let fence: string | null = null;
  let at = 0;
  for (const text of markdown.split("\n")) {
    const opens = FENCE.exec(text);
    if (fence === null && opens) {
      out.push({ text, at, fenced: true });
      fence = opens[1]![0]!.repeat(opens[1]!.length);
    } else if (fence !== null) {
      out.push({ text, at, fenced: true });
      if (opens && opens[1]!.startsWith(fence)) fence = null;
    } else {
      out.push({ text, at, fenced: false });
    }
    at += text.length + 1;
  }
  return out;
}

/** The text of a heading without Markdown's marks for bold, italics and code. */
function plainHeading(text: string): string {
  return text.replace(/[*_`]+/g, "").replace(/\s+/g, " ").trim();
}

/** The sections of a page, one for each heading outside a code block, in order. */
export function sectionsOf(markdown: string): PageSection[] {
  const found: Omit<PageSection, "end">[] = [];
  for (const line of lines(markdown)) {
    if (line.fenced) continue;
    const match = headingAt(line.text);
    if (match) found.push({ number: found.length + 1, heading: plainHeading(match.text), level: match.level, start: line.at });
  }
  // Backwards, with the last start of each level, so that a page of very many headings is read one time.
  const starts = Array<number>(7).fill(markdown.length);
  const ended: PageSection[] = [];
  for (const section of found.reverse()) {
    ended.push({ ...section, end: Math.min(...starts.slice(0, section.level + 1)) });
    starts[section.level] = section.start;
  }
  return ended.reverse();
}

/** A page's headings as an agent is shown them to pick one: number, heading, level and size. */
export function outlineOf(markdown: string): { number: number; heading: string; level: number; characters: number }[] {
  return sectionsOf(markdown).map(({ number, heading, level, start, end }) => ({ number, heading, level, characters: end - start }));
}

/**
 * The section an agent asked for, by its number in the outline or by its heading. A heading is matched without
 * regard to capitals, spaces or Markdown's marks, and else by its start, when only one heading starts so.
 */
export function findSection(markdown: string, wanted: string | number): { section: PageSection; markdown: string } | { refused: string } {
  const sections = sectionsOf(markdown);
  if (sections.length === 0) return { refused: "This page has no headings, so it has no sections to read one by one. Read it whole instead." };
  const choices = () => sections.map((each) => `${each.number}. ${each.heading}`).join("; ");
  let found: PageSection | undefined;
  const asNumber = typeof wanted === "number" ? wanted : /^\s*\d+\s*$/.test(wanted) ? Number(wanted) : null;
  if (asNumber !== null) {
    found = sections.find((each) => each.number === asNumber);
    if (!found) return { refused: `This page has no section ${asNumber}. Its sections are: ${choices()}.` };
  } else {
    const key = (text: string) => plainHeading(text).toLowerCase();
    const asked = key(String(wanted).replace(/^#+\s*/, ""));
    if (asked === "") return { refused: `Say which section to read, by its heading or its number. Its sections are: ${choices()}.` };
    const exact = sections.filter((each) => key(each.heading) === asked);
    const starting = exact.length > 0 ? exact : sections.filter((each) => key(each.heading).startsWith(asked));
    if (starting.length === 0) return { refused: `This page has no section called "${wanted}". Its sections are: ${choices()}.` };
    if (starting.length > 1 && exact.length === 0) {
      return { refused: `More than one section starts with "${wanted}": ${starting.map((each) => `${each.number}. ${each.heading}`).join("; ")}. Give its number.` };
    }
    found = starting[0]!;
  }
  return { section: found, markdown: markdown.slice(found.start, found.end).trimEnd() };
}

/** The words of a search, in lower case, without repeats: letters and digits of any language. */
export function searchWords(query: string): string[] {
  const words = (query.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? []).map((word) => word.replace(/(?<!['’-])['’-]+$/, ""));
  return [...new Set(words.filter((word) => word !== ""))].slice(0, SEARCH_LIMITS.words);
}

/** A page as a search reads it. */
export interface SearchablePage {
  id: string;
  name: string;
  path: string;
  markdown: string;
}

/** A page a search found, best first. */
export interface PageFound {
  id: string;
  name: string;
  path: string;
  /** How many of the words it holds, in its name or its text. */
  matched: number;
  /** Lines that hold the words, each with the heading of the section it sits under, if any. */
  lines: { section: string | null; text: string }[];
  score: number;
  /** The artifact kind, omitted for a page. */
  kind?: "design_system" | "sheet" | "whiteboard";
  /** For a design system: the dashboard's address that opens it. */
  open?: string;
  /** True for a guide of the Context center, a page for agents. */
  guide?: boolean;
}

/** A line around the first of the words in it, short enough to quote. */
function quote(text: string, words: string[]): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= SEARCH_LIMITS.snippet) return flat;
  const lower = flat.toLowerCase();
  const first = Math.min(...words.map((word) => lower.indexOf(word)).filter((at) => at >= 0));
  const from = Math.max(0, Math.min(Number.isFinite(first) ? first - 60 : 0, flat.length - SEARCH_LIMITS.snippet));
  const piece = flat.slice(from, from + SEARCH_LIMITS.snippet).trim();
  return `${from > 0 ? "…" : ""}${piece}${from + SEARCH_LIMITS.snippet < flat.length ? "…" : ""}`;
}

/**
 * The pages that hold the words, best first: those that hold more of the words come first, a word in a page's name
 * counts for more than one in its text, and a page whose lines hold several of the words together comes before one
 * where they are scattered. A word matches the start of a word in the page, so "invoice" finds "invoices".
 */
export function searchPages(pages: Iterable<SearchablePage>, query: string): { words: string[]; found: PageFound[] } {
  return atOnce(searchSteps(pages, query));
}

/** The same search, one page for each step. A null is a step without a page. */
export function* searchSteps(pages: Iterable<SearchablePage | null>, query: string): Generator<undefined, { words: string[]; found: PageFound[] }> {
  const words = searchWords(query);
  if (words.length === 0) return { words, found: [] };
  const pattern = (word: string) => new RegExp(`(?<![\\p{L}\\p{N}])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "iu");
  const patterns = words.map(pattern);
  const found: PageFound[] = [];
  for (const page of pages) {
    yield;
    if (page === null) continue;
    const inName = patterns.map((each) => each.test(page.name) || each.test(page.path));
    const hits: { at: number; text: string; count: number }[] = [];
    const inText = words.map(() => false);
    for (const line of lines(page.markdown)) {
      if (line.text.trim() === "") continue;
      const which = patterns.map((each) => each.test(line.text));
      const count = which.filter(Boolean).length;
      if (count === 0) continue;
      which.forEach((hit, index) => {
        if (hit) inText[index] = true;
      });
      // A heading counts, but is not quoted: the lines under it are, with the heading named beside them.
      if (!line.fenced && headingAt(line.text) !== null) continue;
      hits.push({ at: line.at, text: line.text, count });
    }
    const matched = words.filter((_, index) => inName[index] || inText[index]).length;
    if (matched === 0) continue;
    hits.sort((a, b) => b.count - a.count);
    const best = hits[0]?.count ?? 0;
    // Only for the lines that are quoted: a page can hold very many lines and very many headings.
    const sections = sectionsOf(page.markdown);
    const heading = (at: number) => sections.filter((each) => each.start <= at && at < each.end).at(-1)?.heading ?? null;
    const score = matched * 100 + inName.filter(Boolean).length * 30 + best * 10 + Math.min(hits.length, 10);
    found.push({
      id: page.id,
      name: page.name,
      path: page.path,
      matched,
      lines: hits.slice(0, SEARCH_LIMITS.snippets).map(({ at, text }) => ({ section: heading(at), text: quote(text, words) })),
      score,
    });
  }
  found.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
  return { words, found };
}

/** Whether a line only divides the head of a table from its rows, such as "| --- | :---: |". */
const dividesTable = (line: string) => line.includes("|") && line.includes("--") && /^[\s:|-]+$/.test(line);

/**
 * A text with each run of spaces inside a line as one space, no spaces at the ends of lines and short lines under the
 * heads of tables, and where in the text each character came from. Line breaks and the spaces that start a line stay,
 * because they carry meaning.
 */
function withoutFilling(text: string): { flat: string; from: number[]; to: number[] } {
  let flat = "";
  const from: number[] = [];
  const to: number[] = [];
  let lineStart = 0;
  for (const line of text.split("\n")) {
    if (lineStart > 0) {
      flat += "\n";
      from.push(lineStart - 1);
      to.push(lineStart);
    }
    const rule = dividesTable(line);
    for (const part of line.trimEnd().matchAll(rule ? /^\s+|\s+|-+|[^\s-]/g : /^\s+|\s+|\S/gu)) {
      const start = lineStart + part.index;
      const end = start + part[0].length;
      const put = part.index > 0 && /^\s/.test(part[0]) ? " " : rule && part[0].startsWith("-") ? "-" : part[0];
      for (let at = 0; at < put.length; at++) {
        flat += put[at];
        from.push(put.length === part[0].length ? start + at : start);
        to.push(put.length === part[0].length ? start + at + 1 : end);
      }
    }
    lineStart += line.length + 1;
  }
  return { flat, from, to };
}

/**
 * Where a passage is, letter for letter or, when it is not there so, with other spaces inside its lines. Catervas fills
 * the columns of a table with spaces, and an agent that names a row seldom copies them. "many" when it is there more
 * than once, null when it is not there.
 */
export function placeOfPassage(markdown: string, find: string): { start: number; end: number } | "many" | null {
  const exact = markdown.indexOf(find);
  if (exact >= 0) return markdown.indexOf(find, exact + 1) >= 0 ? "many" : { start: exact, end: exact + find.length };
  const wanted = withoutFilling(find.trim()).flat;
  if (wanted === "") return null;
  const page = withoutFilling(markdown);
  const at = page.flat.indexOf(wanted);
  if (at < 0) return null;
  if (page.flat.indexOf(wanted, at + 1) >= 0) return "many";
  return { start: page.from[at]!, end: page.to[at + wanted.length - 1]! };
}

/** A page with the passage at `place` replaced. A passage found with other spaces was found without the blanks around it. */
export function withPassage(markdown: string, place: { start: number; end: number }, find: string, replace: string): string {
  let { start, end } = place;
  let text = replace;
  if (markdown.slice(start, end) !== find) {
    const [before, after] = [find.slice(0, find.length - find.trimStart().length), find.slice(find.trimEnd().length)];
    if (before !== "" && markdown.slice(0, start).endsWith(before)) start -= before.length;
    else if (text.startsWith(before)) text = text.slice(before.length);
    if (after !== "" && markdown.startsWith(after, end)) end += after.length;
    else if (text.endsWith(after)) text = text.slice(0, text.length - after.length);
  }
  return markdown.slice(0, start) + text + markdown.slice(end);
}

/**
 * Where a passage an agent asked to replace most likely is, when it is not in the page exactly: the same words with
 * other spaces or quote marks, or else the line that starts as its first line does. Null when nothing is close.
 */
export function nearestPassage(markdown: string, find: string): { kind: "spacing" | "line"; passage: string } | null {
  const normal = (text: string) => text.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, " ").trim();
  const wanted = normal(find);
  if (wanted === "") return null;
  const firstLine = normal(find.split("\n").find((line) => line.trim() !== "") ?? "");
  const start = firstLine.slice(0, Math.min(20, firstLine.length));
  const line =
    start.length < 8
      ? undefined
      : markdown.split("\n").find((each) => {
          const flat = normal(each);
          return flat.includes(start) || (flat.length >= 8 && wanted.startsWith(flat));
        });
  // The same words with other spaces, line breaks or quote marks.
  if (normal(markdown).includes(wanted)) return { kind: "spacing", passage: (line ?? wanted).trim().slice(0, 300) };
  return line === undefined ? null : { kind: "line", passage: line.trim().slice(0, 300) };
}

/** A knowledge page: one whose first line says when to read it. */
export interface KnowledgePage {
  revision?: number;
  id: string;
  name: string;
  path: string;
  /** What its first line says, after "Use when:". */
  useWhen: string;
  /** When it last changed, in milliseconds. */
  changedAt: number;
  /** How long its Markdown is, in characters, so that an agent can tell what reading it costs. */
  characters?: number;
  /** True when it holds nothing yet beyond its first line, headings and placeholders in italics. */
  empty?: boolean;
  /** When an agent last read it, in milliseconds, or null when none has. */
  readAt?: number | null;
}

/**
 * Whether a knowledge page holds nothing yet: only its "Use when" line, headings, placeholders in italics and the
 * lines of the pages inside it, as a starter page does before anyone writes in it.
 */
export function holdsNothing(markdown: string): boolean {
  const rest = markdown
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
  return rest.slice(useWhenOf(markdown) ? 1 : 0).every((line) => /^#{1,6}\s/.test(line) || /^↳/.test(line) || /^(\*[^*]+\*|_[^_]+_)$/.test(line));
}

/**
 * What a page's first line says after "Use when:", which marks it as one of the workspace's knowledge pages, or null.
 * The words may be bold or in a quote, as a person may write them, and their case does not matter.
 */
export function useWhenOf(markdown: string): string | null {
  const first = markdown.split("\n").find((line) => line.trim() !== "");
  if (first === undefined) return null;
  const match = /^\s*(?:>\s*)?(?:\*\*|__|\*|_)?use when(?:\*\*|__|\*|_)?\s*[:：](.+)$/i.exec(first);
  if (!match) return null;
  const words = match[1]!.replace(/^[*_\s]+|(?<![*_\s])[*_\s]+$/g, "").trim();
  return words === "" ? null : words;
}

/** A page the command bar found by the words inside it: where it is and the first line that holds them. */
export interface PageTextHit {
  id: string;
  name: string;
  path: string;
  /** The best line that holds the words, with the heading it sits under, or null when only the name matched. */
  line: { section: string | null; text: string } | null;
  /** "design_system" for a design system, which opens in the Design System; left out for a page. */
  kind?: "design_system" | "sheet" | "whiteboard";
}

/** The most pages the command bar's search answers with. */
export const PAGE_TEXT_HITS = 8;

/** What GET /api/groups/:id/pages/search answers: the best pages of a search, each with one line to show. */
export function pageTextAnswer(result: { words: string[]; found: PageFound[] }): { words: string[]; pages: PageTextHit[] } {
  return {
    words: result.words,
    pages: result.found
      .slice(0, PAGE_TEXT_HITS)
      .map((page) => ({ id: page.id, name: page.name, path: page.path, line: page.lines[0] ?? null, ...(page.kind && { kind: page.kind }) })),
  };
}
