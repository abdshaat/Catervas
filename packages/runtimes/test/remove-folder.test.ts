import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { removeFolder } from "../src/remove-folder.js";

/*
 * A project folder can hold 100,000 files. All of Catervas stood still for more than a second while it removed one.
 */

let home: string;
const at = (...names: string[]) => path.join(home, ...names);

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "catervas-remove-"));
  fs.mkdirSync(at("agent", "workspace", "deep", "er"), { recursive: true });
  for (const name of ["one", "workspace/two", "workspace/deep/er/three", "workspace/-rf"]) fs.writeFileSync(at("agent", name), "x");
});
afterEach(() => {
  fs.rmSync(home, { recursive: true, force: true });
});

describe("the removal of a folder", () => {
  it("removes everything in it, and nothing that a link in it leads to", async () => {
    fs.mkdirSync(at("other"));
    fs.writeFileSync(at("other", "kept"), "x");
    fs.symlinkSync(at("other"), at("agent", "workspace", "link"));
    await removeFolder(at("agent"));
    expect(fs.existsSync(at("agent"))).toBe(false);
    expect(fs.readdirSync(at("other"))).toEqual(["kept"]);
  });

  it("lets Catervas do other work meanwhile", async () => {
    let worked = false;
    setImmediate(() => (worked = true));
    await removeFolder(at("agent"));
    expect(worked).toBe(true);
    expect(fs.existsSync(at("agent"))).toBe(false);
  });

  it("removes what comes into the folder before the end", async () => {
    const removed = removeFolder(at("agent"));
    const late = setInterval(() => {
      fs.mkdirSync(at("agent", "late"), { recursive: true });
      fs.writeFileSync(at("agent", "late", "file"), "x");
    }, 0);
    await removed;
    clearInterval(late);
    expect(fs.existsSync(at("agent"))).toBe(false);
  });

  it("removes the folder by itself when the computer has no room for another thread", async () => {
    vi.resetModules();
    vi.doMock("node:worker_threads", () => ({
      Worker: class {
        constructor() {
          throw new Error("ERR_WORKER_INIT_FAILED");
        }
      },
    }));
    try {
      const without = await import("../src/remove-folder.js");
      await without.removeFolder(at("agent"));
      expect(fs.existsSync(at("agent"))).toBe(false);
    } finally {
      vi.doUnmock("node:worker_threads");
    }
  });

  it("says nothing about a folder that is not there", async () => {
    await removeFolder(at("never"));
  });

  it("tells why a folder cannot be removed", async () => {
    if (process.getuid?.() === 0) return;
    fs.chmodSync(at("agent", "workspace"), 0o500);
    try {
      await expect(removeFolder(at("agent"))).rejects.toThrow(/EACCES|EPERM|permission/i);
    } finally {
      fs.chmodSync(at("agent", "workspace"), 0o700);
    }
  });
});
