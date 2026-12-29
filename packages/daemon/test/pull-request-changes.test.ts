import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startDaemon, type AgentView, type GitHubAccount, type GroupView, type PullRequestChanges, type SignInAttempt } from "../src/index.js";
import { FakeGitHub } from "./fakes.js";
import { Client, sleep, tempHome } from "./helpers.js";

// The person reads what a pull request of a thread changes in Catervas, before the merge (user test of 28 December
// 2026). Only the pull requests of that thread, and only of repositories that the workspace may use.

let home: string;
let client: Client;
let github: FakeGitHub;
let space: GroupView;
let agent: AgentView;

const url = (number: number, repo = "reader/site") => `https://github.com/${repo}/pull/${number}`;
const file = (filename: string, more: object = {}) => ({ filename, status: "modified", additions: 1, deletions: 1, patch: "@@ -1 +1 @@\n-old\n+new", ...more });
const about = { title: "Tax for France", additions: 12, deletions: 3, head: { ref: "tax", sha: "abc" }, base: { ref: "main" } };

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

/** A thread whose agent opened this pull request. */
async function threadThatOpened(address: string): Promise<string> {
  const { id } = await client.newSession(agent.id);
  await client.ask(agent.id, id, `shell-late ${JSON.stringify({ command: "gh pr create --fill", output: `${address}\n` })}`);
  return id;
}

const changesOf = (thread: string, address: string) =>
  client.call<PullRequestChanges>("GET", `/api/agents/${agent.id}/sessions/${thread}/pull-request?url=${encodeURIComponent(address)}`);

beforeAll(async () => {
  github = new FakeGitHub();
  await github.start();
  home = tempHome();
  client = new Client(
    await startDaemon({
      home,
      port: 0,
      github: { clientId: "Iv23li8L4ohtrjzwxLzk", webUrl: github.origin, apiUrl: github.origin, cloneUrl: github.origin },
    }),
  );
  github.setRepositories("reader", [{ fullName: "reader/site", private: true }, { fullName: "reader/secret", private: true }]);
  space = await client.call("POST", "/api/groups", { name: "reader work" });
  agent = await client.createAgent({ start: true, groupId: space.id });
  await client.call("PATCH", `/api/groups/${space.id}`, { githubAccountId: (await signInAs("reader")).id });
  await client.call("PUT", `/api/groups/${space.id}/repositories`, { repositories: ["reader/site"] });
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  await github.stop();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("what a pull request of a thread changes", () => {
  it("gives the changed files with their lines, as GitHub has them now", async () => {
    github.setPull("reader/site", 1, "open");
    github.setChanges("reader/site", 1, about, [
      file("src/tax.js"),
      file("src/france.js", { status: "added", additions: 11, deletions: 0, patch: "@@ -0,0 +1 @@\n+export const rate = 20;" }),
      file("docs/new.md", { status: "renamed", previous_filename: "docs/old.md", additions: 0, deletions: 0, patch: undefined }),
      file("logo.png", { status: "removed", additions: 0, deletions: 0, patch: undefined }),
    ]);
    const thread = await threadThatOpened(url(1));
    expect(await changesOf(thread, url(1))).toEqual({
      url: url(1), repo: "reader/site", number: 1, title: "Tax for France", state: "open", branch: "tax", into: "main", added: 12, removed: 3, fileCount: 4,
      files: [
        { path: "src/tax.js", status: "changed", added: 1, removed: 1, patch: "@@ -1 +1 @@\n-old\n+new" },
        { path: "src/france.js", status: "added", added: 11, removed: 0, patch: "@@ -0,0 +1 @@\n+export const rate = 20;" },
        { path: "docs/new.md", from: "docs/old.md", status: "renamed", added: 0, removed: 0, patch: null },
        { path: "logo.png", status: "removed", added: 0, removed: 0, patch: null },
      ],
    });
  });

  it("reads all the files of a large one, and leaves out only the lines of a file that is too long to show", async () => {
    github.setPull("reader/site", 2, "open");
    const many = Array.from({ length: 130 }, (_, at) => file(`src/part-${at}.js`));
    github.setChanges("reader/site", 2, about, [file("huge.json", { patch: `@@ -0,0 +1 @@\n+${"x".repeat(300_000)}` }), ...many]);
    const changes = await changesOf(await threadThatOpened(url(2)), url(2));
    expect(changes.files).toHaveLength(131);
    expect(changes.files[0]).toMatchObject({ path: "huge.json", patch: null });
    expect(changes.files[130]).toMatchObject({ path: "src/part-129.js", patch: expect.stringContaining("+new") });
  });

  it.each([
    [5, null, ""],
    [6, "  \n", ""],
    [7, "/tmp/pr-body.md", "/tmp/pr-body.md"],
    [8, "pr-body.md\n", "pr-body.md"],
    [10, "Adds the tax for France, see docs/tax.md", undefined],
    [11, "https://example.com/issues/4", undefined],
  ])("says that the description of PR %i is empty or only the name of a file", async (number, body, description) => {
    github.setPull("reader/site", number, "open");
    github.setChanges("reader/site", number, { ...about, body }, [file("a.js")]);
    expect((await changesOf(await threadThatOpened(url(number)), url(number))).noDescription).toBe(description);
  });

  it("refuses a pull request that the thread did not open, and a repository that the workspace may not use", async () => {
    github.setPull("reader/site", 3, "open");
    github.setChanges("reader/site", 3, about, [file("a.js")]);
    github.setPull("reader/secret", 4, "open");
    github.setChanges("reader/secret", 4, about, [file("keys.js")]);
    const thread = await threadThatOpened(url(4, "reader/secret"));
    await expect(changesOf(thread, url(3))).rejects.toMatchObject({ status: 404, message: "This thread has no such pull request." });
    await expect(changesOf(thread, url(4, "reader/secret"))).rejects.toMatchObject({ status: 409, message: expect.stringContaining("reader/secret is not one of the repositories") });
  });

  it("says in plain words that GitHub does not show it", async () => {
    const thread = await threadThatOpened(url(9));
    await expect(changesOf(thread, url(9))).rejects.toMatchObject({ status: 404, message: "GitHub does not show this pull request. It may not exist any more, or the GitHub account has no access to it." });
  });
});
