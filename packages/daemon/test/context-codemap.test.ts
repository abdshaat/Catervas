import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ContextFile } from "@catervas/core";
import { startDaemon, type GitHubAccount, type GroupView, type SignInAttempt } from "../src/index.js";
import type { ContextList } from "../src/context/context-center.js";
import { CLEANUP_JOB } from "../src/context/cleanup.js";
import { LEARN_JOB } from "../src/context/learn.js";
import { codemapNotePath, contextFolderFiles } from "../src/context/delivery.js";
import { STRUCTURE_MAX, buildCodemap, codemapPaths, isSource, missingPaths, untarGz, type CodemapBuild, type CodemapRepository, type ParsedFile } from "../src/context/codemap/index.js";
import { treeSitterParser } from "../src/context/codemap/tree-sitter.js";
import { FakeGitHub, tarGz } from "./fakes.js";
import { Client, sleep, tempHome } from "./helpers.js";

// "Build the code map" of a connected repository (task kcard_ba01fb968f): a parser with no model reads the repository
// at the tip of the base branch, and Catervas saves the index and the "Structure" part of one note for each area.

const LONG = `tools/${"nested/".repeat(14)}deep_module.py`;

/** A small repository in three languages: two TypeScript packages, Python tools, and files that are not code. */
const SHOP: Record<string, string> = {
  "package.json": JSON.stringify({ name: "shop", private: true }),
  "pnpm-lock.yaml": "lockfileVersion: '9.0'\n",
  "README.md": "# Shop\n",
  "docs/guide.md": "How to use the shop.\n",
  "node_modules/left-pad/index.js": "module.exports = function leftPad() {};\n",
  "packages/api/package.json": JSON.stringify({ name: "@shop/api", main: "dist/index.js", scripts: { test: "vitest run" } }),
  "packages/api/src/index.ts": 'import { price } from "@shop/core";\nexport function serve(): number { return price(1); }\nexport class Server {}\nfunction hidden() {}\n',
  "packages/api/src/routes/orders.ts": 'import { serve } from "../index.js";\nexport const orders = () => serve();\n',
  "packages/core/package.json": JSON.stringify({ name: "@shop/core", main: "src/index.ts" }),
  "packages/core/src/index.ts": "export function price(n: number): number { return n; }\nexport interface Item { name: string }\nexport type Money = number;\n",
  "tools/report.py": "import os\nfrom tools.helpers import fmt\n\ndef build():\n    return fmt()\n\nclass Report:\n    pass\n\ndef _hidden():\n    pass\n",
  "tools/helpers.py": "def fmt():\n    return 'x'\n",
  [LONG]: "def deep():\n    pass\n",
};

const COMMIT_1 = "1".repeat(40);
const COMMIT_2 = "2".repeat(40);
const COMMIT_DEVELOP = "d".repeat(40);

let home: string;
let client: Client;
let github: FakeGitHub;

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

/** The status and refusal of a call that is expected to fail. */
async function refusal(call: Promise<unknown>): Promise<{ status: number; message: string }> {
  try {
    await call;
  } catch (error) {
    return { status: (error as { status: number }).status, message: (error as Error).message };
  }
  throw new Error("The call was not refused.");
}

const build = (group: GroupView, repository: string) => client.call<CodemapBuild>("POST", `/api/workspaces/${group.id}/context/codemap/build`, { repository });
const files = async (group: GroupView) => (await client.call<ContextList>("GET", `/api/workspaces/${group.id}/context`)).files;
const read = (group: GroupView, fileId: string) => client.call<ContextFile>("GET", `/api/workspaces/${group.id}/context/files/${fileId}`);

beforeAll(async () => {
  github = new FakeGitHub();
  await github.start();
  home = tempHome();
  client = new Client(
    await startDaemon({ home, port: 0, github: { clientId: "test-client", webUrl: github.origin, apiUrl: github.origin, cloneUrl: github.origin } }),
  );
});

