import { describe, expect, it } from "vitest";

describe("the technology logos", () => {
  it("has a clean picture file for every technology logo", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const { TECH_LOGOS } = await import("@catervas/core");
    const folder = path.join(import.meta.dirname, "../public/logos");
    const files = fs.readdirSync(folder).filter((file) => file.endsWith(".svg"));
    // The folder also holds the connectors' logos, so every technology logo must have a file, and every file in the
    // folder, a connector's included, must be clean.
    const missing = TECH_LOGOS.map((logo) => `${logo.id}.svg`).filter((file) => !files.includes(file));
    expect(missing).toEqual([]);
    for (const file of files) {
      const svg = fs.readFileSync(path.join(folder, file), "utf8");
      expect(svg, file).toMatch(/^<svg[^>]*viewBox=/);
      expect(svg, file).not.toMatch(/<script|<foreignObject|\son[a-z]+\s*=|javascript:|(?:href|src)\s*=\s*["'](?!#)/i);
      expect(svg.length, file).toBeLessThan(40_000);
    }
  });
});
