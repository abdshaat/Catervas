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
  client = new Client(
    await startDaemon({
      home,
      port: 0,
      github: { clientId: "Iv23li8L4ohtrjzwxLzk", webUrl: github.origin, apiUrl: github.origin, cloneUrl: github.origin },
    }),
  );
});

afterEach(() => {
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
    expect(await noteOf(agent)).toContain("Your project folder is empty");
    expect(filesOf(agent)).toEqual([]);
    await expect(choose(agent, "many/other")).rejects.toMatchObject({ status: 409 });

    github.gitDelayMs = 100;
    expect((await choose(agent, "many/docs")).projectRepository).toEqual({ state: "copying", fullName: "many/docs" });
    await client.waitForAgent(agent.id, (now) => now.projectRepository === undefined);
    expect(fs.readFileSync(path.join(folderOf(agent), "README.md"), "utf8")).toBe("# many/docs\n");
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
