import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { StoredEvent } from "@catervas/core";
import { startDaemon, WORKSPACE_CONNECTOR, type AgentView, type Daemon, type GroupView, type WorkspaceItem } from "../src/index.js";
import { workspaceToolGuide } from "../src/briefing.js";
import { isGiveFileToolName } from "../src/manager.js";
import { StandInPeople, STAND_IN_HEADER } from "../src/sockets.js";
import { workspaceInstructions, workspaceTools } from "../src/workspace-mcp.js";
import { Client, tempHome } from "./helpers.js";

/**
 * A page exported on its own as a Word file or a PDF file (page-export.ts): through the dashboard's route and
 * through the agent tool export_page, with every kind of block a page holds. Set CATERVAS_EXPORT_SAMPLES to a folder
 * to keep the two files made from the test page there, to open and look at.
 */

let home: string;
let daemon: Daemon;
let owner: Client;
let group: GroupView;
let agent: AgentView;
let page: WorkspaceItem;
let inner: WorkspaceItem;
const ids: Record<string, string> = {};

// ---- Reading the files back -------------------------------------------------------------------------------------

/** One entry of a zip file, read through its central directory. */
function unzip(bytes: Buffer, name: string): Buffer | null {
  let end = bytes.length - 22;
  while (end >= 0 && bytes.readUInt32LE(end) !== 0x06054b50) end -= 1;
  const count = bytes.readUInt16LE(end + 10);
  let at = bytes.readUInt32LE(end + 16);
  for (let index = 0; index < count; index += 1) {
    const method = bytes.readUInt16LE(at + 10);
    const size = bytes.readUInt32LE(at + 20);
    const nameLength = bytes.readUInt16LE(at + 28);
    const extra = bytes.readUInt16LE(at + 30) + bytes.readUInt16LE(at + 32);
    const local = bytes.readUInt32LE(at + 42);
    const found = bytes.subarray(at + 46, at + 46 + nameLength).toString("utf8");
    if (found === name) {
      const start = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
      const data = bytes.subarray(start, start + size);
      return method === 0 ? data : zlib.inflateRawSync(data);
    }
    at += 46 + nameLength + extra;
  }
  return null;
}

/** The names of every entry of a zip file. */
function zipNames(bytes: Buffer): string[] {
  const names: string[] = [];
  let end = bytes.length - 22;
  while (end >= 0 && bytes.readUInt32LE(end) !== 0x06054b50) end -= 1;
  let at = bytes.readUInt32LE(end + 16);
  for (let index = 0; index < bytes.readUInt16LE(end + 10); index += 1) {
    const nameLength = bytes.readUInt16LE(at + 28);
    names.push(bytes.subarray(at + 46, at + 46 + nameLength).toString("utf8"));
    at += 46 + nameLength + bytes.readUInt16LE(at + 30) + bytes.readUInt16LE(at + 32);
  }
  return names;
}

/**
 * The words a PDF shows, read from its page streams. A font held in the file writes its letters as numbers, which
 * its ToUnicode map turns back into letters; Courier, built into every PDF reader, writes them as Western letters.
 */
