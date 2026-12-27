import { afterEach, describe, expect, it, vi } from "vitest";
import { startDaemon, WORKSPACE_CONNECTOR, type GroupView } from "../src/index.js";
import type { SqlDatabase } from "../src/sql.js";
import { Store } from "../src/store.js";
import { Client, tempHome } from "./helpers.js";

/*
 * Whether a run of a job or a loop opened a thread is asked with every message and several times with every tool call of
 * an agent. The answer came from a read of every thread that runs ever opened for this agent, each with all that is
 * kept of its run: with 6,000 such threads a tool call took a quarter of a second, in which Catervas did nothing else.
 */

const open: (() => unknown)[] = [];
afterEach(async () => {
  for (const close of open.splice(0).reverse()) await close();
});

/** What the store answered before, in one read. */
const BEFORE = `SELECT job_run_sessions.session_id, job_runs.id, job_runs.name, json_type(job_runs.progress, '$.effort') AS kind,
  json_extract(job_runs.progress, '$.effort') AS effort FROM job_run_sessions
  JOIN job_runs ON job_runs.id = job_run_sessions.run_id WHERE job_run_sessions.agent_id = ?`;

function filled(seed: number) {
  const store = new Store(":memory:");
  open.push(() => store.close());
  const db = (store as unknown as { db: SqlDatabase }).db;
  db.exec("PRAGMA foreign_keys = OFF");
  let state = seed;
  const pick = (below: number) => Math.floor(((state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0) / 2 ** 32) * below);
  const run = db.prepare(
    `INSERT INTO job_runs (id, owner_id, board_id, workflow_id, agent_id, name, state, reason, trigger, due_at, created_at, started_at, ended_at, workflow, progress)
     VALUES (?, 'o', '', 'w', 'a', ?, 'done', NULL, 'schedule', 0, 0, 0, 0, '{}', ?)`,
  );
  for (let i = 0; i < 12; i += 1) run.run(`run_${i}`, `Job ${i}`, JSON.stringify([{}, { effort: null }, { effort: "low" }, { effort: "high", reports: ["long"] }][pick(4)]));
  // Some name a run that is gone, which counts as no run at all.
  for (let i = 0; i < 60; i += 1) store.addRunSession(["a", "b"][pick(2)]!, `ses_${pick(40)}`, `run_${pick(15)}`);
  return { store, db };
}

describe("which run opened a thread", () => {
  it("is the same as before, for one thread and for all, in many random histories", () => {
    for (let seed = 1; seed <= 40; seed += 1) {
      const { store, db } = filled(seed * 7919);
      for (const agent of ["a", "b", "nobody"]) {
        const rows = db.prepare(BEFORE).all(agent) as { session_id: string; id: string; name: string; kind: string | null; effort: string | null }[];
        const before = new Map(rows.map((row) => [row.session_id, { runId: row.id, name: row.name, effort: row.kind === null ? undefined : row.effort }]));
        expect(store.runSessions(agent), `seed ${seed}`).toEqual(before);
        for (let i = 0; i < 41; i += 1) expect(store.runSession(agent, `ses_${i}`), `seed ${seed}`).toEqual(before.get(`ses_${i}`) ?? null);
      }
    }
  });

  it("is read by the thread's key, never through the other threads or runs", () => {
    const { store, db } = filled(1);
    const asked: string[] = [];
    const real = db.prepare.bind(db);
    vi.spyOn(db, "prepare").mockImplementation((sql) => (asked.push(sql), real(sql)));
    store.runSession("a", "ses_1");
    vi.restoreAllMocks();
    expect(asked).toHaveLength(1);
    const plan = (db.prepare(`EXPLAIN QUERY PLAN ${asked[0]}`).all("a", "ses_1") as { detail: string }[]).map((row) => row.detail).join(" ");
    expect(plan).not.toContain("SCAN");
    expect(plan).toContain("agent_id=? AND session_id=?");
  });

  it("is not asked for all threads by a message, a reply or a tool call", async () => {
    const client = new Client(await startDaemon({ home: tempHome(), port: 0 }));
    open.push(async () => (await client.destroyAll(), client.daemon.close()));
    const group = await client.call<GroupView>("POST", "/api/groups", { name: "Client" });
    const agent = await client.createAgent({ groupId: group.id, approvals: "auto-all" });
    const session = await client.newSession(agent.id);
    const server = (JSON.parse(await client.ask(agent.id, session.id, "connectors")) as { name: string; url: string; headers: { name: string; value: string }[] }[]).find((each) => each.name === WORKSPACE_CONNECTOR)!;
    const all = vi.spyOn(client.daemon.manager.store, "runSessions");
    await client.ask(agent.id, session.id, "hello");
    const response = await fetch(server.url, {
      method: "POST",
      headers: { "content-type": "application/json", ...Object.fromEntries(server.headers.map((each) => [each.name, each.value])), "x-catervas-conversation": session.id },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_artifacts", arguments: {} } }),
    });
    expect((await response.json()).result.isError).not.toBe(true);
    expect(all).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });
});
