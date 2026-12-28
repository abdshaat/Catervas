import fs from "node:fs";
import path from "node:path";
import { agentPaths, daemonPaths } from "@catervas/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startDaemon, type AgentView, type SlackStatus } from "../src/index.js";
import { atSlack, slackSurface } from "../src/slack.js";
import { toSlack } from "../src/slack-format.js";
import { Vault } from "../src/vault.js";
import { FakeSlack, type FakeApp } from "./slack-fake.js";
import { Client, sleep, tempHome } from "./helpers.js";

let home: string;
let client: Client;
let slack: FakeSlack;

const start = async () =>
  new Client(await startDaemon({ home, port: 0, slack: slackSurface({ apiBase: `${slack.url}/api`, waitMs: () => 30, pingMs: 300 }), loadTimeoutMs: 3000 }));

async function until(done: () => boolean, what: string, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!done()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}.`);
    await sleep(20);
  }
}

const status = (agent: AgentView) => client.call<SlackStatus>("GET", `/api/agents/${agent.id}/slack`);
const connect = (agent: AgentView, app: FakeApp) =>
  client.call<SlackStatus>("PUT", `/api/agents/${agent.id}/slack`, { appToken: app.appToken, botToken: app.botToken });
const shows = (app: FakeApp, user: string, text: string) =>
  until(() => slack.said(app, user).some((each) => each.includes(text)), `"${text}" from ${app.botName} to ${user}`);

/** Connect an agent's app and pair it with "owner". */
async function paired(agent: AgentView, app: FakeApp): Promise<void> {
  const connected = await connect(agent, app);
  slack.dm(app, "owner", connected.pairingCode!);
  await shows(app, "owner", "Paired.");
}

beforeAll(async () => {
  slack = new FakeSlack();
  await slack.start();
  home = tempHome();
  client = await start();
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  await slack.stop();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("Slack's way of writing", () => {
  it("turns the agent's Markdown into Slack's, and leaves code alone", () => {
    expect(toSlack("## Plan\n**Do** this, ~~not~~ that: [docs](https://x.dev/a)")).toBe(
      "*Plan*\n*Do* this, ~not~ that: <https://x.dev/a|docs>",
    );
    expect(toSlack("Call `f(**kwargs)` then\n```py\ndef f(**kwargs): return a < b\n```")).toBe(
      "Call `f(**kwargs)` then\n```py\ndef f(**kwargs): return a &lt; b\n```",
    );
  });

  it("writes the three characters Slack treats as markup as entities", () => {
    expect(toSlack("a < b & c > d")).toBe("a &lt; b &amp; c &gt; d");
  });
});

describe("the address of a file in Slack", () => {
  it("gets the bot's token only at Slack itself", () => {
    const base = "https://slack.com/api";
    for (const address of ["https://files.slack.com/files-pri/T1-F1/download/a.pdf", "https://slack.com/a", "https://files.slack-gov.com/a"]) {
      expect(atSlack(address, base)).toBe(true);
    }
    for (const address of ["https://drive.google.com/a", "http://files.slack.com/a", "https://slack.com.example.com/a", "https://notslack.com/a", "https://slack.com@example.com/a", "a.pdf", ""]) {
      expect(atSlack(address, base)).toBe(false);
    }
  });
});

describe("an agent's own Slack app", () => {
  it("is off until connected, and offers Slack's page that makes the app, filled in", async () => {
    const agent = await client.createAgent({ name: "billing" });
    const off = await status(agent);
    expect(off.state).toBe("off");
    const manifest = JSON.parse(decodeURIComponent(off.createUrl.split("manifest_json=")[1]!));
    expect(manifest.display_information.name).toBe("billing (Catervas)");
    expect(manifest.settings.socket_mode_enabled).toBe(true);
    expect(manifest.settings.event_subscriptions.bot_events).toEqual(["message.im"]);
  });

  it("refuses tokens of the wrong kind before asking Slack, and says where the right one is", async () => {
    const agent = await client.createAgent();
    await expect(
      client.call("PUT", `/api/agents/${agent.id}/slack`, { appToken: "xoxb-1", botToken: "xoxb-2" }),
    ).rejects.toMatchObject({ status: 400, message: expect.stringContaining("App-Level Tokens") });
  });

  it("says plainly when Slack refuses a token, and keeps nothing", async () => {
    const agent = await client.createAgent();
    await expect(
      client.call("PUT", `/api/agents/${agent.id}/slack`, { appToken: "xapp-wrong", botToken: "xoxb-wrong" }),
    ).rejects.toMatchObject({ status: 400, message: expect.stringContaining("Slack did not accept the token") });
    expect((await status(agent)).state).toBe("off");
  });

  it("waits to be paired, and obeys only the first person to send the code", async () => {
    const agent = await client.createAgent({ name: "pairing-test" });
    const app = slack.addApp("pairing-test");
    const connected = await connect(agent, app);
    expect(connected).toMatchObject({ state: "pairing", botName: "pairing-test", teamName: "Catervas" });
    expect(connected.pairingCode).toMatch(/^[2-9A-HJKMNP-Z]{8}$/);

    slack.dm(app, "stranger", "000000x");
    await shows(app, "stranger", "waiting to be paired");
    slack.dm(app, "owner", connected.pairingCode!);
    await shows(app, "owner", "Paired.");
    expect(await status(agent)).toMatchObject({ state: "on", ownerName: "Person owner", pairingCode: null });

    // From then on the stranger is not answered at all, even with the code.
    const before = slack.messages.length;
    slack.dm(app, "stranger", connected.pairingCode!);
    slack.dm(app, "stranger", "hello");
    await sleep(500);
    expect(slack.messages.length).toBe(before);
  });

  it("ends the code after five wrong ones, and pairs with a new code made in Catervas", async () => {
    const agent = await client.createAgent({ name: "guessed" });
    const app = slack.addApp("guessed");
    const old = (await connect(agent, app)).pairingCode!;
    const wrong = (old[0] === "2" ? "3" : "2") + old.slice(1);
    for (let n = 0; n < 5; n++) slack.dm(app, "stranger", wrong);
    await shows(app, "stranger", "The pairing code has ended.");
    slack.dm(app, "stranger", old);
    await until(() => slack.said(app, "stranger").length === 6, "an answer to each try");
    expect(slack.said(app, "stranger").join("\n")).not.toContain("Paired.");
    expect(await status(agent)).toMatchObject({ state: "pairing", pairingCode: null });

    const next = await client.call<SlackStatus>("POST", `/api/agents/${agent.id}/slack/code`);
    expect(next.pairingCode).toMatch(/^[2-9A-HJKMNP-Z]{8}$/);
    expect(next.pairingCode).not.toBe(old);
    slack.dm(app, "owner", next.pairingCode!.toLowerCase());
    await shows(app, "owner", "Paired.");
    // A paired app has no code, and makes none.
    await expect(client.call("POST", `/api/agents/${agent.id}/slack/code`)).rejects.toMatchObject({ status: 409 });
  });

  it("acknowledges every message Slack sends, so Slack does not send it again", async () => {
    const agent = await client.createAgent();
    const app = slack.addApp("acks");
    await connect(agent, app);
    const id = slack.dm(app, "someone", "hi");
    await until(() => slack.acks.has(id), "the acknowledgement");
  });

  it("carries the owner's message to the agent and its reply back", async () => {
    const agent = await client.createAgent({ name: "echo" });
    const app = slack.addApp("echo");
    await paired(agent, app);
    slack.dm(app, "owner", "hello there");
    await shows(app, "owner", "echo: hello there");
    // The message reached the agent as an ordinary conversation, visible in the dashboard.
    const sessions = await client.call<{ title: string | null }[]>("GET", `/api/agents/${agent.id}/sessions`);
    expect(sessions.some((session) => session.title === "hello there")).toBe(true);
  });

  it("understands the commands, and says which there are", async () => {
    const agent = await client.createAgent({ name: "commands" });
    const app = slack.addApp("commands");
    await paired(agent, app);
    slack.dm(app, "owner", "!status");
    await shows(app, "owner", "*commands* is running");
    slack.dm(app, "owner", "!new");
    await shows(app, "owner", "A new conversation with commands has begun");
    slack.dm(app, "owner", "!dance");
    await shows(app, "owner", "Send !help");
    slack.dm(app, "owner", "!stop");
    await shows(app, "owner", "commands is stopped.");
    slack.dm(app, "owner", "are you there");
    await shows(app, "owner", "Send !start to start it");
  });

  it("asks for approval with buttons that only the owner can answer", async () => {
    const agent = await client.createAgent({ name: "careful" });
    const app = slack.addApp("careful");
    await paired(agent, app);
    slack.dm(app, "owner", "tool");
    await until(
      () => slack.messages.some((each) => each.by === app.botToken && each.blocks?.some((block) => block.type === "actions")),
      "the question with buttons",
    );
    const question = slack.messages.find((each) => each.by === app.botToken && each.blocks?.some((block) => block.type === "actions"))!;
    expect(question.text).toContain("*careful asks to use:*");
    const allow = question.blocks!.find((block) => block.type === "actions").elements[0];
    expect(allow.style).toBe("primary");

    slack.press(app, "stranger", question, allow.action_id);
    await sleep(400);
    expect((await client.agent(agent.id)).pendingPermissions).toHaveLength(1);

    slack.press(app, "owner", question, allow.action_id);
    await until(() => question.text.includes("Answered:"), "the question to say it was answered");
    expect(question.blocks).toEqual([]);
    expect((await client.agent(agent.id)).pendingPermissions).toHaveLength(0);
  });

  it("keeps two agents' Slack apps apart", async () => {
    const first = await client.createAgent({ name: "first" });
    const second = await client.createAgent({ name: "second" });
    const one = slack.addApp("first");
    const two = slack.addApp("second");
    await paired(first, one);
    await paired(second, two);
    slack.dm(one, "owner", "for the first");
    await shows(one, "owner", "echo: for the first");
    expect(slack.said(two, "owner").some((each) => each.includes("for the first"))).toBe(false);
    const sessions = await client.call<{ title: string | null }[]>("GET", `/api/agents/${second.id}/sessions`);
    expect(sessions.some((session) => session.title === "for the first")).toBe(false);
  });

  it("reconnects when Slack refreshes the connection", async () => {
    const agent = await client.createAgent({ name: "refresh" });
    const app = slack.addApp("refresh");
    await paired(agent, app);
    slack.refresh(app);
    await sleep(300);
    await until(() => slack.connected(app), "the new connection");
    slack.dm(app, "owner", "still here");
    await shows(app, "owner", "echo: still here");
  });

  it("comes back connected and paired after Catervas restarts", async () => {
    const agent = await client.createAgent({ name: "lasting" });
    const app = slack.addApp("lasting");
    await paired(agent, app);
    await client.daemon.close();
    client = await start();
    await until(() => slack.connected(app), "the connection after the restart");
    const deadline = Date.now() + 10_000;
    while ((await status(agent)).state !== "on" && Date.now() < deadline) await sleep(50);
    expect(await status(agent)).toMatchObject({ state: "on", ownerName: "Person owner" });
    await client.call("POST", `/api/agents/${agent.id}/start`);
    slack.dm(app, "owner", "after the restart");
    await shows(app, "owner", "echo: after the restart");
  });

  // After 33 seconds without a network, Slack stayed off until Catervas was started again (27 December 2026).
  const state = async (agent: AgentView, wanted: SlackStatus["state"], problem: string | null) => {
    await expect.poll(() => status(agent), { timeout: 4000 }).toMatchObject({ state: wanted, problem: problem === null ? null : expect.stringContaining(problem) });
  };

  it("connects again by itself however long Slack was away", async () => {
    const agent = await client.createAgent({ name: "patient" });
    const app = slack.addApp("patient");
    await paired(agent, app);
    slack.leave();
    try {
      await state(agent, "connecting", "tries again by itself");
      // Far more tries than the five it once gave up after.
      await sleep(1500);
      expect((await status(agent)).state).toBe("connecting");
    } finally {
      slack.away = false;
    }
    await state(agent, "on", null);
    slack.dm(app, "owner", "back again");
    await shows(app, "owner", "echo: back again");
  });

  it("connects by itself when Slack was away while Catervas started", async () => {
    const agent = await client.createAgent({ name: "early" });
    const app = slack.addApp("early");
    await paired(agent, app);
    await client.daemon.close();
    slack.leave();
    try {
      client = await start();
      await state(agent, "connecting", "tries again by itself");
    } finally {
      slack.away = false;
    }
    await state(agent, "on", null);
    expect((await status(agent)).ownerName).toBe("Person owner");
    await client.call("POST", `/api/agents/${agent.id}/start`);
    slack.dm(app, "owner", "after the start");
    await shows(app, "owner", "echo: after the start");
  });

  it("stops trying once Slack refuses the token", async () => {
    const agent = await client.createAgent({ name: "revoked" });
    const app = slack.addApp("revoked");
    await paired(agent, app);
    const token = app.appToken;
    app.appToken = "xapp-revoked";
    slack.refresh({ ...app, appToken: token });
    await state(agent, "off", "The connection to Slack was lost");
  });

  it("opens a new connection when nothing comes through the old one any more", async () => {
    const agent = await client.createAgent({ name: "silent" });
    const app = slack.addApp("silent");
    await paired(agent, app);
    const before = slack.opened;
    slack.silence(app);
    await until(() => slack.opened > before, "a new connection");
    await sleep(100);
    slack.dm(app, "owner", "heard again");
    await shows(app, "owner", "echo: heard again");
  });

  it("forgets the app and its owner when disconnected, and when the agent is deleted", async () => {
    const agent = await client.createAgent({ name: "leaving" });
    const app = slack.addApp("leaving");
    await paired(agent, app);
    expect((await client.call<SlackStatus>("DELETE", `/api/agents/${agent.id}/slack`)).state).toBe("off");
    await until(() => !slack.connected(app), "the connection to close");
    // Connecting again asks for pairing again: the old owner was forgotten.
    expect((await connect(agent, app)).state).toBe("pairing");
    await client.call("DELETE", `/api/agents/${agent.id}`);
    await until(() => !slack.connected(app), "the connection to close after deleting");
  });
});

describe("an agent that is deleted while its Slack app connects", () => {
  it("leaves no token behind", async () => {
    const agent = await client.createAgent({ name: "gone" });
    const app = slack.addApp("gone");
    let answer!: () => void;
    slack.slow = new Promise((resolve) => (answer = resolve));
    const connecting = connect(agent, app).then(
      () => "connected",
      () => "refused",
    );
    await until(() => slack.waiting > 0, "Slack to be asked");
    await client.call("DELETE", `/api/agents/${agent.id}`);
    slack.slow = null;
    answer();
    expect(await connecting).toBe("refused");
    const { vault, vaultKey } = daemonPaths(home);
    expect(new Vault(vault, vaultKey).names(`slack/${agent.id}/`)).toEqual([]);
    expect(slack.connected(app)).toBe(false);
  });
});

describe("a message from Slack while the agent works", () => {
  /** Begin a reply of several slow steps from Slack, and wait until its first step has finished. */
  async function startSteps(agent: AgentView, app: FakeApp, steps: number): Promise<void> {
    const before = (await client.events(agent.id)).length;
    slack.dm(app, "owner", `steerable ${steps} 300`);
    await client.waitForEvents(agent.id, (all) => all.slice(before).some((stored) => stored.event.type === "tool.update" && stored.event.status === "ok"));
  }

  /** An agent whose stand-in harness steers the way `kind` says, or the usual way, as `steer.test.ts` makes them. */
  async function agentThatSteers(name: string, kind?: "no-steer"): Promise<AgentView> {
    const made = await client.createAgent({ name });
    if (!kind) return made;
    const fake = path.join(agentPaths(made.id, home).home, ".fake");
    fs.mkdirSync(fake, { recursive: true });
    fs.writeFileSync(path.join(fake, kind), "");
    await client.call("POST", `/api/agents/${made.id}/restart`);
    return client.waitForAgent(made.id, (each) => each.state === "running" && each.canSteer === (kind !== "no-steer"));
  }

  it("goes into the agent's work when its program can read it there, without a stop", async () => {
    const name = "steered";
    const agent = await agentThatSteers(name);
    const app = slack.addApp(name);
    await paired(agent, app);
    await startSteps(agent, app, 5);
    slack.dm(app, "owner", "skip the rest");
    await shows(app, "owner", `Sent into ${name}'s work.`);
    await shows(app, "owner", "steered: skip the rest");
    await shows(app, "owner", "done after");
    // The message reached the reply that was going, and is not shown back in Slack as if typed elsewhere.
    const events = await client.events(agent.id);
    expect(events.some((stored) => stored.event.type === "message.delta" && stored.event.role === "user" && stored.event.steer === true)).toBe(true);
    expect(slack.said(app, "owner").filter((each) => each.includes("skip the rest") && !each.includes("steered: skip the rest"))).toEqual([]);
  });

  it("waits for the end of the reply when the agent's program cannot read it during its work, and then goes", async () => {
    const agent = await agentThatSteers("waiter", "no-steer");
    const app = slack.addApp("waiter");
    await paired(agent, app);
    await startSteps(agent, app, 3);
    slack.dm(app, "owner", "first after");
    slack.dm(app, "owner", "second after");
    await shows(app, "owner", "waiter is still working, so this message waits");
    // Both waiting messages reach the agent as one message once the reply has ended, in the order they came.
    await shows(app, "owner", "echo: first after\n\nsecond after");
    const said = slack.said(app, "owner");
    expect(said.findIndex((each) => each.includes("done after 3 steps"))).toBeLessThan(said.findIndex((each) => each.includes("echo: first after")));
    expect(said.some((each) => each.includes("did not reach"))).toBe(false);
  });
});
