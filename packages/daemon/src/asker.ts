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
 * Catervas has one thread for everybody. An agent whose call held it for long rests for some time before its next call,
 * so that it takes at most a quarter of the thread, whatever it asks for.
 */
const LONG_MS = 250;
const REST = 3;
const MOST_REST_MS = 30_000;
const MOST_RESTING = 50;
const rests = new Map<string, number>();
const resting = new Map<string, number>();

/** The asker held Catervas's thread for so long. */
export function held(ms: number): void {
  const id = askerNow();
  if (id === "" || ms < LONG_MS) return;
  const now = performance.now();
  rests.set(id, Math.min(Math.max(rests.get(id) ?? 0, now) + ms * REST, now + MOST_REST_MS));
}

/** Waits until the asker's rest is over. */
export async function rested(): Promise<void> {
  const id = askerNow();
  if ((rests.get(id) ?? 0) <= performance.now()) return void rests.delete(id);
  const waiting = resting.get(id) ?? 0;
  if (waiting >= MOST_RESTING) throw new CatervasError(429, "You sent too many calls at the same time. Wait for their answers first.");
  resting.set(id, waiting + 1);
  try {
    // Another call of the same asker can go first and begin a new rest.
    for (let left = 1; left > 0; ) {
      left = (rests.get(id) ?? 0) - performance.now();
      if (left > 0) await new Promise((resolve) => setTimeout(resolve, left));
    }
  } finally {
    const others = resting.get(id)! - 1;
    if (others > 0) resting.set(id, others);
    else resting.delete(id);
  }
}

/** Do work that has many steps, with a turn for other work after each 50 milliseconds. */
export async function inTurns<T>(steps: Generator<unknown, T>): Promise<T> {
  let from = performance.now();
  let total = 0;
  for (;;) {
    const step = steps.next();
    const ms = performance.now() - from;
    if (!step.done && ms < 50) continue;
    total += ms;
    if (step.done) {
      held(total);
      return step.value;
    }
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
