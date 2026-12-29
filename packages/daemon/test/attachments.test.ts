import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MAX_ATTACHMENT_BYTES, agentPaths } from "@catervas/core";
import { UPLOAD_LIFETIME_MS, Uploads, attachmentNote } from "../src/attachments.js";
import { samples } from "../../core/test/samples.js";
import { Client, boot, tempHome } from "./helpers.js";

let home: string;
let client: Client;

beforeAll(async () => {
  home = tempHome();
  client = await boot(home);
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

interface Uploaded {
  id: string;
  name: string;
  bytes: number;
  group: string;
}

/** Upload one file for a message to this agent, as the chat does: raw bytes, the name in the address. */
async function upload(agentId: string, name: string, bytes: Uint8Array): Promise<Uploaded> {
  const response = await fetch(`${client.daemon.url}/api/agents/${agentId}/uploads?name=${encodeURIComponent(name)}`, {
    method: "POST",
    headers: { authorization: `Bearer ${client.daemon.token}`, "content-type": "application/octet-stream" },
    body: bytes,
  });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error ?? `HTTP ${response.status}`), { status: response.status });
  return data as Uploaded;
}

async function send(agentId: string, body: unknown): Promise<string> {
  const session = await client.newSession(agentId);
  const before = (await client.events(agentId)).length;
  await client.call("POST", `/api/agents/${agentId}/sessions/${session.id}/prompt`, body);
  const events = await client.waitForEvents(agentId, (all) =>
    all.slice(before).some((stored) => stored.sessionId === session.id && stored.event.type === "turn.end"),
  );
  return events
    .filter((stored) => stored.sessionId === session.id && stored.event.type === "message.delta" && stored.event.role === "assistant")
    .map((stored) => (stored.event.type === "message.delta" ? stored.event.text : ""))
    .join("");
}

const uploadsFolder = () => path.join(home, "uploads");

