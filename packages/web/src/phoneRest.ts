/**
 * When an approval takes an answer, in the phone app and the browser dashboard. After an answer the next card moves up,
 * and its Yes can stand under the finger that just pressed. A second press there must not allow something that the
 * person did not read, so every other approval rests for a moment.
 */

/** How long a card is there before it takes an answer. */
const DRAWN_MS = 500;
/** How long all cards rest after an answer, and how long one rests after it moved. */
const MOVED_MS = 1_500;
/** While a page opens, its cards find their place. */
export const OPENS_MS = 1_000;

export interface Rests {
  /** An answer was given, or its card just left. For the rests of one card: it moved without the person. */
  begin(now?: number): void;
  /** Calls each time that they begin to rest, until the function that it gives back is called. */
  heard(hear: () => void): () => void;
  /** How long a card that was drawn at this time still rests. */
  left(drawnAt: number, now?: number): number;
}
export function makeRests(): Rests {
  let at = Number.NEGATIVE_INFINITY;
  const hears = new Set<() => void>();
  return {
    begin: (now = Date.now()) => {
      at = now;
      for (const hear of hears) hear();
    },
    heard: (hear) => {
      hears.add(hear);
      return () => void hears.delete(hear);
    },
    left: (drawnAt, now = Date.now()) => Math.max(0, drawnAt + DRAWN_MS - now, at + MOVED_MS - now),
  };
}

/** One for the whole page, because the next card can be in another list. Each card has its own besides, for its moves. */
export const rests = makeRests();
