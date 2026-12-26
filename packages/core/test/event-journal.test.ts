import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { journalLines, numberOfLine } from "../src/event-journal.js";

let folder: string;
let file: string;
beforeEach(() => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), "catervas-journal-"));
  file = path.join(folder, "journal.jsonl");
});
afterEach(() => fs.rmSync(folder, { recursive: true, force: true }));

/** Every line that holds something, as texts. The pauses of the reading are left out. */
function read(pieceBytes?: number): string[] {
  const opened = fs.openSync(file, "r");
  try {
    const lines: string[] = [];
    for (const line of journalLines(opened, pieceBytes)) if (line.length > 0) lines.push(line.toString("utf8"));
    return lines;
  } finally {
    fs.closeSync(opened);
  }
}

describe("a journal read in pieces", () => {
  it("gives the same lines as a whole read, wherever its pieces end", () => {
    let state = 7;
    const roll = (sides: number) => ((state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0) >>> 8) % sides;
    for (let number = 0; number < 300; number++) {
      const text = Array.from({ length: roll(40) }, () => "é漢😀a".repeat(roll(12)).slice(roll(3))).join("\n") + (roll(2) === 0 ? "\n" : "");
      fs.writeFileSync(file, text);
      // As the bytes of the file, because half a character does not come back from the disk as it was.
      const whole = fs.readFileSync(file, "utf8").split("\n").filter((line) => line !== "");
      for (const piece of [1, 2, 3, 7, 16, 64, 1_000]) expect(read(piece)).toEqual(whole);
    }
  });

  it("pauses after each piece, also in a line that does not end", () => {
    fs.writeFileSync(file, "");
    fs.truncateSync(file, 2 ** 40);
    const opened = fs.openSync(file, "r");
    let pauses = 0;
    for (const line of journalLines(opened)) {
      expect(line.length).toBe(0);
      if (++pauses === 20) break;
    }
    fs.closeSync(opened);
    expect(pauses).toBe(20);
  });
});

it("reads the number of an event only from a line as a runner writes it", () => {
  const number = (line: string) => numberOfLine(Buffer.from(line));
  expect(number('{"seq":12,"sessionId":null')).toBe(12);
  for (const line of ["", "{", '{"seq":', '{"seq":,', '{"seq":12', '{"seq":12}', '{"seq":-1,', '{"seq":1.5,', '{ "seq":1,', "null"]) expect(number(line)).toBeNull();
});
