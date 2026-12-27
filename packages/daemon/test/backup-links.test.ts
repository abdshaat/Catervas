import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dbFile } from "@catervas/core";
import { createBackup, listBackups, restoreBackup } from "../src/backup.js";
import { Storage, type StorageHost, type StorageView } from "../src/storage.js";
import { tempHome } from "./helpers.js";

/**
 * A file that did not change since the backup before the newest is kept one time, under a name in each of the two. The two
 * newest backups never share, so damage to one place of the disk leaves a good copy in the other. A backup must still be
 * whole on its own, and must never share a file with what an agent works on.
 */

const DAY = 24 * 60 * 60 * 1000;
let home: string;

beforeEach(() => {
  home = tempHome();
  const db = new Database(dbFile(home));
  db.exec("CREATE TABLE words (word TEXT)");
  db.close();
  put("vault.enc", "locked");
  put("vault.key", "ab");
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(home, { recursive: true, force: true });
});

const own = (file: string) => path.join(home, "agents", "ag_1", "home", file);
const kept = (name: string, file: string) => path.join(home, "backups", name, "agents", "ag_1", "home", file);
const read = (file: string) => fs.readFileSync(file, "utf8");
const inode = (file: string) => fs.statSync(file).ino;
/** Write a file in place, as a program does that keeps it open. A full path is used as it is. */
const put = (file: string, text: string) => {
  const full = path.resolve(home, file);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, text);
};

/** A backup, and a newer one beside it, so that the next one can share with the first. */
const earlier = async () => {
  const first = await createBackup(home);
  await createBackup(home);
  return first;
};
/** Damage a file in a backup as a bad place on the disk does. */
const damage = (name: string, file: string) => put(kept(name, file), "#".repeat(fs.statSync(kept(name, file)).size));

