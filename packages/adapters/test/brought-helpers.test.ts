import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bridgeName, builtinAdapters, completeHelper, ensureBridge, helpersFolder, lockOf, npmArguments } from "../src/index.js";

/** The ready-made Catervas brings the helper programs, but for the packages that only their makers may hand out. */
let top: string;
const spec = { package: "@maker/helper", version: "1.2.3" };
let dir: string;
let archive: Buffer;

beforeEach(() => {
  top = fs.mkdtempSync(path.join(os.tmpdir(), "catervas-helpers-"));
  dir = path.join(top, bridgeName(spec));
  const root = path.join(dir, "node_modules", "@maker", "helper");
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ bin: { helper: "run.js" } }));
  fs.writeFileSync(path.join(root, "run.js"), "");
  fs.mkdirSync(path.join(top, "made", "package"), { recursive: true });
  fs.writeFileSync(path.join(top, "made", "package", "package.json"), JSON.stringify({ name: "@other/sdk" }));
  archive = execFileSync("tar", ["-czf", "-", "-C", path.join(top, "made"), "package"]);
});
afterEach(() => {
  delete process.env.CATERVAS_HELPERS;
  fs.rmSync(top, { recursive: true, force: true });
});

const lacks = (change: object = {}) =>
  fs.writeFileSync(
    path.join(dir, "missing.json"),
    JSON.stringify([{ name: "@other/sdk", resolved: "https://registry.npmjs.org/@other/sdk/-/sdk-1.0.0.tgz", integrity: `sha512-${createHash("sha512").update(archive).digest("base64")}`, ...change }]),
  );
const sdk = () => path.join(dir, "node_modules", "@other", "sdk", "package.json");

describe("the helpers of the ready-made Catervas", () => {
  it("get the package they lack from its makers, once", async () => {
    lacks();
    const asked: string[] = [];
    const get = async (address: string) => (asked.push(address), archive);
    await completeHelper(dir, get);
    await completeHelper(dir, get);
    expect(asked).toEqual(["https://registry.npmjs.org/@other/sdk/-/sdk-1.0.0.tgz"]);
    expect(JSON.parse(fs.readFileSync(sdk(), "utf8")).name).toBe("@other/sdk");
    expect(fs.readdirSync(dir).filter((name) => name.startsWith(".new-"))).toEqual([]);
  });

  it("refuse a package that is not the one Catervas was built with, or that comes from elsewhere", async () => {
    lacks();
    await expect(completeHelper(dir, async () => Buffer.from("something else"))).rejects.toThrow("not the package");
    lacks({ resolved: "https://evil.example/sdk.tgz" });
    await expect(completeHelper(dir, async () => archive)).rejects.toThrow("not npm's");
    lacks({ integrity: "sha1-abc" });
    await expect(completeHelper(dir, async () => archive)).rejects.toThrow("not the package");
    expect(fs.existsSync(sdk())).toBe(false);
  });

  it("are used where they are, without npm, and a container gets their folder", async () => {
    fs.writeFileSync(path.join(dir, "missing.json"), "[]");
    process.env.CATERVAS_HELPERS = top;
    const entry = await ensureBridge(path.join(top, "home"), spec);
    expect(entry).toBe(path.join(dir, "node_modules", "@maker", "helper", "run.js"));
    expect(helpersFolder(path.join(top, "home"), entry)).toBe(top);
    expect(helpersFolder("/data", "/data/bridges/x/run.js")).toBe("/data/bridges");
    expect(fs.existsSync(path.join(top, "home"))).toBe(false);
  });

  it("are locked at the versions that the agent programs ask for", () => {
    const helpers = new URL("../assets/helpers/", import.meta.url);
    const locked = fs.readdirSync(helpers).map((name) => Object.entries(JSON.parse(fs.readFileSync(new URL(`${name}/package.json`, helpers), "utf8")).dependencies)[0]!.join("@"));
    const wanted = builtinAdapters.flatMap((adapter) => (adapter.helper ? [`${adapter.helper.package}@${adapter.helper.version}`] : []));
    expect(locked.sort()).toEqual(wanted.sort());
  });

  it("are fetched with their lock file and run no script of their own", () => {
    for (const { helper } of builtinAdapters) {
      if (!helper) continue;
      const lock = lockOf(helper)!;
      expect(npmArguments("/data/x", helper, true)).toEqual(expect.arrayContaining(["ci", "--ignore-scripts"]));
      const { packages } = JSON.parse(fs.readFileSync(path.join(lock, "package-lock.json"), "utf8")) as { packages: Record<string, { integrity?: string; resolved?: string }> };
      for (const [place, each] of Object.entries(packages)) if (place) expect(each).toMatchObject({ integrity: expect.stringMatching(/^sha512-/), resolved: expect.stringMatching(/^https:\/\/registry\.npmjs\.org\//) });
    }
    // A helper that somebody else described has no lock file, and runs no script either.
    expect(lockOf({ package: "@maker/helper", version: "1.0.0" })).toBeNull();
    expect(npmArguments("/data/x", { package: "@maker/helper", version: "1.0.0" }, false)).toEqual(expect.arrayContaining(["install", "--ignore-scripts", "@maker/helper@1.0.0"]));
  });
});
