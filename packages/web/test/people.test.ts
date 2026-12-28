import { describe, expect, it } from "vitest";
import { initialOf, personTone, PERSON_TONES } from "../src/people";

describe("the round mark of a person", () => {
  it("draws a person's initial from their name or email address", () => {
    expect(initialOf("omar Saleh")).toBe("O");
    expect(initialOf("  lina@example.com")).toBe("L");
    expect(initialOf("  ")).toBe("?");
    expect(initialOf("Élodie")).toBe("É");
  });

  it("keeps each person's colour when the list changes order", () => {
    const ids = ["p_1", "p_2", "p_3", "p_4"];
    const colours = ids.map(personTone);
    for (const colour of colours) expect(PERSON_TONES).toContain(colour);
    expect(new Set(colours).size).toBeGreaterThan(1);
    expect([...ids].reverse().map(personTone)).toEqual([...colours].reverse());
  });
});