describe("a third backup", () => {
  it("keeps a file that did not change one time, and copies the one that did", async () => {
    put(own("same/a.txt"), "same");
    put(own("b.txt"), "first");
    const first = await earlier();
    put(own("b.txt"), "third!");
    const third = await createBackup(home);
    expect(inode(kept(third.name, "same/a.txt"))).toBe(inode(kept(first.name, "same/a.txt")));
    expect(read(kept(third.name, "same/a.txt"))).toBe("same");
    expect([read(kept(first.name, "b.txt")), read(kept(third.name, "b.txt"))]).toEqual(["first", "third!"]);
    // Its size is still all that it holds.
    expect(listBackups(home).map((each) => each.bytes)).toEqual([first.bytes! + 1, first.bytes, first.bytes]);
  });

  it("leaves a good copy in the one before, whichever of the two is damaged", async () => {
    put(own("a.txt"), "same");
    const made: string[] = [];
    for (let count = 0; count < 6; count++) made.push((await createBackup(home)).name);
    // Two files for six backups.
    expect(new Set(made.map((name) => inode(kept(name, "a.txt")))).size).toBe(2);
    for (let at = 1; at < made.length; at++) expect(inode(kept(made[at]!, "a.txt")), `backup ${at + 1}`).not.toBe(inode(kept(made[at - 1]!, "a.txt")));
    damage(made[5]!, "a.txt");
    expect(read(kept(made[4]!, "a.txt"))).toBe("same");
    restoreBackup(home, made[4]!);
    expect(read(own("a.txt"))).toBe("same");
  });

  it("makes a new copy where the two newest share, as an earlier Catervas or a deletion leaves them", async () => {
    put(own("a.txt"), "same");
    const first = await createBackup(home);
    const second = await createBackup(home);
    fs.rmSync(kept(second.name, "a.txt"));
    fs.linkSync(kept(first.name, "a.txt"), kept(second.name, "a.txt"));
    const third = await createBackup(home);
    expect(fs.statSync(kept(third.name, "a.txt")).nlink).toBe(1);
    const fourth = await createBackup(home);
    expect(inode(kept(fourth.name, "a.txt"))).toBe(inode(kept(second.name, "a.txt")));
    // Without the third, the second and the fourth are the two newest, and they share.
    fs.rmSync(path.join(home, "backups", third.name), { recursive: true });
    const fifth = await createBackup(home);
    expect(fs.statSync(kept(fifth.name, "a.txt")).nlink).toBe(1);
  });

  it("never shares a file with an agent, so work in place changes no backup", async () => {
    put(own("log.txt"), "before");
    const first = await earlier();
    const second = await createBackup(home);
    expect(fs.statSync(own("log.txt")).nlink).toBe(1);
    put(own("log.txt"), "after!");
    expect([read(kept(first.name, "log.txt")), read(kept(second.name, "log.txt"))]).toEqual(["before", "before"]);
    // The same after a restore: what comes back is a copy.
    restoreBackup(home, second.name);
    expect(read(own("log.txt"))).toBe("before");
    put(own("log.txt"), "later!");
    expect([read(kept(first.name, "log.txt")), read(kept(second.name, "log.txt"))]).toEqual(["before", "before"]);
  });

  it("sees another content of the same size and time, as npm leaves it", async () => {
    const file = own("package.json");
    const long = new Date("1985-10-26T08:15:00Z");
    put(file, `{"version":"1.2.3"}`);
    fs.utimesSync(file, long, long);
    const first = await earlier();
    put(file, `{"version":"1.2.4"}`);
    fs.utimesSync(file, long, long);
    const second = await createBackup(home);
    expect(read(kept(first.name, "package.json"))).toBe(`{"version":"1.2.3"}`);
    expect(read(kept(second.name, "package.json"))).toBe(`{"version":"1.2.4"}`);
  });

  it("compares a large file to its end", async () => {
    const text = "x".repeat(2_500_000);
    put(own("large"), `${text}a`);
    put(own("larger"), text);
    const first = await earlier();
    put(own("large"), `${text}b`);
    const second = await createBackup(home);
    expect(read(kept(second.name, "large")).endsWith("b")).toBe(true);
    expect(inode(kept(second.name, "larger"))).toBe(inode(kept(first.name, "larger")));
  });

  it("copies a file again whose copy in the earlier backup is damaged", async () => {
    put(own("a.txt"), "whole");
    const first = await earlier();
    put(kept(first.name, "a.txt"), "whxle");
    const second = await createBackup(home);
    expect(read(kept(second.name, "a.txt"))).toBe("whole");
  });

  it("keeps the rights of each file", async () => {
    put(own("run.sh"), "run");
    fs.chmodSync(own("run.sh"), 0o644);
    const first = await earlier();
    fs.chmodSync(own("run.sh"), 0o755);
    const second = await createBackup(home);
    expect(fs.statSync(kept(first.name, "run.sh")).mode & 0o777).toBe(0o644);
    expect(fs.statSync(kept(second.name, "run.sh")).mode & 0o777).toBe(0o755);
  });

  it("does not go through a link that an earlier backup holds, so it never shares an agent's file", async () => {
    put(own("real/a.txt"), "same");
    fs.symlinkSync(own("real"), own("folder"));
    await earlier();
    fs.rmSync(own("folder"));
    put(own("folder/a.txt"), "same");
    const second = await createBackup(home);
    expect(fs.statSync(own("real/a.txt")).nlink).toBe(1);
    expect(inode(kept(second.name, "folder/a.txt"))).not.toBe(inode(own("real/a.txt")));
  });

  it("holds its own keys and its own database", async () => {
    const first = await earlier();
    const second = await createBackup(home);
    for (const file of ["vault.enc", "vault.key", "catervas.db"]) {
      expect(fs.statSync(path.join(home, "backups", second.name, file)).nlink, file).toBe(1);
      expect(fs.statSync(path.join(home, "backups", first.name, file)).nlink, file).toBe(1);
    }
  });

  it("is whole when the earlier one is deleted", async () => {
    put(own("a.txt"), "same");
    const first = await earlier();
    const second = await createBackup(home);
    fs.rmSync(path.join(home, "backups", first.name), { recursive: true });
    fs.rmSync(own("a.txt"));
    restoreBackup(home, second.name);
    expect(read(own("a.txt"))).toBe("same");
  });

  it("leaves the earlier one whole when it is stopped", async () => {
    put(own("a.txt"), "same");
    put(own("b.txt"), "same");
    const first = await earlier();
    const control = new AbortController();
    const stopped = createBackup(home, undefined, {
      signal: control.signal,
      onProgress: (state) => state.stage === "copying" && state.files > 0 && control.abort(),
    });
    await expect(stopped).rejects.toThrow();
    expect(fs.readdirSync(path.join(home, "backups"))).toHaveLength(2);
    expect([read(kept(first.name, "a.txt")), read(kept(first.name, "b.txt"))]).toEqual(["same", "same"]);
  });

  it("copies every file where the disk knows no second names, and asks it one time only", async () => {
    for (let index = 0; index < 30; index++) put(own(`${index}.txt`), "same");
    await earlier();
    const link = vi.spyOn(fs, "linkSync").mockImplementation(() => {
      throw Object.assign(new Error("no"), { code: "EPERM" });
    });
    const second = await createBackup(home);
    for (let index = 0; index < 30; index++) expect(read(kept(second.name, `${index}.txt`))).toBe("same");
    // Three files are copied at once.
    expect(link.mock.calls.length).toBeGreaterThan(0);
    expect(link.mock.calls.length).toBeLessThanOrEqual(3);
  });
});

