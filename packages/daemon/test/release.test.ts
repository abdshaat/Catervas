import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../../..", import.meta.url));
let place: string;

interface Release {
  id: number;
  tag_name: string;
  draft: boolean;
  target_commitish: string;
  latest?: boolean;
  body?: string;
  assets: { name: string; state: string }[];
}

/** GitHub as release.mjs sees it through `gh`: a file with releases that the stand-in program reads and changes. */
const GH = `#!/usr/bin/env node
const fs = require("fs"); const path = require("path");
const file = path.join(process.env.STAND_IN, "releases.json");
const all = JSON.parse(fs.readFileSync(file, "utf8"));
const args = process.argv.slice(2); const save = () => fs.writeFileSync(file, JSON.stringify(all));
const after = (name) => args[args.indexOf(name) + 1];
if (args[0] === "api" && !args.includes("-X")) console.log(JSON.stringify([all]));
else if (args[0] === "api" && after("-X") === "DELETE") { all.splice(all.findIndex((r) => args.some((a) => a.endsWith("/releases/" + r.id))), 1); save(); }
else if (args[0] === "api" && after("-X") === "PATCH") {
  const r = all.find((r) => args.some((a) => a.endsWith("/releases/" + r.id)));
  if (args.includes("draft=false")) r.draft = false;
  r.latest = args.includes("make_latest=true"); save();
} else if (args[1] === "create") {
  all.push({ id: Date.now() % 1e6, tag_name: args[2], draft: args.includes("--draft"), target_commitish: after("--target"), body: args.includes("--notes-file") ? fs.readFileSync(after("--notes-file"), "utf8") : "generated",
    assets: args.slice(3).filter((a) => a.endsWith(".tgz")).map((a) => ({ name: path.basename(a), state: "uploaded" })) }); save();
} else if (args[1] === "upload") {
  const r = all.find((r) => r.tag_name === args[2] && r.draft);
  for (const a of args.slice(3)) if (fs.existsSync(a)) r.assets.push({ name: path.basename(a), state: process.env.HALF === "yes" ? "starter" : "uploaded" });
  save();
} else process.exit(9);
`;

const releases = (): Release[] => JSON.parse(fs.readFileSync(path.join(place, "releases.json"), "utf8"));
const put = (list: Release[]) => fs.writeFileSync(path.join(place, "releases.json"), JSON.stringify(list));
const release = (version: string, more: Partial<Release> = {}): Release => ({ id: Number(version.replaceAll(".", "")), tag_name: `v${version}`, draft: false, target_commitish: "old", assets: [], ...more });

/** Run one step in a folder that looks like the repository at version 0.3.0. */
function step(name: string, more: Record<string, string> = {}): { code: number; out: string; set: Record<string, string> } {
  const output = path.join(place, "output");
  fs.writeFileSync(output, "");
  const env = { PATH: `${place}/bin:${process.env.PATH}`, HOME: place, STAND_IN: place, GITHUB_REPOSITORY: "abdshaat/Catervas", GITHUB_SHA: "abc123", GITHUB_RUN_ID: "77", GITHUB_OUTPUT: output, GH_TOKEN: "x", ...more };
  let code = 0;
  let out = "";
  try {
    out = execFileSync(process.execPath, [path.join(root, "scripts", "release.mjs"), name], { cwd: place, env, encoding: "utf8", stdio: "pipe" });
  } catch (error) {
    code = (error as { status: number }).status;
    out = `${(error as { stdout: string }).stdout}${(error as { stderr: string }).stderr}`;
  }
  const set = Object.fromEntries(fs.readFileSync(output, "utf8").trim().split("\n").filter(Boolean).map((line) => line.split("=", 2) as [string, string]));
  return { code, out, set };
}

beforeEach(() => {
  place = fs.mkdtempSync(path.join(os.tmpdir(), "catervas-release-"));
  fs.mkdirSync(path.join(place, "bin"));
  fs.writeFileSync(path.join(place, "bin", "gh"), GH, { mode: 0o755 });
  fs.writeFileSync(path.join(place, "package.json"), JSON.stringify({ name: "catervas", version: "0.3.0" }));
  fs.mkdirSync(path.join(place, "release"));
  fs.writeFileSync(path.join(place, "release", "catervas-0.3.0.tgz"), "package");
  fs.mkdirSync(path.join(place, "docs", "release-notes"), { recursive: true });
  fs.writeFileSync(path.join(place, "docs", "release-notes", "0.3.0.md"), "- Pages open faster.");
  put([release("0.2.0")]);
});
afterEach(() => fs.rmSync(place, { recursive: true, force: true }));

