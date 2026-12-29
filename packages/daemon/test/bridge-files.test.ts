import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { agentPaths, MAX_ATTACHMENT_BYTES } from "@catervas/core";
import { samples } from "../../core/test/samples.js";
import { startDaemon, type AgentView, type GroupView, type SlackStatus } from "../src/index.js";
import { slackSurface } from "../src/slack.js";
import { FakeDiscord } from "./fakes.js";
import { FakeSlack, type FakeApp } from "./slack-fake.js";
import { Client, sleep, tempHome } from "./helpers.js";

let home: string;
let client: Client;
let slack: FakeSlack;
let discord: FakeDiscord;
let finance: GroupView;

/** A workspace of its own for each agent here: each is the agent the person talks to in it (owner, 26 November 2026). */
const workspace = (name: string) => client.call<GroupView>("POST", "/api/groups", { name });

async function until(done: () => boolean, what: string, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!done()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}.`);
    await sleep(20);
  }
}

const slackSays = (app: FakeApp, text: string) =>
  until(() => slack.said(app, "owner").some((each) => each.includes(text)), `"${text}" in Slack`);
const discordSays = (channel: string, text: string) =>
  until(() => discord.names().includes(channel) && discord.texts(channel).some((each) => each.includes(text)), `"${text}" in #${channel}`);

/** The files saved for an agent from messages, newest last, as paths inside its project folder. */
function attached(agent: AgentView): string[] {
  const folder = path.join(agentPaths(agent.id, home).workspace, "attachments");
  if (!fs.existsSync(folder)) return [];
  return fs
    .readdirSync(folder)
    .flatMap((each) => fs.readdirSync(path.join(folder, each)).filter((name) => name !== ".gitignore").map((name) => path.join(folder, each, name)))
    .sort((a, b) => fs.statSync(a).mtimeMs - fs.statSync(b).mtimeMs);
}

/** The agent's work on an attached workbook: a changed copy beside it, named as the agent's instructions say. */
function editBeside(original: string): { relative: string; bytes: Uint8Array } {
  const bytes = samples.xlsx({ "xl/worksheets/sheet1.xml": "<worksheet>yearly total</worksheet>" });
  const result = path.join(path.dirname(original), "budget (edited).xlsx");
  fs.writeFileSync(result, bytes);
  return { relative: path.relative(path.join(path.dirname(original), "..", ".."), result), bytes };
}

const giveLine = (relative: string, note: string) => `workspace-tool give_file {"path":${JSON.stringify(relative)},"note":${JSON.stringify(note)}}`;

async function pairedSlack(agent: AgentView, app: FakeApp): Promise<SlackStatus> {
  const connected = await client.call<SlackStatus>("PUT", `/api/agents/${agent.id}/slack`, { appToken: app.appToken, botToken: app.botToken });
  slack.dm(app, "owner", connected.pairingCode!);
  await slackSays(app, "Paired.");
  return connected;
}

