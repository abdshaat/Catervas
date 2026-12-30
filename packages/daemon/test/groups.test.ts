import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { agentPaths } from "@catervas/core";
import {
  startDaemon,
  type AgentView,
  type GitHubAccount,
  type GroupView,
  type SignInAttempt,
} from "../src/index.js";
import { FakeGitHub } from "./fakes.js";
import { Client, sleep, tempHome } from "./helpers.js";
import { FILE_SKILLS } from "../src/manager.js";
/** What the agent's program lists: these skills, and the four every agent is given for attached files. */
const withFileSkills = (...names: string[]) => [...names, ...FILE_SKILLS].sort().join(",");


let home: string;
let client: Client;
let github: FakeGitHub;

const start = (id: string) => client.call<AgentView>("POST", `/api/agents/${id}/start`);
const newGroup = (name: string) => client.call<GroupView>("POST", "/api/groups", { name });
/** Make an agent inside a group, which is the only way an agent gets into one. */
const newMember = (groupId: string, input: Record<string, unknown> = {}) =>
  client.createAgent({ start: false, groupId, ...input });
const group = async (id: string) =>
  (await client.call<GroupView[]>("GET", "/api/groups")).find((each) => each.id === id)!;

async function skillsSeenBy(agentId: string): Promise<string> {
  const session = await client.newSession(agentId);
  return client.ask(agentId, session.id, "skills");
}

