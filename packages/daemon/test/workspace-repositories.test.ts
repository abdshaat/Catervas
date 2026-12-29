import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { agentPaths } from "@catervas/core";
import { startDaemon, type AgentView, type GitHubAccount, type GroupView, type SignInAttempt } from "../src/index.js";
import type { WorkspaceRepositories } from "../src/manager-shared.js";
import { repositoryFromPath } from "../src/manager.js";
import { FakeGitHub } from "./fakes.js";
import { runAgentGh } from "./gh.js";
import { Client, sleep, tempHome } from "./helpers.js";

// The person chooses which of the workspace's GitHub repositories its agents work on. Each is checked with GitHub
// when it is connected, and from then on git and gh inside the agents get the sign-in only for those.

let home: string;
let client: Client;
let github: FakeGitHub;

const newGroup = (name: string) => client.call<GroupView>("POST", "/api/groups", { name });
const groupView = async (id: string) =>
  (await client.call<GroupView[]>("GET", "/api/groups")).find((each) => each.id === id)!;
const repositoriesOf = (groupId: string) => client.call<WorkspaceRepositories>("GET", `/api/groups/${groupId}/repositories`);
const connect = (groupId: string, repositories: string[] | null) =>
  client.call<WorkspaceRepositories>("PUT", `/api/groups/${groupId}/repositories`, { repositories });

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

/** A workspace acting as `login`, with one agent in it. */
async function workspaceAs(login: string): Promise<{ space: GroupView; agent: AgentView }> {
  const account = await signInAs(login);
  const space = await newGroup(`${login} work`);
  const agent = await client.createAgent({ start: true, groupId: space.id });
  await client.call("PATCH", `/api/groups/${space.id}`, { githubAccountId: account.id });
  return { space, agent };
}

/** Ask git, inside the agent's own environment, for the sign-in to one repository on "GitHub". */
async function gitSignInFor(agent: AgentView, repo: string): Promise<string> {
  const secret = await client.secretOf(agent.id);
  // Git calls back into the daemon in this same process, so it is not waited for in a blocking way.
  return new Promise((resolve, reject) => {
    const git = spawn("git", ["credential", "fill"], {
      env: {
        PATH: process.env.PATH,
        HOME: agentPaths(agent.id, home).home,
        CATERVAS_DAEMON_URL: client.daemon.url,
        CATERVAS_AGENT_ID: agent.id,
        CATERVAS_AGENT_SECRET: secret,
        GIT_TERMINAL_PROMPT: "0",
      },
    });
    let output = "";
    git.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
    git.on("error", reject);
    git.on("exit", () => resolve(output));
    git.stdin.end(`url=${github.origin}/${repo}.git\n\n`);
  });
}

/**
 * Run the agent's `gh` in a folder of its own. A stand-in for the real gh, later on the path, prints the sign-in it was
 * handed. Only git, sed and that stand-in are on the path, so that a real gh on this machine is never found.
 */
async function ghSignInIn(agent: AgentView, folder: string, args = ["pr", "create"]): Promise<string> {
  return (await runGh(agent, folder, args)).output;
}

/** Run the agent's `gh` as `ghSignInIn` does, and give what it printed and what it said went wrong. */
const runGh = (agent: AgentView, folder: string, args: string[]) => runAgentGh(client, home, agent, folder, args);

