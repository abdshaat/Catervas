import fs from "node:fs";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { withoutWorkspaceNote } from "@catervas/core";
import { CONTINUE_AFTER_LIMIT_TEXT } from "../src/limit-resumes.js";
import type { GroupView } from "../src/index.js";
import { carryOnWaitingMessage } from "../src/manager.js";
import { boot, Client, sleep, tempHome } from "./helpers.js";

/**
 * A thread that a usage limit paused must continue after the reset, exactly once, whatever happened to the agent or to
 * Catervas in between. On 24 December 2026 three threads were told "Catervas will continue this thread", the person
 * stopped and started the agent, and only a thread that reached the limit after that start continued.
 */
let home: string;
let client: Client;
beforeAll(async () => { home = tempHome(); client = await boot(home); });
afterEach(() => { vi.restoreAllMocks(); });
afterAll(async () => { await client.destroyAll(); await client.daemon.close(); fs.rmSync(home, { recursive: true, force: true }); });

const LIMITED = "limited-if FAKE_ANTHROPIC_KEY";
const manager = () => client.daemon.manager;
/** The parts of the manager that a person reaches only through a fault. */
const inside = () => manager() as unknown as {
  stopAgent(id: string, by: "person" | "catervas"): Promise<unknown>;
  startOnSource(id: string, prefer?: string): Promise<unknown>;
  client(id: string): { request(method: string, params: unknown): Promise<unknown> };
  liveState(id: string): { busy: Set<string> };
  store: { maxSeq(id: string): number };
};

async function agent(name: string) {
  const { id: groupId } = await client.call<GroupView>("POST", "/api/groups", { name });
  const { id } = await client.createAgent({ groupId, start: false });
  const main = manager().modelCenter.addKey(id, { key: `sk-ant-api03-${name}-main` });
  await client.call("POST", `/api/agents/${id}/start`);
  return { id, main, clear: () => manager().modelCenter.clearLimit(id, main.id) };
}
async function thread(agentId: string) {
  const { id } = await client.newSession(agentId);
  const sent = async () => (await client.events(agentId)).flatMap(({ sessionId, event }) =>
    sessionId === id && event.type === "message.delta" && event.role === "user" ? [withoutWorkspaceNote(event.text).body] : []);
  return {
    id,
    sent,
    ask: (text: string) => client.ask(agentId, id, text),
    prompt: (text: string) => client.prompt(agentId, id, text),
    busy: () => inside().liveState(agentId).busy.has(id),
    waits: () => manager().limitResumes.pending().some((wait) => wait.sessionId === id),
    continued: async () => (await sent()).filter((text) => text === CONTINUE_AFTER_LIMIT_TEXT).length,
    errors: async () => (await client.events(agentId)).flatMap(({ sessionId, event }) => (sessionId === id && event.type === "error" ? [event.message] : [])),
  };
}
type Thread = Awaited<ReturnType<typeof thread>>;

async function until(what: string, done: () => boolean | Promise<boolean>, ms = 20_000) {
  const deadline = Date.now() + ms;
  while (!(await done())) {
    if (Date.now() > deadline) throw new Error(`Timed out: ${what}`);
    await sleep(40);
  }
}
/** Check on the timer's behalf until each thread continued, then check more, because once is the promise. */
async function continueOnce(threads: Thread[], now?: number) {
  await until("the threads continue", async () => {
    await manager().tickLimitResumes(now);
    return (await Promise.all(threads.map((each) => each.continued()))).every((count) => count > 0);
  });
  await until("the replies end", () => threads.every((each) => !each.busy() && !each.waits()));
  for (let i = 0; i < 3; i++) await manager().tickLimitResumes(now);
  expect(await Promise.all(threads.map((each) => each.continued()))).toEqual(threads.map(() => 1));
}
const restartCatervas = async (between?: () => Promise<void>) => {
  await client.daemon.close();
  await between?.();
  client = await boot(home);
};
const working = (agentId: string, each: Thread) => until("the reply starts", () => inside().liveState(agentId).busy.has(each.id));

