import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ThisComputer, type Host } from "../src/host.js";
import { desktopScript, look, obstacle, remove, targetOf, unpack, type Archive, type Look } from "../src/runtime.js";

/** A computer of its own for each test: this one, with another home folder. Its name holds a space on purpose. */
let home: string;
let archive: Archive;
let host: Host;

beforeEach(() => {
  home = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "catervas-app-")), "Ada Lovelace");
  fs.mkdirSync(path.join(home, "made", "bin"), { recursive: true });
  fs.writeFileSync(path.join(home, "made", "bin", "catervas"), '#!/bin/sh\necho "it runs: $1"\n', { mode: 0o755 });
  const file = path.join(home, "archive.tar.gz");
  execFileSync("tar", ["-czf", file, "-C", path.join(home, "made"), "bin"]);
  archive = { version: "9.9.9", target: targetOf({ system: os.type(), machine: os.arch() === "x64" ? "x86_64" : "arm64" }), sha256: createHash("sha256").update(fs.readFileSync(file)).digest("hex"), file };
  const real = new ThisComputer();
  host = { name: "test", start: (script) => real.start(`HOME='${home}'; export HOME; ${script}`) };
});
afterEach(() => fs.rmSync(path.dirname(home), { recursive: true, force: true }));

const top = () => path.join(home, ".local/share/catervas-app");

describe.skipIf(process.platform === "win32")("the ready-made Catervas", () => {
  it("is copied once, starts from its folder, and is found the next time", async () => {
    expect((await look(host, archive)).ready).toBe(false);
    const parts: number[] = [];
    await unpack(host, archive, (part) => parts.push(part));
    expect(parts.at(-1)).toBe(1);
    expect((await look(host, archive)).ready).toBe(true);
    expect(fs.readdirSync(top())).toEqual([`9.9.9-${archive.sha256.slice(0, 12)}`]);
    const child = host.start(desktopScript(archive));
    let out = "";
    child.stdout!.on("data", (bytes) => (out += bytes));
    await new Promise((resolve) => child.once("close", resolve));
    expect(out).toBe("it runs: desktop\n");
    // A second copy at the same time, as from two starts, does no harm.
    await unpack(host, archive);
    expect(fs.readdirSync(top())).toHaveLength(1);
  });

  it("is never placed when it is not the archive that the app was built with", async () => {
    await expect(unpack(host, { ...archive, sha256: "0".repeat(64) })).rejects.toMatchObject({ title: "This copy of the app is damaged" });
    expect(fs.readdirSync(top())).toEqual([]);
    fs.writeFileSync(archive.file, fs.readFileSync(archive.file).subarray(0, 60));
    await expect(unpack(host, archive)).rejects.toMatchObject({ title: "Catervas could not be copied" });
    expect(fs.readdirSync(top())).toEqual([]);
  });

  it("leaves Linux when the person removes it, and takes their work along only when they ask for that too", async () => {
    await unpack(host, archive);
    const work = path.join(home, ".catervas", "agents");
    fs.mkdirSync(work, { recursive: true });
    fs.writeFileSync(path.join(home, "notes.txt"), "the person's own");
    await remove(host, false);
    expect(fs.existsSync(top())).toBe(false);
    expect(fs.existsSync(work)).toBe(true);
    await remove(host, true);
    expect(fs.existsSync(path.join(home, ".catervas"))).toBe(false);
    expect(fs.existsSync(path.join(home, "notes.txt"))).toBe(true);
  });

  it("removes a link to the person's work, and never what the link leads to", async () => {
    const elsewhere = path.join(home, "elsewhere");
    fs.mkdirSync(elsewhere);
    fs.writeFileSync(path.join(elsewhere, "kept.txt"), "kept");
    fs.symlinkSync(elsewhere, path.join(home, ".catervas"));
    await remove(host, true);
    expect(fs.readdirSync(elsewhere)).toEqual(["kept.txt"]);
  });

  it("can be read only by the person", async () => {
    await unpack(host, archive);
    expect(fs.statSync(path.join(top(), fs.readdirSync(top())[0]!)).mode & 0o077).toBe(0);
  });
});

describe("what stands in the way", () => {
  const seen: Look = { system: "Linux", machine: "x86_64", glibc: "2.39", freeMegabytes: 9_000, ready: false };
  const linux = { version: "1.0.0", target: "linux-x64", sha256: "", file: "" };
  it("is said before anything is copied", () => {
    expect(obstacle(seen, linux, "Ubuntu")).toBeNull();
    expect(obstacle({ ...seen, glibc: "2.31" }, linux, "Ubuntu-20.04")?.title).toBe("Ubuntu-20.04 is too old for Catervas");
    expect(obstacle({ ...seen, glibc: null }, linux, "Alpine")?.title).toContain("too old");
    expect(obstacle({ ...seen, machine: "aarch64" }, linux, "Ubuntu")?.title).toContain("another kind of computer");
    expect(obstacle({ ...seen, freeMegabytes: 200 }, linux, "Ubuntu")?.message).toContain("200 MB");
    // Nothing is copied any more, so a full disk does not stop a Catervas that is there.
    expect(obstacle({ ...seen, freeMegabytes: 200, ready: true }, linux, "Ubuntu")).toBeNull();
  });
});