async function gitHubSignInAs(login: string): Promise<GitHubAccount> {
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

/** Ask git, inside the agent's own environment, which sign-in it would use. */
async function gitSignInOf(agent: AgentView): Promise<string> {
  const secret = await client.secretOf(agent.id);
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
  await client.call("POST", "/api/skills", {
    name: "code-review",
    description: "How to review a change before it is merged.",
    body: "# Code review\n\nRead the whole change before commenting.",
  });
  await client.call("POST", "/api/skills", { name: "release-notes", description: "How to write what changed.", body: "Say what the reader can do now." });
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  await github.stop();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("agents in a group", () => {
  it("are given the group's skills in addition to their own, which the other agents in the group do not get", async () => {
    const space = await newGroup("skills");
    await client.call("POST", `/api/groups/${space.id}/skills`, { name: "code-review" });
    const first = await newMember(space.id);
    await client.call("POST", `/api/agents/${first.id}/skills`, { name: "release-notes" });
    const second = await newMember(space.id);
    await Promise.all([start(first.id), start(second.id)]);
    expect(await skillsSeenBy(first.id)).toBe(withFileSkills("code-review", "release-notes"));
    expect(await skillsSeenBy(second.id)).toBe(withFileSkills("code-review"));
    expect(await client.agent(second.id)).toMatchObject({ skills: [...FILE_SKILLS], inheritedSkills: ["code-review"], group: { id: space.id, name: "skills" } });
    expect((await group(space.id)).members.sort()).toEqual([first.id, second.id].sort());
  });

  it("are given Catervas's own tools and no other service, because each connects its services itself", async () => {
    const space = await newGroup("own services");
    const member = await newMember(space.id);
    await start(member.id);
    expect((await client.connectors(member.id)).map((each) => each.name)).toEqual(["catervas-workspace", "catervas-jobs", "catervas-agents"]);
  });

  it("act as the group's GitHub account, unless they have one of their own", async () => {
    const account = await gitHubSignInAs("shared-bot");
    const personal = await gitHubSignInAs("someone-else");
    const space = await newGroup("github");
    // A workspace holds one agent that the person talks to; the one with its own account only runs jobs.
    const withOwn = await client.jobsAgent({ groupId: space.id });
    const plain = await newMember(space.id, { start: true });
    await client.call("PATCH", `/api/agents/${withOwn.id}`, { githubAccountId: personal.id });

    // The group has no account yet.
    expect(await gitSignInOf(plain)).not.toContain("username=");

    const updated = await client.call<GroupView>("PATCH", `/api/groups/${space.id}`, {
      githubAccountId: account.id,
    });
    expect(updated.github?.login).toBe("shared-bot");
    expect(await gitSignInOf(plain)).toContain("username=shared-bot");
    expect(await client.agent(plain.id)).toMatchObject({ github: { login: "shared-bot" }, githubInherited: true });
    const config = fs.readFileSync(path.join(agentPaths(plain.id, home).home, ".gitconfig"), "utf8");
    expect(config).toContain(`email = ${account.email}`);

    // The agent with its own account keeps acting as it.
    expect(await gitSignInOf(withOwn)).toContain("username=someone-else");
    expect(await client.agent(withOwn.id)).toMatchObject({
      github: { login: "someone-else" },
      githubInherited: false,
    });

    // Once it gives its own account up, it acts as the group's.
    await client.call("PATCH", `/api/agents/${withOwn.id}`, { githubAccountId: null });
    expect(await gitSignInOf(withOwn)).toContain("username=shared-bot");
  });
});

describe("an agent's group", () => {
  it("is chosen when the agent is made, and cannot be changed afterwards", async () => {
    const space = await newGroup("fixed");
    const other = await newGroup("elsewhere");
    const member = await newMember(space.id);
    const loner = await client.createAgent({ start: false });
    expect(member.group).toEqual({ id: space.id, name: "fixed" });
    expect(loner.group).toBeNull();

    const refused = { status: 409, message: expect.stringContaining("chosen when the agent is made") };
    // Not into a group, not out of one, and not from one to another.
    await expect(client.call("PATCH", `/api/agents/${loner.id}`, { groupId: space.id })).rejects.toMatchObject(refused);
    await expect(client.call("PATCH", `/api/agents/${member.id}`, { groupId: null })).rejects.toMatchObject(refused);
    await expect(client.call("PATCH", `/api/agents/${member.id}`, { groupId: other.id })).rejects.toMatchObject(refused);
    // A refused change that came with another one changes nothing at all.
    await expect(
      client.call("PATCH", `/api/agents/${loner.id}`, { groupId: space.id, autostart: true }),
    ).rejects.toMatchObject(refused);
    expect(await client.agent(loner.id)).toMatchObject({ group: null, autostart: false });
    expect((await client.agent(member.id)).group?.id).toBe(space.id);
    expect((await group(space.id)).members).toEqual([member.id]);
    expect((await group(other.id)).members).toEqual([]);
  });

  it("has to exist when the agent is made", async () => {
    await expect(client.createAgent({ start: false, groupId: "grp_missing" })).rejects.toMatchObject({
      status: 404,
    });
  });

  it("cannot be started from an agent that already exists", async () => {
    const existing = await client.createAgent({ start: false });
    const made = await client.call<GroupView>("POST", "/api/groups", {
      name: "not from an agent",
      fromAgentId: existing.id,
    });
    expect(made.members).toEqual([]);
    expect((await client.agent(existing.id)).group).toBeNull();
  });

  it("is the same for a copy of the agent", async () => {
    const space = await newGroup("copies");
    await client.call("POST", `/api/groups/${space.id}/skills`, { name: "code-review" });
    // A copy goes in the same workspace. A copy of an agent that only runs jobs only runs jobs too.
    const original = await newMember(space.id, { name: "grouped", jobsOnly: true });
    const copy = await client.call<AgentView>("POST", `/api/agents/${original.id}/duplicate`);
    expect(copy.group?.id).toBe(space.id);
    expect(copy.jobsOnly).toBe(true);
    // The copy may start talking, and is asked what it was given.
    await client.call("PATCH", `/api/agents/${copy.id}`, { jobsOnly: false });
    await start(copy.id);
    expect(await skillsSeenBy(copy.id)).toBe(withFileSkills("code-review"));
    expect((await group(space.id)).members.sort()).toEqual([original.id, copy.id].sort());
    // A copy of an agent the person talks to is a second agent to talk to in the same workspace (owner, 7 December 2026).
    const second = await client.call<AgentView>("POST", `/api/agents/${copy.id}/duplicate`);
    expect(second.group?.id).toBe(space.id);
    expect(second.jobsOnly).toBe(false);
  });
});

describe("deleting", () => {
  it("a group is refused while it has agents, and works once they are deleted", async () => {
    const space = await newGroup("short-lived");
    await client.call("POST", `/api/groups/${space.id}/skills`, { name: "code-review" });
    const member = await newMember(space.id, { name: "last-one" });
    await start(member.id);

    await expect(client.call("DELETE", `/api/groups/${space.id}`)).rejects.toMatchObject({
      status: 409,
      message: expect.stringMatching(/still has an agent in it: last-one\. Delete that agent first/),
    });
    // Nothing was touched by the refused attempt.
    expect(await skillsSeenBy(member.id)).toBe(withFileSkills("code-review"));
    expect((await group(space.id)).members).toEqual([member.id]);

    await client.call("DELETE", `/api/agents/${member.id}`);
    expect(fs.existsSync(agentPaths(member.id, home).root)).toBe(false);
    await client.call("DELETE", `/api/groups/${space.id}`);
    expect(await group(space.id)).toBeUndefined();
    expect(fs.existsSync(path.join(home, "groups", space.id))).toBe(false);
  });

  it("an agent leaves the group and its skills in place for the others", async () => {
    const space = await newGroup("survivor");
    await client.call("POST", `/api/groups/${space.id}/skills`, { name: "code-review" });
    // A workspace holds one agent that the person talks to; the one leaving only ran jobs.
    const leaving = await newMember(space.id, { jobsOnly: true });
    const staying = await newMember(space.id);
    await start(staying.id);
    await client.call("DELETE", `/api/agents/${leaving.id}`);
    expect(await skillsSeenBy(staying.id)).toBe(withFileSkills("code-review"));
    expect((await group(space.id)).members).toEqual([staying.id]);
  });

  it("is refused for a group that does not exist, and a name can be used once", async () => {
    await expect(client.call("DELETE", "/api/groups/grp_missing")).rejects.toMatchObject({ status: 404 });
    await newGroup("taken");
    await expect(newGroup("taken")).rejects.toMatchObject({ status: 409 });
  });

  it("takes a name with ordinary punctuation, and says in a plain sentence why another is refused", async () => {
    const named = await newGroup("R&D, Sales (EU)");
    expect(named.name).toBe("R&D, Sales (EU)");
    await client.call("PATCH", `/api/groups/${named.id}`, { name: "O'Brien and sons" });
    expect((await group(named.id)).name).toBe("O'Brien and sons");

    // The rule's own sentence reaches the dashboard, where "The request was not understood." used to.
    await expect(newGroup('quote " mark')).rejects.toMatchObject({
      status: 400,
      message: expect.stringMatching(/^Use letters, digits, spaces and/),
    });
    await expect(newGroup("<script>")).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/^Use letters/) });
    await expect(newGroup("")).rejects.toMatchObject({ status: 400, message: "Give the workspace a name." });
    await expect(client.createAgent({ start: false, name: "a/b" })).rejects.toMatchObject({
      status: 400,
      message: "Use letters, digits, spaces, dots and dashes.",
    });
    // Something no rule of ours has words for still gets the general sentence.
    await expect(client.call("POST", "/api/groups", { name: 7 })).rejects.toMatchObject({
      status: 400,
      message: "The request was not understood.",
    });
  });

  it("keeps a workspace's logo, takes it away again, and refuses a picture of another kind or one too large", async () => {
    const space = await newGroup("With a logo");
    expect(space.logo).toBeNull();
    // The smallest PNG picture there is, as the dashboard sends it.
    const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    const changed = await client.call<GroupView>("PATCH", `/api/groups/${space.id}`, { logo: png });
    expect(changed.logo).toBe(png);
    expect(changed.name).toBe("With a logo");
    // Renaming leaves the logo alone.
    await client.call("PATCH", `/api/groups/${space.id}`, { name: "Renamed with a logo" });
    expect(await group(space.id)).toMatchObject({ name: "Renamed with a logo", logo: png });

    // An SVG is a document that can hold more than a picture, so it is refused, as is anything that is not a picture.
    const svg = `data:image/svg+xml;base64,${Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>").toString("base64")}`;
    await expect(client.call("PATCH", `/api/groups/${space.id}`, { logo: svg })).rejects.toMatchObject({
      status: 400,
      message: "Choose a PNG, JPEG or WebP picture for the logo.",
    });
    await expect(client.call("PATCH", `/api/groups/${space.id}`, { logo: "javascript:alert(1)" })).rejects.toMatchObject({ status: 400 });
    await expect(
      client.call("PATCH", `/api/groups/${space.id}`, { logo: `data:image/png;base64,${"A".repeat(70_000)}` }),
    ).rejects.toMatchObject({ status: 400, message: "That picture is too large. Choose a smaller one." });
    expect((await group(space.id)).logo).toBe(png);

    await client.call("PATCH", `/api/groups/${space.id}`, { logo: null });
    expect((await group(space.id)).logo).toBeNull();
  });
});
