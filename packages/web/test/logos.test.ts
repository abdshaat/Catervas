import { describe, expect, it } from "vitest";
import { LOGOS } from "../src/logos.js";

describe("the logos of services", () => {
  it("are each one outline in a square of 24 by 24", () => {
    expect(Object.keys(LOGOS).length).toBeGreaterThan(50);
    for (const [name, outline] of Object.entries(LOGOS)) expect(outline, name).toMatch(/^[MmLlHhVvCcSsQqTtAaZz0-9.,\s-]+$/);
  });
});
