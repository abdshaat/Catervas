import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { agentPaths } from "@catervas/core";
import type { AgentView, SessionView } from "../src/index.js";
import { pageProof } from "../src/page-key.js";
import { Client, boot, isAlive, reply, sleep, tempHome } from "./helpers.js";

let home: string;
let client: Client;

beforeAll(async () => {
  // A secret sitting in the user's own environment. No agent may see it.
  process.env.CATERVAS_TEST_HOST_SECRET = "do-not-leak";
  home = tempHome();
  client = await boot(home);
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("access to the daemon", () => {
  it("answers a health check without a secret", async () => {
    const response = await fetch(`${client.daemon.url}/api/health`);
    expect(response.status).toBe(200);
  });

  it("refuses a request without the secret", async () => {
    const response = await fetch(`${client.daemon.url}/api/agents`);
    expect(response.status).toBe(401);
    // The mark is what tells the dashboard to ask for Catervas's own link.
    expect(await response.json()).toMatchObject({ signedOut: true });
  });

  it("does not mistake a harness that is not signed in for a browser that is not", async () => {
    const agent = await client.createAgent({ name: "Signed Out Harness" });
    const marker = path.join(agentPaths(agent.id, home).home, ".fake", "signed-out");
    fs.writeFileSync(marker, "");
    try {
      const response = await fetch(`${client.daemon.url}/api/agents/${agent.id}/sessions`, {
        method: "POST",
        headers: { authorization: `Bearer ${client.daemon.token}` },
      });
      expect(response.status).toBe(401);
      const body = await response.json();
      expect(body.error).toContain("is not signed in for Signed Out Harness");
      expect(body.signedOut).toBeUndefined();
    } finally {
      fs.rmSync(marker);
    }
  });

  it("refuses a request that comes from another website", async () => {
    const response = await fetch(`${client.daemon.url}/api/agents`, {
      headers: {
        authorization: `Bearer ${client.daemon.token}`,
        origin: "https://example.com",
      },
    });
    expect(response.status).toBe(403);
  });

  it("refuses a request addressed to a different host name", async () => {
    // A DNS-rebinding attack reaches the daemon under a name the attacker controls.
    const status = await new Promise<number>((resolve, reject) => {
      http
        .get(
          {
            host: "127.0.0.1",
            port: client.daemon.port,
            path: "/api/agents",
            headers: { authorization: `Bearer ${client.daemon.token}`, host: "evil.example" },
          },
          (response) => {
            response.resume();
            resolve(response.statusCode ?? 0);
          },
        )
        .on("error", reject);
    });
    expect(status).toBe(403);
  });
});

describe("one agent", () => {
  it("is created with a generated name, started, and answers a message", async () => {
    const agent = await client.createAgent();
    expect(agent.name).toMatch(/^[a-z]+-[a-z]+$/);
    expect(agent.state).toBe("running");
    expect(agent.activity).toBe("idle");

    const session = await client.newSession(agent.id);
    expect(await client.ask(agent.id, session.id, "hello there")).toBe("echo: hello there");

    const all = await client.events(agent.id);
    expect(all.map((stored) => stored.seq)).toEqual(all.map((_, index) => index + 1));
    // The harness lists its slash commands when the conversation opens. That
    // belongs to the agent, not to what was said, and is checked in commands.test.ts.
    expect(all.filter((stored) => stored.event.type === "commands.update")).toHaveLength(1);
    const events = all.filter((stored) => stored.event.type !== "commands.update");
    expect(events.map((stored) => stored.event.type)).toEqual([
      "message.delta",
      "turn.start",
      "message.delta",
      "message.delta",
      "turn.end",
    ]);
    expect(events.every((stored) => stored.sessionId === session.id)).toBe(true);
  });

  it("works in its own workspace folder", async () => {
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    const cwd = await client.ask(agent.id, session.id, "cwd");
    expect(fs.realpathSync(cwd)).toBe(fs.realpathSync(agentPaths(agent.id, home).workspace));
  });

  it("refuses a name that could be read as markup or as a path", async () => {
    for (const name of ["<script>alert(1)</script>", "../escape", "a/b", " leading-space"]) {
      await expect(client.createAgent({ name, start: false })).rejects.toMatchObject({ status: 400 });
    }
    // Names in other languages, with spaces, are fine.
    const agent = await client.createAgent({ name: "Buchhaltung für München 2", start: false });
    expect(agent.name).toBe("Buchhaltung für München 2");
  });

  it("refuses a name that is already taken", async () => {
    await client.createAgent({ name: "taken", start: false });
    await expect(client.createAgent({ name: "taken", start: false })).rejects.toMatchObject({
      status: 409,
    });
  });
});

describe("two agents on the same harness", () => {
  it("have separate homes and cannot see each other's files", async () => {
    const first = await client.createAgent();
    const second = await client.createAgent();
    const firstSession = await client.newSession(first.id);
    const secondSession = await client.newSession(second.id);

    const firstHome = await client.ask(first.id, firstSession.id, "home");
    const secondHome = await client.ask(second.id, secondSession.id, "home");
    expect(firstHome).toBe(agentPaths(first.id, home).home);
    expect(secondHome).toBe(agentPaths(second.id, home).home);
    expect(firstHome).not.toBe(secondHome);

    expect(await client.ask(first.id, firstSession.id, "write note.txt only-for-first")).toBe(
      "written",
    );
    expect(await client.ask(first.id, firstSession.id, "read note.txt")).toBe("only-for-first");
    expect(await client.ask(second.id, secondSession.id, "read note.txt")).toBe("(missing)");
  });

  it("do not inherit secrets from the user's own environment", async () => {
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    expect(await client.ask(agent.id, session.id, "env CATERVAS_TEST_HOST_SECRET")).toBe("(unset)");
    expect(await client.ask(agent.id, session.id, "env CATERVAS_AGENT_ID")).toBe(agent.id);
  });

  it("have independent lifecycles", async () => {
    const first = await client.createAgent();
    const second = await client.createAgent();
    const secondSession = await client.newSession(second.id);

    const stopped = await client.call<{ state: string }>(
      "POST",
      `/api/agents/${first.id}/stop`,
    );
    expect(stopped.state).toBe("stopped");
    expect(await client.ask(second.id, secondSession.id, "still here")).toBe("echo: still here");

    await client.call("DELETE", `/api/agents/${first.id}`);
    expect(fs.existsSync(agentPaths(first.id, home).root)).toBe(false);
    expect((await client.agent(second.id)).state).toBe("running");
  });
});

describe("stopping an agent", () => {
  it("also stops everything the harness started", async () => {
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    const childPid = Number(await client.ask(agent.id, session.id, "spawn"));
    expect(isAlive(childPid)).toBe(true);

    await client.call("POST", `/api/agents/${agent.id}/stop`);
    for (let attempt = 0; attempt < 40 && isAlive(childPid); attempt++) await sleep(50);
    expect(isAlive(childPid)).toBe(false);
  });

  it("also stops what cut itself loose from the harness", async () => {
    // A real harness starts some programs, such as a server left running in the
    // background, in a way that separates them from the harness itself.
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    const loosePid = Number(await client.ask(agent.id, session.id, "spawn-detached"));
    expect(isAlive(loosePid)).toBe(true);

    // Another agent's programs are left alone.
    const other = await client.createAgent();
    const otherPid = Number(
      await client.ask(other.id, (await client.newSession(other.id)).id, "spawn-detached"),
    );

    await client.call("POST", `/api/agents/${agent.id}/stop`);
    for (let attempt = 0; attempt < 80 && isAlive(loosePid); attempt++) await sleep(50);
    expect(isAlive(loosePid)).toBe(false);
    expect(isAlive(otherPid)).toBe(true);

    await client.call("DELETE", `/api/agents/${other.id}`);
    for (let attempt = 0; attempt < 80 && isAlive(otherPid); attempt++) await sleep(50);
    expect(isAlive(otherPid)).toBe(false);
  });

  it("carries a conversation on after a restart, where the harness still holds it", async () => {
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    expect(await client.ask(agent.id, session.id, "remember apple")).toBe("remembered");
    await client.call("POST", `/api/agents/${agent.id}/restart`);

    const sessions = () =>
      client.call<SessionView[]>("GET", `/api/agents/${agent.id}/sessions`);
    expect((await sessions()).find((each) => each.id === session.id)).toMatchObject({
      live: false,
      resumable: true,
    });

    // Writing in it picks it up again, and the harness still knows what was said.
    expect(await client.ask(agent.id, session.id, "recall")).toBe("apple");
    expect((await sessions()).find((each) => each.id === session.id)).toMatchObject({
      live: true,
      resumable: false,
    });
    // The harness plays the conversation back while picking it up. That is not recorded twice.
    const told = (await client.events(agent.id)).filter(
      (stored) =>
        stored.event.type === "message.delta" &&
        stored.event.role === "user" &&
        stored.event.text === "remember apple",
    );
    expect(told).toHaveLength(1);
  });

  it("picks a conversation up again when the program behind it died but the harness kept running", async () => {
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    expect(await client.ask(agent.id, session.id, "remember pear")).toBe("remembered");
    // The program carrying the conversation is killed, as by the system on 25 November: the reply ends in an
    // error and the harness forgets the conversation, while the agent goes on running.
    await client.ask(agent.id, session.id, "die");
    expect((await client.call<AgentView>("GET", `/api/agents/${agent.id}`)).state).toBe("running");
    const before = (await client.events(agent.id)).length;
    // The next message is not refused with "Resource not found": the conversation is picked up from its record
    // and the message is sent again, and the harness still knows what was said before.
    expect(await client.ask(agent.id, session.id, "recall")).toBe("pear");
    const after = (await client.events(agent.id)).slice(before).filter((stored) => stored.sessionId === session.id);
    const errors = after.flatMap((stored) => (stored.event.type === "error" ? [stored.event.message] : []));
    expect(errors).toEqual([expect.stringContaining("This conversation was cut off, because the program behind it stopped")]);
    // The message the person wrote is shown once, not again for the second sending.
    expect(after.filter((stored) => stored.event.type === "message.delta" && stored.event.role === "user")).toHaveLength(1);
  });

  it("says so when a conversation cannot be picked up again", async () => {
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    // The harness loses its own record of the conversation.
    fs.rmSync(path.join(agentPaths(agent.id, home).home, ".fake", "sessions"), { recursive: true });
    await client.call("POST", `/api/agents/${agent.id}/restart`);
    await expect(client.prompt(agent.id, session.id, "hello")).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining("could not be picked up again"),
    });
  });

  it("ends its conversations at a restart when the harness cannot pick them up", async () => {
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    // This makes the test harness behave like one that keeps no conversations.
    await client.ask(agent.id, session.id, "write .fake/no-resume yes");
    await client.call("POST", `/api/agents/${agent.id}/restart`);
    const [ended] = await client.call<SessionView[]>("GET", `/api/agents/${agent.id}/sessions`);
    expect(ended).toMatchObject({ live: false, resumable: false });

    await expect(client.prompt(agent.id, session.id, "hello")).rejects.toMatchObject({
      status: 409,
    });
    const fresh = await client.newSession(agent.id);
    expect(await client.ask(agent.id, fresh.id, "after restart")).toBe("echo: after restart");
  });

  it("is noticed when the harness dies by itself", async () => {
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    await client.prompt(agent.id, session.id, "crash");

    const after = await client.waitForAgent(agent.id, (view) => view.state === "error");
    expect(after.error).toMatch(/stopped unexpectedly/);
    const events = await client.events(agent.id);
    expect(events.at(-1)?.event).toEqual({ type: "turn.end", reason: "error" });
  });
});

