import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// On 23 December 2026 the owner pressed "Approvals" in Waiting on you, and the whole dashboard moved up by half a
// window. Hidden words for screen readers, far down the list, made the document taller than the window. `overflow:
// hidden` stops the mouse wheel, but `scrollIntoView` still moves such a document. `overflow: clip` stops both.
const styles = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

describe("the dashboard as a whole", () => {
  it("holds everything placed inside it, and never scrolls", () => {
    const root = /(?:^|\n)#root \{([^}]*)\}/g;
    const rules = [...styles.matchAll(root)].map((match) => match[1]).join("\n");
    expect(rules).toMatch(/position: relative;/);
    expect(rules).toMatch(/overflow: clip;/);
  });
});
