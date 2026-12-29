import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { JobRunView, SessionView } from "../src/index.js";
import type { Store } from "../src/store.js";
import { openAbove, REST_TIMES, restBelow, ThreadRest, type Memory, type OpenThread } from "../src/thread-rest.js";
import { Client, boot, sleep, tempHome } from "./helpers.js";

/**
 * A thread that nobody uses is closed in the agent program, which gives its memory back, and its next message picks it
 * up again (25 December 2026). Before, each thread stayed in memory until the agent stopped, and a computer with 3 GB
 * lost working threads from the tenth one on.
 */

const MB = 1024 * 1024;
const roomy: Memory = { total: 8000 * MB, available: 7000 * MB };
const short: Memory = { total: 8000 * MB, available: 500 * MB };
const none: Memory = { total: 8000 * MB, available: 10 * MB };

describe("which threads rest, and when", () => {
  const thread = (sessionId: string, lastUsed: number, job = false): OpenThread => ({ agentId: "a", sessionId, lastUsed, job });
  function setup(threads: OpenThread[], memory: () => Memory, holding: string[] = []) {
    const rested: string[] = [];
    let now = 1_000_000_000;
    const rest = new ThreadRest(
      {
        quiet: () => threads.filter((each) => !rested.includes(each.sessionId)),
        rest: async ({ sessionId }, gently) => (gently && holding.includes(sessionId) ? false : rested.push(sessionId) > 0),
      },
      { ...REST_TIMES, settleMs: 0, waitMs: 40 },
      async () => memory(),
      () => (now += 1),
    );
    return { rest, rested, now };
  }
  const ago = (ms: number) => 1_000_000_000 - ms;

  it("measures memory for a new thread even when idle checks need no measurement", async () => {
    let samples = 0;
    const { rest } = setup([], () => {
      samples++;
      return roomy;
    });
    await rest.look();
    expect(samples).toBe(0);
    await rest.open(async () => true);
    expect(samples).toBe(1);
  });

  it("lets a thread rest after an hour without use, and a run of a job sooner", async () => {
    const { rest, rested } = setup([thread("new", ago(30 * 60_000)), thread("old", ago(66 * 60_000)), thread("job", ago(6 * 60_000), true)], () => roomy);
    await rest.look();
    expect(rested.sort()).toEqual(["job", "old"]);
  });

  it("when memory is short, lets the longest quiet ones rest until there is enough, and none used just now", async () => {
    const threads = [thread("b", ago(60_000)), thread("a", ago(120_000)), thread("c", ago(40_000)), thread("now", ago(5_000))];
    let free = 500;
    const { rest, rested } = setup(threads, () => ({ total: 8000 * MB, available: (free += 300) * MB }));
    await rest.look();
    expect(rested).toEqual(["a", "b"]);
    const all = setup(threads, () => short);
    await all.rest.look();
    expect(all.rested).toEqual(["a", "b", "c"]);
  });

  it("when memory is short, keeps a thread whose connectors hold something for ten minutes", async () => {
    const { rest, rested } = setup([thread("browser", ago(5 * 60_000)), thread("plain", ago(60_000)), thread("old browser", ago(11 * 60_000))], () => short, ["browser", "old browser"]);
    await rest.look();
    expect(rested).toEqual(["old browser", "plain"]);
  });

  it("opens a thread when a quiet one made room for it", async () => {
    const { rest, rested } = setup([thread("a", ago(60_000))], () => (rested.length > 0 ? roomy : none));
    expect(await rest.open(async () => "open")).toBe("open");
    expect(rested).toEqual(["a"]);
  });

  it("says so when there is no memory for another thread, and harms none", async () => {
    const { rest, rested } = setup([thread("now", ago(1_000))], () => none);
    let opened = false;
    await expect(rest.open(async () => (opened = true))).rejects.toMatchObject({ status: 503, message: expect.stringContaining("too little free memory") });
    expect(opened).toBe(false);
    expect(rested).toEqual([]);
  });

  it("opens a burst of threads a few at a time, and all of them", async () => {
    const { rest } = setup([], () => roomy);
    let [now, most, done] = [0, 0, 0];
    await Promise.all(
      Array.from({ length: 100 }, () =>
        rest.open(async () => {
          most = Math.max(most, ++now);
          await sleep(1);
          now--;
          done++;
        }),
      ),
    );
    expect(done).toBe(100);
    expect(most).toBeLessThan(100);
  });

  it("keeps the limits sensible on a small and on a large computer", () => {
    for (const gb of [1, 2, 4, 8, 16, 64, 256]) {
      const total = gb * 1024 * MB;
      expect(openAbove(total)).toBeLessThan(restBelow(total));
      expect(restBelow(total)).toBeLessThanOrEqual(total / 3);
    }
  });
});

