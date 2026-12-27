import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { HttpFetch, ModelCenterView } from "@catervas/core";
import type { GroupView } from "../src/index.js";
import { Client, boot, tempHome } from "./helpers.js";

// The Model center's connection test against a fixture maker, and the refusal of
// an agent's own model credentials through direct requests.
const GOOD = "sk-ant-api03-fixture-good-key-0000AAAA";
// A second good key, which only the isolation test holds, so that no earlier test's agent holds it too.
const SHARED = "sk-ant-api03-fixture-shared-key-3333DDDD";
const sent: string[] = [];
// Keys that the maker takes now and refuses later, as when a person revokes one.
const revocable = new Set<string>();
const fixture: HttpFetch = async (url, init) => {
  const key = init.headers["x-api-key"] ?? "";
  sent.push(`${url} ${key}`);
  const reply = (status: number, json: unknown) => ({ status, text: async () => JSON.stringify(json) });
  if (key !== GOOD && key !== SHARED && !revocable.has(key)) return reply(401, { error: `bad key ${key}` });
  if (url.endsWith("/v1/messages")) return reply(200, { content: [{ type: "tool_use", name: "record_word", input: { word: "catervas" } }] });
  return reply(200, { data: [] });
};

let home: string;
let client: Client;
beforeAll(async () => {
  home = tempHome();
  client = await boot(home, undefined, { modelHttp: fixture });
});
afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

const group = (name: string) => client.call<GroupView>("POST", "/api/groups", { name: `${name} ${Date.now()}` });
// Each agent has a Model center of its own (owner, 20 December 2026).
const agentIn = async (name: string) => client.createAgent({ groupId: (await group(name)).id, start: false });
const add = (agentId: string, key: string) => client.call<ModelCenterView>("POST", `/api/agents/${agentId}/model-center/keys`, { key });

describe("the Model center's connection test", () => {
  it("shows a good key as signed in and able to call a tool, and keeps the result with the source", async () => {
    const agent = await agentIn("Good");
    const source = (await add(agent.id, GOOD)).sources[0]!;
    const view = await client.call<ModelCenterView>("POST", `/api/agents/${agent.id}/model-center/sources/${source.id}/test`);
    const capability = view.sources[0]!.capability!;
    expect([capability.results.authentication.status, capability.results.toolUse.status]).toEqual(["passed", "passed"]);
    expect(capability.usable).toBe(true);
    expect(JSON.stringify(view)).not.toContain(GOOD);
  });

  it("shows a bad key as refused, with the key nowhere in the answer", async () => {
    const agent = await agentIn("Bad");
    const bad = "sk-ant-api03-fixture-bad-key-1111BBBB";
    revocable.add(bad);
    const source = (await add(agent.id, bad)).sources[0]!;
    revocable.delete(bad);
    const view = await client.call<ModelCenterView>("POST", `/api/agents/${agent.id}/model-center/sources/${source.id}/test`);
    expect(view.sources[0]!.capability!.results.authentication.status).toBe("failed");
    expect(view.sources[0]!.capability!.usable).toBe(false);
    expect(JSON.stringify(view)).not.toContain(bad);
  });

  it("will not test another agent's source, and says nothing of whether it exists", async () => {
    const a = await agentIn("A");
    const b = await agentIn("B");
    revocable.add("sk-ant-api03-fixture-other-key-2222CCCC");
    const source = (await add(a.id, "sk-ant-api03-fixture-other-key-2222CCCC")).sources[0]!;
    await expect(client.call("POST", `/api/agents/${b.id}/model-center/sources/${source.id}/test`)).rejects.toMatchObject({ status: 404 });
  });

  it("flags a key that an agent of another workspace holds too, and not one that an agent of the same workspace holds", async () => {
    const shared = SHARED;
    const g = await group("Same workspace");
    const one = await client.createAgent({ groupId: g.id, start: false });
    const two = await client.createAgent({ groupId: g.id, start: false });
    const mine = (await add(one.id, shared)).sources[0]!;
    await add(two.id, shared);
    const test = async () => (await client.call<ModelCenterView>("POST", `/api/agents/${one.id}/model-center/sources/${mine.id}/test`)).sources[0]!.capability!;
    const alone = await test();
    expect(alone.results.isolation?.status).toBe("passed");
    expect(alone.workspaceId).toBe(g.id);
    const elsewhere = await agentIn("Other workspace");
    await add(elsewhere.id, shared);
    expect((await test()).results.isolation?.status).toBe("failed");
  });

  it("an agent override is refused through a direct request, on making an agent and on changing one", async () => {
    const g = await group("Override");
    await expect(client.call("POST", "/api/agents", { harness: { id: "fake" }, groupId: g.id, settings: { ANTHROPIC_API_KEY: "sk-ant-api03-own" } })).rejects.toMatchObject({ status: 400 });
    const agent = await client.createAgent({ name: `Plain ${Date.now()}`, harness: { id: "fake" }, groupId: g.id } as never);
    await expect(client.call("PATCH", `/api/agents/${agent.id}`, { settings: { env: { OPENAI_API_KEY: "sk-own" } } })).rejects.toMatchObject({ status: 400 });
    await expect(client.call("PATCH", `/api/agents/${agent.id}`, { harnessAccountId: "acct" })).rejects.toMatchObject({ status: 400 });
  });
});
