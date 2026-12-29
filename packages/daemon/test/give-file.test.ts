import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ACCEPTED_ATTACHMENTS, agentPaths, type StoredEvent } from "@catervas/core";
import { samples } from "../../core/test/samples.js";
import { attachmentNote } from "../src/attachments.js";
import { downloadDisposition, MAX_FILE_BYTES } from "../src/files.js";
import { isGiveFileToolName } from "../src/manager.js";
import { startDaemon, WORKSPACE_CONNECTOR, type AgentView, type GroupView, type SessionView } from "../src/index.js";
import { workspaceInstructions, workspaceTools } from "../src/workspace-mcp.js";
import { Client, tempHome } from "./helpers.js";

let home: string;
let client: Client;
let launch: GroupView;
let agent: AgentView;
let folder: string;

interface Server {
  name: string;
  url: string;
  headers: { name: string; value: string }[];
}

/** The workspace connector as one conversation of the agent's harness was given it. */
async function serverOf(sessionId: string): Promise<Server> {
  const servers = JSON.parse(await client.ask(agent.id, sessionId, "connectors")) as Server[];
  return servers.find((each) => each.name === WORKSPACE_CONNECTOR)!;
}

/** Call a workspace tool with the headers given, as a harness would. A refusal comes back as `{ error }`. */
async function call(server: Server, name: string, args: Record<string, unknown>, headers = server.headers): Promise<{ text?: string; error?: string }> {
  const response = await fetch(server.url, {
    method: "POST",
    headers: { "content-type": "application/json", ...Object.fromEntries(headers.map((header) => [header.name, header.value])) },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const result = (await response.json()).result;
  const text = result.content[0].text as string;
  return result.isError ? { error: text } : { text };
}

const given = (events: StoredEvent[], sessionId: string) =>
  events.filter((stored) => stored.sessionId === sessionId && stored.event.type === "file.given").map((stored) => stored.event as Extract<StoredEvent["event"], { type: "file.given" }>);

async function download(fileId: string, query = "?download") {
  return fetch(`${client.daemon.url}/api/groups/${launch.id}/files/${fileId}${query}`, { headers: { authorization: `Bearer ${client.daemon.token}` } });
}

beforeAll(async () => {
  home = tempHome();
  client = new Client(await startDaemon({ home, port: 0 }));
  launch = await client.call("POST", "/api/groups", { name: "launch" });
  agent = await client.createAgent({ name: "alice", groupId: launch.id });
  folder = agentPaths(agent.id, home).workspace;
  fs.mkdirSync(folder, { recursive: true });
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("the conversation a call to the workspace connector comes from", () => {
  it("is given to each conversation's connector as its own id", async () => {
    const first = await client.newSession(agent.id);
    const second = await client.newSession(agent.id);
    const header = async (session: SessionView) =>
      (await serverOf(session.id)).headers.find((each) => each.name.toLowerCase() === "x-catervas-conversation")?.value;
    expect(await header(first)).toBe(first.id);
    expect(await header(second)).toBe(second.id);
  });
});

describe("give_file", () => {
  it("is offered to an agent in a workspace, and asks nobody", async () => {
    expect(workspaceTools().some((tool) => tool.name === "give_file")).toBe(true);
    expect(workspaceInstructions()).toMatch(/give_file/);
    expect(isGiveFileToolName("mcp__catervas-workspace__give_file")).toBe(true);
    expect(isGiveFileToolName("mcp__catervas-workspace__delete_item")).toBe(false);
    expect(isGiveFileToolName("mcp__other__give_file")).toBe(false);
    expect(isGiveFileToolName(undefined)).toBe(false);
  });

  it("hands back a changed workbook from start to finish, and leaves the person's file as it was", async () => {
    // The person attaches budget.xlsx to a message.
    const original = samples.xlsx();
    const uploaded = await fetch(`${client.daemon.url}/api/agents/${agent.id}/uploads?name=budget.xlsx`, {
      method: "POST",
      headers: { authorization: `Bearer ${client.daemon.token}`, "content-type": "application/octet-stream" },
      body: original,
    }).then((response) => response.json() as Promise<{ id: string }>);
    const session = await client.newSession(agent.id);
    await client.call("POST", `/api/agents/${agent.id}/sessions/${session.id}/prompt`, { text: "Add a column with the yearly total", uploads: [uploaded.id] });
    const sent = await client.waitForEvents(agent.id, (all) => all.some((stored) => stored.sessionId === session.id && stored.event.type === "turn.end"));
    const note = sent.filter((stored) => stored.sessionId === session.id && stored.event.type === "message.delta" && stored.event.role === "user").map((stored) => (stored.event as { text: string }).text).join("");
    expect(note).toMatch(/give it to the person with give_file/);
    const saved = /- budget\.xlsx \([^)]+\): (.+)$/m.exec(note)![1]!;
    const savedHere = path.join(folder, path.relative(agentPaths(agent.id, home).workspace, saved));

    // The agent saves its result beside the original and gives it, through its harness.
    const edited = samples.xlsx({ "xl/worksheets/sheet1.xml": "<worksheet>yearly total</worksheet>" });
    const result = path.join(path.dirname(savedHere), "budget (edited).xlsx");
    fs.writeFileSync(result, edited);
    const relative = path.relative(folder, result);
    const answer = await client.ask(agent.id, session.id, `workspace-tool give_file {"path":${JSON.stringify(relative)},"note":"Added a column with the yearly total."}`);
    expect(answer).toMatch(/can now download budget \(edited\)\.xlsx/);

    const cards = given(await client.events(agent.id), session.id);
    expect(cards).toEqual([
      expect.objectContaining({ groupId: launch.id, name: "budget (edited).xlsx", bytes: edited.length, note: "Added a column with the yearly total.", fileType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }),
    ]);

    // The download is a download, under the file's name, with the bytes the agent gave.
    const got = await download(cards[0]!.fileId);
    expect(got.status).toBe(200);
    expect(got.headers.get("content-disposition")).toMatch(/^attachment; filename="budget \(edited\)\.xlsx"/);
    expect(got.headers.get("x-content-type-options")).toBe("nosniff");
    expect(Buffer.from(await got.arrayBuffer()).equals(Buffer.from(edited))).toBe(true);
    // Without asking for a download, a file that is not a picture is still saved and never shown.
    expect((await download(cards[0]!.fileId, "")).headers.get("content-disposition")).toMatch(/^attachment;/);
    // The person's own file is unchanged.
    expect(Buffer.from(fs.readFileSync(savedHere)).equals(Buffer.from(original))).toBe(true);
    // Nobody was asked.
    expect((await client.events(agent.id)).some((stored) => stored.sessionId === session.id && stored.event.type === "permission.request")).toBe(false);
  });

  it("keeps a copy as it was when given, and a new copy each time", async () => {
    const session = await client.newSession(agent.id);
    const server = await serverOf(session.id);
    fs.writeFileSync(path.join(folder, "notes.md"), "first");
    expect((await call(server, "give_file", { path: "notes.md" })).text).toMatch(/notes\.md/);
    fs.writeFileSync(path.join(folder, "notes.md"), "second, and longer");
    await call(server, "give_file", { path: "notes.md" });
    const cards = given(await client.events(agent.id), session.id);
    expect(cards).toHaveLength(2);
    expect(cards[0]!.fileId).not.toBe(cards[1]!.fileId);
    expect(await (await download(cards[0]!.fileId)).text()).toBe("first");
    expect(await (await download(cards[1]!.fileId)).text()).toBe("second, and longer");
    // A note that runs over lines is made one line; none at all is null.
    expect(cards[0]!.note).toBeNull();
  });

  it("tells the agent every kind it can give, apart from second endings of one kind", () => {
    const words = workspaceTools().find((tool) => tool.name === "give_file")!.description;
    for (const { extension, group } of ACCEPTED_ATTACHMENTS) if ((group as string) !== "code" && (group as string) !== "archive") if (![".jpeg", ".mpeg"].includes(extension)) expect(words).toContain(extension);
  });

  it("gives a video, which is saved by the browser and never shown", async () => {
    const session = await client.newSession(agent.id);
    const server = await serverOf(session.id);
    fs.writeFileSync(path.join(folder, "clip (cut).mp4"), samples.mp4());
    await call(server, "give_file", { path: "clip (cut).mp4" });
    const [card] = given(await client.events(agent.id), session.id);
    const got = await download(card!.fileId, "");
    expect(got.headers.get("content-type")).toBe("video/mp4");
    expect(got.headers.get("content-disposition")).toMatch(/^attachment;/);
  });

  it("shows the file in the conversation the call came from, when two are open", async () => {
    const first = await client.newSession(agent.id);
    const second = await client.newSession(agent.id);
    const one = await serverOf(first.id);
    const two = await serverOf(second.id);
    fs.writeFileSync(path.join(folder, "a.txt"), "a");
    await call(two, "give_file", { path: "a.txt", note: "for the\nsecond one" });
    const events = await client.events(agent.id);
    expect(given(events, first.id)).toHaveLength(0);
    expect(given(events, second.id)).toEqual([expect.objectContaining({ name: "a.txt", note: "for the second one" })]);
    await call(one, "give_file", { path: "a.txt" });
    expect(given(await client.events(agent.id), first.id)).toHaveLength(1);
  });

  it("refuses, and keeps nothing, when the conversation cannot be known", async () => {
    const session = await client.newSession(agent.id);
    const server = await serverOf(session.id);
    fs.writeFileSync(path.join(folder, "b.txt"), "b");
    const before = (await client.call<unknown[]>("GET", `/api/groups/${launch.id}/files`)).length;
    const withoutHeader = server.headers.filter((each) => each.name.toLowerCase() !== "x-catervas-conversation");
    for (const headers of [withoutHeader, [...withoutHeader, { name: "X-Catervas-Conversation", value: "ses_nope" }], [...withoutHeader, { name: "X-Catervas-Conversation", value: "{{catervas-conversation}}" }]]) {
      expect((await call(server, "give_file", { path: "b.txt" }, headers)).error).toMatch(/cannot tell which conversation/);
    }
    expect(await client.call<unknown[]>("GET", `/api/groups/${launch.id}/files`)).toHaveLength(before);
  });

  it("refuses what cannot be given, with a sentence the agent can act on", async () => {
    const session = await client.newSession(agent.id);
    const server = await serverOf(session.id);
    const outside = path.join(home, "outside.pdf");
    fs.writeFileSync(outside, samples.pdf());
    fs.symlinkSync(outside, path.join(folder, "link.pdf"));
    fs.mkdirSync(path.join(folder, "reports.pdf"));
    fs.writeFileSync(path.join(folder, "program.pdf"), samples.program());
    fs.writeFileSync(path.join(folder, "archive.zip"), samples.docx());
    fs.writeFileSync(path.join(folder, "page.html"), "<script>alert(1)</script>");
    fs.writeFileSync(path.join(folder, "macros.xlsm"), samples.xlsx());
    fs.writeFileSync(path.join(folder, "hidden.xlsx"), samples.xlsx({ "xl/vbaProject.bin": "x" }));
    fs.writeFileSync(path.join(folder, "huge.pdf"), Buffer.alloc(MAX_FILE_BYTES + 1));
    fs.writeFileSync(path.join(folder, "empty.txt"), "");
    const before = (await client.call<unknown[]>("GET", `/api/groups/${launch.id}/files`)).length;
    const refused = async (file: string) => (await call(server, "give_file", { path: file })).error;
    expect(await refused(outside)).toMatch(/not inside your project folder/);
    expect(await refused(path.relative(folder, outside))).toMatch(/not inside your project folder/);
    expect(await refused("link.pdf")).toMatch(/not inside your project folder/);
    expect(await refused("reports.pdf")).toMatch(/is a folder/);
    expect(await refused("missing.pdf")).toMatch(/no file at/);
    expect(await refused("program.pdf")).toMatch(/ends in \.pdf, but the file inside is not a PDF file/);
    expect(await refused("archive.zip")).toMatch(/not a kind of file Catervas can give/);
    expect(await refused("page.html")).toMatch(/not a kind of file Catervas can give/);
    expect(await refused("macros.xlsm")).toMatch(/macros.*Save it as \.xlsx/);
    expect(await refused("hidden.xlsx")).toMatch(/macros/);
    expect(await refused("huge.pdf")).toMatch(/larger than 20 MB/);
    expect(await refused("empty.txt")).toMatch(/is empty/);
    expect(given(await client.events(agent.id), session.id)).toHaveLength(0);
    expect(await client.call<unknown[]>("GET", `/api/groups/${launch.id}/files`)).toHaveLength(before);
  });
});

describe("the note under a message that carried files", () => {
  const saved = [{ name: "budget.xlsx", bytes: 2048, relative: "attachments/abc/budget.xlsx" }] as Parameters<typeof attachmentNote>[0];

  it("tells an agent in a workspace to give a changed file back with give_file", () => {
    expect(attachmentNote(saved, "/work", true)).toMatch(/give it to the person with give_file\. Never overwrite/);
  });

  it("tells an agent in no workspace, which has no give_file, to say where the result is", () => {
    const note = attachmentNote(saved, "/work", false);
    expect(note).not.toMatch(/give_file/);
    expect(note).toMatch(/say in your reply where it is/);
  });
});

describe("the name a download is saved under", () => {
  it("is given plainly for old browsers and in full for the others", () => {
    expect(downloadDisposition("budget (edited).xlsx")).toBe(`attachment; filename="budget (edited).xlsx"; filename*=UTF-8''budget%20%28edited%29.xlsx`);
    expect(downloadDisposition('Résumé "final".pdf')).toBe(`attachment; filename="R_sum_ _final_.pdf"; filename*=UTF-8''R%C3%A9sum%C3%A9%20%22final%22.pdf`);
  });
});
