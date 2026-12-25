import { randomInt } from "node:crypto";

/** Letters and numbers that nobody mistakes for one another: no I, L or O, and no 0 or 1. */
const LETTERS = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const LENGTH = 8;
/** How long a code works. */
export const CODE_LIFE_MS = 10 * 60_000;
/** After this many wrong codes, from whoever sent them, the code no longer works. */
export const CODE_TRIES = 5;

/**
 * A code that pairs one person with an agent's bot. Whoever sends it first is obeyed from then on, so it must not be
 * possible to find it by trying: it is long, it works for ten minutes, and five wrong codes end it.
 */
export class PairingCode {
  private readonly code = Array.from({ length: LENGTH }, () => LETTERS[randomInt(LETTERS.length)]).join("");
  private readonly endsAt: number;
  private tries = 0;

  constructor(private readonly now: () => number = Date.now) {
    this.endsAt = now() + CODE_LIFE_MS;
  }

  /** The code to show, or null once it ended. */
  get shown(): string | null {
    return this.tries < CODE_TRIES && this.now() < this.endsAt ? this.code : null;
  }

  /**
   * Whether this message is the code. Small letters, spaces and hyphens do not matter. Only a message that has the
   * shape of a code counts as a try, so that a greeting before the code costs nothing.
   */
  matches(text: string): boolean {
    if (this.shown === null) return false;
    const typed = text.toUpperCase().replace(/[\s-]/g, "");
    if (typed === this.code) return true;
    if (/^[A-Z0-9]+$/.test(typed) && typed.length === LENGTH) this.tries++;
    return false;
  }
}
