import { spawnSync } from "node:child_process";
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
  // A test that failed can leave folders that nobody can write into.
  spawnSync("chmod", ["-R", "u+rwX", home]);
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

  /** Folders as Go makes them for its packages, one in the other: nobody can write into them, or even look into one. */
  const lock = () => {
    fs.chmodSync(at("agent", "workspace", "deep", "er"), 0o000);
    fs.chmodSync(at("agent", "workspace", "deep"), 0o555);
    fs.chmodSync(at("agent", "workspace"), 0o500);
  };

  it("removes folders that nobody can write into", async () => {
    lock();
    await removeFolder(at("agent"));
    expect(fs.existsSync(at("agent"))).toBe(false);
  });

  it("changes no permission outside the folder, also when a link leads there", async () => {
    fs.mkdirSync(at("other", "closed"), { recursive: true });
    fs.writeFileSync(at("other", "closed", "kept"), "x");
    fs.chmodSync(at("other", "closed"), 0o555);
    fs.symlinkSync(at("other", "closed"), at("agent", "workspace", "deep", "link"));
    lock();
    try {
      await removeFolder(at("agent"));
      expect(fs.existsSync(at("agent"))).toBe(false);
      expect(fs.statSync(at("other", "closed")).mode & 0o777).toBe(0o555);
      expect(fs.readdirSync(at("other", "closed"))).toEqual(["kept"]);
    } finally {
      fs.chmodSync(at("other", "closed"), 0o755);
    }
  });

  it("tells why a folder cannot be removed", async () => {
    if (process.getuid?.() === 0) return;
    // The folder around it is not the agent's, so its permission stays as it is.
    fs.chmodSync(home, 0o500);
    try {
      await expect(removeFolder(at("agent"))).rejects.toThrow(/EACCES|EPERM|permission/i);
      expect(fs.statSync(home).mode & 0o777).toBe(0o500);
    } finally {
      fs.chmodSync(home, 0o700);
    }
  });
});
