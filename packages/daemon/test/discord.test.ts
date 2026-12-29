import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { agentPaths } from "@catervas/core";
import { splitMessage, channelName } from "../src/discord-format.js";
import { startDaemon, type AgentView, type DiscordStatus } from "../src/index.js";
import { FakeDiscord } from "./fakes.js";
import { Client, sleep, tempHome } from "./helpers.js";
import { Vault } from "../src/vault.js";

let home: string;
let client: Client;
let discord: FakeDiscord;
let docsId: string;

const start = async () =>
  new Client(await startDaemon({ home, port: 0, discord: discord.factory, loadTimeoutMs: 3000 }));

/** Wait until something is true in the stand-in for Discord. */
async function until(done: () => boolean, what: string, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!done()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}.`);
    await sleep(20);
  }
}

const confirm = (ownerId: string) => client.call<DiscordStatus>("POST", "/api/discord/owner", { ownerId });

/** Wait until a channel shows a message containing the text. */
const shows = (channel: string, text: string) =>
  until(
    () => discord.names().includes(channel) && discord.texts(channel).some((each) => each.includes(text)),
    `"${text}" in #${channel}`,
  );

beforeAll(async () => {
  discord = new FakeDiscord();
  home = tempHome();
  client = await start();
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("connecting a Discord bot", () => {
  it("is off until a bot is connected", async () => {
    expect(await client.call<DiscordStatus>("GET", "/api/discord")).toMatchObject({ state: "off" });
  });

  it("says why when Discord refuses the bot, and remembers nothing", async () => {
    discord.refusal = "Discord did not accept that token.";
    await expect(client.call("PUT", "/api/discord", { token: "wrong" })).rejects.toMatchObject({
      status: 400,
      message: "Discord did not accept that token.",
    });
    discord.refusal = null;
    expect(await client.call<DiscordStatus>("GET", "/api/discord")).toMatchObject({ state: "off" });
  });

  it("waits to be invited when the bot is in no server yet", async () => {
    discord.servers = [];
    const status = await client.call<DiscordStatus>("PUT", "/api/discord", { token: "bot-secret" });
    expect(status).toMatchObject({
      state: "waiting",
      botName: "catervas-bot",
      inviteUrl: "https://discord.example/invite",
    });
  });

  it("asks who owns the server first, and makes no channel and obeys nobody until the person confirms", async () => {
    await client.createAgent({ name: "Early", start: false });
    discord.enter({ id: "server-0", name: "Home", ownerId: "owner" });
    await sleep(200);
    expect(await client.call<DiscordStatus>("GET", "/api/discord")).toMatchObject({
      state: "confirming",
      serverName: "Home",
      ownerId: "owner",
      ownerName: "Name of owner",
    });
    expect(discord.chosen).toBeNull();
    expect(discord.names()).toEqual([]);
    // The question names one account; a yes to another is refused.
    await expect(confirm("intruder")).rejects.toMatchObject({ status: 409 });
    expect(discord.chosen).toBeNull();
    // A restart of Catervas is not an answer.
    await client.daemon.close();
    client = await start();
    await until(() => discord.signIns === 2, "the bot to sign in again");
    await sleep(200);
    expect(await client.call<DiscordStatus>("GET", "/api/discord")).toMatchObject({ state: "confirming" });
    // The person says no: the bot is disconnected and the server forgotten.
    await client.call("DELETE", "/api/discord");
    await expect(confirm("owner")).rejects.toMatchObject({ status: 409 });
    const early = (await client.call<AgentView[]>("GET", "/api/agents")).find((each) => each.name === "Early")!;
    await client.call("DELETE", `/api/agents/${early.id}`);
    discord.servers = [];
    await client.call("PUT", "/api/discord", { token: "bot-secret" });
  });

  it("gives every agent its own channel once the bot is in a server", async () => {
    const first = await client.createAgent({ name: "Billing Bot" });
    // Several agents made before the bot is in a server get their channels one at a time.
    docsId = (await client.createAgent({ name: "Docs" })).id;
    for (const name of ["Second", "Third", "Fourth"]) await client.createAgent({ name, start: false });
    discord.enter({ id: "server-1", name: "Home", ownerId: "owner" });
    expect(await confirm("owner")).toMatchObject({ state: "on", ownerId: "owner" });
    await shows("billing-bot", "This channel belongs to **Billing Bot**");
    expect(await client.call<DiscordStatus>("GET", "/api/discord")).toMatchObject({
      state: "on",
      serverName: "Home",
    });

    await shows("docs", "This channel belongs to **Docs**");
    for (const name of ["second", "third", "fourth"]) await shows(name, "This channel belongs to");
    // The shared "Catervas" group was made once, and no two channels were made at the same moment.
    expect(discord.overlaps).toBe(0);
    expect(discord.categories).toBe(1);

    // An agent created later gets one too.
    await client.createAgent({ name: "Later" });
    await shows("later", "This channel belongs to **Later**");
    expect(first.id).not.toBe("");
  });

  it("never shows the bot's token, and does not keep it readable on disk", async () => {
    expect(JSON.stringify(await client.call("GET", "/api/discord"))).not.toContain("bot-secret");
    expect(fs.readFileSync(path.join(home, "vault.enc")).toString("latin1")).not.toContain("bot-secret");
    expect(fs.readFileSync(path.join(home, "catervas.db")).toString("latin1")).not.toContain("bot-secret");
  });
});

describe("talking to an agent from Discord", () => {
  it("sends what is typed to the agent and shows the reply once", async () => {
    expect(await discord.say("billing-bot", "stream 3 5")).toBeNull();
    await shows("billing-bot", "chunk 1 chunk 2 chunk 3");
    // The message typed in Discord is not repeated back into the channel.
    expect(discord.texts("billing-bot").some((text) => text.includes("stream 3 5"))).toBe(false);
  });

  it("shows the main agent's reply without what a subagent said or did", async () => {
    await discord.say("docs", "subagent Count files");
    await shows("docs", "The helper found 2 files.");
    const said = discord.texts("docs").join("\n");
    expect(said).not.toContain("There are 2 files.");
    expect(said).not.toContain("Using: ls");
  });

  it("keeps each agent's conversation in its own channel", async () => {
    await discord.say("docs", "only for docs");
    await shows("docs", "echo: only for docs");
    expect(discord.texts("billing-bot").join("\n")).not.toContain("only for docs");
  });

  it("updates one message while a long reply is being written", async () => {
    const before = discord.messages("docs").length;
    await discord.say("docs", "stream 12 300");
    await shows("docs", "chunk 12");
    // Discord can show the last edit before the turn ends. The next message must start its own turn.
    await client.waitForAgent(docsId, (agent) => agent.activity === "idle");
    const added = discord.messages("docs").slice(before);
    expect(added).toHaveLength(1);
    expect(added[0]!.edits).toBeGreaterThan(0);
  });

  it("cuts a reply that is too long for one message into several", async () => {
    const before = discord.messages("docs").length;
    const long = Array.from({ length: 700 }, (_, index) => `word${index}`).join(" ");
    expect(await discord.say("docs", long)).toBeNull();
    await shows("docs", "word699");
    const added = discord.texts("docs").slice(before);
    expect(added.length).toBeGreaterThan(1);
    expect(added.every((text) => text.length <= 2000)).toBe(true);
    expect(added.join(" ").replace(/\s+/g, " ")).toContain(long);
  });

  it("shows what was written in the dashboard, so the channel tells the whole story", async () => {
    const session = await client.newSession(docsId);
    await client.prompt(docsId, session.id, "from the dashboard");
    await shows("docs", "> from the dashboard");
    await shows("docs", "echo: from the dashboard");

    // The channel now follows that conversation.
    const sessions = await client.call<{ id: string }[]>("GET", `/api/agents/${docsId}/sessions`);
    const before = (await client.events(docsId)).length;
    await discord.say("docs", "back in discord");
    await shows("docs", "echo: back in discord");
    const mine = (await client.events(docsId)).slice(before);
    expect(new Set(mine.map((stored) => stored.sessionId))).toEqual(new Set([session.id]));
    expect(sessions.length).toBeGreaterThan(1);
  });

  it("starts a new conversation when asked to", async () => {
    const count = async () =>
      (await client.call<unknown[]>("GET", `/api/agents/${docsId}/sessions`)).length;
    const before = await count();
    expect(await discord.command("docs", "new")).toContain("new conversation");
    expect(await count()).toBe(before + 1);
  });

  it("sends a message typed while the agent works into its work, or keeps it until the reply ends", async () => {
    const steady = await client.createAgent({ name: "Steady" });
    await shows("steady", "This channel belongs to **Steady**");
    const firstStep = async (agent: AgentView, channel: string, steps: number) => {
      const before = (await client.events(agent.id)).length;
      await discord.say(channel, `steerable ${steps} 300`);
      await client.waitForEvents(agent.id, (all) => all.slice(before).some((stored) => stored.event.type === "tool.update" && stored.event.status === "ok"));
    };
    await firstStep(steady, "steady", 5);
    expect(await discord.say("steady", "skip the rest")).toBe("-# Sent into Steady's work. Steady reads it at the next pause.");
    await shows("steady", "steered: skip the rest");
    await shows("steady", "done after");
    expect(discord.texts("steady").some((text) => text.includes("skip the rest") && !text.includes("steered: skip the rest"))).toBe(false);

    // An agent whose program cannot read a message during its work gets it once the reply has ended.
    const made = await client.createAgent({ name: "Patient" });
    const fake = path.join(agentPaths(made.id, home).home, ".fake");
    fs.mkdirSync(fake, { recursive: true });
    fs.writeFileSync(path.join(fake, "no-steer"), "");
    await client.call("POST", `/api/agents/${made.id}/restart`);
    const patient = await client.waitForAgent(made.id, (each) => each.state === "running" && each.canSteer === false);
    await shows("patient", "This channel belongs to **Patient**");
    await firstStep(patient, "patient", 3);
    expect(await discord.say("patient", "after the steps")).toBe("-# Patient is still working, so this message waits and goes when the reply ends.");
    await shows("patient", "echo: after the steps");
    const texts = discord.texts("patient");
    expect(texts.findIndex((text) => text.includes("done after 3 steps"))).toBeLessThan(texts.findIndex((text) => text.includes("echo: after the steps")));
  });
});

describe("answering an agent's question from Discord", () => {
  it("shows the question with buttons, and carries the answer back", async () => {
    await discord.say("billing-bot", "tool");
    await shows("billing-bot", "**Billing Bot asks to:** run this command: run ls");
    const asked = discord.messages("billing-bot").find((each) => each.content.includes("asks to:"))!;
    expect(asked.buttons.map((button) => button.label)).toEqual(["Allow", "Reject"]);

    expect(await discord.press("billing-bot", "Allow")).toBeNull();
    await shows("billing-bot", "tool ran");
    await shows("billing-bot", "Answered: Allow");
    // The question said what the tool was, so it is not announced a second time.
    expect(discord.texts("billing-bot").join("\n")).not.toContain("Used: run ls");
    // The buttons are gone once the question is answered.
    expect(asked.buttons).toEqual([]);
    expect(await discord.command("billing-bot", "status")).toContain("running");
  });

  it("does not show a question the agent's own settings already answered", async () => {
    await client.createAgent({ name: "Trusted", approvals: "auto-all" });
    await shows("trusted", "This channel belongs to");
    await discord.say("trusted", "tool");
    await shows("trusted", "tool ran");
    await shows("trusted", "-# Used: run ls");
    expect(discord.texts("trusted").join("\n")).not.toContain("asks to:");
  });
});

describe("who the bot listens to", () => {
  it("ignores messages from anyone but the server's owner", async () => {
    const before = discord.messages("docs").length;
    expect(await discord.say("docs", "do something", "stranger")).toBeNull();
    await sleep(300);
    expect(discord.messages("docs")).toHaveLength(before);
  });

  it("refuses a stranger's button press and commands", async () => {
    await discord.say("billing-bot", "tool");
    await until(
      () => discord.messages("billing-bot").some((each) => each.buttons.length > 0),
      "a question",
    );
    expect(await discord.press("billing-bot", "Allow", "stranger")).toContain("Only the owner");
    expect(await discord.command("billing-bot", "stop", "stranger")).toContain("Only the owner");
    expect(await discord.press("billing-bot", "Reject")).toBeNull();
    await shows("billing-bot", "tool rejected");
  });
});

describe("running agents from Discord", () => {
  it("lists the agents and what each is doing", async () => {
    const list = await discord.command("docs", "agents");
    expect(list).toContain("**Billing Bot** is running");
    expect(list).toContain("**Docs** is running");
  });

  it("stops and starts an agent, and says so when a stopped agent is written to", async () => {
    expect(await discord.command("docs", "stop")).toBe("Docs is stopped.");
    expect(await discord.say("docs", "hello")).toContain("Docs is stopped. Use /start");
    expect(await discord.command("docs", "start")).toBe("Docs is running.");
    await discord.say("docs", "awake again");
    await shows("docs", "echo: awake again");
  });

  it("stops a reply that is being written", async () => {
    expect(await discord.command("docs", "cancel")).toContain("not working on anything");
    await discord.say("docs", "stream 200 50");
    await shows("docs", "chunk 2");
    expect(await discord.command("docs", "cancel")).toContain("asked to stop");
    await shows("docs", "Stopped.");
  });

  it("renames the channel with the agent, and says so when the agent is deleted", async () => {
    const agent = (await client.call<AgentView[]>("GET", "/api/agents")).find(
      (each) => each.name === "Trusted",
    )!;
    await client.call("PATCH", `/api/agents/${agent.id}`, { name: "Trusted Two" });
    await until(() => discord.names().includes("trusted-two"), "the channel to be renamed");
    await client.call("DELETE", `/api/agents/${agent.id}`);
    await shows("trusted-two", "was deleted in Catervas");
  });
});

describe("texts that are longer than Discord allows", () => {
  it("posts all of a very long command before its approval question, so that the person reads what they allow", async () => {
    await discord.say("billing-bot", "longtool 5000");
    await shows("billing-bot", "asks to:");
    const messages = discord.messages("billing-bot");
    const asked = messages.find((each) => each.content.includes("asks to:"))!;
    expect(asked.content.length).toBeLessThanOrEqual(2000);
    expect(asked.content).toContain("all of it is in the messages above");
    const first = messages.findIndex((each) => each.content.includes("asks for your approval of this step:"));
    const step = messages.slice(first, messages.indexOf(asked)).map((each) => each.content);
    expect(step.length).toBeGreaterThan(1);
    expect(step.every((text) => text.length <= 2000)).toBe(true);
    // The name is one long row of the same letter. All of it is there.
    expect(step.join("").replace(/^.*step:\*\*\n/, "").replace(/\s/g, "").length).toBeGreaterThanOrEqual(5000);
    expect(asked.buttons.map((button) => button.label)).toEqual(["Allow", "Reject"]);

    expect(await discord.press("billing-bot", "Allow")).toBeNull();
    // Writing down the answer changes the same message, which must still fit.
    await shows("billing-bot", "Answered: Allow");
    await shows("billing-bot", "tool ran");
  });

  it("splits a long message written in the dashboard across several messages", async () => {
    const session = await client.newSession(docsId);
    const long = Array.from({ length: 1000 }, (_, index) => `w${index}`).join(" ");
    await client.prompt(docsId, session.id, long);
    await shows("docs", "Written in the dashboard");
    await shows("docs", "w999");
    const quoted = discord
      .texts("docs")
      .filter((text) => !text.startsWith("echo:"))
      .flatMap((text) => text.split("\n"))
      .filter((line) => line.startsWith("> "));
    expect(quoted.join("").replaceAll("> ", "")).toContain(long);
    expect(discord.texts("docs").every((text) => text.length <= 2000)).toBe(true);
  });

  it("keeps the answer to /agents within one message when there are many agents", async () => {
    const created: AgentView[] = [];
    for (let index = 0; index < 30; index++) {
      const name = `Long ${String(index).padStart(2, "0")} ${"x".repeat(50)}`;
      created.push(await client.createAgent({ name, start: false }));
    }
    await until(() => discord.names().length >= 30, "the channels of the new agents");
    const list = await discord.command("docs", "agents");
    expect(list.length).toBeLessThanOrEqual(2000);
    expect(list).toMatch(/…and \d+ more/);
    for (const agent of created) await client.call("DELETE", `/api/agents/${agent.id}`);
  });
});

describe("a conversation that cannot be picked up again", () => {
  const marker = (agentId: string, file: string) =>
    path.join(agentPaths(agentId, home).home, ".fake", file);

  it("is not dropped when the harness is merely slow to answer", async () => {
    const agent = await client.createAgent({ name: "Slow Loader" });
    await shows("slow-loader", "This channel belongs to");
    await discord.say("slow-loader", "remember the code is 1234");
    await shows("slow-loader", "remembered");
    await discord.command("slow-loader", "restart");
    const sessions = async () =>
      (await client.call<unknown[]>("GET", `/api/agents/${agent.id}/sessions`)).length;
    const before = await sessions();

    fs.writeFileSync(marker(agent.id, "load-hangs"), "");
    const answer = await discord.say("slow-loader", "recall");
    expect(answer).toContain("could not be picked up just now");
    expect(await sessions()).toBe(before);
    expect(discord.texts("slow-loader").join("\n")).not.toContain("begins a new one");

    // The dashboard is told the same: a failure of this message, not a lost conversation.
    const [old] = await client.call<{ id: string }[]>("GET", `/api/agents/${agent.id}/sessions`);
    await expect(client.prompt(agent.id, old!.id, "recall")).rejects.toMatchObject({ status: 502 });

    // Once the harness answers again, the same conversation carries on.
    fs.rmSync(marker(agent.id, "load-hangs"));
    expect(await discord.say("slow-loader", "recall")).toBeNull();
    await shows("slow-loader", "the code is 1234");
    expect(await sessions()).toBe(before);
  });

  it("starts a new conversation, and says so, when the harness has lost the old one", async () => {
    const agent = await client.createAgent({ name: "Forgetful" });
    await shows("forgetful", "This channel belongs to");
    await discord.say("forgetful", "remember the code is 1234");
    await shows("forgetful", "remembered");
    fs.rmSync(path.join(agentPaths(agent.id, home).home, ".fake", "sessions"), { recursive: true });
    await discord.command("forgetful", "restart");

    expect(await discord.say("forgetful", "hello again")).toBeNull();
    await shows("forgetful", "echo: hello again");
    await shows("forgetful", "could not be picked up again, so this message begins a new one");
  });
});

describe("messages that arrive close together", () => {
  it("are handled one at a time, so that only one conversation is begun", async () => {
    const agent = await client.createAgent({ name: "Pair" });
    await shows("pair", "This channel belongs to");
    await Promise.all([discord.say("pair", "first"), discord.say("pair", "second")]);
    const sessions = await client.call<unknown[]>("GET", `/api/agents/${agent.id}/sessions`);
    expect(sessions).toHaveLength(1);
  });
});

describe("a tool that is still unfinished when the reply ends", () => {
  it("does not write its line into the next reply", async () => {
    await discord.say("docs", "tool-left-running");
    await shows("docs", "left it running");
    await sleep(2600);
    expect(discord.texts("docs").join("\n")).not.toContain("run forever");
  });
});

describe("across a restart of an agent", () => {
  it("carries on the same conversation in the channel", async () => {
    await discord.say("billing-bot", "remember the invoice is due on Friday");
    await shows("billing-bot", "remembered");
    expect(await discord.command("billing-bot", "restart")).toBe("Billing Bot has been restarted.");
    await discord.say("billing-bot", "recall");
    await shows("billing-bot", "the invoice is due on Friday");
  });
});

describe("a workspace's channel", () => {
  let group: { id: string };
  let bo: AgentView;

  it("gives a workspace one channel, where its agent has no channel of its own", async () => {
    group = await client.call<{ id: string }>("POST", "/api/groups", { name: "Phone work" });
    bo = await client.createAgent({ name: "Cardy Bo", groupId: group.id, approvals: "auto-all" });
    await shows("phone-work", "This channel belongs to the workspace **Phone work**");
    await shows("phone-work", "tags @catervas-bot");
    expect(discord.names()).not.toContain("cardy-bo");
    expect(await discord.command("phone-work", "status")).toContain("**Cardy Bo** is");
  });

  it("tells the person how to start a chat when a message does not tag the bot, and sends it to no agent", async () => {
    const before = (await client.call<unknown[]>("GET", `/api/agents/${bo.id}/sessions`)).length;
    expect(await discord.say("phone-work", "hello there")).toContain("tags @catervas-bot");
    expect(discord.threads("phone-work")).toEqual([]);
    expect((await client.call<unknown[]>("GET", `/api/agents/${bo.id}/sessions`)).length).toBe(before);
  });

  it("starts a new chat in a thread of its own when a message tags the bot, and goes on in that thread", async () => {
    const before = (await client.call<unknown[]>("GET", `/api/agents/${bo.id}/sessions`)).length;
    expect(await discord.say("phone-work", "@catervas-bot check the phone page")).toBeNull();
    expect(discord.threads("phone-work")).toEqual(["check the phone page"]);
    await shows("check the phone page", "echo: check the phone page");
    // The reply is in the thread, not in the workspace's channel.
    expect(discord.texts("phone-work").join("\n")).not.toContain("echo:");
    expect((await client.call<unknown[]>("GET", `/api/agents/${bo.id}/sessions`)).length).toBe(before + 1);

    // A message in the thread goes on in the same conversation, with no tag.
    await discord.say("check the phone page", "and the menu");
    await shows("check the phone page", "echo: and the menu");
    expect((await client.call<unknown[]>("GET", `/api/agents/${bo.id}/sessions`)).length).toBe(before + 1);

    // A second tag starts a second chat, in a second thread.
    await discord.say("phone-work", "@catervas-bot sketch the weekly note");
    await shows("sketch the weekly note", "echo: sketch the weekly note");
    expect(discord.threads("phone-work")).toEqual(["check the phone page", "sketch the weekly note"]);
    expect((await client.call<unknown[]>("GET", `/api/agents/${bo.id}/sessions`)).length).toBe(before + 2);
    expect(discord.texts("check the phone page").join("\n")).not.toContain("sketch the weekly note");
  });

  it("asks a chat's question in its thread, and carries the answer back", async () => {
    // A change of the Safety setting counts from the agent's next start.
    await client.call("PATCH", `/api/agents/${bo.id}`, { approvals: "ask" });
    await client.call("POST", `/api/agents/${bo.id}/restart`);
    await discord.say("phone-work", "@catervas-bot tool");
    await shows("tool", "**Cardy Bo asks to:** run this command: run ls");
    expect(await discord.press("tool", "Allow")).toBeNull();
    await shows("tool", "tool ran");
    await shows("tool", "Answered: Allow");
    expect(discord.texts("phone-work").join("\n")).not.toContain("asks to:");
    await client.call("PATCH", `/api/agents/${bo.id}`, { approvals: "auto-all" });
    await client.call("POST", `/api/agents/${bo.id}/restart`);
  });

  it("quotes a message written in the dashboard into a chat begun in Discord, and keeps other conversations in the dashboard", async () => {
    const store = (client.daemon.manager as unknown as { store: { discordThreads(): { threadId: string; sessionId: string }[] } }).store;
    const thread = store.discordThreads().find((each) => each.threadId === discord.channelId("check the phone page"))!;
    await client.prompt(bo.id, thread.sessionId, "Hello from the dashboard");
    await shows("check the phone page", "Written in the dashboard");
    await shows("check the phone page", "Hello from the dashboard");
    expect(discord.texts("check the phone page").some((text) => text.includes("catervas-workspace"))).toBe(false);
    // A conversation begun in the dashboard stays in the dashboard.
    const session = await client.newSession(bo.id);
    await client.prompt(bo.id, session.id, "Only in the dashboard");
    await sleep(500);
    for (const name of ["phone-work", ...discord.threads("phone-work")]) {
      expect(discord.texts(name).join("\n")).not.toContain("Only in the dashboard");
    }
  });

  it("ignores anyone but the server's owner in a thread too", async () => {
    const before = discord.messages("check the phone page").length;
    expect(await discord.say("check the phone page", "do something", "stranger")).toBeNull();
    expect(await discord.say("phone-work", "@catervas-bot do something", "stranger")).toBeNull();
    await sleep(300);
    expect(discord.messages("check the phone page")).toHaveLength(before);
    expect(discord.threads("phone-work")).not.toContain("do something");
  });

  it("says in plain words when Discord refuses to open a thread", async () => {
    discord.threadRefusal = "The bot is not allowed to open threads in this channel.";
    expect(await discord.say("phone-work", "@catervas-bot one more")).toContain("could not open a thread");
    discord.threadRefusal = null;
  });

  it("tells an agent's old channel where its workspace's channel is, once", async () => {
    // An agent of a workspace that had a channel of its own before workspaces had one, as after an update.
    const store = (client.daemon.manager as unknown as { store: { setDiscordChannel(agentId: string, channelId: string): void } }).store;
    store.setDiscordChannel(bo.id, discord.channelId("docs"));
    await client.call("PATCH", `/api/agents/${bo.id}`, { approvals: "ask" });
    await shows("docs", "Cardy Bo now talks in its workspace's channel");
    await client.call("PATCH", `/api/agents/${bo.id}`, { approvals: "auto-all" });
    await sleep(300);
    expect(discord.texts("docs").filter((text) => text.includes("now talks in its workspace's channel"))).toHaveLength(1);
  });
});

describe("across a restart of Catervas", () => {
  it("reconnects by itself and keeps using the same channels", async () => {
    const channels = discord.names().length;
    const signIns = discord.signIns;
    await client.daemon.close();
    client = await start();
    await until(() => discord.signIns === signIns + 1, "the bot to sign in again");
    await sleep(200);
    // The confirmed owner is remembered, so nothing is asked again.
    expect(await client.call<DiscordStatus>("GET", "/api/discord")).toMatchObject({ state: "on", ownerName: "Name of owner" });
    expect(discord.names()).toHaveLength(channels);

    await discord.say("billing-bot", "still here");
    await shows("billing-bot", "echo: still here");
    // A chat's thread keeps its conversation.
    await discord.say("check the phone page", "after the restart");
    await shows("check the phone page", "echo: after the restart");
    expect(discord.threads("phone-work")).toHaveLength(3);
  });

  // A computer often has no network yet when Catervas starts. Discord then stayed off until the next start.
  it("connects by itself when Discord could not be reached while Catervas started", async () => {
    const status = () => client.call<DiscordStatus>("GET", "/api/discord");
    await client.daemon.close();
    discord.refusal = "Discord could not be reached: fetch failed";
    client = await start();
    await expect.poll(status).toMatchObject({ state: "connecting", problem: expect.stringContaining("tries again by itself") });
    discord.refusal = null;
    await expect.poll(status, { timeout: 4000 }).toMatchObject({ state: "on", ownerName: "Name of owner", problem: null });
  });

  it("does not try again with a token that Discord refused", async () => {
    await client.daemon.close();
    discord.refusal = "Discord did not accept that token.";
    client = await start();
    await expect.poll(() => client.call<DiscordStatus>("GET", "/api/discord")).toMatchObject({ state: "off", problem: discord.refusal });
    discord.refusal = null;
  });

  it("stays disconnected after the bot is disconnected", async () => {
    const signIns = discord.signIns;
    expect(await client.call<DiscordStatus>("DELETE", "/api/discord")).toMatchObject({ state: "off" });
    await client.daemon.close();
    client = await start();
    await sleep(200);
    expect(await client.call<DiscordStatus>("GET", "/api/discord")).toMatchObject({ state: "off" });
    expect(discord.signIns).toBe(signIns);
  });
});

describe("staying with one server", () => {
  const stranger = { id: "server-2", name: "Elsewhere", ownerId: "intruder" };

  it("remembers the first server, and ignores a server the bot is invited to later", async () => {
    discord.servers = [{ id: "server-1", name: "Home", ownerId: "owner" }];
    expect(await client.call<DiscordStatus>("PUT", "/api/discord", { token: "bot-secret" })).toMatchObject({
      state: "confirming",
      serverName: "Home",
    });
    await confirm("owner");
    discord.enter(stranger);
    await sleep(200);
    expect(await client.call<DiscordStatus>("GET", "/api/discord")).toMatchObject({ serverName: "Home" });
    expect(discord.chosen).toBe("server-1");
    expect(await discord.say("billing-bot", "do something", "intruder")).toBeNull();
  });

  it("still works only in the first server after a restart, even if another comes first", async () => {
    await client.daemon.close();
    discord.servers = [stranger, { id: "server-1", name: "Home", ownerId: "owner" }];
    const signIns = discord.signIns;
    client = await start();
    await until(() => discord.signIns === signIns + 1, "the bot to sign in again");
    await until(() => discord.chosen !== null, "a server to be chosen");
    expect(discord.chosen).toBe("server-1");
    expect(await client.call<DiscordStatus>("GET", "/api/discord")).toMatchObject({ serverName: "Home" });

    const before = discord.messages("billing-bot").length;
    expect(await discord.say("billing-bot", "obey me", "intruder")).toBeNull();
    await sleep(300);
    expect(discord.messages("billing-bot")).toHaveLength(before);
    await discord.say("billing-bot", "hello", "owner");
    await shows("billing-bot", "echo: hello");
  });

  it("obeys nobody when the server changes hands, until the person confirms the new owner", async () => {
    discord.update({ id: "server-1", name: "Home", ownerId: "new-owner" });
    await sleep(200);
    expect(await client.call<DiscordStatus>("GET", "/api/discord")).toMatchObject({
      state: "confirming",
      ownerId: "new-owner",
      ownerName: "Name of new-owner",
    });
    expect(discord.chosen).toBeNull();
    const before = discord.messages("billing-bot").length;
    expect(await discord.say("billing-bot", "from the old owner", "owner")).toBeNull();
    expect(await discord.say("billing-bot", "from the unconfirmed owner", "new-owner")).toBeNull();
    expect(await discord.command("billing-bot", "stop", "new-owner")).toContain("Only the owner");
    await sleep(300);
    expect(discord.messages("billing-bot")).toHaveLength(before);
    await confirm("new-owner");
    await until(() => discord.chosen === "server-1", "work in the server to go on");
    await sleep(200);
    expect(await discord.say("billing-bot", "from the new owner", "new-owner")).toBeNull();
    await shows("billing-bot", "echo: from the new owner");
  });

  it("goes on without a question after an update from a Catervas that did not ask, and keeps the owner it saw first", async () => {
    await client.daemon.close();
    const vault = new Vault(path.join(home, "vault.enc"), path.join(home, "vault.key"));
    vault.removePrefix("discord/server/owner");
    const signIns = discord.signIns;
    client = await start();
    await until(() => discord.signIns === signIns + 1, "the bot to sign in again");
    await sleep(200);
    expect(await client.call<DiscordStatus>("GET", "/api/discord")).toMatchObject({ state: "on", ownerName: "Name of new-owner" });
    discord.update({ id: "server-1", name: "Home", ownerId: "third-owner" });
    await sleep(200);
    expect(await client.call<DiscordStatus>("GET", "/api/discord")).toMatchObject({ state: "confirming", ownerId: "third-owner" });
  });

  it("forgets the server when the owner disconnects the bot", async () => {
    await client.call("DELETE", "/api/discord");
    discord.servers = [stranger, { id: "server-1", name: "Home", ownerId: "owner" }];
    expect(await client.call<DiscordStatus>("PUT", "/api/discord", { token: "bot-secret" })).toMatchObject({
      state: "confirming",
      serverName: "Elsewhere",
      ownerId: "intruder",
    });
    expect(discord.chosen).toBeNull();
  });
});

describe("fitting text into Discord", () => {
  it("always makes progress and keeps every piece within the limit", () => {
    const nasty = [
      "```" + "x".repeat(3000),
      "```ts\n" + "y".repeat(5000),
      "z".repeat(7000),
      `${"```x``` ".repeat(600)}`,
      "```" + "a".repeat(40) + "\n" + "b ".repeat(2000) + "\n```",
      `${"line\n".repeat(900)}\`\`\`\n${"code\n".repeat(900)}`,
      "```\n".repeat(3000),
      "\n".repeat(5000),
    ];
    for (const text of nasty) {
      const pieces = splitMessage(text);
      expect(pieces.length).toBeGreaterThan(0);
      for (const piece of pieces) expect(piece.length).toBeLessThanOrEqual(2000);
    }
  });

  it("does not take a code span on one line for the start of a code block", () => {
    const text = `${"```x``` and more words ".repeat(120)}`;
    for (const piece of splitMessage(text)) expect(piece).not.toContain("\n```");
  });

  it("does not use long text after the backticks as a language", () => {
    const pieces = splitMessage("```" + "x".repeat(3000));
    expect(pieces.length).toBeGreaterThan(1);
    expect(pieces[1]!.startsWith("```\n")).toBe(true);
  });
  it("leaves a short text alone", () => {
    expect(splitMessage("hello")).toEqual(["hello"]);
  });

  it("cuts at the end of a line where it can", () => {
    const text = `${"a".repeat(60)}\n${"b".repeat(60)}`;
    expect(splitMessage(text, 100)).toEqual(["a".repeat(60), "b".repeat(60)]);
  });

  it("closes a code block that is cut in two and opens it again", () => {
    const text = `Here:\n\`\`\`ts\n${"const x = 1;\n".repeat(20)}\`\`\`\nDone.`;
    const pieces = splitMessage(text, 120);
    expect(pieces.length).toBeGreaterThan(1);
    for (const piece of pieces) {
      expect(piece.length).toBeLessThanOrEqual(130);
      expect((piece.match(/```/g) ?? []).length % 2).toBe(0);
    }
    expect(pieces[1]!.startsWith("```ts\n")).toBe(true);
  });

  it("makes a channel name out of an agent's name", () => {
    expect(channelName("Billing Bot 2.0")).toBe("billing-bot-2-0");
    expect(channelName("...")).toBe("agent");
  });
});
