import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { GroupSpec } from "@catervas/core";
import { DiskFileBytes, MAX_FILE_BYTES, WorkspaceFiles } from "../src/files.js";
import { DiskProjectFolder } from "../src/project-folder.js";
import { Store } from "../src/store.js";
import { PNG, tempHome } from "./helpers.js";

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"/>';

let home: string;
let store: Store;
let files: WorkspaceFiles;
let disk: DiskFileBytes;
const billing = "grp_billing";
const website = "grp_website";
let root: string;
let outside: string;

const refusal = async (run: () => unknown): Promise<{ status?: number; message?: string }> => {
  try {
    await run();
  } catch (error) {
    return error as { status: number; message: string };
  }
  return {};
};

beforeAll(() => {
  home = tempHome();
  store = new Store(path.join(home, "catervas.db"));
  for (const id of [billing, website]) store.saveGroup({ id, ownerId: "owner", name: id } as GroupSpec);
  disk = new DiskFileBytes(path.join(home, "files"));
  files = new WorkspaceFiles(store, disk);
  root = path.join(home, "project");
  outside = path.join(home, "outside");
  fs.mkdirSync(path.join(root, "art"), { recursive: true });
  fs.mkdirSync(outside);
  for (const folder of [root, path.join(root, "art"), outside]) fs.writeFileSync(path.join(folder, "dot.png"), PNG);
});

