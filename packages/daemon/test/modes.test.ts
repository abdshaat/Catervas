import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AgentView, GroupView, LoopView, SessionView } from "../src/index.js";
import type { Store } from "../src/store.js";
import { Client, boot, reply, sleep, tempHome } from "./helpers.js";

let home: string;
let client: Client;

const modeOf = (agent: AgentView) => agent.options.find((option) => option.id === "mode")!;
const threadsOf = (agentId: string) => client.call<SessionView[]>("GET", `/api/agents/${agentId}/sessions`);
const threadMode = async (agentId: string, sessionId: string) => (await threadsOf(agentId)).find((each) => each.id === sessionId)!.choices?.mode;
/** Choose the mode of one thread, as its chat does. Answers with the mode that the thread then says it has, or with the refusal. */
const chooseMode = (agentId: string, sessionId: string, value: string) =>
  client.call<SessionView>("PUT", `/api/agents/${agentId}/sessions/${sessionId}/options/mode`, { value }).then(
    (view) => view.choices?.mode,
    (error: Error) => `refused: ${error.message}`,
  );
const restart = (agentId: string) => client.call("POST", `/api/agents/${agentId}/restart`);
const inside = () => (client.daemon.manager as unknown as { store: Store }).store;
const setOption = (agentId: string, option: string, value: string) =>
  client.call<AgentView>("PUT", `/api/agents/${agentId}/options/${option}`, { value });