function pdfText(bytes: Buffer): string {
  const source = bytes.toString("latin1");
  const objects = new Map<number, { dict: string; stream: Buffer | null }>();
  for (const found of source.matchAll(/(\d+) 0 obj\s*([\s\S]*?)endobj/g)) {
    const body = found[2]!;
    const streamAt = body.search(/stream\r?\n/);
    let stream: Buffer | null = null;
    let dict = body;
    if (streamAt >= 0) {
      dict = body.slice(0, streamAt);
      const start = found.index! + found[0].indexOf(body) + streamAt + body.slice(streamAt).indexOf("\n") + 1;
      const length = Number(/\/Length (\d+)/.exec(dict)![1]);
      const raw = bytes.subarray(start, start + length);
      stream = /FlateDecode/.test(dict) ? zlib.inflateSync(raw) : raw;
    }
    objects.set(Number(found[1]), { dict, stream });
  }
  // Each font's map from the numbers to letters.
  const maps = new Map<string, Map<number, string> | null>();
  for (const { dict } of objects.values()) {
    for (const fonts of dict.matchAll(/\/Font\s*<<([^>]*)>>/g)) {
      for (const font of fonts[1]!.matchAll(/\/(\w+) (\d+) 0 R/g)) {
        const fontObject = objects.get(Number(font[2]))!;
        const toUnicode = /\/ToUnicode (\d+) 0 R/.exec(fontObject.dict);
        if (!toUnicode) {
          maps.set(font[1]!, null);
          continue;
        }
        const cmap = objects.get(Number(toUnicode[1]))!.stream!.toString("latin1");
        const map = new Map<number, string>();
        const hexText = (hex: string) => String.fromCodePoint(...(hex.match(/.{4}/g) ?? []).map((part) => parseInt(part, 16)));
        for (const block of cmap.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
          for (const range of block[1]!.matchAll(/<([0-9a-f]+)>\s*<([0-9a-f]+)>\s*(\[[^\]]*\]|<[0-9a-f]+>)/gi)) {
            const from = parseInt(range[1]!, 16);
            const to = parseInt(range[2]!, 16);
            if (range[3]!.startsWith("[")) {
              [...range[3]!.matchAll(/<([0-9a-f]+)>/gi)].forEach((each, index) => map.set(from + index, hexText(each[1]!)));
            } else {
              const first = parseInt(range[3]!.slice(1, -1), 16);
              for (let code = from; code <= to; code += 1) map.set(code, String.fromCodePoint(first + code - from));
            }
          }
        }
        for (const block of cmap.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
          for (const pair of block[1]!.matchAll(/<([0-9a-f]+)>\s*<([0-9a-f]+)>/gi)) map.set(parseInt(pair[1]!, 16), hexText(pair[2]!));
        }
        maps.set(font[1]!, map);
      }
    }
  }
  const out: string[] = [];
  for (const { dict, stream } of objects.values()) {
    if (!stream || /\/Subtype|\/Type \/XObject|\/Length1|begincmap/.test(dict + stream.subarray(0, 200).toString("latin1"))) continue;
    const content = stream.toString("latin1");
    if (!/\bTf\b/.test(content)) continue;
    let font: Map<number, string> | null = null;
    for (const token of content.matchAll(/\/(\w+) [\d.]+ Tf|\[((?:[^\]\\]|\\.)*)\] TJ|<([0-9a-f]*)> Tj|\(((?:[^)\\]|\\.)*)\) Tj|\bET\b/gi)) {
      if (token[1] !== undefined) font = maps.get(token[1]) ?? null;
      else if (token[0] === "ET") out.push("\n");
      else {
        const pieces = token[2] !== undefined ? [...token[2].matchAll(/<([0-9a-f]*)>/gi)].map((each) => each[1]!) : token[3] !== undefined ? [token[3]] : [];
        for (const hex of pieces) {
          if (font) out.push((hex.match(/.{4}/g) ?? []).map((part) => font!.get(parseInt(part, 16)) ?? "?").join(""));
          else out.push(Buffer.from(hex, "hex").toString("latin1"));
        }
        if (token[4] !== undefined) out.push(token[4].replace(/\\(.)/g, "$1"));
      }
    }
  }
  return out.join("");
}

/** Words without any spaces, as a PDF may split a line anywhere. */
const squeezed = (text: string) => text.replace(/\s+/g, "");

