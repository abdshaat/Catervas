import { env, runInDurableObject } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import { STAND_IN_HEADER } from "../../daemon/src/sockets.js";

/*
 * Slides and creatives left Catervas (owner, 13 December 2026). In the cloud, each time a workspace's object wakes,
 * every design it still keeps becomes a PowerPoint file in the workspace's files, and the design goes only once its
 * file exists. A design that cannot become a file stays, with the error in the log, and the next waking tries again.
 */

const worker = (exports as unknown as { default: Fetcher }).default;
const stubOf = (groupId: string) => env.WORKSPACES.get(env.WORKSPACES.idFromName(groupId));

async function call(method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> {
  const response = await worker.fetch(`https://catervas.test${path}`, {
    method,
    headers: { [STAND_IN_HEADER]: "ada", ...(body !== undefined && { "content-type": "application/json" }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return { status: response.status, body: text === "" ? undefined : JSON.parse(text) };
}

const slides = (title: string) =>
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
        ],
      },
    ],
  });

type Inside = { workspace: { store: unknown }; afterDesignsLeft(): Promise<void> };
const dbOf = (instance: unknown) => ((instance as Inside).workspace.store as { db: { prepare(sql: string): { run(...values: unknown[]): unknown; all(...values: unknown[]): unknown[] } } }).db;

describe("designs in the cloud, after slides and creatives left", () => {
  it("become PowerPoint files when the workspace's object wakes, and a broken one stays and is logged", async () => {
    const groupId = (await call("POST", "/api/groups", { name: "Old slides" })).body.id as string;
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await runInDurableObject(stubOf(groupId), async (instance) => {
        const db = dbOf(instance);
        const keep = db.prepare(
          `INSERT INTO workspace_items (id, owner_id, group_id, folder_id, kind, name, content, revision, updated_by, created_at, updated_at) VALUES (?, 'owner', ?, NULL, 'design', ?, ?, 1, NULL, ?, ?)`,
        );
        keep.run("dsn_launch", groupId, "Launch deck", slides("Launch"), 1, 1);
        keep.run("dsn_summer", groupId, "Summer post", slides("Summer"), 2, 2);
        keep.run("dsn_broken", groupId, "Broken", "{not json", 3, 3);
        await (instance as unknown as Inside).afterDesignsLeft();
        const left = (db.prepare(`SELECT id FROM workspace_items WHERE kind = 'design'`).all() as { id: string }[]).map((row) => row.id);
        expect(left).toEqual(["dsn_broken"]);
      });
      expect(logged.mock.calls.flat().join("\n")).toContain('Catervas could not make a PowerPoint file of the design "Broken" (dsn_broken)');
      const files = (await call("GET", `/api/groups/${groupId}/files`)).body as { name: string; type: string }[];
      expect(files.map((file) => file.name).sort()).toEqual(["Launch deck.pptx", "Summer post.pptx"]);
      expect(files[0]!.type).toBe("application/vnd.openxmlformats-officedocument.presentationml.presentation");
      // The broken design is hidden from the workspace's items, and the next waking tries it again and keeps it.
      const view = await call("GET", "/api/groups");
      expect(view.status).toBe(200);
      expect(JSON.stringify(view.body)).toContain(groupId);
      expect(JSON.stringify(view.body)).not.toContain("dsn_");
      await runInDurableObject(stubOf(groupId), async (instance) => {
        await (instance as unknown as Inside).afterDesignsLeft();
        expect((dbOf(instance).prepare(`SELECT id FROM workspace_items WHERE kind = 'design'`).all() as { id: string }[]).length).toBe(1);
      });
      expect(((await call("GET", `/api/groups/${groupId}/files`)).body as unknown[]).length).toBe(2);
    } finally {
      logged.mockRestore();
    }
  });
});
