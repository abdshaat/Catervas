import fs from "node:fs";
import path from "node:path";
import { DB_NAME } from "@catervas/core";
import Database from "better-sqlite3";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startDaemon, WORKSPACE_CONNECTOR } from "../src/index.js";
import { Client, tempHome, type Connector } from "./helpers.js";

const home = tempHome();
let client: Client;
let workspace: Connector;
let groupId: string;
let agentId: string;

beforeAll(async () => {
  client = new Client(await startDaemon({ home, port: 0, keyStore: null }));
  groupId = (await client.call<{ id: string }>("POST", "/api/groups", { name: "Diagrams" })).id;
  agentId = (await client.createAgent({ groupId, name: "Ada", approvals: "auto-all" })).id;
  workspace = (await client.connectors(agentId)).find((each) => each.name === WORKSPACE_CONNECTOR)!;
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

async function call(name: string, args: Record<string, unknown>, headers = workspace.headers) {
  const response = await fetch(workspace.url, {
    method: "POST",
    headers: { "content-type": "application/json", ...Object.fromEntries(headers.map((h) => [h.name, h.value])) },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const { result } = await response.json();
  const text = (result.content[0].text as string).split("\n\n---")[0]!;
  if (result.isError) return { error: text };
  return text.startsWith("{") ? JSON.parse(text) : { text };
}

const diagram = {
  nodes: [
    { id: "web", type: "browser", label: "Reader", x: -300, y: 0 },
    { id: "api", type: "service", label: "Catalog", x: 0, y: 0 },
    { id: "db", type: "database", label: "Books", x: 300, y: 0 },
  ],
  edges: [
    { id: "request", from: "web", to: "api", label: "Find titles" },
    { id: "query", from: "api", to: "db", label: "FetchISBN" },
  ],
};

describe("whiteboards in the dashboard", () => {
  it("recovers a draft as a separate, editable drawing in one write", async () => {
    const path = "/api/groups/" + groupId + "/whiteboards";
    const content = { ...diagram, strokes: [] };
    const saved = await client.call<{ id: string }>("POST", path, { name: "Recovered draft", content });
    expect(saved).toMatchObject({ revision: 1, content });
    expect(await client.call("GET", "/api/items/" + saved.id + "/whiteboard")).toMatchObject({ revision: 1, content });
    await expect(client.call("POST", path, { name: "Invalid recovery", content: { edges: diagram.edges } })).rejects.toMatchObject({
      status: 400,
    });
    expect((await call("list_artifacts", { words: "Invalid recovery" })).artifacts).toEqual([]);
  });

  it("requires sign-in, a current revision and a complete, valid edit before saving any part", async () => {
    const create = `/api/groups/${groupId}/whiteboards`;
    const other = client.signedOut();
    await expect(other.call("POST", create, { name: "No access" })).rejects.toMatchObject({ status: 401 });
    const first = await client.call<{ id: string }>("POST", create, { name: "Catalog design" });
    const route = `/api/items/${first.id}/whiteboard`;
    expect(first).toMatchObject({ revision: 1, version: 1, content: { nodes: [], edges: [], strokes: [] } });
    for (const suffix of ["", "/versions", "/svg?revision=1"]) {
      await expect(other.call("GET", route + suffix)).rejects.toMatchObject({ status: 401 });
    }
    await expect(other.call("PUT", route, { revision: 1, changes: diagram })).rejects.toMatchObject({ status: 401 });
    await expect(client.call("PUT", route, { changes: diagram })).rejects.toMatchObject({ status: 400 });
    expect(await client.call("GET", route)).toEqual(first);
    const saved = await client.call("PUT", route, { revision: 1, changes: diagram });
    expect(saved).toMatchObject({ revision: 2, version: 2, content: diagram });
    for (const changes of [
      { nodes: [{ ...diagram.nodes[1], x: 80 }], edges: [{ id: "bad", from: "api", to: "missing" }] },
      { nodes: [{ ...diagram.nodes[0], x: "NaN" }] },
      { nodes: [{ ...diagram.nodes[1], label: "X".repeat(100_000) }] },
    ]) {
      await expect(client.call("PUT", route, { revision: 2, changes })).rejects.toMatchObject({ status: 400 });
      expect(await client.call("GET", route)).toEqual(saved);
    }
    const changes = { removeIds: ["query"] };
    await expect(client.call("PUT", route, { revision: 1, changes })).rejects.toMatchObject({ status: 409 });
    await expect(client.call("PUT", route, { revision: 1, restore: 1 })).rejects.toMatchObject({ status: 409 });
    expect(await client.call("GET", route)).toEqual(saved);
    expect(await client.call("GET", route + "/versions")).toMatchObject([{ number: 2 }, { number: 1 }]);
    expect(await client.call("PUT", route, { revision: 2, restore: 1 })).toEqual({ ...first, revision: 3, version: 3 });
    expect(await client.call("PUT", route, { revision: 3, restore: 2 })).toMatchObject({ revision: 4, version: 4, content: diagram });
  });

  it("keeps a whiteboard and its children together across deletion and restore", async () => {
    const parent = await client.call<{ id: string }>("POST", `/api/groups/${groupId}/sheets`, { name: "Budget" });
    const first = await client.call<{ id: string }>("POST", `/api/groups/${groupId}/whiteboards`, { name: "Draft", parentId: parent.id });
    const child = await client.call<{ id: string }>("POST", `/api/groups/${groupId}/items`, { kind: "page", name: "Notes", parentId: first.id });
    const item = `/api/items/${first.id}`;
    const route = item + "/whiteboard";
    await client.call("PUT", route, { revision: 1, changes: diagram });
    const changed = await client.call("PATCH", item, { name: "Final design", pinned: true });
    expect(changed).toMatchObject({ kind: "whiteboard", parentId: parent.id, path: "Budget/Final design", pinned: expect.any(Number) });
    await expect(client.call("PATCH", item, { name: "No", emoji: "📐", pinned: false, parentId: null })).rejects.toMatchObject({ status: 400 });
    expect(await call("read_artifact", { artifact: first.id })).toMatchObject({ pinned: true, path: "Budget/Final design", ...diagram });
    expect(await client.call("DELETE", item)).toMatchObject({ inside: 1 });
    await expect(client.call("GET", route)).rejects.toMatchObject({ status: 409 });
    expect((await call("read_artifact", { artifact: child.id })).error).toBeTruthy();
    expect(await client.call("POST", item + "/undelete")).toMatchObject({
      item: { id: first.id, kind: "whiteboard", parentId: parent.id, pinned: expect.any(Number) },
      inside: 1,
    });
    expect(await client.call("GET", route)).toMatchObject({ name: "Final design", content: diagram });
    expect(await call("read_artifact", { artifact: child.id })).toMatchObject({ path: "Budget/Final design/Notes" });
    await client.call("DELETE", item);
    expect(await client.call("DELETE", item + "/for-good")).toEqual({ removed: 2 });
    await expect(client.call("GET", route + "/versions")).rejects.toMatchObject({ status: 404 });
    expect(await client.call("GET", `/api/items/${parent.id}/sheet`)).toMatchObject({ name: "Budget", revision: 1 });
  });

  it("keeps drawings and their history when startup clears data from the retired board editor", async () => {
    const folder = tempHome();
    const open = async () => new Client(await startDaemon({ home: folder, port: 0, keyStore: null }));
    try {
      const before = await open();
      let group: string;
      let route: string;
      const strokes = [
        {
          id: "note",
          points: [
            { x: -20, y: 30 },
            { x: 50, y: 15 },
          ],
        },
      ];
      try {
        group = (await before.call<{ id: string }>("POST", "/api/groups", { name: "Upgrade" })).id;
        const board = await before.call<{ id: string }>("POST", `/api/groups/${group}/whiteboards`, { name: "Current" });
        route = `/api/items/${board.id}/whiteboard`;
        await before.call("PUT", route, { revision: 1, changes: { ...diagram, strokes } });
        await before.call("PUT", route, { revision: 2, changes: { removeIds: ["note"] } });
      } finally {
        await before.daemon.close();
      }
      const db = new Database(path.join(folder, DB_NAME));
      try {
        db.prepare(
          "INSERT INTO boards (id, owner_id, group_id, agent_id, doc, version, updated_at) VALUES ('brd_old', 'local', ?, NULL, '{}', 1, 1000)",
        ).run(group);
      } finally {
        db.close();
      }
      const after = await open();
      try {
        expect(await after.call("GET", route)).toMatchObject({ name: "Current", revision: 3, content: { ...diagram, strokes: [] } });
        expect(await after.call("PUT", route, { revision: 3, restore: 2 })).toMatchObject({ revision: 4, content: { ...diagram, strokes } });
      } finally {
        await after.daemon.close();
      }
    } finally {
      fs.rmSync(folder, { recursive: true, force: true });
    }
  });
});

describe("whiteboards in an agent's workspace", () => {
  it("uses the same IDs and coordinates as the dashboard and preserves a person's concurrent edit", async () => {
    const parent = await call("create_artifact", { kind: "document", name: "Specification" });
    const made = await call("create_artifact", { kind: "whiteboard", name: "Library", inside: parent.id, ...diagram });
    expect(made).toMatchObject({ kind: "whiteboard", path: "Specification/Library", inside: parent.id, version: 1, revision: 1 });
    const artifact = made.id;
    expect((await call("list_artifacts", { kind: "whiteboard", words: "Library" })).artifacts).toMatchObject([
      { id: artifact, name: "Library", inside: parent.id, kind: "whiteboard" },
    ]);
    expect(await call("read_artifact", { artifact: "Specification/Library" })).toMatchObject({ ...diagram, strokes: [] });
    expect((await call("search_pages", { words: "FetchISBN" })).pages).toContainEqual(
      expect.objectContaining({ id: artifact, kind: "whiteboard" }),
    );
    await call("show_in_chat", { item: artifact });
    const events = (await client.events(agentId)).map(({ event }) => event);
    expect(events).toContainEqual(expect.objectContaining({ type: "item.changed", itemId: artifact, kind: "whiteboard", made: true }));
    expect(events).toContainEqual(expect.objectContaining({ type: "item.shown", itemId: artifact, kind: "whiteboard" }));

    const moved = { ...diagram.nodes[1], x: 44, y: -120 };
    const route = `/api/items/${artifact}/whiteboard`;
    const saved = await client.call("PUT", route, { revision: 1, changes: { nodes: [moved] } });
    expect(saved).toMatchObject({ revision: 2, content: { nodes: [diagram.nodes[0], moved, diagram.nodes[2]], edges: diagram.edges } });
    const edit = { artifact, removeIds: ["query"] };
    expect((await call("edit_artifact", edit)).error).toBeTruthy();
    expect((await call("edit_artifact", { ...edit, revision: 1 })).error).toBeTruthy();
    expect((await call("artifact_versions", { artifact, revision: 1, restore: 1 })).error).toBeTruthy();
    expect((await call("edit_artifact", { ...edit, revision: 2, pinned: true, append: "Change this" })).error).toBeTruthy();
    expect((await call("rewrite_artifact", { artifact, markdown: "Replace" })).error).toBeTruthy();
    expect(await call("read_artifact", { artifact })).not.toHaveProperty("pinned");
    expect(await client.call("GET", route)).toEqual(saved);

    expect(await call("edit_artifact", { ...edit, revision: 2 })).toMatchObject({ revision: 3, version: 3 });
    expect(await client.call("GET", route)).toMatchObject({
      content: { nodes: [diagram.nodes[0], moved, diagram.nodes[2]], edges: [diagram.edges[0]] },
    });
    expect(await call("artifact_versions", { artifact, version: 1 })).toMatchObject(diagram);
    expect(await call("artifact_versions", { artifact, revision: 3, restore: 1 })).toMatchObject({ version: 4, revision: 4 });
    expect(await call("read_artifact", { artifact })).toMatchObject(diagram);
    expect((await call("artifact_versions", { artifact })).versions).toMatchObject([
      { number: 4, madeBy: "Ada" },
      { number: 3, madeBy: "Ada" },
      { number: 2, madeBy: null },
      { number: 1, madeBy: "Ada" },
    ]);
    expect(await call("rename_artifact", { artifact, name: "Archive" })).toMatchObject({ path: "Specification/Archive" });
    expect(await call("move_artifact", { artifact })).toMatchObject({ kind: "whiteboard", inside: null, path: "Archive" });
    expect(await call("delete_artifact", { artifact })).toMatchObject({ deleted: true, kind: "whiteboard" });
    expect((await call("list_artifacts", { kind: "whiteboard", deleted: true })).deleted).toContainEqual(
      expect.objectContaining({ id: artifact }),
    );
    expect(await call("delete_artifact", { artifact, restore: true })).toMatchObject({ kind: "whiteboard", id: artifact });
    expect(await call("read_artifact", { artifact })).toMatchObject(diagram);
  });

  it("refuses mixed content and invalid connections before it creates an artifact", async () => {
    const inputs = [
      { kind: "whiteboard", ...diagram, markdown: "Wrong kind" },
      { kind: "sheet", nodes: diagram.nodes },
      { kind: "document", edges: diagram.edges },
      { kind: "whiteboard", edges: diagram.edges },
    ];
    for (const input of inputs) {
      expect((await call("create_artifact", { name: "Invalid draft", ...input })).error).toBeTruthy();
    }
    expect((await call("list_artifacts", { words: "Invalid draft" })).artifacts).toEqual([]);
  });

  it("never reads, changes, nests or exports a whiteboard from another workspace, even by ID", async () => {
    const other = await client.call<{ id: string }>("POST", "/api/groups", { name: "Separate project" });
    const first = await client.call<{ id: string }>("POST", `/api/groups/${other.id}/whiteboards`, { name: "Private" });
    const artifact = first.id;
    const route = `/api/items/${artifact}/whiteboard`;
    const saved = await client.call("PUT", route, { revision: 1, changes: { nodes: [{ ...diagram.nodes[0], label: "IsolatedReader" }] } });
    expect((await call("read_artifact", { artifact })).error).toBeTruthy();
    expect((await call("artifact_versions", { artifact })).error).toBeTruthy();
    expect((await call("edit_artifact", { artifact, revision: 2, removeIds: ["web"] })).error).toBeTruthy();
    expect((await call("create_artifact", { kind: "whiteboard", name: "New design", inside: artifact })).error).toBeTruthy();
    expect((await call("export_page", { page: artifact, format: "svg" })).error).toBeTruthy();
    expect((await call("search_pages", { words: "IsolatedReader" })).pages).toEqual([]);
    expect(await client.call("GET", route)).toEqual(saved);
  });

  it("downloads only the requested revision and sends inert SVG to the requesting conversation", async () => {
    const made = await call("create_artifact", {
      kind: "whiteboard",
      name: "Upload design",
      nodes: [{ ...diagram.nodes[0], label: "<script>raw</script>" }, diagram.nodes[1]],
      edges: [{ ...diagram.edges[0], label: "Save & retry" }],
    });
    const url = `${client.daemon.url}/api/items/${made.id}/whiteboard/svg`;
    const headers = { authorization: `Bearer ${client.daemon.token}` };
    expect((await fetch(url, { headers })).status).toBe(400);
    expect((await fetch(url + "?revision=2", { headers })).status).toBe(409);
    const response = await fetch(url + "?revision=1", { headers });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toMatch(/^image\/svg\+xml/);
    expect(response.headers.get("content-disposition")).toContain(".svg");
    const svg = await response.text();
    expect(svg).toContain("<svg");
    expect(svg).toContain("&lt;script");
    expect(svg).not.toContain("<script>");
    expect(svg).toContain("Save &amp; retry");
    const args = { page: made.id, format: "svg", note: "Preview" };
    const anonymous = workspace.headers.filter((h) => h.name.toLowerCase() !== "x-catervas-conversation");
    expect((await call("export_page", args, anonymous)).error).toBeTruthy();
    expect(await call("export_page", args)).toMatchObject({ text: expect.stringContaining("Upload design.svg") });
    const cards = (await client.events(agentId)).map(({ event }) => event).filter((event) => event.type === "file.given");
    expect(cards).toMatchObject([{ groupId, name: "Upload design.svg", note: "Preview", fileType: "image/svg+xml" }]);
    const file = await fetch(`${client.daemon.url}/api/groups/${groupId}/files/${cards[0]!.fileId}?download`, { headers });
    expect(file.status).toBe(200);
    expect(await file.text()).toEqual(svg);
  });
});