describe("the agent is stopped, started or restarted while threads wait for a limit", () => {
  it("continues every paused thread after the person stops the agent and starts it again", async () => {
    const a = await agent("StopStart");
    const [first, second] = [await thread(a.id), await thread(a.id)];
    expect(await first.ask(LIMITED)).toContain("will continue this thread");
    expect(await second.ask(LIMITED)).toContain("will continue this thread");
    await client.call("POST", `/api/agents/${a.id}/stop`);
    await manager().tickLimitResumes();
    expect(manager().get(a.id).state).toBe("stopped");
    await client.call("POST", `/api/agents/${a.id}/start`);
    const late = await thread(a.id);
    await late.ask(LIMITED);
    a.clear();
    await continueOnce([first, second, late]);
  });

  it("keeps the agent stopped after the reset until the person starts it, also over a restart of Catervas", async () => {
    const a = await agent("StaysStopped");
    const t = await thread(a.id);
    await t.ask(LIMITED);
    await client.call("POST", `/api/agents/${a.id}/stop`);
    a.clear();
    await restartCatervas();
    await manager().tickLimitResumes();
    expect(manager().get(a.id).state).toBe("stopped");
    expect(await t.continued()).toBe(0);
    await client.call("POST", `/api/agents/${a.id}/start`);
    await continueOnce([t]);
  });

  it("continues after the person restarts the agent", async () => {
    const a = await agent("Restart");
    const t = await thread(a.id);
    await t.ask(LIMITED);
    await client.call("POST", `/api/agents/${a.id}/restart`);
    a.clear();
    await continueOnce([t]);
  });

  it("starts the agent again when its program ended by itself while a thread waited", async () => {
    const a = await agent("Crashed");
    const [t, other] = [await thread(a.id), await thread(a.id)];
    await t.ask(LIMITED);
    await other.prompt("crash");
    await client.waitForAgent(a.id, (each) => each.state === "error");
    a.clear();
    await continueOnce([t]);
  });
});

describe("Catervas is down when something happens", () => {
  it("sees a limit that was reached while Catervas was down", async () => {
    const a = await agent("DownAtLimit");
    const t = await thread(a.id);
    await t.prompt("limited-after 600 FAKE_ANTHROPIC_KEY");
    await working(a.id, t);
    await restartCatervas(() => sleep(1200));
    await until("the wait is saved", () => t.waits());
    expect(manager().modelCenter.read(a.id).sources[0]!.limitedUntil).toBeGreaterThan(Date.now());
    a.clear();
    await continueOnce([t]);
  });

  it("sees a limit that was reached while Catervas was down, when the agent went down too", async () => {
    const a = await agent("BothDown");
    const t = await thread(a.id);
    await t.prompt("limited-after 600 FAKE_ANTHROPIC_KEY");
    await working(a.id, t);
    await restartCatervas(async () => {
      await sleep(1200);
      const { runnerPid } = JSON.parse(fs.readFileSync(`${home}/agents/${a.id}/run/runner.pid`, "utf8")) as { runnerPid: number };
      process.kill(runnerPid, "SIGTERM");
      await sleep(500);
    });
    await until("the wait is saved", () => t.waits());
    a.clear();
    await continueOnce([t]);
  });

  it("goes on with the next key when Catervas restarted since the person's message", async () => {
    const a = await agent("FallbackAfterBoot");
    const t = await thread(a.id);
    await t.prompt("limited-after 2500 FAKE_ANTHROPIC_KEY");
    await working(a.id, t);
    await restartCatervas();
    manager().modelCenter.addKey(a.id, { key: "xai-next-after-boot" });
    await continueOnce([t]);
    expect(await t.ask("service")).toBe("xai");
  });

  it("sends a continuation that Catervas took up and never sent, and repeats none that arrived", async () => {
    const a = await agent("HalfSent");
    const [lost, arrived] = [await thread(a.id), await thread(a.id)];
    await lost.ask(LIMITED);
    await arrived.ask(LIMITED);
    a.clear();
    const seq = () => inside().store.maxSeq(a.id);
    expect(manager().limitResumes.claim(lost.id, seq())).toBe(true);
    expect(manager().limitResumes.claim(arrived.id, seq())).toBe(true);
    const { harnessSessionId } = (manager() as unknown as { store: { getSession(a: string, s: string): { harnessSessionId: string } } }).store.getSession(a.id, arrived.id);
    await inside().client(a.id).request("session.prompt", { sessionId: harnessSessionId, text: "stream 300 400" });
    await working(a.id, arrived);
    await restartCatervas();
    await continueOnce([lost]);
    expect(await arrived.continued()).toBe(0);
  });
});

