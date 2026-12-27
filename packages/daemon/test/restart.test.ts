import fs from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import type { StoredEvent } from "@catervas/core";
import { daemonPaths } from "@catervas/core";
import { carryOnAfterStopMessage, carryOnWaitingMessage } from "../src/manager.js";
import { Store } from "../src/store.js";
import { Client, boot, isAlive, reply, sleep, tempHome, turnsEnded } from "./helpers.js";

/** What the user wrote in the history, in order: what the agent was told. */
function told(events: StoredEvent[]): string[] {
  return events.flatMap((stored) =>
    stored.event.type === "message.delta" && stored.event.role === "user" ? [stored.event.text] : [],
  );
}

async function stopRunner(agentId: string): Promise<void> {
  const { runnerPid } = JSON.parse(fs.readFileSync(`${home}/agents/${agentId}/run/runner.pid`, "utf8")) as { runnerPid: number };
  process.kill(runnerPid, "SIGTERM");
  const deadline = Date.now() + 5_000;
  while (isAlive(runnerPid)) {
    if (Date.now() > deadline) throw new Error(`Runner ${runnerPid} did not stop.`);
    await sleep(25);
  }
}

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

describe("restarting the daemon", () => {
  it("does not interrupt a task that is in progress", async () => {
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    // Forty chunks, 40 ms apart: a task that takes well over a second.
    await client.prompt(agent.id, session.id, "stream 40 40");
    await client.waitForEvents(agent.id, (all) => reply(all).includes("chunk 3 "));

    await client.daemon.close();
    await sleep(600);
    client = await boot(home);

    const picked = await client.agent(agent.id);
    expect(picked.state).toBe("running");

    const events = await client.waitForEvents(agent.id, (all) => turnsEnded(all) === 1);
    const expected = Array.from({ length: 40 }, (_, index) => `chunk ${index + 1} `).join("");
    expect(reply(events)).toBe(expected);
    expect(events.map((stored) => stored.seq)).toEqual(events.map((_, index) => index + 1));
    expect(events.at(-1)?.event).toEqual({ type: "turn.end", reason: "done" });

    // The same conversation carries on afterwards.
    expect(await client.ask(agent.id, session.id, "still the same conversation")).toBe(
      "echo: still the same conversation",
    );
  });

  it("keeps an approval request waiting until someone can answer it", async () => {
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    await client.prompt(agent.id, session.id, "tool");
    await client.waitForAgent(agent.id, (view) => view.activity === "awaiting-approval");

    await client.daemon.close();
    client = await boot(home);

    const waiting = await client.agent(agent.id);
    expect(waiting.activity).toBe("awaiting-approval");
    await client.call(
      "POST",
      `/api/agents/${agent.id}/permissions/${waiting.pendingPermissions[0]!.id}`,
      { optionId: "allow" },
    );
    const events = await client.waitForEvents(agent.id, (all) => turnsEnded(all) === 1);
    expect(reply(events)).toBe("tool ran");
  });

  /** Start a long task, then let the agent die while the daemon is away, as when the computer restarts. */
  async function dieWhileAway(
    agentId: string,
    sessionId: string,
    /** Something to write in Catervas's database while it is down, as Catervas would have before it went down. */
    left?: (store: Store) => void,
  ): Promise<void> {
    await client.prompt(agentId, sessionId, "stream 200 50");
    await client.waitForEvents(agentId, (all) => reply(all).includes("chunk 2 "));
    await client.daemon.close();
    // The agent keeps working for a while with no daemon, then is stopped.
    await sleep(400);
    await stopRunner(agentId);
    if (left) {
      const store = new Store(daemonPaths(home).db);
      left(store);
      store.close();
    }
    client = await boot(home);
  }

  it("starts an agent that died in the middle of a task while the daemon was away, and tells it to carry on", async () => {
    const agent = await client.createAgent();
    const idle = await client.newSession(agent.id);
    await client.ask(agent.id, idle.id, "hello");
    const session = await client.newSession(agent.id);
    await dieWhileAway(agent.id, session.id);

    const events = await client.waitForEvents(agent.id, (all) => turnsEnded(all) === 3);
    expect((await client.agent(agent.id)).state).toBe("running");
    const inSession = events.filter((stored) => stored.sessionId === session.id);
    // What the agent produced after the daemon went away was not lost.
    expect(reply(inSession)).toMatch(/chunk 5 /);
    // The interrupted turn is closed, and a new one in the same conversation tells the agent to go on.
    expect(inSession.filter((stored) => stored.event.type === "turn.end").map((stored) => stored.event)).toEqual([
      { type: "turn.end", reason: "error" },
      { type: "turn.end", reason: "done" },
    ]);
    expect(told(inSession)).toEqual(["stream 200 50", carryOnAfterStopMessage(false)]);
    // A conversation with no task open is left alone.
    expect(told(events.filter((stored) => stored.sessionId === idle.id))).toEqual(["hello"]);
  });

  it("tells a conversation that waited on a command left running to carry on, when the agent died while the daemon was away", async () => {
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    expect(await client.ask(agent.id, session.id, "background 60000")).toMatch(/^started /);
    const idle = await client.newSession(agent.id);
    await client.ask(agent.id, idle.id, "hello");
    await client.daemon.close();
    await stopRunner(agent.id);
    client = await boot(home);

    const events = await client.waitForEvents(agent.id, (all) =>
      told(all.filter((stored) => stored.sessionId === session.id)).length === 2,
    );
    expect(told(events.filter((stored) => stored.sessionId === session.id))).toEqual([
      "background 60000",
      carryOnWaitingMessage("unexpected"),
    ]);
    expect(told(events.filter((stored) => stored.sessionId === idle.id))).toEqual(["hello"]);
  });

  it("starts such an agent without writing to it when its harness cannot pick a conversation up again", async () => {
    const agent = await client.createAgent();
    const setup = await client.newSession(agent.id);
    await client.ask(agent.id, setup.id, "write .fake/no-resume yes");
    await client.call("POST", `/api/agents/${agent.id}/restart`);
    const session = await client.newSession(agent.id);
    await dieWhileAway(agent.id, session.id);

    await client.waitForAgent(agent.id, (view) => view.state === "running");
    await sleep(300);
    const after = await client.agent(agent.id);
    expect(after.activity).toBe("idle");
    const inSession = (await client.events(agent.id)).filter((stored) => stored.sessionId === session.id);
    expect(inSession.at(-1)?.event).toEqual({ type: "turn.end", reason: "error" });
    expect(told(inSession)).toEqual(["stream 200 50"]);
  });

  it("starts an agent that was doing nothing when it went down, without writing to it", async () => {
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    await client.ask(agent.id, session.id, "hello");
    await client.daemon.close();
    await stopRunner(agent.id);
    client = await boot(home);

    await client.waitForAgent(agent.id, (view) => view.state === "running");
    await sleep(300);
    expect(told(await client.events(agent.id))).toEqual(["hello"]);
  });

  it("does not carry on a reply the person had asked to stop just before everything went down", async () => {
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    await dieWhileAway(agent.id, session.id, (store) =>
      store.noteInterrupted(agent.id, session.id, "person", null),
    );

    // Nobody stopped the agent itself, so it is back; the reply stays stopped.
    await client.waitForAgent(agent.id, (view) => view.state === "running");
    await sleep(300);
    expect((await client.agent(agent.id)).activity).toBe("idle");
    expect(told(await client.events(agent.id))).toEqual(["stream 200 50"]);
  });

  it("finishes a restart that Catervas had begun when it went down", async () => {
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    // Catervas had noted the task, stopped the agent to restart it, and went down before starting it.
    await dieWhileAway(agent.id, session.id, (store) => {
      store.noteInterrupted(agent.id, session.id, "catervas", "carry on, as noted before going down");
      store.setStoppedBy(agent.id, "catervas");
      store.setState(agent.id, "stopped");
    });

    const events = await client.waitForEvents(agent.id, (all) => turnsEnded(all) === 2);
    expect((await client.agent(agent.id)).state).toBe("running");
    expect(told(events)).toEqual(["stream 200 50", "carry on, as noted before going down"]);
  });

  it("leaves an agent stopped when the person was stopping it as everything went down", async () => {
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    await dieWhileAway(agent.id, session.id, (store) => {
      store.setStoppedBy(agent.id, "person");
      store.setState(agent.id, "stopping");
    });
    await sleep(500);

    expect((await client.agent(agent.id)).state).toBe("stopped");
    expect(told(await client.events(agent.id))).toEqual(["stream 200 50"]);
  });

  it("leaves an agent stopped that the person stopped in the middle of a task", async () => {
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    await client.prompt(agent.id, session.id, "stream 200 50");
    await client.waitForEvents(agent.id, (all) => reply(all).includes("chunk 2 "));
    await client.call("POST", `/api/agents/${agent.id}/stop`);

    await client.daemon.close();
    client = await boot(home);
    await sleep(500);

    expect((await client.agent(agent.id)).state).toBe("stopped");
    expect(told(await client.events(agent.id))).toEqual(["stream 200 50"]);
  });
});

