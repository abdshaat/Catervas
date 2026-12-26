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
  it("runs every test file one time, on one computer", () => {
    expect(files.length).toBeGreaterThan(300);
    for (const count of [1, 3, 4, 7, 8]) {
      const parts = deal(files, count);
      expect(parts).toHaveLength(count);
      expect(parts.flat().sort()).toEqual([...files].sort());
    }
  });

  it("comes to the same division whatever the order it reads the files in, as each computer divides them itself", () => {
    expect(deal([...files].reverse(), 4)).toEqual(deal(files, 4));
  });

  it("starts the long text and limit checks on separate computers in CI", () => {
    const first = deal(files, 8).map((part) => part[0]);
    for (const name of ["slow-texts", "limit-resume-edges"]) {
      expect(first).toContain(path.join(root, "packages/daemon/test", name + ".test.ts"));
    }
  });

  it("starts the slowest file first", () => {
    const docker = path.join(root, "packages/daemon/test/docker.test.ts");
    expect(slowestFirst(files).slice(0, 2)).toContain(docker);
    expect(deal(files, 4).filter((part) => part[0] === docker)).toHaveLength(1);
  });
});
