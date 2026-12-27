import { useRef, useState } from "react";
import { useWholePage } from "./nearScreen";

/*
 * One reply of an agent can have thousands of steps, and each one is a row. Only the newest rows are drawn, and more
 * of them each time the reader goes up. A usual conversation is shorter than this and is drawn whole.
 */

/** How many rows are drawn at first, and how many more each time the reader goes up. */
const ROWS_AT_ONCE = 200;
/** Fewer rows than this are not left out: they come with the ones after them. */
const TOO_FEW = 100;
/** Once this many rows are drawn, the oldest go again, while the reader follows the newest. */
const MOST_ROWS = 400;

/** Where the rows begin that are drawn together with the row at `at`, going up. */
const above = (at: number): number => (at - ROWS_AT_ONCE > TOO_FEW ? at - ROWS_AT_ONCE : 0);

/**
 * Which rows of `items` to draw: those from `start` on, and always the ones that `waits` names. `following` says whether the reader is at the newest row, where
 * the oldest rows can go without a sign of it. A reader who went up keeps every row that they have.
 */
export function useLatestRows<Row extends { key: number }>(items: readonly Row[], threadId: string | null, following: () => boolean, waits: (row: Row) => boolean): { start: number; showEarlier: () => void; showFrom: (index: number) => void } {
  const whole = useWholePage(threadId);
  const [, drawAgain] = useState(0);
  /** The first row drawn and the first row held at the last drawing, by key, because rows come above them too. */
  const last = useRef<{ threadId: string | null; from: number | undefined; held: number | undefined }>({ threadId: null, from: undefined, held: undefined });

  const { from, held } = last.current.threadId === threadId ? last.current : { from: undefined, held: undefined };
  let start = 0;
  if (from === undefined) {
    // The thread just opened, at its newest row.
    if (items.length > ROWS_AT_ONCE + TOO_FEW) start = items.length - ROWS_AT_ONCE;
  } else {
    start = items.findIndex((item) => item.key === from);
    if (start === -1) start = Math.max(0, items.findIndex((item) => item.key > from));
    // Everything was drawn, and an earlier part of the conversation came above it.
    if (from === held) start = above(start);
    if (items.length - start > MOST_ROWS && following()) start = items.length - ROWS_AT_ONCE;
  }
  if (start > 0) {
    const waiting = items.findIndex(waits);
    if (waiting !== -1) start = Math.min(start, waiting);
  }
  last.current = { threadId, from: items[start]?.key, held: items[0]?.key };

  return {
    start: whole ? 0 : start,
    showEarlier: () => {
      last.current = { ...last.current, from: items[above(start)]?.key };
      drawAgain((times) => times + 1);
    },
    // Draw the rows from the one at `index` on, with a few above it.
    showFrom: (index: number) => {
      const from = Math.max(0, index - 10);
      if (from >= start) return;
      last.current = { ...last.current, from: items[from > TOO_FEW ? from : 0]?.key };
      drawAgain((times) => times + 1);
    },
  };
}
