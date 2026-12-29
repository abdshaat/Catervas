/**
 * When an approval takes an answer, in the phone app and the browser dashboard. After an answer the next card moves up,
 * and its Yes can stand under the finger that just pressed. A second press there must not allow something that the
 * person did not read, so every other approval rests for a moment.
 */

/** How long a card is there before it takes an answer. */
const DRAWN_MS = 500;
/** How long the other cards rest after an answer. */
const ANSWERED_MS = 1_500;

export interface Rests {
  /** An answer was given, or its card just left. */
  given(now?: number): void;
  /** When the last answer was given. */
  at(): number;
  /** Calls after each answer, until the function that it gives back is called. */
  heard(hear: () => void): () => void;
  /** How long a card that was drawn at this time still rests. */
  left(drawnAt: number, now?: number): number;
}
export function makeRests(): Rests {
  let at = Number.NEGATIVE_INFINITY;
  const hears = new Set<() => void>();
  return {
    given: (now = Date.now()) => {
      at = now;
      for (const hear of hears) hear();
    },
    at: () => at,
    heard: (hear) => {
      hears.add(hear);
      return () => void hears.delete(hear);
    },
    left: (drawnAt, now = Date.now()) => Math.max(0, drawnAt + DRAWN_MS - now, at + ANSWERED_MS - now),
  };
}

/** One for the whole page, because the next card can be in another list. */
export const rests = makeRests();
