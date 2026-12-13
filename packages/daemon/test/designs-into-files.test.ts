import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import Database from "better-sqlite3";
import { afterAll, describe, expect, it, vi } from "vitest";
import { DB_NAME } from "@catervas/core";
import type { GroupView, WorkspaceFileSummary } from "../src/index.js";
import { readDesign } from "../src/designs-into-files.js";
import { Client, boot, tempHome } from "./helpers.js";

/*
 * Slides and creatives left Catervas (owner, 13 December 2026, card kcard_3e19ad0da1). At each start, every design
 * still kept becomes a PowerPoint file in the workspace's files, with its name, and the design goes only once its
 * file exists. A design that cannot become a file stays, and the error goes in the log.
 */

const homes: string[] = [];
afterAll(() => {
  for (const home of homes) fs.rmSync(home, { recursive: true, force: true });
});

/** A picture of one dot, as a PNG file. */
const DOT = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

const slides = (title: string, pictureId?: string) =>
  JSON.stringify({
    as: "slides",
    size: { w: 1920, h: 1080 },
    colours: [],
    pages: [
      {
        id: "pg_one",
        background: "#0C0E10",
        pieces: [
          { id: "pc_title", kind: "text", x: 100, y: 100, w: 1200, text: title, font: "geist", size: 80, weight: 700, color: "#FFFFFF", align: "left", lineHeight: 1.25 },
          { id: "pc_box", kind: "shape", x: 100, y: 400, w: 300, h: 200, shape: "box", fill: "#8FA396", border: null, borderWidth: 0, radius: 0 },
          { id: "pc_line", kind: "line", x1: 100, y1: 700, x2: 900, y2: 650, color: "#FFFFFF", thickness: 3 },
          ...(pictureId ? [{ id: "pc_dot", kind: "picture", x: 1400, y: 400, w: 400, h: 200, file: pictureId, fit: "fill", radius: 0 }] : []),
        ],
      },
      { id: "pg_two", background: "#E6E4DF", pieces: [{ id: "pc_more", kind: "text", x: 100, y: 100, w: 800, text: "Second slide" }] },
    ],
  });

/** Put designs into a stopped Catervas's database, as an earlier version kept them. */
function keepDesigns(home: string, groupId: string, designs: { id: string; name: string; content: string; folderId?: string | null }[]): void {
  const db = new Database(path.join(home, DB_NAME));
  for (const design of designs) {
    db.prepare(
      `INSERT INTO workspace_items (id, owner_id, group_id, folder_id, kind, name, content, revision, updated_by, created_at, updated_at) VALUES (?, 'owner', ?, ?, 'design', ?, ?, 1, NULL, ?, ?)`,
    ).run(design.id, groupId, design.folderId ?? null, design.name, design.content, Date.now(), Date.now());
  }
  db.close();
}

function designsLeft(home: string): string[] {
  const db = new Database(path.join(home, DB_NAME), { readonly: true });
  const ids = (db.prepare(`SELECT id FROM workspace_items WHERE kind = 'design' ORDER BY id`).all() as { id: string }[]).map((row) => row.id);
  db.close();
  return ids;
}

function tablesOf(home: string): string[] {
  const db = new Database(path.join(home, DB_NAME), { readonly: true });
  const names = (db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all() as { name: string }[]).map((row) => row.name);
  db.close();
  return names;
}

/** The files inside a zip (an Office file is one), read from its central directory. */
function unzip(bytes: Uint8Array): Map<string, Buffer> {
  const zip = Buffer.from(bytes);
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  const found = new Map<string, Buffer>();
  for (let index = 0; index < count; index++) {
    const method = zip.readUInt16LE(at + 10);
    const size = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const extra = zip.readUInt16LE(at + 30);
    const comment = zip.readUInt16LE(at + 32);
    const local = zip.readUInt32LE(at + 42);
    const name = zip.subarray(at + 46, at + 46 + nameLength).toString("utf8");
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const raw = zip.subarray(start, start + size);
    found.set(name, method === 8 ? zlib.inflateRawSync(raw) : raw);
    at += 46 + nameLength + extra + comment;
  }
  return found;
}

async function download(client: Client, groupId: string, fileId: string): Promise<Uint8Array> {
  const response = await fetch(`${client.daemon.url}/api/groups/${groupId}/files/${fileId}?download=1`, { headers: { authorization: `Bearer ${client.daemon.token}` } });
  expect(response.status).toBe(200);
  return new Uint8Array(await response.arrayBuffer());
}

async function addPicture(client: Client, groupId: string): Promise<{ id: string }> {
  const send = await fetch(`${client.daemon.url}/api/groups/${groupId}/files?name=dot.png`, {
    method: "POST",
    headers: { authorization: `Bearer ${client.daemon.token}`, "content-type": "image/png" },
    body: DOT,
  });
  expect(send.status).toBe(201);
  return (await send.json()) as { id: string };
}

