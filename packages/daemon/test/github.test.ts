import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { agentPaths } from "@catervas/core";
import {
  startDaemon,
  type AgentView,
  type GitHubAccount,
  type SignInAttempt,
} from "../src/index.js";
import { FakeGitHub } from "./fakes.js";
import { Client, sleep, tempHome } from "./helpers.js";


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

const actAs = (agentId: string, accountId: string | null) =>
  client.call<AgentView>("PATCH", `/api/agents/${agentId}`, { githubAccountId: accountId });

/** Ask git, inside the agent's own environment, which sign-in it would use. */
async function gitSignInOf(agent: AgentView): Promise<string> {
  const session = await client.newSession(agent.id);
  const secret = await client.ask(agent.id, session.id, "env CATERVAS_AGENT_SECRET");
  // Git calls back into the daemon, which lives in this same process, so git
  // must not be waited for in a way that stops this process from answering.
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
    git.stdin.end(`url=${github.origin}\n\n`);
  });
}

/**
 * Run the agent's `gh` in the agent's own environment. A stand-in for the real
 * gh, later on the path, prints the sign-in it was handed and its arguments.
 */
function agentGh(catervasHome: string, options: { withGh?: boolean } = {}) {
  const fakeDir = fs.mkdtempSync(path.join(catervasHome, "fake-gh-"));
  // Only what the agent's gh program needs is on the path, so that a real gh on this machine is not found.
  fs.symlinkSync(execFileSync("sh", ["-c", "command -v sed"]).toString().trim(), path.join(fakeDir, "sed"));
  if (options.withGh !== false) {
    fs.writeFileSync(
      path.join(fakeDir, "gh"),
      '#!/bin/sh\necho "token=$GH_TOKEN|host=$GH_HOST|enterprise=$GH_ENTERPRISE_TOKEN|args=$*"\n',
      { mode: 0o755 },
    );
  }
  return async (agent: AgentView, ...args: string[]): Promise<string> => {
    const session = await client.newSession(agent.id);
    const secret = await client.ask(agent.id, session.id, "env CATERVAS_AGENT_SECRET");
    const ownBin = path.join(agentPaths(agent.id, catervasHome).home, ".catervas", "bin");
    // gh calls back into the daemon in this same process, so it is not waited for in a blocking way.
    return new Promise((resolve, reject) => {
      const gh = spawn("gh", args, {
        env: {
          PATH: [ownBin, fakeDir].join(":"),
          HOME: agentPaths(agent.id, catervasHome).home,
          CATERVAS_DAEMON_URL: client.daemon.url,
          CATERVAS_AGENT_ID: agent.id,
          CATERVAS_AGENT_SECRET: secret,
        },
      });
      let output = "";
      gh.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
      gh.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
      gh.on("error", reject);
      gh.on("exit", () => resolve(output));
    });
  };
}

