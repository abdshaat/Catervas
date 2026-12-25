import { AsyncLocalStorage } from "node:async_hooks";
import { CatervasError } from "./errors.js";

/*
 * Who asked for the work that runs now: the id of an agent, for a call of one of its connections, or "" for the person
 * and for Catervas itself. Slow work is counted for each of them alone, so that one agent never uses up the time of the
 * others (limited.ts, aside.ts).
 */
const asker = new AsyncLocalStorage<string>();

export const askedBy = <T>(id: string, work: () => T): T => asker.run(id, work);
export const askerNow = (): string => asker.getStore() ?? "";

/** Other work of Catervas gets its turn. */
export const turn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/*
 * Catervas has one thread for everybody. The calls of one agent wait in a row, and other work gets its turn before each.
 * All the time that an agent holds the thread counts, also in very short calls: after half a second in a short while, it
 * gets at most a quarter of the thread, whatever it asks for.
 */
const SHARE = 0.25;
const FREE_MS = 500;
const MOST_REST_MS = 30_000;
const MOST_WAITING = 50;
/** A call that did not end after so long no longer keeps the others of its row waiting. */
const MOST_ROW_MS = 60_000;

interface Share {
  /** The time that it held, less what went back since. */
  held: number;
  at: number;
  /** The calls in its row, and the end of the last one. */
  waiting: number;
  last: Promise<void>;
}
const shares = new Map<string, Share>();

const heldNow = (share: Share): number => Math.max(0, share.held - (performance.now() - share.at) * SHARE);

/** The asker held Catervas's thread for so long. */
export function held(ms: number): void {
  const id = askerNow();
  if (id === "") return;
  const share = shares.get(id) ?? { held: 0, at: 0, waiting: 0, last: Promise.resolve() };
  share.held = Math.min(heldNow(share) + ms, FREE_MS + MOST_REST_MS * SHARE);
  share.at = performance.now();
  shares.set(id, share);
}

/**
 * Do work of the asker in its row, after its rest. The row goes on when the work ends, because work that waits for a file
 * can have its slow part after that. Work that waits for a person or for another service (`waits`) lets the next one go
 * as soon as it waits.
 */
export async function inRow<T>(work: () => T | Promise<T>, waits = false): Promise<T> {
  const id = askerNow();
  if (id === "") return work();
  if (shares.size > 1_000) for (const [each, share] of shares) if (share.waiting === 0 && heldNow(share) === 0) shares.delete(each);
  held(0);
  const share = shares.get(id)!;
  if (share.waiting >= MOST_WAITING) throw new CatervasError(429, "You sent too many calls at the same time. Wait for their answers first.");
  const before = share.last;
  let next = () => {};
  share.last = new Promise<void>((resolve) => (next = resolve));
  share.waiting += 1;
  let done: T | Promise<T>;
  let late: NodeJS.Timeout | undefined;
  try {
    await before;
    for (let rest = 1; rest > 0; ) {
      rest = Math.ceil((heldNow(share) - FREE_MS) / SHARE);
      if (rest > 0) await new Promise((resolve) => setTimeout(resolve, rest));
    }
    await turn();
    done = counted(work);
    if (!waits) {
      const long = new Promise<void>((resolve) => (late = setTimeout(resolve, MOST_ROW_MS)));
      await Promise.race([done, long]);
    }
  } finally {
    clearTimeout(late);
    share.waiting -= 1;
    next();
  }
  return done;
}

/** Do work of the asker that comes after a wait, and count its time. */
export function counted<T>(work: () => T): T {
  const from = performance.now();
  try {
    return work();
  } finally {
    held(performance.now() - from);
  }
}

/** Do work that has many steps, with a turn for other work after each 50 milliseconds. */
export async function inTurns<T>(steps: Generator<unknown, T>): Promise<T> {
  let from = performance.now();
  for (;;) {
    const step = steps.next();
    const ms = performance.now() - from;
    if (!step.done && ms < 50) continue;
    held(ms);
    if (step.done) return step.value;
    await turn();
    from = performance.now();
  }
}

/** The same work without a turn. */
export function atOnce<T>(steps: Generator<unknown, T>): T {
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}
