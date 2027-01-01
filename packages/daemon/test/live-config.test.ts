import fs from "node:fs";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { StoredEvent } from "@catervas/core";
import type { AgentView, GroupView, SessionView } from "../src/index.js";
import type { Store } from "../src/store.js";
import { Client, boot, reply, sleep, tempHome } from "./helpers.js";

/**
 * A change of what an agent's conversations are given when they open, such as its connectors, reaches a running
 * agent without a new start of its program (owner, 30 December 2026). The runner takes the new configuration, each
 * quiet thread that opened with the old one goes to rest, and its next message picks it up with the new one. A turn
 * that runs is never cut, and a thread with a command left running keeps what it has.
 *
 * The change here is the agent's own tool for making agents, which the person can switch off. The stand-in is a
 * program that gives a conversation its connectors only when the conversation opens, as Codex does.
 */

let home: string;
let client: Client;
let group: GroupView;

beforeAll(async () => {
  home = tempHome();
  client = await boot(home);
  group = await client.call<GroupView>("POST", "/api/groups", { name: "Live" });
});

afterEach(async () => {
  await client.destroyAll();
});

afterAll(async () => {
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

const AGENTS = "catervas-agents";
const sessions = (agentId: string) => client.call<SessionView[]>("GET", `/api/agents/${agentId}/sessions`);
const inThread = async (agentId: string, sessionId: string) => (await client.events(agentId)).filter((stored) => stored.sessionId === sessionId);
/**
 * What the thread was told, in order: the person's messages and whatever Catervas wrote by itself. The first message
 * of a thread in a workspace ends with a note on the workspace, which is left out here.
 */
const told = (events: StoredEvent[]) =>
  events.flatMap((stored) => (stored.event.type === "message.delta" && stored.event.role === "user" ? [stored.event.text.split("\n\n<catervas-workspace>")[0]!] : []));
const errors = (events: StoredEvent[]) => events.flatMap((stored) => (stored.event.type === "error" ? [stored.event.message] : []));
/** The connectors that the conversation of this thread holds now. */
const names = async (agentId: string, sessionId: string) => (JSON.parse(await client.ask(agentId, sessionId, "connectors")) as { name: string }[]).map((each) => each.name);
const pid = (agentId: string, sessionId: string) => client.ask(agentId, sessionId, "pid");
/** Wait until this many turns of the thread have ended. */
const turns = (agentId: string, sessionId: string, count: number) =>
  client.waitForEvents(agentId, (all) => all.filter((stored) => stored.sessionId === sessionId && stored.event.type === "turn.end").length >= count);

/** An agent with one thread that has a message, on a program that binds connectors when a conversation opens. */
async function make(...flags: string[]): Promise<{ agent: AgentView; thread: SessionView }> {
  const agent = await client.createAgent({ groupId: group.id });
  const thread = await client.newSession(agent.id);
  for (const flag of ["keeps-servers-while-open", ...flags]) await client.ask(agent.id, thread.id, `write .fake/${flag} yes`);
  return { agent, thread };
}

type Runner = { request(method: string, ...rest: unknown[]): Promise<unknown> };
/** The parts of Catervas that no address reaches. */
type Inside = {
  store: Store;
  live: Map<string, { client: Runner; sessions: Map<string, string> }>;
  applyLive(id: string, what: string[]): Promise<void>;
  restartToConnect(id: string, what: string[]): Promise<void>;
  restartForAccount(id: string, what: string, why?: "new-plan"): void;
  accountRestarts: Map<string, unknown>;
  claudeSource(agentId: string): { id: string } | undefined;
  modelInUse: Map<string, { sourceId: string }>;
  deleteSession(agentId: string, sessionId: string): Promise<void>;
  restThread(agentId: string, sessionId: string, gently: boolean): Promise<boolean>;
};
const inside = () => client.daemon.manager as unknown as Inside;
/** The conversation in the agent's program that a thread holds. */
const conversation = (agentId: string, sessionId: string) => inside().store.getSession(agentId, sessionId)!.harnessSessionId;
/** The conversations that the program has open for a thread. */
const openFor = (agentId: string, sessionId: string) => [...inside().live.get(agentId)!.sessions].filter(([, thread]) => thread === sessionId).map(([held]) => held);
/** How many times this agent was started. */
const starts = (agentId: string) => inside().store.getAgent(agentId)!.epoch;
const owedKey = (agentId: string) => `account-restart/${agentId}`;

/** A runner that is slow to answer, as on a busy computer: each change waits until the test lets it go. */
function slowRunner(agentId: string): { asked: () => number; go: () => void } {
  const runner = inside().live.get(agentId)!.client;
  const request = runner.request.bind(runner);
  const held: (() => void)[] = [];
  let asked = 0;
  runner.request = (method, ...rest) => {
    if (method !== "connection.configure") return request(method, ...rest);
    asked += 1;
    return new Promise<void>((resolve) => held.push(resolve)).then(() => request(method, ...rest));
  };
  return { asked: () => asked, go: () => held.shift()?.() };
}

/** What Catervas does by itself after such a change. */
const apply = (agentId: string) => inside().applyLive(agentId, ["its own tools"]);

/** The person switches the agent's tool for making agents on or off. */
async function makesAgents(agentId: string, on: boolean): Promise<void> {
  await client.call("PATCH", `/api/agents/${agentId}`, { makesAgents: on });
  await apply(agentId);
}

describe("a change of an agent's connectors while the agent runs", () => {
  it("reaches a quiet thread with its next message, and the program is not started again", async () => {
    const { agent, thread } = await make();
    const program = await pid(agent.id, thread.id);
    expect(await names(agent.id, thread.id)).toContain(AGENTS);

    await makesAgents(agent.id, false);
    // At once, while the thread still goes to rest: the message waits for that and opens the thread again.
    expect(await names(agent.id, thread.id)).not.toContain(AGENTS);
    expect(await pid(agent.id, thread.id)).toBe(program);

    const events = await inThread(agent.id, thread.id);
    // Nothing was cut, so Catervas wrote nothing into the thread and told of no fault.
    expect(told(events)).toEqual(["write .fake/keeps-servers-while-open yes", "pid", "connectors", "connectors", "pid"]);
    expect(errors(events)).toEqual([]);
    expect((await client.agent(agent.id)).state).toBe("running");
  });

  it("is what a new thread gets at once", async () => {
    const { agent, thread } = await make();
    await makesAgents(agent.id, false);
    const fresh = await client.newSession(agent.id);
    expect(await names(agent.id, fresh.id)).not.toContain(AGENTS);
    expect(await pid(agent.id, fresh.id)).toBe(await pid(agent.id, thread.id));
  });

  it("cuts no turn that runs, in any thread, and reaches each thread after its turn", async () => {
    const { agent, thread } = await make();
    const other = await client.newSession(agent.id);
    const program = await pid(agent.id, other.id);
    for (const each of [thread, other]) await client.prompt(agent.id, each.id, "stream 40 30");
    await client.waitForEvents(agent.id, (all) => [thread, other].every((each) => reply(all.filter((stored) => stored.sessionId === each.id)).includes("chunk 2 ")));

    await makesAgents(agent.id, false);

    for (const each of [thread, other]) {
      await turns(agent.id, each.id, 2);
      const events = await inThread(agent.id, each.id);
      expect(reply(events)).toContain("chunk 40 ");
      expect(events.filter((stored) => stored.event.type === "turn.end").at(-1)?.event).toMatchObject({ reason: "done" });
      expect(told(events).at(-1)).toBe("stream 40 30");
    }
    for (const each of [thread, other]) expect(await names(agent.id, each.id)).not.toContain(AGENTS);
    expect(await pid(agent.id, thread.id)).toBe(program);
  });

  it("leaves a thread with a command left running open, and that thread still answers", async () => {
    const { agent, thread } = await make();
    const program = await pid(agent.id, thread.id);
    expect(await client.ask(agent.id, thread.id, "background 60000")).toMatch(/^started /);

    await makesAgents(agent.id, false);
    await sleep(300);

    expect((await sessions(agent.id)).find((one) => one.id === thread.id)?.live).toBe(true);
    // A rest would stop the command. The thread keeps its conversation, and with it the connectors from before.
    expect(await names(agent.id, thread.id)).toContain(AGENTS);
    expect(await pid(agent.id, thread.id)).toBe(program);
    expect(errors(await inThread(agent.id, thread.id))).toEqual([]);
  });

  it("gives a thread that has no message yet a new conversation, so that its first message has the change", async () => {
    const { agent } = await make();
    const empty = await client.newSession(agent.id);

    await makesAgents(agent.id, false);

    expect(await names(agent.id, empty.id)).not.toContain(AGENTS);
    const events = await inThread(agent.id, empty.id);
    expect(told(events)).toEqual(["connectors"]);
    expect(errors(events)).toEqual([]);
    // It is the same thread to the person, and it goes on as one.
    expect((await sessions(agent.id)).filter((one) => one.id === empty.id)).toHaveLength(1);
    expect(await client.ask(agent.id, empty.id, "hello")).toBe("echo: hello");
  });

  it("keeps the conversation of a thread whose only message was a command to the program", async () => {
    const { agent, thread: first } = await make();
    const program = await pid(agent.id, first.id);
    const thread = await client.newSession(agent.id);
    expect(await client.ask(agent.id, thread.id, "/hello")).toContain("hello from a command");
    const held = conversation(agent.id, thread.id);

    await makesAgents(agent.id, false);

    // What the command did stays: this message goes to the same conversation, and the thread takes the change after it.
    expect(await pid(agent.id, thread.id)).toBe(program);
    expect(conversation(agent.id, thread.id)).toBe(held);
    expect(await names(agent.id, thread.id)).not.toContain(AGENTS);
    expect(conversation(agent.id, thread.id)).toBe(held);
    expect(errors(await inThread(agent.id, thread.id))).toEqual([]);
  });

  it("reaches a thread that was opening in the program when the change came", async () => {
    const { agent, thread } = await make();
    await client.ask(agent.id, thread.id, "write .fake/slow-open 800");
    const opening = client.newSession(agent.id);
    await sleep(300);

    await makesAgents(agent.id, false);

    const fresh = await opening;
    expect(await names(agent.id, fresh.id)).not.toContain(AGENTS);
  });

  it("opens one new conversation when two messages reach a thread without a message at the same moment", async () => {
    const { agent, thread } = await make();
    const empty = await client.newSession(agent.id);
    await client.ask(agent.id, thread.id, "write .fake/slow-open 500");
    await makesAgents(agent.id, false);

    await Promise.allSettled([client.prompt(agent.id, empty.id, "remember the blue door"), client.prompt(agent.id, empty.id, "remember the red door")]);
    await turns(agent.id, empty.id, 1);

    // The thread holds the conversation that took the message, and the program has no other one open for it.
    expect(openFor(agent.id, empty.id)).toEqual([conversation(agent.id, empty.id)]);
    expect(await client.ask(agent.id, empty.id, "recall")).toMatch(/^the (blue|red) door/);
  });

  it("leaves no conversation open for a thread that was deleted while it got its new one", async () => {
    const { agent, thread } = await make();
    const empty = await client.newSession(agent.id);
    await client.ask(agent.id, thread.id, "write .fake/slow-open 800");
    await makesAgents(agent.id, false);

    const open = async () => Number(await client.ask(agent.id, thread.id, "open-conversations"));
    const before = await open();

    const sent = client.prompt(agent.id, empty.id, "hello").catch((error: Error) => error);
    await sleep(300);
    await inside().deleteSession(agent.id, empty.id);

    expect(await sent).toBeInstanceOf(Error);
    expect(openFor(agent.id, empty.id)).toEqual([]);
    // The program closed both: the one that the thread had, and the one that it was to get.
    await vi.waitFor(async () => expect(await open()).toBe(before - 1), { timeout: 10_000, interval: 200 });
  });

  it("ends on the newest change when a second one follows the first", async () => {
    const { agent, thread } = await make();
    const program = await pid(agent.id, thread.id);
    await makesAgents(agent.id, false);
    await makesAgents(agent.id, true);
    expect(await names(agent.id, thread.id)).toContain(AGENTS);
    await makesAgents(agent.id, false);
    expect(await names(agent.id, thread.id)).not.toContain(AGENTS);
    expect(await pid(agent.id, thread.id)).toBe(program);
  });

  it("gives the thread its own model, effort and mode again after the pick-up", async () => {
    const { agent, thread } = await make("resets-on-load");
    const choose = (option: string, value: string) => client.call("PUT", `/api/agents/${agent.id}/sessions/${thread.id}/options/${option}`, { value });
    await choose("model", "large");
    await choose("effort", "high");
    await choose("mode", "ask");

    await makesAgents(agent.id, false);

    expect(await names(agent.id, thread.id)).not.toContain(AGENTS);
    expect(await client.ask(agent.id, thread.id, "model")).toBe("large");
    expect(await client.ask(agent.id, thread.id, "effort")).toBe("high");
    expect(await client.ask(agent.id, thread.id, "mode")).toBe("ask");
  });

  it("restarts the agent once it is quiet, as before, when its runner is from before this request", async () => {
    const { agent, thread } = await make();
    const program = await pid(agent.id, thread.id);
    // A runner that does not know a request answers it with nothing.
    const runner = inside().live.get(agent.id)!.client;
    const request = runner.request.bind(runner);
    runner.request = (method, ...rest) => (method === "connection.configure" ? Promise.resolve(undefined) : request(method, ...rest));

    await makesAgents(agent.id, false);

    await client.waitForAgent(agent.id, (view) => view.state === "running");
    const fresh = await client.newSession(agent.id);
    expect(await names(agent.id, fresh.id)).not.toContain(AGENTS);
    expect(await pid(agent.id, fresh.id)).not.toBe(program);
  });
});

// The owner saw what looked like a restart after a choice in the model menu of a thread (30 December 2026). The menu
// sends one request to the open conversation. What looked like a restart was the pick-up of a thread at rest.
describe("a model chosen in the menu of a thread", () => {
  it("does not start the agent's program again, for an open thread and for one at rest", async () => {
    const { agent, thread } = await make();
    const program = await pid(agent.id, thread.id);
    const started = starts(agent.id);
    const choose = (value: string) => client.call("PUT", `/api/agents/${agent.id}/sessions/${thread.id}/options/model`, { value });

    await choose("large");
    expect(await client.ask(agent.id, thread.id, "model")).toBe("large");
    expect(await pid(agent.id, thread.id)).toBe(program);

    expect(await inside().restThread(agent.id, thread.id, false)).toBe(true);
    await choose("small");
    expect(await client.ask(agent.id, thread.id, "model")).toBe("small");
    expect(await pid(agent.id, thread.id)).toBe(program);
    expect(starts(agent.id)).toBe(started);
    expect(errors(await inThread(agent.id, thread.id))).toEqual([]);
  });
});

describe("a change for an agent that cannot take it as it runs", () => {
  it("restarts the agent once it is quiet when its program cannot pick a conversation up again", async () => {
    const agent = await client.createAgent({ groupId: group.id });
    const setup = await client.newSession(agent.id);
    await client.ask(agent.id, setup.id, "write .fake/no-resume yes");
    await client.call("POST", `/api/agents/${agent.id}/restart`);
    const thread = await client.newSession(agent.id);
    const program = await pid(agent.id, thread.id);
    const started = starts(agent.id);

    await makesAgents(agent.id, false);

    // A thread of such a program that goes to rest is lost. So the agent starts again, as it did before this request.
    await vi.waitFor(() => expect(starts(agent.id)).toBe(started + 1), { timeout: 10_000, interval: 50 });
    await client.waitForAgent(agent.id, (view) => view.state === "running");
    const fresh = await client.newSession(agent.id);
    expect(await names(agent.id, fresh.id)).not.toContain(AGENTS);
    expect(await pid(agent.id, fresh.id)).not.toBe(program);
  });

  it("still restarts an agent that waits for a restart, when a change comes that needs none", async () => {
    const { agent, thread } = await make();
    const started = starts(agent.id);
    await client.prompt(agent.id, thread.id, "stream 150 30");
    await client.waitForEvents(agent.id, (all) => reply(all.filter((stored) => stored.sessionId === thread.id)).includes("chunk 2 "));
    // A change that the program reads only when it starts, such as a new sign-in. It waits for the end of the turn.
    await inside().restartToConnect(agent.id, ["a new sign-in"]);

    await makesAgents(agent.id, false);

    expect(starts(agent.id)).toBe(started);
    await vi.waitFor(() => expect(starts(agent.id)).toBe(started + 1), { timeout: 20_000, interval: 50 });
    await client.waitForAgent(agent.id, (view) => view.state === "running");
    expect(reply(await inThread(agent.id, thread.id))).toContain("chunk 150 ");
  }, 40_000);

  it("still restarts an agent for a restart that came while the runner took a change", async () => {
    const { agent, thread } = await make();
    const started = starts(agent.id);
    await client.prompt(agent.id, thread.id, "stream 150 30");
    await client.waitForEvents(agent.id, (all) => reply(all.filter((stored) => stored.sessionId === thread.id)).includes("chunk 2 "));
    const runner = slowRunner(agent.id);
    await client.call("PATCH", `/api/agents/${agent.id}`, { makesAgents: false });
    const change = apply(agent.id);
    await vi.waitFor(() => expect(runner.asked()).toBe(1), { timeout: 10_000, interval: 20 });

    await inside().restartToConnect(agent.id, ["a new sign-in"]);
    runner.go();
    await change;

    expect(inside().store.hostSetting(owedKey(agent.id))).toBe(JSON.stringify({ restart: ["a new sign-in"] }));
    await vi.waitFor(() => expect(starts(agent.id)).toBe(started + 1), { timeout: 20_000, interval: 50 });
    await client.waitForAgent(agent.id, (view) => view.state === "running");
    expect(reply(await inThread(agent.id, thread.id))).toContain("chunk 150 ");
  }, 40_000);
});

describe("what Catervas writes down about a change", () => {
  it("stays until the runner has the change", async () => {
    const { agent, thread } = await make();
    const program = await pid(agent.id, thread.id);
    const runner = slowRunner(agent.id);
    await client.call("PATCH", `/api/agents/${agent.id}`, { makesAgents: false });

    inside().restartForAccount(agent.id, "its own tools");

    await vi.waitFor(() => expect(runner.asked()).toBe(1), { timeout: 10_000, interval: 50 });
    // Catervas can stop at this moment. Its next start reads the note and gives the change again.
    expect(inside().store.hostSetting(owedKey(agent.id))).toBe(JSON.stringify(["its own tools"]));
    runner.go();
    await vi.waitFor(() => expect(inside().store.hostSetting(owedKey(agent.id))).toBeFalsy(), { timeout: 10_000, interval: 50 });
    expect(await names(agent.id, thread.id)).not.toContain(AGENTS);
    expect(await pid(agent.id, thread.id)).toBe(program);
  });

  it("stays for a second change that waits behind the first one", async () => {
    const { agent, thread } = await make();
    const runner = slowRunner(agent.id);
    await client.call("PATCH", `/api/agents/${agent.id}`, { makesAgents: false });
    const first = apply(agent.id);
    await vi.waitFor(() => expect(runner.asked()).toBe(1), { timeout: 10_000, interval: 20 });

    await client.call("PATCH", `/api/agents/${agent.id}`, { makesAgents: true });
    inside().restartForAccount(agent.id, "its own tools");
    await vi.waitFor(() => expect(inside().accountRestarts.has(agent.id)).toBe(false), { timeout: 10_000, interval: 50 });
    runner.go();
    await first;
    await vi.waitFor(() => expect(runner.asked()).toBe(2), { timeout: 10_000, interval: 20 });

    // The runner has the first change only. Catervas can stop now, and its next start must still give the second.
    expect(inside().store.hostSetting(owedKey(agent.id))).toBe(JSON.stringify(["its own tools"]));
    runner.go();
    await vi.waitFor(() => expect(inside().store.hostSetting(owedKey(agent.id))).toBeFalsy(), { timeout: 10_000, interval: 50 });
    expect(await names(agent.id, thread.id)).toContain(AGENTS);
  });

  it("still gives a change when a new sign-in follows it that needs no start of the agent", async () => {
    const { agent, thread } = await make();
    const program = await pid(agent.id, thread.id);
    const manager = inside();
    const { claudeSource } = manager;
    try {
      // The agent thinks with the plan of the new sign-in already.
      manager.claudeSource = () => ({ id: "plan" });
      manager.modelInUse.set(agent.id, { ...manager.modelInUse.get(agent.id), sourceId: "plan" });
      await client.call("PATCH", `/api/agents/${agent.id}`, { makesAgents: false });

      manager.restartForAccount(agent.id, "its own tools");
      manager.restartForAccount(agent.id, "the connectors of the person's Claude account", "new-plan");

      await vi.waitFor(() => expect(manager.store.hostSetting(owedKey(agent.id))).toBeFalsy(), { timeout: 10_000, interval: 50 });
      expect(await names(agent.id, thread.id)).not.toContain(AGENTS);
      expect(await pid(agent.id, thread.id)).toBe(program);
    } finally {
      manager.claudeSource = claudeSource;
    }
  });

  it("is forgotten with the agent", async () => {
    const { agent } = await make();
    const bound = `start-bound/${agent.id}`;
    expect(inside().store.hostSetting(bound)).toBeTruthy();
    await client.call("DELETE", `/api/agents/${agent.id}`);
    expect(inside().store.hostSetting(bound)).toBeFalsy();
  });
});

describe("a change that a thread has not taken when Catervas itself starts again", () => {
  it("is given to the agent after the start, with the same program, when Catervas stopped before it gave the change", async () => {
    const { agent, thread } = await make();
    const program = await pid(agent.id, thread.id);
    await client.call("PATCH", `/api/agents/${agent.id}`, { makesAgents: false });
    inside().store.setHostSetting(owedKey(agent.id), JSON.stringify(["its own tools"]));

    await client.daemon.close();
    client = await boot(home);
    await client.waitForAgent(agent.id, (view) => view.state === "running");
    await vi.waitFor(() => expect(inside().store.hostSetting(owedKey(agent.id))).toBeFalsy(), { timeout: 10_000, interval: 50 });

    expect(await names(agent.id, thread.id)).not.toContain(AGENTS);
    expect(await pid(agent.id, thread.id)).toBe(program);
    expect(errors(await inThread(agent.id, thread.id))).toEqual([]);
  }, 30_000);

  it("still reaches the thread after its turn, with the same program", async () => {
    const { agent, thread } = await make();
    const program = await pid(agent.id, thread.id);
    await client.prompt(agent.id, thread.id, "stream 120 30");
    await client.waitForEvents(agent.id, (all) => reply(all.filter((stored) => stored.sessionId === thread.id)).includes("chunk 2 "));
    await makesAgents(agent.id, false);

    await client.daemon.close();
    client = await boot(home);
    await client.waitForAgent(agent.id, (view) => view.state === "running");
    await turns(agent.id, thread.id, 3);
    expect(reply(await inThread(agent.id, thread.id))).toContain("chunk 120 ");

    expect(await names(agent.id, thread.id)).not.toContain(AGENTS);
    expect(await pid(agent.id, thread.id)).toBe(program);
    expect(errors(await inThread(agent.id, thread.id))).toEqual([]);
  }, 30_000);
});