afterAll(() => {
  store.close();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("a workspace's pictures", () => {
  it("keeps a picture on disk and remembers what it is", async () => {
    const file = await files.add(billing, "dot.png", PNG, null);
    expect(file).toMatchObject({ name: "dot.png", type: "image/png", bytes: PNG.length, width: 1, height: 1, addedBy: null });
    expect(file.id).toMatch(/^file_/);
    expect(fs.readFileSync(disk.pathOf(billing, file.id))).toEqual(PNG);
    expect(disk.pathOf(billing, file.id)).toBe(path.join(home, "files", billing, file.id));
    expect(Buffer.from(await new Response(await files.open(file.id, billing)).arrayBuffer())).toEqual(PNG);
    expect(files.get(file.id, billing)).toEqual(file);
  });

  it("reads an SVG's size and the name of the agent that added it", async () => {
    expect((await files.add(billing, "mark.svg", Buffer.from(SVG), "alice"))).toMatchObject({
      type: "image/svg+xml",
      width: 40,
      height: 30,
      addedBy: "alice",
    });
  });

  it("decides the type from the bytes, not the name", async () => {
    expect((await files.add(billing, "really-a-png.jpg", PNG, null)).type).toBe("image/png");
    const refused = await refusal(() => files.add(billing, "notes.png", Buffer.from("just words"), null));
    expect(refused.status).toBe(415);
    expect(refused.message).toMatch(/PNG, JPEG, WebP, GIF/);
    const kept = new Set(files.list(billing).map((file) => file.id));
    expect(fs.readdirSync(path.join(home, "files", billing)).filter((name) => !kept.has(name))).toEqual([]);
  });

  it("keeps an SVG that does not state its size, or that opens with a long comment", async () => {
    const bare = '<svg xmlns="http://www.w3.org/2000/svg"><circle r="4"/></svg>';
    expect((await files.add(billing, "bare.svg", Buffer.from(bare), null))).toMatchObject({ type: "image/svg+xml", width: null, height: null });
    const exported = `\uFEFF<?xml version="1.0"?>\n<!-- ${"made by a drawing program ".repeat(80)} -->\n<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "x.dtd">\n${bare}`;
    expect((await files.add(billing, "exported.svg", Buffer.from(exported), null)).type).toBe("image/svg+xml");
    // Words that merely mention a drawing are not one.
    expect((await refusal(() => files.add(billing, "page.svg", Buffer.from("<html><body><svg></svg></body></html>"), null))).status).toBe(415);
  });

  it("does not keep a size no picture has", async () => {
    // A PNG's opening bytes claiming to be about four thousand million dots wide.
    const liar = Buffer.from(PNG);
    liar.writeUInt32BE(0xfffffff0, 16);
    expect((await files.add(billing, "liar.png", liar, null))).toMatchObject({ type: "image/png", width: null, height: 1 });
  });

  it("refuses a workspace that does not exist, in a sentence, and makes no folder for it", async () => {
    const refused = await refusal(() => files.add("grp_nope", "dot.png", PNG, null));
    expect(refused.status).toBe(404);
    expect(refused.message).toMatch(/no workspace/);
    expect(fs.existsSync(path.join(home, "files", "grp_nope"))).toBe(false);
  });

  it("refuses an empty file and one over 20 MB, and leaves nothing behind", async () => {
    const before = files.list(billing).length;
    const empty = await refusal(() => files.add(billing, "empty.png", Buffer.alloc(0), null));
    expect(empty).toMatchObject({ status: 400 });
    expect(empty.message).toMatch(/empty/);
    const huge = await refusal(() => files.add(billing, "huge.png", Buffer.concat([PNG, Buffer.alloc(MAX_FILE_BYTES)]), null));
    expect(huge).toMatchObject({ status: 413 });
    expect(huge.message).toMatch(/20 MB/);
    expect(files.list(billing)).toHaveLength(before);
    expect(fs.readdirSync(path.join(home, "files", billing))).toHaveLength(before);
  });

  it("keeps only the last part of a name and shortens a long one", async () => {
    expect((await files.add(billing, "../../etc/passwd.png", PNG, null)).name).toBe("passwd.png");
    const long = (await files.add(billing, "a".repeat(400) + ".png", PNG, null)).name;
    expect(long.length).toBeLessThanOrEqual(200);
    expect(long.endsWith(".png")).toBe(true);
    expect((await files.add(billing, "  ", PNG, null)).name).toBe("Picture");
  });

  it("lists a workspace's pictures, oldest first", async () => {
    const names = files.list(billing).map((file) => file.name);
    expect(names.slice(0, 2)).toEqual(["dot.png", "mark.svg"]);
  });

  it("does not find one workspace's file through another", async () => {
    const file = await files.add(billing, "dot.png", PNG, null);
    const refused = await refusal(() => files.get(file.id, website));
    expect(refused.status).toBe(404);
    expect(refused.message).toMatch(/no file/i);
    expect((await refusal(() => files.open(file.id, website))).status).toBe(404);
    expect(files.list(website)).toEqual([]);
  });

  it("says so when the file is gone from disk", async () => {
    const file = await files.add(billing, "dot.png", PNG, null);
    fs.rmSync(path.join(home, "files", billing, file.id));
    const refused = await refusal(() => files.open(file.id, billing));
    expect(refused.status).toBe(404);
    expect(refused.message).toMatch(/no longer on this computer/);
  });

  it("removes a workspace's folder of files", async () => {
    await files.add(website, "dot.png", PNG, null);
    await files.removeGroup(website);
    expect(fs.existsSync(path.join(home, "files", website))).toBe(false);
    // A workspace that never had a picture has no folder, and that is not a fault.
    await files.removeGroup("grp_never");
  });
});

describe("a file named by its path in an agent's project folder", () => {
  it("copies a file named by a path inside the project folder", async () => {
    expect((await files.giveFromPath(billing, "dot.png", new DiskProjectFolder(root), "alice"))).toMatchObject({ name: "dot.png", type: "image/png", addedBy: "alice" });
    expect((await files.giveFromPath(billing, path.join(root, "art", "dot.png"), new DiskProjectFolder(root), "alice")).name).toBe("dot.png");
  });

  it("refuses a path that leaves the project folder", async () => {
    const before = files.list(billing).length;
    for (const bad of ["../outside/dot.png", path.join(outside, "dot.png")]) {
      const refused = await refusal(() => files.giveFromPath(billing, bad, new DiskProjectFolder(root), "alice"));
      expect(refused.status).toBe(403);
      expect(refused.message).toMatch(/inside your project folder/);
    }
    expect(files.list(billing)).toHaveLength(before);
  });

  it("refuses a link inside the folder that points outside it", async () => {
    fs.symlinkSync(path.join(outside, "dot.png"), path.join(root, "link.png"));
    fs.symlinkSync(outside, path.join(root, "linked-folder"));
    for (const bad of ["link.png", "linked-folder/dot.png"]) {
      const refused = await refusal(() => files.giveFromPath(billing, bad, new DiskProjectFolder(root), "alice"));
      expect(refused.status).toBe(403);
      expect(refused.message).toMatch(/inside your project folder/);
    }
  });

  it("says so when there is no such file, or it is a folder", async () => {
    expect((await refusal(() => files.giveFromPath(billing, "missing.png", new DiskProjectFolder(root), "alice")))).toMatchObject({ status: 404 });
    expect((await refusal(() => files.giveFromPath(billing, "missing.png", new DiskProjectFolder(root), "alice"))).message).toMatch(/no file at/);
    expect((await refusal(() => files.giveFromPath(billing, "art", new DiskProjectFolder(root), "alice")))).toMatchObject({ status: 400 });
    expect((await refusal(() => files.giveFromPath(billing, "art", new DiskProjectFolder(root), "alice"))).message).toMatch(/is a folder/);
  });

  it("copies a file whose name merely begins with two dots", async () => {
    fs.writeFileSync(path.join(root, "..draft.png"), PNG);
    expect((await files.giveFromPath(billing, "..draft.png", new DiskProjectFolder(root), "alice")).name).toBe("..draft.png");
  });

  // Windows has no such pipes in a folder.
  it.skipIf(process.platform === "win32")("refuses a pipe at once, where reading one would never end", async () => {
    execFileSync("mkfifo", [path.join(root, "pipe.png")]);
    const refused = await refusal(() => files.giveFromPath(billing, "pipe.png", new DiskProjectFolder(root), "alice"));
    expect(refused.status).toBe(400);
    expect(refused.message).toMatch(/not an ordinary file/);
  });

  it("refuses a file over 20 MB", async () => {
    fs.writeFileSync(path.join(root, "huge.png"), Buffer.alloc(MAX_FILE_BYTES + 1));
    const refused = await refusal(() => files.giveFromPath(billing, "huge.png", new DiskProjectFolder(root), "alice"));
    expect(refused.status).toBe(413);
    expect(refused.message).toMatch(/20 MB/);
  });

  it("refuses a file in the folder that is not what its name says", async () => {
    fs.writeFileSync(path.join(root, "notes.png"), "just words");
    expect((await refusal(() => files.giveFromPath(billing, "notes.png", new DiskProjectFolder(root), "alice"))).status).toBe(415);
  });
});

describe("pictures' bytes on disk", () => {
  it("never leaves bytes cut short under a picture's id", async () => {
    const dir = fs.mkdtempSync(path.join(home, "bytes-"));
    const bytes = new DiskFileBytes(dir);
    fs.mkdirSync(path.join(dir, "grp_a"));
    // A folder in the way makes the last step of a write fail, as a full disk would.
    fs.mkdirSync(path.join(dir, "grp_a", "file_1"));
    fs.writeFileSync(path.join(dir, "grp_a", "file_1", "x"), "x");
    await expect(bytes.write("grp_a", "file_1", Buffer.from("one"))).rejects.toThrow();
    expect(fs.existsSync(path.join(dir, "grp_a", "file_1.partial"))).toBe(false);
  });
});
