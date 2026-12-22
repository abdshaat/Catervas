import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Catervas } from "../src/catervas.js";

/** The app's Catervas on this computer, with a home folder of the test's own and a stand-in for the open connection. */
let home: string;
const real = process.env.HOME;
beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "catervas-remove-"));
  process.env.HOME = home;
  for (const folder of [".local/share/catervas-app/9.9.9-abc", ".catervas/agents"]) fs.mkdirSync(path.join(home, folder), { recursive: true });
});
afterEach(() => {
  process.env.HOME = real;
  fs.rmSync(home, { recursive: true, force: true });
});
const there = () => [".local/share/catervas-app", ".catervas"].map((folder) => fs.existsSync(path.join(home, folder)));

function app(kind: string, stops: boolean) {
  const catervas = new Catervas({ archive: { version: "9.9.9", target: "linux-x64", sha256: "a".repeat(64), file: "" }, platform: "linux", chosen: () => null, onProgress: () => undefined, onReady: () => undefined });
  const connection = { ready: { kind }, stop: vi.fn(async () => stops), close: vi.fn() };
  (catervas as unknown as { connection: unknown }).connection = connection;
  return { catervas, connection };
}

it("deletes the app's Catervas once it stopped, and keeps the work unless the person asked", async () => {
  const { catervas, connection } = app("ready", true);
  await catervas.remove(false);
  expect(connection.close).toHaveBeenCalled();
  expect(there()).toEqual([false, true]);
});

it("deletes the work too when the person asked for that", async () => {
  await app("ready", true).catervas.remove(true);
  expect(there()).toEqual([false, false]);
});

it("deletes folders that nobody can write to, such as the downloads of Go", async () => {
  const locked = path.join(home, ".catervas/agents/a/workspace/go/pkg/mod/example@v1");
  fs.mkdirSync(locked, { recursive: true });
  fs.writeFileSync(path.join(locked, "main.go"), "package main\n");
  fs.chmodSync(locked, 0o555);
  await app("ready", true).catervas.remove(true);
  expect(there()).toEqual([false, false]);
});

it("deletes nothing while Catervas still runs, or when the person started it themselves", async () => {
  await expect(app("ready", false).catervas.remove(true)).rejects.toThrow("Nothing was deleted");
  const own = app("clone", true);
  await expect(own.catervas.remove(true)).rejects.toThrow("does not belong to the app");
  expect(own.connection.stop).not.toHaveBeenCalled();
  expect(there()).toEqual([true, true]);
});
