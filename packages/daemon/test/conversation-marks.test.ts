import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NEW_JOB_CLOSING, NEW_JOB_OPENING } from "@catervas/core";
import { startDaemon, type AgentView, type GitHubAccount, type SessionView, type SignInAttempt } from "../src/index.js";
import { afterCommand, pullRequestIn, readCommand } from "../src/remote.js";
import { FakeGitHub } from "./fakes.js";
import { Client, sleep, tempHome } from "./helpers.js";

let home: string;
let client: Client;
let github: FakeGitHub;
let agent: AgentView;

const call = (name: string, input?: unknown, kind: "execute" | "read" = "execute") =>
  readCommand({ name, kind, input });

describe("reading the commands an agent runs", () => {
  it("sees a push, wherever the harness puts the command", () => {
    expect(call("Terminal", { command: "git push -u origin fix-login" })?.pushes).toBe(true);
    expect(call("git -C site push origin HEAD:refs/heads/x")?.pushes).toBe(true);
    expect(call("Terminal", { command: "cd site && git add . && git commit -m x && git push" })?.pushes).toBe(true);
  });

  it("sees a push after a stash in the same command, and reads a very long command at once", () => {
    expect(call("Terminal", { command: "git stash list git push" })?.pushes).toBe(true);
    const start = performance.now();
    expect(call("Terminal", { command: "git ".repeat(100_000) })).toBeNull();
    expect(call("Terminal", { command: "git stash ".repeat(40_000) })).toBeNull();
    expect(performance.now() - start).toBeLessThan(1_000);
  });

  it("does not take other commands for a push", () => {
    expect(call("Terminal", { command: "git stash push -m later" })).toBeNull();
    expect(call("Terminal", { command: "git status" })).toBeNull();
    expect(call("Terminal", { command: "echo push" })).toBeNull();
    expect(call("Read notes about git push", { path: "notes.md" }, "read")).toBeNull();
  });

  it("sees a pull request being opened, and whether it is a draft", () => {
    expect(call("Terminal", { command: 'gh pr create --title "Fix" --body x' })).toMatchObject({ opens: true, draft: false });
    expect(call("Terminal", { command: 'gh pr create --draft --title "Fix"' })).toMatchObject({ opens: true, draft: true });
    expect(call("Terminal", { command: "gh pr ready 12" })).toMatchObject({ opens: false, changes: true });
  });

  it("finds the pull request in what the command printed", () => {
    expect(pullRequestIn({ raw: "Creating pull request\nhttps://github.com/catervas/site/pull/12\n" })).toEqual({
      url: "https://github.com/catervas/site/pull/12",
      repo: "catervas/site",
      number: 12,
    });
    expect(pullRequestIn("Everything up-to-date")).toBeNull();
  });

  it("marks nothing when a push was refused", () => {
    expect(afterCommand(null, call("git push")!, false, "rejected")).toBeNull();
  });

  it("still learns of the pull request when the branch already had one", () => {
    const command = call("Terminal", { command: "gh pr create --fill" })!;
    const printed = "a pull request for branch x already exists:\nhttps://github.com/catervas/site/pull/3";
    expect(afterCommand(null, command, false, printed)?.pullRequest).toMatchObject({ number: 3, state: "open" });
  });
});

async function signInAs(login: string): Promise<GitHubAccount> {
  const attempt = await client.call<SignInAttempt>("POST", "/api/github/sign-in");
  github.confirm(attempt.userCode, login);
  for (let tries = 0; tries < 100; tries++) {
    const now = await client.call<SignInAttempt>("GET", `/api/github/sign-in/${attempt.id}`);
    if (now.status === "done") return now.account!;
    await sleep(20);
  }
  throw new Error("The sign-in never finished.");
}

const sessions = () => client.call<SessionView[]>("GET", `/api/agents/${agent.id}/sessions`);
const one = async (id: string) => (await sessions()).find((session) => session.id === id)!;

/** Read the list until a conversation looks as expected, since GitHub is asked in the background. */
async function eventually(id: string, wanted: (session: SessionView) => boolean): Promise<SessionView> {
  for (let tries = 0; tries < 100; tries++) {
    const session = await one(id);
    if (wanted(session)) return session;
    await sleep(20);
  }
  throw new Error(`The conversation never looked as expected: ${JSON.stringify(await one(id))}`);
}

