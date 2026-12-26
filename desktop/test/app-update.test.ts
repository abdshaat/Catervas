import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppUpdate, atRest, installerIn, isNewer, type AppUpdateOptions } from "../src/app-update.js";
import { readSettings, saveSettings } from "../src/settings.js";

const FILE = Buffer.from("the installer of the app");
const SUM = createHash("sha256").update(FILE).digest("hex");
const GITHUB = "https://github.com/abdshaat/Catervas/releases/download/";
const asset = (version: string, more: object = {}) => ({ name: `Catervas-Setup-${version}.exe`, size: FILE.length, digest: `sha256:${SUM}`, browser_download_url: `${GITHUB}v${version}/Catervas-Setup-${version}.exe`, ...more });

describe("the installer in GitHub's answer", () => {
  it("is the one of the version that was asked for, with its sum", () => {
    expect(installerIn({ assets: [{ name: "catervas-0.2.0.tgz" }, asset("0.2.0")] }, "0.2.0", GITHUB)).toEqual({ url: `${GITHUB}v0.2.0/Catervas-Setup-0.2.0.exe`, size: FILE.length, sha256: SUM });
  });

  it("is none when the release holds no app, has no sum, or names a file somewhere else", () => {
    expect(installerIn({ assets: [{ name: "catervas-0.2.0.tgz" }] }, "0.2.0", GITHUB)).toBeNull();
    expect(installerIn({ assets: [asset("0.2.0", { digest: null })] }, "0.2.0", GITHUB)).toBeNull();
    expect(installerIn({ assets: [asset("0.2.0", { browser_download_url: "https://example.com/Catervas-Setup-0.2.0.exe" })] }, "0.2.0", GITHUB)).toBeNull();
    expect(installerIn({ assets: [asset("0.3.0")] }, "0.2.0", GITHUB)).toBeNull();
    expect(installerIn("no answer", "0.2.0", GITHUB)).toBeNull();
  });
});

it("follows only a released version that is later than its own", () => {
  expect(isNewer("0.1.15", "0.1.14")).toBe(true);
  expect(isNewer("0.2.0", "0.1.14")).toBe(true);
  expect(isNewer("0.1.9", "0.1.14")).toBe(false);
  expect(isNewer("0.1.14", "0.1.14")).toBe(false);
  expect(isNewer("0.1.15-next.1", "0.1.14")).toBe(false);
  expect(isNewer("../../other", "0.1.14")).toBe(false);
});

it("restarts only while the person does not use the app", () => {
  expect(atRest({ seen: false, idleSeconds: 0, writing: false })).toBe(true);
  expect(atRest({ seen: true, idleSeconds: 5, writing: false })).toBe(false);
  expect(atRest({ seen: true, idleSeconds: 60, writing: false })).toBe(true);
  // A message that is half written would be lost.
  expect(atRest({ seen: true, idleSeconds: 600, writing: true })).toBe(false);
  expect(atRest({ seen: false, idleSeconds: 600, writing: true })).toBe(false);
});

describe("the update of the app", () => {
  let folder: string;
  let server: http.Server;
  let asked: string[];
  let body: Buffer;
  let holds: boolean;
  const updates: AppUpdate[] = [];

  beforeEach(async () => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), "catervas-app-update-"));
    asked = [];
    body = FILE;
    holds = true;
    server = http.createServer((request, response) => {
      asked.push(request.url!);
      if (request.url === "/file") return void response.end(body);
      const version = /^\/tags\/v(.+)$/.exec(request.url!)?.[1];
      response.end(JSON.stringify({ assets: version && holds ? [asset(version, { browser_download_url: `${releases()}/file` })] : [] }));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  });
  afterEach(() => {
    for (const each of updates.splice(0)) each.stop();
    server.close();
    fs.rmSync(folder, { recursive: true, force: true });
  });
  const releases = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  function follow(more: Partial<AppUpdateOptions> = {}) {
    let tried: { version: string; tries: number } | null = null;
    const installed: string[] = [];
    const update = new AppUpdate({
      current: "0.1.14",
      folder: path.join(folder, "updates"),
      releases: releases(),
      fetch,
      atRest: async () => true,
      tried: () => tried,
      install: async (file, { version, tries }) => {
        tried = { version, tries };
        installed.push(fs.readFileSync(file, "utf8"));
      },
      note: () => undefined,
      waits: { rest: 10, again: [10] },
      ...more,
    });
    updates.push(update);
    return { update, installed };
  }

  it("loads the installer of the version that Catervas has now, and starts it", async () => {
    const { update, installed } = follow();
    update.seen("0.1.14");
    update.seen(null);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(asked).toEqual([]);
    update.seen("0.1.15");
    update.seen("0.1.15");
    await vi.waitFor(() => expect(installed[0]).toBe(FILE.toString()));
    expect(asked).toEqual(["/tags/v0.1.15", "/file"]);
  });

  it("never starts a file that is not the one of the release", async () => {
    body = Buffer.from("another program, as long");
    const { update, installed } = follow();
    update.seen("0.1.15");
    await vi.waitFor(() => expect(asked.filter((each) => each === "/file").length).toBeGreaterThan(1));
    expect(installed).toEqual([]);
    expect(update.ready).toBeNull();
    // The next try gets the correct file.
    body = FILE;
    await vi.waitFor(() => expect(installed.length).toBeGreaterThan(0));
  });

  it("waits until the person rests, and starts at once when they ask for it", async () => {
    const { update, installed } = follow({ atRest: async () => false });
    update.seen("0.1.15");
    await vi.waitFor(() => expect(update.ready).toBe("0.1.15"));
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(installed).toEqual([]);
    await update.now();
    expect(installed).toEqual([FILE.toString()]);
  });

  it("gives up after two tries, and leaves the choice to the person", async () => {
    const failed = vi.fn();
    const { update, installed } = follow({ onFailed: failed });
    update.seen("0.1.15");
    await vi.waitFor(() => expect(failed).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(installed).toHaveLength(2);
    expect(update.ready).toBe("0.1.15");
  });

  it("does nothing for a release without the app", async () => {
    holds = false;
    const { update, installed } = follow();
    update.seen("0.1.15");
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(asked).toEqual(["/tags/v0.1.15"]);
    expect(installed).toEqual([]);
  });

  it("does not load a file again that is there already, and removes one that is installed", async () => {
    const files = path.join(folder, "updates");
    fs.mkdirSync(files);
    fs.writeFileSync(path.join(files, "Catervas-Setup-0.1.14.exe"), "the one that runs now");
    fs.writeFileSync(path.join(files, "Catervas-Setup-0.1.15.exe"), FILE);
    const { update, installed } = follow();
    expect(fs.readdirSync(files)).toEqual(["Catervas-Setup-0.1.15.exe"]);
    update.seen("0.1.15");
    await vi.waitFor(() => expect(installed.length).toBeGreaterThan(0));
    expect(asked).toEqual(["/tags/v0.1.15"]);
  });
});

it("remembers across the restart how often an update was tried, and whether the window was hidden", () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "catervas-app-settings-"));
  expect(readSettings(folder).update).toBeNull();
  saveSettings(folder, { ...readSettings(folder), update: { version: "0.1.15", tries: 1, hidden: true } });
  expect(readSettings(folder).update).toEqual({ version: "0.1.15", tries: 1, hidden: true });
  fs.rmSync(folder, { recursive: true, force: true });
});
