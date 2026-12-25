import fs from "node:fs";
import WebSocket from "ws";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { StoredEvent } from "@catervas/core";
import type { GroupView, SessionView } from "../src/index.js";
import { carryOnWaitingMessage } from "../src/manager.js";
import { Client, boot, reply, sleep, tempHome, turnsEnded } from "./helpers.js";

/**
 * A change of what an agent's program starts with, such as the connectors of the
 * person's Claude account, reaches a running agent only when that program starts.
 * So Catervas restarts the agent by itself, and a task it was in the middle of is
 * carried on in the same conversation.
 */

let home: string;
let client: Client;

beforeAll(async () => {
  home = tempHome();
  client = await boot(home);
});

afterEach(async () => {
  await client.destroyAll();
  for (const group of await client.call<GroupView[]>("GET", "/api/groups")) {
    await client.call("DELETE", `/api/groups/${group.id}`);
  }
});

afterAll(async () => {
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

const sessions = (agentId: string) => client.call<SessionView[]>("GET", `/api/agents/${agentId}/sessions`);

/** What the user wrote in the history, in order: what the agent was told. */
function told(events: StoredEvent[]): string[] {
  return events.flatMap((stored) =>
    stored.event.type === "message.delta" && stored.event.role === "user" ? [stored.event.text] : [],
  );
}

/** Whether the restarted agent takes a new conversation. */
async function answers(agentId: string): Promise<boolean> {
  const session = await client.newSession(agentId);
  return (await client.ask(agentId, session.id, "are you there")) === "echo: are you there";
}

/** What Catervas does by itself for such a change: it is over when the agent runs again, or when the restart waits. */
const restartFor = (agentId: string, what: string) =>
  (client.daemon.manager as unknown as { restartToConnect(id: string, what: string[]): Promise<void> }).restartToConnect(agentId, [what]);

describe("a change that a running agent takes only when it starts", () => {
  it("restarts the agent by itself, and the task it was doing carries on in the same conversation", async () => {
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    await client.prompt(agent.id, session.id, "stream 200 30");
    await client.waitForEvents(agent.id, (all) => reply(all).includes("chunk 2 "));

    // It is over once the agent is running again.
    await restartFor(agent.id, "Gmail");
    expect((await client.agent(agent.id)).state).toBe("running");

    // The interrupted turn ends quietly, and a second turn in the same
    // conversation tells the agent why and to carry on.
    const events = await client.waitForEvents(agent.id, (all) =>
      all.some((stored) => stored.sessionId === session.id && reply([stored]).includes("Carry on with it")),
    );
    const inSession = events.filter((stored) => stored.sessionId === session.id);
    expect(told(inSession)).toEqual([
      "stream 200 30",
      expect.stringContaining("so that a new connection (Gmail) could take effect"),
    ]);
    expect(inSession.find((stored) => stored.event.type === "turn.end")?.event).toEqual({
      type: "turn.end",
      reason: "cancelled",
    });
    expect(inSession.some((stored) => stored.event.type === "error")).toBe(false);
    // The conversation was picked up again in the restarted harness.
    expect((await sessions(agent.id)).find((one) => one.id === session.id)?.live).toBe(true);

    expect(await answers(agent.id)).toBe(true);
  });

  it("carries on every conversation that was waiting on a command left running, not only the one still replying", async () => {
    // As on 25 November: two conversations had ended their reply but waited on a command each had left running,
    // and a third was still replying. Only the third was carried on, and the other two stopped without a word.
    const agent = await client.createAgent();
    const first = await client.newSession(agent.id);
    expect(await client.ask(agent.id, first.id, "background 60000")).toMatch(/^started /);
    const second = await client.newSession(agent.id);
    expect(await client.ask(agent.id, second.id, "background 60000")).toMatch(/^started /);
    const idle = await client.newSession(agent.id);
    await client.ask(agent.id, idle.id, "hello");
    const replying = await client.newSession(agent.id);
    await client.prompt(agent.id, replying.id, "stream 200 30");
    await client.waitForEvents(agent.id, (all) => reply(all).includes("chunk 2 "));

    await restartFor(agent.id, "Gmail");

    const message = carryOnWaitingMessage("connect", ["Gmail"]);
    expect(message).toContain("so that a new connection (Gmail) could take effect");
    const events = await client.waitForEvents(agent.id, (all) =>
      [first.id, second.id, replying.id].every((id) => told(all.filter((stored) => stored.sessionId === id)).length === 2),
    );
    const of = (id: string) => told(events.filter((stored) => stored.sessionId === id));
    expect(of(first.id)).toEqual(["background 60000", message]);
    expect(of(second.id)).toEqual(["background 60000", message]);
    expect(of(replying.id)).toEqual(["stream 200 30", expect.stringContaining("Carry on with it")]);
    expect(of(idle.id)).toEqual(["hello"]);
  });

  it("carries on a task that was waiting for an approval, and leaves no approval waiting", async () => {
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    await client.prompt(agent.id, session.id, "tool");
    await client.waitForAgent(agent.id, (view) => view.activity === "awaiting-approval");

    const started = Date.now();
    await restartFor(agent.id, "Gmail");
    expect(Date.now() - started).toBeLessThan(5_000);

    const events = await client.waitForEvents(agent.id, (all) =>
      all.some((stored) => stored.sessionId === session.id && reply([stored]).includes("Carry on with it")),
    );
    const inSession = events.filter((stored) => stored.sessionId === session.id);
    expect(inSession.find((stored) => stored.event.type === "turn.end")?.event).toEqual({
      type: "turn.end",
      reason: "cancelled",
    });
    expect(inSession.some((stored) => stored.event.type === "error")).toBe(false);
    expect((await client.agent(agent.id)).pendingPermissions).toEqual([]);
  });

  it("restarts an agent that is doing nothing, without writing anything to it", async () => {
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    expect(await client.ask(agent.id, session.id, "hello")).toBe("echo: hello");

    await restartFor(agent.id, "Gmail");

    expect((await sessions(agent.id)).find((one) => one.id === session.id)?.live).toBe(false);
    expect(told(await client.events(agent.id))).toEqual(["hello"]);
    expect(await answers(agent.id)).toBe(true);
  });

  it("waits for the task to end when the harness could not pick the conversation up again", async () => {
    const agent = await client.createAgent();
    const setup = await client.newSession(agent.id);
    await client.ask(agent.id, setup.id, "write .fake/no-resume yes");
    await client.call("POST", `/api/agents/${agent.id}/restart`);

    const session = await client.newSession(agent.id);
    await client.prompt(agent.id, session.id, "stream 15 40");
    await client.waitForEvents(agent.id, (all) => reply(all).includes("chunk 2 "));
    await restartFor(agent.id, "Gmail");
    // Nothing was stopped: the task is still going.
    expect((await sessions(agent.id)).find((one) => one.id === session.id)?.live).toBe(true);

    const events = await client.waitForEvents(agent.id, (all) =>
      all.some((stored) => stored.sessionId === session.id && stored.event.type === "turn.end"),
    );
    const expected = Array.from({ length: 15 }, (_, index) => `chunk ${index + 1} `).join("");
    expect(reply(events.filter((stored) => stored.sessionId === session.id))).toBe(expected);

    // Then the agent is restarted.
    const deadline = Date.now() + 10_000;
    while ((await sessions(agent.id)).find((one) => one.id === session.id)?.live !== false) {
      if (Date.now() > deadline) throw new Error("The agent was not restarted after its task ended.");
      await sleep(25);
    }
    await client.waitForAgent(agent.id, (view) => view.state === "running");
    expect(await answers(agent.id)).toBe(true);
  });

  it("waits for a command left running to end when the harness could not pick the conversation up again", async () => {
    const agent = await client.createAgent();
    const setup = await client.newSession(agent.id);
    await client.ask(agent.id, setup.id, "write .fake/no-resume yes");
    await client.call("POST", `/api/agents/${agent.id}/restart`);

    const session = await client.newSession(agent.id);
    expect(await client.ask(agent.id, session.id, "background 800")).toMatch(/^started /);
    await restartFor(agent.id, "Gmail");
    // The reply has ended, but the command goes on, so nothing was stopped.
    expect((await sessions(agent.id)).find((one) => one.id === session.id)?.live).toBe(true);

    // The command ends and the harness takes the conversation up by itself; then the agent is restarted.
    const deadline = Date.now() + 10_000;
    while ((await sessions(agent.id)).find((one) => one.id === session.id)?.live !== false) {
      if (Date.now() > deadline) throw new Error("The agent was not restarted after its command ended.");
      await sleep(25);
    }
    expect(reply((await client.events(agent.id)).filter((stored) => stored.sessionId === session.id))).toMatch(/finished bg/);
    await client.waitForAgent(agent.id, (view) => view.state === "running");
    expect(await answers(agent.id)).toBe(true);
  });

});

describe("a connector chosen while the agent starts", () => {
  it("does not start the agent a second time when this start has the choice already, so that no message is cut off", async () => {
    const home = tempHome();
    const client = await boot(home);
    try {
      const agent = await client.createAgent({ start: false });
      const inside = client.daemon.manager as unknown as { restartToConnect(id: string, connectors: string[]): Promise<void>; store: { getAgent(id: string): { epoch: number } } };
      const starting = client.call("POST", `/api/agents/${agent.id}/start`);
      await vi.waitFor(async () => expect((await client.agent(agent.id)).state).toBe("starting"), { interval: 2 });
      await inside.restartToConnect(agent.id, ["Gmail"]);
      await starting;
      const { epoch } = inside.store.getAgent(agent.id);
      const session = await client.newSession(agent.id);
      expect(await client.ask(agent.id, session.id, "echo hello")).toContain("hello");
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(inside.store.getAgent(agent.id).epoch).toBe(epoch);
    } finally {
      await client.destroyAll();
      await client.daemon.close();
      fs.rmSync(home, { recursive: true, force: true });
    }
  });
});
