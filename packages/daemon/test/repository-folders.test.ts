import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RepositoryFolders } from "../src/repository-folders.js";

/*
 * Every look at an agent names the repositories in its project folder. With 20,000 files at the top of that folder,
 * each look took 37 ms, and all of Catervas stood still meanwhile.
 */

let folder: string;
const make = (name: string) => fs.mkdirSync(path.join(folder, name, ".git"), { recursive: true });
/** Say that the folder changed last some seconds ago, as Linux writes it down. */
const rest = () => fs.utimesSync(folder, new Date(), new Date(Date.now() - 10_000));

beforeEach(() => void (folder = fs.mkdtempSync(path.join(os.tmpdir(), "catervas-folders-"))));
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(folder, { recursive: true, force: true });
});

describe("the repositories in a project folder", () => {
  it("are the folders with .git, a linked folder and a worktree too, in order", () => {
    make("b");
    make("a");
    fs.mkdirSync(path.join(folder, "plain"));
    fs.writeFileSync(path.join(folder, "file"), "");
    fs.mkdirSync(path.join(folder, "worktree"));
    fs.writeFileSync(path.join(folder, "worktree", ".git"), "gitdir: elsewhere");
    fs.symlinkSync(path.join(folder, "a"), path.join(folder, "link"));
    expect(new RepositoryFolders().in(folder)).toEqual(["a", "b", "link", "worktree"]);
  });

  it("are none where the folder is missing", () => {
    expect(new RepositoryFolders().in(path.join(folder, "missing"))).toEqual([]);
  });

  it("are found without a look at each file again while the folder does not change", () => {
    make("a");
    for (let i = 0; i < 50; i += 1) fs.writeFileSync(path.join(folder, `file${i}`), "");
    rest();
    const folders = new RepositoryFolders();
    folders.in(folder);
    const read = vi.spyOn(fs, "readdirSync");
    const look = vi.spyOn(fs, "existsSync");
    expect(folders.in(folder)).toEqual(["a"]);
    expect(read).not.toHaveBeenCalled();
    expect(look).toHaveBeenCalledTimes(1);
  });

  it("show each change at the next look", () => {
    fs.mkdirSync(path.join(folder, "later"));
    make("gone");
    rest();
    const folders = new RepositoryFolders();
    expect(folders.in(folder)).toEqual(["gone"]);
    // A repository that begins in a folder that was there does not change the folder above it.
    make("later");
    rest();
    expect(folders.in(folder)).toEqual(["gone", "later"]);
    fs.rmSync(path.join(folder, "gone", ".git"), { recursive: true });
    expect(folders.in(folder)).toEqual(["later"]);
    make("new");
    expect(folders.in(folder)).toEqual(["later", "new"]);
    fs.renameSync(path.join(folder, "new"), path.join(folder, "other"));
    expect(folders.in(folder)).toEqual(["later", "other"]);
  });

  it("do not trust a folder that changed a moment ago, whose next change can have the same time", () => {
    const now = new Date();
    fs.utimesSync(folder, now, now);
    const folders = new RepositoryFolders();
    expect(folders.in(folder)).toEqual([]);
    make("a");
    fs.utimesSync(folder, now, now);
    expect(folders.in(folder)).toEqual(["a"]);
  });
});