describe("something stands in the way of the continuation", () => {
  it("keeps the wait when a message to the thread could not be delivered", async () => {
    const a = await agent("Undelivered");
    const t = await thread(a.id);
    await t.ask(LIMITED);
    await inside().stopAgent(a.id, "catervas");
    await expect(manager().prompt(a.id, t.id, "hello")).rejects.toThrow();
    expect(t.waits()).toBe(true);
    a.clear();
    await continueOnce([t]);
  });

  it("tries again after a start that failed, and says so in the thread when it gives up", async () => {
    const a = await agent("StartFails");
    const t = await thread(a.id);
    await t.ask(LIMITED);
    const before = (await t.errors()).length;
    await inside().stopAgent(a.id, "catervas");
    a.clear();
    const start = vi.spyOn(inside(), "startOnSource").mockRejectedValue(new Error("no network"));
    const later = (n: number) => Date.now() + n * 60 * 60_000;
    await manager().tickLimitResumes();
    await manager().tickLimitResumes();
    expect(start).toHaveBeenCalledTimes(1);
    await manager().tickLimitResumes(later(1));
    expect((await t.errors()).length).toBe(before);
    start.mockRestore();
    await continueOnce([t], later(2));

    const b = await agent("StartNeverWorks");
    const never = await thread(b.id);
    await never.ask(LIMITED);
    await inside().stopAgent(b.id, "catervas");
    b.clear();
    const broken = vi.spyOn(inside(), "startOnSource").mockRejectedValue(new Error("no network"));
    for (let i = 1; i <= 8; i++) await manager().tickLimitResumes(later(i));
    broken.mockRestore();
    expect((await never.errors()).filter((text) => text.includes("could not continue this thread after the limit: no network"))).toHaveLength(1);
    expect(never.waits()).toBe(false);
  });

  it("continues a thread that left a command running in the background", async () => {
    const a = await agent("OwnCommand");
    const t = await thread(a.id);
    await t.ask("background 600000");
    await t.ask(LIMITED);
    a.clear();
    await continueOnce([t]);
  });

  it("continues on the key in use while another thread works, though an earlier key is ready", async () => {
    const a = await agent("OtherWorks");
    const [t, other] = [await thread(a.id), await thread(a.id)];
    await t.ask(LIMITED);
    a.clear();
    await other.prompt("stream 300 400");
    await working(a.id, other);
    const first = manager().modelCenter.addKey(a.id, { key: "xai-earlier-in-the-order" });
    manager().modelCenter.setOrder(a.id, [first.id, a.main.id]);
    await continueOnce([t]);
    expect(await other.sent()).toEqual(["stream 300 400"]);
    expect(inside().liveState(a.id).busy.has(other.id)).toBe(true);
  });

  it("moves to a new key although a thread left a command running, and tells that thread", async () => {
    const a = await agent("CommandInTheWay");
    const [t, other] = [await thread(a.id), await thread(a.id)];
    await other.ask("background 600000");
    await t.ask(LIMITED);
    manager().modelCenter.addKey(a.id, { key: "xai-added-during-the-limit" });
    await continueOnce([t]);
    await until("the other thread is told", async () => (await other.sent()).includes(carryOnWaitingMessage("asked")));
  });

  it("uses the key that replaced the limited one when the agent is set to stop at a limit", async () => {
    const a = await agent("Replaced");
    const t = await thread(a.id);
    manager().modelCenter.setAtLimit(a.id, "stop");
    await t.ask(LIMITED);
    manager().modelCenter.remove(a.id, a.main.id);
    // Another key of the same maker, as after a new sign-in: the thread itself belongs to that maker.
    const fresh = manager().modelCenter.addKey(a.id, { key: "sk-ant-api03-Replaced-fresh" });
    await continueOnce([t]);
    expect(manager().modelCenterView(a.id).agent.sourceId).toBe(fresh.id);
  });
});