/** A git repository in the agent's project folder whose remote "origin" is `repo` on "GitHub". */
function checkoutOf(agent: AgentView, repo: string): string {
  const folder = path.join(agentPaths(agent.id, home).workspace, repo.replace("/", "-"));
  fs.mkdirSync(folder, { recursive: true });
  execFileSync("git", ["init", "--quiet"], { cwd: folder });
  execFileSync("git", ["remote", "add", "origin", `${github.origin}/${repo}.git`], { cwd: folder });
  return folder;
}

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

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  await github.stop();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("choosing a workspace's repositories", () => {
  it("lets every repository be used until the person chooses", async () => {
    const { space, agent } = await workspaceAs("open-space");
    expect(await repositoriesOf(space.id)).toMatchObject({ account: { login: "open-space" }, chosen: false, repositories: [] });
    expect((await groupView(space.id)).connectedRepositories).toBeNull();
    expect(await gitSignInFor(agent, "open-space/billing")).toContain("username=open-space");
    expect(await gitSignInFor(agent, "someone/else")).toContain("username=open-space");
  });

  it("connects the repositories GitHub accepts, and says why each other one cannot be connected", async () => {
    github.setRepositories("picky", [
      { fullName: "picky/billing", private: true },
      { fullName: "picky/Website", private: false },
      { fullName: "picky/handbook", private: false, push: false },
      { fullName: "picky/old", private: false, archived: true },
    ]);
    const { space } = await workspaceAs("picky");
    const answer = await connect(space.id, ["picky/billing", "picky/website", "picky/handbook", "picky/old", "picky/missing"]);

    expect(answer.chosen).toBe(true);
    expect(answer.repositories).toEqual([
      { fullName: "picky/billing", status: "connected", private: true },
      // GitHub's own way of writing the name is kept.
      { fullName: "picky/Website", status: "connected", private: false },
      { fullName: "picky/handbook", status: "failed", reason: "picky can read it but not change it on GitHub." },
      { fullName: "picky/old", status: "failed", reason: "It is archived on GitHub, so nothing can be pushed to it." },
      {
        fullName: "picky/missing",
        status: "failed",
        reason: "GitHub does not show it to picky. It may not exist, or picky has no access to it.",
      },
    ]);
    // Only the ones that could be connected are kept.
    expect((await groupView(space.id)).connectedRepositories).toEqual([
      "picky/billing",
      "picky/Website",
    ]);
    expect((await repositoriesOf(space.id)).repositories.map((each) => each.status)).toEqual(["connected", "connected"]);
  });

  it("does not call a repository missing when GitHub was only asked too often", async () => {
    github.setRepositories("hurried", [{ fullName: "hurried/billing", private: false }]);
    const { space } = await workspaceAs("hurried");
    github.askedTooOften = true;
    const answer = await connect(space.id, ["hurried/billing"]).finally(() => (github.askedTooOften = false));
    expect(answer.repositories).toEqual([
      { fullName: "hurried/billing", status: "failed", reason: "GitHub did not answer about it. Try again in a moment." },
    ]);
  });

  it("hands git the sign-in only for a connected repository", async () => {
    const { space, agent } = await workspaceAs("guarded-space");
    await connect(space.id, ["guarded-space/billing"]);

    expect(await gitSignInFor(agent, "guarded-space/billing")).toContain("username=guarded-space");
    // GitHub does not mind the capitals in a name, and neither does Catervas.
    expect(await gitSignInFor(agent, "Guarded-Space/Billing")).toContain("username=guarded-space");
    expect(await gitSignInFor(agent, "guarded-space/docs")).not.toContain("password=");

    // A request that names no repository is refused too, with the reason.
    const secret = await client.secretOf(agent.id);
    const response = await fetch(
      `${client.daemon.url}/agent/${agent.id}/git-credential?host=${new URL(github.origin).host}`,
      { headers: { authorization: `Bearer ${secret}` } },
    );
    expect(response.status).toBe(403);
    const other = await fetch(
      `${client.daemon.url}/agent/${agent.id}/git-credential?host=${new URL(github.origin).host}&path=guarded-space/docs.git`,
      { headers: { authorization: `Bearer ${secret}` } },
    );
    expect(other.status).toBe(403);
    expect((await other.json()).error).toContain("guarded-space/docs is not one of the repositories connected to this workspace");

    // With no repository chosen, none gets a sign-in; letting all be used again gives it back.
    await connect(space.id, []);
    expect(await gitSignInFor(agent, "guarded-space/billing")).not.toContain("password=");
    await connect(space.id, null);
    expect(await gitSignInFor(agent, "guarded-space/docs")).toContain("username=guarded-space");
  });

  it("writes again the git setup of an agent set up by an older Catervas, once repositories are chosen", async () => {
    const { space, agent } = await workspaceAs("older-space");
    // An older Catervas wrote the setup without asking git to say which repository it is for.
    const config = path.join(agentPaths(agent.id, home).home, ".gitconfig");
    fs.writeFileSync(config, fs.readFileSync(config, "utf8").replace("\tuseHttpPath = true\n", ""));
    expect(fs.readFileSync(config, "utf8")).not.toContain("useHttpPath");
    await connect(space.id, ["older-space/billing"]);
    expect(fs.readFileSync(config, "utf8")).toContain("useHttpPath = true");
    expect(await gitSignInFor(agent, "older-space/billing")).toContain("username=older-space");
  });

  it("signs in gh only inside a connected repository", async () => {
    const { space, agent } = await workspaceAs("gh-space");
    await connect(space.id, ["gh-space/billing"]);

    expect(await ghSignInIn(agent, checkoutOf(agent, "gh-space/billing"))).toBe("token=gho_gh-space");
    expect(await ghSignInIn(agent, checkoutOf(agent, "gh-space/docs"))).toBe("");
    expect(await ghSignInIn(agent, agentPaths(agent.id, home).workspace)).toBe("");
  });

  it("signs in gh for the repository named in the command, inside a checkout or not", async () => {
    const { space, agent } = await workspaceAs("gh-named");
    await connect(space.id, ["gh-named/billing"]);
    const project = agentPaths(agent.id, home).workspace;
    // An agent's first move is often to clone with gh, in its project folder, which is no checkout.
    expect(await ghSignInIn(agent, project, ["repo", "clone", "gh-named/billing"])).toBe("token=gho_gh-named");
    expect(await ghSignInIn(agent, project, ["repo", "clone", "gh-named/docs"])).toBe("");
    expect(await ghSignInIn(agent, project, ["issue", "list", "-R", "gh-named/billing"])).toBe("token=gho_gh-named");
    expect(await ghSignInIn(agent, project, ["issue", "list", "--repo=https://github.com/gh-named/billing"])).toBe("token=gho_gh-named");
    expect(await ghSignInIn(agent, project, ["pr", "list", "--repo", "github.com/gh-named/billing"])).toBe("token=gho_gh-named");
    // The repository named wins over the checkout gh runs in.
    expect(await ghSignInIn(agent, checkoutOf(agent, "gh-named/billing"), ["pr", "list", "-R", "gh-named/docs"])).toBe("");
    expect(await ghSignInIn(agent, checkoutOf(agent, "gh-named/docs"), ["pr", "list", "-R", "gh-named/billing"])).toBe("token=gho_gh-named");
    // With no repository named and no checkout, gh has no sign-in.
    expect(await ghSignInIn(agent, project, ["api", "user"])).toBe("");
  });

  it("says one thing when it refuses gh a sign-in, and never lets gh add its own 'run gh auth login'", async () => {
    const { space, agent } = await workspaceAs("gh-refused");
    await connect(space.id, ["gh-refused/billing"]);
    const project = agentPaths(agent.id, home).workspace;
    expect(await runGh(agent, project, ["repo", "clone", "gh-refused/docs"])).toEqual({
      output: "",
      errors: "Catervas: gh-refused/docs is not one of the repositories connected to this workspace. Ask the person to connect it in Catervas.",
      code: 1,
    });
    // With no repository in the command, the answer says how to name one.
    const nameless = await runGh(agent, project, ["pr", "list"]);
    expect(nameless).toMatchObject({ output: "", code: 1 });
    expect(nameless.errors).toMatch(/^Catervas: .*connected to it: gh-refused\/billing\. .*name it with --repo\.$/);
    expect((await runGh(agent, project, ["auth", "status"])).errors).toBe(nameless.errors);
    // What needs no sign-in goes on, such as the version and the help.
    for (const args of [["--version"], ["version"], ["help", "pr"], ["pr", "create", "--help"]]) {
      expect(await runGh(agent, project, args)).toEqual({ output: "token=", errors: "", code: 0 });
    }
    // An agent that signed gh in by itself keeps that sign-in.
    fs.writeFileSync(path.join(agentPaths(agent.id, home).home, "own-gh-login"), "");
    expect(await runGh(agent, project, ["api", "user"])).toMatchObject({ output: "token=", code: 0 });
  });


  it("keeps an agent's own GitHub account free of the workspace's choice", async () => {
    // An agent with an account of its own only runs jobs here, because the workspace's agent is made after it.
    const account = await signInAs("chooser");
    const own = await signInAs("own-account");
    const space = await newGroup("chooser work");
    const agent = await client.jobsAgent({ groupId: space.id });
    await client.call("PATCH", `/api/groups/${space.id}`, { githubAccountId: account.id });
    await client.call("PATCH", `/api/agents/${agent.id}`, { githubAccountId: own.id });
    await connect(space.id, ["chooser/billing"]);
    expect(await gitSignInFor(agent, "own-account/anything")).toContain("username=own-account");
  });

  it("refuses to connect repositories before the workspace has a GitHub account", async () => {
    const space = await newGroup("no account");
    await expect(connect(space.id, ["catervas/billing"])).rejects.toMatchObject({ status: 409 });
    await expect(connect(space.id, ["not a name"])).rejects.toMatchObject({ status: 400 });
  });

  it("offers installation before the first grant and checks access after approval", async () => {
    const login = "first-install";
    github.signInThroughApp(login);
    github.installationState.set(login, "missing");
    const { space, agent } = await workspaceAs(login);
    const before = await repositoriesOf(space.id);
    const route = `/api/github/accounts/${before.account!.id}/installation`;
    const url = `${github.origin}/apps/catervas/installations/new`;
    expect(before.appSettingsUrl).toBe(url);
    expect(await client.call("GET", route)).toEqual({ installUrl: url });
    github.installationState.set(login, "error");
    await expect(client.call("GET", route)).rejects.toMatchObject({ status: 502 });
    github.installationState.set(login, "suspended");
    await expect(client.call("GET", route)).rejects.toMatchObject({ status: 409 });
    github.installationState.delete(login);
    github.setRepositories(login, [
      { fullName: "team/code", private: true },
      { fullName: "team/docs", private: false, push: false },
      { fullName: "team/old", private: false, archived: true },
    ]);
    expect(await client.call("GET", route)).toEqual({ installUrl: null });
    expect((await repositoriesOf(space.id)).repositories).toMatchObject([
      { fullName: "team/code", status: "connected" },
      { fullName: "team/docs", status: "failed" },
      { fullName: "team/old", status: "failed" },
    ]);
    await connect(space.id, ["team/code"]);
    expect(await gitSignInFor(agent, "team/code")).toContain("username=first-install");
    expect(await gitSignInFor(agent, "team/docs")).toBe("");
    expect((await repositoriesOf(space.id)).repositories.map(r => r.fullName)).toEqual(["team/code"]);
  });

  it("checks later pages and notices changes to the installation without a second sign-in", async () => {
    const login = "large-install";
    github.signInThroughApp(login);
    github.setRepositories(login, Array.from({ length: 105 }, (_, n) => ({ fullName: `team/project-${n}`, private: true })));
    const { space } = await workspaceAs(login);
    const answer = await repositoriesOf(space.id);
    expect(answer.repositories).toHaveLength(105);
    expect(answer.repositories.at(-1)?.fullName).toBe("team/project-104");
    github.setRepositories(login, []);
    expect((await repositoriesOf(space.id)).repositories).toEqual([]);
  });

  it("does not send an OAuth sign-in to the Catervas App", async () => {
    const account = await signInAs("oauth-no-install");
    expect(await client.call("GET", `/api/github/accounts/${account.id}/installation`)).toEqual({ installUrl: null });
  });

  it("says where to give Catervas's GitHub app more repositories, for a sign-in through it", async () => {
    github.signInThroughApp("app-user");
    const { space } = await workspaceAs("app-user");
    const answer = await connect(space.id, ["app-user/hidden"]);
    expect(answer.appSettingsUrl).toBe(`${github.origin}/apps/catervas/installations/new`);
    expect(answer.repositories[0]).toMatchObject({
      status: "failed",
      reason: expect.stringContaining("through Catervas's app"),
    });
    // A sign-in through an OAuth app reaches every repository, so there is nowhere to send the person.
    const { space: plain } = await workspaceAs("oauth-user");
    expect((await repositoriesOf(plain.id)).appSettingsUrl).toBeNull();
  });

  it("keeps every repository in use when the first one chosen is refused", async () => {
    github.setRepositories("first-refused", [
      { fullName: "first-refused/code", private: true },
      { fullName: "first-refused/handbook", private: false, push: false },
    ]);
    const { space, agent } = await workspaceAs("first-refused");
    const answer = await connect(space.id, ["first-refused/handbook"]);
    expect(answer).toMatchObject({ chosen: false, connected: null, repositories: [{ status: "failed" }] });
    expect((await groupView(space.id)).connectedRepositories).toBeNull();
    expect(await gitSignInFor(agent, "first-refused/code")).toContain("username=first-refused");
    // An empty choice is still the person's own: then no repository gets the sign-in.
    expect(await connect(space.id, [])).toMatchObject({ chosen: true, connected: [] });
  });

  it("says which repositories are saved, apart from the ones refused", async () => {
    const { space } = await workspaceAs("saved-names");
    expect(await repositoriesOf(space.id)).toMatchObject({ connected: null });
    expect((await connect(space.id, ["saved-names/billing", "saved-names/missing"])).connected).toEqual(["saved-names/billing"]);
    expect((await repositoriesOf(space.id)).connected).toEqual(["saved-names/billing"]);
    expect((await connect(space.id, null)).connected).toBeNull();
  });

  it("lists to choose from only what Catervas's app was given, and says which ones cannot be used", async () => {
    const login = "app-list";
    github.signInThroughApp(login);
    github.setRepositories(login, [
      { fullName: "team/hidden", private: false },
      { fullName: "team/docs", private: false, push: false },
      { fullName: "team/code", private: true },
    ]);
    github.grantedToApp.set(login, [
      { fullName: "team/code", private: true },
      { fullName: "team/docs", private: false, push: false },
      { fullName: "team/extra", private: false },
    ]);
    const account = await signInAs(login);
    expect(await client.call("GET", `/api/github/accounts/${account.id}/repositories`)).toEqual([
      { fullName: "team/docs", private: false, reason: "This account only has read access." },
      { fullName: "team/code", private: true },
      { fullName: "team/extra", private: false },
    ]);
  });

  it("says for an OAuth sign-in too which listed repositories cannot be used", async () => {
    github.setRepositories("plain-list", [
      { fullName: "plain-list/code", private: true },
      { fullName: "plain-list/read", private: false, push: false },
      { fullName: "plain-list/old", private: false, archived: true },
    ]);
    const account = await signInAs("plain-list");
    expect(await client.call("GET", `/api/github/accounts/${account.id}/repositories`)).toEqual([
      { fullName: "plain-list/code", private: true },
      { fullName: "plain-list/read", private: false, reason: "plain-list can read it but not change it on GitHub." },
      { fullName: "plain-list/old", private: false, reason: "It is archived on GitHub, so nothing can be pushed to it." },
    ]);
  });

  it("lists more than a hundred repositories to choose from", async () => {
    github.setRepositories(
      "busy",
      Array.from({ length: 130 }, (_, n) => ({ fullName: `busy/repo-${n}`, private: false })),
    );
    const account = await signInAs("busy");
    const list = await client.call<{ fullName: string }[]>("GET", `/api/github/accounts/${account.id}/repositories`);
    expect(list).toHaveLength(130);
    expect(list.at(-1)!.fullName).toBe("busy/repo-129");
  });
});

