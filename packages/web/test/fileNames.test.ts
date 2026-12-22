import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const CODE = /\.(?:tsx?|mts|jsx?|mjs)$/;

function codeFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === "node_modules" || entry.name === "dist") return [];
    const file = path.join(dir, entry.name);
    return entry.isDirectory() ? codeFiles(file) : CODE.test(entry.name) ? [path.relative(root, file)] : [];
  });
}

/**
 * A Mac takes "Directory" and "directory" for one name. With a Directory.tsx beside a directoryLogic.ts, an import of
 * "./Directory" finds the wrong file there, and nobody can build Catervas from its repository on a Mac. The rules
 * beside a component are in a file of another name, such as directoryLogic.ts beside Directory.tsx.
 */
it("no two code files of a folder differ only in capital letters, so that Catervas builds on a Mac", () => {
  const byName = new Map<string, string[]>();
  for (const file of codeFiles(path.join(root, "packages"))) {
    const key = file.replace(CODE, "").toLowerCase();
    byName.set(key, [...(byName.get(key) ?? []), file]);
  }
  expect([...byName.values()].filter((files) => files.length > 1)).toEqual([]);
});
