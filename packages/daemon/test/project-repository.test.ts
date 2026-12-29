import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { agentPaths } from "@catervas/core";
import { startDaemon, type AgentView, type GitHubAccount, type GroupView, type SignInAttempt } from "../src/index.js";
import { FakeGitHub } from "./fakes.js";
import { Client, sleep, tempHome } from "./helpers.js";

// A workspace whose person chose one repository: Catervas puts it into the empty project folder of each agent before
// the first message (user test of 28 December 2026: the agent had to copy it by itself, and "gh pr diff 1" failed).
// A folder that holds anything belongs to the person and is never touched.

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

/** Put a repository with one commit on "GitHub". */
function onGitHub(fullName: string): void {
  const work = fs.mkdtempSync(path.join(home, "work-"));
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Ada", "-c", "user.email=ada@example.com", ...args], { cwd: work, stdio: "pipe" });
  git("init", "--quiet", "--initial-branch=main");
  fs.writeFileSync(path.join(work, "README.md"), `# ${fullName}\n`);
  fs.writeFileSync(path.join(work, ".gitignore"), "node_modules\n");
  git("add", ".");
  git("commit", "--quiet", "-m", "Begin");
  const bare = path.join(home, "bare", `${fullName}.git`);
  git("clone", "--quiet", "--bare", work, bare);
  execFileSync("git", ["update-server-info"], { cwd: bare });
  github.bareRepositories.set(fullName, bare);
}

/** A workspace that works on these repositories. */
async function workspaceOn(login: string, names: string[], absent: string[] = []): Promise<GroupView> {
  const repositories = names.map((name) => `${login}/${name}`);
  github.setRepositories(login, repositories.map((fullName) => ({ fullName, private: false })));
  for (const name of names) if (!absent.includes(name)) onGitHub(`${login}/${name}`);
  const account = await signInAs(login);
  const space = await client.call<GroupView>("POST", "/api/groups", { name: `${login} work` });
  await client.call("PATCH", `/api/groups/${space.id}`, { githubAccountId: account.id });
  await client.call("PUT", `/api/groups/${space.id}/repositories`, { repositories });
  return space;
}

const agentIn = (space: GroupView) => client.createAgent({ start: true, groupId: space.id });
const folderOf = (agent: AgentView) => agentPaths(agent.id, home).workspace;
const filesOf = (agent: AgentView) => fs.readdirSync(folderOf(agent)).sort();
const stateOf = async (agent: AgentView) => (await client.agent(agent.id)).projectRepository;
const noteOf = async (agent: AgentView) => client.ask(agent.id, (await client.newSession(agent.id)).id, "workspace");
const choose = (agent: AgentView, fullName: string) => client.call<AgentView>("POST", `/api/agents/${agent.id}/project-repository`, { fullName });

beforeAll(async () => {
  github = new FakeGitHub();
  await github.start();
  home = tempHome();
  client = await bootHere();
});

const bootHere = async () =>
  new Client(
    await startDaemon({
      home,
      port: 0,
      github: { clientId: "Iv23li8L4ohtrjzwxLzk", webUrl: github.origin, apiUrl: github.origin, cloneUrl: github.origin },
    }),
  );

/** Hold every copy until the function given back is called. */
function holdCopies(): () => void {
  let release = () => {};
  github.gitHeld = new Promise((resolve) => { release = () => { github.gitHeld = null; resolve(); }; });
  return release;
}

async function copyBegan(): Promise<void> {
  for (let tries = 0; github.gitCopies === 0 && tries < 500; tries++) await sleep(20);
  expect(github.gitCopies).toBe(1);
}

/** Send a message and give the refusal, or null when the agent took it. */
const refusalOf = (agent: AgentView, sessionId: string, body: { text: string; uploads?: string[] }) =>
  client.call("POST", `/api/agents/${agent.id}/sessions/${sessionId}/prompt`, body).then(() => null, (error: Error & { status: number }) => ({ status: error.status, message: error.message }));

async function uploadTo(agent: AgentView, id: string): Promise<string> {
  const bytes = Buffer.from("day,hours\n");
  await client.call("PUT", `/api/agents/${agent.id}/uploads/${id}`, { name: "hours.csv", size: bytes.length, at: 0, data: bytes.toString("base64") });
  return id;
}

const savedFiles = (agent: AgentView) => (fs.readdirSync(folderOf(agent), { recursive: true }) as string[]).filter((name) => name.endsWith("hours.csv"));
const saidTo = async (agent: AgentView, sessionId: string) =>
  (await client.events(agent.id)).flatMap(({ sessionId: of, event }) => (of === sessionId && event.type === "message.delta" && event.role === "user" ? [event.text] : []));