describe("reading the repository from what git gives its helper", () => {
  it("finds owner and name, with or without .git", () => {
    expect(repositoryFromPath("catervas/billing.git")).toBe("catervas/billing");
    expect(repositoryFromPath("catervas/billing")).toBe("catervas/billing");
    expect(repositoryFromPath("/catervas/billing.git/info/refs")).toBe("catervas/billing");
    expect(repositoryFromPath("catervas/my.site.git")).toBe("catervas/my.site");
    expect(repositoryFromPath("")).toBeNull();
    expect(repositoryFromPath("catervas")).toBeNull();
  });

  it("names no repository for an address that goes up, because git then asks for another one", () => {
    for (const up of ["..", "%2e%2E", ".%2e"]) expect(repositoryFromPath(`catervas/billing.git/${up}/${up}/client/secret.git`)).toBeNull();
    expect(repositoryFromPath("catervas/billing/..")).toBeNull();
    expect(repositoryFromPath("catervas/a..b.git")).toBe("catervas/a..b");
  });
});

describe("copying a repository into an agent's folder", () => {
  it("is refused for a repository the workspace did not connect", async () => {
    const { space, agent } = await workspaceAs("copier");
    await connect(space.id, ["copier/billing"]);
    await expect(
      client.call("POST", `/api/agents/${agent.id}/repositories`, { fullName: "copier/docs" }),
    ).rejects.toMatchObject({ status: 409 });
  });
});
