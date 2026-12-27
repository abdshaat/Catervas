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
      try {
        fs.mkdirSync(at("agent", "late"), { recursive: true });
        fs.writeFileSync(at("agent", "late", "file"), "x");
      } catch (error) {
        // The second thread can remove the new folder before the file is in it.
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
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

  /** Folders as Go makes them for its packages, one in the other: nobody can write into them. On Linux, nobody can even look into one. */
  const lock = () => {
    fs.chmodSync(at("agent", "workspace", "deep", "er"), process.platform === "linux" ? 0o000 : 0o500);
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

  it("changes no permission outside when a link takes the place of a folder in the middle", async () => {
    // What a program of the agent that still runs can do: it puts a link where Catervas just looked, or is about to look.
    const closed = [at("other"), at("other", "er")];
    fs.mkdirSync(at("other", "er"), { recursive: true });
    fs.mkdirSync(at("agent", "workspace", "second", "er"), { recursive: true });
    for (const folder of closed) fs.chmodSync(folder, 0o555);
    fs.chmodSync(at("agent", "workspace", "deep", "er"), 0o555);
    fs.chmodSync(at("agent", "workspace", "second", "er"), 0o555);
    fs.writeFileSync(at("agent", "workspace", "second", "file"), "x");
    fs.chmodSync(at("agent", "workspace", "second"), 0o500);
    const swap = (name: string) => {
      const folder = at("agent", "workspace", name);
      if (fs.lstatSync(folder).isSymbolicLink()) return;
      fs.renameSync(folder, `${folder}-before`);
      fs.symlinkSync(at("other"), folder);
    };
    for (const name of ["lstat", "open"] as const) {
      const real = fs.promises[name].bind(fs.promises) as (...all: unknown[]) => Promise<unknown>;
      vi.spyOn(fs.promises, name).mockImplementation((async (...all: unknown[]) => {
        if (all[0] === at("agent", "workspace", "deep", "er")) swap("deep");
        const seen = await real(...all);
        if (all[0] === at("agent", "workspace", "second")) swap("second");
        return seen;
      }) as never);
    }
    try {
      // A folder that moved in the middle can be missed. Then the person deletes the agent again.
      await removeFolder(at("agent")).catch(() => {});
      expect(closed.map((folder) => fs.statSync(folder).mode & 0o777)).toEqual([0o555, 0o555]);
      vi.restoreAllMocks();
      await removeFolder(at("agent"));
      expect(fs.existsSync(at("agent"))).toBe(false);
      expect(fs.readdirSync(at("other"))).toEqual(["er"]);
    } finally {
      vi.restoreAllMocks();
      for (const folder of closed) fs.chmodSync(folder, 0o755);
    }
  });

  it("removes a locked folder beside more folders than one call can take", async () => {
    lock();
    const real = fs.promises.readdir.bind(fs.promises) as (...all: unknown[]) => Promise<fs.Dirent[]>;
    vi.spyOn(fs.promises, "readdir").mockImplementation((async (...all: unknown[]) => {
      const found = await real(...all);
      const one = found.find((entry) => entry.name === "workspace");
      // The same folder many times, because 150,000 real ones take too long to make.
      return one ? [...found, ...Array.from({ length: 150_000 }, () => ({ name: "gone", isDirectory: () => true }))] : found;
    }) as never);
    try {
      await removeFolder(at("agent"));
      expect(fs.existsSync(at("agent"))).toBe(false);
    } finally {
      vi.restoreAllMocks();
    }
  }, 30_000);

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
