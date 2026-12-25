import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

/**
 * scripts/build.sh on a computer that has Node.js and Git but no tools to build with, as a new Ubuntu has them
 * (customer review, 22 December 2026). The copy of the repository here is empty, and `pnpm` is a stand-in that writes
 * down what it is asked, so that nothing is downloaded or built.
 */
const REPOSITORY = fileURLToPath(new URL("../../../", import.meta.url));
const LINUX = process.platform === "linux";

let dir: string;
let bin: string;

/** A program in the made-up computer's only folder of programs. */
function program(name: string, text = "#!/bin/sh\nexit 0\n"): void {
  fs.writeFileSync(path.join(bin, name), text, { mode: 0o755 });
}

function build(): { code: number | null; said: string; pnpm: string[] } {
  const result = spawnSync("/bin/bash", [path.join(dir, "scripts", "build.sh")], { env: { PATH: bin, HOME: dir }, encoding: "utf8", input: "" });
  const log = path.join(dir, "pnpm.log");
  return { code: result.status, said: `${result.stdout}${result.stderr}`, pnpm: fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n") : [] };
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "catervas-build-tools-"));
  bin = path.join(dir, "bin");
  fs.mkdirSync(bin);
  fs.mkdirSync(path.join(dir, "scripts"));
  for (const script of ["build.sh", "build-tools.sh"]) {
    fs.copyFileSync(path.join(REPOSITORY, "scripts", script), path.join(dir, "scripts", script));
  }
  for (const name of ["dirname", "uname", "rm", "id", "cat"]) {
    const real = ["/usr/bin", "/bin"].map((each) => path.join(each, name)).find((each) => fs.existsSync(each))!;
    fs.symlinkSync(real, path.join(bin, name));
  }
  fs.symlinkSync(process.execPath, path.join(bin, "node"));
  program("pnpm", `#!/bin/sh\necho "$1" >> "${path.join(dir, "pnpm.log")}"\n[ ! -e "${path.join(dir, "refuse")}" ]\n`);
  program("apt-get");
  program("sudo");
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe.runIf(LINUX)("the tools that Catervas is built with", () => {
  it("names the missing ones and the command that installs them, before anything is downloaded", () => {
    program("python3");
    const { code, said, pnpm } = build();
    expect(code).toBe(1);
    expect(said).toContain("make and g++");
    expect(said).toContain("sudo apt-get update && sudo apt-get install -y python3 make g++");
    expect(said).toContain("run scripts/start.sh again");
    expect(pnpm).toEqual([]);
  });

  it("uses the package tool that the computer has", () => {
    fs.rmSync(path.join(bin, "apt-get"));
    program("dnf");
    expect(build().said).toContain("sudo dnf install -y python3 make gcc-c++");
  });

  it("sends a person who may not install programs to an administrator", () => {
    fs.rmSync(path.join(bin, "sudo"));
    fs.rmSync(path.join(bin, "id"));
    program("id", "#!/bin/sh\necho 1000\n");
    const { code, said } = build();
    expect(code).toBe(1);
    expect(said).toContain("An administrator of this computer must install them");
    expect(said).toContain("  apt-get update && apt-get install -y python3 make g++");
    expect(said).not.toContain("sudo");
  });

  it("names the tools where it knows no command", () => {
    fs.rmSync(path.join(bin, "apt-get"));
    const { code, said } = build();
    expect(code).toBe(1);
    expect(said).toContain("python3, make and g++");
    expect(said).not.toContain("sudo");
  });

  it("builds when the tools are there", () => {
    for (const name of ["python3", "make", "g++"]) program(name);
    expect(build()).toMatchObject({ code: 0, pnpm: ["install", "clean", "build"] });
  });

  it("builds in a folder that still holds the libraries of a package that left Catervas", () => {
    // Git leaves the ignored node_modules behind when a release removes a package. Such a folder stopped the update to
    // 0.1.13 (25 December 2026).
    for (const name of ["python3", "make", "g++"]) program(name);
    fs.copyFileSync(path.join(REPOSITORY, "scripts", "build-key.mjs"), path.join(dir, "scripts", "build-key.mjs"));
    for (const file of ["package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", "tsconfig.json", "tsconfig.base.json", "site/package.json", "packages/core/package.json"]) {
      fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      fs.writeFileSync(path.join(dir, file), "{}");
    }
    fs.mkdirSync(path.join(dir, "node_modules"));
    fs.mkdirSync(path.join(dir, "packages", "gone", "node_modules"), { recursive: true });
    expect(build()).toMatchObject({ code: 0, pnpm: ["install", "clean", "build"] });
  });

  it("does not ask for them once Catervas is installed, unless the installation then fails", () => {
    fs.mkdirSync(path.join(dir, "node_modules"));
    expect(build()).toMatchObject({ code: 0 });
    fs.writeFileSync(path.join(dir, "refuse"), "");
    const failed = build();
    expect(failed.code).toBe(1);
    expect(failed.said).toContain("python3, make and g++");
  });

  it("says in plain words that a part could not be downloaded", () => {
    for (const each of ["python3", "make", "g++"]) program(each);
    fs.writeFileSync(path.join(dir, "refuse"), "");
    const { code, said } = build();
    expect(code).toBe(1);
    expect(said).toContain("Catervas could not install its parts.");
    expect(said).toContain("Check your internet connection, then run scripts/start.sh again.");
    expect(said).toContain("https://github.com/abdshaat/Catervas/issues");
  });

  it("says that pnpm could not be fetched, without the helper's own error", () => {
    for (const each of ["python3", "make", "g++"]) program(each);
    fs.rmSync(path.join(bin, "pnpm"));
    for (const name of ["mktemp", "chmod"]) fs.symlinkSync(["/usr/bin", "/bin"].map((each) => path.join(each, name)).find((each) => fs.existsSync(each))!, path.join(bin, name));
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ packageManager: "pnpm@10.28.0" }));
    program("corepack", "#!/bin/sh\necho 'at fetch (corepack.cjs:10009:11)' >&2\nexit 1\n");
    const { code, said } = build();
    expect(code).toBe(1);
    expect(said).toContain("Catervas could not download pnpm");
    expect(said).toContain("Check your internet connection, then run scripts/start.sh again.");
    expect(said).not.toContain("corepack.cjs");
  });
});
