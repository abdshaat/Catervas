import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openSqliteFile, type SqlDatabase } from "../src/sql.js";
import { AgentData } from "../src/store-agent.js";
import { Store } from "../src/store.js";
import { tempHome } from "./helpers.js";

// Scaling step 5, 4 December 2026: the installed version prepared every statement afresh, and two questions about an
// agent's history walked all of it.
const homes: string[] = [];
afterEach(() => {
  for (const home of homes.splice(0)) fs.rmSync(home, { recursive: true, force: true });
});
const file = () => {
  const home = tempHome();
  homes.push(home);
  return path.join(home, "catervas.db");
};

describe("the database of an installed Catervas", () => {
  it("prepares each statement once and gives the same one again", () => {
    const db = openSqliteFile(file());
    db.exec("CREATE TABLE t (n INTEGER)");
    const first = db.prepare("INSERT INTO t VALUES (?)");
    expect(db.prepare("INSERT INTO t VALUES (?)")).toBe(first);
    first.run(1);
    db.prepare("INSERT INTO t VALUES (?)").run(2);
    expect(db.prepare("SELECT n FROM t ORDER BY n").all()).toEqual([{ n: 1 }, { n: 2 }]);
    db.close();
  });

  it("has the indexes that keep an agent's history quick to read, and uses them", () => {
    const at = file();
    new Store(at).close();
    const db = openSqliteFile(at);
    const names = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'events'").all() as { name: string }[]).map((row) => row.name);
    expect(names).toEqual(expect.arrayContaining(["events_type", "events_session_type"]));
    const plan = (sql: string) => (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all("a", "s", 1, 1) as { detail: string }[]).map((row) => row.detail).join(" ");
    expect(plan("SELECT seq FROM events WHERE agent_id = ? AND session_id = ? AND seq < ? AND type = 'turn.start' ORDER BY seq DESC LIMIT ?")).toContain("events_session_type");
    db.close();
  });

  // 10 December 2026: SQLite has no statistics about the events table, so for a question about one conversation it
  // chose the table's own order (agent, event number) over the conversation's index. It then read every event the
  // agent ever had from the first event number in the question. For an agent with 450,000 events, opening a
  // conversation and each message sent took about 270 ms apiece, during which the daemon answered nothing else.
  it("reads one conversation's events through the conversation's index, never through the whole agent", () => {
    const at = file();
    new Store(at).close();
    const db = openSqliteFile(at);
    const asked: string[] = [];
    const watching: SqlDatabase = { ...db, prepare: (sql) => (asked.push(sql), db.prepare(sql)) };
    const agents = new AgentData(watching);
    // Two turns, so that reading the last one also asks for the person's message before it.
    db.exec("PRAGMA foreign_keys = OFF");
    const add = db.prepare("INSERT INTO events (agent_id, seq, session_id, ts, type, payload) VALUES ('a', ?, 's', 0, ?, ?)");
    add.run(1, "message.delta", JSON.stringify({ type: "message.delta", role: "user", text: "hi" }));
    add.run(2, "turn.start", JSON.stringify({ type: "turn.start" }));
    add.run(3, "message.delta", JSON.stringify({ type: "message.delta", role: "user", text: "again" }));
    add.run(4, "turn.start", JSON.stringify({ type: "turn.start" }));
    agents.eventsAfter("a", 0, 10, "s");
    expect(agents.historyBefore("a", "s", null, 1, 1500).events.map((stored) => stored.seq)).toEqual([3, 4]);
    agents.lastPromptAuthor("a", "s");
    agents.userMessageAfter("a", "s", 0);
    agents.hasUserMessage("a", "s");
    // 26 December 2026: each deletion of a conversation read every event of its agent.
    agents.deleteSession("a", "s");
    const ofOneConversation = [...new Set(asked)].filter((sql) => /FROM events\b/.test(sql) && /session_id = \?/.test(sql));
    expect(ofOneConversation.length).toBeGreaterThanOrEqual(9);
    for (const sql of ofOneConversation) {
      const values = Array.from({ length: (sql.match(/\?/g) ?? []).length }, () => 1);
      const plan = (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...values) as { detail: string }[]).map((row) => row.detail).join(" ");
      expect(plan, sql).toMatch(/events_session/);
      expect(plan, sql).not.toContain("PRIMARY KEY");
    }
    db.close();
  });

  it("deletes the same rows by the conversation's index as without it, in many random histories", () => {
    const at = file();
    new Store(at).close();
    const db = openSqliteFile(at);
    db.exec("PRAGMA foreign_keys = OFF; CREATE TEMP TABLE expected AS SELECT * FROM events");
    const agents = new AgentData(db);
    let seed = 7;
    const any = (below: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % below;
    const add = db.prepare("INSERT OR IGNORE INTO events (agent_id, seq, session_id, ts, type, payload) VALUES (?, ?, ?, 0, ?, '{}')");
    const rows = (table: string) => db.prepare(`SELECT * FROM ${table} ORDER BY agent_id, seq`).all();
    for (let round = 0; round < 60; round++) {
      // Events of two agents and of no conversation, with the same conversation ids in both agents.
      db.transaction(() => {
        for (let each = 0; each < any(200); each++) add.run(`a${any(2)}`, any(5_000), any(6) === 0 ? null : `s${any(5)}`, ["turn.start", "message.delta"][any(2)]!);
      });
      db.exec("DELETE FROM expected; INSERT INTO expected SELECT * FROM events");
      const [agent, session] = [`a${any(2)}`, `s${any(6)}`];
      db.prepare("DELETE FROM expected WHERE +agent_id = ? AND +session_id = ?").run(agent, session);
      agents.deleteSession(agent, session);
      expect(rows("events")).toEqual(rows("expected"));
    }
    expect(db.prepare("PRAGMA integrity_check").all()).toEqual([{ integrity_check: "ok" }]);
    db.close();
  });
});
