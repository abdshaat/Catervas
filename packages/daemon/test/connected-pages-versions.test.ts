import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { startDaemon, WORKSPACE_CONNECTOR, type AgentView, type GroupView, type WorkspaceItem } from "../src/index.js";
import { WorkspaceItems } from "../src/items.js";
import { Store } from "../src/store.js";
import { Client, tempHome } from "./helpers.js";

/*
 * Connected pages, stage 4 (2026-11-18): versions shown to the owner and to agents, the Deleted list, and the mark on
 * a page someone else changed since the owner last looked. The checks that belong to this stage are here, through the connector as an agent reaches it and
 * through the dashboard's routes as the owner reaches them.
 */

class Mcp {
  private next = 1;
  constructor(
    readonly url: string,
    readonly authorization: string,
  ) {}

  static async of(client: Client, agent: AgentView): Promise<Mcp> {
    const servers = await client.connectors(agent.id);
    const server = servers.find((each) => each.name === WORKSPACE_CONNECTOR)!;
    return new Mcp(server.url, server.headers.find((h) => h.name === "Authorization")!.value);
  }

  async call(name: string, args: Record<string, unknown> = {}): Promise<any> {
    const response = await fetch(this.url, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json", authorization: this.authorization },
      body: JSON.stringify({ jsonrpc: "2.0", id: this.next++, method: "tools/call", params: { name, arguments: args } }),
    });
    const { result } = await response.json();
    const text = result.content[0].text as string;
    return result.isError ? { error: text } : JSON.parse(text);
  }
}

let client: Client;
let home: string;
let group: GroupView;
/** An agent that must ask the owner before deleting a spreadsheet. */
let ada: AgentView;
let mcp: Mcp;
let other: Mcp;

beforeAll(async () => {
  home = tempHome();
  client = new Client(await startDaemon({ home, port: 0 }));
  group = await client.call<GroupView>("POST", "/api/groups", { name: "versions" });
  // A workspace holds one agent that the person talks to, ada; bea only runs jobs.
  const bea = await client.jobsAgent({ name: "bea", groupId: group.id });
  ada = await client.createAgent({ name: "ada", groupId: group.id });
  mcp = await Mcp.of(client, ada);
  other = await Mcp.of(client, bea);
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
});

const markdownOf = async (id: string) => ((await mcp.call("read_page", { page: id })) as { markdown: string }).markdown;
const ownerSave = async (id: string, markdown: string) => {
  const item = await client.call<WorkspaceItem>("GET", `/api/items/${id}`);
  return client.call<WorkspaceItem>("PUT", `/api/items/${id}/content`, { content: { markdown, blocks: null }, revision: item.revision });
};
const summaryOf = async (id: string) => {
  const found = (await client.call<GroupView[]>("GET", "/api/groups")).find((each) => each.id === group.id)!.items.find((each) => each.id === id);
  return found;
};
const deletedList = async () => (await client.call<GroupView[]>("GET", "/api/groups")).find((each) => each.id === group.id)!.deletedPages;

