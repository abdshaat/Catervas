import Database from "better-sqlite3";
import fs from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import { agentPaths, dbFile } from "@catervas/core";
import { Client, boot, tempHome } from "./helpers.js";

let home: string;
let client: Client;

beforeEach(async () => {
  home = tempHome();
  client = await boot(home);
});
afterEach(async () => {
  await client.destroyAll();
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

/** Change the database as time does. */
const inDatabase = (sql: string, ...values: unknown[]) => {
  const db = new Database(dbFile(home));
  try {
    return db.prepare(sql).run(...values);
  } finally {
    db.close();
  }
};

describe("the deletion of an agent", () => {
  it("gives way while an agent with a long history is deleted", async () => {
    const agent = await client.createAgent({ start: false });
    inDatabase(`INSERT INTO events (agent_id, seq, session_id, ts, type, payload) WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 2500) SELECT ?, 1000 + i, NULL, 1, 'turn.start', '{"type":"turn.start"}' FROM n`, agent.id);
    const db = new Database(dbFile(home), { readonly: true });
    const count = db.prepare(`SELECT count(*) AS n FROM events WHERE agent_id = ?`).pluck();
    // What others see of the history while the deletion goes on.
    const seen = new Set<unknown>();
    let going = true;
    const others = () => void (going && (seen.add(count.get(agent.id)), setImmediate(others)));
    others();
    await client.daemon.manager.destroy(agent.id);
    going = false;
    expect([...seen]).toEqual(expect.arrayContaining([1500, 500]));
    expect(count.get(agent.id)).toBe(0);
    expect(client.daemon.manager.list()).toEqual([]);
    db.close();
  });

  it("leaves no word of its threads in the files of the database", async () => {
    const agent = await client.createAgent({ start: false });
    inDatabase(`INSERT INTO events (agent_id, seq, session_id, ts, type, payload) VALUES (?, 1000, NULL, 1, 'message.delta', '{"type":"message.delta","role":"user","text":"secret-words"}')`, agent.id);
    const holds = () => [dbFile(home), `${dbFile(home)}-wal`].some((file) => fs.existsSync(file) && fs.readFileSync(file).includes("secret-words"));
    expect(holds()).toBe(true);
    await client.daemon.manager.destroy(agent.id);
    await expect.poll(holds, { timeout: 10_000, interval: 200 }).toBe(false);
  });

  it("tries again later when the disk has no room for the journal, and Catervas goes on", async () => {
    const agent = await client.createAgent({ start: false });
    const { manager } = client.daemon;
    const store = (manager as unknown as { store: { emptyJournalNow(): boolean } }).store;
    const full = vi.spyOn(store, "emptyJournalNow").mockImplementation(() => {
      throw new Error("database or disk is full");
    });
    // An error in a timer reaches nobody who asked, so the test looks for it here.
    const unhandled = vi.fn();
    process.on("uncaughtException", unhandled);
    try {
      await manager.destroy(agent.id);
      await expect.poll(() => full.mock.calls.length, { timeout: 10_000 }).toBe(1);
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(unhandled).not.toHaveBeenCalled();
      expect(manager.list()).toEqual([]);
    } finally {
      process.off("uncaughtException", unhandled);
      full.mockRestore();
    }
  });

  /** Start the deletion of an agent with a history so long that others work between its parts. */
  const deleting = async () => {
    const group = await client.call<{ id: string }>("POST", "/api/groups", { name: "Shop" });
    const agent = await client.createAgent({ start: false, groupId: group.id });
    inDatabase(`INSERT INTO events (agent_id, seq, session_id, ts, type, payload) WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 80000) SELECT ?, 1000 + i, NULL, 1, 'turn.start', '{"type":"turn.start"}' FROM n`, agent.id);
    const db = new Database(dbFile(home), { readonly: true });
    const count = db.prepare(`SELECT count(*) FROM events WHERE agent_id = ?`).pluck();
    const left = () => (db.open ? Number(count.get(agent.id)) : 0);
    const gone = client.daemon.manager.destroy(agent.id).finally(() => db.close());
    while (left() === 80_000) await new Promise((resolve) => setImmediate(resolve));
    return { agent, left, gone, folder: agentPaths(agent.id, home).root };
  };

  it("answers that there is no such agent while it is deleted, whatever is asked of it", async () => {
    const { agent, left, gone, folder } = await deleting();
    const at = `/api/agents/${agent.id}`;
    const terminal = new WebSocket(`${client.daemon.url.replace("http", "ws")}${at}/terminal`, { headers: { authorization: `Bearer ${client.daemon.token}` } });
    const shown = new Promise<unknown>((resolve) => terminal.once("message", (data) => resolve(JSON.parse(String(data)))));
    const answers = await Promise.all(
      ([
        ["PATCH", at, { name: "another name" }],
        ["GET", at],
        ["GET", `${at}/files`],
        ["PUT", `${at}/files/instructions`, { content: "x" }],
        ["GET", `${at}/skills`],
        ["POST", `${at}/skills`, { name: "x", description: "x", content: "x" }],
        ["POST", `${at}/sessions`],
        ["POST", `${at}/start`],
        ["POST", `${at}/jobs`, {}],
        ["DELETE", at],
      ] as const).map(([method, route, body]) => client.call(method, route, body).then(() => `${method} ${route} was accepted`, (error: Error & { status?: number }) => `${error.status} ${error.message}`)),
    );
    expect(await shown).toEqual({ type: "error", error: "There is no agent with that id." });
    expect([...new Set(answers)]).toEqual(["404 There is no agent with that id."]);
    // The answers came in the middle of the deletion, and not after it.
    expect(left()).toBeGreaterThan(0);
    await gone;
    expect(fs.existsSync(folder)).toBe(false);
  });

  it("leaves nothing behind when Catervas itself changes the agent while it is deleted", async () => {
    const { agent, left, gone, folder } = await deleting();
    const { manager } = client.daemon;
    // Not by way of a request: the new name goes into a file of the agent's folder.
    manager.update(agent.id, { name: "another name" });
    const started = manager.start(agent.id);
    expect(left()).toBeGreaterThan(0);
    await gone;
    await expect(started).rejects.toMatchObject({ status: 404 });
    expect(fs.existsSync(folder)).toBe(false);
    expect(manager.list()).toEqual([]);
  });
});
