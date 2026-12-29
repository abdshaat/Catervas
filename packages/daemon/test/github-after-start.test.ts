import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startDaemon, type AgentView, type GitHubAccount, type GroupView, type SignInAttempt } from "../src/index.js";
import { FakeGitHub } from "./fakes.js";
import { Client, sleep, tempHome } from "./helpers.js";

// GitHub can be connected at any moment. The note of an agent's start is fixed: a program such as Claude Code gives it
// to every thread of that start, and keeps it in a thread that it picks up again later. So what is true of GitHub now
// comes with the messages (user test of 28 December 2026: "You have no GitHub account" long after the connection).

let home: string;
let client: Client;
let github: FakeGitHub;

const NONE = "You have no GitHub account.";
const actsAs = (login: string) => `Git makes commits as the GitHub account ${login}`;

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

/** A workspace without GitHub, and an agent in it that runs already. */
async function started(name: string): Promise<{ space: GroupView; agent: AgentView; connect: (login: string, repositories?: string[]) => Promise<void> }> {
  const space = await client.call<GroupView>("POST", "/api/groups", { name });
  const agent = await client.createAgent({ start: true, groupId: space.id });
  const connect = async (login: string, repositories?: string[]) => {
    await client.call("PATCH", `/api/groups/${space.id}`, { githubAccountId: (await signInAs(login)).id });
    if (repositories) await client.call("PUT", `/api/groups/${space.id}/repositories`, { repositories });
  };
  return { space, agent, connect };
}

const newThread = async (agent: AgentView) => (await client.newSession(agent.id)).id;
/** The note that Catervas put on the newest message which had one. */
const noteOf = (agent: AgentView, thread: string) => client.ask(agent.id, thread, "workspace");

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

describe("GitHub connected after the agent started", () => {
  it("tells the threads of the running agent, the open one and a new one", async () => {
    github.setRepositories("late", [{ fullName: "late/site", private: false }]);
    const { agent, connect } = await started("late");
    const open = await newThread(agent);
    expect(await noteOf(agent, open)).toContain(NONE);

    await connect("late", ["late/site"]);
    const told = await noteOf(agent, open);
    expect(told).toContain(actsAs("late"));
    expect(told).toContain("late/site");
    expect(told).not.toContain(NONE);
    const fresh = await noteOf(agent, await newThread(agent));
    expect(fresh).toContain(actsAs("late"));
    expect(fresh).not.toContain(NONE);
  });

  it("never says in the note of the start what can change after it", async () => {
    const { agent, connect } = await started("fixed");
    const thread = await newThread(agent);
    // Claude Code keeps this text in the thread, also after a restart of the agent.
    expect(await client.ask(agent.id, thread, "system-prompt")).not.toContain(NONE);
    await connect("fixed");
    await client.call("POST", `/api/agents/${agent.id}/restart`);
    const after = await client.ask(agent.id, await newThread(agent), "system-prompt");
    expect(after).not.toContain(actsAs("fixed"));
    expect(after).toContain("Never write a token into a file");
  });

  it("tells a thread again after a restart, and when the repositories or the account change", async () => {
    github.setRepositories("moving", [{ fullName: "moving/site", private: false }, { fullName: "moving/docs", private: false }]);
    const { space, agent, connect } = await started("moving");
    await connect("moving", ["moving/site"]);
    const thread = await newThread(agent);
    expect(await noteOf(agent, thread)).toContain("moving/site");
    await client.call("POST", `/api/agents/${agent.id}/restart`);
    expect(await noteOf(agent, thread)).toContain(actsAs("moving"));

    await client.call("PUT", `/api/groups/${space.id}/repositories`, { repositories: ["moving/docs"] });
    expect(await noteOf(agent, thread)).toContain("moving/docs");
    await client.call("PATCH", `/api/groups/${space.id}`, { githubAccountId: null });
    expect(await noteOf(agent, thread)).toContain(NONE);
  });

  it("says it one time, not with every message", async () => {
    const { agent, connect } = await started("once");
    const thread = await newThread(agent);
    await noteOf(agent, thread);
    await connect("once");
    expect(await noteOf(agent, thread)).toContain("Your GitHub account or repositories changed");
    // The next note, for a new guide, does not repeat it.
    await client.ask(agent.id, thread, `workspace-tool create_guide ${JSON.stringify({ name: "Releases", markdown: "Use when: you make a release.\n\nTag it." })}`);
    const next = await noteOf(agent, thread);
    expect(next).toContain("Releases");
    expect(next).not.toContain("GitHub");
  });

  it("gives it with read_workspace_overview", async () => {
    const { agent, connect } = await started("asked");
    const thread = await newThread(agent);
    expect(await client.ask(agent.id, thread, "workspace-tool read_workspace_overview {}")).toContain(NONE);
    await connect("asked");
    expect(await client.ask(agent.id, thread, "workspace-tool read_workspace_overview {}")).toContain(actsAs("asked"));
  });

  it("tells an agent in no workspace too", async () => {
    const agent = await client.createAgent({ start: true });
    const open = await newThread(agent);
    expect(await noteOf(agent, open)).toBe("no workspace note");
    await client.call("PATCH", `/api/agents/${agent.id}`, { githubAccountId: (await signInAs("alone")).id });
    expect(await noteOf(agent, open)).toContain(actsAs("alone"));
    expect(await noteOf(agent, await newThread(agent))).toContain(actsAs("alone"));
  });
});