describe("the deletion of old backups that share files", () => {
  const host: StorageHost = {
    oldConversations: async () => ({ old: [], kept: 0 }),
    conversationBytes: async () => new Map(),
    deleteConversation: async () => undefined,
    giveBackRoom: async () => ({ later: 0, reused: 0 }),
    backingUp: () => false,
  };
  const settled = async (storage: Storage) => {
    while (storage.state().measuring || storage.state().cleaning) await new Promise((resolve) => setTimeout(resolve, 5));
    return storage.state();
  };

  it("promises only the room that it gives back", async () => {
    put(own("shared"), "s".repeat(4_000_000));
    put(own("changes"), "1".repeat(1_000_000));
    await createBackup(home);
    put(own("changes"), "2".repeat(1_000_000));
    await createBackup(home);
    put(own("changes"), "3".repeat(1_000_000));
    // The newest backup stays, and with it the file that it shares with the first. The second has a copy of its own.
    await createBackup(home);
    const storage = new Storage(home, host, () => Date.now() + 40 * DAY);
    storage.measure();
    const before = await settled(storage);
    const room = (view: StorageView) => view.parts.find((each) => each.part === "backups")!.bytes!;
    const taken = room(before);
    expect(taken).toBeLessThan(12_000_000);
    const old = before.old![30].find((each) => each.kind === "backups")!;
    expect(old).toMatchObject({ count: 2, kept: 1 });
    expect(old.bytes).toBeGreaterThanOrEqual(6_000_000);
    expect(old.bytes).toBeLessThan(7_000_000);
    storage.clean(30, ["backups"]);
    const after = await settled(storage);
    expect(after.cleaned).toMatchObject({ failed: 0, bytes: old.bytes });
    expect(taken - room(after)).toBe(old.bytes);
  });

  it("counts a file one time when every backup that has it goes", async () => {
    put(own("shared"), "s".repeat(4_000_000));
    await earlier();
    await createBackup(home);
    fs.rmSync(own("shared"));
    await createBackup(home);
    const storage = new Storage(home, host, () => Date.now() + 40 * DAY);
    storage.measure();
    const old = (await settled(storage)).old![30].find((each) => each.kind === "backups")!;
    expect(old.count).toBe(3);
    expect(old.bytes).toBeGreaterThanOrEqual(8_000_000);
    expect(old.bytes).toBeLessThan(9_000_000);
  });
});
