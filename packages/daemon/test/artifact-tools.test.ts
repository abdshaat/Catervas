import { catervasToolSentence, DEFAULT_OWNER } from "@catervas/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ARTIFACT_TOOLS, artifactCallIsForDesignSystem } from "../src/artifact-tools.js";
import { startDaemon, WORKSPACE_CONNECTOR, type AgentView, type GroupView } from "../src/index.js";
import { artifactToolOf } from "../src/manager.js";
import { markdownToBlocks } from "../src/page-markdown.js";
import type { Store } from "../src/store.js";
import { workspaceTools } from "../src/workspace-mcp.js";
import { Client, tempHome } from "./helpers.js";

/*
 * The artifact tools (plan "Artifacts", owner, 19 December 2026): one set of nine tools for documents and design
 * systems, through the real route of the workspace connection. An artifact is named by its id, by a name only one
 * artifact has, or by its path, and its kind is read from its row, never from its id: the fixture holds a page whose id
 * starts with "doc_", as pages made before 18 November 2026 have, and the workspace's first design system, whose id is
 * "dsy_" and the workspace's id. The older page and Design System tools still work beside them.
 */

const NINE = ["list_artifacts", "create_artifact", "read_artifact", "edit_artifact", "rewrite_artifact", "rename_artifact", "move_artifact", "delete_artifact", "artifact_versions"];

let client: Client;
let counter = 0;

/** A fresh workspace with an agent, and its workspace connection, called from one of the agent's conversations. */
async function workspace(): Promise<{ group: GroupView; agent: AgentView; call: (name: string, args?: Record<string, unknown>) => Promise<any>; session: string; store: Store }> {
  const n = ++counter;
  const group = await client.call<GroupView>("POST", "/api/groups", { name: `Artifacts ${n}` });
  const agent = await client.createAgent({ name: `Ada${n}`, groupId: group.id, approvals: "auto-all" });
  const session = await client.newSession(agent.id);
  const servers: { name: string; url: string; headers: { name: string; value: string }[] }[] = JSON.parse(await client.ask(agent.id, session.id, "connectors"));
  const server = servers.find((each) => each.name === WORKSPACE_CONNECTOR)!;
  const authorization = server.headers.find((h) => h.name === "Authorization")!.value;
  let next = 1;
  const call = async (name: string, args: Record<string, unknown> = {}): Promise<any> => {
    const response = await fetch(server.url, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization, "x-catervas-conversation": session.id },
      body: JSON.stringify({ jsonrpc: "2.0", id: next++, method: "tools/call", params: { name, arguments: args } }),
    });
    const result = (await response.json()).result;
    const text = (result.content[0].text as string).split("\n\n---")[0]!;
    if (result.isError) return { error: text };
    return text.startsWith("{") || text.startsWith("[") ? JSON.parse(text) : { text };
  };
  const store = (client.daemon.manager as unknown as { store: Store }).store;
  return { group, agent, call, session: session.id, store };
}

/**
 * The fixture: a page "Old notes" with the id doc_<n>, as pages made long ago have, and the design system "Brand" with
 * the id dsy_<group id>, as a workspace's first design system has, each at the end of the top level.
 */
function fixture(store: Store, groupId: string): { docId: string; dsyId: string } {
  const docId = `doc_${groupId.replace(/[^a-z0-9]/gi, "")}`;
  const dsyId = `dsy_${groupId}`;
  store.insertItem({ id: docId, groupId, kind: "page", name: "Old notes", content: "", updatedBy: null }, DEFAULT_OWNER);
  store.pages.create(docId, markdownToBlocks("# Old notes\n\nThe oven runs hot.\n\n## Costs\n\nFlour is cheap."), "Old notes", null, null);
  store.pages.placeAtEnd(docId);
  store.putDesignSystem(groupId, { id: dsyId, name: "Brand", position: 1, created_at: Date.now(), created_by: null });
  store.pages.placeAtEnd(dsyId);
  return { docId, dsyId };
}

async function changes(agentId: string) {
  return (await client.events(agentId)).filter((stored) => stored.event.type === "item.changed").map((stored) => stored.event);
}

beforeAll(async () => {
  client = new Client(await startDaemon({ home: tempHome(), port: 0 }));
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
});