describe("deleting a conversation", () => {
  const sessions = (agentId: string) => client.call<SessionView[]>("GET", `/api/agents/${agentId}/sessions`);

  it("removes it and everything said in it, and leaves the others alone", async () => {
    const agent = await client.createAgent();
    const kept = await client.newSession(agent.id);
    expect(await client.ask(agent.id, kept.id, "keep me")).toBe("echo: keep me");
    const gone = await client.newSession(agent.id);
    expect(await client.ask(agent.id, gone.id, "forget me")).toBe("echo: forget me");
    const before = await client.events(agent.id);
    const highest = before[before.length - 1]!.seq;

    await client.call("DELETE", `/api/agents/${agent.id}/sessions/${gone.id}`);

    expect((await sessions(agent.id)).map((each) => each.id)).toEqual([kept.id]);
    const after = await client.events(agent.id);
    expect(after.some((stored) => stored.sessionId === gone.id)).toBe(false);
    expect(after.some((stored) => stored.sessionId === kept.id)).toBe(true);

    // What is said next is numbered after what was deleted, so that nothing
    // already seen by an open dashboard is numbered again.
    expect(await client.ask(agent.id, kept.id, "still here")).toBe("echo: still here");
    const next = (await client.events(agent.id)).filter((stored) => stored.seq > highest);
    expect(next.some((stored) => stored.event.type === "turn.end")).toBe(true);
  });

  it("stops a reply still being written, and keeps nothing more from it", async () => {
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    await client.prompt(agent.id, session.id, "stream 400 25");
    await client.waitForAgent(agent.id, (each) => each.activity !== "idle");

    await client.call("DELETE", `/api/agents/${agent.id}/sessions/${session.id}`);

    expect(await sessions(agent.id)).toEqual([]);
    await client.waitForAgent(agent.id, (each) => each.activity === "idle");
    await sleep(200);
    const left = await client.events(agent.id);
    expect(left.some((stored) => stored.event.type === "message.delta")).toBe(false);
    // The agent still answers in a new conversation.
    const fresh = await client.newSession(agent.id);
    expect(await client.ask(agent.id, fresh.id, "after delete")).toBe("echo: after delete");
  });

  it("can be done while the agent is stopped", async () => {
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    await client.ask(agent.id, session.id, "hello");
    await client.call("POST", `/api/agents/${agent.id}/stop`);
    await client.call("DELETE", `/api/agents/${agent.id}/sessions/${session.id}`);
    expect(await sessions(agent.id)).toEqual([]);
  });

  it("says so when there is no such conversation", async () => {
    const agent = await client.createAgent();
    await expect(client.call("DELETE", `/api/agents/${agent.id}/sessions/nope`)).rejects.toMatchObject({
      status: 404,
    });
  });
});

