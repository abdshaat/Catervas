import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DB_NAME } from "@catervas/core";
import { startDaemon, type AgentView, type GroupView, type KanbanBoard, type KanbanCardDetail } from "../src/index.js";
import { openSqliteFile } from "../src/sql.js";
import { KANBAN_CARD_TABLES } from "../src/store-workspace.js";
import { Client, tempHome } from "./helpers.js";

/*
 * Moving board cards to another workspace: a card with everything kept about it, a sub-card on its own, or a whole
 * board. Only someone who is an Owner of both workspaces may move cards. The cloud's way of moving, which copies,
 * checks and then removes, is tried here too, stopped halfway and run again.
 */

let client: Client;
let home: string;
let shop: GroupView;
let office: GroupView;
let agent: AgentView;

const board = (groupId: string) => client.call<KanbanBoard>("GET", `/api/groups/${groupId}/kanban`);
const addCard = (groupId: string, body: Record<string, unknown>) => client.call<KanbanCardDetail>("POST", `/api/groups/${groupId}/kanban/cards`, body);
const readCard = (groupId: string, id: string) => client.call<KanbanCardDetail>("GET", `/api/groups/${groupId}/kanban/cards/${id}`);
const move = (from: string, body: Record<string, unknown>) => client.call<{ moved: number }>("POST", `/api/groups/${from}/kanban/move-to-workspace`, body);
const columnId = (all: KanbanBoard, name: string) => all.columns.find((each) => each.name === name)!.id;

beforeAll(async () => {
  home = tempHome();
  client = new Client(await startDaemon({ home, port: 0 }));
  shop = await client.call<GroupView>("POST", "/api/groups", { name: "Shop" });
  office = await client.call<GroupView>("POST", "/api/groups", { name: "Office" });
  agent = await client.createAgent({ name: "shopkeeper", groupId: shop.id });
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
});

