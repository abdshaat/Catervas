import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { agentPaths, type StoredEvent } from "@catervas/core";
import type { AgentView } from "../src/index.js";
import { Client, boot, reply, tempHome } from "./helpers.js";

/**
 * Steering (owner, 5 December 2026): a person sends a message while the agent works, and the agent reads it at its
 * next pause and goes on, without stopping. The stand-in steers as claude-agent-acp and codex-acp do, or not at
 * all, with a file "no-steer".
 */

let home: string;
let client: Client;

beforeAll(async () => {
  home = tempHome();
  client = await boot(home);
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

/** An agent whose stand-in harness steers the way `kind` says, or the usual way. */
async function agentThatSteers(kind?: "no-steer"): Promise<AgentView> {
  const agent = await client.createAgent();
  if (kind) {
    const fake = path.join(agentPaths(agent.id, home).home, ".fake");
    fs.mkdirSync(fake, { recursive: true });
    fs.writeFileSync(path.join(fake, kind), "");
    await client.call("POST", `/api/agents/${agent.id}/restart`);
  }
  return client.waitForAgent(agent.id, (each) => each.state === "running");
}

function steer(agentId: string, sessionId: string, text: string): Promise<{ outcome: "steered" | "sent" }> {
  return client.call("POST", `/api/agents/${agentId}/sessions/${sessionId}/steer`, { text });
}

/** Start a reply of several slow steps, and wait until its first step has finished. */
async function startSteps(agentId: string, sessionId: string, steps = 5): Promise<number> {
  const before = (await client.events(agentId)).length;
  await client.prompt(agentId, sessionId, `steerable ${steps} 300`);
  await client.waitForEvents(agentId, (all) =>
    all.slice(before).some((stored) => stored.sessionId === sessionId && stored.event.type === "tool.update" && stored.event.status === "ok"),
  );
  return before;
}

async function untilTurnEnds(agentId: string, sessionId: string, before: number): Promise<StoredEvent[]> {
  const own = (all: StoredEvent[]) => all.slice(before).filter((stored) => stored.sessionId === sessionId);
  return own(await client.waitForEvents(agentId, (all) => own(all).some((stored) => stored.event.type === "turn.end")));
}

describe("a message sent into the agent's work", () => {
  it("reaches the turn that is going, which reads it and goes on without stopping", async () => {
    const agent = await agentThatSteers();
    expect(agent.canSteer).toBe(true);
    const session = await client.newSession(agent.id);
    const before = await startSteps(agent.id, session.id);

    expect(await steer(agent.id, session.id, "skip the rest")).toEqual({ ok: true, outcome: "steered" });
    const events = await untilTurnEnds(agent.id, session.id, before);

    // One turn from start to end: the message did not stop the work and start another.
    expect(events.filter((stored) => stored.event.type === "turn.start")).toHaveLength(1);
    expect(events.find((stored) => stored.event.type === "turn.end")?.event).toEqual({ type: "turn.end", reason: "done" });
    // The agent read it at a pause and acted on it, instead of doing all five steps.
    const said = reply(events);
    expect(said).toContain("steered: skip the rest");
    expect(said).not.toContain("done after 5 steps");
    // The history shows the message once, marked, after the work it arrived in the middle of.
    const users = events.filter((stored) => stored.event.type === "message.delta" && stored.event.role === "user");
    expect(users.map((stored) => stored.event)).toEqual([
      { type: "message.delta", role: "user", text: "steerable 5 300" },
      { type: "message.delta", role: "user", text: "skip the rest", steer: true },
    ]);
    const firstStep = events.findIndex((stored) => stored.event.type === "tool.update");
    expect(events.indexOf(users[1]!)).toBeGreaterThan(firstStep);
  });

  it("keeps the conversation busy until the steered work is over, so a waiting message still waits", async () => {
    const agent = await agentThatSteers();
    const session = await client.newSession(agent.id);
    const before = await startSteps(agent.id, session.id, 4);
    await steer(agent.id, session.id, "keep going");
    // An ordinary message in the meantime is refused, as it is in any turn that is going: the runner still counts the
    // conversation as busy. (The refusal reaches the caller as an error of Catervas's own, as it did before steering.)
    await expect(client.prompt(agent.id, session.id, "hello")).rejects.toBeDefined();
    expect((await client.agent(agent.id)).activity).toBe("busy");
    const events = await untilTurnEnds(agent.id, session.id, before);
    expect(reply(events)).toContain("steered: keep going");
    expect(reply(events)).toContain("done after 4 steps");
  });

  it("is sent as an ordinary message when nothing is going in the conversation", async () => {
    const agent = await agentThatSteers();
    const session = await client.newSession(agent.id);
    const before = (await client.events(agent.id)).length;
    expect(await steer(agent.id, session.id, "hello")).toEqual({ ok: true, outcome: "sent" });
    const events = await untilTurnEnds(agent.id, session.id, before);
    expect(reply(events)).toBe("echo: hello");
    expect(events.some((stored) => stored.event.type === "message.delta" && stored.event.steer === true)).toBe(false);
  });

  it("is refused for an agent program that cannot read one in the middle of its work, which finishes undisturbed", async () => {
    const agent = await agentThatSteers("no-steer");
    expect(agent.canSteer).toBe(false);
    const session = await client.newSession(agent.id);
    const before = await startSteps(agent.id, session.id, 3);
    await expect(steer(agent.id, session.id, "skip the rest")).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining("cannot read a message in the middle of its work"),
    });
    const events = await untilTurnEnds(agent.id, session.id, before);
    expect(reply(events)).toContain("done after 3 steps");
  });

  it("takes a file with it, which is saved in the agent's project folder", async () => {
    const agent = await agentThatSteers();
    const session = await client.newSession(agent.id);
    const upload = "0123456789abcdef01234567";
    const bytes = Buffer.from("day,hours\nMonday,9\n");
    await client.call("PUT", `/api/agents/${agent.id}/uploads/${upload}`, { name: "hours.csv", size: bytes.length, at: 0, data: bytes.toString("base64") });
    const before = await startSteps(agent.id, session.id);
    expect(await client.call("POST", `/api/agents/${agent.id}/sessions/${session.id}/steer`, { text: "use these hours", uploads: [upload] })).toEqual({ ok: true, outcome: "steered" });
    const events = await untilTurnEnds(agent.id, session.id, before);
    const sent = events.map((stored) => stored.event).find((event) => event.type === "message.delta" && event.role === "user" && event.steer === true) as { text: string };
    const saved = /hours\.csv \([^)]*\): (.+)/.exec(sent.text)?.[1] ?? "";
    expect(sent.text).toMatch(/^use these hours\n/);
    expect(fs.readFileSync(saved, "utf8")).toBe(bytes.toString());
    // It went with one message, so it cannot go with another.
    await expect(client.call("POST", `/api/agents/${agent.id}/sessions/${session.id}/prompt`, { text: "again", uploads: [upload] })).rejects.toMatchObject({ status: 400 });
  });

  it("refuses an empty message", async () => {
    const agent = await agentThatSteers();
    const session = await client.newSession(agent.id);
    await expect(steer(agent.id, session.id, "  ")).rejects.toMatchObject({ status: 400 });
  });
});