describe("slides and creatives, after they left", () => {
  it("become PowerPoint files in the workspace's files at the next start, with their names, and the designs go", async () => {
    const home = tempHome();
    homes.push(home);
    let client: Client = await boot(home);
    const group = await client.call<GroupView>("POST", "/api/groups", { name: "Shop" });
    const dot = await addPicture(client, group.id);
    await client.daemon.close();

    keepDesigns(home, group.id, [
      { id: "dsn_launch", name: "Launch deck", content: slides("Open the shop in March", dot.id) },
      { id: "dsn_post", name: "Summer: post", content: slides("Summer sale") },
    ]);
    client = await boot(home);
    try {
      expect(designsLeft(home)).toEqual([]);
      const files = await client.call<WorkspaceFileSummary[]>("GET", `/api/groups/${group.id}/files`);
      const made = files.filter((file) => file.name.endsWith(".pptx")).sort((a, b) => a.name.localeCompare(b.name));
      // A name keeps its words; a mark a file name cannot hold becomes a space.
      expect(made.map((file) => file.name)).toEqual(["Launch deck.pptx", "Summer post.pptx"]);
      expect(made.every((file) => file.type === "application/vnd.openxmlformats-officedocument.presentationml.presentation")).toBe(true);
      const parts = unzip(await download(client, group.id, made[0]!.id));
      expect([...parts.keys()]).toEqual(expect.arrayContaining(["ppt/presentation.xml", "ppt/slides/slide1.xml", "ppt/slides/slide2.xml"]));
      const first = parts.get("ppt/slides/slide1.xml")!.toString("utf8");
      expect(first).toContain("Open the shop in March");
      expect(first).toContain('<a:srgbClr val="8FA396"/>');
      expect(parts.get("ppt/slides/slide2.xml")!.toString("utf8")).toContain("Second slide");
      // The picture the slide showed is in the file.
      const media = [...parts.keys()].filter((name) => name.startsWith("ppt/media/") && !name.endsWith("/"));
      expect(media).toHaveLength(1);
      expect(parts.get(media[0]!)!.equals(DOT)).toBe(true);
      // The one-dot picture is cut to fill its wide box, and the file carries the design's name.
      expect(first).toMatch(/<a:srcRect l="0" r="0" t="25000" b="25000"\/>/);
      expect(parts.get("docProps/core.xml")!.toString("utf8")).toContain("Launch deck");
      // The workspace lists no design any more, and its tables for asking an agent about one are gone.
      const view = (await client.call<GroupView[]>("GET", "/api/groups")).find((each) => each.id === group.id)!;
      expect(view.items.map((item) => item.kind as string)).not.toContain("design");
      expect(tablesOf(home)).not.toContain("design_conversations");

      // A second start makes no second file.
      await client.daemon.close();
      client = await boot(home);
      const again = await client.call<WorkspaceFileSummary[]>("GET", `/api/groups/${group.id}/files`);
      expect(again.filter((file) => file.name.endsWith(".pptx"))).toHaveLength(2);
    } finally {
      await client.daemon.close();
    }
  });

  it("keeps a design that cannot become a file, says why in the log, and tries again at the next start", async () => {
    const home = tempHome();
    homes.push(home);
    let client: Client = await boot(home);
    const group = await client.call<GroupView>("POST", "/api/groups", { name: "Studio" });
    await client.daemon.close();

    keepDesigns(home, group.id, [
      { id: "dsn_broken", name: "Broken", content: "{not json" },
      { id: "dsn_fine", name: "Fine", content: slides("Still here") },
    ]);
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      client = await boot(home);
      expect(designsLeft(home)).toEqual(["dsn_broken"]);
      expect(errors.mock.calls.map((call) => String(call[0])).some((line) => line.includes('"Broken" (dsn_broken)') && line.includes("The design is kept"))).toBe(true);
      const files = await client.call<WorkspaceFileSummary[]>("GET", `/api/groups/${group.id}/files`);
      expect(files.map((file) => file.name)).toEqual(["Fine.pptx"]);
      // The workspace still lists its other items, and never the design that waits.
      const view = (await client.call<GroupView[]>("GET", "/api/groups")).find((each) => each.id === group.id)!;
      expect(view.items.map((item) => item.kind as string)).not.toContain("design");

      // The next start tries again, and keeps it again.
      errors.mockClear();
      await client.daemon.close();
      client = await boot(home);
      expect(designsLeft(home)).toEqual(["dsn_broken"]);
      expect(errors.mock.calls.some((call) => String(call[0]).includes("dsn_broken"))).toBe(true);
    } finally {
      errors.mockRestore();
      await client.daemon.close();
    }
  });

  it("reads an old design with the editor's defaults, and refuses one without pages", () => {
    const read = readDesign(JSON.stringify({ size: { w: 1080, h: 1080 }, pages: [{ pieces: [{ kind: "text", text: "Hi" }, { kind: "unknown" }] }] }));
    expect(read.pages[0]!.background).toBe("#E6E4DF");
    expect(read.pages[0]!.pieces).toEqual([expect.objectContaining({ kind: "text", text: "Hi", font: "geist", size: 40, color: "#0C0E10" })]);
    expect(() => readDesign(JSON.stringify({ size: { w: 1080, h: 1080 }, pages: [] }))).toThrow(/no pages/);
    expect(() => readDesign("[]")).toThrow(/no page size/);
  });
});
