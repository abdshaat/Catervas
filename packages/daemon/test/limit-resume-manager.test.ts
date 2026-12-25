import fs from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { withoutWorkspaceNote } from "@catervas/core";
import { CONTINUE_AFTER_LIMIT_TEXT } from "../src/limit-resumes.js";
import type { GroupView } from "../src/index.js";
import { boot, Client, tempHome } from "./helpers.js";

let home: string;
let client: Client;
beforeAll(async () => { home = tempHome(); client = await boot(home); });
afterAll(async () => { await client.destroyAll(); await client.daemon.close(); fs.rmSync(home, { recursive: true, force: true }); });

const original = "limited-if FAKE_ANTHROPIC_KEY";
async function thread(name: string) {
  const { id: groupId } = await client.call<GroupView>("POST", "/api/groups", { name });
  // Each agent has a Model center of its own (owner, 20 December 2026): its keys go in before its first start.
  const { id: agentId } = await client.createAgent({ groupId, start: false });
  const main = client.daemon.manager.modelCenter.addKey(agentId, { key: `sk-ant-api03-${name}-main` });
  await client.call("POST", `/api/agents/${agentId}/start`);
  const { id: sessionId } = await client.newSession(agentId);
  const refuse = () => client.ask(agentId, sessionId, original);
  const sent = async () => (await client.events(agentId)).flatMap(({ sessionId: id, event }) =>
    id === sessionId && event.type === "message.delta" && event.role === "user" ? [withoutWorkspaceNote(event.text).body] : []);
  return { agentId, sessionId, groupId, main, refuse, sent };
}

it("waits for the refused source in stop mode, then continues once in the same thread after daemon restart", async () => {
  const t = await thread("Stop");
  let manager = client.daemon.manager;
  manager.modelCenter.setAtLimit(t.agentId, "stop");
  manager.modelCenter.addKey(t.agentId, { key: "xai-unused-in-stop" });
  expect(await t.refuse()).toContain("will continue this thread");
  await manager.tickLimitResumes();
  expect(await t.sent()).toEqual([original]);
  await client.daemon.close();
  client = await boot(home);
  manager = client.daemon.manager;
  manager.modelCenter.clearLimit(t.agentId, t.main.id);
  await Promise.all([manager.tickLimitResumes(), manager.tickLimitResumes()]);
  await client.waitForEvents(t.agentId, events => events.filter(e => e.sessionId === t.sessionId && e.event.type === "turn.end").length === 2);
  expect(await t.sent()).toEqual([original, CONTINUE_AFTER_LIMIT_TEXT]);
  expect(await client.events(t.agentId)).toContainEqual(expect.objectContaining({
    sessionId: t.sessionId, event: expect.objectContaining({ role: "user", automatic: "limitReset" }),
  }));
  expect(manager.limitResumes.pending()).toEqual([]);
  expect(manager.modelCenterView(t.agentId).agent.sourceId).toBe(t.main.id);
});

it("can use another compatible key once it becomes available in fallback mode", async () => {
  const t = await thread("Fallback");
  const manager = client.daemon.manager;
  await t.refuse();
  const fallback = manager.modelCenter.addKey(t.agentId, { key: "xai-ready-after-the-refusal" });
  await manager.tickLimitResumes();
  await client.waitForEvents(t.agentId, events => events.filter(e => e.sessionId === t.sessionId && e.event.type === "turn.end").length === 2);
  expect(await t.sent()).toEqual([original, CONTINUE_AFTER_LIMIT_TEXT]);
  expect(manager.modelCenterView(t.agentId).agent.sourceId).toBe(fallback.id);
});

it("forgets a wait when the person writes, and starts no agent that the person stopped", async () => {
  const t = await thread("Cancel");
  const manager = client.daemon.manager;
  await t.refuse();
  expect(manager.limitResumes.pending()).toHaveLength(1);
  await client.ask(t.agentId, t.sessionId, "New instructions");
  expect(manager.limitResumes.pending()).toEqual([]);
  await t.refuse();
  expect(manager.limitResumes.pending()).toHaveLength(1);
  await manager.stop(t.agentId);
  manager.modelCenter.clearLimit(t.agentId, t.main.id);
  await manager.tickLimitResumes();
  expect(manager.get(t.agentId).state).toBe("stopped");
  expect(await t.sent()).toEqual([original, "New instructions", original]);
});


it("does not revive a wait if a person disables continuation then enables it before the next check", async () => {
  const t = await thread("Switch");
  const manager = client.daemon.manager;
  await t.refuse();
  const route = `/api/agents/${t.agentId}/model-center/continue-after-limit`;
  await client.call("PUT", route, { continueAfterLimit: false });
  await client.call("PUT", route, { continueAfterLimit: true });
  manager.modelCenter.clearLimit(t.agentId, t.main.id);
  await manager.tickLimitResumes();
  expect(await t.sent()).toEqual([original]);
});

it("cancels pending resumes across the workspace without changing an agent preference", async () => {
  const t = await thread("WorkspaceSwitch");
  await t.refuse();
  const manager = client.daemon.manager;
  expect(manager.limitResumes.pending()).toContainEqual(expect.objectContaining({ sessionId: t.sessionId }));
  await client.call("PATCH", `/api/groups/${t.groupId}`, { resumeAfterReset: false });
  expect(manager.limitResumes.pending().some(wait => wait.sessionId === t.sessionId)).toBe(false);
  expect(manager.modelCenter.read(t.agentId).continueAfterLimit).toBe(true);
  await client.call("PATCH", `/api/groups/${t.groupId}`, { resumeAfterReset: true });
  manager.modelCenter.clearLimit(t.agentId, t.main.id);
  await manager.tickLimitResumes();
  expect(await t.sent()).toEqual([original]);
});
