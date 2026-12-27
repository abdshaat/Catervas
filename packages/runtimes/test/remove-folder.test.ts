import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { removeFolder } from "../src/remove-folder.js";

/*
 * A project folder can hold 100,000 files. All of Catervas stood still for more than a second while it removed one.
 */

let home: string;
const at = (...names: string[]) => path.join(home, ...names);
const before = process.env.PATH;

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "catervas-remove-"));
  fs.mkdirSync(at("agent", "workspace", "deep", "er"), { recursive: true });
  for (const name of ["one", "workspace/two", "workspace/deep/er/three", "workspace/-rf"]) fs.writeFileSync(at("agent", name), "x");
});
afterEach(() => {
  process.env.PATH = before;
  fs.rmSync(home, { recursive: true, force: true });
});

/** Another `rm` for Catervas to find. */
function standIn(script: string): void {
  fs.mkdirSync(at("bin"));
  fs.writeFileSync(at("bin", "rm"), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  process.env.PATH = `${at("bin")}:${before}`;
}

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
    standIn(`while [ ! -e "${at("go")}" ]; do sleep 0.01; done; exec /bin/rm "$@"`);
    const removed = removeFolder(at("agent"));
    // Only a Catervas that does not stand still can write this file.
    setTimeout(() => fs.writeFileSync(at("go"), ""), 50);
    await removed;
    expect(fs.existsSync(at("go"))).toBe(true);
    expect(fs.existsSync(at("agent"))).toBe(false);
  });

  it("removes what the program left", async () => {
    standIn(`/bin/rm "$3/one"; exit 1`);
    await removeFolder(at("agent"));
    expect(fs.existsSync(at("agent"))).toBe(false);
  });

  it("removes the folder by itself where there is no such program", async () => {
    process.env.PATH = at("nowhere");
    await removeFolder(at("agent"));
    expect(fs.existsSync(at("agent"))).toBe(false);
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
