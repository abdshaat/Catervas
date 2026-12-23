import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { daemonPaths } from "@catervas/core";
import { dropData, keepData, returnData } from "../src/update-data.js";

let home: string;
beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "catervas-update-data-"));
});
afterEach(() => {
  fs.rmSync(home, { recursive: true, force: true });
});

it("puts the database back as it was, without what the new version wrote beside it", async () => {
  const { db } = daemonPaths(home);
  fs.writeFileSync(db, "before");
  await keepData(home);
  fs.writeFileSync(db, "after");
  fs.writeFileSync(`${db}-wal`, "after");
  await returnData(home);
  expect(fs.readFileSync(db, "utf8")).toBe("before");
  expect(fs.existsSync(`${db}-wal`)).toBe(false);
  expect(fs.existsSync(path.join(home, "before-update"))).toBe(false);
});

it("keeps what a Catervas that was cut off left beside the database", async () => {
  const { db } = daemonPaths(home);
  fs.writeFileSync(db, "before");
  fs.writeFileSync(`${db}-wal`, "last words");
  await keepData(home);
  fs.rmSync(`${db}-wal`);
  await returnData(home);
  expect(fs.readFileSync(`${db}-wal`, "utf8")).toBe("last words");
});

it("is gone when the new version runs", async () => {
  fs.writeFileSync(daemonPaths(home).db, "x");
  await keepData(home);
  await dropData(home);
  expect(fs.readdirSync(home)).toEqual([path.basename(daemonPaths(home).db)]);
});
