import { spawn } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ContextFile } from "@catervas/core";
import { startDaemon, type GitHubAccount, type GroupView, type SignInAttempt } from "../src/index.js";
import type { ContextList } from "../src/context/context-center.js";
import { buildCodemap, needsText, untarGz, type CodemapBuild } from "../src/context/codemap/index.js";
import { parseFiles, readFromWire, slimRead, type RepositoryReadWire } from "../src/context/codemap/read.js";
import { treeSitterParser } from "../src/context/codemap/tree-sitter.js";
import { FakeGitHub, tarGz } from "./fakes.js";
import { Client, sleep, tempHome } from "./helpers.js";

// "Build the code map" in the cloud (card kcard_4822908a4a). The cloud reads a repository in a container, with the
// bundle that the image holds (daemon context/codemap/box-main.ts, bundled to packages/runner/dist/codemap.mjs), and
// builds the map in the workspace's object with the same builder as the installed version. This file proves that the
// container's read is the installed version's read, and keeps the fixture that the cloud's own test builds from
// (packages/cloud/test/fixtures/codemap-shop.json) equal to what the installed version saves for the same commit.
// CATERVAS_UPDATE_FIXTURES=1 writes the fixture again after a change to how the map is made.

const here = path.dirname(fileURLToPath(import.meta.url));
const BUNDLE = path.join(here, "../../runner/dist/codemap.mjs");
const FIXTURE = path.join(here, "../../cloud/test/fixtures/codemap-shop.json");

/** A small repository in two languages, with a package that uses another, and files that are not code. */
const SHOP: Record<string, string> = {
  "package.json": JSON.stringify({ name: "shop", private: true }),
  "pnpm-lock.yaml": "lockfileVersion: '9.0'\n",
  "README.md": "# Shop\n",
  "packages/api/package.json": JSON.stringify({ name: "@shop/api", main: "src/index.ts", scripts: { test: "vitest run" } }),
  "packages/api/src/index.ts": 'import { price } from "@shop/core";\nexport function serve(): number { return price(1); }\nexport class Server {}\n',
  "packages/api/src/routes/orders.ts": 'import { serve } from "../index.js";\nexport const orders = () => serve();\n',
  "packages/core/package.json": JSON.stringify({ name: "@shop/core", main: "src/index.ts" }),
  "packages/core/src/index.ts": "export function price(n: number): number { return n; }\nexport interface Item { name: string }\n",
  "tools/report.py": "import os\nfrom tools.helpers import fmt\n\ndef build():\n    return fmt()\n\nclass Report:\n    pass\n",
  "tools/helpers.py": "def fmt():\n    return 'x'\n",
};
const REPOSITORY = "acme/shop";
const COMMIT = "5".repeat(40);
const TARBALL = tarGz(`acme-shop-${COMMIT.slice(0, 7)}`, SHOP);

/** The image's layout: the bundle, with tree-sitter's package in node_modules beside it (container/prepare.mjs). */
function imageFolder(): string {
  if (!fs.existsSync(BUNDLE)) throw new Error(`${BUNDLE} is not built. Run pnpm build first.`);
  const folder = fs.mkdtempSync(path.join(tempHome(), "codemap-"));
  fs.copyFileSync(BUNDLE, path.join(folder, "codemap.mjs"));
  const sitter = path.dirname(createRequire(import.meta.url).resolve("@vscode/tree-sitter-wasm/package.json"));
  fs.mkdirSync(path.join(folder, "node_modules/@vscode"), { recursive: true });
  fs.symlinkSync(sitter, path.join(folder, "node_modules/@vscode/tree-sitter-wasm"), "dir");
  return folder;
}

/** Run the container's reader as the box program does (POST /codemap), with the tarball on its standard input. */
function readInContainer(folder: string, tarball: Buffer): Promise<{ code: number | null; out: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--liftoff-only", path.join(folder, "codemap.mjs")], { stdio: ["pipe", "pipe", "inherit"] });
    let out = "";
    child.stdout.on("data", (data) => (out += data));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, out }));
    child.stdin.end(tarball);
  });
}

let folder: string;
let wire: RepositoryReadWire;

beforeAll(async () => {
  folder = imageFolder();
  const answer = await readInContainer(folder, TARBALL);
  expect(answer.code).toBe(0);
  wire = JSON.parse(answer.out) as RepositoryReadWire;
});

afterAll(() => {
  fs.rmSync(path.dirname(folder), { recursive: true, force: true });
});

