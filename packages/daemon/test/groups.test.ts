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
  type LibraryConnector,
  type SignInAttempt,
} from "../src/index.js";
import { FakeGitHub, FakeService } from "./fakes.js";
import { Client, givenToRunner, sleep, tempHome } from "./helpers.js";
import { FILE_SKILLS } from "../src/manager.js";
/** What the agent's program lists: these skills, and the four every agent is given for attached files. */
const withFileSkills = (...names: string[]) => [...names, ...FILE_SKILLS].sort().join(",");


let home: string;
let client: Client;
let service: FakeService;
let github: FakeGitHub;
let notes: LibraryConnector;
let database: LibraryConnector;

const start = (id: string) => client.call<AgentView>("POST", `/api/agents/${id}/start`);
const newGroup = (name: string) => client.call<GroupView>("POST", "/api/groups", { name });
/** Make an agent inside a group, which is the only way an agent gets into one. */
const newMember = (groupId: string, input: Record<string, unknown> = {}) =>
  client.createAgent({ start: false, groupId, ...input });
const group = async (id: string) =>
  (await client.call<GroupView[]>("GET", "/api/groups")).find((each) => each.id === id)!;

/** Press "Connect" on a group or an agent and approve on the service's page as the given person. */
async function signIn(holder: "groups" | "agents", id: string, as: string): Promise<string> {
  const { url } = await client.call<{ url: string }>(
    "POST",
    `/api/${holder}/${id}/connectors/notes/sign-in`,
  );
  const approve = await fetch(`${url}&login=${as}`, { redirect: "manual" });
  return (await fetch(approve.headers.get("location")!)).text();
}

/** What the agent's harness was told about its connectors; for an agent that only runs jobs, what it was told last in a chat. */
async function connectorsSeenBy(agentId: string): Promise<any[]> {
  return client.connectors(agentId);
}

async function skillsSeenBy(agentId: string): Promise<string> {
  const session = await client.newSession(agentId);
  return client.ask(agentId, session.id, "skills");
}