describe("restarting an agent", () => {
  it("carries on the task it was in the middle of, in the same conversation", async () => {
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    await client.prompt(agent.id, session.id, "stream 200 30");
    await client.waitForEvents(agent.id, (all) => reply(all).includes("chunk 2 "));

    await client.call("POST", `/api/agents/${agent.id}/restart`);

    const events = await client.waitForEvents(agent.id, (all) => turnsEnded(all) === 2);
    expect(told(events)).toEqual(["stream 200 30", carryOnAfterStopMessage(true)]);
    expect(events.filter((stored) => stored.event.type === "turn.end").map((stored) => stored.event)).toEqual([
      { type: "turn.end", reason: "cancelled" },
      { type: "turn.end", reason: "done" },
    ]);
    expect(events.some((stored) => stored.event.type === "error")).toBe(false);
  });

  it("carries on a conversation whose reply had ended but that waited on a command left running or a wake-up", async () => {
    const agent = await client.createAgent();
    const command = await client.newSession(agent.id);
    expect(await client.ask(agent.id, command.id, "background 60000")).toMatch(/^started /);
    const wakeup = await client.newSession(agent.id);
    expect(await client.ask(agent.id, wakeup.id, "wakeup 60000")).toBe("wake-up set");
    const replying = await client.newSession(agent.id);
    await client.prompt(agent.id, replying.id, "stream 200 30");
    await client.waitForEvents(agent.id, (all) => reply(all).includes("chunk 2 "));

    await client.call("POST", `/api/agents/${agent.id}/restart`);

    const events = await client.waitForEvents(agent.id, (all) =>
      [command.id, wakeup.id, replying.id].every((id) => told(all.filter((stored) => stored.sessionId === id)).length === 2),
    );
    const of = (id: string) => told(events.filter((stored) => stored.sessionId === id));
    expect(of(command.id)).toEqual(["background 60000", carryOnWaitingMessage("asked")]);
    expect(of(wakeup.id)).toEqual(["wakeup 60000", carryOnWaitingMessage("asked")]);
    expect(of(replying.id)).toEqual(["stream 200 30", carryOnAfterStopMessage(true)]);
  });

  it("does not carry on a conversation whose command the person stopped before the restart", async () => {
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    await client.ask(agent.id, session.id, "background 60000");
    await client.call("POST", `/api/agents/${agent.id}/sessions/${session.id}/cancel`);
    await client.waitForAgent(agent.id, (view) => !view.waitingForResult);

    await client.call("POST", `/api/agents/${agent.id}/restart`);
    await sleep(300);

    expect(told(await client.events(agent.id))).toEqual(["background 60000"]);
  });

  it("does not carry on a reply the person stopped before the restart", async () => {
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    await client.prompt(agent.id, session.id, "stream 200 30");
    await client.waitForEvents(agent.id, (all) => reply(all).includes("chunk 2 "));
    await client.call("POST", `/api/agents/${agent.id}/sessions/${session.id}/cancel`);
    await client.waitForEvents(agent.id, (all) => turnsEnded(all) === 1);

    await client.call("POST", `/api/agents/${agent.id}/restart`);
    await sleep(300);

    expect(told(await client.events(agent.id))).toEqual(["stream 200 30"]);
  });

  it("writes nothing to an agent that was doing nothing", async () => {
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    await client.ask(agent.id, session.id, "hello");

    await client.call("POST", `/api/agents/${agent.id}/restart`);
    await sleep(300);

    expect(told(await client.events(agent.id))).toEqual(["hello"]);
  });
});

describe("the live stream", () => {
  it("replays what was missed, then delivers new events as they happen", async () => {
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    await client.ask(agent.id, session.id, "first");

    const received: { type: string; seq?: number }[] = [];
    const socket = new WebSocket(`ws://127.0.0.1:${client.daemon.port}/api/stream`, {
      headers: { authorization: `Bearer ${client.daemon.token}` },
    });
    socket.on("message", (data) => received.push(JSON.parse(data.toString())));
    await new Promise((resolve) => socket.once("open", resolve));
    socket.send(JSON.stringify({ type: "subscribe", agentId: agent.id, after: 2 }));

    await client.ask(agent.id, session.id, "second");
    await sleep(100);
    socket.close();

    const seqs = received.filter((message) => message.type === "event").map((m) => m.seq);
    // Eleven events in all: the harness's list of commands when the conversation
    // opened, then five for each message.
    expect(seqs).toEqual([3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(received.some((message) => message.type === "agent")).toBe(true);
  });
});