describe("versions", () => {
  it("lists four new versions after three changes by an agent and one by the owner, and restoring the first makes a fifth", async () => {
    const page = await mcp.call("create_page", { name: "Plan", markdown: "First words." });
    await mcp.call("write_page", { page: page.id, markdown: "Second words." });
    await mcp.call("append_to_page", { page: page.id, markdown: "Third words." });
    await mcp.call("edit_page", { page: page.id, find: "Second", replace: "Fourth" });
    await ownerSave(page.id, "The owner's words.");
    const versions = await mcp.call("list_page_versions", { page: page.id });
    expect(versions.map((each: { version: number }) => each.version)).toEqual([5, 4, 3, 2, 1]);
    expect(versions.map((each: { madeBy: string }) => each.madeBy)).toEqual(["the owner", "ada", "ada", "ada", "ada"]);
    expect(versions[0].madeAt).toMatch(/^\d{4}-\d\d-\d\dT/);
    // The four new versions, after the first one the page was made with; the dashboard reads the same list.
    const listed = await client.call<{ number: number; madeBy: string | null }[]>("GET", `/api/items/${page.id}/versions`);
    expect(listed.map((each) => each.number)).toEqual([5, 4, 3, 2, 1]);
    expect(listed[0]!.madeBy).toBeNull();

    // An earlier version reads as it was, and says it is an earlier one.
    const second = await mcp.call("read_page", { page: page.id, version: 2 });
    expect(second).toMatchObject({ version: 2, currentVersion: 5, madeBy: "ada", markdown: "Second words.", name: "Plan" });
    expect(second.message).toMatch(/earlier version/);

    // Restoring the first change makes a new version; nothing after it is lost.
    const restored = await mcp.call("restore_page_version", { page: page.id, version: 2 });
    expect(restored).toMatchObject({ version: 6 });
    expect(restored.message).toBe('Version 2 of "Plan" was brought back as version 6. The versions in between are kept.');
    expect(await markdownOf(page.id)).toBe("Second words.");
    const after = await mcp.call("list_page_versions", { page: page.id });
    expect(after.map((each: { version: number }) => each.version)).toEqual([6, 5, 4, 3, 2, 1]);
    expect((await mcp.call("read_page", { page: page.id, version: 5 })).markdown).toBe("The owner's words.");
    // A version that is not there is refused with the ones there are.
    expect((await mcp.call("read_page", { page: page.id, version: 40 })).error).toBe('"Plan" has no version 40. Its versions go from 1 to 6.');
  });

  it("restores the text, name and emoji together, and the owner's restore is a version of its own", async () => {
    const page = await mcp.call("create_page", { name: "Old name", markdown: "Old text.", emoji: "📘" });
    await mcp.call("rename_item", { item: page.id, name: "New name" });
    await mcp.call("set_page_emoji", { page: page.id, emoji: "🎨" });
    await ownerSave(page.id, "New text.");
    const done = await client.call<{ restored: number; version: number; item: WorkspaceItem }>("POST", `/api/items/${page.id}/versions/1/restore`);
    expect(done).toMatchObject({ restored: 1, version: 5 });
    expect(done.item).toMatchObject({ name: "Old name", emoji: "📘" });
    expect(await markdownOf(page.id)).toBe("Old text.");
    // The owner typing again within ten minutes is gathered into the owner's own sitting, not into the restore.
    const versions = await client.call<{ number: number; name: string; emoji: string | null }[]>("GET", `/api/items/${page.id}/versions`);
    expect(versions[0]).toMatchObject({ number: 5, name: "Old name", emoji: "📘" });
    expect(versions[1]).toMatchObject({ number: 4, name: "New name", emoji: "🎨" });
  });

  it("never removes or moves out a page inside when restoring", async () => {
    const parent = await mcp.call("create_page", { name: "Holder", markdown: "Top." });
    const kept = await mcp.call("create_page", { name: "Kept", inside: parent.id });
    const away = await mcp.call("create_page", { name: "Away", inside: parent.id });
    const gone = await mcp.call("create_page", { name: "Gone", inside: parent.id });
    // Version 2 has words between the lines of the pages inside, which are left out of the text.
    await mcp.call("write_page", { page: parent.id, markdown: "Top.\n\n↳ Away\n\nMiddle.\n\n↳ Kept\n\n↳ Gone\n\nEnd." });
    await mcp.call("write_page", { page: parent.id, markdown: "Rewritten." });
    // Since then: one moved away, one deleted, and a new one put inside.
    await mcp.call("move_page", { page: away.id });
    await mcp.call("delete_item", { item: gone.id });
    await mcp.call("create_page", { name: "Added", inside: parent.id });
    await mcp.call("restore_page_version", { page: parent.id, version: 2 });
    // The text of version 2 comes back, and the pages inside stay as they are now, as they are not part of the text.
    expect(await markdownOf(parent.id)).toBe("Top.\n\nMiddle.\n\nEnd.\n\n↳ Kept\n↳ Added");
    expect((await mcp.call("read_page", { page: kept.id })).inside).toBe(parent.id);
    expect((await mcp.call("read_page", { page: away.id })).inside).toBeNull();
    expect((await mcp.call("read_page", { page: gone.id })).error).toMatch(/is in the Deleted list/);
  });
});

