import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { codeMark } from "@catervas/daemon";
import { runsOldCode } from "../src/outdated.js";

/**
 * `scripts/start.sh` builds the folder again and then found that Catervas runs already, so the new dashboard spoke to
 * the old service. On 23 December 2026 that service refused a video which the new dashboard accepts.
 */
let packages: string;
let entry: string;

const write = (name: string, text: string) => {
  const file = path.join(packages, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};

beforeEach(() => {
  packages = fs.mkdtempSync(path.join(os.tmpdir(), "catervas-outdated-"));
  entry = path.join(packages, "daemon", "dist", "main.js");
  write("daemon/dist/main.js", "start();");
  write("daemon/dist/context/memory.js", "remember();");
  write("core/dist/index.js", "export {};");
  write("web/dist/assets/index.js", "show();");
});

afterEach(() => fs.rmSync(packages, { recursive: true, force: true }));

describe("the mark of the code that the service runs", () => {
  it("stays the same when the same code is built again", () => {
    const before = codeMark(packages);
    write("daemon/dist/main.js", "start();");
    expect(codeMark(packages)).toBe(before);
  });

  it("changes with the code of any package that the service loads, also deeper in its folder", () => {
    const before = codeMark(packages);
    write("core/dist/index.js", "export const MAX = 500;");
    const after = codeMark(packages);
    expect(after).not.toBe(before);
    write("daemon/dist/context/memory.js", "forget();");
    expect(codeMark(packages)).not.toBe(after);
  });

  it("leaves the dashboard out, because the service reads it from the disk each time", () => {
    const before = codeMark(packages);
    write("web/dist/assets/index.js", "show(more);");
    expect(codeMark(packages)).toBe(before);
  });
});

describe("whether the Catervas that runs has the code of this folder", () => {
  const info = (more: { code?: string; startedAt?: number } = {}) => ({ pid: 1, port: 4777, startedAt: Date.now(), ...more });
  const line = () => `/usr/bin/node ${entry} `;

  it("has it when nothing changed since it started", () => {
    expect(runsOldCode(info({ code: codeMark(packages) }), line(), entry, codeMark(packages))).toBe(false);
  });

  it("does not have it after a build that changed the code", () => {
    const started = info({ code: codeMark(packages) });
    write("daemon/dist/main.js", "start(better);");
    expect(runsOldCode(started, line(), entry, codeMark(packages))).toBe(true);
  });

  it("goes by the time of the build for a Catervas from before the mark", () => {
    const built = fs.statSync(entry).mtimeMs;
    expect(runsOldCode(info({ startedAt: built - 60_000 }), line(), entry, codeMark(packages))).toBe(true);
    expect(runsOldCode(info({ startedAt: built + 60_000 }), line(), entry, codeMark(packages))).toBe(false);
  });

  it("leaves a Catervas alone that runs from another folder, or whose command cannot be read", () => {
    const started = info({ code: "other" });
    expect(runsOldCode(started, "/usr/bin/node /home/sam/Other/packages/daemon/dist/main.js ", entry, codeMark(packages))).toBe(false);
    expect(runsOldCode(started, null, entry, codeMark(packages))).toBe(false);
  });
});
