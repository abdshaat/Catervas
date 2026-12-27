import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/** The repository's own folder, three levels above this test. */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

/** Folders that hold what the build, the package manager or git made, not what the repository keeps. */
const SKIPPED = new Set(["node_modules", "dist", ".git", ".turbo", "coverage"]);

/** The kinds of file that hold words a person or an agent reads. */
const TEXT = /\.(ts|tsx|js|mjs|cjs|json|md|svg|html|css|txt|ya?ml|sh)$/;

function textFiles(folder: string, found: string[] = []): string[] {
  for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
    if (SKIPPED.has(entry.name)) continue;
    const place = path.join(folder, entry.name);
    if (entry.isDirectory()) textFiles(place, found);
    else if (TEXT.test(entry.name)) found.push(place);
  }
  return found;
}

describe("the name in examples and drawings", () => {
  it("never uses the made-up company of the old examples, so that every example and drawing holds the Catervas brand", () => {
    // Owner, 20 December 2026. The name is built from two parts, so that this test does not write it either.
    const retired = new RegExp(["ac", "me"].join(""), "i");
    const files = textFiles(ROOT);
    expect(files).toContain(fileURLToPath(import.meta.url));
    const named = files.filter((file) => retired.test(fs.readFileSync(file, "utf8"))).map((file) => path.relative(ROOT, file));
    expect(named).toEqual([]);
  });

  it("draws the README's dashboard with a workspace called Catervas website, in the sidebar of today", () => {
    for (const theme of ["light", "dark"]) {
      const drawing = fs.readFileSync(path.join(ROOT, "docs", "pictures", `dashboard-${theme}.svg`), "utf8");
      const label = /aria-label="([^"]+)"/.exec(drawing)?.[1] ?? "";
      expect(label, theme).toContain("a workspace called Catervas website, with the Catervas logo");
      expect(label, theme).toContain("Home, Waiting on you, Settled, Artifacts and Schedule");
    }
  });
});