beforeAll(async () => {
  github = new FakeGitHub();
  await github.start();
  home = tempHome();
  client = new Client(
    await startDaemon({
      home,
      port: 0,
      github: { clientId: "test-client", webUrl: github.origin, apiUrl: github.origin, cloneUrl: github.origin },
    }),
  );
  agent = await client.createAgent();
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  await github.stop();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("what the list of conversations says about each one", () => {
  it("says nothing of a conversation in which nothing was asked", async () => {
    const session = await client.newSession(agent.id);
    expect(session).toMatchObject({ status: null, pushed: false, pullRequest: null });
  });

  it("goes by the start of the first message until the harness names the conversation", async () => {
    const session = await client.newSession(agent.id);
    await client.ask(agent.id, session.id, "/echo please add a feature that shows which conversation is busy");
    expect((await one(session.id)).title).toBe("/echo please add a feature that shows which conversation is busy");
  });

  it("takes the harness's own title, which says what the conversation is about", async () => {
    const session = await client.newSession(agent.id);
    await client.ask(agent.id, session.id, "titled Conversation status marks");
    expect((await one(session.id)).title).toBe("Conversation status marks");
    // A later message does not put the first message back.
    await client.ask(agent.id, session.id, "/hello");
    expect((await one(session.id)).title).toBe("Conversation status marks");
  });

  it("leaves the workspace's note out of the harness's own title", async () => {
    const session = await client.newSession(agent.id);
    await client.ask(agent.id, session.id, "titled Which sheets are here? <catervas-workspace> What is going on");
    expect((await one(session.id)).title).toBe("Which sheets are here?");
  });

  it("names a thread that New job starts after the person's words, and never after Catervas's own", async () => {
    const session = await client.newSession(agent.id);
    const words = "/echo Check the open pull requests every morning";
    await client.ask(agent.id, session.id, `${NEW_JOB_OPENING}, for what I describe below.\n- When: every day\n${NEW_JOB_CLOSING}\n\n${words}`);
    expect((await one(session.id)).title).toBe(`New job: ${words}`);
    await client.ask(agent.id, session.id, `titled ${NEW_JOB_OPENING}, for what I describe below.`);
    expect((await one(session.id)).title).toBe(`New job: ${words}`);
    await client.ask(agent.id, session.id, "titled Pull request check");
    expect((await one(session.id)).title).toBe("Pull request check");
  });

  it("shows a name kept from before without Catervas's own words", async () => {
    const session = await client.newSession(agent.id);
    const store = (client.daemon as unknown as { manager: { store: { setSessionTitle: Function } } }).manager.store;
    store.setSessionTitle(agent.id, session.id, "Which sheets are here? <catervas-workspace> What is…");
    expect((await one(session.id)).title).toBe("Which sheets are here?");
    store.setSessionTitle(agent.id, session.id, `${NEW_JOB_OPENING}, for what I desc…`);
    expect((await one(session.id)).title).toBe("New job");
  });

  it("marks a pull request that Catervas cannot ask GitHub about, so that nobody reads it as open for ever", async () => {
    const other = await client.createAgent();
    const session = await client.newSession(other.id);
    await client.ask(other.id, session.id, "shell gh pr create --fill => https://github.com/catervas/site/pull/9");
    const view = (await client.call<SessionView[]>("GET", `/api/agents/${other.id}/sessions`)).find((each) => each.id === session.id)!;
    expect(view.pullRequest).toEqual({ url: "https://github.com/catervas/site/pull/9", number: 9, state: "open", unseen: true });
  });

  it("says a conversation is done once the agent has answered", async () => {
    const session = await client.newSession(agent.id);
    await client.ask(agent.id, session.id, "/hello");
    expect((await one(session.id)).status).toBe("done");
  });

  it("says the agent is working while it answers, and only in that conversation", async () => {
    const quiet = await client.newSession(agent.id);
    await client.ask(agent.id, quiet.id, "/hello");
    const busy = await client.newSession(agent.id);
    await client.prompt(agent.id, busy.id, "stream 40");
    expect((await one(busy.id)).status).toBe("working");
    expect((await one(quiet.id)).status).toBe("done");
    await eventually(busy.id, (session) => session.status === "done");
  });

  it("says the agent is waiting when it has asked to be allowed something", async () => {
    const asking = await client.createAgent({ settings: { mode: "ask" } });
    const session = await client.newSession(asking.id);
    await client.prompt(asking.id, session.id, "tool");
    await client.waitForEvents(asking.id, (all) => all.some((stored) => stored.event.type === "permission.request"));
    const listed = await client.call<SessionView[]>("GET", `/api/agents/${asking.id}/sessions`);
    expect(listed.find((each) => each.id === session.id)?.status).toBe("waiting");
  });

  it("marks a conversation that pushed, and leaves the others unmarked", async () => {
    const other = await client.newSession(agent.id);
    await client.ask(agent.id, other.id, "shell git status => clean");
    const session = await client.newSession(agent.id);
    await client.ask(agent.id, session.id, "shell git push -u origin fix-login => branch set up");
    expect(await one(session.id)).toMatchObject({ pushed: true, pullRequest: null });
    expect((await one(other.id)).pushed).toBe(false);
  });

  it("does not mark a push that was refused", async () => {
    const session = await client.newSession(agent.id);
    await client.ask(agent.id, session.id, "shell-fails git push => rejected");
    expect((await one(session.id)).pushed).toBe(false);
  });

  it("shows a draft pull request, then an open one once it is marked ready", async () => {
    const session = await client.newSession(agent.id);
    await client.ask(agent.id, session.id, "shell gh pr create --draft --fill => https://github.com/catervas/site/pull/7");
    expect(await one(session.id)).toMatchObject({
      pushed: true,
      pullRequest: { url: "https://github.com/catervas/site/pull/7", number: 7, state: "draft" },
    });
    // Without a GitHub account Catervas cannot ask GitHub, so it goes by the commands alone.
    const account = await signInAs("catervas-bot");
    await client.call("PATCH", `/api/agents/${agent.id}`, { githubAccountId: account.id });
    github.setPull("catervas/site", 7, "open");
    await client.ask(agent.id, session.id, "shell gh pr ready 7 => marked as ready");
    await eventually(session.id, (now) => now.pullRequest?.state === "open");
  });

  it("goes by what GitHub says when a pull request was merged there", async () => {
    const session = await client.newSession(agent.id);
    github.setPull("catervas/site", 8, "open");
    await client.ask(agent.id, session.id, "shell gh pr create --fill => https://github.com/catervas/site/pull/8");
    expect((await one(session.id)).pullRequest?.state).toBe("open");
    github.setPull("catervas/site", 8, "merged");
    // What GitHub said is taken as true for a minute; the test does not wait that long.
    const store = (client.daemon as unknown as { manager: { store: { setSessionRemote: Function; getSession: Function } } }).manager.store;
    const kept = store.getSession(agent.id, session.id).remote;
    store.setSessionRemote(agent.id, session.id, { ...kept, pullRequest: { ...kept.pullRequest, checkedAt: 0 } });
    await eventually(session.id, (now) => now.pullRequest?.state === "merged");
  });

  it("names a pushed branch that has no pull request yet, until it has one", async () => {
    const session = await client.newSession(agent.id);
    const shell = (command: string, output: string) => client.ask(agent.id, session.id, `shell-late ${JSON.stringify({ command, output })}`);
    const pushed = (branch: string) => `remote: \nremote: Create a pull request for '${branch}' on GitHub by visiting:        \nremote:      https://github.com/catervas/site/pull/new/${branch}        \nremote: \n * [new branch]      ${branch} -> ${branch}`;
    await shell("git push -u origin tax/france", pushed("tax/france"));
    expect(await one(session.id)).toMatchObject({ pushed: true, pullRequest: null, branch: { name: "tax/france", url: "https://github.com/catervas/site/pull/new/tax/france" } });
    // The next push to the same branch says nothing about a pull request.
    await shell("git push", "   1a2b3c4..5d6e7f8  tax/france -> tax/france");
    expect((await one(session.id)).branch?.name).toBe("tax/france");
    await shell("gh pr create --fill", "https://github.com/catervas/site/pull/21");
    expect(await one(session.id)).toMatchObject({ pullRequest: { number: 21 } });
    expect((await one(session.id)).branch).toBeUndefined();
    // A branch that the agent deleted again waits for nothing.
    await shell("git push -u origin try", pushed("try"));
    expect((await one(session.id)).branch?.name).toBe("try");
    await shell("git push origin --delete try", "To https://github.com/catervas/site.git\n - [deleted]         try");
    expect((await one(session.id)).branch).toBeUndefined();
  });

  it("finds the pull request that somebody opened on GitHub for the pushed branch", async () => {
    const account = await signInAs("catervas-finder");
    const finder = await client.createAgent();
    await client.call("PATCH", `/api/agents/${finder.id}`, { githubAccountId: account.id });
    const session = await client.newSession(finder.id);
    const now = async () => (await client.call<SessionView[]>("GET", `/api/agents/${finder.id}/sessions`)).find((each) => each.id === session.id)!;
    await client.ask(finder.id, session.id, `shell-late ${JSON.stringify({ command: "git push -u origin menu", output: "remote: Create a pull request for 'menu' on GitHub by visiting:\nremote:      https://github.com/catervas/site/pull/new/menu" })}`);
    expect((await now()).branch?.name).toBe("menu");
    github.branchPulls.set("catervas/site:menu", { html_url: "https://github.com/catervas/site/pull/22", number: 22, state: "open", draft: false, created_at: new Date().toISOString() });
    // What GitHub said is taken as true for a minute; the test does not wait that long.
    const store = (client.daemon as unknown as { manager: { store: { setSessionRemote: Function; getSession: Function } } }).manager.store;
    const kept = store.getSession(finder.id, session.id).remote;
    store.setSessionRemote(finder.id, session.id, { ...kept, branch: { ...kept.branch, checkedAt: 0 } });
    for (let tries = 0; tries < 100 && (await now()).pullRequest === null; tries++) await sleep(20);
    expect(await now()).toMatchObject({ pullRequest: { number: 22, state: "open" } });
    expect((await now()).branch).toBeUndefined();
  });
});
