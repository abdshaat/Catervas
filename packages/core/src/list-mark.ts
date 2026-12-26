const marks = new WeakMap<object, readonly [number, number]>();

/** Two numbers of 32 bits made from what a row says. A changed value gives other numbers. */
function markOf(row: object): readonly [number, number] {
  const known = marks.get(row);
  if (known) return known;
  const text = JSON.stringify(row);
  let a = 0x811c9dc5;
  let b = 0x9e3779b9;
  for (let at = 0; at < text.length; at++) {
    const code = text.charCodeAt(at);
    a = Math.imul(a ^ code, 0x01000193);
    b = Math.imul(b ^ code, 0x5bd1e995);
    b ^= b >>> 15;
  }
  const mark = [a >>> 0, b >>> 0] as const;
  marks.set(row, mark);
  return mark;
}

/**
 * A short mark of a whole list, the same for the same rows in any order. Catervas and a dashboard each make it from the
 * rows that they have, so a dashboard learns that its list differs without the list being sent. It is made from the rows
 * themselves, so that a value added to them later counts too. A row is never changed in place.
 */
export function listMark(rows: readonly object[]): string {
  let a = 0;
  let b = 0;
  for (const row of rows) {
    const mark = markOf(row);
    a = (a + mark[0]) >>> 0;
    b = (b + mark[1]) >>> 0;
  }
  return `${rows.length} ${a} ${b}`;
}