describe("the nine artifact tools", () => {
  it("are offered before the older page tools, and the older tools say which artifact tool they are the same as", () => {
    const tools = workspaceTools();
    const names = tools.map((tool) => tool.name);
    for (const name of NINE) expect(names, name).toContain(name);
    expect(names.indexOf("artifact_versions")).toBeLessThan(names.indexOf("list_items"));
    expect(names.indexOf("list_artifacts")).toBeLessThan(names.indexOf("create_page"));
    const describe = (name: string) => tools.find((tool) => tool.name === name)!.description;
    const same: Record<string, string> = {
      list_items: "list_artifacts",
      create_page: "create_artifact",
      read_page: "read_artifact",
      edit_page: "edit_artifact",
      append_to_page: 'edit_artifact with "append"',
      write_page: "rewrite_artifact",
      move_page: "move_artifact",
      rename_item: "rename_artifact",
      delete_item: "delete_artifact",
      undelete_page: 'delete_artifact with "restore"',
      list_page_versions: "artifact_versions",
      restore_page_version: 'artifact_versions with "restore"',
      read_design_system: "read_artifact",
      write_design_system: "edit_artifact",
    };
    for (const [old, now] of Object.entries(same)) {
      expect(describe(old), old).toContain(`Same as ${now}`);
      expect(describe(old), old).toContain("this older tool still works.");
    }
    // Each description says how to name an artifact or gives an example, as the other tools' descriptions do.
    for (const tool of ARTIFACT_TOOLS) expect(tool.description, tool.name).toMatch(/Example/);
  });

  it("list both kinds with id, kind, name, emoji, path and parent, reading the kind from the row, with kind and words filters", async () => {
    const { group, call, store } = await workspace();
    const { docId, dsyId } = fixture(store, group.id);
    const plan = await call("create_artifact", { kind: "document", name: "Plan", emoji: "🗺️" });
    expect(plan).toMatchObject({ kind: "document", name: "Plan", emoji: "🗺️", inside: null, path: "Plan", version: 1 });
    const listed = (await call("list_artifacts")).artifacts as Record<string, unknown>[];
    const find = (id: string) => listed.find((each) => each.id === id);
    expect(find(docId)).toMatchObject({ kind: "document", name: "Old notes", emoji: null, path: "Old notes", inside: null });
    expect(find(dsyId)).toEqual({ id: dsyId, kind: "design system", name: "Brand", path: "Brand", inside: null });
    expect(find(plan.id)).toMatchObject({ kind: "document", emoji: "🗺️" });
    expect(((await call("list_artifacts", { kind: "design system" })).artifacts as { id: string }[]).map((each) => each.id)).toEqual([dsyId]);
    expect(((await call("list_artifacts", { kind: "document" })).artifacts as { id: string }[]).map((each) => each.id)).not.toContain(dsyId);
    expect(((await call("list_artifacts", { words: "old NOTES" })).artifacts as { id: string }[]).map((each) => each.id)).toEqual([docId]);
    const none = await call("list_artifacts", { words: "zeppelin" });
    expect(none.artifacts).toEqual([]);
    expect(none.message).toMatch(/search_pages/);
    expect((await call("list_artifacts", { kind: "slides" })).error).toMatch(/"kind" is "document" or "design system"/);
  });

  it("make, read and nest both kinds both ways, named by id, by name and by path, and refuse a cycle", async () => {
    const { group, call, store } = await workspace();
    const { docId, dsyId } = fixture(store, group.id);
    // A document inside the design system, named by its id, and a design system inside the document, named by its name.
    const inner = await call("create_artifact", { kind: "document", name: "Colour notes", inside: dsyId, markdown: "Warm colours only." });
    expect(inner).toMatchObject({ kind: "document", inside: dsyId, path: "Brand/Colour notes" });
    const shop = await call("create_artifact", { kind: "design system", name: "Shop look", inside: "Old notes" });
    expect(shop).toMatchObject({ kind: "design system", name: "Shop look", inside: docId, path: "Old notes/Shop look" });
    expect(shop.id).toMatch(/^dsy_/);
    expect(shop.open).toContain(`/design-system/${shop.id}`);
    expect(shop.message).toMatch(/empty: fill it with edit_artifact/);
    // A design system made this way is empty, as write_design_system with create true makes it.
    const empty = await call("read_artifact", { artifact: shop.id });
    expect(Object.keys(empty)[0]).toBe("kind");
    expect(empty.kind).toBe("design system");
    expect(empty.emptySections).toHaveLength(12);
    expect((await call("create_artifact", { kind: "design system", name: "Bad", markdown: "Text" })).error).toMatch(/no text/);
    expect((await call("create_artifact", { kind: "design system", name: "Bad", emoji: "📘" })).error).toMatch(/no emoji/);

    // Reading a document by its id, its name and its path gives what read_page gives, with its kind first.
    for (const named of [inner.id, "Colour notes", "Brand/Colour notes", `${dsyId}/Colour notes`]) {
      const read = await call("read_artifact", { artifact: named });
      expect(Object.keys(read)[0], named).toBe("kind");
      expect(read, named).toMatchObject({ kind: "document", id: inner.id, path: "Brand/Colour notes", markdown: "Warm colours only.", version: 1 });
    }
    const old = await call("read_artifact", { artifact: docId });
    expect(old).toMatchObject({ kind: "document", id: docId, name: "Old notes" });
    expect(old.markdown).toContain("The oven runs hot.");
    const part = await call("read_artifact", { artifact: "Old notes", section: "Costs" });
    expect(part).toMatchObject({ kind: "document", markdown: "## Costs\n\nFlour is cheap." });
    expect(part.message).toMatch(/edit_artifact with a passage from it as "find": rewrite_artifact would replace the whole document/);
    expect((await call("read_artifact", { artifact: docId, item: "Primary" })).error).toMatch(/"item" is for a design system/);

    // Reading a design system by its id, its name in any case and its path gives what read_design_system gives.
    for (const named of [dsyId, "brand", "Brand"]) {
      const read = await call("read_artifact", { artifact: named });
      expect(read, named).toMatchObject({ kind: "design system", system: { id: dsyId, name: "Brand" } });
    }
    expect(await call("read_artifact", { artifact: "Old notes/Shop look" })).toMatchObject({ kind: "design system", system: { id: shop.id } });

    // The cycle guard holds: Old notes holds Shop look, so Old notes cannot go inside it.
    expect((await call("move_artifact", { artifact: "Old notes", inside: "Shop look" })).error).toMatch(/cannot go inside itself or inside a page or design system that is inside it/);
    expect((await call("move_artifact", { artifact: dsyId, inside: "Brand/Colour notes" })).error).toMatch(/cannot go inside itself/);
    // A design system moves inside a document and back to the top level, and before a sibling.
    const moved = await call("move_artifact", { artifact: "Brand", inside: "Old notes", before: "Shop look" });
    expect(moved).toMatchObject({ kind: "design system", id: dsyId, inside: docId, path: "Old notes/Brand" });
    expect(moved.message).toMatch(/is now inside "Old notes"/);
    const order = ((await call("list_artifacts")).artifacts as { id: string; inside: string | null }[]).filter((each) => each.inside === docId).map((each) => each.id);
    expect(order).toEqual([dsyId, shop.id]);
    expect(await call("move_artifact", { artifact: dsyId })).toMatchObject({ kind: "design system", inside: null, path: "Brand" });
    // And a document moves inside a design system.
    expect(await call("move_artifact", { artifact: docId, inside: dsyId })).toMatchObject({ kind: "document", inside: dsyId, path: "Brand/Old notes" });
    // Brand now holds Old notes, which holds Shop look, so Brand cannot go inside Shop look.
    expect((await call("move_artifact", { artifact: dsyId, inside: shop.id })).error).toMatch(/cannot go inside itself/);
  });

  it("refuse a name that a document and a design system share, naming both, and name the way out", async () => {
    const { group, call, store } = await workspace();
    const { dsyId } = fixture(store, group.id);
    const twin = await call("create_artifact", { kind: "document", name: "Brand" });
    const refused = (await call("read_artifact", { artifact: "Brand" })).error as string;
    expect(refused).toMatch(/More than one artifact is called "Brand"/);
    expect(refused).toContain(`(design system, ${dsyId})`);
    expect(refused).toContain(`(document, ${twin.id})`);
    expect((await call("read_artifact", { artifact: "Nowhere" })).error).toMatch(/no document or design system called "Nowhere". Use list_artifacts/);
  });

  it("edit each kind with its own steps, refuse the steps of the other kind, and refuse to rewrite a design system", async () => {
    const { group, agent, call, store } = await workspace();
    const { docId, dsyId } = fixture(store, group.id);
    const edited = await call("edit_artifact", { artifact: "Old notes", find: "runs hot", replace: "runs cool" });
    expect(edited).toMatchObject({ kind: "document", id: docId, version: 2 });
    const appended = await call("edit_artifact", { artifact: docId, append: "- [ ] Buy flour" });
    expect(appended.version).toBe(3);
    expect((await call("read_artifact", { artifact: docId })).markdown).toMatch(/runs cool[\s\S]*- \[ \] Buy flour$/);

    const colours = await call("edit_artifact", { artifact: "Brand", section: "colours", items: [{ name: "Primary", light: "#1F6FEB", dark: "#58A6FF" }], notes: "Blue leads." });
    expect(colours).toMatchObject({ kind: "design system", id: dsyId, section: "Colours", saved: expect.arrayContaining(["Primary"]) });
    expect(colours.nextStep).not.toMatch(/write_design_system/);
    const read = await call("read_artifact", { artifact: dsyId, section: "colours" });
    expect(read).toMatchObject({ kind: "design system", notes: "Blue leads.", items: [expect.objectContaining({ name: "Primary", light: "#1F6FEB" })] });
    expect((await call("read_artifact", { artifact: dsyId, item: "Primary" })).item).toMatchObject({ name: "Primary", dark: "#58A6FF" });
    expect((await call("edit_artifact", { artifact: dsyId, section: "colours", remove: ["Primary"] })).removed).toEqual(["Primary"]);

    // Steps of the other kind are refused, with words that say which steps fit.
    const onDocument = (await call("edit_artifact", { artifact: docId, section: "colours", items: [{ name: "x" }] })).error as string;
    expect(onDocument).toMatch(/is a document, and "section", "items" are steps for a design system/);
    expect(onDocument).toMatch(/"find" and "replace", or add to its end with "append"/);
    const onSystem = (await call("edit_artifact", { artifact: dsyId, find: "a", replace: "b" })).error as string;
    expect(onSystem).toMatch(/is a design system, and "find", "replace" are steps for a document/);
    expect(onSystem).toMatch(/one section at a time: "section", with "items", "fields", "notes" or "remove"/);
    expect((await call("edit_artifact", { artifact: dsyId, append: "More" })).error).toMatch(/"append" is a step for a document/);
    expect((await call("edit_artifact", { artifact: dsyId, notes: "x" })).error).toMatch(/Say which section/);
    expect((await call("edit_artifact", { artifact: docId })).error).toMatch(/Say what to change/);

    // A whole document is rewritten with its revision guard; a design system has no whole text.
    const { revision } = await call("read_artifact", { artifact: docId });
    const rewritten = await call("rewrite_artifact", { artifact: docId, markdown: "All new.", revision });
    expect(rewritten).toMatchObject({ kind: "document", version: 4 });
    expect((await call("rewrite_artifact", { artifact: docId, markdown: "Stale.", revision })).error).toMatch(/since you read it/);
    expect((await call("read_artifact", { artifact: docId })).markdown).toBe("All new.");
    expect((await call("rewrite_artifact", { artifact: dsyId, markdown: "Text" })).error).toMatch(/is a design system, which has no whole text to replace. Change it one section at a time with edit_artifact/);

    // The chat shows a card for each change of a document, and none for a design system: the card shows pages only.
    const shown = await changes(agent.id);
    expect(shown.every((event) => event.type === "item.changed" && event.itemId === docId)).toBe(true);
    expect(shown.map((event) => (event.type === "item.changed" ? event.versionBefore : null))).toEqual([1, 2, 3]);
  });

  it("move an artifact's last change forward when an agent edits it, so Home lists it among the recently changed ones", async () => {
    const { group, call, store } = await workspace();
    const { docId, dsyId } = fixture(store, group.id);
    const sheet = await call("create_artifact", { kind: "sheet", name: "Costs", columns: [{ id: "cost", name: "Cost", type: "number" }], rows: [{ id: "r0", cells: { cost: 1 } }] });
    const listed = async (): Promise<Map<string, { createdAt: number; updatedAt: number }>> => {
      const groups = await client.call<GroupView[]>("GET", "/api/groups");
      const items = groups.find((each) => each.id === group.id)!.items ?? [];
      return new Map(items.map((each) => [each.id, { createdAt: each.createdAt, updatedAt: each.updatedAt }]));
    };
    const pause = () => new Promise((done) => setTimeout(done, 5));
    const before = await listed();
    await pause();
    await call("edit_artifact", { artifact: docId, append: "More." });
    await pause();
    const { revision } = await call("read_artifact", { artifact: sheet.id });
    await call("edit_artifact", { artifact: sheet.id, revision, rows: [{ id: "r0", cells: { cost: 2 } }] });
    await pause();
    await call("edit_artifact", { artifact: dsyId, section: "colours", items: [{ name: "Primary", light: "#1F6FEB", dark: "#58A6FF" }] });
    const after = await listed();
    for (const id of [docId, sheet.id, dsyId]) {
      expect(after.get(id)!.updatedAt).toBeGreaterThan(before.get(id)!.updatedAt);
      expect(after.get(id)!.createdAt).toBe(before.get(id)!.createdAt);
    }
    // The newest change comes first: the design system, then the sheet, then the page, although the sheet was made last.
    const order = [...after].sort((a, b) => b[1].updatedAt - a[1].updatedAt).map(([id]) => id);
    expect(order.slice(0, 3)).toEqual([dsyId, sheet.id, docId]);
  });

  it("tell open dashboards of an agent's edit to a design system, with its new last change, as for a page or a sheet", async () => {
    const { group, call, store } = await workspace();
    const { dsyId } = fixture(store, group.id);
    const items = client.daemon.manager.items;
    const before = items.artifactSummary(dsyId)!;
    expect(before).toMatchObject({ id: dsyId, kind: "design_system" });
    const told: string[] = [];
    const listen = (item: { id: string }) => told.push(item.id);
    items.on("item", listen);
    try {
      await new Promise((done) => setTimeout(done, 5));
      await call("edit_artifact", { artifact: dsyId, section: "colours", items: [{ name: "Primary", light: "#1F6FEB", dark: "#58A6FF" }] });
      expect(told).toContain(dsyId);
      const after = items.artifactSummary(dsyId)!;
      expect(after.updatedAt).toBeGreaterThan(before.updatedAt);
      told.length = 0;
      await call("edit_artifact", { artifact: dsyId, section: "colours", notes: "Blue leads." });
      expect(told).toContain(dsyId);
      told.length = 0;
      await call("edit_artifact", { artifact: dsyId, section: "colours", remove: ["Primary"] });
      expect(told).toContain(dsyId);
    } finally {
      items.off("item", listen);
    }
  });

  it("show a document made, renamed, moved or brought back in the chat, and nothing for a design system or for deleting", async () => {
    const { group, agent, call, store } = await workspace();
    const { dsyId } = fixture(store, group.id);
    const made = await call("create_artifact", { kind: "document", name: "Card notes", inside: dsyId });
    await call("create_artifact", { kind: "design system", name: "Shop look" });
    await call("rename_artifact", { artifact: dsyId, name: "Bakery brand" });
    // Named by a path through a design system, the version before the change is still known.
    await call("rename_artifact", { artifact: `${dsyId}/Card notes`, name: "Card plan" });
    await call("move_artifact", { artifact: made.id });
    await call("delete_artifact", { artifact: made.id });
    await call("delete_artifact", { artifact: made.id, restore: true });
    await call("delete_artifact", { artifact: dsyId });
    await call("delete_artifact", { artifact: dsyId, restore: true });
    expect(await changes(agent.id)).toEqual([
      { type: "item.changed", groupId: group.id, itemId: made.id, name: "Card notes", kind: "page", made: true },
      { type: "item.changed", groupId: group.id, itemId: made.id, name: "Card plan", kind: "page", made: false, versionBefore: 1 },
      { type: "item.changed", groupId: group.id, itemId: made.id, name: "Card plan", kind: "page", made: false },
      { type: "item.changed", groupId: group.id, itemId: made.id, name: "Card plan", kind: "page", made: false },
    ]);
  });

  it("rename both kinds:a document's new name is a version, a design system's new name is its name in the Design System too", async () => {
    const { group, call, store } = await workspace();
    const { docId, dsyId } = fixture(store, group.id);
    expect(await call("rename_artifact", { artifact: "Old notes", name: "Bakery notes" })).toMatchObject({ kind: "document", id: docId, name: "Bakery notes", version: 2 });
    expect(await call("rename_artifact", { artifact: dsyId, name: "Bakery brand" })).toMatchObject({ kind: "design system", id: dsyId, name: "Bakery brand", path: "Bakery brand" });
    expect((await client.call<{ systems: { id: string; name: string }[] }>("GET", `/api/groups/${group.id}/design-systems`)).systems).toEqual([expect.objectContaining({ id: dsyId, name: "Bakery brand" })]);
    expect(store.getItem(dsyId)?.name).toBe("Bakery brand");
    await call("create_artifact", { kind: "design system", name: "Shop look" });
    expect((await call("rename_artifact", { artifact: "Shop look", name: "bakery BRAND" })).error).toMatch(/already has a design system called "Bakery brand"/);
  });

  it("delete both kinds to the Deleted list with what is inside, asking nobody, and bring each back with restore", async () => {
    const { group, call, store } = await workspace();
    const { docId, dsyId } = fixture(store, group.id);
    await call("move_artifact", { artifact: dsyId, inside: docId });
    const gone = await call("delete_artifact", { artifact: "Old notes" });
    expect(gone).toMatchObject({ kind: "document", id: docId, deleted: true, inside: 1 });
    expect(gone.message).toMatch(/with the artifact inside it. delete_artifact with "restore": true brings it back/);
    expect((await call("read_artifact", { artifact: dsyId })).error).toMatch(/The design system "Brand" .* is in the Deleted list. To use it again, bring it back with delete_artifact and "restore": true/);
    expect((await call("read_artifact", { artifact: "Old notes" })).error).toMatch(/The document "Old notes" .* is in the Deleted list/);
    expect((await call("read_design_system", { system: dsyId })).error).toMatch(/delete_artifact and "restore": true/);
    const listed = await call("list_artifacts", { deleted: true });
    expect(listed.artifacts.map((each: { id: string }) => each.id)).not.toContain(docId);
    expect(listed.deleted).toEqual([
      expect.objectContaining({ id: docId, kind: "document", wasInside: null, artifactsInside: 1 }),
      expect.objectContaining({ id: dsyId, kind: "design system", wentWith: docId }),
    ]);
    const back = await call("delete_artifact", { artifact: docId, restore: true });
    expect(back).toMatchObject({ kind: "document", id: docId, inside: null, broughtBack: 2 });
    expect(back.message).toMatch(/brought back at the top level, with the artifact that went with it/);
    expect(await call("read_artifact", { artifact: "Old notes/Brand" })).toMatchObject({ kind: "design system", system: { id: dsyId } });

    // A design system alone, by its name, and back.
    expect(await call("delete_artifact", { artifact: "Brand" })).toMatchObject({ kind: "design system", id: dsyId, deleted: true, inside: 0 });
    expect((await client.call<{ systems: unknown[] }>("GET", `/api/groups/${group.id}/design-systems`)).systems).toEqual([]);
    expect(await call("delete_artifact", { artifact: "Brand", restore: true })).toMatchObject({ kind: "design system", id: dsyId, inside: docId, path: "Old notes/Brand" });
    expect((await call("delete_artifact", { artifact: "Brand", restore: true })).error).toMatch(/is not in the Deleted list/);
    expect((await call("delete_artifact", { artifact: "Nothing", restore: true })).error).toMatch(/Nothing called "Nothing" is in the Deleted list/);
  });

  it("list, read and bring back a document's versions, and say that a design system has none yet", async () => {
    const { group, agent, call, store } = await workspace();
    const { docId, dsyId } = fixture(store, group.id);
    await call("edit_artifact", { artifact: docId, find: "runs hot", replace: "runs cool" });
    const versions = await call("artifact_versions", { artifact: "Old notes" });
    expect(versions).toMatchObject({ kind: "document", id: docId, name: "Old notes" });
    expect(versions.versions.map((each: { version: number }) => each.version)).toEqual([2, 1]);
    const first = await call("artifact_versions", { artifact: docId, version: 1 });
    expect(first).toMatchObject({ kind: "document", version: 1, currentVersion: 2 });
    expect(first.markdown).toContain("runs hot");
    expect(first.message).toMatch(/artifact_versions with "restore"/);
    const before = (await changes(agent.id)).length;
    const restored = await call("artifact_versions", { artifact: docId, restore: 1 });
    expect(restored).toMatchObject({ kind: "document", id: docId, version: 3 });
    expect((await call("read_artifact", { artifact: docId })).markdown).toContain("runs hot");
    // Bringing a version back shows the document in the chat, as restore_page_version does; listing does not.
    expect((await changes(agent.id)).slice(before)).toEqual([expect.objectContaining({ itemId: docId, made: false, versionBefore: 2 })]);
    expect((await call("artifact_versions", { artifact: docId, version: 1, restore: 1 })).error).toMatch(/not both/);

    // Each item of a design system has versions of its own (design-system-versions.test.ts).
    expect(await call("artifact_versions", { artifact: dsyId })).toMatchObject({ kind: "design system", id: dsyId, name: "Brand", deletedItems: [], message: expect.stringMatching(/versions of its own/) });
    expect((await call("artifact_versions", { artifact: "Brand", restore: 1 })).error).toMatch(/versions of its own/);
    expect((await call("artifact_versions", { artifact: docId, item: "Button" })).error).toMatch(/for a design system/);
  });

  it("leave the older page and Design System tools working beside them, on the same artifacts", async () => {
    const { group, call, store } = await workspace();
    const { docId, dsyId } = fixture(store, group.id);
    const page = await call("create_page", { name: "Made the old way", markdown: "Hello." });
    expect(await call("read_artifact", { artifact: page.id })).toMatchObject({ kind: "document", markdown: "Hello." });
    await call("edit_artifact", { artifact: page.id, find: "Hello.", replace: "Hello again." });
    expect((await call("read_page", { page: "Made the old way" })).markdown).toBe("Hello again.");
    expect((await call("read_page", { page: docId })).markdown).toContain("The oven runs hot.");
    await call("write_design_system", { system: dsyId, section: "voice", fields: { tone: "Warm" } });
    expect((await call("read_artifact", { artifact: dsyId, section: "voice" })).fields).toMatchObject({ tone: "Warm" });
    await call("edit_artifact", { artifact: dsyId, section: "spacing", items: [{ name: "Small", value: "4px" }] });
    expect((await call("read_design_system", { system: "Brand", section: "spacing" })).items).toEqual([expect.objectContaining({ name: "Small", value: "4px" })]);
    // The page tools still see pages only, and an artifact deleted with delete_artifact comes back with undelete_page.
    expect((await call("read_page", { page: dsyId })).error).toMatch(/nothing/);
    await call("delete_artifact", { artifact: page.id });
    expect((await call("undelete_page", { page: page.id })).name).toBe("Made the old way");
    await call("delete_item", { item: page.id });
    expect(await call("delete_artifact", { artifact: page.id, restore: true })).toMatchObject({ kind: "document", id: page.id });
    expect((await call("list_items")).map((each: { id: string }) => each.id)).toEqual(expect.arrayContaining([docId, page.id]));
  });
});

