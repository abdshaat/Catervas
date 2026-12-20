import { describe, expect, it } from "vitest";
import { pullRequestCommentWords, scheduleWords } from "../src/board.js";

describe("how a job's wake-up reads", () => {
  it("says when a job wakes up", () => {
    expect(scheduleWords({ days: [1, 2, 3, 4, 5], time: "07:00" })).toBe("Weekdays at 07:00");
    expect(scheduleWords({ days: [0, 1, 2, 3, 4, 5, 6], time: "06:30" })).toBe("Every day at 06:30");
    expect(scheduleWords({ days: [2, 4], time: "09:00" })).toBe("Tue, Thu at 09:00");
    expect(scheduleWords({ days: [], time: "09:00" })).toBe("No days chosen");
  });

  it("says when a job wakes for a card or a pull request comment", () => {
    expect(scheduleWords(undefined, { column: "Doing" })).toBe("When a card lands in Doing");
    expect(scheduleWords(undefined, undefined, { repository: "catervas/website" })).toBe("When someone comments on a pull request in catervas/website");
    expect(pullRequestCommentWords({})).toBe("When someone comments on a pull request");
    expect(scheduleWords(undefined)).toBe("No schedule");
  });
});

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