describe("an earlier version beside the current one", () => {
  it("names the parts of the earlier version that the current one no longer has", async () => {
    const page = await mcp.call("create_page", { name: "Compared", markdown: "Stays.\n\nLeaves.\n\nTwice.\n\nTwice.\n\nOld words." });
    await mcp.call("write_page", { page: page.id, markdown: "New.\n\nStays.\n\nTwice.\n\nNew words." });
    type Earlier = { content: { blocks: { id: string; content: { text: string }[] }[] }; goneBlocks: string[] };
    const read = (number: number) => client.call<Earlier>("GET", `/api/items/${page.id}/versions/${number}`);
    const first = await read(1);
    const gone = first.content.blocks.filter((block) => first.goneBlocks.includes(block.id)).map((block) => block.content[0]!.text);
    expect(gone).toEqual(["Leaves.", "Twice.", "Old words."]);
    expect((await read(2)).goneBlocks).toEqual([]);
  });
});

describe("deleting a page, and bringing it back", () => {
  it("asks the owner nothing, marks the changed page until the owner opens it, and brings back the deleted one whole", async () => {
    const changed = await mcp.call("create_page", { name: "Changed one", markdown: "Before." });
    const doomed = await mcp.call("create_page", { name: "Doomed", markdown: "Version one." });
    await mcp.call("write_page", { page: doomed.id, markdown: "Version two." });
    const inner = await mcp.call("create_page", { name: "Inner one", inside: doomed.id, markdown: "Inner text." });
    await mcp.call("create_page", { name: "Inner two", inside: doomed.id });
    // The owner has seen both as they are.
    for (const id of [changed.id, doomed.id, inner.id]) await client.call("POST", `/api/items/${id}/seen`);
    expect((await summaryOf(changed.id))?.changed).toBeUndefined();

    await mcp.call("write_page", { page: changed.id, markdown: "After." });
    const deleted = await mcp.call("delete_item", { item: doomed.id });
    expect(deleted).toMatchObject({ deleted: true, pagesInside: 2 });
    // Nobody was asked.
    expect((await client.agent(ada.id)).pendingPermissions).toEqual([]);

    // The changed page is marked, by whom and which versions, until the owner opens it.
    expect((await summaryOf(changed.id))?.changed).toEqual({ seenVersion: 1, by: ["ada"], versions: { from: 2, to: 2 }, filed: [] });
    const opened = await client.call<{ change: { by: string[] }; changedBlocks: string[] }>("POST", `/api/items/${changed.id}/seen`);
    expect(opened.change.by).toEqual(["ada"]);
    const blocks = (await client.call<WorkspaceItem>("GET", `/api/items/${changed.id}`)).content as { blocks: { id: string }[] };
    expect(opened.changedBlocks).toEqual([blocks.blocks[0]!.id]);
    expect((await summaryOf(changed.id))?.changed).toBeUndefined();

    // The deleted page and the two inside it are gone from the lists and from names, but are in the Deleted list.
    expect(await summaryOf(doomed.id)).toBeUndefined();
    expect((await mcp.call("read_page", { page: "Doomed" })).error).toBe(
      `The page "Doomed" (${doomed.id}) is in the Deleted list. To use it again, bring it back with undelete_page.`,
    );
    expect((await mcp.call("read_page", { page: "Doomed/Inner one" })).error).toBeDefined();
    const list = await deletedList();
    expect(list.find((each) => each.id === doomed.id)).toMatchObject({ rootId: doomed.id, pagesInside: 2, deletedBy: "ada", wasInside: null, isNew: true });
    expect(list.filter((each) => each.rootId === doomed.id).map((each) => each.name).sort()).toEqual(["Doomed", "Inner one", "Inner two"]);
    const listed = (await mcp.call("list_items", { deleted: true })) as { id: string; deleted?: boolean }[];
    expect(listed.find((each) => each.id === doomed.id)).toMatchObject({ deleted: true, deletedBy: "ada", pagesInside: 2 });
    expect(((await mcp.call("list_items")) as { id: string }[]).some((each) => each.id === doomed.id)).toBe(false);
    // Looking at the Deleted list takes away its mark.
    await client.call("POST", `/api/groups/${group.id}/deleted-pages/seen`);
    expect((await deletedList()).find((each) => each.id === doomed.id)?.isNew).toBe(false);

    // It cannot be changed while deleted, but the dashboard can still open it.
    expect((await client.call<WorkspaceItem>("GET", `/api/items/${doomed.id}`)).deleted).toMatchObject({ by: "ada", rootId: doomed.id });
    await expect(ownerSave(doomed.id, "No.")).rejects.toMatchObject({ status: 409 });

    const back = await other.call("undelete_page", { page: "Doomed" });
    expect(back).toMatchObject({ id: doomed.id, pagesInside: 2, inside: null });
    expect(back.message).toBe('The page "Doomed" was brought back at the top level, with the 2 pages inside it.');
    expect(await markdownOf(doomed.id)).toBe("Version two.\n\n↳ Inner one\n↳ Inner two");
    expect((await mcp.call("list_page_versions", { page: doomed.id })).map((each: { version: number }) => each.version)).toEqual([2, 1]);
    expect(await markdownOf(inner.id)).toBe("Inner text.");
    expect(await deletedList()).not.toContainEqual(expect.objectContaining({ rootId: doomed.id }));
  });

  it("brings a page back where it sat among the pages beside it, or at the top level when the parent is gone", async () => {
    const parent = await mcp.call("create_page", { name: "Parent", markdown: "One." });
    await mcp.call("create_page", { name: "First child", inside: parent.id });
    const child = await mcp.call("create_page", { name: "Child", inside: parent.id });
    await mcp.call("create_page", { name: "Last child", inside: parent.id });
    expect(await markdownOf(parent.id)).toBe("One.\n\n↳ First child\n↳ Child\n↳ Last child");
    await mcp.call("delete_item", { item: child.id });
    expect(await markdownOf(parent.id)).toBe("One.\n\n↳ First child\n↳ Last child");
    // A page put inside meanwhile goes after the others, and the page brought back goes where it was.
    await mcp.call("create_page", { name: "Newer child", inside: parent.id });
    expect((await mcp.call("undelete_page", { page: child.id })).message).toBe('The page "Child" was brought back inside "Parent".');
    expect(await markdownOf(parent.id)).toBe("One.\n\n↳ First child\n↳ Child\n↳ Last child\n↳ Newer child");

    // Deleted again, and its parent deleted after it: it comes back at the end of the top level.
    await mcp.call("delete_item", { item: child.id });
    await mcp.call("delete_item", { item: parent.id });
    const back = await mcp.call("undelete_page", { page: child.id });
    expect(back).toMatchObject({ inside: null });
    const top = (await client.call<GroupView[]>("GET", "/api/groups"))
      .find((each) => each.id === group.id)!
      .items.filter((each) => each.kind === "page" && (each.parentId ?? null) === null)
      .sort((a, b) => a.position! - b.position!);
    expect(top.at(-1)?.id).toBe(child.id);
    // The parent went with the three pages still inside it, but not with the child, which was in the Deleted list already.
    expect((await deletedList()).find((each) => each.id === parent.id)).toMatchObject({ pagesInside: 3 });
    expect((await mcp.call("undelete_page", { page: child.id })).error).toBe('The page "Child" is not in the Deleted list.');
  });

  it("removes a deleted page for good, which only the owner can do and which removes what only it used", async () => {
    const target = await mcp.call("create_page", { name: "Removed target", markdown: "Words only this page has, kept once." });
    await mcp.call("write_page", { page: target.id, markdown: "Words only this page has, changed." });
    const naming = await mcp.call("create_page", { name: "Naming", markdown: "See [[Removed target]]." });
    await mcp.call("delete_item", { item: target.id });
    // A name an agent wrote between double square brackets is plain text, so it needs no page to be read.
    expect(await markdownOf(naming.id)).toBe("See Removed target.");

    // No agent tool removes a page for good.
    expect(await mcp.call("remove_page", { page: target.id })).toHaveProperty("error");
    const objects = () => {
      const db = new Database(path.join(home, "catervas.db"), { readonly: true });
      try {
        return (db.prepare(`SELECT COUNT(*) AS n FROM page_objects WHERE group_id = ?`).get(group.id) as { n: number }).n;
      } finally {
        db.close();
      }
    };
    const before = objects();
    await client.call("DELETE", `/api/items/${target.id}/for-good`);
    // Its two versions' words were used by nothing else.
    expect(objects()).toBe(before - 2);
    await expect(client.call("GET", `/api/items/${target.id}`)).rejects.toMatchObject({ status: 404 });
    expect(await markdownOf(naming.id)).toBe("See Removed target.");
    // A page not in the Deleted list cannot be removed for good.
    await expect(client.call("DELETE", `/api/items/${naming.id}/for-good`)).rejects.toMatchObject({ status: 409 });
  });
});