describe("limits on what an agent may use", () => {
  it("are refused for an agent that does not run in a container, with a plain reason", async () => {
    const agent = await client.createAgent({ start: false });
    await expect(
      client.call("PATCH", `/api/agents/${agent.id}`, { limits: { memory: "1g" } }),
    ).rejects.toMatchObject({
      status: 400,
      message: "Limits can only be set for an agent that runs in a container.",
    });
    expect(await client.call("GET", `/api/agents/${agent.id}/usage`)).toEqual({ usage: null });
  });
});

describe("approvals", () => {
  it("waits for an answer, then carries on", async () => {
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    await client.prompt(agent.id, session.id, "tool");

    const waiting = await client.waitForAgent(
      agent.id,
      (view) => view.activity === "awaiting-approval",
    );
    const request = waiting.pendingPermissions[0]!;
    expect(request.tool).toBe("run ls");
    expect(request.sessionId).toBe(session.id);
    expect(request.options.map((option) => option.id)).toEqual(["allow", "reject"]);

    await client.call("POST", `/api/agents/${agent.id}/permissions/${request.id}`, {
      optionId: "allow",
    });
    const events = await client.waitForEvents(agent.id, (all) =>
      all.some((stored) => stored.event.type === "turn.end"),
    );
    expect(reply(events)).toBe("tool ran");
    expect(events.some((s) => s.event.type === "tool.update" && s.event.status === "ok")).toBe(
      true,
    );
    expect((await client.agent(agent.id)).activity).toBe("idle");
  });

  it("offers the long answer labels that real harnesses give, and honours that answer", async () => {
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    await client.prompt(agent.id, session.id, "tool-long");
    const waiting = await client.waitForAgent(agent.id, (view) => view.pendingPermissions.length > 0);
    const request = waiting.pendingPermissions[0]!;
    expect(request.tool.length).toBeGreaterThan(60);
    const longest = request.options.find((option) => option.id === "allow-always")!;
    expect(longest.label.length).toBeGreaterThan(60);

    await client.call("POST", `/api/agents/${agent.id}/permissions/${request.id}`, {
      optionId: longest.id,
    });
    const events = await client.waitForEvents(agent.id, (all) =>
      all.some((stored) => stored.event.type === "turn.end"),
    );
    expect(reply(events)).toBe("tool ran");
  });

  it("can be refused", async () => {
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    await client.prompt(agent.id, session.id, "tool");
    const waiting = await client.waitForAgent(
      agent.id,
      (view) => view.pendingPermissions.length > 0,
    );
    await client.call(
      "POST",
      `/api/agents/${agent.id}/permissions/${waiting.pendingPermissions[0]!.id}`,
      { optionId: "reject" },
    );
    const events = await client.waitForEvents(agent.id, (all) =>
      all.some((stored) => stored.event.type === "turn.end"),
    );
    expect(reply(events)).toBe("tool rejected");
  });

  it("tells a harness that would decide by itself to ask instead", async () => {
    // The test harness, like Claude Code, uses tools without asking unless told to ask.
    const asking = await client.createAgent();
    await client.newSession(asking.id);
    const mode = (agent: AgentView) => agent.options.find((option) => option.id === "mode")!.value;
    expect(mode(await client.agent(asking.id))).toBe("ask");

    // An agent set to allow everything leaves the harness as it is.
    const free = await client.createAgent({ approvals: "auto-all" });
    const session = await client.newSession(free.id);
    expect(mode(await client.agent(free.id))).toBe("auto");
    expect(await client.ask(free.id, session.id, "tool")).toBe("tool ran without asking");
  });

  it("leaves the harness's mode alone when the person chose it themselves", async () => {
    const agent = await client.createAgent({ settings: { mode: "auto" } });
    const session = await client.newSession(agent.id);
    expect(await client.ask(agent.id, session.id, "tool")).toBe("tool ran without asking");
    expect((await client.agent(agent.id)).pendingPermissions).toEqual([]);
  });

  it("approves read-only actions by itself when the agent is set to do so", async () => {
    const agent = await client.createAgent({ approvals: "auto-read" });
    const session = await client.newSession(agent.id);
    expect(await client.ask(agent.id, session.id, "tool read")).toBe("tool ran");

    await client.prompt(agent.id, session.id, "tool execute");
    const waiting = await client.waitForAgent(
      agent.id,
      (view) => view.activity === "awaiting-approval",
    );
    expect(waiting.pendingPermissions).toHaveLength(1);
  });

  it("asks before a page of the web when only reading is approved, because an address can carry out what was read", async () => {
    const agent = await client.createAgent({ approvals: "auto-read" });
    const session = await client.newSession(agent.id);
    await client.prompt(agent.id, session.id, "tool fetch");
    const waiting = await client.waitForAgent(agent.id, (view) => view.activity === "awaiting-approval");
    expect(waiting.pendingPermissions).toHaveLength(1);
  });
});