describe("what Catervas does around the artifact tools", () => {
  it("answers a harness's question itself for a design system, as for the Design System's tools, and leaves a document's to the person", async () => {
    const { group, call, store } = await workspace();
    const { docId, dsyId } = fixture(store, group.id);
    const items = client.daemon.manager.items;
    expect(artifactToolOf("mcp__catervas-workspace__edit_artifact")).toBe("edit_artifact");
    expect(artifactToolOf("mcp__other__edit_artifact")).toBeNull();
    expect(artifactToolOf("mcp__catervas-workspace__edit_page")).toBeNull();
    const asks = (tool: string, input: unknown) => artifactCallIsForDesignSystem(items, group.id, tool, input);
    for (const tool of ["read_artifact", "edit_artifact", "rename_artifact", "artifact_versions"]) {
      expect(asks(tool, { artifact: dsyId }), tool).toBe(true);
      expect(asks(tool, { artifact: "Brand" }), tool).toBe(true);
      expect(asks(tool, { artifact: docId }), tool).toBe(false);
    }
    expect(asks("create_artifact", { kind: "design system", name: "New" })).toBe(true);
    expect(asks("create_artifact", { kind: "document", name: "New" })).toBe(false);
    // Moving and deleting a design system had no agent tool before, so the person is asked; so is any call Catervas cannot read.
    expect(asks("move_artifact", { artifact: dsyId })).toBe(false);
    expect(asks("delete_artifact", { artifact: dsyId })).toBe(false);
    expect(asks("list_artifacts", {})).toBe(false);
    expect(asks("read_artifact", { artifact: "Nowhere" })).toBe(false);
    expect(asks("read_artifact", undefined)).toBe(false);
    await call("list_artifacts");
  });

  it("answers yes itself when a harness set to ask asks for a call about a design system, and leaves a call about a document to the person", async () => {
    const group = await client.call<GroupView>("POST", "/api/groups", { name: `Asks ${++counter}` });
    const store = (client.daemon.manager as unknown as { store: Store }).store;
    const { docId, dsyId } = fixture(store, group.id);
    const agent = await client.createAgent({ name: `Asker${counter}`, groupId: group.id, approvals: "ask" });
    const session = await client.newSession(agent.id);
    // The stand-in asks as Claude Code does: with the tool's own name, and the call's input beside the question.
    const reply = await client.ask(agent.id, session.id, `catervas ask-first artifact edit_artifact {"artifact": "Brand", "section": "voice", "notes": "Warm and short."}`);
    expect(reply).toContain('"kind": "design system"');
    expect(reply).not.toContain("not allowed");
    const asked = (await client.events(agent.id)).filter((stored) => stored.sessionId === session.id && stored.event.type === "permission.request");
    expect(asked).toHaveLength(1);
    expect(asked[0]!.event).toMatchObject({ toolName: "mcp__catervas-workspace__edit_artifact", input: { artifact: "Brand" } });
    expect((await client.call<{ sections: { voice: { notes: string } } }>("GET", `/api/groups/${group.id}/design-systems/${dsyId}`)).sections.voice.notes).toBe("Warm and short.");

    // A call about a document waits for the person, as the page tools do.
    await client.prompt(agent.id, session.id, `catervas ask-first artifact edit_artifact {"artifact": "${docId}", "append": "More."}`);
    const waiting = await client.waitForAgent(agent.id, (view) => view.pendingPermissions.length > 0);
    expect(waiting.pendingPermissions).toHaveLength(1);
    await client.call("POST", `/api/agents/${agent.id}/permissions/${waiting.pendingPermissions[0]!.id}`, { optionId: "reject" });
    await client.waitForEvents(agent.id, (all) => all.filter((stored) => stored.sessionId === session.id && stored.event.type === "turn.end").length >= 2);
    expect((await client.call<{ content: { markdown: string } }>("GET", `/api/items/${docId}`)).content.markdown).not.toContain("More.");
  });

  it("notes deleting an artifact and making a design system in the workspace's record, and leaves documents to their change", () => {
    expect(catervasToolSentence("delete_artifact", { artifact: "Old plan" })).toEqual({ kind: "item", what: 'Deleted "Old plan"' });
    expect(catervasToolSentence("delete_artifact", { artifact: "Old plan", restore: true })).toBeNull();
    expect(catervasToolSentence("create_artifact", { kind: "design system", name: "Brand" })).toEqual({ kind: "item", what: 'Made the design system "Brand"' });
    expect(catervasToolSentence("create_artifact", { kind: "document", name: "Plan" })).toBeNull();
  });
});

