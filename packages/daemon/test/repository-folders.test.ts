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
/** Linux writes the time of a change down in steps of some milliseconds. */
const moment = () => new Promise((resolve) => setTimeout(resolve, 20));
/** A look some seconds later, when the folder is at rest. */
const later = () => new RepositoryFolders(() => Date.now() + 10_000);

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
    const folders = later();
    folders.in(folder);
    const read = vi.spyOn(fs, "readdirSync");
    const look = vi.spyOn(fs, "existsSync");
    expect(folders.in(folder)).toEqual(["a"]);
    expect(read).not.toHaveBeenCalled();
    expect(look).toHaveBeenCalledTimes(1);
  });

  it("show each change at the next look", async () => {
    fs.mkdirSync(path.join(folder, "later"));
    make("gone");
    const folders = later();
    expect(folders.in(folder)).toEqual(["gone"]);
    // A repository that begins in a folder that was there does not change the folder above it.
    await moment();
    make("later");
    expect(folders.in(folder)).toEqual(["gone", "later"]);
    fs.rmSync(path.join(folder, "gone", ".git"), { recursive: true });
    expect(folders.in(folder)).toEqual(["later"]);
    await moment();
    make("new");
    expect(folders.in(folder)).toEqual(["later", "new"]);
    await moment();
    fs.renameSync(path.join(folder, "new"), path.join(folder, "other"));
    expect(folders.in(folder)).toEqual(["later", "other"]);
  });

  it("show a new repository also when a program set the time of the folder back", async () => {
    const old = new Date("2020-01-01");
    make("a");
    fs.utimesSync(folder, old, old);
    const folders = later();
    expect(folders.in(folder)).toEqual(["a"]);
    await moment();
    make("b");
    fs.utimesSync(folder, old, old);
    expect(folders.in(folder)).toEqual(["a", "b"]);
  });

  it("do not trust a folder that changed a moment ago, whose next change can have the same time", () => {
    const real = fs.statSync;
    // Two changes in the same step carry the same time.
    const { ctimeMs } = real(folder);
    vi.spyOn(fs, "statSync").mockImplementation(((...args: Parameters<typeof real>) => Object.assign(real(...args)!, { ctimeMs })) as typeof real);
    const folders = new RepositoryFolders();
    expect(folders.in(folder)).toEqual([]);
    make("a");
    expect(folders.in(folder)).toEqual(["a"]);
  });
});
