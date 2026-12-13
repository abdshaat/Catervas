import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ModelCenterView, StoredEvent } from "@catervas/core";
import type { AgentView, GroupView } from "../src/index.js";
import { Client, boot, tempHome } from "./helpers.js";

let home: string;
let client: Client;
const ensureHelper = async (catervasHome: string) => path.join(catervasHome, "bridges", "stand-in", "program");

const ask = async (agentId: string, text: string) => client.ask(agentId, (await client.newSession(agentId)).id, text);
const center = (groupId: string) => client.call<ModelCenterView>("GET", `/api/groups/${groupId}/model-center`);
const addKey = (groupId: string, key: string, kind?: string, label?: string) =>
  client.call<ModelCenterView>("POST", `/api/groups/${groupId}/model-center/keys`, { key, ...(kind && { kind }), ...(label && { label }) });
const newGroup = (name: string) => client.call<GroupView>("POST", "/api/groups", { name: `${name} ${Date.now()}` });

beforeAll(async () => {
  home = tempHome();
  client = await boot(home, undefined, { ensureHelper });
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("the Model center of a workspace", () => {
  it("keeps any number of keys of each kind, in one order of any length, and shows only their ends", async () => {
    const group = await newGroup("Keys");
    await addKey(group.id, "sk-ant-api03-first-anthropic-AAAA");
    await addKey(group.id, "sk-ant-usr-1-second-anthropic-BBBB");
    await addKey(group.id, "sk-proj-openai-one-CCCC");
    await addKey(group.id, "sk-proj-openai-two-DDDD");
    await addKey(group.id, "AIzaSyGoogleKey-EEEE");
    await addKey(group.id, "xai-grok-key-FFFF");
    await addKey(group.id, "sk-ant-oat01-claude-one-GGGG");
    const view = await addKey(group.id, "sk-ant-oat01-claude-two-HHHH");
    expect(view.sources.map((source) => [source.kind, source.end])).toEqual([
      ["anthropic", "AAAA"],
      ["anthropic", "BBBB"],
      ["openai", "CCCC"],
      ["openai", "DDDD"],
      ["google", "EEEE"],
      ["xai", "FFFF"],
      ["claude", "GGGG"],
      ["claude", "HHHH"],
    ]);
    // Each new key joins the end of the order: one main and seven fallbacks.
    expect(view.order).toEqual(view.sources.map((source) => source.id));
    expect(view.atLimit).toBe("fallback");
    const text = JSON.stringify(await center(group.id));
    expect(text).not.toContain("first-anthropic");
    expect(fs.readFileSync(path.join(home, "catervas.db")).toString("latin1")).not.toContain("first-anthropic");
  });

  it("refuses a key whose start belongs to another kind, or to none, instead of sending it elsewhere", async () => {
    const group = await newGroup("Refusals");
    // An OpenRouter key is a kind of its own since 12 December 2026, and never taken for an OpenAI key.
    expect((await addKey(group.id, "sk-or-v1-openrouter-key")).sources.map((source) => source.kind)).toEqual(["openrouter"]);
    await expect(addKey(group.id, "sk-or-v1-other-openrouter-key", "openai")).rejects.toMatchObject({ status: 400, message: expect.stringContaining("OpenRouter") });
    await expect(addKey(group.id, "hello-not-a-key-at-all")).rejects.toMatchObject({ status: 400 });
    await expect(addKey(group.id, "sk-ant-api03-anthropic", "openai")).rejects.toMatchObject({ status: 400, message: expect.stringContaining("Anthropic") });
    await addKey(group.id, "xai-the-same-key-twice");
    await expect(addKey(group.id, "xai-the-same-key-twice")).rejects.toMatchObject({ status: 409 });
    expect((await center(group.id)).sources).toHaveLength(2);
  });

  it("changes the order, takes a key out of it, renames and removes", async () => {
    const group = await newGroup("Order");
    await addKey(group.id, "sk-ant-api03-order-one-1111", undefined, "Team key");
    await addKey(group.id, "sk-proj-order-two-2222");
    const view = await addKey(group.id, "AIza-order-three-3333");
    const [a, b, c] = view.order;
    let next = await client.call<ModelCenterView>("PUT", `/api/groups/${group.id}/model-center/order`, { order: [c, a] });
    expect(next.order).toEqual([c, a]);
    next = await client.call<ModelCenterView>("PATCH", `/api/groups/${group.id}/model-center/sources/${b}`, { label: "Spare" });
    expect(next.sources.find((source) => source.id === b)?.label).toBe("Spare");
    expect(next.sources.find((source) => source.id === a)?.label).toBe("Team key");
    next = await client.call<ModelCenterView>("DELETE", `/api/groups/${group.id}/model-center/sources/${c}`);
    expect(next.order).toEqual([a]);
    await expect(client.call("PUT", `/api/groups/${group.id}/model-center/order`, { order: [a, a] })).rejects.toMatchObject({ status: 400 });
    next = await client.call<ModelCenterView>("PUT", `/api/groups/${group.id}/model-center/at-limit`, { atLimit: "stop" });
    expect(next.atLimit).toBe("stop");
  });

  it("starts an agent with no key of its own on number 1 of the order, through its kind's own variable", async () => {
    const group = await newGroup("Start");
    await addKey(group.id, "sk-proj-start-openai-OPEN");
    await addKey(group.id, "sk-ant-api03-start-anthropic-ANTH");
    const agent = await client.createAgent({ groupId: group.id });
    expect(await ask(agent.id, "env FAKE_OPENAI_KEY")).toBe("sk-proj-start-openai-OPEN");
    expect(await ask(agent.id, "env FAKE_SERVICE")).toBe("openai");
    expect(await ask(agent.id, "env FAKE_API_KEY")).toBe("(unset)");
    expect((await center(group.id)).agents).toEqual([{ id: agent.id, name: agent.name, sourceId: (await center(group.id)).order[0], why: null }]);
  });

  it("leaves an agent with a key of its own on that key", async () => {
    const group = await newGroup("Own key");
    await addKey(group.id, "sk-proj-own-openai-OWNK");
    const agent = await client.createAgent({ groupId: group.id, start: false });
    await client.call("PUT", `/api/agents/${agent.id}/harness/key`, { key: "its-own-key" });
    await client.call("POST", `/api/agents/${agent.id}/start`);
    expect(await ask(agent.id, "env FAKE_API_KEY")).toBe("its-own-key");
    expect(await ask(agent.id, "env FAKE_OPENAI_KEY")).toBe("(unset)");
  });

  it("moves to the next in the order at a limit, and sends the message again in the same conversation", async () => {
    const group = await newGroup("Fallback");
    await addKey(group.id, "sk-ant-api03-limited-anthropic-LIMT", undefined, "Main key");
    await addKey(group.id, "xai-fallback-key-NEXT", undefined, "Fallback key");
    const agent = await client.createAgent({ groupId: group.id });
    const session = await client.newSession(agent.id);
    const before = (await client.events(agent.id)).length;
    await client.prompt(agent.id, session.id, "limited-if FAKE_ANTHROPIC_KEY");
    // The first reply is refused for its limit; the agent starts again on the xAI key and answers the same message.
    const events = await client.waitForEvents(agent.id, (all) => all.slice(before).filter((each: StoredEvent) => each.sessionId === session.id && each.event.type === "turn.end").length >= 2, 30_000);
    const said = events
      .slice(before)
      .filter((each: StoredEvent) => each.sessionId === session.id && each.event.type === "message.delta" && each.event.role === "assistant")
      .map((each: StoredEvent) => (each.event.type === "message.delta" ? each.event.text : ""))
      .join("");
    expect(said).toContain("Main key reached its limit");
    expect(said).toContain("Fallback key");
    expect(await ask(agent.id, "env FAKE_SERVICE")).toBe("xai");
    const view = await center(group.id);
    const main = view.sources.find((source) => source.label === "Main key")!;
    expect(main.limitedUntil).toBeGreaterThan(Date.now());
    expect(main.lastProblem).toContain("Rate limit");
    // "Try now" puts it back, and the next start uses it again.
    await client.call("PATCH", `/api/groups/${group.id}/model-center/sources/${main.id}`, { tryAgain: true });
    await client.call<AgentView>("POST", `/api/agents/${agent.id}/restart`);
    expect(await ask(agent.id, "env FAKE_SERVICE")).toBe("anthropic");
  });

  it("stops at a limit when the workspace says so, and says why in the conversation", async () => {
    const group = await newGroup("Stop");
    await addKey(group.id, "sk-ant-api03-stop-anthropic-STOP", undefined, "Only key");
    await addKey(group.id, "xai-never-used-key-XXXX");
    await client.call("PUT", `/api/groups/${group.id}/model-center/at-limit`, { atLimit: "stop" });
    const agent = await client.createAgent({ groupId: group.id });
    const said = await ask(agent.id, "limited-if FAKE_ANTHROPIC_KEY");
    expect(said).toContain("set to stop");
    expect(await ask(agent.id, "env FAKE_SERVICE")).toBe("anthropic");
  });

  it("is forgotten with its workspace", async () => {
    const group = await newGroup("Gone");
    await addKey(group.id, "xai-forgotten-with-workspace");
    await client.call("DELETE", `/api/groups/${group.id}`);
    await expect(center(group.id)).rejects.toMatchObject({ status: 404 });
  });
});
