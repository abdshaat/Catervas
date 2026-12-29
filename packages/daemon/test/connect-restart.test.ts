import fs from "node:fs";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { StoredEvent } from "@catervas/core";
import type { GroupView, SessionView } from "../src/index.js";
import { carryOnWaitingMessage } from "../src/manager.js";
import { Client, boot, reply, sleep, tempHome } from "./helpers.js";

/**
 * A change of what an agent's program starts with, such as the connectors of the
 * person's Claude account, reaches a running agent only when that program starts.
 * So Catervas restarts the agent by itself, once nothing goes on in it: a restart in the
 * middle of work also stops the programs that the agent started (F73 of the user test of
 * 29 December 2026).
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

/** Wait until the agent was started again, which closes the thread until its next message. */
async function untilClosed(agentId: string, sessionId: string): Promise<void> {
  const deadline = Date.now() + 15_000;
  while ((await sessions(agentId)).find((one) => one.id === sessionId)?.live !== false) {
    if (Date.now() > deadline) throw new Error("The agent was not restarted after its work ended.");
    await sleep(25);
  }
}

/** What Catervas does by itself for such a change: it is over when the agent runs again, or when the restart waits. */
const restartFor = (agentId: string, what: string) =>
  (client.daemon.manager as unknown as { restartToConnect(id: string, what: string[]): Promise<void> }).restartToConnect(agentId, [what]);

describe("a change that a running agent takes only when it starts", () => {
  it("waits until the task has ended, so that nothing is cut off, and then restarts the agent", async () => {
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    await client.prompt(agent.id, session.id, "stream 40 30");
    await client.waitForEvents(agent.id, (all) => reply(all).includes("chunk 2 "));

    await restartFor(agent.id, "Gmail");
    expect((await sessions(agent.id)).find((one) => one.id === session.id)?.live).toBe(true);
    await untilClosed(agent.id, session.id);

    const inSession = (await client.events(agent.id)).filter((stored) => stored.sessionId === session.id);
    expect(told(inSession)).toEqual(["stream 40 30"]);
    expect(reply(inSession)).toContain("chunk 40 ");
    expect(inSession.find((stored) => stored.event.type === "turn.end")?.event).toMatchObject({ type: "turn.end", reason: "done" });
    await client.waitForAgent(agent.id, (view) => view.state === "running");
    expect(await answers(agent.id)).toBe(true);
  });

  it("waits for a command left running, until the person restarts the agent, and then each thread is told", async () => {
    // On 29 December 2026 such a restart stopped four programs that an agent had started for its work.
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    expect(await client.ask(agent.id, session.id, "background 60000")).toMatch(/^started /);
    await restartFor(agent.id, "Gmail");
    await sleep(300);
    expect((await sessions(agent.id)).find((one) => one.id === session.id)?.live).toBe(true);

    await client.call("POST", `/api/agents/${agent.id}/restart`);
    const message = carryOnWaitingMessage("asked");
    await client.waitForEvents(agent.id, (all) => told(all.filter((stored) => stored.sessionId === session.id)).includes(message));
    // The change came with that restart, so no second one follows.
    expect((await client.agent(agent.id)).restartWaiting).toBeUndefined();
  });

  it("waits for the person's answer to a question that is open", async () => {
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    await client.prompt(agent.id, session.id, "tool");
    const asking = await client.waitForAgent(agent.id, (view) => view.activity === "awaiting-approval");

    await restartFor(agent.id, "Gmail");
    await sleep(300);
    expect((await client.agent(agent.id)).pendingPermissions).toHaveLength(1);
    await client.call("POST", `/api/agents/${agent.id}/permissions/${asking.pendingPermissions[0]!.id}`, { optionId: "allow" });
    await untilClosed(agent.id, session.id);
    expect(reply((await client.events(agent.id)).filter((stored) => stored.sessionId === session.id))).toBe("tool ran");
  });

  it("still restarts the agent when Catervas itself started again while it waited", async () => {
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    await client.prompt(agent.id, session.id, "stream 150 30");
    await client.waitForEvents(agent.id, (all) => reply(all).includes("chunk 2 "));
    (client.daemon.manager as unknown as { restartForAccount(id: string, what: string): void }).restartForAccount(agent.id, "Gmail");
    await sleep(2_500);
    expect((await client.agent(agent.id)).restartWaiting).toEqual({ itself: true });

    await client.daemon.close();
    client = await boot(home);
    await client.waitForAgent(agent.id, (view) => view.state === "running");
    expect((await client.agent(agent.id)).restartWaiting).toEqual({ itself: true });
    await untilClosed(agent.id, session.id);
    expect(reply((await client.events(agent.id)).filter((stored) => stored.sessionId === session.id))).toContain("chunk 150 ");
    await client.waitForAgent(agent.id, (view) => view.state === "running" && view.restartWaiting === undefined);
  }, 30_000);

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
