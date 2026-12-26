import fs from "node:fs";

/*
 * The journal of a runner holds one event in each line, for as long as its agent runs. One that is larger than a text
 * can be in Node.js is read in pieces.
 */

/** Above this size a journal is read in pieces. Node.js holds little more in one text. */
export const LARGE_JOURNAL = 500 * 1024 * 1024;

const PIECE_BYTES = 1024 * 1024;
const LINE_END = 10;
const NUMBER_FIRST = Buffer.from('{"seq":');

/** The number of an event, from the start of its line as a runner writes it. Null for any other line, which is read whole. */
export function numberOfLine(line: Buffer): number | null {
  for (let at = 0; at < NUMBER_FIRST.length; at++) if (line[at] !== NUMBER_FIRST[at]) return null;
  let number = 0;
  for (let at = NUMBER_FIRST.length; at < line.length; at++) {
    const digit = line[at]! - 48;
    if (digit >= 0 && digit <= 9) number = number * 10 + digit;
    else return line[at] === 44 && at > NUMBER_FIRST.length ? number : null;
  }
  return null;
}

/** Fill `bytes` from a place in the file, as far as the file goes. */
function fill(opened: number, bytes: Buffer, place: number): number {
  let read = 0;
  while (read < bytes.length) {
    const got = fs.readSync(opened, bytes, read, bytes.length - read, place + read);
    if (got === 0) break;
    read += got;
  }
  return read;
}

/**
 * The lines of an open journal that hold something, from its start to its end. A line is good until the next one is
 * asked for. After each piece but the last, an empty line is given, so that the reader can pause or stop there. What is
 * written to the file during such a pause is read too. A line longer than `LARGE_JOURNAL` is left out.
 */
export function* journalLines(opened: number, pieceBytes = PIECE_BYTES): Generator<Buffer> {
  const piece = Buffer.allocUnsafe(pieceBytes);
  /** Where the line starts that the next line end closes. */
  let start = 0;
  for (let place = 0; ; place += pieceBytes) {
    const read = fill(opened, piece, place);
    const line = (end: number): Buffer | null => {
      if (end === start || end - start > LARGE_JOURNAL) return null;
      if (start >= place) return piece.subarray(start - place, end - place);
      const whole = Buffer.allocUnsafe(end - start);
      return whole.subarray(0, fill(opened, whole, start));
    };
    for (let at = 0; at < read; ) {
      const next = piece[at] === LINE_END ? at : piece.subarray(0, read).indexOf(LINE_END, at);
      if (next === -1) break;
      const found = line(place + next);
      start = place + next + 1;
      at = next + 1;
      if (found) yield found;
    }
    if (read < pieceBytes) {
      // The end of the file. A last line can be without its end.
      const last = line(place + read);
      if (last) yield last;
      return;
    }
    yield piece.subarray(0, 0);
  }
}
