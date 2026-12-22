import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ContextFile } from "@catervas/core";
import { startDaemon, type GitHubAccount, type GroupView, type SignInAttempt } from "../src/index.js";
import type { ContextList } from "../src/context/context-center.js";
import { compareLists, ownerOf, whyOld, type CodemapBuild, type CodemapCheckResult, type NoteBefore, type RepoTree } from "../src/context/codemap/index.js";
import { FakeGitHub } from "./fakes.js";
import { Client, sleep, tempHome } from "./helpers.js";

// The job context-codemap-check (task kcard_5fc0024c93): after a merge to the base branch of a mapped repository,
// Catervas builds the map again and marks as old only the notes that fell behind, with no model.

/** Two TypeScript packages, Python tools, and files that are in no area (docs, the top-level files). */
const SHOP: Record<string, string> = {
  "package.json": JSON.stringify({ name: "shop", private: true }),
  "pnpm-lock.yaml": "lockfileVersion: '9.0'\n",
  "README.md": "# Shop\n",
  "docs/guide.md": "How to use the shop.\n",
  "packages/api/package.json": JSON.stringify({ name: "@shop/api", main: "src/index.ts", scripts: { test: "vitest run" } }),
  "packages/api/src/index.ts": 'import { price } from "@shop/core";\nexport function serve(): number { return price(1); }\n',
  "packages/api/src/routes/orders.ts": 'import { serve } from "../index.js";\nexport const orders = () => serve();\n',
  "packages/core/package.json": JSON.stringify({ name: "@shop/core", main: "src/index.ts" }),
  "packages/core/src/index.ts": "export function price(n: number): number { return n; }\n",
  "tools/report.py": "def build():\n    return 1\n",
};

const commit = (n: number) => String(n).repeat(40).slice(0, 40);

let home: string;
let client: Client;
let github: FakeGitHub;
let space: GroupView;
let code: Record<string, string> = { ...SHOP };
let tip = 1;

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

/** A merge to main on "GitHub": the next commit, with these files changed (null removes one). */
function merge(changes: Record<string, string | null>): string {
  code = { ...code };
  for (const [path, text] of Object.entries(changes)) {
    if (text === null) delete code[path];
    else code[path] = text;
  }
  tip += 1;
  github.setCode("me/Shop", "main", commit(tip), code);
  return commit(tip);
}

const check = (group = space) => client.daemon.manager.codemapCheck.checkWorkspace(group.id);
const files = async (group = space) => (await client.call<ContextList>("GET", `/api/workspaces/${group.id}/context`)).files;
const notes = async (group = space) => (await files(group)).filter((file) => file.kind === "codemap-note");
const oldNotes = async (group = space) => (await notes(group)).filter((file) => file.old).map((file) => file.name).sort();
const noteOf = async (area: string) => (await notes()).find((file) => file.name === area)!;
/** The areas a check marked old for a reason other than an earlier mark. */
const newlyOld = (results: CodemapCheckResult[]) => results.flatMap((result) => ("old" in result ? result.old.filter((each) => each.why !== "old already") : []));

beforeAll(async () => {
  github = new FakeGitHub();
  await github.start();
  home = tempHome();
  client = new Client(
    await startDaemon({ home, port: 0, github: { clientId: "test-client", webUrl: github.origin, apiUrl: github.origin, cloneUrl: github.origin } }),
  );
  const account = await signInAs("me");
  github.setRepositories("me", [{ fullName: "me/Shop", private: true }]);
  github.setCode("me/Shop", "main", commit(1), code);
  space = await client.call<GroupView>("POST", "/api/groups", { name: "Shop" });
  await client.call("PATCH", `/api/groups/${space.id}`, { githubAccountId: account.id });
  await client.call("PUT", `/api/groups/${space.id}/repositories`, { repositories: ["me/Shop"] });
  const built = await client.call<CodemapBuild>("POST", `/api/workspaces/${space.id}/context/codemap/build`, { repository: "me/Shop" });
  expect(built.areas.map((area) => [area.area, area.folder])).toEqual([
    ["packages-api", "packages/api"],
    ["packages-core", "packages/core"],
    ["tools", "tools"],
  ]);
});

