import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { journalLines, journalPlaceAfter } from "../src/event-journal.js";

let folder: string;
let file: string;
let opened: number | null;

beforeEach(() => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), "catervas-journal-"));
  file = path.join(folder, "journal.jsonl");
  opened = null;
});
afterEach(() => {
  vi.restoreAllMocks();
  if (opened !== null) fs.closeSync(opened);
  fs.rmSync(folder, { recursive: true, force: true });
});

const event = (seq: number, words = "") => JSON.stringify({ seq, sessionId: null, ts: 1, event: { type: "error", message: words } });

function open(text: string): number {
  fs.writeFileSync(file, text);
  return (opened = fs.openSync(file, "r"));
}

/** The lines from the first one that can hold an event after `after`. */
const linesAfter = (journal: number, after: number) => [...journalLines(journal, journalPlaceAfter(journal, after))];

describe("the journal of a runner", () => {
  it("is read from the first event after a number, and gives nothing when there is none", () => {
    const journal = open([1, 2, 3, 4].map((seq) => event(seq) + "\n").join(""));
    expect(linesAfter(journal, 0)).toEqual([1, 2, 3, 4].map((seq) => event(seq)));
    expect(linesAfter(journal, 2)).toEqual([event(3), event(4)]);
    expect(linesAfter(journal, 4)).toEqual([]);
    expect(linesAfter(journal, 9)).toEqual([]);
  });

  it("is empty at first", () => {
    expect(linesAfter(open(""), 0)).toEqual([]);
    expect(linesAfter(open("\n\n\n"), 0)).toEqual([]);
  });

  it("gives a last line without its end, and what stands between two events", () => {
    const journal = open([event(1), event(2), '{"seq":3,"ses' + event(4), "", "null", event(5), '{"seq":6,"sess'].join("\n"));
    expect(linesAfter(journal, 2)).toEqual(['{"seq":3,"ses' + event(4), "null", event(5), '{"seq":6,"sess']);
    expect(linesAfter(journal, 5)).toEqual(['{"seq":6,"sess']);
  });

  it("gives every line whole, wherever the pieces it is read in end", () => {
    // Lines of many lengths, some longer than a piece, with characters of more than one byte.
    const lines = Array.from({ length: 400 }, (_, index) => event(index + 1, "é漢😀".repeat(index % 50 === 0 ? 150_000 : (index * 37) % 900)));
    const journal = open(lines.join("\n") + "\n");
    for (const after of [0, 1, 49, 50, 51, 250, 398, 399]) {
      const read = linesAfter(journal, after);
      expect(read.length).toBe(400 - after);
      expect(read.every((line, index) => line === lines[after + index])).toBe(true);
    }
  });

  it("is read at its end only when only its last events are asked for", () => {
    const journal = open(Array.from({ length: 100_000 }, (_, index) => event(index + 1, "some words of a reply") + "\n").join(""));
    const read = vi.spyOn(fs, "readSync");
    expect(linesAfter(journal, 99_998)).toEqual([event(99_999, "some words of a reply"), event(100_000, "some words of a reply")]);
    const bytes = read.mock.results.reduce((sum, result) => sum + (result.value as number), 0);
    expect(fs.fstatSync(journal).size).toBeGreaterThan(9_000_000);
    expect(bytes).toBeLessThan(3_000_000);
  });

  it("ends when its time is over, also in a line without an end", () => {
    const journal = open(event(1) + "\n");
    fs.truncateSync(file, 2 ** 40);
    const until = Date.now() + 200;
    expect([...journalLines(journal, 0, until)]).toEqual([event(1)]);
    expect(journalPlaceAfter(journal, 0, Date.now() + 200)).toBeGreaterThan(event(1).length);
    expect(Date.now() - until).toBeLessThan(5_000);
  });
});
