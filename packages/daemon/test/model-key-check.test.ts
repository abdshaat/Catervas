import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { HttpFetch, ModelCenterView, ModelSource } from "@catervas/core";
import type { FirstUseView, GroupView } from "../src/index.js";
import { boot, Client, sleep, tempHome } from "./helpers.js";

/**
 * A person pastes a false key. Until 27 December 2026 Catervas took it without a check and showed "Ready", also after
 * the maker refused a reply, and the first step "Say hello" ticked although that reply failed.
 */
const sent: string[] = [];
// The stand-in maker answers by a word in the key.
const maker: HttpFetch = async (url, init) => {
  const key = init.headers["x-api-key"] ?? String(init.headers.authorization ?? "").replace("Bearer ", "");
  sent.push(`${init.method} ${url}`);
  const reply = (status: number, json: unknown = {}) => ({ status, text: async () => JSON.stringify(json) });
  if (key.includes("false")) return reply(401, { error: `bad key ${key}` });
  if (key.includes("forbidden")) return reply(403);
  if (key.includes("scoped")) return reply(403, { error: { message: "You have insufficient permissions for this operation. Missing scopes: api.model.read." } });
  if (key.includes("down")) return reply(503);
  if (key.includes("limited")) return reply(429);
  if (key.includes("offline")) throw new TypeError("fetch failed");
  if (key.includes("silent")) return new Promise(() => {});
  if (url.endsWith("/v1/messages")) return reply(200, { content: [{ type: "tool_use", name: "record_word", input: { word: "catervas" } }] });
  return reply(200, { data: [] });
};

let home: string;
let client: Client;
beforeAll(async () => {
  home = tempHome();
  client = await boot(home, undefined, { modelHttp: maker });
});
afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

let count = 0;
const agent = async () => {
  const { id: groupId } = await client.call<GroupView>("POST", "/api/groups", { name: `Keys ${++count}` });
  return (await client.createAgent({ groupId, start: false })).id;
};
const add = (agentId: string, key: string) => client.call<ModelCenterView>("POST", `/api/agents/${agentId}/model-center/keys`, { key });
const center = (agentId: string) => client.call<ModelCenterView>("GET", `/api/agents/${agentId}/model-center`);
const test = (agentId: string, sourceId: string) => client.call<ModelCenterView>("POST", `/api/agents/${agentId}/model-center/sources/${sourceId}/test`);
const stateOf = (source: ModelSource) => (source as ModelSource & { keyState?: string }).keyState;

describe("a pasted key is checked before it counts", () => {
  it.each([
    ["sk-ant-api03-false-0001", /Anthropic refused this key.*platform\.claude\.com/],
    ["sk-proj-false-openai-0002", /OpenAI refused this key.*platform\.openai\.com/],
    ["sk-or-forbidden-0003", /OpenRouter refused this key.*openrouter\.ai\/keys/],
  ])("does not save the refused key %s, and says what to do", async (key, words) => {
    const id = await agent();
    const failed = await add(id, key).catch((error: Error & { status?: number }) => error);
    expect(failed).toMatchObject({ status: 400, message: expect.stringMatching(words) });
    expect((failed as Error).message).not.toContain(key);
    expect((await center(id)).sources).toEqual([]);
  });

  it("asks only whether the key signs in, so that saving costs no model tokens", async () => {
    sent.length = 0;
    await add(await agent(), "sk-ant-api03-good-0004");
    await add(await agent(), "sk-or-good-0005");
    // OpenRouter lists its models to anybody, so only the address of the key itself tells whether it signs in.
    expect(sent).toEqual(["GET https://api.anthropic.com/v1/models", "GET https://openrouter.ai/api/v1/key"]);
  });

  it("saves a good key with no remark", async () => {
    const view = await add(await agent(), "sk-ant-api03-good-0006");
    expect(stateOf(view.sources[0]!)).toBeUndefined();
  });

  it.each(["sk-ant-api03-down-0007", "sk-ant-api03-limited-0008", "sk-ant-api03-offline-0009", "sk-proj-scoped-0010"])(
    "saves %s as not checked, and never as wrong",
    async (key) => {
      const view = await add(await agent(), key);
      expect(view.sources.map(stateOf)).toEqual(["unchecked"]);
    },
  );

  it("waits only a few seconds for a maker that does not answer", async () => {
    const id = await agent();
    const started = Date.now();
    const view = await add(id, "sk-ant-api03-silent-0011");
    expect(Date.now() - started).toBeLessThan(9_000);
    expect(view.sources.map(stateOf)).toEqual(["unchecked"]);
  }, 20_000);

  it("keeps a key with no test as before, and sends it nowhere", async () => {
    sent.length = 0;
    const view = await add(await agent(), "AQ.false-google-0012");
    expect(view.sources.map(stateOf)).toEqual([undefined]);
    expect(sent).toEqual([]);
  });

  it("does not call a key wrong when Test gets no answer", async () => {
    const id = await agent();
    const source = (await add(id, "sk-ant-api03-down-0013")).sources[0]!;
    const view = await test(id, source.id);
    expect(view.sources[0]!.capability).toBeUndefined();
    expect(stateOf(view.sources[0]!)).toBe("unchecked");
  });
});

describe("a reply that the maker refuses", () => {
  async function thread(key: string) {
    const agentId = await agent();
    await add(agentId, key);
    await client.call("POST", `/api/agents/${agentId}/start`);
    const { id: sessionId } = await client.newSession(agentId);
    const ended = async (turns: number) => {
      for (let n = 0; n < 250; n++) {
        if ((await client.events(agentId)).filter(({ event }) => event.type === "turn.end").length >= turns) return;
        await sleep(40);
      }
      throw new Error("The turn did not end.");
    };
    return { agentId, ask: async (text: string, turns: number) => (await client.ask(agentId, sessionId, text).catch(() => undefined), await ended(turns)) };
  }

  it("marks the key, so that the Model center does not call it ready, until a reply works", async () => {
    const t = await thread("sk-ant-api03-good-0014");
    await t.ask("refused 401 invalid x-api-key", 1);
    await sleep(200);
    expect((await center(t.agentId)).sources.map(stateOf)).toEqual(["refused"]);
    await t.ask("hello", 2);
    await sleep(200);
    expect((await center(t.agentId)).sources.map(stateOf)).toEqual([undefined]);
  });

  it("leaves the key alone after another fault", async () => {
    const t = await thread("sk-ant-api03-good-0015");
    await t.ask("refused 500 the service had a fault", 1);
    await sleep(200);
    expect((await center(t.agentId)).sources.map(stateOf)).toEqual([undefined]);
  });

  it("does not count as the first hello, and a reply that works does", async () => {
    await client.call("PUT", "/api/first-use", { use: "other", asked: true, hidden: false });
    const t = await thread("sk-ant-api03-good-0016");
    const replied = async () => (await client.call<FirstUseView>("GET", "/api/first-use")).replies[t.agentId];
    await t.ask("refused 401 invalid x-api-key", 1);
    await sleep(200);
    expect(await replied()).toBeUndefined();
    await t.ask("hello", 2);
    await sleep(200);
    expect(await replied()).toBeGreaterThan(0);
  });
});