/** A small PNG picture, made here, of two by two pixels. */
function tinyPng(): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(Buffer.concat([Buffer.from(type, "latin1"), data])));
    return Buffer.concat([length, Buffer.from(type, "latin1"), data, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(2, 0);
  header.writeUInt32BE(2, 4);
  header[8] = 8;
  header[9] = 2;
  const rows = Buffer.from([0, 255, 0, 0, 0, 0, 255, 0, 0, 255, 0, 255, 255, 255]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", zlib.deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}

/** A call to the daemon that answers with a file, as the browser makes it. */
async function fetchFile(route: string, person: string | null = null): Promise<{ status: number; headers: Headers; bytes: Buffer }> {
  const response = await fetch(daemon.url + route, { headers: person === null ? { authorization: `Bearer ${daemon.token}` } : { [STAND_IN_HEADER]: person } });
  return { status: response.status, headers: response.headers, bytes: Buffer.from(await response.arrayBuffer()) };
}

// ---- The page ---------------------------------------------------------------------------------------------------

const text = (value: string, styles: Record<string, unknown> = {}) => ({ type: "text", text: value, styles });

beforeAll(async () => {
  home = tempHome();
  daemon = await startDaemon({ home, port: 0, sockets: { identity: new StandInPeople({ omar: { email: "omar@example.com", name: "Omar" }, mallory: { email: "mallory@example.com", name: "Mallory" } }) } });
  owner = new Client(daemon);
  group = await owner.call<GroupView>("POST", "/api/groups", { name: "exports" });
  agent = await owner.createAgent({ name: "ada", groupId: group.id, approvals: "auto-all" });
  await owner.call("POST", `/api/groups/${group.id}/invitations`, { email: "omar@example.com", role: "member" });
  await owner.as("omar").call("GET", "/api/health");
  await owner.as("mallory").call("GET", "/api/health");

  const picture = await fetch(`${daemon.url}/api/groups/${group.id}/files?name=tiny.png`, {
    method: "POST",
    headers: { authorization: `Bearer ${daemon.token}`, "content-type": "image/png" },
    body: tinyPng(),
  }).then((response) => response.json() as Promise<{ id: string }>);
  ids.picture = picture.id;
  const linked = await owner.call<WorkspaceItem>("POST", `/api/groups/${group.id}/items`, { kind: "page", name: "Linked page" });
  page = await owner.call<WorkspaceItem>("POST", `/api/groups/${group.id}/items`, { kind: "page", name: "Quarterly report: Café", emoji: "📊" });
  inner = await owner.call<WorkspaceItem>("POST", `/api/groups/${group.id}/items`, { kind: "page", name: "Hidden inner page", parentId: page.id });
  const now = await owner.call<WorkspaceItem>("GET", `/api/items/${page.id}`);
  const blocks = [
    { type: "heading", props: { level: 1 }, content: [text("Overview")] },
    { type: "heading", props: { level: 2 }, content: [text("Details")] },
    { type: "heading", props: { level: 3 }, content: [text("Small print")] },
    {
      type: "paragraph",
      content: [
        text("Plain, "),
        text("bold words", { bold: true }),
        text(", "),
        text("italic words", { italic: true }),
        text(", "),
        text("underlined words", { underline: true }),
        text(", "),
        text("struck words", { strike: true }),
        text(", "),
        text("inline code", { code: true }),
        text(", "),
        { type: "link", href: "https://example.com/report", content: [text("a web link")] },
        text(", "),
        { type: "pageLink", props: { pageId: linked.id, name: "Linked page" } },
        text(", "),
        { type: "formula", props: { latex: "E = mc^2" } },
        text(" and "),
        { type: "link", href: "javascript:alert(1)", content: [text("an unsafe link")] },
      ],
    },
    { type: "paragraph", content: [text("Accents naïve façade, Arabic مرحبا, Chinese 你好, emoji 🚀 done")] },
    // An accent written as its own mark after the letter, and an invisible mark that sets the direction of text.
    { type: "paragraph", content: [text("Decomposed cafe\u0301, Greek αβγ, Cyrillic Жук, Polish łódź, Vietnamese Việt\u200E end")] },
    { type: "bulletListItem", content: [text("First bullet")], children: [{ type: "bulletListItem", content: [text("Nested bullet")] }] },
    { type: "bulletListItem", content: [text("Second bullet")] },
    { type: "numberedListItem", content: [text("Step one")], children: [{ type: "numberedListItem", content: [text("Step one part")] }] },
    { type: "numberedListItem", content: [text("Step two")] },
    { type: "paragraph", content: [text("Between the lists")] },
    { type: "numberedListItem", content: [text("Again from one")] },
    { type: "checkListItem", props: { checked: true }, content: [text("Done task")] },
    { type: "checkListItem", props: { checked: false }, content: [text("Open task")] },
    { type: "quote", content: [text("A quoted sentence")] },
    { type: "codeBlock", props: { language: "javascript" }, content: [text("const answer = 42;\n  return answer;")] },
    {
      type: "table",
      content: {
        type: "tableContent",
        headerRows: 1,
        rows: [
          { cells: [{ type: "tableCell", content: [text("Fruit")] }, { type: "tableCell", content: [text("Amount")] }] },
          { cells: [{ type: "tableCell", content: [text("Apples")] }, [text("3")]] },
        ],
      },
    },
    { type: "table", content: { type: "tableContent", headerRows: 1, rows: [{ cells: [[text("Only a header")], [text("Nothing under it")]] }] } },
    { type: "image", props: { url: `/api/groups/${group.id}/files/${picture.id}`, caption: "Tiny picture" } },
    { type: "image", props: { url: "https://example.com/elsewhere.png", caption: "A picture elsewhere" } },
    { type: "divider" },
    { type: "toggleListItem", content: [text("Toggle words")], children: [{ type: "paragraph", content: [text("Inside the toggle")] }] },
    // Pages stand alone since the links left: a save drops an inner-page block, and the export would leave it out too.
    { type: "page", props: { pageId: inner.id } },
    ...(((now.content as { blocks?: unknown[] | null }).blocks ?? []) as unknown[]),
    { type: "paragraph", content: [text("The end")] },
  ];
  await owner.call("PUT", `/api/items/${page.id}/content`, { content: { markdown: "", blocks }, revision: now.revision });
}, 30_000);

afterAll(async () => {
  await owner.destroyAll();
  await daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

/** What a Word file says: its main text, and the addresses of its links. */
function word(bytes: Buffer): { xml: string; links: string; names: string[] } {
  return { xml: unzip(bytes, "word/document.xml")!.toString("utf8"), links: unzip(bytes, "word/_rels/document.xml.rels")!.toString("utf8"), names: zipNames(bytes) };
}

function expectWordFile(bytes: Buffer) {
  expect(bytes.subarray(0, 2).toString("latin1")).toBe("PK");
  const { xml, links, names } = word(bytes);
  for (const words of ["📊 Quarterly report: Café", "Overview", "Details", "Small print", "bold words", "italic words", "underlined words", "struck words", "inline code", "a web link", "Linked page", "$E = mc^2$", "an unsafe link", "naïve façade", "مرحبا", "你好", "First bullet", "Nested bullet", "Step one part", "Again from one", "Done task", "Open task", "A quoted sentence", "const answer = 42;", "Fruit", "Apples", "Tiny picture", "A picture elsewhere", "Toggle words", "Inside the toggle", "The end"]) {
    expect(xml, words).toContain(words);
  }
  // The styles, the heading levels, the lists, the table and the checklist marks.
  expect(xml).toMatch(/<w:b\/>[\s\S]*bold words/);
  expect(xml).toMatch(/<w:strike\/>/);
  expect(xml).toMatch(/<w:u w:val="single"\/><\/w:rPr><w:t xml:space="preserve">underlined words/);
  expect(xml).toContain('w:val="Heading1"');
  expect(xml).toContain('w:val="Heading3"');
  expect(xml).toContain('w:val="Title"');
  expect(xml).toContain("<w:tbl>");
  expect(xml).toContain("<w:tblHeader/>");
  expect(xml).toContain("☑ ");
  expect(xml).toContain("☐ ");
  expect(xml).toContain("<w:numPr>");
  expect(xml).toContain("Consolas");
  // US Letter.
  expect(xml).toMatch(/<w:pgSz w:w="12240" w:h="15840"/);
  // A link to a web address is a real link; an unsafe one is only its words; the page inside is left out.
  expect(xml).toContain("<w:hyperlink");
  expect(links).toContain("https://example.com/report");
  expect(links).not.toContain("javascript");
  expect(xml).not.toContain("Hidden inner page");
  expect(xml).not.toContain(inner.id);
  // The workspace's picture is in the file.
  expect(names.some((name) => name.startsWith("word/media/"))).toBe(true);
}

function expectPdfFile(bytes: Buffer) {
  expect(bytes.subarray(0, 5).toString("latin1")).toBe("%PDF-");
  const shown = squeezed(pdfText(bytes));
  for (const words of ["Quarterly report: Café", "Overview", "Details", "Small print", "bold words", "italic words", "underlined words", "struck words", "inline code", "a web link", "Linked page", "$E = mc^2$", "an unsafe link", "naïve façade", "First bullet", "Nested bullet", "1.", "a.", "Step one part", "Again from one", "Done task", "Open task", "A quoted sentence", "const answer = 42;", "return answer;", "Fruit", "Apples", "Tiny picture", "A picture elsewhere", "Toggle words", "Inside the toggle", "The end"]) {
    expect(shown, words).toContain(squeezed(words));
  }
  // Each page's number and the number of pages, in the footer.
  expect(shown).toMatch(/1\/\d+/);
  expect(shown).not.toContain(squeezed("Hidden inner page"));
  // Letters the PDF's font lacks are each "�", emoji and invisible marks are left out, and accents are put together.
  expect(shown).toContain("Arabic�����,Chinese��,emojidone");
  expect(shown).toContain(squeezed("Decomposed café, Greek αβγ, Cyrillic Жук, Polish łódź, Vietnamese Việt end"));
  expect(shown).toContain("OnlyaheaderNothingunderit");
  const source = bytes.toString("latin1");
  // US Letter, a link to the web address only, and the picture.
  expect(source).toMatch(/\/MediaBox \[0 0 612 792\]/);
  expect(source).toContain("https://example.com/report");
  expect(source).not.toContain("javascript");
  expect(source).toContain("/Subtype /Image");
}

describe("exporting a page from the dashboard", () => {
  it("gives a Word file with every kind of block, under the page's name", async () => {
    const got = await fetchFile(`/api/items/${page.id}/export?format=docx`);
    expect(got.status).toBe(200);
    expect(got.headers.get("content-type")).toBe("application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    expect(got.headers.get("content-disposition")).toBe(`attachment; filename="Quarterly report Caf_.docx"; filename*=UTF-8''Quarterly%20report%20Caf%C3%A9.docx`);
    expect(Number(got.headers.get("content-length"))).toBe(got.bytes.length);
    expectWordFile(got.bytes);
    if (process.env.CATERVAS_EXPORT_SAMPLES) {
      fs.mkdirSync(process.env.CATERVAS_EXPORT_SAMPLES, { recursive: true });
      fs.writeFileSync(path.join(process.env.CATERVAS_EXPORT_SAMPLES, "Quarterly report Café.docx"), got.bytes);
    }
  });

  it("gives a PDF file with the same content, page numbers and a picture", async () => {
    const got = await fetchFile(`/api/items/${page.id}/export?format=pdf`);
    expect(got.status).toBe(200);
    expect(got.headers.get("content-type")).toBe("application/pdf");
    expect(got.headers.get("content-disposition")).toMatch(/^attachment; filename="Quarterly report Caf_\.pdf"; filename\*=UTF-8''Quarterly%20report%20Caf%C3%A9\.pdf$/);
    expectPdfFile(got.bytes);
    if (process.env.CATERVAS_EXPORT_SAMPLES) fs.writeFileSync(path.join(process.env.CATERVAS_EXPORT_SAMPLES, "Quarterly report Café.pdf"), got.bytes);
  });

  it("refuses an unknown format, a page that is not there and a page in the Deleted list", async () => {
    const wrong = await fetchFile(`/api/items/${page.id}/export?format=odt`);
    expect(wrong.status).toBe(400);
    expect(JSON.parse(wrong.bytes.toString("utf8")).error).toMatch(/"docx".*"pdf"/);
    expect((await fetchFile(`/api/items/${page.id}/export`)).status).toBe(400);
    expect((await fetchFile(`/api/items/page_nothing/export?format=pdf`)).status).toBe(404);
    const gone = await owner.call<WorkspaceItem>("POST", `/api/groups/${group.id}/items`, { kind: "page", name: "Old notes" });
    await owner.call("DELETE", `/api/items/${gone.id}`);
    for (const format of ["docx", "pdf"]) {
      const answer = await fetchFile(`/api/items/${gone.id}/export?format=${format}`);
      expect(answer.status).toBe(404);
      expect(JSON.parse(answer.bytes.toString("utf8")).error).toMatch(/Deleted list/);
    }
  });

  it("lets a Member export, and refuses a person outside the workspace", async () => {
    const member = await fetchFile(`/api/items/${page.id}/export?format=pdf`, "omar");
    expect(member.status).toBe(200);
    expect(member.bytes.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    const stranger = await fetchFile(`/api/items/${page.id}/export?format=pdf`, "mallory");
    expect(stranger.status).toBe(403);
    expect(JSON.parse(stranger.bytes.toString("utf8")).error).toBe("You are not in this workspace.");
  });

  it("exports a page with a picture that is not whole, writing that picture as its caption", async () => {
    // A picture is kept by its first bytes, so a file cut short after them is kept too.
    const broken = await fetch(`${daemon.url}/api/groups/${group.id}/files?name=broken.png`, {
      method: "POST",
      headers: { authorization: `Bearer ${daemon.token}`, "content-type": "image/png" },
      body: tinyPng().subarray(0, 40),
    }).then((response) => response.json() as Promise<{ id: string }>);
    const made = await owner.call<WorkspaceItem>("POST", `/api/groups/${group.id}/items`, { kind: "page", name: "Broken picture" });
    const now = await owner.call<WorkspaceItem>("GET", `/api/items/${made.id}`);
    const blocks = [
      { type: "paragraph", content: [text("Before")] },
      { type: "image", props: { url: `/api/groups/${group.id}/files/${broken.id}`, caption: "Cut short" } },
    ];
    await owner.call("PUT", `/api/items/${made.id}/content`, { content: { markdown: "", blocks }, revision: now.revision });
    const pdf = await fetchFile(`/api/items/${made.id}/export?format=pdf`);
    expect(pdf.status).toBe(200);
    expect(squeezed(pdfText(pdf.bytes))).toContain("BeforeCutshort");
    const docx = await fetchFile(`/api/items/${made.id}/export?format=docx`);
    expect(docx.status).toBe(200);
    expect(word(docx.bytes).xml).toContain("Cut short");
  });

  it("cuts a long name to 100 letters for the file, never inside an emoji", async () => {
    const name = `${"a".repeat(99)}📊 and more words after it`;
    const made = await owner.call<WorkspaceItem>("POST", `/api/groups/${group.id}/items`, { kind: "page", name });
    const got = await fetchFile(`/api/items/${made.id}/export?format=pdf`);
    expect(got.status).toBe(200);
    expect(got.headers.get("content-disposition")).toContain(`filename*=UTF-8''${"a".repeat(99)}%F0%9F%93%8A.pdf`);
  });

  it("exports an empty page as its name alone", async () => {
    const empty = await owner.call<WorkspaceItem>("POST", `/api/groups/${group.id}/items`, { kind: "page", name: "Empty" });
    const docx = await fetchFile(`/api/items/${empty.id}/export?format=docx`);
    expect(word(docx.bytes).xml).toContain("Empty");
    const pdf = await fetchFile(`/api/items/${empty.id}/export?format=pdf`);
    expect(squeezed(pdfText(pdf.bytes))).toContain("Empty");
  });
});

describe("export_page", () => {
  interface Server {
    url: string;
    headers: { name: string; value: string }[];
  }
  const serverOf = async (sessionId: string): Promise<Server> =>
    (JSON.parse(await owner.ask(agent.id, sessionId, "connectors")) as (Server & { name: string })[]).find((each) => each.name === WORKSPACE_CONNECTOR)!;
  const call = async (server: Server, name: string, args: Record<string, unknown>, headers = server.headers): Promise<{ text?: string; error?: string }> => {
    const response = await fetch(server.url, {
      method: "POST",
      headers: { "content-type": "application/json", ...Object.fromEntries(headers.map((header) => [header.name, header.value])) },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    });
    const result = (await response.json()).result;
    const said = result.content[0].text as string;
    return result.isError ? { error: said } : { text: said };
  };
  const given = (events: StoredEvent[], sessionId: string) =>
    events.filter((stored) => stored.sessionId === sessionId && stored.event.type === "file.given").map((stored) => stored.event as Extract<StoredEvent["event"], { type: "file.given" }>);
  const download = async (fileId: string) => (await fetchFile(`/api/groups/${group.id}/files/${fileId}?download`)).bytes;

  it("is offered to every agent in a workspace, named in its guide, and asks nobody", () => {
    expect(workspaceTools().some((tool) => tool.name === "export_page")).toBe(true);
    expect(workspaceInstructions()).toContain("export_page");
    expect(workspaceToolGuide().join("\n")).toContain("export_page");
    // A harness set to ask is answered yes by Catervas for it, as for give_file.
    expect(isGiveFileToolName("mcp__catervas-workspace__export_page")).toBe(true);
    expect(isGiveFileToolName("mcp__other__export_page")).toBe(false);
  });

  it("hands the person a Word file and a PDF file of a page, as file cards in the chat", async () => {
    const session = await owner.newSession(agent.id);
    const server = await serverOf(session.id);
    const docx = await call(server, "export_page", { page: "Quarterly report: Café", format: "docx", note: "For the board meeting." });
    expect(docx.text).toMatch(/can now download Quarterly report Café\.docx .*Word file of the page "Quarterly report: Café"/);
    const pdf = await call(server, "export_page", { page: page.id, format: "pdf" });
    expect(pdf.text).toMatch(/can now download Quarterly report Café\.pdf .*PDF file/);
    const cards = given(await owner.events(agent.id), session.id);
    expect(cards).toEqual([
      expect.objectContaining({ groupId: group.id, name: "Quarterly report Café.docx", note: "For the board meeting.", fileType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }),
      expect.objectContaining({ groupId: group.id, name: "Quarterly report Café.pdf", note: null, fileType: "application/pdf" }),
    ]);
    expectWordFile(await download(cards[0]!.fileId));
    expectPdfFile(await download(cards[1]!.fileId));

    // A picture an agent writes in Markdown is kept as a line of its own, and exported as the picture with its caption.
    const made = await call(server, "create_page", { name: "Picture notes", markdown: `Before.\n\n![Markdown picture](/api/groups/${group.id}/files/${ids.picture})\n\nAfter.` });
    expect(made.error).toBeUndefined();
    await call(server, "export_page", { page: "Picture notes", format: "docx" });
    await call(server, "export_page", { page: "Picture notes", format: "pdf" });
    const more = given(await owner.events(agent.id), session.id).slice(2);
    const wordFile = word(await download(more[0]!.fileId));
    expect(wordFile.xml).toContain("Markdown picture");
    expect(wordFile.xml).toContain("<w:drawing>");
    expect(wordFile.names.some((name) => name.startsWith("word/media/"))).toBe(true);
    const pdfFile = await download(more[1]!.fileId);
    expect(squeezed(pdfText(pdfFile))).toContain("Before.MarkdownpictureAfter.");
    expect(pdfFile.toString("latin1")).toContain("/Subtype /Image");
    // Nobody was asked.
    expect((await owner.events(agent.id)).some((stored) => stored.sessionId === session.id && stored.event.type === "permission.request")).toBe(false);
  });

  it("refuses an unknown format, a page in the Deleted list, and a call whose conversation is not known", async () => {
    const session = await owner.newSession(agent.id);
    const server = await serverOf(session.id);
    expect((await call(server, "export_page", { page: page.id, format: "odt" })).error).toMatch(/"docx".*"pdf"/);
    expect((await call(server, "export_page", { page: "No such page", format: "pdf" })).error).toMatch(/nothing called "No such page"/);
    const gone = await owner.call<WorkspaceItem>("POST", `/api/groups/${group.id}/items`, { kind: "page", name: "Thrown away" });
    await owner.call("DELETE", `/api/items/${gone.id}`);
    expect((await call(server, "export_page", { page: gone.id, format: "pdf" })).error).toMatch(/Deleted list/);
    const before = (await owner.call<unknown[]>("GET", `/api/groups/${group.id}/files`)).length;
    const withoutHeader = server.headers.filter((each) => each.name.toLowerCase() !== "x-catervas-conversation");
    expect((await call(server, "export_page", { page: page.id, format: "pdf" }, withoutHeader)).error).toMatch(/cannot tell which conversation/);
    expect(given(await owner.events(agent.id), session.id)).toHaveLength(0);
    expect(await owner.call<unknown[]>("GET", `/api/groups/${group.id}/files`)).toHaveLength(before);
  });
});
