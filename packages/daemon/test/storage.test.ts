import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { agentPaths, dbFile } from "@catervas/core";
import type { StorageView } from "../src/index.js";
import { compactDatabase } from "../src/sql.js";
import { Storage, measure } from "../src/storage.js";
import { AgentData } from "../src/store-agent.js";
import { Client, backUp, boot, reply, tempHome, turnsEnded } from "./helpers.js";

/**
 * What Catervas keeps on this computer, and the deletion of what is older than 30 or 60 days (owner, 22 December
 * 2026). What is deleted is gone for good, so most of these tests are about what stays.
 */

const DAY = 24 * 60 * 60 * 1000;
const PROGRAM_ID = "11111111-2222-4333-8444-555555555555";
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

const settled = async (): Promise<StorageView> => {
  for (;;) {
    const view = await client.call<StorageView>("GET", "/api/storage");
    if (!view.measuring && !view.cleaning) return view;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
};
const measured = async () => {
  await client.call("POST", "/api/storage/measure");
  return settled();
};
const clean = async (days: number, ...kinds: string[]) => {
  await client.call("POST", "/api/storage/clean", { days, kinds });
  return settled();
};
const old = (view: StorageView, days: 30 | 60, kind: string) => view.old![days].find((each) => each.kind === kind)!;
const put = (file: string, bytes: number, daysOld = 0) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.alloc(bytes, 1));
  const at = (Date.now() - daysOld * DAY) / 1000;
  fs.utimesSync(file, at, at);
  return file;
};
/** Change the database as time does. */
const inDatabase = (sql: string, ...values: unknown[]) => {
  const db = new Database(dbFile(home));
  try {
    return db.prepare(sql).run(...values);
  } finally {
    db.close();
  }
};
/** A conversation that nobody used for so many days, with the program's own file of it. */
async function conversation(agentId: string, daysOld: number, programId: string | null = PROGRAM_ID) {
  const session = await client.newSession(agentId);
  await client.ask(agentId, session.id, "echo hello");
  inDatabase(`UPDATE session_activity SET last_active_at = ? WHERE session_id = ?`, Date.now() - daysOld * DAY, session.id);
  if (programId) inDatabase(`UPDATE sessions SET harness_session_id = ? WHERE id = ?`, programId, session.id);
  return session.id;
}
const backup = (name: string, daysOld: number) => {
  put(path.join(home, "backups", name, "catervas.db"), 200_000);
  fs.writeFileSync(path.join(home, "backups", name, "backup.json"), JSON.stringify({ createdAt: Date.now() - daysOld * DAY, bytes: 200_000, unread: 0 }));
};
const sessions = async (agentId: string) => (await client.call<{ id: string }[]>("GET", `/api/agents/${agentId}/sessions`)).map((each) => each.id);