afterEach(() => {
  github.gitHeld = null;
  github.gitDelayMs = 0;
  github.gitCopies = 0;
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  await github.stop();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("the repository of a workspace and an agent with an empty project folder", () => {
  it("is in the project folder of each agent before its first message arrives", async () => {
    const space = await workspaceOn("solo", ["site"]);
    for (const agent of [await agentIn(space), await agentIn(space)]) {
      expect(await stateOf(agent)).toEqual({ state: "next", fullName: "solo/site" });
      expect(await noteOf(agent)).toContain("solo/site is in your project folder");
      expect(filesOf(agent)).toEqual([".git", ".gitignore", "README.md"]);
      const git = (...args: string[]) => execFileSync("git", args, { cwd: folderOf(agent) }).toString().trim();
      expect(git("status", "--porcelain")).toBe("");
      expect(git("branch", "--show-current")).toBe("main");
      expect(git("remote", "get-url", "origin")).toBe(`${github.origin}/solo/site.git`);
      expect(await stateOf(agent)).toBeUndefined();
    }
  });

  it("never touches a folder that holds a file, a hidden one too", async () => {
    const space = await workspaceOn("keeper", ["site"]);
    for (const name of ["notes.txt", ".env"]) {
      const agent = await agentIn(space);
      fs.writeFileSync(path.join(folderOf(agent), name), "mine");
      expect(await stateOf(agent)).toBeUndefined();
      await noteOf(agent);
      expect(filesOf(agent)).toEqual([name]);
      expect(fs.readFileSync(path.join(folderOf(agent), name), "utf8")).toBe("mine");
      await expect(choose(agent, "keeper/site")).rejects.toMatchObject({ status: 409, message: expect.stringContaining("holds files") });
    }
    expect(github.gitCopies).toBe(0);
    // An empty folder of the same workspace does get it, so the two above were left alone on purpose.
    const empty = await agentIn(space);
    await noteOf(empty);
    expect(filesOf(empty)).toContain("README.md");
  });

  it("leaves the folder to a file that appears while the repository is on its way", async () => {
    const space = await workspaceOn("racer", ["site"]);
    const agent = await agentIn(space);
    github.gitDelayMs = 300;
    const answered = noteOf(agent);
    for (let tries = 0; github.gitCopies === 0 && tries < 200; tries++) await sleep(20);
    expect(github.gitCopies).toBe(1);
    fs.writeFileSync(path.join(folderOf(agent), "README.md"), "mine");
    await answered;
    expect(filesOf(agent)).toEqual(["README.md"]);
    expect(fs.readFileSync(path.join(folderOf(agent), "README.md"), "utf8")).toBe("mine");
    expect(await stateOf(agent)).toBeUndefined();
  });

  it("asks which one when the person chose several, and puts the chosen one there", async () => {
    const space = await workspaceOn("many", ["site", "docs"]);
    const agent = await agentIn(space);
    expect(await stateOf(agent)).toEqual({ state: "choose", fullNames: ["many/site", "many/docs"] });
    expect(filesOf(agent)).toEqual([]);
    await expect(choose(agent, "many/other")).rejects.toMatchObject({ status: 409 });

    github.gitDelayMs = 100;
    expect((await choose(agent, "many/docs")).projectRepository).toEqual({ state: "copying", fullName: "many/docs" });
    await client.waitForAgent(agent.id, (now) => now.projectRepository === undefined);
    expect(fs.readFileSync(path.join(folderOf(agent), "README.md"), "utf8")).toBe("# many/docs\n");
  });

  it("asks the person which one only until the agent has their first message, and tells the agent on", async () => {
    const space = await workspaceOn("seller", ["site", "docs"], ["docs"]);
    const agent = await agentIn(space);
    const asked = { state: "choose", fullNames: ["seller/site", "seller/docs"] };
    const first = await client.newSession(agent.id);
    expect(await stateOf(agent)).toEqual(asked);
    expect(await client.ask(agent.id, first.id, "workspace")).toContain("Your project folder is empty");
    expect(await stateOf(agent)).toBeUndefined();
    // Another thread, and the end of the first one, do not bring the question back. The agent still hears of it.
    expect(await noteOf(agent)).toContain("Your project folder is empty");
    for (const { id } of await client.call<{ id: string }[]>("GET", `/api/agents/${agent.id}/sessions`)) await client.call("DELETE", `/api/agents/${agent.id}/sessions/${id}`);
    expect(await stateOf(agent)).toBeUndefined();
    // Another agent of the workspace has not heard from the person yet.
    expect(await stateOf(await agentIn(space))).toEqual(asked);

    // A copy that somebody started and that failed stays on the screen with its reason.
    await choose(agent, "seller/docs");
    await client.waitForAgent(agent.id, (now) => now.projectRepository?.state === "failed");
    await noteOf(agent);
    expect(await stateOf(agent)).toEqual({ state: "failed", fullName: "seller/docs", reason: expect.stringMatching(/^GitHub does not show it/), fullNames: asked.fullNames });
  });

  it("gives one of two messages of a thread to the agent when both waited for the copy, and refuses the other whole", async () => {
    const agent = await agentIn(await workspaceOn("double", ["site"]));
    const session = await client.newSession(agent.id);
    const upload = await uploadTo(agent, "0123456789abcdef01234567");
    const release = holdCopies();
    const first = refusalOf(agent, session.id, { text: "slow" });
    await copyBegan();
    const second = refusalOf(agent, session.id, { text: "read the hours", uploads: [upload] });
    await sleep(200);
    release();
    expect(await first).toBeNull();
    expect(await second).toEqual({ status: 423, message: expect.stringContaining("still works on the last message of this thread") });
    expect(savedFiles(agent)).toEqual([]);
    expect(filesOf(agent)).toContain("README.md");
    await client.waitForEvents(agent.id, (all) => all.some(({ event }) => event.type === "turn.end"));
    expect(await saidTo(agent, session.id)).toHaveLength(1);
    // The refused message can go again, with its file.
    expect(await refusalOf(agent, session.id, { text: "read the hours", uploads: [upload] })).toBeNull();
    expect(savedFiles(agent)).toHaveLength(1);
  });

  it("ends the copy when the agent is restarted, and makes it again for the message sent after that", async () => {
    // The thread began before the workspace had a repository, so its program can pick it up after a restart.
    github.setRepositories("again", [{ fullName: "again/site", private: false }]);
    onGitHub("again/site");
    const account = await signInAs("again");
    const space = await client.call<GroupView>("POST", "/api/groups", { name: "again work" });
    const agent = await agentIn(space);
    const session = await client.newSession(agent.id);
    await client.ask(agent.id, session.id, "remember blue");
    await client.call("PATCH", `/api/groups/${space.id}`, { githubAccountId: account.id });
    await client.call("PUT", `/api/groups/${space.id}/repositories`, { repositories: ["again/site"] });

    const release = holdCopies();
    const sent = refusalOf(agent, session.id, { text: "workspace" });
    await copyBegan();
    await client.call("POST", `/api/agents/${agent.id}/restart`);
    // As every message sent while an agent starts again: the person keeps it in the box.
    expect(await sent).toEqual({ status: 409, message: "The agent is not running. Start it first." });
    expect(filesOf(agent)).toEqual([]);
    expect(await stateOf(agent)).toEqual({ state: "failed", fullName: "again/site", reason: `${agent.name} stopped before the copy was complete.` });
    release();

    expect(await client.ask(agent.id, session.id, "workspace")).toContain("again/site is in your project folder");
    expect(await client.ask(agent.id, session.id, "recall")).toContain("blue");
    expect(await stateOf(agent)).toBeUndefined();
  });

  it("lets a message that waited in a busy thread wait for the copy too, and gives it once after a restart in the middle", async () => {
    github.setRepositories("later", [{ fullName: "later/site", private: false }]);
    onGitHub("later/site");
    const account = await signInAs("later");
    const space = await client.call<GroupView>("POST", "/api/groups", { name: "later work" });
    const agent = await agentIn(space);
    const session = await client.newSession(agent.id);
    const place = `/api/agents/${agent.id}/sessions/${session.id}`;
    const waits = async () => (await client.agent(agent.id)).waitingMessages ?? [];
    const words = async () => (await saidTo(agent, session.id)).filter((text) => text.includes("recall")).length;
    const untilTold = async (count: number) => {
      for (let tries = 0; tries < 400 && ((await words()) < count || (await waits()).length > 0); tries++) await sleep(25);
      await sleep(300);
      expect(await words()).toBe(count);
      expect(await waits()).toEqual([]);
    };
    /** Keep the agent at work while a message comes, and end the work. Its message then waits for the copy. */
    const waitForCopy = async (id: string) => {
      github.gitCopies = 0;
      await client.prompt(agent.id, session.id, "tool-until-stopped");
      await client.waitForAgent(agent.id, (view) => view.activity === "busy");
      await client.call("POST", `${place}/waiting`, { id, text: "recall" });
      await client.call("PATCH", `/api/groups/${space.id}`, { githubAccountId: account.id });
      await client.call("PUT", `/api/groups/${space.id}/repositories`, { repositories: ["later/site"] });
      const release = holdCopies();
      await client.call("POST", `${place}/cancel`);
      await copyBegan();
      expect(await waits()).toMatchObject([{ id, sending: true }]);
      return release;
    };

    // The agent starts again in the middle of the copy.
    let release = await waitForCopy("waits-for-a-copy-1");
    await client.call("POST", `/api/agents/${agent.id}/restart`);
    release();
    await untilTold(1);
    expect(filesOf(agent)).toContain("README.md");

    // Catervas itself starts again in the middle of the copy.
    await client.call("PUT", `/api/groups/${space.id}/repositories`, { repositories: [] });
    for (const name of filesOf(agent)) fs.rmSync(path.join(folderOf(agent), name), { recursive: true });
    release = await waitForCopy("waits-for-a-copy-2");
    await client.daemon.close();
    release();
    client = await bootHere();
    await untilTold(2);
    expect(filesOf(agent)).toContain("README.md");
  });

  it("refuses a message in plain words when the agent stopped while the repository was on its way, and keeps its file", async () => {
    const agent = await agentIn(await workspaceOn("halt", ["site"]));
    const session = await client.newSession(agent.id);
    const upload = await uploadTo(agent, "1123456789abcdef01234567");
    const release = holdCopies();
    const sent = refusalOf(agent, session.id, { text: "read the hours", uploads: [upload] });
    await copyBegan();
    await client.call("POST", `/api/agents/${agent.id}/stop`);
    release();
    expect(await sent).toEqual({ status: 409, message: "The agent is not running. Start it first." });
    expect(savedFiles(agent)).toEqual([]);
    expect(await stateOf(agent)).toMatchObject({ state: "failed", reason: `${agent.name} stopped before the copy was complete.` });
    // A stopped agent refuses at once, and starts no copy.
    fs.rmSync(folderOf(agent), { recursive: true });
    fs.mkdirSync(folderOf(agent));
    expect(await refusalOf(agent, session.id, { text: "read the hours", uploads: [upload] })).toMatchObject({ status: 409 });
    expect(github.gitCopies).toBe(1);

    await client.call("POST", `/api/agents/${agent.id}/start`);
    const next = await client.newSession(agent.id);
    expect(await refusalOf(agent, next.id, { text: "read the hours", uploads: [upload] })).toBeNull();
    expect(savedFiles(agent)).toHaveLength(1);
  });

  it("refuses a message in plain words when its thread or its agent was deleted while the repository was on its way", async () => {
    const space = await workspaceOn("gone", ["site"]);
    const agent = await agentIn(space);
    const session = await client.newSession(agent.id);
    const release = holdCopies();
    const toThread = refusalOf(agent, session.id, { text: "hello" });
    await copyBegan();
    await client.call("DELETE", `/api/agents/${agent.id}/sessions/${session.id}`);
    release();
    expect(await toThread).toEqual({ status: 404, message: "There is no conversation with that id." });

    github.gitCopies = 0;
    const other = await agentIn(space);
    const thread = await client.newSession(other.id);
    const releaseOther = holdCopies();
    const toAgent = refusalOf(other, thread.id, { text: "hello" });
    await copyBegan();
    // The copy ends with the agent: nobody waits for GitHub.
    await client.call("DELETE", `/api/agents/${other.id}`);
    expect([404, 409]).toContain((await toAgent)?.status);
    releaseOther();
    expect(fs.existsSync(agentPaths(other.id, home).root)).toBe(false);
  });

  it("delivers the message when the copy fails, says why, and tries again when the person asks", async () => {
    const space = await workspaceOn("absent", ["site"], ["site"]);
    const agent = await agentIn(space);
    expect(await noteOf(agent)).toContain("could not put absent/site into your project folder");
    expect(filesOf(agent)).toEqual([]);
    expect(await stateOf(agent)).toMatchObject({ state: "failed", fullName: "absent/site", reason: expect.stringMatching(/^GitHub does not show it/) });

    onGitHub("absent/site");
    await choose(agent, "absent/site");
    await client.waitForAgent(agent.id, (now) => now.projectRepository === undefined);
    expect(filesOf(agent)).toContain("README.md");
  });

  it("makes one copy for two threads that begin at the same moment", async () => {
    const space = await workspaceOn("twins", ["site"]);
    const agent = await agentIn(space);
    github.gitDelayMs = 100;
    const notes = await Promise.all([noteOf(agent), noteOf(agent)]);
    for (const note of notes) expect(note).toContain("twins/site is in your project folder");
    expect(github.gitCopies).toBe(1);
  });

  it("copies nothing where the person chose no repositories", async () => {
    const account = await signInAs("open");
    const space = await client.call<GroupView>("POST", "/api/groups", { name: "open work" });
    await client.call("PATCH", `/api/groups/${space.id}`, { githubAccountId: account.id });
    const agent = await agentIn(space);
    expect(await stateOf(agent)).toBeUndefined();
    await noteOf(agent);
    expect(filesOf(agent)).toEqual([]);
  });
});
