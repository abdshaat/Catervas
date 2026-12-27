import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, it } from "vitest";
import { DEFAULT_PORT } from "@catervas/daemon";
import * as parts from "@catervas/daemon/command-parts";

const main = fileURLToPath(new URL("../dist/main.js", import.meta.url));
let home: string;

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "catervas-commands-"));
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

/** Run a command, and give what it printed and every file of code that it loaded. */
function run(...args: string[]): { said: string; loaded: string[] } {
  const seen = path.join(home, "loaded");
  const { stdout, stderr } = spawnSync(process.execPath, [main, ...args], {
    encoding: "utf8",
    env: { ...process.env, CATERVAS_HOME: path.join(home, "data"), NODE_V8_COVERAGE: seen },
  });
  const loaded = fs.readdirSync(seen).flatMap((name) => (JSON.parse(fs.readFileSync(path.join(seen, name), "utf8")) as { result: Array<{ url: string }> }).result.map(({ url }) => url));
  fs.rmSync(seen, { recursive: true });
  return { said: stdout + stderr, loaded: loaded.filter((url) => url.startsWith("file:")) };
}

/**
 * Each command loaded the whole service before it did anything, which took half a second: also `status`, `open`, `stop`
 * and a start that finds Catervas running. The service has its own program, which the command only starts.
 */
it("a command loads its own few parts and not the service", () => {
  for (const [command, words] of [["status", "Catervas is not running."], ["open", "Catervas is not running."], ["stop", "Catervas is not running."], ["backups", "There are no backups yet."], ["help", "scripts/start.sh"]] as const) {
    const { said, loaded } = run(command);
    expect(said).toContain(words);
    expect(loaded.some((url) => url.endsWith("/cli/dist/main.js"))).toBe(true);
    expect(loaded.filter((url) => /\/daemon\/dist\/(index|api|manager)\.js$|\/node_modules\/(fastify|zod|discord\.js)\//.test(url))).toEqual([]);
  }
});

it("the one command that opens an export loads what it needs then", () => {
  const { said } = run("unlock-export", path.join(home, "nothing"));
  expect(said).toContain("CATERVAS_EXPORT_PASSPHRASE");
});

it("the command and the service mean the same port", () => {
  expect(parts.DEFAULT_PORT).toBe(DEFAULT_PORT);
});