describe("the mark on a page someone else changed", () => {
  it("is set only by someone else, and says in words who put pages inside", async () => {
    const mine = await client.call<WorkspaceItem>("POST", `/api/groups/${group.id}/items`, { kind: "page", name: "Owner's page" });
    await ownerSave(mine.id, "Typed by the owner.");
    expect((await summaryOf(mine.id))?.changed).toBeUndefined();
    await client.call("POST", `/api/items/${mine.id}/seen`);
    await mcp.call("create_page", { name: "Filed one", inside: mine.id });
    await mcp.call("create_page", { name: "Filed two", inside: mine.id });
    // Filing pages inside makes no version, so there is no version to offer, only the words.
    expect((await summaryOf(mine.id))?.changed).toEqual({ seenVersion: 1, by: [], versions: null, filed: [{ by: "ada", added: 2, removed: 0 }] });
    await client.call("POST", `/api/items/${mine.id}/seen`);
    // The owner's own filing marks nothing.
    await client.call("POST", `/api/groups/${group.id}/items`, { kind: "page", name: "Owner filed", parentId: mine.id });
    expect((await summaryOf(mine.id))?.changed).toBeUndefined();
  });

  it("tells an agent which pages it has read were changed by someone else since", async () => {
    const page = await mcp.call("create_page", { name: "Read by bea", markdown: "One." });
    await other.call("read_page", { page: page.id });
    const before = ((await other.call("list_items")) as { id: string; changedSinceYouRead?: boolean }[]).find((each) => each.id === page.id);
    expect(before?.changedSinceYouRead).toBeUndefined();
    await mcp.call("write_page", { page: page.id, markdown: "Two." });
    const after = ((await other.call("list_items")) as { id: string; changedSinceYouRead?: boolean }[]).find((each) => each.id === page.id);
    expect(after?.changedSinceYouRead).toBe(true);
    // Its own changes never mark a page for the agent that made them.
    const own = ((await mcp.call("list_items")) as { id: string; changedSinceYouRead?: boolean }[]).find((each) => each.id === page.id);
    expect(own?.changedSinceYouRead).toBeUndefined();
  });
});

