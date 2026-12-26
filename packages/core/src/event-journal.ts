import fs from "node:fs";

/*
 * The journal of a runner: one event in a line, in the order of their numbers, for as long as its agent runs. It is
 * read in pieces and only from the first event that is missing, because the journal of a long run is larger than one
 * text can be, and nearly all of it is saved already. A line without an event, such as one that a runner died while
 * writing, is given like the others: who reads the journal passes over it.
 */

/** How much is read at a time. */
const PIECE = 1024 * 1024;
/** The longest line that is given. Node.js holds little more in one text. */
const LONGEST_LINE = 500 * 1024 * 1024;
/** The start of a line that holds its number. */
const NUMBER = /^\{"seq":(\d{1,16}),/;
const NUMBER_BYTES = 25;
const LINE_END = 10;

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
 * Where the first line starts that can hold an event after `after`, found from the end back. With nothing missing that
 * is the end of the file. When the time is over at `until`, it is where the search had come to.
 */
export function journalPlaceAfter(opened: number, after: number, until = Infinity): number {
  const piece = Buffer.allocUnsafe(PIECE);
  const head = Buffer.allocUnsafe(NUMBER_BYTES);
  let found = fs.fstatSync(opened).size;
  for (let top = found; top > 0 && Date.now() <= until; ) {
    const place = Math.max(0, top - PIECE);
    const read = fill(opened, piece.subarray(0, top - place), place);
    for (let end = read; ; ) {
      // The end of the line before this one, or -1 when this one starts in an earlier piece.
      const before = end === 0 ? -1 : piece[end - 1] === LINE_END ? end - 1 : piece.lastIndexOf(LINE_END, end - 1);
      if (before === -1 && place > 0) break;
      const start = before + 1;
      if (start >= read || piece[start] !== LINE_END) {
        const known = start + NUMBER_BYTES <= read;
        const text = known ? piece.toString("latin1", start, start + NUMBER_BYTES) : head.toString("latin1", 0, fill(opened, head, place + start));
        const number = NUMBER.exec(text)?.[1];
        if (number !== undefined && Number(number) <= after) return found;
        found = place + start;
      }
      if (before === -1) break;
      end = before;
    }
    top = place;
  }
  return found;
}

/** The lines of the journal from a place on, one at a time and without the empty ones, until the time is over at `until`. */
export function* journalLines(opened: number, from: number, until = Infinity): Generator<string> {
  const piece = Buffer.allocUnsafe(PIECE);
  let start = from;
  for (let place = from; Date.now() <= until; ) {
    const read = fill(opened, piece, place);
    const text = (end: number): string | null => {
      if (end === start || end - start > LONGEST_LINE) return null;
      if (start >= place) return piece.toString("utf8", start - place, end - place);
      const line = Buffer.allocUnsafe(end - start);
      return line.toString("utf8", 0, fill(opened, line, start));
    };
    for (let at = 0; at < read; ) {
      const next = piece[at] === LINE_END ? at : piece.subarray(0, read).indexOf(LINE_END, at);
      if (next === -1) break;
      const line = text(place + next);
      start = place + next + 1;
      at = next + 1;
      if (line === null) continue;
      if (Date.now() > until) return;
      yield line;
    }
    place += read;
    if (read < PIECE) {
      // The end of the file. A last line can be without its end.
      const line = text(place);
      if (line !== null) yield line;
      return;
    }
  }
}