describe("duplicating an agent", () => {
  it("makes a separate agent with the same settings and none of the history", async () => {
    const original = await client.createAgent({ name: "original", approvals: "auto-read" });
    const session = await client.newSession(original.id);
    await client.ask(original.id, session.id, "write note.txt private");

    const copy = await client.call<typeof original>(
      "POST",
      `/api/agents/${original.id}/duplicate`,
    );
    expect(copy.name).toBe("original-copy");
    expect(copy.approvals).toBe("auto-read");
    expect(copy.state).toBe("running");
    expect(await client.events(copy.id)).toEqual([]);
    const copySession = await client.newSession(copy.id);
    expect(await client.ask(copy.id, copySession.id, "read note.txt")).toBe("(missing)");

    const second = await client.call<typeof original>(
      "POST",
      `/api/agents/${original.id}/duplicate`,
    );
    expect(second.name).toBe("original-copy-2");
  });
});

describe("the dashboard", () => {
  it("is served without a secret, while the data behind it is not", async () => {
    const page = await fetch(`${client.daemon.url}/`);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('<div id="root">');
    // Any address inside the dashboard shows the same page.
    expect((await fetch(`${client.daemon.url}/agents/anything`)).status).toBe(200);
    expect((await fetch(`${client.daemon.url}/api/agents`)).status).toBe(401);
    expect((await fetch(`${client.daemon.url}/api/nothing-here`)).status).toBe(401);
  });

  it("lets a browser trade the secret for a cookie", async () => {
    const wrong = await fetch(`${client.daemon.url}/api/auth`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: "0".repeat(64) }),
    });
    expect(wrong.status).toBe(401);

    const right = await fetch(`${client.daemon.url}/api/auth`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: client.daemon.token }),
    });
    expect(right.status).toBe(200);
    const cookie = right.headers.get("set-cookie")!.split(";")[0]!;
    // The cookie never carries the daemon's secret itself (security audit of 26 November 2026).
    expect(cookie).not.toContain(client.daemon.token);
    // The cookie alone opens nothing. page-key.test.ts has the rest.
    expect((await fetch(`${client.daemon.url}/api/agents`, { headers: { cookie } })).status).toBe(401);
    const { start } = (await (await fetch(`${client.daemon.url}/api/auth`)).json()) as { start: string };
    const proof = pageProof(((await right.json()) as { page: string }).page, start);
    const agents = await fetch(`${client.daemon.url}/api/agents`, { headers: { cookie, "x-catervas-page": proof } });
    expect(agents.status).toBe(200);
  });

  it("does not take a cookie that holds the daemon's secret itself, as older builds gave", async () => {
    const cookie = `catervas_session=${client.daemon.token}`;
    expect((await fetch(`${client.daemon.url}/api/agents`, { headers: { cookie } })).status).toBe(401);
  });
});

describe("what is left on disk", () => {
  it("is nothing once an agent is deleted: its whole folder goes, the files it worked on included", async () => {
    const agent = await client.createAgent();
    const paths = agentPaths(agent.id, home);
    fs.writeFileSync(path.join(paths.workspace, "work.txt"), "unpushed work");
    // Asking to keep the files, as an older dashboard would, changes nothing.
    await client.call("DELETE", `/api/agents/${agent.id}?keepWorkspace=true`);
    expect(fs.existsSync(paths.root)).toBe(false);
  });
});