describe("moving cards to another workspace", () => {
  it("moves a card with its sub-cards, comments, history, priority and files, keeping their ids", async () => {
    await client.call("POST", `/api/groups/${shop.id}/kanban/columns`, { name: "Review" });
    const all = await board(shop.id);
    const card = await addCard(shop.id, { title: "Open the new branch", columnId: columnId(all, "Review"), priority: "high", startDate: "2026-12-01", labels: ["Launch"] });
    const sub = await addCard(shop.id, { title: "Hire two people", parentId: card.id, assignee: agent.id });
    await client.call("POST", `/api/groups/${shop.id}/kanban/cards/${sub.id}/comments`, { body: "Ask the agency." });
    const send = await fetch(`${client.daemon.url}/api/groups/${shop.id}/kanban/cards/${card.id}/files?name=plan.txt`, {
      method: "POST",
      headers: { authorization: `Bearer ${client.daemon.token}`, "content-type": "application/octet-stream" },
      body: "The plan.",
    });
    expect(send.status).toBe(201);

    expect(await move(shop.id, { toGroupId: office.id, cardIds: [card.id] })).toEqual({ moved: 2, toGroupId: office.id });

    // Gone from the shop, both of them.
    const left = await board(shop.id);
    expect(left.cards.some((each) => each.id === card.id || each.id === sub.id)).toBe(false);
    // In the office, with the same ids, in a column of the same name that was added for it.
    const there = await board(office.id);
    expect(there.columns.map((column) => column.name)).toEqual(["To do", "Doing", "Done", "Review"]);
    const moved = await readCard(office.id, card.id);
    expect(moved).toMatchObject({ title: "Open the new branch", priority: "high", startDate: "2026-12-01", labels: ["Launch"], columnId: columnId(there, "Review") });
    expect(moved.subCardList.map((each) => each.id)).toEqual([sub.id]);
    expect(moved.history.at(-1)!.what).toBe("moved it here from the workspace Shop");
    // The file was copied into the office's files, and its bytes came along.
    expect(moved.files.map((file) => file.name)).toEqual(["plan.txt"]);
    const bytes = await fetch(`${client.daemon.url}/api/groups/${office.id}/files/${moved.files[0]!.id}`, { headers: { authorization: `Bearer ${client.daemon.token}` } });
    expect(await bytes.text()).toBe("The plan.");
    // The agent stays in its own workspace, so the sub-card is given to nobody, with a comment that says who had it.
    const movedSub = await readCard(office.id, sub.id);
    expect(movedSub.assignee).toBeNull();
    expect(movedSub.parentId).toBe(card.id);
    expect(movedSub.comments.map((comment) => comment.body)).toEqual(["Ask the agency.", "shopkeeper had this card in Shop, and is not in this workspace, so it is now given to nobody."]);
  });

  it("makes a sub-card moved on its own an ordinary card, and leaves its card behind", async () => {
    const card = await addCard(shop.id, { title: "Stocktake" });
    const sub = await addCard(shop.id, { title: "Count the till", parentId: card.id });
    await move(shop.id, { toGroupId: office.id, cardIds: [sub.id] });
    expect((await readCard(shop.id, card.id)).subCardList).toEqual([]);
    const moved = await readCard(office.id, sub.id);
    expect(moved.parentId).toBeNull();
    expect((await board(office.id)).cards.find((each) => each.id === sub.id)!.parentId).toBeNull();
    expect((await readCard(shop.id, card.id)).history.map((line) => line.what)).toContain(`moved the sub-card "Count the till" to the workspace Office`);
  });

  it("moves a card with all three levels under it, and a sub-card on its own with the cards under it", async () => {
    const card = await addCard(shop.id, { title: "Build the shop app" });
    const part = await addCard(shop.id, { title: "Payments", parentId: card.id });
    const task = await addCard(shop.id, { title: "Take a deposit", parentId: part.id });
    const other = await addCard(shop.id, { title: "Emails", parentId: card.id });
    const otherTask = await addCard(shop.id, { title: "Send the confirmation", parentId: other.id });
    await move(shop.id, { toGroupId: office.id, cardIds: [card.id] });
    for (const id of [card.id, part.id, task.id, other.id, otherTask.id]) {
      await expect(readCard(shop.id, id)).rejects.toMatchObject({ status: 404 });
    }
    expect((await readCard(office.id, task.id)).parentId).toBe(part.id);
    expect((await readCard(office.id, part.id)).parentId).toBe(card.id);
    expect((await board(office.id)).cards.filter((each) => [part.id, task.id, other.id, otherTask.id].includes(each.id))).toHaveLength(4);
    // A sub-card moved back on its own becomes a card of the board there, and the card under it comes with it.
    await move(office.id, { toGroupId: shop.id, cardIds: [other.id] });
    expect((await readCard(shop.id, other.id)).parentId).toBeNull();
    expect((await readCard(shop.id, otherTask.id)).parentId).toBe(other.id);
    await expect(readCard(office.id, otherTask.id)).rejects.toMatchObject({ status: 404 });
    expect((await readCard(office.id, card.id)).subCardList.map((each) => each.id)).toEqual([part.id]);
  });

  it("moves a whole board, every column and every card, in their order", async () => {
    const empty = await client.call<GroupView>("POST", "/api/groups", { name: "Archive" });
    const before = await board(shop.id);
    const order = before.cards.filter((each) => !each.parentId && each.columnId === columnId(before, "To do")).map((each) => each.id);
    await move(shop.id, { toGroupId: empty.id, wholeBoard: true });
    expect((await board(shop.id)).cards).toEqual([]);
    const after = await board(empty.id);
    expect(after.columns.map((column) => column.name)).toEqual(before.columns.map((column) => column.name));
    expect(after.cards).toHaveLength(before.cards.length);
    expect(after.cards.filter((each) => !each.parentId && each.columnId === columnId(after, "To do")).map((each) => each.id)).toEqual(order);
    // Both workspaces keep a record of the move.
    const db = openSqliteFile(path.join(home, DB_NAME));
    try {
      const records = db.prepare(`SELECT group_id, direction, other_name FROM kanban_moves WHERE group_id IN (?, ?) ORDER BY id`).all(shop.id, empty.id);
      expect(records).toEqual(expect.arrayContaining([{ group_id: shop.id, direction: "out", other_name: "Archive" }, { group_id: empty.id, direction: "in", other_name: "Shop" }]));
    } finally {
      db.close();
    }
  });

  it("is refused to someone who is not an Owner of both workspaces, and for a card that is not there", async () => {
    const card = await addCard(shop.id, { title: "Stays here" });
    await expect(move(shop.id, { toGroupId: office.id, cardIds: ["kcard_nothere"] })).rejects.toMatchObject({ status: 404 });
    await expect(move(shop.id, { toGroupId: shop.id, cardIds: [card.id] })).rejects.toMatchObject({ status: 400 });
    await expect(move(shop.id, { toGroupId: office.id })).rejects.toMatchObject({ status: 400 });
    expect((await board(shop.id)).cards.some((each) => each.id === card.id)).toBe(true);
  });

  it("packs every table that keeps something of a card, so that a move leaves nothing behind", () => {
    const db = openSqliteFile(path.join(home, DB_NAME));
    try {
      const tables = (db.prepare(`SELECT name, sql FROM sqlite_master WHERE type = 'table'`).all() as { name: string; sql: string }[])
        .filter((table) => /REFERENCES kanban_cards\(id\)/.test(table.sql))
        .map((table) => table.name);
      // Comments and files are packed on their own; a card with a waiting email is never moved.
      const handled = new Set<string>([...KANBAN_CARD_TABLES, "kanban_comments", "kanban_card_files", "email_pending_sends"]);
      expect(tables.filter((table) => !handled.has(table))).toEqual([]);
    } finally {
      db.close();
    }
  });
});