beforeAll(async () => {
  github = new FakeGitHub();
  await github.start();
  home = tempHome();
  client = new Client(
    await startDaemon({
      home,
      port: 0,
      github: {
        clientId: "test-client",
        webUrl: github.origin,
        apiUrl: github.origin,
        cloneUrl: github.origin,
      },
    }),
  );
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  await github.stop();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("signing in to GitHub", () => {
  it("shows a code, waits for it to be confirmed, and remembers the account", async () => {
    const attempt = await client.call<SignInAttempt>("POST", "/api/github/sign-in");
    expect(attempt).toMatchObject({
      userCode: "CODE-1",
      verificationUri: `${github.origin}/login/device`,
      status: "waiting",
    });
    await sleep(100);
    expect(
      (await client.call<SignInAttempt>("GET", `/api/github/sign-in/${attempt.id}`)).status,
    ).toBe("waiting");

    github.confirm("CODE-1", "catervas-bot");
    await sleep(150);
    const done = await client.call<SignInAttempt>("GET", `/api/github/sign-in/${attempt.id}`);
    expect(done.status).toBe("done");
    expect(done.account).toMatchObject({
      login: "catervas-bot",
      name: "catervas-bot the Bot",
      email: "12000+catervas-bot@users.noreply.github.com",
    });
    const { accounts } = await client.call<{ accounts: GitHubAccount[] }>("GET", "/api/github");
    expect(accounts.map((account) => account.login)).toEqual(["catervas-bot"]);
  });

  it("says so when the person refuses on GitHub", async () => {
    const attempt = await client.call<SignInAttempt>("POST", "/api/github/sign-in");
    github.refuse(attempt.userCode);
    await sleep(150);
    const failed = await client.call<SignInAttempt>("GET", `/api/github/sign-in/${attempt.id}`);
    expect(failed).toMatchObject({ status: "failed", error: "The sign-in was refused on GitHub." });
  });

  it("keeps one account when the same person signs in twice", async () => {
    const first = await signInAs("catervas-bot");
    const second = await signInAs("catervas-bot");
    expect(second.id).toBe(first.id);
  });

  it("never shows the sign-in itself, and does not keep it readable on disk", async () => {
    await signInAs("secretive");
    expect(JSON.stringify(await client.call("GET", "/api/github"))).not.toContain("gho_");
    expect(fs.readFileSync(path.join(home, "vault.enc")).toString("latin1")).not.toContain("gho_");
    expect(fs.readFileSync(path.join(home, "catervas.db")).toString("latin1")).not.toContain("gho_");
  });
});

describe("agents and their GitHub accounts", () => {
  it("lets two agents act as two different GitHub accounts", async () => {
    const alice = await signInAs("alice");
    const bob = await signInAs("bob");
    const first = await client.createAgent();
    const second = await client.createAgent();
    expect((await actAs(first.id, alice.id)).github?.login).toBe("alice");
    expect((await actAs(second.id, bob.id)).github?.login).toBe("bob");

    // Commits carry each account's own name and address.
    const config = (agentId: string) =>
      fs.readFileSync(path.join(agentPaths(agentId, home).home, ".gitconfig"), "utf8");
    expect(config(first.id)).toContain("name = alice the Bot");
    expect(config(second.id)).toContain("email = 3000+bob@users.noreply.github.com");
    // The sign-in is not in the file. Git asks for it when it needs it.
    expect(config(first.id)).not.toContain("gho_");

    expect(await gitSignInOf(await client.agent(first.id))).toContain(
      "username=alice\npassword=gho_alice",
    );
    expect(await gitSignInOf(await client.agent(second.id))).toContain(
      "username=bob\npassword=gho_bob",
    );
  });

  it("lets one sign-in serve several agents", async () => {
    const shared = await signInAs("shared");
    const first = await client.createAgent({ start: false });
    const second = await client.createAgent({ start: false });
    await actAs(first.id, shared.id);
    await actAs(second.id, shared.id);
    expect((await client.agent(first.id)).github?.login).toBe("shared");
    expect((await client.agent(second.id)).github?.login).toBe("shared");
  });

  it("gives no sign-in to an agent that was not given an account", async () => {
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    const secret = await client.ask(agent.id, session.id, "env CATERVAS_AGENT_SECRET");
    const response = await fetch(
      `${client.daemon.url}/agent/${agent.id}/git-credential?host=${new URL(github.origin).host}`,
      { headers: { authorization: `Bearer ${secret}` } },
    );
    expect(response.status).toBe(404);
  });

  it("refuses a request that does not carry the agent's own secret", async () => {
    const account = await signInAs("guarded");
    const agent = await client.createAgent({ start: false });
    await actAs(agent.id, account.id);
    const response = await fetch(
      `${client.daemon.url}/agent/${agent.id}/git-credential?host=${new URL(github.origin).host}`,
      { headers: { authorization: "Bearer guess" } },
    );
    expect(response.status).toBe(401);
  });

  it("takes an account away from its agents when the account is removed", async () => {
    const account = await signInAs("leaving");
    const agent = await client.createAgent({ start: false });
    await actAs(agent.id, account.id);
    await client.call("DELETE", `/api/github/accounts/${account.id}`);
    expect((await client.agent(agent.id)).github).toBeNull();
    // The agent's git settings stay, but now name no account and no helper of Catervas's. Since
    // 2026-11-16 an agent with no account commits under its own name, at an address that leads
    // nowhere, so that a commit on this computer does not fail for want of a name.
    const text = fs.readFileSync(path.join(agentPaths(agent.id, home).home, ".gitconfig"), "utf8");
    expect(text).not.toContain("leaving");
    expect(text).toContain(`[user]\n\tname = ${agent.name}\n\temail = ${agent.name}@agents.catervas.invalid\n`);
    expect(text).not.toContain("git-credential-catervas");
    expect(text).toContain("[credential]\n\thelper =\n");
  });

  it("signs in the agent's gh as its own account, at the moment gh is run", async () => {
    const carol = await signInAs("carol");
    const dave = await signInAs("dave");
    const first = await client.createAgent();
    const second = await client.createAgent();
    await actAs(first.id, carol.id);
    await actAs(second.id, dave.id);
    const ghOf = agentGh(home);

    // The program holds no sign-in. It asks for one each time it runs.
    const program = path.join(agentPaths(first.id, home).home, ".catervas", "bin", "gh");
    expect(fs.readFileSync(program, "utf8")).not.toContain("gho_");

    const host = new URL(github.origin).host;
    expect(await ghOf(await client.agent(first.id), "pr", "create")).toBe(
      `token=|host=${host}|enterprise=gho_carol|args=pr create\n`,
    );
    expect(await ghOf(await client.agent(second.id), "auth", "status")).toBe(
      `token=|host=${host}|enterprise=gho_dave|args=auth status\n`,
    );

    // Taken off GitHub, the agent's own gh program is gone and the real one gets no sign-in from Catervas.
    await actAs(first.id, null);
    expect(fs.existsSync(program)).toBe(false);
  });

  it("says so when gh is not installed where the agent runs", async () => {
    const account = await signInAs("no-gh");
    const agent = await client.createAgent();
    await actAs(agent.id, account.id);
    const result = await agentGh(home, { withGh: false })(await client.agent(agent.id), "pr", "list");
    expect(result).toContain("The gh program is not installed where this agent runs.");
  });

  it("never redirects a custom GitHub App to Catervas for installation", async () => {
    github.signInThroughApp("custom-user");
    github.installationState.set("custom-user", "missing");
    const account = await signInAs("custom-user");
    expect(await client.call("GET", `/api/github/accounts/${account.id}/installation`)).toEqual({ installUrl: null });
  });

  it("lists the repositories the account can reach", async () => {
    const account = await signInAs("lister");
    expect(
      await client.call("GET", `/api/github/accounts/${account.id}/repositories`),
    ).toEqual([
      { fullName: "lister/billing", private: true },
      { fullName: "lister/docs", private: false },
    ]);
  });

  it("asks for a new sign-in when GitHub no longer accepts the old one", async () => {
    const account = await signInAs("outdated");
    github.expire("outdated");
    await expect(
      client.call("GET", `/api/github/accounts/${account.id}/repositories`),
    ).rejects.toMatchObject({ status: 409, message: expect.stringContaining("Sign in to GitHub again") });
    // Signing in again as the same person mends the same account.
    expect((await signInAs("outdated")).id).toBe(account.id);
    expect(await client.call("GET", `/api/github/accounts/${account.id}/repositories`)).toHaveLength(2);
  });
});

describe("copying a repository into an agent's workspace", () => {
  let cloneHome: string;
  let cloneClient: Client;

  beforeAll(async () => {
    // A real git repository stands in for one on GitHub.
    cloneHome = tempHome();
    const source = path.join(cloneHome, "remote", "catervas", "billing.git");
    const scratch = path.join(cloneHome, "scratch");
    fs.mkdirSync(scratch, { recursive: true });
    const git = (cwd: string, ...args: string[]) =>
      execFileSync("git", args, { cwd, stdio: "pipe", env: { ...process.env, HOME: cloneHome } });
    git(scratch, "init", "--quiet", "--initial-branch=main");
    fs.writeFileSync(path.join(scratch, "README.md"), "# Billing");
    git(scratch, "add", ".");
    git(scratch, "-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "--quiet", "-m", "first");
    fs.mkdirSync(path.dirname(source), { recursive: true });
    git(cloneHome, "clone", "--quiet", "--bare", scratch, source);

    cloneClient = new Client(
      await startDaemon({
        home: path.join(cloneHome, "catervas"),
        port: 0,
        github: {
          clientId: "test-client",
          webUrl: github.origin,
          apiUrl: github.origin,
          cloneUrl: `file://${path.join(cloneHome, "remote")}`,
        },
      }),
    );
  });

  afterAll(async () => {
    await cloneClient.destroyAll();
    await cloneClient.daemon.close();
    fs.rmSync(cloneHome, { recursive: true, force: true });
  });

  it("puts the repository where the agent works, without anyone naming a folder", async () => {
    const attempt = await cloneClient.call<SignInAttempt>("POST", "/api/github/sign-in");
    github.confirm(attempt.userCode, "catervas");
    await sleep(150);
    const { account } = await cloneClient.call<SignInAttempt>(
      "GET",
      `/api/github/sign-in/${attempt.id}`,
    );
    const agent = await cloneClient.createAgent({ start: false });
    await cloneClient.call("PATCH", `/api/agents/${agent.id}`, { githubAccountId: account!.id });

    const after = await cloneClient.call<AgentView>("POST", `/api/agents/${agent.id}/repositories`, {
      fullName: "catervas/billing",
    });
    expect(after.repositories).toEqual(["billing"]);
    const workspace = agentPaths(agent.id, path.join(cloneHome, "catervas")).workspace;
    expect(fs.readFileSync(path.join(workspace, "billing", "README.md"), "utf8")).toBe("# Billing");

    await expect(
      cloneClient.call("POST", `/api/agents/${agent.id}/repositories`, { fullName: "catervas/billing" }),
    ).rejects.toMatchObject({ status: 409 });
  });

  it("is refused for an agent with no GitHub account", async () => {
    const agent = await cloneClient.createAgent({ start: false });
    await expect(
      cloneClient.call("POST", `/api/agents/${agent.id}/repositories`, { fullName: "catervas/billing" }),
    ).rejects.toMatchObject({ status: 409 });
  });
});

describe("before the person has registered an app with GitHub", () => {
  it("still offers GitHub sign-in, and says plainly that an app of the person's own is needed first", async () => {
    const bareHome = tempHome();
    const saved = process.env.CATERVAS_GITHUB_CLIENT_ID;
    delete process.env.CATERVAS_GITHUB_CLIENT_ID;
    const bare = new Client(await startDaemon({ home: bareHome, port: 0 }));
    try {
      // The dashboard shows the Connect button, and the numbered steps for registering the app when it is pressed.
      expect((await bare.call<{ available: boolean }>("GET", "/api/github")).available).toBe(true);
      await expect(bare.call("POST", "/api/github/sign-in")).rejects.toMatchObject({
        status: 400,
        message: expect.stringContaining("needs an app of your own with GitHub"),
      });
    } finally {
      await bare.daemon.close();
      if (saved !== undefined) process.env.CATERVAS_GITHUB_CLIENT_ID = saved;
      fs.rmSync(bareHome, { recursive: true, force: true });
    }
  });
});