describe("several refusals", () => {
  const limitFile = (agentId: string, name = "at-limit") => `${home}/agents/${agentId}/home/.fake/${name}`;

  it("keeps every thread when the next key is at its limit too", async () => {
    const a = await agent("BothKeys");
    const spare = manager().modelCenter.addKey(a.id, { key: "sk-ant-api03-BothKeys-spare" });
    const threads = [await thread(a.id), await thread(a.id), await thread(a.id)];
    fs.mkdirSync(`${home}/agents/${a.id}/home/.fake`, { recursive: true });
    fs.writeFileSync(limitFile(a.id), "You've hit your 5-hour limit");
    // Hold the first message on its way to the runner until another thread hits the limit.
    // The restart must account for that message even though its turn has not started yet.
    const runner = inside().client(a.id);
    const request = runner.request.bind(runner);
    let held = false;
    vi.spyOn(runner, "request").mockImplementation(async (method, params) => {
      // The check of the thread's model goes before its message.
      if (held || method !== "session.prompt") return request(method, params);
      held = true;
      await until("the first key reaches its limit", () => Boolean(manager().modelCenter.read(a.id).sources[0]!.limitedUntil));
      return request(method, params);
    });
    await Promise.all(threads.map((each) => each.prompt("work")));
    await until("every thread waits", () => threads.every((each) => each.waits()));
    expect(held).toBe(true);
    fs.rmSync(limitFile(a.id));
    a.clear();
    manager().modelCenter.clearLimit(a.id, spare.id);
    await continueOnce(threads);
  });

  it("gives up after three refusals without work, and goes on when the agent worked in between", async () => {
    const a = await agent("Strikes");
    fs.mkdirSync(`${home}/agents/${a.id}/home/.fake`, { recursive: true });
    const refusedTwice = async () => {
      const t = await thread(a.id);
      for (let i = 0; i < 2; i++) {
        manager().limitResumes.wait(t.id, a.id, a.id, a.main.id);
        manager().limitResumes.claim(t.id);
        manager().limitResumes.delivered(t.id);
      }
      return t;
    };
    // The third refusal comes to a continuation, which clears no count as a person's message does.
    const refuse = async (t: Thread) => {
      const { harnessSessionId } = (manager() as unknown as { store: { getSession(a: string, s: string): { harnessSessionId: string } } }).store.getSession(a.id, t.id);
      await inside().client(a.id).request("session.prompt", { sessionId: harnessSessionId, text: CONTINUE_AFTER_LIMIT_TEXT, automatic: "limitReset" });
      await client.waitForEvents(a.id, (all) => all.some((each) => each.sessionId === t.id && each.event.type === "turn.end"));
    };
    fs.writeFileSync(limitFile(a.id), "You've hit your 5-hour limit");
    const idle = await refusedTwice();
    await refuse(idle);
    expect(idle.waits()).toBe(false);
    fs.writeFileSync(limitFile(a.id, "at-limit-works"), "");
    const worked = await refusedTwice();
    await refuse(worked);
    expect(worked.waits()).toBe(true);
  });

  it("reads a reset time on the clock of the refusal, not of the moment Catervas reads it", async () => {
    const a = await agent("OldRefusal");
    // Refused three hours ago with a reset two hours ago, which Catervas reads only now.
    const minute = Math.floor(Date.now() / 60_000) * 60_000;
    const resets = minute - 2 * 60 * 60_000;
    const clock = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", hour: "numeric", minute: "2-digit" }).format(resets).replace(/\s/g, "").toLowerCase();
    const words = `You've hit your 5-hour limit · resets ${clock} (UTC)`;
    manager().modelCenter.markLimited(a.id, a.main.id, words, [words], minute - 3 * 60 * 60_000);
    expect(manager().modelCenter.read(a.id).sources[0]!.limitedUntil).toBe(resets + 5 * 60_000);
  });
});
