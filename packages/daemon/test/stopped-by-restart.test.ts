import fs from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { StoredEvent, ThreadState } from "@catervas/core";
import { carryOnAfterStopMessage, carryOnQuestionMessage, carryOnWaitingMessage } from "../src/manager.js";
import type { Store } from "../src/store.js";
import type { AgentView, GroupView, JobSummary } from "../src/index.js";
import { Client, boot, reply, sleep, tempHome } from "./helpers.js";

/**
 * Work that broke off when Catervas was closed (`scripts/stop.sh`, or Quit in the desktop app). Both stop each agent
 * first, and until 27 December 2026 that counted as a stop by the person: open questions and cut replies were
 * forgotten, and after the next start nothing said that work was left.
 */

let home: string;
let client: Client;
let shop: GroupView;
let agent: AgentView;

beforeEach(async () => {
  home = tempHome();
  client = await boot(home);
  shop = await client.call("POST", "/api/groups", { name: "Shop" });
  agent = await client.createAgent({ name: "shop-agent", groupId: shop.id });
});

afterEach(async () => {
  await client.destroyAll();
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

const STOPPED = { settled: false, reason: "needs-you", detail: "Stopped by a restart.", goOn: true };

async function stateOf(sessionId: string): Promise<ThreadState> {
  const { threads } = await client.call<{ threads: { sessionId: string; state: ThreadState }[] }>("GET", `/api/groups/${shop.id}/threads`);
  return threads.find((each) => each.sessionId === sessionId)!.state;
}

async function waitState(sessionId: string, done: (state: ThreadState) => boolean): Promise<ThreadState> {
  const deadline = Date.now() + 10_000;
  for (;;) {
    const state = await stateOf(sessionId);
    if (done(state)) return state;
    if (Date.now() > deadline) throw new Error(`Timed out. The thread: ${JSON.stringify(state)}`);
    await sleep(25);
  }
}

const own = (events: StoredEvent[], sessionId: string) => events.filter((stored) => stored.sessionId === sessionId);
/** What the agent was told in a thread, without the note on the workspace that Catervas adds under a message. */
const told = async (sessionId: string) =>
  own(await client.events(agent.id), sessionId).flatMap((stored) => (stored.event.type === "message.delta" && stored.event.role === "user" ? [stored.event.text.split("\n\n<catervas-workspace>")[0]!] : []));

/** Close Catervas as `scripts/stop.sh` does: each agent that runs, then the service. Then start it again. */
async function closeAndStart(): Promise<void> {
  for (const each of await client.call<AgentView[]>("GET", "/api/agents")) {
    if (each.state === "running") await client.call("POST", `/api/agents/${each.id}/stop`, { closing: true });
  }
  await client.daemon.close();
  client = await boot(home);
}

/** A thread in the middle of a long reply. */
async function working(): Promise<string> {
  const session = await client.newSession(agent.id);
  await client.prompt(agent.id, session.id, "stream 2000 50");
  await client.waitForEvents(agent.id, (all) => reply(own(all, session.id)).includes("chunk 2 "));
  return session.id;
}

/** A thread that waits for the answer to an approval. */
async function asking(): Promise<string> {
  const session = await client.newSession(agent.id);
  await client.prompt(agent.id, session.id, "tool");
  await waitState(session.id, (state) => !state.settled && state.reason === "needs-you");
  return session.id;
}

describe("closing Catervas in the middle of work", () => {
  it("shows each thread whose work broke off under Needs you, also after a second restart, and no other thread", async () => {
    const finished = await client.newSession(agent.id);
    await client.ask(agent.id, finished.id, "hello");
    const cancelled = await working();
    await client.call("POST", `/api/agents/${agent.id}/sessions/${cancelled}/cancel`);
    await waitState(cancelled, (state) => !state.settled && state.reason === "idle");
    const question = await asking();
    const reply = await working();

    await closeAndStart();
    expect(await stateOf(question)).toEqual(STOPPED);
    expect(await stateOf(reply)).toEqual(STOPPED);
    for (const other of [finished.id, cancelled]) expect(await stateOf(other)).toMatchObject({ reason: "idle" });
    // The person closed Catervas, so no agent starts and nothing goes on by itself.
    expect((await client.agent(agent.id)).state).toBe("stopped");

    // The agent runs again for something else, the person stops it, and Catervas is closed again.
    await client.call("POST", `/api/agents/${agent.id}/start`);
    await client.call("POST", `/api/agents/${agent.id}/stop`);
    await client.call("POST", `/api/agents/${agent.id}/start`);
    await closeAndStart();
    expect(await stateOf(question)).toEqual(STOPPED);
    expect(await stateOf(reply)).toEqual(STOPPED);
    expect(await stateOf(finished.id)).toMatchObject({ reason: "idle" });
  });

  it("goes on in the same thread when the person presses Go on, with one message, and leaves the others", async () => {
    const question = await asking();
    const other = await working();
    await closeAndStart();
    await client.call("POST", `/api/agents/${agent.id}/sessions/${question}/go-on`);
    await waitState(question, (state) => !state.settled && state.reason === "idle");
    expect((await told(question)).slice(1)).toEqual([carryOnAfterStopMessage(true)]);
    expect((await client.agent(agent.id)).state).toBe("running");
    expect(await stateOf(other)).toEqual(STOPPED);
    expect(await told(other)).toHaveLength(1);
    // Pressed again, as from a second window: nothing broke off any more.
    await expect(client.call("POST", `/api/agents/${agent.id}/sessions/${question}/go-on`)).rejects.toMatchObject({ status: 409 });
    expect(await told(question)).toHaveLength(2);
  });

  it("takes the mark away when the person writes in the thread or settles it", async () => {
    const written = await working();
    const settled = await working();
    await closeAndStart();
    await client.call("POST", `/api/agents/${agent.id}/start`);
    await client.ask(agent.id, written, "hello");
    expect(await stateOf(written)).toMatchObject({ reason: "idle" });
    await client.call("POST", `/api/agents/${agent.id}/sessions/${settled}/settle`);
    expect(await stateOf(settled)).toEqual({ settled: true });
    await closeAndStart();
    expect(await stateOf(settled)).toEqual({ settled: true });
    expect(await stateOf(written)).toMatchObject({ reason: "idle" });
  });

  it("does not mark a thread whose agent the person stopped", async () => {
    const stopped = await working();
    await client.call("POST", `/api/agents/${agent.id}/stop`);
    await closeAndStart();
    expect(await stateOf(stopped)).toMatchObject({ reason: "idle" });
  });

  it("leaves a thread to the person whose reply had ended while a command it started still ran", async () => {
    const session = await client.newSession(agent.id);
    expect(await client.ask(agent.id, session.id, "background 60000")).toMatch(/^started /);
    await closeAndStart();
    expect(await stateOf(session.id)).toEqual(STOPPED);
    await client.call("POST", `/api/agents/${agent.id}/sessions/${session.id}/go-on`);
    expect((await told(session.id)).at(-1)).toBe(carryOnWaitingMessage("asked"));
  });

  it("leaves a thread to the person when a restart of the service alone closed a question of Catervas itself", async () => {
    await client.createAgent({ name: "other", groupId: shop.id });
    // The agent counts as one in a container for a moment, so that Catervas asks before it hands work over.
    const { store } = client.daemon.manager as unknown as { store: Store };
    const { spec } = store.getAgent(agent.id)!;
    const session = await client.newSession(agent.id);
    store.updateSpec({ ...spec, runtime: { ...spec.runtime, type: "docker" } });
    expect(await client.ask(agent.id, session.id, `workspace-tool hand_to_agent ${JSON.stringify({ agent: "other", request: "Read the letters" })}`)).toMatch(/the person is asked first/);
    store.updateSpec(spec);
    expect(await stateOf(session.id)).toEqual({ settled: false, reason: "needs-you", detail: null });

    await client.daemon.close();
    client = await boot(home);
    expect((await client.agent(agent.id)).state).toBe("running");
    expect(await stateOf(session.id)).toEqual(STOPPED);
    await client.call("POST", `/api/agents/${agent.id}/sessions/${session.id}/go-on`);
    expect((await told(session.id)).at(-1)).toBe(carryOnQuestionMessage());
  });

  it("repeats the step of a job's run that was cut short, and does not mark its thread", async () => {
    const made = await client.call<JobSummary>("POST", `/api/groups/${shop.id}/jobs`, {
      name: "Report",
      runner: agent.id,
      schedule: { days: ["mon"], time: "03:00" },
      steps: [{ key: "one", kind: "task", title: "Write", instructions: "Write it.\nfake: hang, done after the restart" }],
    });
    await client.call("POST", `/api/jobs/${made.id}/run`);
    type Run = { state: string; sessionIds: string[]; endedAt: number | null; reports: { summary: string }[] };
    const waitRun = async (done: (run: Run) => boolean) => {
      const deadline = Date.now() + 15_000;
      for (;;) {
        const [run] = await client.call<Run[]>("GET", `/api/jobs/${made.id}/runs`);
        if (run && done(run)) return run;
        if (Date.now() > deadline) throw new Error(`Timed out. The run: ${JSON.stringify(run)}`);
        await sleep(25);
      }
    };
    const going = await waitRun((run) => run.sessionIds.length === 1);
    await waitState(going.sessionIds[0]!, (state) => !state.settled && state.reason === "working");
    await closeAndStart();
    const ended = await waitRun((run) => run.endedAt !== null);
    expect(ended.state).toBe("done");
    expect(ended.reports[0]!.summary).toBe("after the restart");
    expect(await stateOf(ended.sessionIds[0]!)).toEqual({ settled: true });
  });
});
