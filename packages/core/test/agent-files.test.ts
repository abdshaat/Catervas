import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  UnsafePlace,
  agentPlace,
  copyToAgentFolder,
  inAgentFolder,
  listAgentFolder,
  makeAgentFolder,
  readAgentFile,
  readAgentText,
  readAgentTextIfSafe,
  removeAgentPlace,
  removeLargeAgentPlace,
  writeAgentFile,
} from "../src/agent-files.js";

/*
 * Catervas works in folders that an agent can change at any moment (25 December 2026). Whatever the agent puts there,
 * nothing outside the folder is read, written, listed or deleted, and nothing waits.
 */

let top: string;
let root: string;
let outside: string;

beforeEach(() => {
  top = fs.mkdtempSync(path.join(os.tmpdir(), "catervas-agent-files-"));
  root = path.join(top, "home");
  outside = path.join(top, "outside");
  fs.mkdirSync(root);
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, "secret.txt"), "the person's own");
});
afterEach(() => fs.rmSync(top, { recursive: true, force: true }));

const untouched = () => {
  expect(fs.readdirSync(outside)).toEqual(["secret.txt"]);
  expect(fs.readFileSync(path.join(outside, "secret.txt"), "utf8")).toBe("the person's own");
};

describe("reading", () => {
  it("gives an ordinary file by its place or its full path, and null where there is none", () => {
    fs.mkdirSync(path.join(root, "a"));
    fs.writeFileSync(path.join(root, "a", "note.md"), "words");
    expect(readAgentText(root, "a/note.md")).toBe("words");
    expect(readAgentText(root, path.join(root, "a", "note.md"))).toBe("words");
    expect(readAgentText(root, "a/none.md")).toBeNull();
    expect(readAgentText(root, "b/none.md")).toBeNull();
  });

  it("takes a full path also below the real path of the folder", () => {
    fs.writeFileSync(path.join(root, "note.md"), "words");
    fs.symlinkSync(root, path.join(top, "other-name"));
    expect(readAgentText(path.join(top, "other-name"), fs.realpathSync(path.join(root, "note.md")))).toBe("words");
  });

  it("refuses a file or a folder that a link leads out, and takes a link that stays inside", () => {
    fs.symlinkSync(path.join(outside, "secret.txt"), path.join(root, "file"));
    fs.symlinkSync(outside, path.join(root, "folder"));
    expect(() => readAgentText(root, "file")).toThrow(UnsafePlace);
    expect(() => readAgentText(root, "folder/secret.txt")).toThrow(UnsafePlace);
    expect(() => readAgentText(root, "../outside/secret.txt")).toThrow(UnsafePlace);
    expect(readAgentTextIfSafe(root, "file")).toBeNull();
    fs.writeFileSync(path.join(root, "real"), "mine");
    fs.symlinkSync("real", path.join(root, "alias"));
    expect(readAgentText(root, "alias")).toBe("mine");
  });

  it.skipIf(process.platform === "win32")("does not wait for a pipe, and refuses what is too large", () => {
    execFileSync("mkfifo", [path.join(root, "pipe")]);
    expect(() => readAgentFile(root, "pipe")).toThrow(UnsafePlace);
    fs.writeFileSync(path.join(root, "large"), Buffer.alloc(2000));
    expect(() => readAgentFile(root, "large", 1999)).toThrow(UnsafePlace);
    expect(readAgentFile(root, "large", 2000)).toHaveLength(2000);
  });
});

describe("writing", () => {
  it("makes the folders, replaces a link and leaves what it led to", () => {
    fs.symlinkSync(path.join(outside, "secret.txt"), path.join(root, "settings.json"));
    writeAgentFile(root, "settings.json", "{}", 0o600);
    writeAgentFile(root, "deep/er/note.md", "words");
    expect(fs.lstatSync(path.join(root, "settings.json")).isFile()).toBe(true);
    expect(fs.statSync(path.join(root, "settings.json")).mode & 0o777).toBe(0o600);
    expect(fs.readFileSync(path.join(root, "deep", "er", "note.md"), "utf8")).toBe("words");
    expect(fs.readdirSync(root).sort()).toEqual(["deep", "settings.json"]);
    untouched();
  });

  it("writes and makes nothing below a folder that leads out", async () => {
    fs.symlinkSync(outside, path.join(root, "folder"));
    expect(() => writeAgentFile(root, "folder/new.txt", "x")).toThrow(UnsafePlace);
    expect(() => makeAgentFolder(root, "folder/new")).toThrow(UnsafePlace);
    await expect(inAgentFolder(root, "folder/new", async () => {})).rejects.toThrow(UnsafePlace);
    untouched();
  });

  it.skipIf(process.platform !== "linux")("keeps to the folder that it opened when the agent puts a link in its place meanwhile", async () => {
    await inAgentFolder(root, "attachments", async (at) => {
      fs.renameSync(path.join(root, "attachments"), path.join(root, "moved"));
      fs.symlinkSync(outside, path.join(root, "attachments"));
      await fs.promises.writeFile(at("a.txt"), "for the agent");
    });
    expect(fs.readFileSync(path.join(root, "moved", "a.txt"), "utf8")).toBe("for the agent");
    untouched();
  });

  it("copies a folder of Catervas in, with the right to run its programs", () => {
    const skill = path.join(top, "skill");
    fs.mkdirSync(path.join(skill, "bin"), { recursive: true });
    fs.writeFileSync(path.join(skill, "SKILL.md"), "words");
    fs.writeFileSync(path.join(skill, "bin", "go.sh"), "#!/bin/sh\n", { mode: 0o755 });
    copyToAgentFolder(skill, root, "skills/one");
    expect(fs.readFileSync(path.join(root, "skills", "one", "SKILL.md"), "utf8")).toBe("words");
    if (process.platform !== "win32") expect(fs.statSync(path.join(root, "skills", "one", "bin", "go.sh")).mode & 0o111).not.toBe(0);
  });
});

describe("listing and deleting", () => {
  it("lists nothing outside, and says what a link is", () => {
    fs.symlinkSync(outside, path.join(root, "folder"));
    expect(() => listAgentFolder(root, "folder")).toThrow(UnsafePlace);
    expect(listAgentFolder(root, "none")).toEqual([]);
    expect(listAgentFolder(root, "").map((entry) => entry.name)).toEqual(["folder"]);
    expect(agentPlace(root, "folder")?.isSymbolicLink()).toBe(true);
    expect(agentPlace(root, "none")).toBeNull();
  });

  it("deletes a folder with links in it, and only the links", async () => {
    for (const name of ["one", "two"]) {
      fs.mkdirSync(path.join(root, name, "deep"), { recursive: true });
      fs.symlinkSync(outside, path.join(root, name, "deep", "folder"));
      fs.symlinkSync(path.join(outside, "secret.txt"), path.join(root, name, "file"));
    }
    fs.chmodSync(path.join(root, "one", "deep"), 0o500);
    expect(removeAgentPlace(root, "one")).toBe(true);
    expect(await removeLargeAgentPlace(root, "two")).toBe(true);
    expect(removeAgentPlace(root, "one")).toBe(false);
    fs.symlinkSync(outside, path.join(root, "link"));
    expect(() => removeAgentPlace(root, "link/secret.txt")).toThrow(UnsafePlace);
    expect(removeAgentPlace(root, "link")).toBe(true);
    expect(fs.readdirSync(root)).toEqual([]);
    expect(() => removeAgentPlace(root, "")).toThrow(UnsafePlace);
    untouched();
  });
});