describe("the cloud's way of moving: copy, check, then remove", () => {
  it("leaves exactly one copy when a move stopped after copying is run again", async () => {
    const daemon = client.daemon as unknown as { manager: { cardMoves: import("../src/kanban-moves.js").CardMoves } };
    const moves = daemon.manager.cardMoves;
    const from = await client.call<GroupView>("POST", "/api/groups", { name: "Left" });
    const to = await client.call<GroupView>("POST", "/api/groups", { name: "Right" });
    const card = await addCard(from.id, { title: "Half moved" });
    await addCard(from.id, { title: "Its sub-card", parentId: card.id });
    await client.call("POST", `/api/groups/${from.id}/kanban/cards/${card.id}/comments`, { body: "One comment." });

    // On one computer a copy cannot sit beside its original, so the copy is written into a second database, as the
    // other workspace's storage is in the cloud.
    const pack = moves.pack(from.id, "Left", [card.id]);
    expect(pack.cardIds).toHaveLength(2);
    // The originals are taken out of this database first, standing in for the second storage.
    const db = openSqliteFile(path.join(home, DB_NAME));
    try {
      db.prepare(`DELETE FROM kanban_cards WHERE id = ?`).run(card.id);
    } finally {
      db.close();
    }
    // The copy, then the move stops before the originals are removed. Running it again writes nothing new.
    const first = await moves.receive(to.id, "Right", pack, { personId: null, name: null });
    expect(first.written.sort()).toEqual([...pack.cardIds].sort());
    const again = await moves.receive(to.id, "Right", pack, { personId: null, name: null });
    expect(again.written).toEqual([]);
    expect(again.present.sort()).toEqual([...pack.cardIds].sort());
    const right = await board(to.id);
    expect(right.cards.filter((each) => each.title === "Half moved")).toHaveLength(1);
    expect(right.cards.filter((each) => each.title === "Its sub-card")).toHaveLength(1);
    expect((await readCard(to.id, card.id)).comments.filter((comment) => comment.body === "One comment.")).toHaveLength(1);
    // Removing is refused while the other workspace lacks a card of the pack.
    expect(() => moves.remove(from.id, pack, { written: [], present: [] }, to.id, "Right", { personId: null, name: null })).toThrow(/did not receive/);
  });
});
