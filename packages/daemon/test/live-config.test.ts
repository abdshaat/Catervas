import fs from "node:fs";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { StoredEvent } from "@catervas/core";
import type { AgentView, GroupView, SessionView } from "../src/index.js";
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

/** What Catervas does by itself after such a change. */
const apply = (agentId: string) => (client.daemon.manager as unknown as { applyLive(id: string, what: string[]): Promise<void> }).applyLive(agentId, ["its own tools"]);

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
    const { client: runner } = (client.daemon.manager as unknown as { live: Map<string, { client: { request(method: string, ...rest: unknown[]): Promise<unknown> } }> }).live.get(agent.id)!;
    const request = runner.request.bind(runner);
    runner.request = (method, ...rest) => (method === "connection.configure" ? Promise.resolve(undefined) : request(method, ...rest));

    await makesAgents(agent.id, false);

    await client.waitForAgent(agent.id, (view) => view.state === "running");
    const fresh = await client.newSession(agent.id);
    expect(await names(agent.id, fresh.id)).not.toContain(AGENTS);
    expect(await pid(agent.id, fresh.id)).not.toBe(program);
  });
});

describe("a change that a thread has not taken when Catervas itself starts again", () => {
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