describe("a document whose text begins with its own name", () => {
  it("leaves that heading out of a new and of a rewritten document, because the name stands above the text", async () => {
    const { call } = await workspace();
    const made = await call("create_artifact", { kind: "document", name: "Launch plan", markdown: "# 🚀 Launch plan\n\nWe launch in May." });
    expect((await call("read_artifact", { artifact: made.id })).markdown).toBe("We launch in May.");
    await call("rewrite_artifact", { artifact: made.id, markdown: "# Launch plan\n\nWe launch in June." });
    expect((await call("read_artifact", { artifact: made.id })).markdown).toBe("We launch in June.");
  });

  it("keeps every other heading, and the one of a document that already has it", async () => {
    const { call, group, store } = await workspace();
    const made = await call("create_artifact", { kind: "document", name: "Prices", markdown: "# Prices of bread\n\n## Prices\n\nFour." });
    expect((await call("read_artifact", { artifact: made.id })).markdown).toBe("# Prices of bread\n\n## Prices\n\nFour.");
    fixture(store, group.id);
    await call("rewrite_artifact", { artifact: "Old notes", markdown: "# Old notes\n\nThe oven runs cold." });
    expect((await call("read_artifact", { artifact: "Old notes" })).markdown).toBe("# Old notes\n\nThe oven runs cold.");
  });

  it("does not show agents that heading in its examples", () => {
    for (const name of ["create_artifact", "rewrite_artifact"]) {
      expect(ARTIFACT_TOOLS.find((tool) => tool.name === name)!.description).not.toContain("# Launch plan");
    }
  });
});
