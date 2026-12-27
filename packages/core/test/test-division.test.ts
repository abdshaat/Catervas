import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { deal, slowestFirst } from "../../../vitest.sequencer.js";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const files = fs.readdirSync(path.join(root, "packages")).flatMap((name) => {
  const folder = path.join(root, "packages", name, "test");
  if (!fs.existsSync(folder)) return [];
  return (fs.readdirSync(folder, { recursive: true }) as string[]).filter((file) => file.endsWith(".test.ts")).map((file) => path.join(folder, file));
});

describe("the division of the tests over GitHub's computers", () => {
  it("runs every file exactly once, even when each computer reads the list in a different order", () => {
    for (const count of [1, 3, 4, 7, 8]) {
      const parts = deal(files, count);
      expect(parts).toHaveLength(count);
      expect(parts.flat().sort()).toEqual([...files].sort());
      expect(deal([...files].reverse(), count)).toEqual(parts);
    }
  });

  it("starts long files first and sends the two container suites to different computers", () => {
    const daemon = (name: string) => path.join(root, "packages/daemon/test", name + ".test.ts");
    const containers = [daemon("docker"), daemon("claude-connectors")];
    const first = deal(files, 8).map((part) => part[0]);
    expect(first).toEqual(expect.arrayContaining(containers));
    const quick = daemon("activity-notes");
    for (const slow of containers) expect(slowestFirst([quick, slow])).toEqual([slow, quick]);
  });
});