/** Use the "notes" connector the way the agent's harness would, and say whose account answered. */
async function notesAccountOf(agentId: string): Promise<string | number> {
  const server = (await connectorsSeenBy(agentId)).find((each) => each.name === "notes");
  if (!server) return "no connector";
  const response = await fetch(server.url, {
    method: "POST",
    headers: { authorization: server.headers[0].value, "content-type": "application/json" },
    body: "{}",
  });
  return response.ok ? (await response.json()).account : response.status;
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
  service = new FakeService();
  await service.start();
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
  notes = await client.call("POST", "/api/connectors", {
    kind: "http",
    name: "notes",
    url: `${service.origin}/mcp`,
    signIn: true,
  });
  database = await client.call("POST", "/api/connectors", {
    kind: "stdio",
    name: "database",
    command: "db-mcp",
    secrets: ["DB_PASSWORD"],
  });
  await client.call("POST", "/api/skills", {
    name: "code-review",
    description: "How to review a change before it is merged.",
    body: "# Code review\n\nRead the whole change before commenting.",
  });
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  await service.stop();
  await github.stop();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("agents in a group", () => {
  it("use one browser sign-in, made once on the group, while an agent outside it is refused", async () => {
    const space = await newGroup("one sign-in");
    await client.call("POST", `/api/groups/${space.id}/connectors`, { connectorId: notes.id });
    // A workspace holds one agent that the person talks to. The second agent is checked in its chat until the
    // sign-in is made, and then only runs jobs, so that the first can be the workspace's agent.
    const second = await newMember(space.id);
    const outsider = await client.createAgent({ start: false });
    await client.call("POST", `/api/agents/${outsider.id}/connectors`, { connectorId: notes.id });
    await Promise.all([start(second.id), start(outsider.id)]);

    // Nobody has signed in yet.
    expect(await notesAccountOf(second.id)).toBe(401);

    const registrations = service.registrations;
    expect(await signIn("groups", space.id, "alice")).toContain("one sign-in is now signed in");
    await client.onlyJobs(second.id);
    const first = await newMember(space.id);
    await start(first.id);
    expect(await notesAccountOf(first.id)).toBe("alice");
    expect(await notesAccountOf(second.id)).toBe("alice");
    expect(await notesAccountOf(outsider.id)).toBe(401);
    expect(service.registrations).toBeLessThanOrEqual(registrations + 1);

    // Each agent still proves itself with its own secret, and never holds the sign-in.
    const [a] = await connectorsSeenBy(first.id);
    const [b] = await connectorsSeenBy(second.id);
    expect(a.headers[0].value).not.toBe(b.headers[0].value);
    expect(JSON.stringify([a, b])).not.toContain("at-alice");

    const view = await client.agent(first.id);
    expect(view.group).toEqual({ id: space.id, name: "one sign-in" });
    expect(view.connectors[0]).toMatchObject({ name: "notes", signedIn: true, inherited: true });
    expect((await group(space.id)).members.sort()).toEqual([first.id, second.id].sort());

    // Signing the group out takes effect for every agent in it, at once.
    await client.call("DELETE", `/api/groups/${space.id}/connectors/notes/sign-in`);
    expect(await notesAccountOf(first.id)).toBe(401);
    expect(await notesAccountOf(second.id)).toBe(401);
  });

  it("keep their shared sign-in when the same person signs in an agent outside the workspace, each with its own introduction", async () => {
    const space = await newGroup("kept apart");
    await client.call("POST", `/api/groups/${space.id}/connectors`, { connectorId: notes.id });
    const member = await newMember(space.id);
    const outsider = await client.createAgent({ start: false });
    await client.call("POST", `/api/agents/${outsider.id}/connectors`, { connectorId: notes.id });
    await Promise.all([start(member.id), start(outsider.id)]);

    const registrations = service.registrations;
    await signIn("groups", space.id, "rosa");
    await signIn("agents", outsider.id, "rosa");
    // The workspace and the agent outside it each introduced Catervas once, so the service sees two clients and
    // the second approval does not end the first.
    expect(service.registrations).toBe(registrations + 2);
    expect(await notesAccountOf(member.id)).toBe("rosa");
    expect(await notesAccountOf(outsider.id)).toBe("rosa");
  });

  it("lose their own introduction to the service when the connector, the agent or the workspace is removed", async () => {
    const space = await newGroup("removed introductions");
    await client.call("POST", `/api/groups/${space.id}/connectors`, { connectorId: notes.id });
    const member = await newMember(space.id);
    const [one, two] = [await client.createAgent({ start: false }), await client.createAgent({ start: false })];
    for (const agent of [one, two]) await client.call("POST", `/api/agents/${agent.id}/connectors`, { connectorId: notes.id });
    await Promise.all([start(member.id), start(one.id), start(two.id)]);
    const introduce = async (holder: "groups" | "agents", id: string) => {
      const { url } = await client.call<{ url: string }>("POST", `/api/${holder}/${id}/connectors/notes/sign-in`);
      const approve = await fetch(`${url}&login=nina`, { redirect: "manual" });
      await fetch(approve.headers.get("location")!);
      return new URL(url).searchParams.get("client_id");
    };
    const ids = [await introduce("agents", one.id), await introduce("agents", two.id), await introduce("groups", space.id)];
    expect(new Set(ids).size).toBe(3);

    const { Vault } = await import("../src/vault.js");
    const vault = () => new Vault(path.join(home, "vault.enc"), path.join(home, "vault.key"));
    // The vault has no list of its names, so the one an introduction is kept under is written out in full.
    const introduced = (id: string) => vault().has(`agent/${id}/connector/notes/client/${service.origin}/|${client.daemon.url}/api/oauth/callback`);
    expect([one.id, two.id, space.id].map(introduced)).toEqual([true, true, true]);
    await client.call("DELETE", `/api/agents/${one.id}/connectors/notes`);
    expect(introduced(one.id)).toBe(false);
    await client.call("DELETE", `/api/agents/${member.id}`);
    await client.call("DELETE", `/api/groups/${space.id}`);
    expect(introduced(space.id)).toBe(false);
    expect(introduced(two.id)).toBe(true);
  });

  it("renew a lapsing sign-in once, even when two of them ask at the same moment", async () => {
    const space = await newGroup("renewal");
    await client.call("POST", `/api/groups/${space.id}/connectors`, { connectorId: notes.id });
    // A workspace holds one agent that the person talks to; the second only runs jobs.
    const second = await client.jobsAgent({ groupId: space.id });
    const first = await newMember(space.id);
    await start(first.id);
    service.lifetime = 1;
    await signIn("groups", space.id, "bob");
    service.lifetime = 3600;
    const [a] = await connectorsSeenBy(first.id);
    const [b] = await connectorsSeenBy(second.id);
    const before = service.renewals;
    const use = (server: any) =>
      fetch(server.url, { method: "POST", headers: { authorization: server.headers[0].value }, body: "{}" });
    const answers = await Promise.all([use(a), use(b), use(a), use(b)]);
    expect(answers.map((answer) => answer.status)).toEqual([200, 200, 200, 200]);
    expect(service.renewals).toBe(before + 1);
    expect((await group(space.id)).connectors[0]!.signedIn).toBe(true);
  });

  it("are given the group's keys and skills in addition to their own, and their own wins on the same name", async () => {
    const space = await newGroup("keys and skills");
    const view = await client.call<GroupView>("POST", `/api/groups/${space.id}/connectors`, {
      connectorId: database.id,
      secrets: { DB_PASSWORD: "shared-password" },
    });
    expect(JSON.stringify(view)).not.toContain("shared-password");
    await client.call("POST", `/api/groups/${space.id}/skills`, { name: "code-review" });

    // One agent adds a connector of the same name for itself. It uses its own.
    const withOwn = await newMember(space.id);
    await client.call("POST", `/api/agents/${withOwn.id}/connectors`, {
      connectorId: database.id,
      secrets: { DB_PASSWORD: "own-password" },
    });
    await start(withOwn.id);
    expect((await connectorsSeenBy(withOwn.id)).map((each) => each.name)).toEqual(["database", "catervas-workspace", "catervas-jobs"]);
    expect(givenToRunner(client, withOwn.id)[0]!.env).toContainEqual({
      name: "DB_PASSWORD",
      value: "own-password",
    });
    expect(await skillsSeenBy(withOwn.id)).toBe(withFileSkills("code-review"));
    // A workspace holds one agent that the person talks to: once checked, this one only runs jobs, and the next is it.
    await client.onlyJobs(withOwn.id);
    expect(givenToRunner(client, withOwn.id)[0]!.env).toContainEqual({ name: "DB_PASSWORD", value: "own-password" });
    const plain = await newMember(space.id);
    await start(plain.id);

    expect(givenToRunner(client, plain.id)[0]!.env).toContainEqual({
      name: "DB_PASSWORD",
      value: "shared-password",
    });
    expect(await skillsSeenBy(plain.id)).toBe(withFileSkills("code-review"));
    expect((await client.agent(withOwn.id)).connectors).toMatchObject([{ name: "database", inherited: false }]);
    expect((await client.agent(plain.id)).connectors).toMatchObject([{ name: "database", inherited: true }]);
    expect(await client.agent(plain.id)).toMatchObject({ skills: [...FILE_SKILLS], inheritedSkills: ["code-review"] });
  });

  it("can have connections of their own, which the other agents in the group do not get", async () => {
    const space = await newGroup("private");
    await client.call("POST", `/api/groups/${space.id}/connectors`, { connectorId: notes.id });
    const member = await newMember(space.id);
    await client.call("POST", `/api/agents/${member.id}/connectors`, {
      connectorId: database.id,
      secrets: { DB_PASSWORD: "private-password" },
    });
    await client.call("POST", `/api/agents/${member.id}/skills`, { name: "code-review" });
    await start(member.id);
    expect((await connectorsSeenBy(member.id)).map((each) => each.name).sort()).toEqual(["catervas-jobs", "catervas-workspace", "database", "notes"]);
    expect(await skillsSeenBy(member.id)).toBe(withFileSkills("code-review"));
    // A workspace holds one agent that the person talks to: once checked in its chat, the member only runs jobs, and
    // the other agent is the workspace's agent.
    await client.onlyJobs(member.id);
    const other = await newMember(space.id);
    await start(other.id);

    expect((await connectorsSeenBy(other.id)).map((each) => each.name)).toEqual(["notes", "catervas-workspace", "catervas-jobs"]);
    expect(JSON.stringify(await connectorsSeenBy(other.id))).not.toContain("private-password");
    expect(await skillsSeenBy(other.id)).toBe(withFileSkills());
    expect((await group(space.id)).connectors.map((each) => each.name)).toEqual(["notes"]);

    // The agent's own sign-in to a connector of the same name is used in place of the group's.
    await client.call("POST", `/api/agents/${member.id}/connectors`, { connectorId: notes.id });
    await signIn("groups", space.id, "group-person");
    await signIn("agents", member.id, "private-person");
    expect(await notesAccountOf(member.id)).toBe("private-person");
    expect(await notesAccountOf(other.id)).toBe("group-person");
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
    await client.call("POST", `/api/groups/${space.id}/connectors`, {
      connectorId: database.id,
      secrets: { DB_PASSWORD: "group-password" },
    });
    // A copy goes in the same workspace. A copy of an agent that only runs jobs only runs jobs too.
    const original = await newMember(space.id, { name: "grouped", jobsOnly: true });
    const copy = await client.call<AgentView>("POST", `/api/agents/${original.id}/duplicate`);
    expect(copy.group?.id).toBe(space.id);
    expect(copy.jobsOnly).toBe(true);
    // The copy may start talking, and is asked what it was given.
    await client.call("PATCH", `/api/agents/${copy.id}`, { jobsOnly: false });
    await start(copy.id);
    expect(givenToRunner(client, copy.id)[0]!.env).toContainEqual({
      name: "DB_PASSWORD",
      value: "group-password",
    });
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
    await client.call("POST", `/api/groups/${space.id}/connectors`, { connectorId: notes.id });
    await client.call("POST", `/api/groups/${space.id}/skills`, { name: "code-review" });
    const member = await newMember(space.id, { name: "last-one" });
    await start(member.id);
    await signIn("groups", space.id, "dave");

    await expect(client.call("DELETE", `/api/groups/${space.id}`)).rejects.toMatchObject({
      status: 409,
      message: expect.stringMatching(/still has an agent in it: last-one\. Delete that agent first/),
    });
    // Nothing was touched by the refused attempt.
    expect(await notesAccountOf(member.id)).toBe("dave");
    expect((await group(space.id)).members).toEqual([member.id]);

    await client.call("DELETE", `/api/agents/${member.id}`);
    expect(fs.existsSync(agentPaths(member.id, home).root)).toBe(false);
    await client.call("DELETE", `/api/groups/${space.id}`);
    expect(await group(space.id)).toBeUndefined();
    expect(fs.existsSync(path.join(home, "groups", space.id))).toBe(false);
  });

  it("an agent leaves the group's sign-in in place for the others", async () => {
    const space = await newGroup("survivor");
    await client.call("POST", `/api/groups/${space.id}/connectors`, { connectorId: notes.id });
    // A workspace holds one agent that the person talks to; the one leaving only ran jobs.
    const leaving = await newMember(space.id, { jobsOnly: true });
    const staying = await newMember(space.id);
    await start(staying.id);
    await signIn("groups", space.id, "erin");
    await client.call("DELETE", `/api/agents/${leaving.id}`);
    expect(await notesAccountOf(staying.id)).toBe("erin");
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
