import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startDaemon, WORKSPACE_CONNECTOR } from "../src/index.js";
import { Client, tempHome, type Connector } from "./helpers.js";

let client: Client;
let server: Connector;
let groupId: string;
let agentId: string;

beforeAll(async () => {
  client = new Client(await startDaemon({ home: tempHome(), port: 0 }));
  groupId = (await client.call<{ id: string }>("POST", "/api/groups", { name: "Sheets" })).id;
  agentId = (await client.createAgent({ groupId, name: "Ada", approvals: "auto-all" })).id;
  server = (await client.connectors(agentId)).find((each) => each.name === WORKSPACE_CONNECTOR)!;
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
});

async function call(name: string, args: Record<string, unknown>, headers = server.headers) {
  const response = await fetch(server.url, {
    method: "POST",
    headers: { "content-type": "application/json", ...Object.fromEntries(headers.map((h) => [h.name, h.value])) },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const { result } = await response.json();
  const text = (result.content[0].text as string).split("\n\n---")[0]!;
  if (result.isError) return { error: text };
  return text.startsWith("{") ? JSON.parse(text) : { text };
}

const columns = [
  { id: "cost", name: "Cost", type: "number" },
  { id: "label", name: "Name", type: "text" },
];
const rows = Array.from({ length: 103 }, (_, i) => ({ id: `r${i}`, cells: { cost: i, label: `Item${i}` } }));

describe("a sheet through the agent's workspace connection", () => {
  it("reads rows in batches, edits only named cells and restores an earlier version without losing later ones", async () => {
    const parent = await call("create_artifact", { kind: "document", name: "Plan" });
    const made = await call("create_artifact", { kind: "sheet", name: "Costs", inside: parent.id, columns, rows });
    expect(made).toMatchObject({ kind: "sheet", path: "Plan/Costs", inside: parent.id, totalRows: 103 });
    const artifact = made.id;
    expect(await call("show_in_chat", { item: artifact })).toMatchObject({ text: expect.stringContaining("sheet") });
    const events = (await client.events(agentId)).map(({ event }) => event);
    expect(events).toContainEqual(expect.objectContaining({ type: "item.changed", itemId: artifact, kind: "sheet", made: true }));
    expect(events).toContainEqual(expect.objectContaining({ type: "item.shown", itemId: artifact, kind: "sheet" }));
    expect((await call("list_artifacts", { kind: "sheet" })).artifacts).toEqual([
      { id: artifact, name: "Costs", path: "Plan/Costs", inside: parent.id, kind: "sheet" },
    ]);
    expect((await call("search_pages", { words: "Item102" })).pages).toMatchObject([{ kind: "sheet", id: artifact }]);
    const first = await call("read_artifact", { artifact: "Plan/Costs" });
    expect(first).toMatchObject({ rows: rows.slice(0, 100), columns, nextOffset: 100, totalRows: 103 });
    expect(await call("read_artifact", { artifact, offset: first.nextOffset })).toMatchObject({ rows: rows.slice(100), nextOffset: null });
    expect((await call("read_artifact", { artifact, limit: -1 })).error).toContain("limit");
    expect((await call("rewrite_artifact", { artifact, markdown: "No" })).error).toContain("sheet");
    const changes = { artifact, rows: [{ id: "r0", cells: { cost: 99 } }], removeRows: ["r1"] };
    expect((await call("edit_artifact", changes)).error).toContain("revision");
    const edited = await call("edit_artifact", { ...changes, revision: first.revision });
    expect(edited.totalRows).toBe(102);
    expect((await call("edit_artifact", { ...changes, revision: first.revision })).error).toBeTruthy();
    expect((await call("read_artifact", { artifact, limit: 2 })).rows).toEqual([{ id: "r0", cells: { cost: 99, label: "Item0" } }, rows[2]]);
    expect((await call("artifact_versions", { artifact, version: first.version, offset: 1, limit: 1 })).rows).toEqual([rows[1]]);
    expect((await call("artifact_versions", { artifact, restore: first.version, revision: first.revision })).error).toBeTruthy();
    const restored = await call("artifact_versions", { artifact, restore: first.version, revision: edited.revision });
    expect(restored.totalRows).toBe(103);
    expect((await call("artifact_versions", { artifact })).versions.map((v: { number: number }) => v.number)).toEqual([
      restored.version,
      edited.version,
      first.version,
    ]);
    expect(await call("rename_artifact", { artifact, name: "Prices" })).toMatchObject({ kind: "sheet", path: "Plan/Prices" });
    expect(await call("move_artifact", { artifact })).toMatchObject({ kind: "sheet", path: "Prices", inside: null });
    expect(await call("delete_artifact", { artifact })).toMatchObject({ kind: "sheet", deleted: true });
    expect((await call("list_artifacts", { kind: "sheet", deleted: true })).deleted).toMatchObject([{ id: artifact, kind: "sheet" }]);
    expect(await call("delete_artifact", { artifact, restore: true })).toMatchObject({ kind: "sheet", totalRows: 103 });
  });

  it("gives the chat a downloadable Excel file only when the conversation is known", async () => {
    const made = await call("create_artifact", { kind: "sheet", name: "Quarter: one", columns, rows });
    expect(made).toMatchObject({ kind: "sheet", totalRows: 103 });
    const args = { page: made.id, format: "xlsx", note: "All rows" };
    const anonymous = server.headers.filter((h) => h.name.toLowerCase() !== "x-catervas-conversation");
    expect((await call("export_page", args, anonymous)).error).toMatch(/cannot tell which conversation/);
    expect(await call("export_page", args)).toMatchObject({ text: expect.stringContaining("Quarter one.xlsx") });
    const cards = (await client.events(agentId)).map((each) => each.event).filter((event) => event.type === "file.given");
    expect(cards).toMatchObject([
      { groupId, name: "Quarter one.xlsx", note: "All rows", fileType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
    ]);
    const response = await fetch(`${client.daemon.url}/api/groups/${groupId}/files/${cards[0]!.fileId}?download`, {
      headers: { authorization: `Bearer ${client.daemon.token}` },
    });
    expect(response.status).toBe(200);
    const file = Buffer.from(await response.arrayBuffer());
    expect(file.subarray(0, 4)).toEqual(Buffer.from([80, 75, 3, 4]));
    expect(file.includes("xl/worksheets/sheet1.xml")).toBe(true);
  });
});

it("edits a range and inserts a row in saved order", async () => {
  const { id: artifact, revision } = await call("create_artifact", { kind: "sheet", name: "Stock", columns, rows: rows.slice(0, 2) });
  const edit = await call("edit_artifact", { artifact, revision, range: "A2:B2", values: [[12, "Apple"]] });
  expect(edit.totalRows).toBe(2);
  const moved = await call("edit_artifact", {
    artifact,
    revision: edit.revision,
    rows: [{ id: "new", cells: {} }],
    rowOrder: ["r1", "new", "r0"],
    columnOrder: ["label", "cost"],
  });
  expect(moved.totalRows).toBe(3);
  expect(await call("read_artifact", { artifact })).toMatchObject({
    columns: [columns[1], columns[0]],
    rows: [{ id: "r1", cells: { cost: 12, label: "Apple" } }, { id: "new" }, rows[0]],
  });
});

it("keeps a person's edit when an agent uses an old revision or an invalid range", async () => {
  const { id: artifact, revision } = await call("create_artifact", { kind: "sheet", name: "Inventory", columns, rows: rows.slice(0, 2) });
  const saved = await client.call<{ revision: number }>("PUT", "/api/items/" + artifact + "/sheet", {
    revision,
    changes: { rows: [{ id: "r0", cells: { cost: 45 } }] },
  });
  expect((await call("edit_artifact", { artifact, revision, range: "A1", values: [[5]] })).error).toBeTruthy();
  expect((await call("edit_artifact", { artifact, revision: saved.revision, range: "A1:A2", values: [[5], ["bad"]] })).error).toBeTruthy();
  const edit = await call("edit_artifact", { artifact, revision: saved.revision, range: "B1:B2", clear: true });
  expect(edit.totalRows).toBe(2);
  const next = await call("edit_artifact", {
    artifact,
    revision: edit.revision,
    columns: [{ ...columns[1], name: "Stock", type: "choice", options: ["Yes", "No"], width: 120 }],
    rows: [{ id: "r0", cells: { label: "Yes" } }],
  });
  expect(next.totalRows).toBe(2);
  expect(await call("read_artifact", { artifact })).toMatchObject({
    columns: [columns[0], { name: "Stock", width: 120 }],
    rows: [{ cells: { cost: 45, label: "Yes" } }, { cells: { cost: 1 } }],
  });
  const restored = await call("artifact_versions", { artifact, revision: next.revision, restore: saved.revision });
  expect(restored.totalRows).toBe(2);
  expect((await call("read_artifact", { artifact })).rows[0].cells).toEqual({ cost: 45, label: "Item0" });
});
