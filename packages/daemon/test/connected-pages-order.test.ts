import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startDaemon, type GroupView, type WorkspaceItem, type WorkspaceItemSummary } from "../src/index.js";
import { Client, tempHome } from "./helpers.js";

/*
 * Connected pages, stage 2b (2026-11-18): the dashboard drags a page between two rows of the sidebar's tree, which
 * puts it inside a page, or at the top level, at that place among the pages beside it. Since 18 December 2026 the
 * place is kept in `artifact_order` only, and never in the text of the page it sits inside.
 */

let client: Client;
let group: GroupView;

beforeAll(async () => {
  client = new Client(await startDaemon({ home: tempHome(), port: 0 }));
  group = await client.call<GroupView>("POST", "/api/groups", { name: "order" });
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
});

const make = (name: string, parentId: string | null = null) =>
  client.call<WorkspaceItem>("POST", `/api/groups/${group.id}/items`, { kind: "page", name, parentId });
const summaries = async () =>
  (await client.call<(GroupView & { items: WorkspaceItemSummary[] })[]>("GET", "/api/groups")).find((each) => each.id === group.id)!.items;
/** The names of the pages inside a page, or at the top level with null, in their order. */
const order = async (parentId: string | null) =>
  (await summaries())
    .filter((item) => item.kind === "page" && (item.parentId ?? null) === parentId)
    .sort((a, b) => a.position! - b.position!)
    .map((item) => item.name);
const move = (id: string, parentId: string | null, before?: string | null) => client.call<WorkspaceItem>("PATCH", `/api/items/${id}`, { parentId, before });

describe("the order of pages beside each other", () => {
  it("puts each new top-level page after the others, and keeps the order the owner gives", async () => {
    const apple = await make("Apple");
    const banana = await make("Banana");
    const cherry = await make("Cherry");
    expect(await order(null)).toEqual(["Apple", "Banana", "Cherry"]);

    await move(cherry.id, null, apple.id);
    expect(await order(null)).toEqual(["Cherry", "Apple", "Banana"]);
    await move(cherry.id, null, null);
    expect(await order(null)).toEqual(["Apple", "Banana", "Cherry"]);
    await move(banana.id, null, apple.id);
    expect(await order(null)).toEqual(["Banana", "Apple", "Cherry"]);
    // A page made afterwards comes after those the owner ordered.
    await make("Aardvark");
    expect(await order(null)).toEqual(["Banana", "Apple", "Cherry", "Aardvark"]);
  });

  it("orders the pages inside a page by artifact_order, without a new revision of the parent or a line in its text", async () => {
    const parent = await make("Shelf");
    const one = await make("One", parent.id);
    const two = await make("Two", parent.id);
    const three = await make("Three", parent.id);
    expect(await order(parent.id)).toEqual(["One", "Two", "Three"]);
    const revision = (await client.call<WorkspaceItem>("GET", `/api/items/${parent.id}`)).revision;

    await move(three.id, parent.id, one.id);
    expect(await order(parent.id)).toEqual(["Three", "One", "Two"]);
    const after = await client.call<WorkspaceItem>("GET", `/api/items/${parent.id}`);
    expect(after.revision).toBe(revision);
    expect(after.content.blocks).toBeNull();

    await move(three.id, parent.id, null);
    expect(await order(parent.id)).toEqual(["One", "Two", "Three"]);
    // Many moves to the same place keep finding room between two pages, and every other page keeps its place.
    for (let round = 0; round < 60; round++) await move(round % 2 === 0 ? three.id : one.id, parent.id, two.id);
    expect(await order(parent.id)).toEqual(["Three", "One", "Two"]);
    await move(two.id, parent.id, three.id);
    expect(await order(parent.id)).toEqual(["Two", "Three", "One"]);
  });

  it("moves a page into another page at a place, and back out to the top level at a place", async () => {
    const box = await make("Box");
    const first = await make("First", box.id);
    const loose = await make("Loose");
    await move(loose.id, box.id, first.id);
    expect(await order(box.id)).toEqual(["Loose", "First"]);
    expect((await summaries()).find((item) => item.id === loose.id)).toMatchObject({ parentId: box.id, path: "Box/Loose", position: 0 });

    const firstOnTop = (await summaries()).find((item) => item.kind === "page" && item.parentId === null && item.position === 0)!;
    await move(loose.id, null, firstOnTop.id);
    expect((await order(null))[0]).toBe("Loose");
    expect(await order(box.id)).toEqual(["First"]);
  });

  it("keeps the order of the pages inside whatever an editor saves, lines of pages inside from before included", async () => {
    type Block = { id?: string; type: string; props?: { pageId?: string }; content?: unknown };
    const parent = await make("Desk");
    const a = await make("A", parent.id);
    const b = await make("B", parent.id);
    const c = await make("C", parent.id);
    const opened = await client.call<WorkspaceItem>("GET", `/api/items/${parent.id}`);
    // Meanwhile C is dragged before A in the sidebar.
    await move(c.id, parent.id, a.id);
    expect(await order(parent.id)).toEqual(["C", "A", "B"]);

    // An editor from before 18 December 2026 saves the lines of the pages inside in another order, with a line typed by
    // the owner. The lines are not text, so they are dropped, and the order stays the sidebar's.
    const typed: Block = { type: "paragraph", content: [{ type: "text", text: "Typed meanwhile", styles: {} }] };
    const lines = (ids: string[]): Block[] => ids.map((pageId) => ({ type: "page", props: { pageId } }));
    const saved = await client.call<WorkspaceItem>("PUT", `/api/items/${parent.id}/content`, {
      revision: opened.revision,
      content: { markdown: "", blocks: [typed, ...lines([b.id, a.id, c.id])] },
    });
    expect(await order(parent.id)).toEqual(["C", "A", "B"]);
    expect((saved.content as { markdown: string }).markdown).toBe("Typed meanwhile");
    expect((saved.content as { blocks: Block[] }).blocks.map((block) => block.type)).toEqual(["paragraph"]);
  });

  it("puts a new top-level page at the end even when its name comes first, as a new page inside goes at the end", async () => {
    const own = await client.call<GroupView>("POST", "/api/groups", { name: "new pages at the end" });
    const makeHere = (name: string) => client.call<WorkspaceItem>("POST", `/api/groups/${own.id}/items`, { kind: "page", name });
    await makeHere("Start here");
    await makeHere("Roadmap");
    await makeHere("New page");
    const top = (await client.call<(GroupView & { items: WorkspaceItemSummary[] })[]>("GET", "/api/groups"))
      .find((each) => each.id === own.id)!
      .items.filter((item) => item.kind === "page" && (item.parentId ?? null) === null)
      .sort((a, b) => a.position! - b.position!)
      .map((item) => item.name);
    expect(top).toEqual(["Start here", "Roadmap", "New page"]);
  });

  it("refuses a place beside a page that is not where the page is going", async () => {
    const left = await make("Left");
    const right = await make("Right");
    const inner = await make("Inner", left.id);
    await expect(move(right.id, null, inner.id)).rejects.toMatchObject({ status: 400 });
    await expect(client.call("PATCH", `/api/items/${right.id}`, { before: left.id })).rejects.toMatchObject({ status: 400 });
    expect((await summaries()).find((item) => item.id === right.id)?.parentId).toBeNull();
  });
});