afterAll(async () => {
  await client.daemon.close();
  await github.stop();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("which note a changed path belongs to", () => {
  it("gives a path to the deepest area folder that holds it", () => {
    expect(ownerOf("packages/api/src/index.ts", ["packages/api", "packages/core", "tools"])).toBe("packages/api");
    expect(ownerOf("tools/x/y.py", ["packages/api", "tools"])).toBe("tools");
  });

  it("gives a divided folder's own area only the files directly in it", () => {
    const folders = ["packages", "packages/api"];
    expect(ownerOf("packages/README.md", folders)).toBe("packages");
    expect(ownerOf("packages/api/src/index.ts", folders)).toBe("packages/api");
    // A folder with no area under a divided folder belongs to no note, not to the divided folder's own area.
    expect(ownerOf("packages/docs/guide.md", folders)).toBeNull();
  });

  it("gives root only the files at the top, and a folder left out for lack of room no note", () => {
    expect(ownerOf("main.go", ["", "cmd"])).toBe("");
    expect(ownerOf("docs/guide.md", ["", "cmd"])).toBeNull();
    expect(ownerOf("tools/report.py", ["packages/api"], ["tools"])).toBeNull();
  });
});

describe("why a note is old", () => {
  const tree = (paths: Record<string, string>): RepoTree => new Map(Object.entries(paths));
  const note = (items: string[], structure = ""): NoteBefore => ({ area: "tools", describesCommit: commit(1), old: false, structure, items });
  const lists = (before: RepoTree | null, after: RepoTree) => (before === null ? null : compareLists(before, after, ["tools", "docs"]));

  it("marks a note that names a deleted file even when its own folder did not change", () => {
    const before = tree({ "tools/a.py": "1", "lib/old.py": "2" });
    const after = tree({ "tools/a.py": "1" });
    expect(whyOld(note(["Never import from `lib/old.py`."]), "tools", lists(before, after))).toEqual({ why: "names a deleted path", path: "lib/old.py" });
  });

  it("never counts a command between backticks as a deleted file", () => {
    const same = tree({ "tools/a.py": "1" });
    expect(whyOld(note(["Run `pnpm test` before a pull request.", "See `tools/a.py`."]), "tools", lists(same, same))).toBeNull();
  });

  it("moves no note for a change in a hidden or installed folder inside an area", () => {
    const before = tree({ "tools/a.py": "1", "tools/node_modules/x/index.js": "1", "tools/.cache/y": "1" });
    const after = tree({ "tools/a.py": "1", "tools/node_modules/x/index.js": "2", "tools/.cache/y": "2" });
    expect(whyOld(note([]), "tools", lists(before, after))).toBeNull();
    expect(whyOld(note([]), "tools", lists(before, tree({ ...Object.fromEntries(before), "tools/a.py": "2" })))).toEqual({ why: "folder changed", path: "tools/a.py" });
  });

  it("marks every note when the two commits cannot be compared, and keeps an earlier mark", () => {
    const same = tree({ "tools/a.py": "1" });
    expect(whyOld(note([]), "tools", lists(null, same))).toEqual({ why: "cannot compare" });
    expect(whyOld({ ...note([]), old: true }, "tools", lists(same, same))).toEqual({ why: "old already" });
  });
});

describe("the check after a merge", () => {
  it("does nothing while the base branch stays at the commit the map describes", async () => {
    github.codeCalls.length = 0;
    expect(await check()).toEqual([{ repository: "me/Shop", skipped: "No new commit on the base branch." }]);
    expect(github.codeCalls).toEqual(["/repos/me/Shop/commits/main"]);
  });

  it("marks no note after a merge that changes no mapped folder, and moves every note to the new commit", async () => {
    const to = merge({ "README.md": "# Shop, now with tea\n", "docs/guide.md": "How to use the shop, again.\n", ".github/workflows/test.yml": "on: push\n", "pnpm-lock.yaml": "lockfileVersion: '9.1'\n" });
    const results = await check();
    expect(results).toEqual([{ repository: "me/Shop", from: commit(1), to, old: [], gone: [] }]);
    expect(await oldNotes()).toEqual([]);
    for (const file of await notes()) expect(file.describesCommit).toBe(to);
  });

  it("marks only the note of the one folder a merge changes", async () => {
    const to = merge({ "packages/api/src/routes/refunds.ts": 'import { serve } from "../index.js";\nexport const refunds = () => serve();\n' });
    const results = await check();
    expect(results).toEqual([{ repository: "me/Shop", from: commit(2), to, old: [{ area: "packages-api", why: "folder changed", path: "packages/api/src/routes/refunds.ts" }], gone: [] }]);
    expect(await oldNotes()).toEqual(["packages-api"]);
    // The build gave the note a new structure at the new commit, and the mark stays with it.
    const api = await client.call<ContextFile>("GET", `/api/workspaces/${space.id}/context/files/${(await noteOf("packages-api")).id}`);
    expect(api.describesCommit).toBe(to);
    expect(api.structure).toContain("refunds.ts");
  });

  it("keeps an earlier mark when a later merge changes another folder", async () => {
    merge({ "tools/report.py": "def build():\n    return 2\n" });
    const results = await check();
    expect(newlyOld(results).map((each) => each.area)).toEqual(["tools"]);
    expect(await oldNotes()).toEqual(["packages-api", "tools"]);
  });

  it("marks a note that names a deleted file, though the merge changed none of its folder", async () => {
    const core = await noteOf("packages-core");
    await client.call("PUT", `/api/workspaces/${space.id}/context/files/${core.id}`, {
      version: core.version,
      items: [{ text: "Prices are explained in `docs/guide.md`. Test with `pnpm test` first." }],
    });
    merge({ "docs/guide.md": null });
    const results = await check();
    expect(newlyOld(results)).toEqual([{ area: "packages-core", why: "names a deleted path", path: "docs/guide.md" }]);
    expect(await oldNotes()).toEqual(["packages-api", "packages-core", "tools"]);
    // Cato's item stays in the note.
    const after = await client.call<ContextFile>("GET", `/api/workspaces/${space.id}/context/files/${core.id}`);
    expect(after.items!.map((item) => item.text)).toEqual(["Prices are explained in `docs/guide.md`. Test with `pnpm test` first."]);
  });

  it("marks every note when GitHub cannot give a whole file list to compare", async () => {
    // A build by the person makes every note current again.
    await client.call("POST", `/api/workspaces/${space.id}/context/codemap/build`, { repository: "me/Shop" });
    expect(await oldNotes()).toEqual([]);
    merge({ "README.md": "# Shop, cut\n" });
    github.treesCut = true;
    try {
      const results = await check();
      expect(newlyOld(results).map((each) => [each.area, each.why])).toEqual([
        ["packages-api", "cannot compare"],
        ["packages-core", "cannot compare"],
        ["tools", "cannot compare"],
      ]);
    } finally {
      github.treesCut = false;
    }
  });

  it("keeps the map as it was when GitHub fails to give a file list, so the next check still sees the merge", async () => {
    await client.call("POST", `/api/workspaces/${space.id}/context/codemap/build`, { repository: "me/Shop" });
    const from = (await notes())[0]!.describesCommit;
    const to = merge({ "tools/report.py": "def build():\n    return 3\n" });
    github.treesFail = true;
    try {
      expect(await check()).toEqual([{ repository: "me/Shop", skipped: expect.stringContaining("GitHub did not send the file list") }]);
    } finally {
      github.treesFail = false;
    }
    // Nothing was built, so every note still describes the earlier commit, and the next check marks the change.
    for (const file of await notes()) expect(file.describesCommit).toBe(from);
    const results = await check();
    expect(results).toEqual([{ repository: "me/Shop", from, to, old: [{ area: "tools", why: "folder changed", path: "tools/report.py" }], gone: [] }]);
  });

  it("follows a repository that moved to a new owner, with the lessons in its notes, and never mixes two repositories", async () => {
    const choose = (repositories: string[]) => client.call("PUT", `/api/groups/${space.id}/repositories`, { repositories });
    const mapped = async () => (await client.call<ContextList>("GET", `/api/workspaces/${space.id}/context`)).files.filter((file) => file.kind.startsWith("codemap"));
    const text = async (id: string) => client.call<ContextFile>("GET", `/api/workspaces/${space.id}/context/files/${id}`);
    await client.call("POST", `/api/workspaces/${space.id}/context/codemap/build`, { repository: "me/Shop" });
    const core = (await mapped()).find((file) => file.name === "packages-core")!;
    await client.call("PUT", `/api/workspaces/${space.id}/context/files/${core.id}`, { items: [{ kind: "trap", text: "Prices are in cents." }] });
    github.setRepositories("me", [
      { fullName: "me/Shop", private: true },
      { fullName: "catervas/Shop", private: true },
      { fullName: "catervas/other", private: true },
    ]);
    github.setCode("catervas/Shop", "main", commit(tip), code);

    // While the workspace connects both, neither is the other.
    await choose(["me/Shop", "catervas/Shop"]);
    await check();
    expect(new Set((await mapped()).map((file) => file.repository))).toEqual(new Set(["me/Shop"]));

    // The old name is gone from the workspace: the map goes to the new one, and the check goes on from its commit.
    await choose(["catervas/Shop", "catervas/other"]);
    expect(await check()).toEqual([{ repository: "catervas/Shop", skipped: "No new commit on the base branch." }]);
    const moved = await mapped();
    expect(new Set(moved.map((file) => file.repository))).toEqual(new Set(["catervas/Shop"]));
    const index = await text(moved.find((file) => file.kind === "codemap-index")!.id);
    expect(index.text).toContain("~/.catervas/context/codemap/catervas/Shop/packages-core.md");
    expect(index.text).not.toContain("me/Shop");
    expect((await text(core.id)).items!.map((item) => item.text)).toEqual(["Prices are in cents."]);
    merge({ "tools/report.py": "def build():\n    return 4\n" });
    github.setCode("catervas/Shop", "main", commit(tip), code);
    expect(await check()).toEqual([expect.objectContaining({ repository: "catervas/Shop", to: commit(tip), old: [expect.objectContaining({ area: "tools" })] })]);

    // It moves back, here with a build by the person, and a repository of another name takes nothing.
    await choose(["me/Shop"]);
    await client.call("POST", `/api/workspaces/${space.id}/context/codemap/build`, { repository: "me/Shop" });
    expect((await text(core.id)).items!.map((item) => item.text)).toEqual(["Prices are in cents."]);
    expect(new Set((await mapped()).map((file) => file.repository))).toEqual(new Set(["me/Shop"]));
    await choose(["catervas/other"]);
    await check();
    expect(new Set((await mapped()).map((file) => file.repository))).toEqual(new Set(["me/Shop"]));
    await choose(["me/Shop"]);
  });

  it("leaves alone a repository the workspace no longer connects, and one with no code map", async () => {
    await client.call("POST", `/api/workspaces/${space.id}/context/codemap/build`, { repository: "me/Shop" });
    merge({ "packages/core/src/index.ts": "export function price(n: number): number { return n * 2; }\n" });
    await client.call("PUT", `/api/groups/${space.id}/repositories`, { repositories: [] });
    github.codeCalls.length = 0;
    const results = await check();
    expect(results).toEqual([{ repository: "me/Shop", skipped: expect.stringContaining("not connected to this workspace") }]);
    expect(github.codeCalls).toEqual([]);
    expect(await oldNotes()).toEqual([]);

    const empty = await client.call<GroupView>("POST", "/api/groups", { name: "No map" });
    expect(await check(empty)).toEqual([]);
  });
});
