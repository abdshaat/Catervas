import { describe, expect, it } from "vitest";
import { CODE_LIFE_MS, CODE_TRIES, PairingCode } from "../src/pairing-code.js";

/** A code of the right shape that is not the given one. */
const wrong = (code: string) => (code[0] === "2" ? "3" : "2") + code.slice(1);

describe("a pairing code", () => {
  it("is eight letters and numbers that are hard to mistake, and another one each time", () => {
    const codes = Array.from({ length: 200 }, () => new PairingCode().shown!);
    for (const code of codes) expect(code).toMatch(/^[2-9A-HJKMNP-Z]{8}$/);
    expect(new Set(codes).size).toBe(200);
  });

  it("is accepted in small letters, with spaces or with a hyphen", () => {
    const code = new PairingCode();
    const shown = code.shown!;
    expect(code.matches(` ${shown.slice(0, 4)}-${shown.slice(4)} `.toLowerCase())).toBe(true);
  });

  it("ends after five wrong codes, and then the correct one fails too", () => {
    const code = new PairingCode();
    const shown = code.shown!;
    for (let n = 1; n <= CODE_TRIES; n++) expect(code.matches(wrong(shown))).toBe(false);
    expect(code.shown).toBeNull();
    expect(code.matches(shown)).toBe(false);
  });

  it("does not count a message that is no code as a try", () => {
    const code = new PairingCode();
    for (const text of ["hello", "is this the bot?", "", "12345"]) for (let n = 0; n < 5; n++) code.matches(text);
    expect(code.matches(code.shown!)).toBe(true);
  });

  it("ends after ten minutes", () => {
    let now = 1000;
    const code = new PairingCode(() => now);
    const shown = code.shown!;
    now += CODE_LIFE_MS - 1;
    expect(code.shown).toBe(shown);
    now += 1;
    expect(code.shown).toBeNull();
    expect(code.matches(shown)).toBe(false);
  });
});