afterAll(async () => {
  await client.daemon.close();
  await github.stop();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("GitHub's tarball", () => {
  it("gives every file without GitHub's top folder, a long path from its pax header, and text only where asked", async () => {
    const read = await untarGz(tarGz("me-shop-1111111", { "a.ts": "export const a = 1;\n", [LONG]: "def deep(): pass\n", "logo.bin": "\0\0\0" }), {
      maxUnpacked: 1_000_000,
      maxFiles: 10,
      readText: (path) => !path.endsWith(".md"),
    });
    expect(read.map((file) => file.path)).toEqual(["a.ts", LONG, "logo.bin"]);
    expect(read[0]!.text).toBe("export const a = 1;\n");
    expect(read[2]!.text).toBeNull();
    await expect(untarGz(tarGz("x", { "a.ts": "1", "b.ts": "2" }), { maxUnpacked: 1_000_000, maxFiles: 1, readText: () => true })).rejects.toThrow(/more than 1 files/);
  });

  it("leaves out a path that cannot be written into the map: one with a backtick or a control character, or a very long one", async () => {
    const read = await untarGz(
      tarGz("x", { "ok.ts": "1", "bad`name.ts": "2", "line\nbreak.ts": "3", [`${"a/".repeat(160)}long.ts`]: "4" }),
      { maxUnpacked: 1_000_000, maxFiles: 10, readText: () => true },
    );
    expect(read.map((file) => file.path)).toEqual(["ok.ts"]);
    expect(isSource("bad`name.ts")).toBe(false);
  });
});

describe("the parser", () => {
  it("reads the main names and imports of each language with tree-sitter, and no model", async () => {
    const parser = await treeSitterParser();
    try {
      expect(await parser.parse("a.ts", SHOP["packages/api/src/index.ts"]!)).toEqual({ names: ["serve", "Server"], imports: ["@shop/core"] });
      expect(await parser.parse("r.py", SHOP["tools/report.py"]!)).toEqual({ names: ["build", "Report"], imports: ["os", "tools.helpers"] });
      expect(await parser.parse("m.go", 'package m\nimport (\n\t"fmt"\n\t"shop/core"\n)\ntype Cart struct{}\nfunc (c *Cart) Add() {}\nfunc New() *Cart { return nil }\nfunc helper() {}\n')).toEqual({
        names: ["Cart", "Cart.Add", "New"],
        imports: ["fmt", "shop/core"],
      });
      expect((await parser.parse("l.rs", "pub struct Cart;\npub fn new() -> Cart { Cart }\nfn private() {}\n"))?.names).toEqual(["Cart", "new"]);
      expect(parser.grammarOf("notes.md")).toBeNull();
      expect(await parser.parse("broken.ts", "export function (((")).not.toBeNull();
    } finally {
      parser.close?.();
    }
  });
});

describe("the map from the files", () => {
  const input = (indexBudget: number) => {
    const repoFiles = Object.entries(SHOP).map(([path, text]) => ({ path, size: text.length, text }));
    return {
      repository: "me/shop",
      branch: "main",
      commit: COMMIT_1,
      files: repoFiles,
      parsed: new Map<string, ParsedFile>([["packages/api/src/index.ts", { names: ["serve"], imports: ["@shop/core"] }]]),
      indexBudget,
      structureBudget: () => 5000,
      notePath: (area: string) => `~/notes/${area}.md`,
    };
  };

  it("divides a container of packages into an area for each, and undoes that division first when the index has no room", () => {
    const full = buildCodemap(input(4000));
    expect(full.notes.map((note) => [note.area, note.folder])).toEqual([
      ["packages-api", "packages/api"],
      ["packages-core", "packages/core"],
      ["tools", "tools"],
    ]);
    const narrow = buildCodemap(input(full.index.length - 1));
    expect(narrow.notes.map((note) => note.area)).toEqual(["packages", "tools"]);
    expect(narrow.index.length).toBeLessThan(full.index.length);
    const tiny = buildCodemap(input(narrow.index.length - 1));
    expect(tiny.notes.map((note) => note.area)).toEqual(["packages"]);
    expect(tiny.left).toEqual(["tools"]);
    expect(tiny.index).toContain("1 more folder not mapped, for lack of room.");
    expect(tiny.index.length).toBeLessThanOrEqual(narrow.index.length - 1);
  });

  it("names every other file after the main ones, by sub-folder and with no path that the check would look for, within the budget", () => {
    const names = Array.from({ length: 60 }, (_, n) => `part${String(n).padStart(2, "0")}`);
    const paths = names.map((name, n) => `app/${n % 3 === 0 ? "deep/" : ""}${name}.ts`);
    const make = (budget: number) =>
      buildCodemap({
        ...input(4000),
        files: paths.map((path) => ({ path, size: 1, text: null })),
        parsed: new Map<string, ParsedFile>(paths.map((path) => [path, { names: ["alphaFunction", "betaFunction", "gammaFunction"], imports: [] }])),
        structureBudget: () => budget,
      }).notes[0]!.structure;
    const note = make(1500);
    expect(note.length).toBeLessThanOrEqual(1500);
    for (const name of names) expect(note, name).toContain(name);
    expect(note).toContain("Other files (all .ts):");
    expect(note).toMatch(/\n- deep\/: part\d\d, /);
    expect(note.match(/^- `/gm)!.length).toBeGreaterThanOrEqual(8);
    expect(missingPaths([note], paths.map((path) => ({ path, size: 1, text: null })))).toEqual([]);
    // With less room, the main files stay and what does not fit is counted.
    const small = make(900);
    expect(small.length).toBeLessThanOrEqual(900);
    expect(small).toMatch(/And \d+ more files\.$/);
    const listed = names.filter((name) => small.includes(name)).length;
    expect(Number(/And (\d+) more/.exec(small)![1])).toBe(60 - listed);
    for (const budget of [0, 40, 120, 300, 5000]) expect(make(budget).length).toBeLessThanOrEqual(budget);
  });

  it("writes paths between backticks and commands after \"test with\", so that each path can be found and checked", () => {
    const text = "Folder `src/`.\nEntry `src/a.ts`, test with `pnpm test`.\nTest with `go test ./...`.\n- `src/b.ts`: B";
    expect(codemapPaths(text)).toEqual(["src", "src/a.ts", "src/b.ts"]);
    expect(missingPaths([text], [{ path: "src/a.ts", size: 1, text: null }])).toEqual(["src/b.ts"]);
  });
});

describe("building the code map of a connected repository", () => {
  let space: GroupView;

  beforeAll(async () => {
    const account = await signInAs("me");
    github.setRepositories("me", [
      { fullName: "me/Shop", private: true },
      { fullName: "me/other", private: true },
    ]);
    github.setCode("me/Shop", "main", COMMIT_1, SHOP);
    github.setCode("me/other", "main", "3".repeat(40), { "main.go": "package main\nfunc main() {}\n" });
    space = await client.call<GroupView>("POST", "/api/groups", { name: "Shop" });
    await client.call("PATCH", `/api/groups/${space.id}`, { githubAccountId: account.id });
  });

  it("refuses until the person chooses the workspace's repositories, and refuses one that is not chosen", async () => {
    const empty = await client.call<GroupView>("POST", "/api/groups", { name: "No GitHub" });
    expect(await refusal(build(empty, "me/Shop"))).toMatchObject({ status: 409, message: expect.stringContaining("Connect a GitHub account") });
    expect(await refusal(build(space, "me/Shop"))).toMatchObject({ status: 409, message: expect.stringContaining("Choose this workspace's repositories") });

    await client.call("PUT", `/api/groups/${space.id}/repositories`, { repositories: ["me/Shop"] });
    // GitHub's account reaches me/other, but the workspace does not connect it.
    expect(await refusal(build(space, "me/other"))).toMatchObject({ status: 403, message: expect.stringContaining("not connected to this workspace") });
    expect(github.codeCalls.filter((call) => call.includes("me/other"))).toEqual([]);
    expect((await files(space)).some((file) => file.repository === "me/other")).toBe(false);
  });

  it("maps the repository at the tip of the base branch with no model call, within the limits, with a note for each area", async () => {
    github.codeCalls.length = 0;
    // The name is matched without regard to case, and the workspace's own spelling is kept.
    const built = await build(space, "me/shop");
    expect(built).toMatchObject({ repository: "me/Shop", branch: "main", commit: COMMIT_1, left: [], old: [] });
    expect(built.areas.map((area) => area.area)).toEqual(["packages-api", "packages-core", "tools"]);
    expect(built.counts).toMatchObject({ sources: 6, parsed: 6 });
    expect(github.codeCalls).toEqual([`/repos/me/Shop/commits/main`, `/repos/me/Shop/tarball/${COMMIT_1}`]);

    // No model call: nothing but GitHub was asked, and neither job with a model was made or started.
    expect(client.daemon.manager.context.contextJob(space.id, CLEANUP_JOB)).toBeNull();
    expect(client.daemon.manager.context.contextJob(space.id, LEARN_JOB)).toBeNull();

    const list = await files(space);
    const index = list.find((file) => file.kind === "codemap-index" && file.repository === "me/Shop")!;
    expect(index.characters).toBeLessThan(4000);
    const notes = list.filter((file) => file.kind === "codemap-note" && file.repository === "me/Shop");
    expect(notes.map((note) => note.name).sort()).toEqual(["packages-api", "packages-core", "tools"]);

    const indexText = (await read(space, index.id)).text;
    const notePaths = [...indexText.matchAll(/note (~\/\S+)/g)].map((match) => match[1]);
    expect(notePaths).toEqual(notes.map((note) => `~/${codemapNotePath("me/Shop", note.name)}`).sort());
    // Each note the index names is a file the agent finds in its home folder.
    const delivered = contextFolderFiles(client.daemon.manager.context, space.id).write.map((file) => `~/${file.path}`);
    for (const path of notePaths) expect(delivered).toContain(path);

    const api = await read(space, notes.find((note) => note.name === "packages-api")!.id);
    expect(api.structure).toContain("Folder `packages/api/`: 2 source files (TypeScript 2).");
    expect(api.structure).toContain("Entry `packages/api/src/index.ts`, test with `pnpm --filter @shop/api test`.");
    expect(api.structure).toContain("Uses the areas: packages-core.");
    expect(api.structure).toContain("- `packages/api/src/index.ts`: serve, Server");
    expect(api.text.startsWith("## Structure\n\n")).toBe(true);
    const tools = await read(space, notes.find((note) => note.name === "tools")!.id);
    expect(tools.structure).toContain("- `tools/report.py`: build, Report");
    expect(tools.structure).not.toContain("_hidden");
    expect(tools.structure).toContain(LONG);
  });

  it("records the commit of the base branch in the index and each note, and names only paths that exist at it", async () => {
    const list = (await files(space)).filter((file) => file.repository === "me/Shop");
    expect(list.length).toBe(4);
    const texts: string[] = [];
    for (const file of list) {
      expect(file.describesCommit).toBe(COMMIT_1);
      expect(file.old).toBe(false);
      texts.push((await read(space, file.id)).text);
    }
    const repoFiles = Object.keys(SHOP).map((path) => ({ path, size: 0, text: null }));
    expect(texts.flatMap(codemapPaths).length).toBeGreaterThan(8);
    expect(missingPaths(texts, repoFiles)).toEqual([]);
  });

  it("keeps Cato's items in Notes when it builds again, and marks the note of a removed area as old", async () => {
    const tools = (await files(space)).find((file) => file.kind === "codemap-note" && file.name === "tools")!;
    const api = (await files(space)).find((file) => file.kind === "codemap-note" && file.name === "packages-api")!;
    const item = { text: "Run the api tests with the fake clock.", kind: "trap", date: "2026-12-14", source: "card kcard_x", evidence: "PR 1" };
    const before = await read(space, api.id);
    const saved = await client.call<ContextFile>("PUT", `/api/workspaces/${space.id}/context/files/${api.id}`, { version: before.version, structure: before.structure, items: [item] });
    expect(saved.items).toHaveLength(1);

    const changed = { ...SHOP, "packages/api/src/index.ts": 'import { price } from "@shop/core";\nexport function serve(): number { return price(2); }\nexport function stop() {}\n' };
    for (const path of Object.keys(changed)) if (path.startsWith("tools/")) delete changed[path];
    github.setCode("me/Shop", "main", COMMIT_2, changed);
    const built = await build(space, "me/Shop");
    expect(built.commit).toBe(COMMIT_2);
    expect(built.areas.map((area) => area.area)).toEqual(["packages-api", "packages-core"]);
    expect(built.old).toEqual(["tools"]);

    const after = await read(space, api.id);
    expect(after.describesCommit).toBe(COMMIT_2);
    expect(after.items).toEqual(saved.items);
    expect(after.structure).toContain("- `packages/api/src/index.ts`: serve, stop");
    expect(after.text).toContain(`## Notes\n\n- [${saved.items![0]!.id} · trap · ${saved.items![0]!.date}] Run the api tests with the fake clock.`);
    expect((await read(space, tools.id)).old).toBe(true);
    const index = (await files(space)).find((file) => file.kind === "codemap-index")!;
    expect(index.describesCommit).toBe(COMMIT_2);
    expect((await read(space, index.id)).text).not.toContain("tools");
  });

  it("reads the base branch from the project description, and lists the connected repositories with their maps", async () => {
    github.setCode("me/Shop", "develop", COMMIT_DEVELOP, SHOP);
    const project = (await files(space)).find((file) => file.kind === "project")!;
    await client.call("PUT", `/api/workspaces/${space.id}/context/files/${project.id}`, { text: "# Shop\n\nBase branch: `develop`" });
    const built = await build(space, "me/Shop");
    expect(built).toMatchObject({ branch: "develop", commit: COMMIT_DEVELOP });

    const { repositories } = await client.call<{ repositories: CodemapRepository[] }>("GET", `/api/workspaces/${space.id}/context/codemap`);
    expect(repositories).toEqual([{ repository: "me/Shop", index: expect.objectContaining({ describesCommit: COMMIT_DEVELOP }), notes: 3, oldNotes: 0 }]);

    await client.call("PUT", `/api/workspaces/${space.id}/context/files/${project.id}`, { text: "# Shop\n\nBase branch: `gone`" });
    expect(await refusal(build(space, "me/Shop"))).toMatchObject({ status: 409, message: expect.stringContaining('no branch "gone"') });
  });

  it("keeps a large area's whole note below the size at which the clean-up job starts, with Cato's items in it", async () => {
    const big: Record<string, string> = { "package.json": JSON.stringify({ name: "big" }) };
    for (let n = 0; n < 300; n++) {
      big[`lib/module_${String(n).padStart(3, "0")}.ts`] = `export function first${n}() {}\nexport function second${n}() {}\nexport class Third${n} {}\n`;
    }
    github.setRepositories("me", [
      { fullName: "me/Shop", private: true },
      { fullName: "me/other", private: true },
      { fullName: "me/big", private: true },
    ]);
    github.setCode("me/big", "main", "4".repeat(40), big);
    const project = (await files(space)).find((file) => file.kind === "project")!;
    await client.call("PUT", `/api/workspaces/${space.id}/context/files/${project.id}`, { text: "# Shop" });
    await client.call("PUT", `/api/groups/${space.id}/repositories`, { repositories: ["me/Shop", "me/big"] });

    const first = await build(space, "me/big");
    expect(first.areas.map((area) => area.area)).toEqual(["lib"]);
    const note = await read(space, first.areas[0]!.noteId);
    // Without items, the program's part stops at its own cap, so that room stays for Cato's items.
    expect(note.structure!.length).toBeLessThanOrEqual(STRUCTURE_MAX);
    expect(note.structure!.length).toBeGreaterThan(STRUCTURE_MAX - 200);
    const items = Array.from({ length: 3 }, (_, n) => ({ text: `Trap ${n}: ${"keep the order of the modules. ".repeat(24)}`, kind: "trap", date: "2026-12-14", source: "card kcard_x", evidence: "PR 2" }));
    await client.call("PUT", `/api/workspaces/${space.id}/context/files/${note.id}`, { version: note.version, structure: note.structure, items });

    const second = await build(space, "me/big");
    const after = await read(space, second.areas[0]!.noteId);
    expect(after.items).toHaveLength(3);
    expect(after.text.length).toBeLessThanOrEqual(5399);
    expect(after.structure!.length).toBeLessThan(note.structure!.length);
    expect(after.text.length).toBeGreaterThan(5000);
    expect(after.structure).toMatch(/And \d+ more files\.$/);
    expect(client.daemon.manager.context.contextJob(space.id, CLEANUP_JOB)).toBeNull();
  });

  it("gives each connected repository an equal part of the indexes' shared limit", async () => {
    await build(space, "me/Shop");
    const indexes = (await files(space)).filter((file) => file.kind === "codemap-index");
    expect(indexes.map((file) => file.repository).sort()).toEqual(["me/Shop", "me/big"]);
    for (const index of indexes) expect(index.characters).toBeLessThanOrEqual(2000);
    expect(indexes.reduce((sum, file) => sum + file.characters, 0)).toBeLessThan(4000);
    const sizes = (await client.call<ContextList>("GET", `/api/workspaces/${space.id}/context`)).sizes;
    expect(sizes.codemapIndexes.characters).toBeLessThan(4000);
    expect(sizes.alwaysLoaded.characters).toBeLessThan(10800);
  });
});

describe("the note of an area with very many files", () => {
  // One flat folder, as generated code often has.
  const map = (count: number) => {
    const files = Array.from({ length: count }, (_, at) => `generated/model_${at}.py`);
    return buildCodemap({
      repository: "catervas/shop",
      branch: "main",
      commit: "a".repeat(40),
      files: files.map((file) => ({ path: file, size: 10, text: null })),
      parsed: new Map(files.map((file, at) => [file, { names: [`alpha${at}`, `beta${at}`], imports: [] }])),
      indexBudget: 4000,
      structureBudget: () => STRUCTURE_MAX,
      notePath: (area) => `notes/${area}.md`,
    }).notes[0]!.structure;
  };

  it("is made at once, because Catervas answers nobody meanwhile", () => {
    const began = performance.now();
    const text = map(20_000);
    expect(performance.now() - began).toBeLessThan(2_000);
    expect(text.length).toBeLessThanOrEqual(STRUCTURE_MAX);
    expect(text).toMatch(/And \d+ more files\.$/);
  });

  it("still names every file where they fit", () => {
    const text = map(60);
    for (let at = 0; at < 60; at++) expect(text).toContain(`model_${at}`);
  });
});