describe("a release", () => {
  it("is a draft at first, which nobody else sees, and goes out whole at the end", () => {
    const plan = step("plan");
    expect(plan.set).toEqual({ needed: "yes", version: "0.3.0", tag: "v0.3.0", rehearsal: "no" });
    expect(step("draft", { TAG: "v0.3.0" }).code).toBe(0);
    expect(releases()[1]).toMatchObject({ tag_name: "v0.3.0", draft: true, target_commitish: "abc123", body: "- Pages open faster." });

    fs.mkdirSync(path.join(place, "files"));
    fs.writeFileSync(path.join(place, "files", "Catervas-Setup-0.3.0.exe"), "app");
    expect(step("publish", { TAG: "v0.3.0", VERSION: "0.3.0", REHEARSAL: "no", DESKTOP_RELEASE: "yes" }).code).toBe(0);
    expect(releases()[1]).toMatchObject({ draft: false, latest: true });
    expect(releases()[1]!.assets.map(({ name }) => name).sort()).toEqual(["Catervas-Setup-0.3.0.exe", "SHA256SUMS.txt", "catervas-0.3.0.tgz"]);
  });

  it("is not made for a version that is published, and is made anew for one that stayed a draft", () => {
    put([release("0.3.0")]);
    expect(step("plan").set.needed).toBe("no");
    put([release("0.3.0", { draft: true, target_commitish: "before" })]);
    expect(step("plan").set.needed).toBe("yes");
    step("draft", { TAG: "v0.3.0" });
    expect(releases().map(({ target_commitish }) => target_commitish)).toEqual(["abc123"]);
  });

  it("stays hidden when a file is missing or not whole, or when it is of another commit", () => {
    step("draft", { TAG: "v0.3.0" });
    // The apps are switched on, and none came.
    expect(step("publish", { TAG: "v0.3.0", VERSION: "0.3.0", REHEARSAL: "no", DESKTOP_RELEASE: "yes" })).toMatchObject({ code: 1 });
    // Also when only the app for Windows is, which the installed apps wait for.
    expect(step("publish", { TAG: "v0.3.0", VERSION: "0.3.0", REHEARSAL: "no", DESKTOP_RELEASE: "windows" })).toMatchObject({ code: 1 });
    fs.mkdirSync(path.join(place, "files"));
    fs.writeFileSync(path.join(place, "files", "Catervas-Setup-0.3.0.exe"), "app");
    expect(step("publish", { TAG: "v0.3.0", VERSION: "0.3.0", REHEARSAL: "no", DESKTOP_RELEASE: "yes", HALF: "yes" }).out).toMatch(/not whole/);
    expect(step("publish", { TAG: "v0.3.0", VERSION: "0.3.0", REHEARSAL: "no", GITHUB_SHA: "other" }).out).toMatch(/another commit/);
    expect(releases().find(({ tag_name }) => tag_name === "v0.3.0")!.draft).toBe(true);
  });

  it("does not become the newest one when a later version is out", () => {
    put([release("0.10.0")]);
    step("draft", { TAG: "v0.3.0" });
    step("publish", { TAG: "v0.3.0", VERSION: "0.3.0", REHEARSAL: "no" });
    expect(releases()[1]).toMatchObject({ draft: false, latest: false });
  });

  it("can be rehearsed, which publishes nothing and leaves nothing", () => {
    put([release("0.3.0")]);
    const plan = step("plan", { EVENT: "workflow_dispatch", REHEARSAL: "true" });
    expect(plan.set).toEqual({ needed: "yes", version: "0.3.0", tag: "rehearsal-77", rehearsal: "yes" });
    step("draft", { TAG: "rehearsal-77" });
    expect(releases()).toHaveLength(2);
    expect(step("publish", { TAG: "rehearsal-77", VERSION: "0.3.0", REHEARSAL: "yes" }).code).toBe(0);
    expect(releases()[1]!.draft).toBe(true);
    step("clean", { TAG: "rehearsal-77", REHEARSAL: "yes" });
    expect(releases().map(({ tag_name }) => tag_name)).toEqual(["v0.3.0"]);
    // It never deletes a release of people.
    expect(step("clean", { TAG: "v0.3.0", REHEARSAL: "yes" }).code).toBe(1);
    expect(releases()).toHaveLength(1);
  });

  it("goes out only after every test and the walk through the desktop app", () => {
    const read = (name: string) => fs.readFileSync(path.join(root, ".github", "workflows", name), "utf8");
    const workflow = read("release.yml");
    expect(workflow).toMatch(/\n  publish:\n    needs: \[plan, draft, checks\]\n(?!    if:)/);
    expect(workflow).toMatch(/uses: \.\/\.github\/workflows\/ci\.yml\n    with:\n      desktop: true/);
    // The check that a merge needs waits for the desktop app too.
    expect(read("ci.yml")).toMatch(/\n  test:\n    needs: \[[^\]]*\bdesktop\b[^\]]*\]/);
  });

  it("lets a merge through only when every part of the tests passed", () => {
    const job = fs.readFileSync(path.join(root, ".github", "workflows", "ci.yml"), "utf8").split("\n  test:\n")[1]!;
    const parts = /needs: \[([^\]]+)\]/.exec(job)![1]!.split(", ");
    const names = new Map([...job.matchAll(/(\w+): \$\{\{ needs\.([\w-]+)\.result \}\}/g)].map(([, name, part]) => [part!, name!]));
    expect([...names.keys()].sort()).toEqual([...parts].sort());
    const script = job.split("run: |\n")[1]!.split("\n").map((line) => line.trim()).join("\n");
    // As GitHub runs a step.
    const passes = (failed?: string, result = "failure") => {
      const env = Object.fromEntries([...names].map(([part, name]) => [name, part === failed ? result : "success"]));
      return spawnSync("bash", ["-e", "-c", script], { env: { PATH: process.env.PATH, ...env } }).status === 0;
    };
    expect(passes()).toBe(true);
    for (const result of ["failure", "cancelled", "skipped"]) expect(parts.filter((part) => passes(part, result))).toEqual([]);
  });
});