describe("the changeover", () => {
  const homes: string[] = [];
  afterEach(() => {
    for (const each of homes.splice(0)) fs.rmSync(each, { recursive: true, force: true });
  });

  it("marks nothing: documents turned into pages and pages from before this stage start as seen by the owner", () => {
    const dir = tempHome();
    homes.push(dir);
    const file = path.join(dir, "catervas.db");
    const first = new Store(file);
    first.saveGroup({ id: "grp_c", ownerId: "local", name: "C", connectors: [], skills: [], github: null } as never);
    const items = new WorkspaceItems(first);
    const parent = items.createPage("grp_c", "From stage 3", "alice", "Agent's words.");
    items.createPage("grp_c", "Inside it", "alice", "", parent.id);
    first.close();
    // As stage 3 left it: no record of what the owner has seen, and a document not yet turned into a page.
    const db = new Database(file);
    db.exec(`DROP TABLE page_seen; DROP TABLE page_filed;`);
    // Back to before step 28, the step for the Deleted list and what the owner has seen. The steps after it, for
    // jobs kept on their own and those that came later, only make tables that are left alone when they are there.
    db.pragma(`user_version = 27`);
    db.prepare(
      `INSERT INTO workspace_items (id, owner_id, group_id, folder_id, kind, name, content, revision, updated_by, created_at, updated_at)
       VALUES ('doc_c1', 'local', 'grp_c', NULL, 'document', 'Minutes', ?, 3, 'alice', 1000, 2000)`,
    ).run(JSON.stringify({ markdown: "We met.", blocks: null }));
    db.close();

    const store = new Store(file);
    const after = new WorkspaceItems(store);
    const pages = after.summaries("grp_c").filter((each) => each.kind === "page");
    expect(pages.map((each) => each.name).sort()).toEqual(["From stage 3", "Inside it", "Minutes"]);
    expect(pages.filter((each) => each.changed)).toEqual([]);
    store.close();
  });
});
