import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { agentPaths, dbFile } from "@catervas/core";
import type { UsageThreadView, UsageView } from "../src/index.js";
import { dayOf, firstDay } from "../src/usage.js";
import { Client, boot, tempHome } from "./helpers.js";
import { callLines, requestLines } from "./usage-lines.js";

/** The tokens that each thread draws, in Settings under Usage (owner, 24 December 2026). The records are made up. */

const DAY = 24 * 60 * 60 * 1000;
const RECORD = "11111111-2222-4333-8444-555555555555";
const OTHER = "22222222-2222-4333-8444-555555555555";
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();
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

const inDatabase = (sql: string, ...values: unknown[]) => {
  const db = new Database(dbFile(home));
  try {
    return db.prepare(sql).run(...values);
  } finally {
    db.close();
  }
};
const recordOf = (agentId: string, name: string) => path.join(agentPaths(agentId, home).home, ".claude", "projects", "-work", name);
const write = (agentId: string, name: string, text: string) => {
  const file = recordOf(agentId, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, text);
  return file;
};
/** A thread that Claude Code keeps under this id. The stand-in program writes no records of its own. */
async function thread(agentId: string, programId: string) {
  const session = await client.newSession(agentId);
  await client.ask(agentId, session.id, "echo hello");
  inDatabase(`UPDATE sessions SET harness_session_id = ? WHERE id = ?`, programId, session.id);
  return session.id;
}
const read = async (query = "days=0"): Promise<UsageView> => {
  await client.call("POST", "/api/usage/measure");
  for (;;) {
    const view = await client.call<UsageView>("GET", `/api/usage?${query}`);
    if (!view.reading) return view;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};
const kinds = (view: { kinds: { kind: string; tokens: number }[] }) => Object.fromEntries(view.kinds.map((each) => [each.kind, each.tokens]));

describe("the tokens of each thread", () => {
  it("counts a thread with its sub-agents and summaries, and tells what they worked on", async () => {
    const agent = await client.createAgent();
    const id = await thread(agent.id, RECORD);
    write(agent.id, `${RECORD}.jsonl`, requestLines("r1", { tools: ["Bash"], input: 10, cacheWrite: 90, cacheRead: 800, output: 100, thinking: 50, at: ago(0) }) + requestLines("r2", { cacheRead: 990, output: 10, at: ago(0) }));
    write(agent.id, `${RECORD}/subagents/agent-a1.jsonl`, requestLines("s0", { cacheRead: 100, model: "claude-haiku-5-5", at: ago(0) }) + requestLines("s1", { tools: ["Read"], cacheRead: 200, model: "claude-haiku-5-5", at: ago(0) }));
    write(agent.id, `${RECORD}/subagents/agent-a1.meta.json`, JSON.stringify({ description: "Find the form", model: "claude-haiku-5-5" }));
    // A sub-agent made from another one repeats its requests.
    write(agent.id, `${RECORD}/subagents/agent-a2.jsonl`, requestLines("s1", { tools: ["Read"], cacheRead: 200, model: "claude-haiku-5-5", at: ago(0) }) + requestLines("s2", { cacheRead: 200, at: ago(0) }));
    write(agent.id, `${RECORD}/subagents/model-calls/calls.jsonl.record`, callLines("c1", { cacheRead: 400, output: 100, at: ago(0) }));

    const view = await read();
    expect(view.totals).toEqual({ tokens: 3000, requests: 6, input: 10, cacheWrite: 90, cacheRead: 2690, output: 210 });
    expect(kinds(view)).toEqual({ replies: 1000, shell: 500, reasoning: 500, subagents: 500, summaries: 500 });
    expect(view.threads).toMatchObject([{ agentId: agent.id, sessionId: id, tokens: 3000, requests: 6, model: "claude-opus-5-5" }]);
    expect(view).toMatchObject({ measured: 1, unmeasured: 0, more: 0, failed: 0, since: dayOf(Date.now()), from: null });

    const one = await client.call<UsageThreadView>("GET", `/api/agents/${agent.id}/sessions/${id}/usage?days=0`);
    expect(one.totals.tokens).toBe(3000);
    expect(one.context).toBe(990);
    // Which of the two records holds the repeated request does not matter. It counts one time.
    expect(one.subAgents.reduce((sum, each) => sum + each.tokens, 0)).toBe(500);
    expect(one.subAgents.find((each) => each.id === "a1")).toMatchObject({ name: "Find the form", model: "claude-haiku-5-5" });
  });

  it("counts nothing two times when a record grows in the middle of a request", async () => {
    const agent = await client.createAgent();
    await thread(agent.id, RECORD);
    const [thinking, bash] = requestLines("r1", { tools: ["Bash"], cacheRead: 100, output: 0, at: ago(0) }).trimEnd().split("\n");
    write(agent.id, `${RECORD}.jsonl`, `${thinking}\n`);
    expect(kinds(await read())).toEqual({ replies: 100 });
    write(agent.id, `${RECORD}.jsonl`, `${bash}\n`);
    expect(kinds(await read())).toEqual({ shell: 100 });
    write(agent.id, `${RECORD}.jsonl`, requestLines("r2", { cacheRead: 7, at: ago(0) }));
    const view = await read();
    expect(kinds(view)).toEqual({ shell: 100, replies: 7 });
    expect(view.totals.requests).toBe(2);
  });

  it("keeps the numbers when the record or the thread is deleted", async () => {
    const agent = await client.createAgent();
    const id = await thread(agent.id, RECORD);
    const file = write(agent.id, `${RECORD}.jsonl`, requestLines("r1", { cacheRead: 100, at: ago(0) }));
    await read();
    fs.rmSync(file);
    expect((await read()).threads).toMatchObject([{ sessionId: id, tokens: 100 }]);
    await client.call("DELETE", `/api/agents/${agent.id}/sessions/${id}`);
    const view = await read();
    expect(view.totals.tokens).toBe(100);
    expect(view.threads).toMatchObject([{ sessionId: null, title: null, tokens: 100 }]);
    expect(view.measured).toBe(0);
  });

  it("counts each request on its own day", async () => {
    const agent = await client.createAgent();
    await thread(agent.id, RECORD);
    write(agent.id, `${RECORD}.jsonl`, requestLines("r1", { cacheRead: 1000, at: ago(40) }) + requestLines("r2", { cacheRead: 100, at: ago(10) }) + requestLines("r3", { cacheRead: 10, at: ago(3) }) + requestLines("r4", { cacheRead: 1, at: new Date().toISOString() }));
    expect((await read("days=1")).totals.tokens).toBe(1);
    expect((await read("days=7")).totals.tokens).toBe(11);
    expect((await read("days=30")).totals.tokens).toBe(111);
    expect((await read("days=0")).totals.tokens).toBe(1111);
    await expect(client.call("GET", "/api/usage?days=5")).rejects.toMatchObject({ status: 400 });
  });

  it("puts the largest thread first and names the threads that it does not measure", async () => {
    const agent = await client.createAgent();
    const small = await thread(agent.id, RECORD);
    const large = await thread(agent.id, OTHER);
    const none = await client.newSession(agent.id);
    await client.ask(agent.id, none.id, "echo hello");
    write(agent.id, `${RECORD}.jsonl`, requestLines("r1", { cacheRead: 10, at: ago(0) }));
    write(agent.id, `${OTHER}.jsonl`, requestLines("r2", { cacheRead: 90, at: ago(0) }));
    const view = await read();
    expect(view.threads.map((each) => [each.sessionId, each.tokens])).toEqual([[large, 90], [small, 10], [none.id, null]]);
    expect(view).toMatchObject({ measured: 2, unmeasured: 1, programs: ["Fake harness (for tests)"] });
  });

  it("shows only the chosen workspace or agent", async () => {
    const one = await client.createAgent();
    const two = await client.createAgent();
    write(one.id, `${RECORD}.jsonl`, requestLines("r1", { cacheRead: 10, at: ago(0) }));
    write(two.id, `${OTHER}.jsonl`, requestLines("r1", { cacheRead: 90, at: ago(0) }));
    expect((await read()).totals.tokens).toBe(100);
    expect((await read(`days=0&agent=${two.id}`)).totals.tokens).toBe(90);
    expect((await read(`days=0&group=grp_none`)).totals.tokens).toBe(0);
  });
});

it("keeps what each day cost at API prices", async () => {
  const agent = await client.createAgent();
  expect((await read()).cost).toBeNull();
  inDatabase(`INSERT INTO usage_costs (agent_id, day, usd) VALUES (?, ?, ?), (?, ?, ?)`, agent.id, dayOf(Date.now() - 20 * DAY), 5, agent.id, dayOf(Date.now()), 2);
  expect((await read("days=7")).cost).toEqual({ usd: 2, since: dayOf(Date.now() - 20 * DAY) });
  expect((await read("days=0")).cost).toMatchObject({ usd: 7 });
});

it("reads a thread by itself after a reply, and adds what the reply cost to its day", async () => {
  const agent = await client.createAgent({ approvals: "auto-all" });
  const id = await thread(agent.id, RECORD);
  write(agent.id, `${RECORD}.jsonl`, requestLines("r1", { cacheRead: 100, at: new Date().toISOString() }));
  write(agent.id, `${OTHER}.jsonl`, requestLines("r2", { cacheRead: 7, at: new Date().toISOString() }));
  const other = await client.newSession(agent.id);
  await client.ask(agent.id, other.id, "spend 0.25");
  inDatabase(`UPDATE sessions SET harness_session_id = ? WHERE id = ?`, OTHER, other.id);
  // Nobody asks for a reading here. Only the thread that got a reply is read.
  client.daemon.manager.emit("event", agent.id, { seq: 0, sessionId: id, ts: Date.now(), event: { type: "cost.total", usd: 1 } });
  const view = () => client.call<UsageView>("GET", "/api/usage?days=1");
  await expect.poll(async () => (await view()).totals.tokens, { timeout: 10_000 }).toBe(100);
  expect((await view()).cost?.usd).toBeCloseTo(0.25, 6);
}, 20_000);

it("starts a period of 7 days six days before today, also when the clock changes", () => {
  const noon = new Date(2026, 9, 28, 0, 30).getTime();
  expect(firstDay(7, noon)).toBe("2026-10-22");
  expect(firstDay(1, noon)).toBe("2026-10-28");
  expect(firstDay(0, noon)).toBeNull();
});