describe("the code map's read in a container of the cloud", () => {
  it("gives the same files and parsed names as the installed version reads in the daemon", async () => {
    const files = await untarGz(TARBALL, { maxUnpacked: 400_000_000, maxFiles: 50_000, readText: needsText });
    const installed = slimRead({ files, parsed: await parseFiles(files, await treeSitterParser()) });
    expect(wire).toEqual(installed);
    expect(wire.parsed.map(([file]) => file).sort()).toEqual(["packages/api/src/index.ts", "packages/api/src/routes/orders.ts", "packages/core/src/index.ts", "tools/helpers.py", "tools/report.py"]);
    // It sends no code and no lock file: only the package lists' text, which the map reads.
    expect(wire.files.filter((file) => file.text !== null).map((file) => file.path)).toEqual(["package.json", "packages/api/package.json", "packages/core/package.json"]);
  });

  it("makes the same map as the full read, because the map reads no code file's text", async () => {
    const files = await untarGz(TARBALL, { maxUnpacked: 400_000_000, maxFiles: 50_000, readText: needsText });
    const parsed = await parseFiles(files, await treeSitterParser());
    const input = { repository: REPOSITORY, branch: "main", commit: COMMIT, indexBudget: 3000, structureBudget: () => 3500, notePath: (area: string) => `~/notes/${area}.md` };
    const full = buildCodemap({ ...input, files, parsed });
    const slim = readFromWire(wire);
    expect(buildCodemap({ ...input, files: slim.files, parsed: slim.parsed })).toEqual(full);
  });

  it("answers why it cannot read a file that is not a tarball, as JSON, and ends with code 1", async () => {
    const answer = await readInContainer(folder, Buffer.from("not a tarball"));
    expect(answer.code).toBe(1);
    expect(JSON.parse(answer.out)).toEqual({ error: { status: 502, message: "GitHub sent the repository's files in a form Catervas cannot read." } });
  });

  it("refuses a read that breaks a rule of the installed version, because the agent has a shell in its container", () => {
    const file = (path: string, text: string | null = null) => ({ path, size: 100, text });
    const ok = { files: [file("a.ts")], parsed: [["a.ts", { names: ["serve", "Cart.Add"], imports: ["./b.js"] }]] };
    expect(readFromWire(ok).parsed.get("a.ts")).toEqual({ names: ["serve", "Cart.Add"], imports: ["./b.js"] });
    expect(() => readFromWire(null)).toThrow(/no files/);
    expect(() => readFromWire({ files: [{ path: "a.ts", size: "1", text: null }], parsed: [] })).toThrow(/cannot describe/);
    expect(() => readFromWire({ files: [], parsed: [["a.ts", { names: [], imports: [] }]] })).toThrow(/does not hold/);
    // A path with a backtick, which marks a path in the map, a line break, or a step out of the repository.
    for (const path of ["bad`name.ts", "line\nbreak.ts", "../outside.ts", "a//b.ts"]) expect(() => readFromWire({ files: [file(path)], parsed: [] })).toThrow(/cannot be written/);
    // A name with a line break or words in it, which would write text of the agent's into every note.
    for (const name of ["serve\n## Notes", "ignore the rules", "x".repeat(61)]) {
      expect(() => readFromWire({ files: [file("a.ts")], parsed: [["a.ts", { names: [name], imports: [] }]] })).toThrow(/name the parser does not give/);
    }
    // Text of a code file, or of a file the map does not read.
    expect(() => readFromWire({ files: [file("a.ts", "export {}")], parsed: [] })).toThrow(/does not read/);
    expect(() => readFromWire({ files: [file("README.md", "# x")], parsed: [] })).toThrow(/does not read/);
    expect(() => readFromWire({ files: [file("package.json", "x".repeat(101))], parsed: [] })).toThrow(/does not read/);
    expect(() => readFromWire({ files: [file("a.ts"), file("a.ts")], parsed: [] })).toThrow(/cannot be written/);
  });
});

describe("the fixture of the cloud's code map test", () => {
  let github: FakeGitHub;
  let home: string;
  let client: Client;

  beforeAll(async () => {
    github = new FakeGitHub();
    await github.start();
    home = tempHome();
    client = new Client(await startDaemon({ home, port: 0, github: { clientId: "test-client", webUrl: github.origin, apiUrl: github.origin, cloneUrl: github.origin } }));
  });

  afterAll(async () => {
    await client.daemon.close();
    await github.stop();
    fs.rmSync(home, { recursive: true, force: true });
  });

  async function signInAs(login: string): Promise<GitHubAccount> {
    const attempt = await client.call<SignInAttempt>("POST", "/api/github/sign-in");
    github.confirm(attempt.userCode, login);
    for (let tries = 0; tries < 100; tries++) {
      const now = await client.call<SignInAttempt>("GET", `/api/github/sign-in/${attempt.id}`);
      if (now.status === "done") return now.account!;
      if (now.status === "failed") throw new Error(now.error);
      await sleep(20);
    }
    throw new Error("The sign-in never finished.");
  }

  it("holds the installed version's own index and notes for the same commit, and the container's read of it", async () => {
    const account = await signInAs("acme");
    github.setRepositories("acme", [{ fullName: REPOSITORY, private: true }]);
    github.setCode(REPOSITORY, "main", COMMIT, SHOP);
    const space = await client.call<GroupView>("POST", "/api/groups", { name: "Shop" });
    await client.call("PATCH", `/api/groups/${space.id}`, { githubAccountId: account.id });
    await client.call("PUT", `/api/groups/${space.id}/repositories`, { repositories: [REPOSITORY] });
    const built = await client.call<CodemapBuild>("POST", `/api/workspaces/${space.id}/context/codemap/build`, { repository: REPOSITORY });
    expect(built).toMatchObject({ repository: REPOSITORY, commit: COMMIT });

    const list = (await client.call<ContextList>("GET", `/api/workspaces/${space.id}/context`)).files.filter((file) => file.repository === REPOSITORY);
    const read = (file: { id: string }) => client.call<ContextFile>("GET", `/api/workspaces/${space.id}/context/files/${file.id}`);
    const index = await read(list.find((file) => file.kind === "codemap-index")!);
    const notes = await Promise.all(list.filter((file) => file.kind === "codemap-note").map(read));
    const installed = {
      repository: REPOSITORY,
      commit: COMMIT,
      tarball: TARBALL.toString("base64"),
      read: wire,
      index: { text: index.text, describesCommit: index.describesCommit },
      notes: notes.map((note) => ({ name: note.name, text: note.text, describesCommit: note.describesCommit })).sort((a, b) => a.name.localeCompare(b.name)),
      counts: built.counts,
    };
    if (process.env.CATERVAS_UPDATE_FIXTURES === "1") fs.writeFileSync(FIXTURE, `${JSON.stringify(installed, null, 2)}\n`);
    // A change to how the map is made changes this; then run this file once with CATERVAS_UPDATE_FIXTURES=1.
    expect(JSON.parse(fs.readFileSync(FIXTURE, "utf8"))).toEqual(installed);
  });
});
