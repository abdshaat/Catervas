import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startDaemon, type AgentView, type GitHubAccount, type GroupView, type PullRequestChanges, type SessionView, type SignInAttempt } from "../src/index.js";
import type { Store } from "../src/store.js";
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
      url: url(1), repo: "reader/site", number: 1, title: "Tax for France", state: "open", branch: "tax", into: "main", commit: "abc", added: 12, removed: 3, fileCount: 4,
      merge: { as: "reader", method: "merge", checks: { failed: [], running: 0, passed: 0 } },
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

// The person merges from the view of the changes, after one question (owner, 29 December 2026). Catervas merges only
// what the person saw, and never more than one time.
describe("the merge of a pull request from its view", () => {
  let next = 100;
  /** An open pull request that the thread opened, with a commit of its own. */
  async function opened(over: object = {}, state: "open" | "draft" | "closed" = "open") {
    const number = next++;
    const commit = `commit-${number}`;
    const say = (more: object = {}) => github.setChanges("reader/site", number, { ...about, mergeable: true, mergeable_state: "clean", ...over, head: { ref: "tax", sha: commit }, ...more }, [file("a.js")]);
    github.setPull("reader/site", number, state);
    say();
    return { number, commit, address: url(number), say, thread: await threadThatOpened(url(number)) };
  }
  const merge = (thread: string, address: string, commit: string, into = "main") =>
    client.call<{ state: string }>("POST", `/api/agents/${agent.id}/sessions/${thread}/pull-request/merge`, { url: address, commit, into });
  const callsOf = (number: number) => github.mergeCalls.filter((call) => call.pull === `reader/site#${number}`);
  const session = async (id: string) => (await client.call<SessionView[]>("GET", `/api/agents/${agent.id}/sessions`)).find((each) => each.id === id);

  it("merges the commit that the person saw, with the workspace's account, and the thread says merged at once", async () => {
    const { number, commit, address, thread } = await opened();
    expect(await merge(thread, address, commit)).toEqual({ state: "merged" });
    expect(callsOf(number)).toEqual([{ pull: `reader/site#${number}`, sha: commit, method: "merge", login: "reader" }]);
    const changes = await changesOf(thread, address);
    expect(changes.state).toBe("merged");
    expect(changes.merge).toBeUndefined();
    expect((await session(thread))?.pullRequest?.state).toBe("merged");
  });

  it("settles the request that waited for the merge, without the wait for the next look", async () => {
    const { commit, address, thread } = await opened();
    const requests = () => (client.daemon.manager as unknown as { store: Store }).store.threadRequests(agent.id, thread);
    client.daemon.manager.threads.record(agent.id, thread, "Add the tax for France", true);
    const [request] = requests();
    client.daemon.manager.threads.linkPullRequest(agent.id, thread, request!.id, address);
    await merge(thread, address, commit);
    await expect.poll(() => requests()[0]!.state, { timeout: 5_000 }).toBe("settled");
  });

  it("merges nothing when the pull request got a new commit or another target after the person read it", async () => {
    const { number, commit, address, say, thread } = await opened();
    say({ head: { ref: "tax", sha: "newer" } });
    await expect(merge(thread, address, commit)).rejects.toMatchObject({ status: 409, message: "The pull request changed after you opened it. Read the new changes, and then merge." });
    say({ base: { ref: "release" } });
    await expect(merge(thread, address, commit)).rejects.toMatchObject({ status: 409, message: expect.stringContaining("changed after you opened it") });
    expect(callsOf(number)).toEqual([]);
    // GitHub itself refuses when the new commit came between the look and the merge.
    say();
    github.mergeAnswer = { status: 409, message: "Head branch was modified. Review and try the merge again." };
    await expect(merge(thread, address, commit)).rejects.toMatchObject({ status: 409, message: expect.stringContaining("changed after you opened it") });
  });

  it.each([
    ["a draft", "draft", {}, "It is a draft. Ask the agent to mark it as ready."],
    ["conflicts", "open", { mergeable: false, mergeable_state: "dirty" }, "It has conflicts with main. Ask the agent to resolve them."],
    ["a rule of the repository", "open", { mergeable_state: "blocked" }, "The rules of the repository do not allow the merge yet. A check or a review is possibly missing."],
    ["an old branch", "open", { mergeable_state: "behind" }, "Its branch does not have the newest changes of main, and the repository needs them. Ask the agent to update the branch."],
  ] as const)("does not offer a merge with %s, and refuses it", async (_, state, over, reason) => {
    const { number, commit, address, thread } = await opened(over, state);
    expect((await changesOf(thread, address)).merge?.blocked).toBe(reason);
    await expect(merge(thread, address, commit)).rejects.toMatchObject({ status: 409, message: reason });
    expect(callsOf(number)).toEqual([]);
  });

  it("does not offer a merge to an account that can only read, and refuses a closed one", async () => {
    const reads = await opened();
    github.repositorySettings.set("reader/site", { permissions: { pull: true, push: false } });
    const reason = "The GitHub account reader can read reader/site but cannot merge there.";
    try {
      expect((await changesOf(reads.thread, reads.address)).merge?.blocked).toBe(reason);
      await expect(merge(reads.thread, reads.address, reads.commit)).rejects.toMatchObject({ status: 409, message: reason });
    } finally {
      github.repositorySettings.clear();
    }
    const closed = await opened({}, "closed");
    expect((await changesOf(closed.thread, closed.address)).merge).toBeUndefined();
    await expect(merge(closed.thread, closed.address, closed.commit)).rejects.toMatchObject({ status: 409, message: "The pull request is closed. Reopen it on GitHub to merge it." });
    expect([...callsOf(reads.number), ...callsOf(closed.number)]).toEqual([]);
  });

  it("uses a way to merge that the repository allows", async () => {
    const { number, commit, address, thread } = await opened();
    github.repositorySettings.set("reader/site", { allow_merge_commit: false, allow_squash_merge: true });
    try {
      expect((await changesOf(thread, address)).merge?.method).toBe("squash");
      await merge(thread, address, commit);
    } finally {
      github.repositorySettings.clear();
    }
    expect(callsOf(number)).toMatchObject([{ method: "squash" }]);
  });

  it("says which checks failed, how many run and how many passed, and when it cannot read them", async () => {
    const { commit, address, thread } = await opened({ mergeable_state: "unstable" });
    const run = (name: string, conclusion: string | null) => ({ name, status: conclusion === null ? "in_progress" : "completed", conclusion });
    github.setChecks(commit, [run("test", "failure"), run("build", "success"), run("docs", "skipped"), run("lint", null)], [{ context: "deploy", state: "error" }, { context: "preview", state: "pending" }]);
    expect((await changesOf(thread, address)).merge).toEqual({ as: "reader", method: "merge", checks: { failed: ["test", "deploy"], running: 2, passed: 2 } });
    github.setChecks(commit, null);
    expect((await changesOf(thread, address)).merge?.checks).toBeNull();
    // GitHub says that a check did not pass, but shows none.
    github.setChecks(commit, []);
    expect((await changesOf(thread, address)).merge?.checks).toBeNull();
  });

  it("gives GitHub's own reason when GitHub refuses", async () => {
    const { commit, address, thread } = await opened();
    github.mergeAnswer = { status: 405, message: "At least 1 approving review is required by reviewers with write access." };
    await expect(merge(thread, address, commit)).rejects.toMatchObject({ status: 409, message: "GitHub did not merge it: At least 1 approving review is required by reviewers with write access." });
    github.mergeAnswer = { status: 403, message: "Resource not accessible by integration" };
    await expect(merge(thread, address, commit)).rejects.toMatchObject({ status: 409, message: "The GitHub account reader has no permission to merge there. Merge it on GitHub." });
  });

  it("looks again when GitHub's answer is lost, and never merges two times", async () => {
    const lost = await opened();
    github.mergeAnswer = { status: 502, message: "Server Error", merges: true };
    expect(await merge(lost.thread, lost.address, lost.commit)).toEqual({ state: "merged" });
    // A second press, or a merge on github.com in the meantime, asks GitHub for nothing more.
    expect(await merge(lost.thread, lost.address, lost.commit)).toEqual({ state: "merged" });
    expect(callsOf(lost.number)).toHaveLength(1);

    const failed = await opened();
    github.mergeAnswer = { status: 502, message: "Server Error" };
    await expect(merge(failed.thread, failed.address, failed.commit)).rejects.toMatchObject({ status: 502, message: "GitHub had a fault, and the pull request is not merged. Try again in a moment." });

    const twice = await opened();
    github.mergeDelayMs = 100;
    try {
      expect(await Promise.all([1, 2].map(() => merge(twice.thread, twice.address, twice.commit)))).toEqual([{ state: "merged" }, { state: "merged" }]);
    } finally {
      github.mergeDelayMs = 0;
    }
    expect(callsOf(twice.number)).toHaveLength(1);
  });

  it("refuses a pull request of another thread, and a repository that the workspace may not use", async () => {
    const { number, commit, address } = await opened();
    const other = await threadThatOpened(url(4, "reader/secret"));
    await expect(merge(other, address, commit)).rejects.toMatchObject({ status: 404, message: "This thread has no such pull request." });
    await expect(merge(other, url(4, "reader/secret"), "abc")).rejects.toMatchObject({ status: 409, message: expect.stringContaining("reader/secret is not one of the repositories") });
    expect(callsOf(number)).toEqual([]);
    expect(github.mergeCalls.some((call) => call.pull.startsWith("reader/secret"))).toBe(false);
  });
});
