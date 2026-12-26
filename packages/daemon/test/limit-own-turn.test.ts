import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withoutWorkspaceNote } from "@catervas/core";
import { CONTINUE_AFTER_LIMIT_TEXT } from "../src/limit-resumes.js";
import type { GroupView } from "../src/index.js";
import { boot, Client, sleep, tempHome } from "./helpers.js";

/**
 * On 26 December 2026 a thread worked through a subagent in the background, after its reply had ended. The 5-hour
 * limit refused the subagent, and then the turn that Claude Code started by itself to read the subagent's result.
 * Catervas read a limit only while it waited for the answer to a message, so it noted nothing, and the thread stood
 * still after the reset until the person wrote "continue".
 */
let home: string;
let client: Client;
beforeAll(async () => { home = tempHome(); client = await boot(home); });
afterAll(async () => { await client.destroyAll(); await client.daemon.close(); fs.rmSync(home, { recursive: true, force: true }); });

const manager = () => client.daemon.manager;

async function thread(name: string) {
  const { id: groupId } = await client.call<GroupView>("POST", "/api/groups", { name });
  const { id: agentId } = await client.createAgent({ groupId, start: false });
  const main = manager().modelCenter.addKey(agentId, { key: `sk-ant-api03-${name}-main` });
  await client.call("POST", `/api/agents/${agentId}/start`);
  const { id: sessionId } = await client.newSession(agentId);
  const own = async () => (await client.events(agentId)).filter((stored) => stored.sessionId === sessionId);
  return {
    agentId,
    sessionId,
    main,
    own,
    ask: (text: string) => client.ask(agentId, sessionId, text),
    sent: async () => (await own()).flatMap(({ event }) => (event.type === "message.delta" && event.role === "user" ? [withoutWorkspaceNote(event.text).body] : [])),
    said: async () => (await own()).flatMap(({ event }) => (event.type === "message.delta" && event.role === "assistant" && event.parent === undefined ? [event.text] : [])).join(""),
    errors: async () => (await own()).flatMap(({ event }) => (event.type === "error" ? [event.message] : [])),
    waits: () => manager().limitResumes.pending().filter((wait) => wait.sessionId === sessionId).length,
  };
}

async function until(what: string, done: () => boolean | Promise<boolean>, ms = 10_000) {
  const deadline = Date.now() + ms;
  while (!(await done())) {
    if (Date.now() > deadline) throw new Error(`Timed out: ${what}`);
    await sleep(40);
  }
}

describe("a usage limit that refuses a turn the program started by itself", () => {
  it("says so, waits for the reset, and continues the thread once", async () => {
    const t = await thread("OwnTurn");
    expect(await t.ask("helper-limited 100")).toContain("started a helper");
    await until("the thread waits for the reset", () => t.waits() === 1);
    expect(await t.errors()).toEqual([expect.stringMatching(/^Usage limit reached/)]);
    expect(await t.said()).toContain("will continue this thread");
    expect(manager().modelCenter.read(t.agentId).sources[0]!.limitedUntil).toBeGreaterThan(Date.now() + 30 * 60_000);

    // Before the reset nothing is sent.
    await manager().tickLimitResumes();
    expect(await t.sent()).toEqual(["helper-limited 100"]);

    manager().modelCenter.clearLimit(t.agentId, t.main.id);
    await manager().tickLimitResumes();
    await until("the thread continues", async () => (await t.sent()).length === 2);
    await until("the continued reply ends", async () => (await t.own()).filter(({ event }) => event.type === "turn.end").length === 2);
    await manager().tickLimitResumes();
    expect(await t.sent()).toEqual(["helper-limited 100", CONTINUE_AFTER_LIMIT_TEXT]);
    expect(t.waits()).toBe(0);
  });

  it("continues on the next key at once, and does not send the answered message again", async () => {
    const t = await thread("OwnTurnFallback");
    const next = manager().modelCenter.addKey(t.agentId, { key: "sk-ant-api03-OwnTurnFallback-second" });
    await t.ask("helper-limited 100");
    await until("the thread continues on the next key", async () => (await t.sent()).length === 2, 20_000);
    await sleep(300);
    expect(await t.sent()).toEqual(["helper-limited 100", CONTINUE_AFTER_LIMIT_TEXT]);
    expect(manager().modelCenterView(t.agentId).agent.sourceId).toBe(next.id);
    expect(await t.said()).toContain("and continues this thread");
  });

  it("does nothing when the program says the same words and no limit refused it", async () => {
    const t = await thread("OwnTurnWords");
    await t.ask("helper-limited 50 allowed");
    await until("its own turn ends", async () => (await t.said()).includes("5-hour limit"));
    await sleep(300);
    expect(await t.errors()).toEqual([]);
    expect(t.waits()).toBe(0);
    expect(manager().modelCenter.read(t.agentId).sources[0]!.limitedUntil).toBeNull();
  });
});