beforeAll(async () => {
  slack = new FakeSlack();
  await slack.start();
  discord = new FakeDiscord();
  home = tempHome();
  client = new Client(
    await startDaemon({ home, port: 0, slack: slackSurface({ apiBase: `${slack.url}/api` }), discord: discord.factory, loadTimeoutMs: 3000 }),
  );
  finance = await client.call("POST", "/api/groups", { name: "Finance" });
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  await slack.stop();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("files through Slack", () => {
  it("asks Slack for the permissions to read and post files when the app is made", async () => {
    const agent = await client.createAgent({ name: "maker" });
    const status = await client.call<SlackStatus>("GET", `/api/agents/${agent.id}/slack`);
    const manifest = JSON.parse(decodeURIComponent(status.createUrl.split("manifest_json=")[1]!));
    expect(manifest.oauth_config.scopes.bot).toEqual(expect.arrayContaining(["files:read", "files:write"]));
    expect(status.files).toBeNull();
  });

  it("carries the budget example from a direct message and back", async () => {
    const agent = await client.createAgent({ name: "Ada", groupId: finance.id });
    const app = slack.addApp("Ada");
    expect((await pairedSlack(agent, app)).files).toBe(true);

    // The person sends budget.xlsx in a direct message; it is saved as a file from the chat would be.
    const original = samples.xlsx();
    slack.dmFiles(app, "owner", "Add a column with the yearly total", [{ name: "budget.xlsx", bytes: original }]);
    await slackSays(app, "give it to the person with give_file");
    const saved = attached(agent).find((each) => path.basename(each) === "budget.xlsx")!;
    expect(Buffer.from(fs.readFileSync(saved)).equals(Buffer.from(original))).toBe(true);
    // What the person typed is not repeated back into Slack as if it were written in the dashboard.
    expect(slack.said(app, "owner").some((each) => each.includes("Written in the dashboard"))).toBe(false);

    // The agent gives back its changed copy; it is posted in the direct message as an ordinary upload.
    const edited = editBeside(saved);
    slack.dm(app, "owner", giveLine(edited.relative, "Added a column with the yearly total."));
    await until(() => slack.uploads.some((each) => each.by === app.botToken), "the file in Slack");
    const posted = slack.uploads.find((each) => each.by === app.botToken)!;
    expect(posted).toMatchObject({ channel: `D-${app.botUserId}-owner`, name: "budget (edited).xlsx", comment: "Added a column with the yearly total." });
    expect(posted.bytes.equals(Buffer.from(edited.bytes))).toBe(true);
    expect(Buffer.from(fs.readFileSync(saved)).equals(Buffer.from(original))).toBe(true);
  });

  it("refuses a file Catervas does not accept with the chat's sentence, and passes on the rest", async () => {
    const agent = await client.createAgent({ name: "Bea", groupId: (await workspace("Reading")).id });
    const app = slack.addApp("Bea");
    await pairedSlack(agent, app);
    slack.dmFiles(app, "owner", "Read these", [
      { name: "program.pdf", bytes: samples.program() },
      { name: "huge.pdf", bytes: samples.pdf(), size: MAX_ATTACHMENT_BYTES + 1 },
      { name: "film.mp4", bytes: samples.mp4(), size: MAX_ATTACHMENT_BYTES + 1 },
      { name: "notes.md", bytes: samples.text("# Notes") },
    ]);
    await slackSays(app, `"program.pdf" was not passed on. That file's name ends in .pdf, but the file inside is not a PDF file`);
    await slackSays(app, `"huge.pdf" was not passed on. That file is larger than 20 MB`);
    // A larger video goes through the chat in Catervas, which does not hold it in memory.
    await slackSays(app, `"film.mp4" was not passed on. That file is larger than 20 MB, which is the most that can be attached. Open Catervas and attach it in the chat there, where a video can be up to 500 MB.`);
    await slackSays(app, "notes.md");
    expect(attached(agent).map((each) => path.basename(each))).toEqual(["notes.md"]);
  });

  it("with an app made before files, ignores files, says where to download the agent's file, and notices when approved again", async () => {
    const agent = await client.createAgent({ name: "Cy", groupId: (await workspace("Old app")).id });
    const app = slack.addApp("Cy");
    app.scopes = app.scopes.filter((scope) => !scope.startsWith("files:"));
    expect((await pairedSlack(agent, app)).files).toBe(false);
    expect((await client.call<SlackStatus>("GET", `/api/agents/${agent.id}/slack`)).files).toBe(false);

    // A file sent in Slack is left out, as before; what was typed still reaches the agent.
    slack.dmFiles(app, "owner", "only the words", [{ name: "budget.xlsx", bytes: samples.xlsx() }]);
    await slackSays(app, "echo: only the words");
    expect(attached(agent)).toEqual([]);

    // The agent's file is replaced by a sentence that says to open Catervas.
    const folder = agentPaths(agent.id, home).workspace;
    fs.writeFileSync(path.join(folder, "report.pdf"), samples.pdf());
    slack.dm(app, "owner", giveLine("report.pdf", "The report."));
    await slackSays(app, "Cy gave you report.pdf");
    await slackSays(app, "This Slack app has not been allowed to post files yet. Open Catervas to download it");
    expect(slack.uploads.some((each) => each.by === app.botToken)).toBe(false);

    // The person approves the app again with the new permissions; the settings see it at once.
    app.scopes.push("files:read", "files:write");
    expect((await client.call<SlackStatus>("GET", `/api/agents/${agent.id}/slack`)).files).toBe(true);
    slack.dm(app, "owner", giveLine("report.pdf", "Again."));
    await until(() => slack.uploads.some((each) => each.by === app.botToken), "the file in Slack");
  });
});

describe("files through Discord", () => {
  // A workspace's agent is talked to in a thread of the workspace's channel, begun by a message that tags the bot.
  const THREAD = "Add a column with the yearly total";

  it("carries the budget example from a channel and back", async () => {
    const agent = await client.createAgent({ name: "Dee", groupId: (await workspace("Discord budget")).id });
    discord.servers = [{ id: "server-1", name: "Home", ownerId: "owner" }];
    await client.call("PUT", "/api/discord", { token: "bot-secret" });
    await client.call("POST", "/api/discord/owner", { ownerId: "owner" });
    await discordSays("discord-budget", "This channel belongs to the workspace **Discord budget**");

    const original = samples.xlsx();
    expect(await discord.say("discord-budget", `@catervas-bot ${THREAD}`, "owner", [{ name: "budget.xlsx", bytes: original }])).toBeNull();
    await discordSays(THREAD, "give it to the person with give_file");
    const saved = attached(agent).find((each) => path.basename(each) === "budget.xlsx")!;
    expect(Buffer.from(fs.readFileSync(saved)).equals(Buffer.from(original))).toBe(true);

    const edited = editBeside(saved);
    await discord.say(THREAD, giveLine(edited.relative, "Added a column with the yearly total."));
    await until(() => discord.messages(THREAD).some((each) => each.file), "the file in Discord");
    const posted = discord.messages(THREAD).find((each) => each.file)!;
    expect(posted.content).toBe("Added a column with the yearly total.");
    expect(posted.file!.name).toBe("budget (edited).xlsx");
    expect(posted.file!.bytes.equals(Buffer.from(edited.bytes))).toBe(true);
    expect(Buffer.from(fs.readFileSync(saved)).equals(Buffer.from(original))).toBe(true);
  });

  it("answers a refused file with the chat's sentence", async () => {
    const answer = await discord.say(THREAD, "", "owner", [{ name: "archive.zip", bytes: samples.docx() }]);
    expect(answer).toMatch(/"archive\.zip" was not passed on\. Catervas accepts PDF, Word, Excel and PowerPoint files/);
  });

  it("says where to download the agent's file when the bot may not attach files", async () => {
    discord.uploadRefusal = "The bot is not allowed to attach files in this channel.";
    const agent = (await client.call<AgentView[]>("GET", "/api/agents")).find((each) => each.name === "Dee")!;
    fs.writeFileSync(path.join(agentPaths(agent.id, home).workspace, "plan.pdf"), samples.pdf());
    await discord.say(THREAD, giveLine("plan.pdf", "The plan."));
    await discordSays(THREAD, "Dee gave you plan.pdf");
    await discordSays(THREAD, "The bot is not allowed to attach files in this channel. Open Catervas to download it");
    discord.uploadRefusal = null;
  });
});