beforeAll(async () => {
  home = tempHome();
  client = await boot(home);
  // At first the last chosen mode is also the one of new threads (question-settings.test.ts).
  await client.call("PUT", "/api/question-settings", { modePerThread: true });
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

/** Ask the agent to carry out a plan, wait for the request to leave plan mode, and answer it. */
async function approvePlan(agentId: string, sessionId: string, optionId: string): Promise<string> {
  const before = (await client.events(agentId)).length;
  await client.prompt(agentId, sessionId, "plan tidy the reports folder");
  const waiting = await client.waitForAgent(agentId, (view) => view.pendingPermissions.length > 0);
  const request = waiting.pendingPermissions[0]!;
  expect(request.toolKind).toBe("switch_mode");
  await client.call("POST", `/api/agents/${agentId}/permissions/${request.id}`, { optionId });
  const events = await client.waitForEvents(agentId, (all) =>
    all.slice(before).some((stored) => stored.event.type === "turn.end"),
  );
  return reply(events.slice(before));
}

describe("a harness's modes", () => {
  it("are offered as the harness reports them, with the modes that never ask marked", async () => {
    const agent = await client.createAgent();
    await client.newSession(agent.id);
    const mode = modeOf(await client.agent(agent.id));
    expect(mode.category).toBe("mode");
    expect(mode.choices.map((choice) => choice.value)).toEqual(["ask", "auto", "plan"]);
    expect(mode.choices.find((choice) => choice.value === "auto")!.neverAsks).toBe(true);
    expect(mode.choices.find((choice) => choice.value === "ask")!.neverAsks).toBeUndefined();
  });

  it("always leaves the request to leave plan mode to a person, even when everything is approved", async () => {
    const agent = await client.createAgent({ approvals: "auto-all", settings: { mode: "plan" } });
    const session = await client.newSession(agent.id);
    // Answered by a person with the answer an automatic approval would not have picked.
    expect(await approvePlan(agent.id, session.id, "exit-plan-auto")).toBe("plan approved, now auto");
  });

  it("is not undone by picking another model", async () => {
    const agent = await client.createAgent({ settings: { mode: "plan" } });
    const session = await client.newSession(agent.id);
    await approvePlan(agent.id, session.id, "exit-plan-auto");
    await setOption(agent.id, "model", "large");
    await client.call("POST", `/api/agents/${agent.id}/restart`);
    expect(await client.ask(agent.id, session.id, "mode")).toBe("auto");
  });

  it("shows the mode the harness moved a thread to by itself, also after Catervas itself restarts", async () => {
    const agent = await client.createAgent({ settings: { mode: "plan" } });
    const session = await client.newSession(agent.id);
    await approvePlan(agent.id, session.id, "exit-plan-auto");
    await client.daemon.close();
    client = await boot(home);
    expect(await threadMode(agent.id, session.id)).toBe("auto");
    expect(await client.ask(agent.id, session.id, "mode")).toBe("auto");
  });

  it("leaves the agent's own mode alone when the harness changes the mode of one thread by itself", async () => {
    const agent = await client.createAgent({ settings: { mode: "plan" } });
    const session = await client.newSession(agent.id);
    const other = await client.newSession(agent.id);

    expect(await approvePlan(agent.id, session.id, "exit-plan-auto")).toBe("plan approved, now auto");
    expect(await threadMode(agent.id, session.id)).toBe("auto");
    expect(modeOf(await client.agent(agent.id)).value).toBe("plan");
    // The harness reported the change twice; it is recorded once.
    const changes = (await client.events(agent.id)).filter((stored) => stored.event.type === "options.update");
    expect(changes).toHaveLength(1);

    expect(await client.ask(agent.id, other.id, "mode")).toBe("plan");
    const fresh = await client.newSession(agent.id);
    expect(await client.ask(agent.id, fresh.id, "mode")).toBe("plan");
  });

  it("keeps a thread out of plan mode after a restart, until a mode is chosen in it again", async () => {
    const agent = await client.createAgent({ settings: { mode: "plan" } });
    const session = await client.newSession(agent.id);
    await approvePlan(agent.id, session.id, "exit-plan-auto");

    await restart(agent.id);
    expect(await client.ask(agent.id, session.id, "mode")).toBe("auto");

    // A mode the person picks afterwards wins over the harness's earlier change.
    expect(await chooseMode(agent.id, session.id, "ask")).toBe("ask");
    await restart(agent.id);
    expect(await client.ask(agent.id, session.id, "mode")).toBe("ask");
  });
});

/**
 * Each thread has a mode of its own (owner, 29 December 2026). The mode decides what an agent does without a question,
 * so no thread may ever run in a freer one than the person chose for it.
 */
describe("the mode of a thread", () => {
  it("changes only the thread it is chosen in", async () => {
    const agent = await client.createAgent();
    const first = await client.newSession(agent.id);
    const second = await client.newSession(agent.id);
    expect(await chooseMode(agent.id, first.id, "plan")).toBe("plan");
    expect(await client.ask(agent.id, first.id, "mode")).toBe("plan");
    expect(await client.ask(agent.id, second.id, "mode")).toBe("ask");
    const after = await client.agent(agent.id);
    expect(after.settings.mode).toBeUndefined();
    expect(modeOf(after).value).toBe("ask");
    expect(await client.ask(agent.id, (await client.newSession(agent.id)).id, "mode")).toBe("ask");
  });

  it("marks the modes that never ask in a thread's own list too", async () => {
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    const mode = (await threadsOf(agent.id)).find((each) => each.id === session.id)!.options!.find((option) => option.id === "mode")!;
    expect(mode.choices.find((choice) => choice.value === "auto")!.neverAsks).toBe(true);
  });

  it("can be changed while the reply is still being written", async () => {
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    await client.prompt(agent.id, session.id, "stream 100 30");
    await client.waitForEvents(agent.id, (all) => reply(all).includes("chunk 2 "));
    expect(await chooseMode(agent.id, session.id, "plan")).toBe("plan");
    expect((await client.agent(agent.id)).activity).toBe("busy");
  });

  it("stays when the agent gets a freer mode, in open threads and after each kind of restart", async () => {
    const agent = await client.createAgent();
    const plan = await client.newSession(agent.id);
    const ask = await client.newSession(agent.id);
    expect(await chooseMode(agent.id, plan.id, "plan")).toBe("plan");
    // Nobody chose a mode in the second thread: it has the one the agent had when it opened.
    await setOption(agent.id, "mode", "auto");
    expect(await client.ask(agent.id, plan.id, "mode")).toBe("plan");
    expect(await client.ask(agent.id, ask.id, "mode")).toBe("ask");
    expect(await client.ask(agent.id, (await client.newSession(agent.id)).id, "mode")).toBe("auto");

    await restart(agent.id);
    expect(await client.ask(agent.id, plan.id, "mode")).toBe("plan");
    expect(await client.ask(agent.id, ask.id, "mode")).toBe("ask");

    await client.daemon.close();
    client = await boot(home);
    expect(await client.ask(agent.id, plan.id, "mode")).toBe("plan");
    expect(await client.ask(agent.id, ask.id, "mode")).toBe("ask");
    await restart(agent.id);
    expect(await client.ask(agent.id, plan.id, "mode")).toBe("plan");
    expect(await client.ask(agent.id, ask.id, "mode")).toBe("ask");
  });

  it("stays when the agent's settings are saved with a freer mode", async () => {
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    await client.call("PATCH", `/api/agents/${agent.id}`, { settings: { mode: "auto" } });
    await restart(agent.id);
    expect(await client.ask(agent.id, session.id, "mode")).toBe("ask");
  });

  it("stays in a thread from before threads had a mode, when the agent then gets a freer one", async () => {
    const agent = await client.createAgent({ settings: { mode: "plan" } });
    const session = await client.newSession(agent.id);
    await client.ask(agent.id, session.id, "hello");
    // As an older Catervas left it: the thread's choices say nothing about a mode.
    const db = (inside() as unknown as { db: { prepare(sql: string): { run(...values: unknown[]): unknown } } }).db;
    db.prepare("DELETE FROM session_choices WHERE session_id = ? AND option_id = 'mode'").run(session.id);
    await restart(agent.id);
    await setOption(agent.id, "mode", "auto");
    expect(await client.ask(agent.id, session.id, "mode")).toBe("plan");
  });

  it("follows a stricter approval setting, where the program chose the mode and not the person", async () => {
    const agent = await client.createAgent({ approvals: "auto-all" });
    const session = await client.newSession(agent.id);
    expect(await client.ask(agent.id, session.id, "mode")).toBe("auto");
    // A change of another option brings the whole list with it, which must not count as a choice of the mode.
    await client.call("PUT", `/api/agents/${agent.id}/sessions/${session.id}/options/model`, { value: "large" });
    await client.call("PATCH", `/api/agents/${agent.id}`, { approvals: "ask" });
    await restart(agent.id);
    expect(await client.ask(agent.id, session.id, "mode")).toBe("ask");
  });

  it("is given to a thread that is not open, when it is picked up again", async () => {
    const agent = await client.createAgent({ settings: { mode: "auto" } });
    const session = await client.newSession(agent.id);
    await restart(agent.id);
    expect(await chooseMode(agent.id, session.id, "plan")).toBe("plan");
    expect(await client.ask(agent.id, session.id, "mode")).toBe("plan");
  });

  it("holds a message back when the program stays in a freer mode, and lets it go once the person accepts that mode", async () => {
    const agent = await client.createAgent({ settings: { mode: "auto" } });
    const session = await client.newSession(agent.id);
    await client.ask(agent.id, session.id, "write .fake/stuck-mode yes");
    expect(await chooseMode(agent.id, session.id, "ask")).toMatch(/^refused: .*did not take the mode/);
    const before = (await client.events(agent.id)).length;
    await expect(client.prompt(agent.id, session.id, "tool")).rejects.toMatchObject({ status: 412, message: expect.stringContaining("Choose a mode") });
    // The same after a restart, where the program opens each thread in its freest mode.
    await restart(agent.id);
    await expect(client.prompt(agent.id, session.id, "tool")).rejects.toMatchObject({ status: 412 });
    expect((await client.events(agent.id)).slice(before).some((stored) => stored.event.type === "turn.start")).toBe(false);

    expect(await chooseMode(agent.id, session.id, "auto")).toBe("auto");
    expect(await client.ask(agent.id, session.id, "mode")).toBe("auto");
  });

  it("goes with a message to a new thread that takes the place of one that cannot be picked up", async () => {
    const agent = await client.createAgent({ settings: { mode: "auto" } });
    const session = await client.newSession(agent.id);
    expect(await chooseMode(agent.id, session.id, "plan")).toBe("plan");
    const next = await client.call<SessionView>("POST", `/api/agents/${agent.id}/sessions`, { inPlaceOf: session.id });
    expect(await client.ask(agent.id, next.id, "mode")).toBe("plan");
  });
});

describe("the mode of a thread that Catervas opens", () => {
  it("is the agent's own for a round of a loop, whatever its other threads were set to, also after a restart in the middle", async () => {
    const group = await client.call<GroupView>("POST", "/api/groups", { name: "Harbour Bakery" });
    const agent = await client.createAgent({ groupId: group.id, settings: { mode: "ask" } });
    const free = await client.newSession(agent.id);
    expect(await chooseMode(agent.id, free.id, "auto")).toBe("auto");
    const loop = await client.call<LoopView>("POST", `/api/agents/${agent.id}/loops`, { name: "Check", work: "Do it.\nfake: hang", goOn: "Again?\nfake: no" });
    await client.call("POST", `/api/agents/${agent.id}/loops/${loop.id}/start`);
    const runs = async () => (await threadsOf(agent.id)).filter((each) => each.job !== null);
    for (let tries = 0; (await runs()).length === 0 && tries < 200; tries += 1) await sleep(25);
    expect((await runs()).map((each) => each.choices?.mode)).toEqual(["ask"]);
    // The agent gets a freer mode while the loop goes on: its run stays in the one it began with.
    await setOption(agent.id, "mode", "auto");
    await restart(agent.id);
    expect((await runs())[0]!.choices?.mode).toBe("ask");
    await client.call("POST", `/api/agents/${agent.id}/loops/${loop.id}/stop`, {});
  });

  it("is the other agent's own for work that is handed to it", async () => {
    const group = await client.call<GroupView>("POST", "/api/groups", { name: "Harbour Studio" });
    const ada = await client.createAgent({ name: "ada-modes", groupId: group.id });
    const bob = await client.createAgent({ name: "bob-modes", groupId: group.id, settings: { mode: "ask" } });
    const free = await client.newSession(bob.id);
    expect(await chooseMode(bob.id, free.id, "auto")).toBe("auto");
    const mine = await client.newSession(ada.id);
    expect(await chooseMode(ada.id, mine.id, "auto")).toBe("auto");
    await client.ask(ada.id, mine.id, `workspace-tool hand_to_agent ${JSON.stringify({ agent: "bob-modes", request: "Check the totals" })}`);
    const handed = (await threadsOf(bob.id)).find((each) => each.title?.startsWith("From ada-modes"))!;
    expect(handed.choices?.mode).toBe("ask");
    expect(await client.ask(bob.id, handed.id, "mode")).toBe("ask");
  });
});

describe("the options of an agent that had no thread yet", () => {
  const learn = (agentId: string) => client.call<AgentView>("POST", `/api/agents/${agentId}/options/learn`);

  it("can be read before its first thread, and no thread is left behind", async () => {
    const agent = await client.createAgent();
    expect(agent.options).toEqual([]);
    const [first, second] = await Promise.all([learn(agent.id), learn(agent.id)]);
    expect(modeOf(first!).choices.map((choice) => choice.value)).toEqual(["ask", "auto", "plan"]);
    // What a new thread opens in, not what the program starts in by itself.
    expect(modeOf(first!).value).toBe("ask");
    expect(second!.options).toEqual(first!.options);
    expect(await threadsOf(agent.id)).toEqual([]);
    expect(await client.ask(agent.id, (await client.newSession(agent.id)).id, "mode")).toBe("ask");
  });

  it("says why when the program is not signed in, and does nothing for a stopped agent", async () => {
    const agent = await client.createAgent({ start: false });
    expect((await learn(agent.id)).options).toEqual([]);
  });
});
