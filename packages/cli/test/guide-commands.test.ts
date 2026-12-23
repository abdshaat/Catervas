import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * People install Catervas from its repository and start it with scripts/start.sh (owner, 23 December 2026). Catervas is
 * not on npm, and a copy of the repository has no `catervas` command, so no text for people may name either.
 */
const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const guide = path.join(ROOT, "site", "guide");
const texts = [
  ...fs.readdirSync(guide).filter((name) => name.endsWith(".md")).map((name) => path.join(guide, name)),
  ...["README.md", "CONTRIBUTING.md", "docs/ADDING_A_HARNESS.md", ".github/ISSUE_TEMPLATE/fault.yml"].map((name) => path.join(ROOT, name)),
];

describe("the commands in the texts for people", () => {
  it.each(texts.map((file) => [path.relative(ROOT, file), file]))("%s names only scripts of the repository", (_, file) => {
    const text = fs.readFileSync(file, "utf8");
    const wrong = text.split("\n").filter((line) => /(?<![\w/.-])catervas (start|open|stop|status|doctor|update|backups?|restore)\b/.test(line) || /npm (un)?install -g \S*catervas/.test(line) || /`catervas` command|on npm yet|Catervas on npm/.test(line));
    expect(wrong).toEqual([]);
  });

  it("names only scripts that are there", () => {
    const named = new Set(texts.flatMap((file) => fs.readFileSync(file, "utf8").match(/\bscripts\/\w[\w-]*\.sh\b/g) ?? []));
    expect(named).toContain("scripts/start.sh");
    for (const script of named) expect(fs.existsSync(path.join(ROOT, script)), script).toBe(true);
  });
});