describe("a file attached to a message", () => {
  it("is uploaded on its own, saved in the agent's project folder when the message is sent, and named in the note", async () => {
    const agent = await client.createAgent();
    const bytes = samples.docx();
    const uploaded = await upload(agent.id, "Contract.docx", bytes);
    expect(uploaded).toMatchObject({ name: "Contract.docx", bytes: bytes.length, group: "document" });
    const reply = await send(agent.id, { text: "Summarise this", uploads: [uploaded.id] });
    const workspace = agentPaths(agent.id, home).workspace;
    const found = reply.match(/- Contract\.docx \((.+?)\): (\S+)/);
    expect(found).not.toBeNull();
    expect(found![1]).toBe(`${Math.round(bytes.length)} bytes`);
    expect(found![2]!.startsWith(path.join(workspace, "attachments") + path.sep)).toBe(true);
    expect(new Uint8Array(fs.readFileSync(found![2]!))).toEqual(bytes);
    expect(reply).toContain("Summarise this");
    expect(reply).toContain("Never overwrite the file the person sent.");
    expect(reply).toContain("Git ignores this file where it is.");
    // The waiting copy is gone once the message has been sent.
    expect(fs.readdirSync(uploadsFolder()).filter((name) => name.startsWith(uploaded.id))).toEqual([]);
  });

  it("stays out of git, so that a commit of everything never sends it to GitHub", async () => {
    const agent = await client.createAgent();
    const workspace = agentPaths(agent.id, home).workspace;
    const git = (...args: string[]) => execFileSync("git", args, { cwd: workspace, encoding: "utf8" });
    // The project's own folder of the same name, and a file that came before Catervas kept attached files out of git.
    fs.mkdirSync(path.join(workspace, "attachments", "0123abcd"), { recursive: true });
    fs.writeFileSync(path.join(workspace, "attachments", "0123abcd", "customers.csv"), "Ann,555");
    fs.writeFileSync(path.join(workspace, "attachments", "model.ts"), "export {};");
    await send(agent.id, { text: "Read it", uploads: [(await upload(agent.id, "contract.pdf", samples.pdf())).id] });
    expect(fs.readdirSync(path.join(workspace, "attachments"))).toHaveLength(3);
    git("init", "--quiet");
    git("add", "-A");
    expect(git("ls-files").split("\n").filter((file) => file.startsWith("attachments/"))).toEqual(["attachments/model.ts"]);
  });

  it("from before Catervas kept attached files out of git is kept out when the agent starts", async () => {
    const agent = await client.createAgent({ start: false });
    const workspace = agentPaths(agent.id, home).workspace;
    fs.mkdirSync(path.join(workspace, "attachments", "0123abcd"), { recursive: true });
    fs.writeFileSync(path.join(workspace, "attachments", "0123abcd", "customers.csv"), "Ann,555");
    await client.call("POST", `/api/agents/${agent.id}/start`);
    const git = (...args: string[]) => execFileSync("git", args, { cwd: workspace, encoding: "utf8" });
    git("init", "--quiet");
    git("add", "-A");
    expect(git("ls-files")).not.toContain("customers.csv");
  });

  it("can be any of the kinds, several in one message, with no words", async () => {
    const agent = await client.createAgent();
    const ids = [
      (await upload(agent.id, "a.pdf", samples.pdf())).id,
      (await upload(agent.id, "b.XLSX", samples.xlsx())).id,
      (await upload(agent.id, "c.pptx", samples.pptx())).id,
      (await upload(agent.id, "d.ppt", samples.olderOffice())).id,
      (await upload(agent.id, "e.csv", samples.text("a,b\n1,2\n"))).id,
      (await upload(agent.id, "f.jpg", samples.jpeg())).id,
    ];
    const reply = await send(agent.id, { text: "", uploads: ids });
    for (const name of ["a.pdf", "b.XLSX", "c.pptx", "d.ppt", "e.csv", "f.jpg"]) expect(reply).toContain(`- ${name} (`);
  });

  it("of several megabytes is accepted, and one over 20 MB is refused when it is uploaded", async () => {
    const agent = await client.createAgent();
    const large = new Uint8Array(8 * 1024 * 1024);
    large.set(samples.pdf());
    expect((await upload(agent.id, "large.pdf", large)).bytes).toBe(large.length);
    const tooLarge = new Uint8Array(21 * 1024 * 1024);
    tooLarge.set(samples.pdf());
    const sentence = "That file is larger than 20 MB, which is the most that can be attached.";
    await expect(upload(agent.id, "huge.pdf", tooLarge)).rejects.toMatchObject({ status: 413, message: sentence });
    // One byte over is refused in the same way.
    const justOver = new Uint8Array(MAX_ATTACHMENT_BYTES + 1);
    justOver.set(samples.pdf());
    await expect(upload(agent.id, "over.pdf", justOver)).rejects.toMatchObject({ status: 413, message: sentence });
    expect(fs.readdirSync(uploadsFolder()).filter((name) => !name.endsWith(".json") && !fs.existsSync(path.join(uploadsFolder(), `${name}.json`)))).toEqual([]);
  });

  it("can be a video of more than 20 MB, which reaches the agent's folder whole", async () => {
    const agent = await client.createAgent();
    const video = new Uint8Array(30 * 1024 * 1024).fill(7);
    video.set(samples.mp4());
    video[video.length - 1] = 9;
    const uploaded = await upload(agent.id, "Demo.mp4", video);
    expect(uploaded).toMatchObject({ name: "Demo.mp4", bytes: video.length, group: "video" });
    const reply = await send(agent.id, { text: "What happens here?", uploads: [uploaded.id] });
    const found = reply.match(/- Demo\.mp4 \(30 MB\): (\S+)/);
    expect(found).not.toBeNull();
    expect(Buffer.compare(fs.readFileSync(found![1]!), video)).toBe(0);
    expect(reply).toContain("ffmpeg");
    expect(fs.readdirSync(uploadsFolder()).filter((name) => name.startsWith(uploaded.id))).toEqual([]);
  });

  it("is refused when it is named as a video and is not one, and leaves nothing behind", async () => {
    const agent = await client.createAgent();
    const before = fs.existsSync(uploadsFolder()) ? fs.readdirSync(uploadsFolder()) : [];
    await expect(upload(agent.id, "clip.mp4", samples.program())).rejects.toMatchObject({ status: 400, message: expect.stringContaining("not an MP4 video file") });
    expect(fs.readdirSync(uploadsFolder())).toEqual(before);
  });

  it("is refused when its bytes are not the kind its name says, such as a program renamed to .pdf", async () => {
    const agent = await client.createAgent();
    await expect(upload(agent.id, "invoice.pdf", samples.program())).rejects.toMatchObject({
      status: 400,
      message: "That file's name ends in .pdf, but the file inside is not a PDF file, so it was not attached.",
    });
    await expect(upload(agent.id, "report.docx", samples.pdf())).rejects.toMatchObject({ status: 400 });
    await expect(upload(agent.id, "notes.md", samples.program())).rejects.toMatchObject({ status: 400 });
  });

  it("is refused when it is of a kind with macros, or holds macros under another name", async () => {
    const agent = await client.createAgent();
    await expect(upload(agent.id, "budget.xlsm", samples.xlsx({ "xl/vbaProject.bin": "x" }))).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining("Save it as .xlsx first"),
    });
    await expect(upload(agent.id, "budget.xlsx", samples.xlsx({ "xl/vbaProject.bin": "x" }))).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining("holds macros"),
    });
  });

  it("is refused when it is of a kind that is not accepted", async () => {
    const agent = await client.createAgent();
    await expect(upload(agent.id, "setup.exe", samples.program())).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining("Catervas accepts PDF, Word, Excel and PowerPoint files"),
    });
    await expect(upload(agent.id, "photos.zip", samples.docx())).rejects.toMatchObject({ status: 400 });
    expect(fs.existsSync(path.join(agentPaths(agent.id, home).workspace, "attachments"))).toBe(false);
  });

  it("never lets a name write outside the attachments folder", async () => {
    const agent = await client.createAgent();
    const uploaded = await upload(agent.id, "../../x.docx", samples.docx());
    const reply = await send(agent.id, { text: "hi", uploads: [uploaded.id] });
    const attachments = path.join(agentPaths(agent.id, home).workspace, "attachments");
    const where = reply.match(/- \.\.\/\.\.\/x\.docx \(.+?\): (\S+)/)![1]!;
    expect(path.resolve(where).startsWith(attachments + path.sep)).toBe(true);
    expect(path.basename(where)).toBe("x.docx");
    expect(fs.existsSync(path.join(home, "x.docx"))).toBe(false);
  });

  it("can be named in a message only to the agent it was uploaded for, and only once", async () => {
    const first = await client.createAgent();
    const second = await client.createAgent();
    const uploaded = await upload(first.id, "a.md", samples.text("A"));
    const session = await client.newSession(second.id);
    await expect(
      client.call("POST", `/api/agents/${second.id}/sessions/${session.id}/prompt`, { text: "hi", uploads: [uploaded.id] }),
    ).rejects.toMatchObject({ status: 400, message: expect.stringContaining("no longer waiting") });
    await expect(
      client.call("POST", `/api/agents/${second.id}/sessions/${session.id}/prompt`, { text: "hi", uploads: ["../../vault.key"] }),
    ).rejects.toMatchObject({ status: 400 });
    await send(first.id, { text: "hi", uploads: [uploaded.id] });
    const again = await client.newSession(first.id);
    await expect(
      client.call("POST", `/api/agents/${first.id}/sessions/${again.id}/prompt`, { text: "hi", uploads: [uploaded.id] }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it("leaves a message with nothing attached as it always was", async () => {
    const agent = await client.createAgent();
    const reply = await send(agent.id, { text: "hello there" });
    expect(reply).toContain("hello there");
    expect(reply).not.toContain("The person attached");
    const session = await client.newSession(agent.id);
    await expect(client.call("POST", `/api/agents/${agent.id}/sessions/${session.id}/prompt`, { text: "" })).rejects.toMatchObject({ status: 400 });
  });
});

describe("a file that arrives as a stream", () => {
  const folder = () => path.join(tempHome(), "uploads");
  async function* pieces(...parts: Uint8Array[]) {
    yield* parts;
  }

  it("is refused by the size it says it has, before any of it is read", async () => {
    const at = folder();
    let read = false;
    const body = (async function* () {
      read = true;
      yield samples.mp4();
    })();
    await expect(new Uploads(at).receive("ag_1", "film.mp4", body, 501 * 1024 * 1024)).rejects.toMatchObject({ status: 413, message: expect.stringContaining("500 MB") });
    expect(read).toBe(false);
  });

  it("is stopped at its kind's limit when it does not say its size", async () => {
    const at = folder();
    const piece = new Uint8Array(11 * 1024 * 1024);
    await expect(new Uploads(at).receive("ag_1", "a.pdf", pieces(samples.pdf(), piece, piece), undefined)).rejects.toMatchObject({ status: 413 });
    expect(fs.readdirSync(at)).toEqual([]);
  });

  it("leaves nothing behind when the sending stops part of the way", async () => {
    const at = folder();
    const cut = (async function* () {
      yield samples.mp4();
      throw Object.assign(new Error("aborted"), { code: "ECONNRESET" });
    })();
    await expect(new Uploads(at).receive("ag_1", "a.mp4", cut, undefined)).rejects.toMatchObject({ status: 400, message: expect.stringContaining("did not arrive whole") });
    expect(fs.readdirSync(at)).toEqual([]);
  });
});

describe("the note on attached files", () => {
  const saved = (name: string) => ({ name, relative: `attachments/1a/${name}`, bytes: 10 });

  it("says how to look at a video, and only when there is one", () => {
    expect(attachmentNote([saved("a.mp4"), saved("b.pdf")], "/work", true)).toMatch(/ffmpeg/);
    expect(attachmentNote([saved("b.pdf")], "/work", true)).not.toMatch(/ffmpeg/);
  });
});

describe("an upload no message used", () => {
  it("is removed after a day, and one from earlier today is kept", () => {
    const folder = path.join(tempHome(), "uploads");
    let now = 1_000_000_000_000;
    const uploads = new Uploads(folder, () => now);
    const old = uploads.take("ag_1", "old.md", samples.text("old"));
    now += UPLOAD_LIFETIME_MS - 60_000;
    const recent = uploads.take("ag_1", "recent.md", samples.text("recent"));
    now += 120_000;
    uploads.sweep();
    expect(() => uploads.claim("ag_1", [old.id])).toThrow(/no longer waiting/);
    expect(uploads.claim("ag_1", [recent.id]).map((file) => file.name)).toEqual(["recent.md"]);
    expect(fs.readdirSync(folder).sort()).toEqual([recent.id, `${recent.id}.json`].sort());
    fs.rmSync(path.dirname(folder), { recursive: true, force: true });
  });
});