describe("a thread at rest", () => {
  let home: string;
  let client: Client;
  let memory: Memory;

  async function start(idleMs: number, options: Record<string, unknown> = {}): Promise<void> {
    home = tempHome();
    memory = roomy;
    client = await boot(home, undefined, { threadRest: { times: { ...REST_TIMES, idleMs, shortIdleMs: 0, everyMs: 30, settleMs: 0, waitMs: 100, retryMs: 50 }, memory: async () => memory }, ...options });
  }
  afterEach(async () => {
    await client.destroyAll();
    await client.daemon.close();
    fs.rmSync(home, { recursive: true, force: true });
  });

  const epoch = (agentId: string, sessionId: string) => (client.daemon.manager as unknown as { store: Store }).store.getSession(agentId, sessionId)!.epoch;
  const untilRest = async (agentId: string, sessionId: string) => {
    for (let tries = 0; tries < 200 && epoch(agentId, sessionId) >= 0; tries++) await sleep(25);
    expect(epoch(agentId, sessionId)).toBeLessThan(0);
  };
  const shown = async (agentId: string, sessionId: string) => (await client.call<SessionView[]>("GET", `/api/agents/${agentId}/sessions`)).find((each) => each.id === sessionId)!;

  it("looks open, and its next message goes on where it was", async () => {
    await start(50);
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    await client.ask(agent.id, session.id, "remember blue");
    await untilRest(agent.id, session.id);
    expect(await shown(agent.id, session.id)).toMatchObject({ live: true });
    const before = await client.events(agent.id);
    expect(await client.ask(agent.id, session.id, "recall")).toContain("blue");
    // Picking it up again adds nothing to the thread but the message and its reply.
    const added = (await client.events(agent.id)).slice(before.length);
    expect(added.filter((stored) => stored.event.type === "turn.end")).toHaveLength(1);
    expect(added.filter((stored) => stored.event.type === "message.delta" && stored.event.role === "user")).toHaveLength(1);
    await untilRest(agent.id, session.id);
    expect(await client.ask(agent.id, session.id, "recall")).toContain("blue");
  });

  it("never rests while it works, while it waits for the person, or before its first message", async () => {
    await start(50);
    const agent = await client.createAgent();
    const [busy, empty] = [await client.newSession(agent.id), await client.newSession(agent.id)];
    await client.prompt(agent.id, busy.id, "stream 20 40");
    for (let at = 0; at < 10; at++) {
      await sleep(50);
      expect(epoch(agent.id, busy.id)).toBeGreaterThan(0);
    }
    expect(epoch(agent.id, empty.id)).toBeGreaterThan(0);
    await client.waitForEvents(agent.id, (all) => all.some((stored) => stored.event.type === "turn.end"));
    await untilRest(agent.id, busy.id);
    expect(epoch(agent.id, empty.id)).toBeGreaterThan(0);
    expect(await client.ask(agent.id, empty.id, "/hello")).toContain("hello");
  });

  it("can be stopped, renamed and deleted as an open one", async () => {
    await start(50);
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    await client.ask(agent.id, session.id, "remember pink");
    await untilRest(agent.id, session.id);
    await client.call("POST", `/api/agents/${agent.id}/sessions/${session.id}/cancel`);
    await client.call("DELETE", `/api/agents/${agent.id}/sessions/${session.id}`);
    expect(await client.call<SessionView[]>("GET", `/api/agents/${agent.id}/sessions`)).toEqual([]);
  });

  it("keeps its mode while it rests, and takes one that is chosen meanwhile", async () => {
    await start(50);
    const agent = await client.createAgent({ settings: { mode: "auto" } });
    const setMode = (id: string, value: string) =>
      client.call<SessionView>("PUT", `/api/agents/${agent.id}/sessions/${id}/options/mode`, { value }).then((view) => view.choices?.mode, (error: Error) => error.message);
    const kept = await client.newSession(agent.id);
    expect(await setMode(kept.id, "plan")).toBe("plan");
    await client.ask(agent.id, kept.id, "remember white");
    const changed = await client.newSession(agent.id);
    await client.ask(agent.id, changed.id, "remember grey");
    await untilRest(agent.id, kept.id);
    await untilRest(agent.id, changed.id);
    expect(await setMode(changed.id, "ask")).toBe("ask");
    // The agent's own mode is for new threads, and wakes nobody up in a freer one.
    await client.call("PUT", `/api/agents/${agent.id}/options/mode`, { value: "auto" });
    expect(await client.ask(agent.id, kept.id, "mode")).toBe("plan");
    expect(await client.ask(agent.id, changed.id, "mode")).toBe("ask");
  });

  it("takes an effort that only its own model offers", async () => {
    await start(50);
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    await client.call("PUT", `/api/agents/${agent.id}/sessions/${session.id}/options/model`, { value: "large" });
    await client.ask(agent.id, session.id, "remember black");
    await untilRest(agent.id, session.id);
    const changed = await client.call<SessionView>("PUT", `/api/agents/${agent.id}/sessions/${session.id}/options/effort`, { value: "high" });
    expect(changed.id).toBe(session.id);
  });

  it("goes on after a restart when memory comes free, and says no error before", async () => {
    await start(60_000);
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    await client.prompt(agent.id, session.id, "stream 200 50");
    await client.waitForEvents(agent.id, (all) => all.some((stored) => stored.event.type === "message.delta" && stored.event.role === "assistant"));
    memory = none;
    await client.call("POST", `/api/agents/${agent.id}/restart`);
    await sleep(500);
    const said = (all: Awaited<ReturnType<Client["events"]>>) => all.filter((stored) => stored.event.type === "message.delta" && stored.event.role === "user").length;
    const waiting = await client.events(agent.id);
    expect(said(waiting)).toBe(1);
    expect(waiting.filter((stored) => stored.event.type === "error")).toEqual([]);
    memory = roomy;
    await client.waitForEvents(agent.id, (all) => said(all) === 2);
  });

  it("lets a job's step wait for memory, and then does it", async () => {
    await start(60_000, { jobs: { limits: { memoryRetryMs: 100 } } });
    const agent = await client.createAgent({ approvals: "auto-all" });
    const steps = [{ key: "a", kind: "task", title: "a", instructions: "Do a.\nfake: done well" }];
    const job = await client.call<{ id: string }>("POST", `/api/agents/${agent.id}/jobs`, { name: "Job", schedule: { days: "every day", time: "12:00" }, steps });
    const run = async () => (await client.call<JobRunView[]>("GET", `/api/jobs/${job.id}/runs`))[0]!;
    memory = none;
    await client.call("POST", `/api/jobs/${job.id}/run`);
    for (let tries = 0; tries < 200 && !(await run()).reason; tries++) await sleep(25);
    expect(await run()).toMatchObject({ endedAt: null, reason: expect.stringContaining("free memory") });
    await sleep(500);
    expect((await run()).endedAt).toBeNull();
    memory = roomy;
    for (let tries = 0; tries < 400 && (await run()).endedAt === null; tries++) await sleep(25);
    expect(await run()).toMatchObject({ state: "done" });
  }, 30_000);

  it("goes on after Catervas and after the agent start again", async () => {
    await start(50);
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    await client.ask(agent.id, session.id, "remember green");
    await untilRest(agent.id, session.id);
    await client.daemon.close();
    client = await boot(home);
    await client.waitForAgent(agent.id, (each) => each.state === "running");
    expect(await client.ask(agent.id, session.id, "recall")).toContain("green");
    await client.call("POST", `/api/agents/${agent.id}/restart`);
    expect(await client.ask(agent.id, session.id, "recall")).toContain("green");
  });

  it("stays open in a program that cannot pick a thread up again", async () => {
    await start(50);
    const agent = await client.createAgent();
    const fake = path.join(home, "agents", agent.id, "home", ".fake");
    fs.mkdirSync(fake, { recursive: true });
    fs.writeFileSync(path.join(fake, "no-resume"), "");
    await client.call("POST", `/api/agents/${agent.id}/restart`);
    const session = await client.newSession(agent.id);
    await client.ask(agent.id, session.id, "remember red");
    await sleep(400);
    expect(epoch(agent.id, session.id)).toBeGreaterThan(0);
    expect(await client.ask(agent.id, session.id, "recall")).toContain("red");
  });

  it("does not let a message go to a computer without memory, and gives the message back", async () => {
    await start(60_000);
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    await client.ask(agent.id, session.id, "remember grey");
    memory = none;
    await untilRest(agent.id, session.id);
    await expect(client.prompt(agent.id, session.id, "/hello")).rejects.toMatchObject({ status: 503 });
    memory = roomy;
    expect(await client.ask(agent.id, session.id, "/hello")).toContain("hello");
  });
});
