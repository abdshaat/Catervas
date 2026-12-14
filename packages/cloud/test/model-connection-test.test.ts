import { env, runInDurableObject } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { HttpFetch } from "@catervas/core";
import { STAND_IN_HEADER } from "../../daemon/src/sockets.js";

// The Model center's connection test in Catervas Cloud (card kcard_f6982c9a1b), and the refusal of an agent's own
// model credentials through a direct request.
const worker = (exports as unknown as { default: Fetcher }).default;
const GOOD = "sk-ant-api03-cloud-fixture-good-key-0000AAAA";

async function call(who: string, method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> {
  const response = await worker.fetch(`https://catervas.test${path}`, {
    method,
    headers: { [STAND_IN_HEADER]: who, ...(body !== undefined && { "content-type": "application/json" }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return { status: response.status, body: text === "" ? undefined : JSON.parse(text) };
}

const fixture: HttpFetch = async (url, init) => {
  const key = init.headers["x-api-key"] ?? "";
  const reply = (status: number, json: unknown) => ({ status, text: async () => JSON.stringify(json) });
  if (key !== GOOD) return reply(401, { error: `bad key ${key}` });
  if (url.endsWith("/v1/messages")) return reply(200, { content: [{ type: "tool_use", name: "record_word", input: { word: "catervas" } }] });
  return reply(200, { data: [] });
};

let made = 0;
async function workspace(): Promise<string> {
  return (await call("ada", "POST", "/api/groups", { name: `Check ${++made}` })).body.id as string;
}
const useFixture = (groupId: string) =>
  runInDurableObject(env.WORKSPACES.get(env.WORKSPACES.idFromName(groupId)), async (instance: unknown) => {
    (instance as { modelHttp: HttpFetch }).modelHttp = fixture;
  });

describe("the Model center's connection test in Cloud", () => {
  it("shows a good key as signed in and able to call a tool; the key is nowhere in the answer", async () => {
    const groupId = await workspace();
    await useFixture(groupId);
    const added = await call("ada", "POST", `/api/groups/${groupId}/model-center/keys`, { key: GOOD });
    const sourceId = added.body.sources[0].id as string;
    const tested = await call("ada", "POST", `/api/groups/${groupId}/model-center/sources/${sourceId}/test`);
    expect(tested.status).toBe(200);
    const capability = tested.body.sources[0].capability;
    expect([capability.results.authentication.status, capability.results.toolUse.status]).toEqual(["passed", "passed"]);
    expect(capability.usable).toBe(true);
    expect(JSON.stringify(tested.body)).not.toContain(GOOD);
  });

  it("shows a bad key as refused", async () => {
    const groupId = await workspace();
    await useFixture(groupId);
    const bad = "sk-ant-api03-cloud-fixture-bad-key-1111BBBB";
    const sourceId = (await call("ada", "POST", `/api/groups/${groupId}/model-center/keys`, { key: bad })).body.sources[0].id as string;
    const tested = await call("ada", "POST", `/api/groups/${groupId}/model-center/sources/${sourceId}/test`);
    expect(tested.body.sources[0].capability.results.authentication.status).toBe("failed");
    expect(JSON.stringify(tested.body)).not.toContain(bad);
  });

  it("will not test another workspace's source, and a person outside the workspace cannot try", async () => {
    const a = await workspace();
    const b = await workspace();
    await useFixture(a);
    const sourceId = (await call("ada", "POST", `/api/groups/${a}/model-center/keys`, { key: GOOD })).body.sources[0].id as string;
    expect((await call("ada", "POST", `/api/groups/${b}/model-center/sources/${sourceId}/test`)).status).toBe(404);
    expect((await call("bob", "POST", `/api/groups/${a}/model-center/sources/${sourceId}/test`)).status).toBeGreaterThanOrEqual(400);
  });

  it("an agent's own model credential is refused on making and on changing an agent", async () => {
    const groupId = await workspace();
    const refused = await call("ada", "POST", "/api/agents", { name: "Own", harness: { id: "goose" }, groupId, settings: { ANTHROPIC_API_KEY: "sk-ant-api03-own" } });
    expect(refused.status).toBe(400);
    const agent = await call("ada", "POST", "/api/agents", { name: "Plain", harness: { id: "goose" }, groupId });
    expect(agent.status).toBe(201);
    const changed = await call("ada", "PATCH", `/api/agents/${agent.body.id}`, { settings: { OPENAI_API_KEY: "sk-own" } });
    expect(changed.status).toBe(400);
    expect(JSON.stringify(changed.body)).not.toContain("sk-own");
  });
});