describe("what Catervas keeps on this computer", () => {
  it("adds up each part, and counts nothing two times", async () => {
    const agent = await client.createAgent({ start: false });
    const paths = agentPaths(agent.id, home);
    // An agent has files of its own from the start, such as its skills.
    const first = Object.fromEntries((await measured()).parts.map((each) => [each.part, each.bytes!]));
    put(path.join(paths.home, ".cache/pip/wheel"), 3_000_000);
    put(path.join(paths.home, "notes.md"), 1_000_000);
    put(path.join(paths.workspace, "movie.bin"), 5_000_000);
    put(path.join(home, "catervas.db.before-sheets-left"), 2_000_000);
    fs.linkSync(path.join(paths.home, "notes.md"), path.join(paths.home, "same.md"));
    const view = await measured();
    const bytes = Object.fromEntries(view.parts.map((each) => [each.part, each.bytes!]));
    const about = (part: string, expected: number) => {
      expect(bytes[part]! - first[part]!, part).toBeGreaterThanOrEqual(expected);
      expect(bytes[part]! - first[part]!, part).toBeLessThan(expected + 500_000);
    };
    about("downloads", 3_000_000);
    about("agents", 1_000_000);
    about("projects", 5_000_000);
    about("copies", 2_000_000);
    expect(bytes.database).toBeGreaterThan(0);
    expect(view.total).toBe(view.parts.reduce((sum, each) => sum + each.bytes!, 0));
    expect(view.at).toBeGreaterThan(Date.now() - 60_000);
  });

  it("does not follow a link out of the folder", async () => {
    const away = put(path.join(home, "away", "big.bin"), 4_000_000);
    fs.mkdirSync(path.join(home, "in"));
    fs.symlinkSync(path.dirname(away), path.join(home, "in", "link"));
    expect((await measure(path.join(home, "in"), new Set())).bytes).toBeLessThan(10_000);
  });

  it("looks at 20,000 files while Catervas goes on answering", async () => {
    const agent = await client.createAgent({ start: false });
    const own = agentPaths(agent.id, home).home;
    for (let dir = 0; dir < 100; dir++) {
      fs.mkdirSync(path.join(own, "many", String(dir)), { recursive: true });
      for (let file = 0; file < 200; file++) fs.writeFileSync(path.join(own, "many", String(dir), String(file)), "x");
    }
    await client.call("POST", "/api/storage/measure");
    let slowest = 0;
    for (;;) {
      const asked = performance.now();
      const view = await client.call<StorageView>("GET", "/api/storage");
      slowest = Math.max(slowest, performance.now() - asked);
      if (!view.measuring) break;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(slowest).toBeLessThan(1_000);
  }, 60_000);
});

describe("the deletion of old data", () => {
  it("shows for each age what goes, and then deletes exactly that", async () => {
    put(path.join(home, "catervas.db.before-own-jobs"), 1_000_000, 45);
    put(path.join(home, "catervas.db.before-sheets-left"), 2_000_000, 70);
    put(path.join(home, "catervas.db.before-standalone-pages"), 3_000_000, 5);
    const before = await measured();
    expect(old(before, 30, "copies")).toMatchObject({ count: 2, bytes: expect.any(Number) });
    expect(old(before, 30, "copies").bytes).toBeGreaterThanOrEqual(3_000_000);
    expect(old(before, 60, "copies").count).toBe(1);
    const after = await clean(60, "copies");
    expect(after.cleaned).toMatchObject({ days: 60, failed: 0, bytes: old(before, 60, "copies").bytes });
    expect(fs.existsSync(path.join(home, "catervas.db.before-sheets-left"))).toBe(false);
    expect(fs.existsSync(path.join(home, "catervas.db.before-own-jobs"))).toBe(true);
    expect(fs.existsSync(path.join(home, "catervas.db.before-standalone-pages"))).toBe(true);
    expect(old(after, 60, "copies").count).toBe(0);
  });

  it("keeps the newest backup, however old it is", async () => {
    backup("20260901-100000", 100);
    backup("20260801-100000", 130);
    const before = await measured();
    expect(old(before, 30, "backups")).toMatchObject({ count: 1, kept: 1 });
    await clean(30, "backups");
    expect(fs.readdirSync(path.join(home, "backups"))).toEqual(["20260901-100000"]);
    // With a new one, the old one can go.
    await backUp(client);
    await clean(30, "backups");
    expect((await client.call<{ name: string }[]>("GET", "/api/backups")).map((each) => each.name)).not.toContain("20260901-100000");
  });

  it("deletes a download that nobody used, and not one with a file in use", async () => {
    const agent = await client.createAgent({ start: false });
    const cache = path.join(agentPaths(agent.id, home).home, ".cache");
    put(path.join(cache, "browsers/chromium/chrome"), 1_000_000);
    const view = await measured();
    expect(old(view, 30, "downloads").count).toBe(0);
    await clean(30, "downloads");
    expect(fs.existsSync(path.join(cache, "browsers/chromium/chrome"))).toBe(true);

    // The disk writes down itself when a file was put there, so an old one cannot be made. The clock goes on instead.
    const locked = path.join(cache, "go/example@v1");
    put(path.join(locked, "main.go"), 1_000);
    fs.chmodSync(locked, 0o555);
    const later = new Storage(
      home,
      { oldConversations: async () => ({ old: [], kept: 0 }), conversationBytes: async () => new Map(), deleteConversation: async () => undefined, giveBackRoom: async () => ({ later: 0, reused: 0 }), backingUp: () => false },
      () => Date.now() + 40 * DAY,
    );
    later.clean(30, ["downloads"]);
    while (later.state().cleaning || later.state().measuring) await new Promise((resolve) => setTimeout(resolve, 10));
    expect(later.state().cleaned).toMatchObject({ failed: 0, things: [{ kind: "downloads", count: 2 }] });
    expect(fs.readdirSync(cache)).toEqual([]);
  });

  it("deletes an old conversation with the program's own file of it, and nothing else of the agent", async () => {
    const agent = await client.createAgent();
    const gone = await conversation(agent.id, 40);
    const other = "99999999-2222-4333-8444-555555555555";
    const recent = await conversation(agent.id, 10, null);
    const records = path.join(agentPaths(agent.id, home).home, ".claude/projects/-work");
    put(path.join(records, `${PROGRAM_ID}.jsonl`), 500_000);
    put(path.join(records, PROGRAM_ID, "subagents/one.jsonl"), 100_000);
    put(path.join(records, `${other}.jsonl`), 1_000);
    put(path.join(records, "memory/MEMORY.md"), 100, 200);
    const day = path.join(agentPaths(agent.id, home).home, ".codex/sessions/2026/10/01");
    put(path.join(day, `rollout-2026-10-01T10-00-00-${PROGRAM_ID}.jsonl`), 1_000);
    const before = await measured();
    expect(old(before, 30, "conversations")).toMatchObject({ count: 1, kept: 0 });
    expect(old(before, 30, "conversations").bytes).toBeGreaterThan(600_000);
    expect(old(before, 60, "conversations").count).toBe(0);
    // Not chosen, so it stays.
    await clean(30, "copies", "backups", "downloads");
    expect(await sessions(agent.id)).toContain(gone);
    const after = await clean(30, "conversations");
    expect(after.cleaned?.things).toEqual([{ kind: "conversations", count: 1, bytes: expect.any(Number) }]);
    expect(await sessions(agent.id)).toEqual([recent]);
    expect(fs.readdirSync(records).sort()).toEqual([`${other}.jsonl`, "memory"].sort());
    expect(fs.readdirSync(day)).toEqual([]);
    // The agent goes on, with numbers for its events that were never used.
    expect(await client.ask(agent.id, recent, "echo still here")).toContain("still here");
  });

  it("keeps an old conversation that waits for the person or holds open work, and says so", async () => {
    const agent = await client.createAgent();
    const open = await conversation(agent.id, 90);
    client.daemon.manager.threads.add(agent.id, open, "Write the summary", false);
    const view = await measured();
    expect(old(view, 60, "conversations")).toMatchObject({ count: 0, kept: 1 });
    await clean(60, "conversations");
    expect(await sessions(agent.id)).toContain(open);
  });

  // 26 December 2026: only a conversation of more than 1,000 events gave way, so 2,300 short ones held everybody for a minute.
  it("gives way to the others after each conversation, also after a short one", async () => {
    const group = await client.call<{ id: string }>("POST", "/api/groups", { name: "Shop" });
    const agent = await client.createAgent({ start: false, groupId: group.id });
    const threads = 12;
    for (let at = 0; at < threads; at++) {
      inDatabase(`INSERT INTO sessions (agent_id, id, owner_id, harness_session_id, title, epoch, created_at) VALUES (?, ?, 'owner', ?, 'Old', 0, 1)`, agent.id, `ses_old${at}`, `old-${at}`);
      inDatabase(`INSERT INTO events (agent_id, seq, session_id, ts, type, payload) VALUES (?, ?, ?, 1, 'turn.start', '{"type":"turn.start"}')`, agent.id, 1_000 + at, `ses_old${at}`);
    }
    const { manager } = client.daemon;
    let turn = 0;
    let going = true;
    const others = () => void (turn++, going && setImmediate(others));
    others();
    const deletedIn: number[] = [];
    const drop = manager.deleteSession.bind(manager);
    manager.deleteSession = async (...which) => {
      deletedIn.push(turn);
      return drop(...which);
    };
    const vault = fs.readFileSync(path.join(home, "vault.enc"));
    const listed = vi.spyOn(AgentData.prototype, "listSessions");
    const view = await clean(30, "conversations");
    going = false;
    // The list of all conversations is read for the numbers on the page, and not again for each conversation that goes.
    expect(listed.mock.calls.length).toBeLessThan(threads);
    listed.mockRestore();
    // None of them held an email, so the file with the keys was not written anew.
    expect(fs.readFileSync(path.join(home, "vault.enc")).equals(vault)).toBe(true);
    expect(view.cleaned).toMatchObject({ failed: 0, things: [{ count: threads }] });
    expect(new Set(deletedIn).size).toBe(threads);
    expect(await sessions(agent.id)).toEqual([]);
  });

  it("keeps an old conversation that a message is on its way to", async () => {
    const agent = await client.createAgent();
    const session = await conversation(agent.id, 90, null);
    const { manager } = client.daemon;
    const [old] = (await manager.oldConversations(Date.now() - 60 * DAY)).old;
    expect(old?.sessionId).toBe(session);
    // The program takes the message only later, for example when it has to pick the conversation up first.
    const sent = manager.prompt(agent.id, session, "echo are you there");
    await expect(manager.deleteOldConversation(old!)).rejects.toMatchObject({ status: 409 });
    await sent;
    await client.waitForEvents(agent.id, (events) => turnsEnded(events) === 2);
    expect(reply(await client.events(agent.id))).toContain("are you there");
  });

  /** An old conversation with so many more events, and what others see of them while `work` goes on. */
  const longOne = async (events: number) => {
    const agent = await client.createAgent();
    const session = await conversation(agent.id, 90, null);
    inDatabase(`INSERT INTO events (agent_id, seq, session_id, ts, type, payload) WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?) SELECT ?, 100000 + i, ?, 1, 'tool.call', '{"type":"tool.call"}' FROM n`, events, agent.id, session);
    const [old] = (await client.daemon.manager.oldConversations(Date.now() - 60 * DAY)).old;
    const seenWhile = async (work: Promise<unknown>) => {
      const db = new Database(dbFile(home), { readonly: true });
      const count = db.prepare(`SELECT count(*) FROM events WHERE session_id = ?`).pluck();
      const seen = new Set<unknown>();
      let going = true;
      const others = () => void (going && (seen.add(count.get(session)), setImmediate(others)));
      others();
      await work.finally(() => (going = false));
      db.close();
      return [...seen];
    };
    return { agent, session, old: old!, seenWhile };
  };

  it("deletes a conversation of usual length in one step, so that nobody sees half of it", async () => {
    const { agent, old, seenWhile } = await longOne(4_000);
    const seen = await seenWhile(client.daemon.manager.deleteOldConversation(old));
    expect(seen.filter((count) => count !== 0 && Number(count) < 4_000)).toEqual([]);
    expect(await sessions(agent.id)).toEqual([]);
  });

  it("refuses a message in a very long conversation that is half deleted, and takes messages elsewhere", async () => {
    const { agent, session, old, seenWhile } = await longOne(6_500);
    const other = await client.newSession(agent.id);
    const { manager } = client.daemon;
    const deleted = manager.deleteOldConversation(old);
    await expect(manager.prompt(agent.id, session, "echo are you there")).rejects.toMatchObject({ status: 409, message: expect.stringContaining("Start a new one") });
    // More than one part, and others came between.
    expect((await seenWhile(deleted)).length).toBeGreaterThan(2);
    expect(await sessions(agent.id)).toEqual([other.id]);
    expect(await client.ask(agent.id, other.id, "echo here I am")).toContain("here I am");
  });

  it("takes only 30 or 60 days and at least one kind", async () => {
    for (const body of [{ days: 0, kinds: ["copies"] }, { days: 31, kinds: ["copies"] }, { days: 30, kinds: [] }, { days: 30, kinds: ["projects"] }, { days: 30 }]) {
      await expect(client.call("POST", "/api/storage/clean", body)).rejects.toMatchObject({ status: 400 });
    }
  });

  it("does not delete while a backup is made", async () => {
    const agent = await client.createAgent({ start: false });
    for (let file = 0; file < 3_000; file++) put(path.join(agentPaths(agent.id, home).home, "many", String(file)), 10);
    await client.call("POST", "/api/backups");
    await expect(client.call("POST", "/api/storage/clean", { days: 30, kinds: ["backups"] })).rejects.toMatchObject({ status: 409 });
    await client.call("DELETE", "/api/backups/progress");
  });
});

describe("the size of the database", () => {
  const size = (file: string) => fs.statSync(file).size;

  it("gets smaller when conversations are deleted", async () => {
    const agent = await client.createAgent();
    const session = await conversation(agent.id, 40);
    inDatabase(`INSERT INTO events (agent_id, seq, session_id, ts, type, payload) WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 3000) SELECT ?, 100000 + i, ?, 1, 'tool.call', '{"type":"tool.call","id":"' || i || '","input":"' || hex(zeroblob(4000)) || '"}' FROM n`, agent.id, session);
    const db = new Database(dbFile(home));
    db.pragma("wal_checkpoint(TRUNCATE)");
    db.close();
    const before = size(dbFile(home));
    expect(before).toBeGreaterThan(20_000_000);
    const view = await clean(30, "conversations");
    expect(view.cleaned).toMatchObject({ failed: 0, later: 0, reused: 0 });
    expect(view.cleaned!.bytes).toBeGreaterThan(20_000_000);
    expect(before - size(dbFile(home))).toBeGreaterThan(20_000_000);
  });

  it("is written anew at the start when a database of an earlier version has much free room, and keeps every row", () => {
    const file = path.join(home, "earlier.db");
    const db = new Database(file);
    db.pragma("journal_mode = WAL");
    db.exec("CREATE TABLE things (words TEXT)");
    db.transaction(() => {
      const add = db.prepare("INSERT INTO things VALUES (?)");
      for (let row = 0; row < 80_000; row++) add.run(`${row} ${"x".repeat(3_900)}`);
    })();
    db.exec("DELETE FROM things WHERE rowid > 5000");
    db.close();
    const before = size(file);
    compactDatabase(file);
    expect(size(file)).toBeLessThan(before / 5);
    const again = new Database(file, { readonly: true });
    expect(again.prepare("SELECT count(*) AS n FROM things").get()).toEqual({ n: 5000 });
    expect(again.pragma("auto_vacuum", { simple: true })).toBe(2);
    again.close();
  }, 60_000);
});
