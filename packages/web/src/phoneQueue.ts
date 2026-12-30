/**
 * The list of what waits on the person, in the order of the moment when they opened it. A new card comes in after the
 * others, and one that somebody answered elsewhere keeps its place as a line. In a list that is always sorted, a new
 * approval moves the one that the person reads, and their press allows something else.
 */
export interface Queued<T> {
  card: T;
  /** False for one that left without an answer from this phone. */
  waits: boolean;
}
export function queueOf<T extends { key: string }>(had: readonly T[], waiting: readonly T[]): Queued<T>[] {
  const now = new Map(waiting.map((each) => [each.key, each]));
  const known = new Set(had.map((each) => each.key));
  return [...had.map((each) => ({ card: now.get(each.key) ?? each, waits: now.has(each.key) })), ...waiting.filter((each) => !known.has(each.key)).map((card) => ({ card, waits: true }))];
}
/** What the line of such a card says. */
export const LEFT = "This does not wait any more";
