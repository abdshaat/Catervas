import { env, runInDurableObject } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { STAND_IN_HEADER } from "../../daemon/src/sockets.js";
import { CENTER_WORDS, restAfter } from "../src/model-center-cloud.js";
import { STAND_INS, TOKEN_WORDS, type ProxyProps } from "../src/proxy.js";
import type { WorkspaceObject } from "../src/workspace-object.js";
import { internet } from "./worker.js";

// The Model center in Catervas Cloud (card kcard_2acfb4c71f): several Anthropic keys and Claude tokens in an order of
// use, in place of the workspace's one model key. The tests' deployment takes Claude tokens.

type Answer = { status: number; body: any };
const worker = (exports as unknown as { default: Fetcher }).default;
const proxyFor = (props: ProxyProps) => (exports as unknown as { TestAgentProxy: (options: { props: ProxyProps }) => Fetcher }).TestAgentProxy({ props });

async function call(who: string, method: string, path: string, body?: unknown): Promise<Answer> {
  const response = await worker.fetch(`https://catervas.test${path}`, {
    method,
    headers: { [STAND_IN_HEADER]: who, ...(body !== undefined && { "content-type": "application/json" }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return { status: response.status, body: text === "" ? undefined : JSON.parse(text) };
}

const MAIN = "sk-ant-api03-the-main-key-made-up-for-the-model-center-tests-0001";
const SECOND = "sk-ant-api03-the-second-key-made-up-for-the-model-center-tests-0002";
const USER_KEY = "sk-ant-usr01-a-key-of-the-newer-form-made-up-for-the-tests-0003";
const TOKEN = "sk-ant-oat01-a-made-up-subscription-token-for-the-center-tests-04";

let made = 0;
async function workspace() {
  const groupId = (await call("ada", "POST", "/api/groups", { name: `Center ${++made}` })).body.id as string;
  const created = await call("ada", "POST", "/api/agents", { name: "Cy", harness: { id: "claude-code" }, groupId });
  expect(created.status).toBe(201);
  const stub = env.WORKSPACES.get(env.WORKSPACES.idFromName(groupId));
  return { groupId, agentId: created.body.id as string, stub, proxy: proxyFor({ agentId: created.body.id, groupId, to: "model" }) };
}

async function add(groupId: string, key: string, who = "ada"): Promise<Answer> {
  return call(who, "POST", `/api/groups/${groupId}/model-center/keys`, { key });
}

async function modelCall(proxy: Fetcher): Promise<{ status: number; text: string; headers: Headers }> {
  const answer = await proxy.fetch("https://api.anthropic.com/v1/messages", { method: "POST", headers: { "x-api-key": STAND_INS.model, "content-type": "application/json" }, body: JSON.stringify({ model: "model-small" }) });
  return { status: answer.status, text: await answer.text(), headers: answer.headers };
}

const limited = (seconds = "30") => Response.json({ type: "error", error: { type: "rate_limit_error", message: "Number of requests has exceeded your rate limit." } }, { status: 429, headers: { "retry-after": seconds } });
const keyOf = (sent: { headers: Record<string, string> }) => sent.headers["x-api-key"] ?? sent.headers.authorization;

beforeEach(() => {
  internet.sent.length = 0;
  internet.answer = () => new Response("ok");
});

describe("the Model center's keys", () => {
  it("keeps any number of keys in an order, shows only names and ends, and lets only an Owner change them", async () => {
    const { groupId } = await workspace();
    expect((await call("ada", "GET", `/api/groups/${groupId}/model-center`)).body).toMatchObject({ sources: [], order: [], atLimit: "fallback", kinds: ["anthropic", "claude"] });
    expect((await add(groupId, MAIN)).status).toBe(200);
    expect((await add(groupId, USER_KEY)).status).toBe(200);
    const view = (await add(groupId, TOKEN)).body;
    expect(view.sources.map((each: { kind: string; label: string; end: string }) => [each.kind, each.label, each.end])).toEqual([
      ["anthropic", "Anthropic key", "0001"],
      ["anthropic", "Anthropic key (2)", "0003"],
      ["claude", "Claude subscription", "s-04"],
    ]);
    expect(view.order).toHaveLength(3);
    for (const secret of [MAIN, USER_KEY, TOKEN]) expect(JSON.stringify(view)).not.toContain(secret);
    // The same key twice is refused, as is a key from a maker the cloud does not send calls to.
    expect((await add(groupId, MAIN)).status).toBe(409);
    const openai = await add(groupId, "sk-proj-a-made-up-openai-key-for-the-tests-000000");
    expect(openai).toMatchObject({ status: 400, body: { error: CENTER_WORDS.otherMaker } });
    // A Member sees the Model center but changes nothing.
    expect((await call("ada", "POST", `/api/groups/${groupId}/invitations`, { email: "bo@example.com", role: "member" })).status).toBe(201);
    await call("bo", "GET", "/api/me");
    expect((await call("bo", "GET", `/api/groups/${groupId}/model-center`)).status).toBe(200);
    expect((await add(groupId, SECOND, "bo")).status).toBe(403);
    const reversed = [...view.order].reverse();
    expect((await call("bo", "PUT", `/api/groups/${groupId}/model-center/order`, { order: reversed })).status).toBe(403);
    // An Owner orders, renames, stops at a limit and removes.
    expect((await call("ada", "PUT", `/api/groups/${groupId}/model-center/order`, { order: reversed })).body.order).toEqual(reversed);
    expect((await call("ada", "PUT", `/api/groups/${groupId}/model-center/order`, { order: [reversed[0], reversed[0]] })).status).toBe(400);
    const renamed = await call("ada", "PATCH", `/api/groups/${groupId}/model-center/sources/${reversed[0]}`, { label: "Team token" });
    expect(renamed.body.sources.find((each: { id: string }) => each.id === reversed[0]).label).toBe("Team token");
    expect((await call("ada", "PUT", `/api/groups/${groupId}/model-center/at-limit`, { atLimit: "stop" })).body.atLimit).toBe("stop");
    const left = (await call("ada", "DELETE", `/api/groups/${groupId}/model-center/sources/${reversed[0]}`)).body;
    expect(left.sources).toHaveLength(2);
    expect(left.order).toEqual(reversed.slice(1));
  });

  it("moves a key kept the old way in as the main key, so that agents keep their model", async () => {
    const { groupId, agentId, stub, proxy } = await workspace();
    // As it was kept before the Model center: one key sealed in the vault, and no Model center yet.
    await runInDurableObject(stub, async (_instance: WorkspaceObject, state) => {
      const vault = (_instance as unknown as { vault: { set(name: string, value: string, by: string): Promise<unknown> } }).vault;
      await vault.set("model-key", MAIN, "ada");
      state.storage.kv.put("catervas.model-key-kind", "api-key");
      state.storage.kv.delete("catervas.model-center");
    });
    const view = (await call("ada", "GET", `/api/groups/${groupId}/model-center`)).body;
    expect(view.sources).toMatchObject([{ kind: "anthropic", end: "0001" }]);
    expect(view.agents).toEqual([{ id: agentId, name: "Cy", sourceId: view.sources[0].id, why: null }]);
    expect((await modelCall(proxy)).status).toBe(200);
    expect(keyOf(internet.sent[0]!)).toBe(MAIN);
    await runInDurableObject(stub, async (instance: WorkspaceObject, state) => {
      expect(state.storage.kv.get("catervas.model-key-kind")).toBeUndefined();
      expect(await instance.modelKeyStatus()).toMatchObject({ saved: true, kind: "api-key" });
    });
  });

  it("makes a key saved through the old route the main key", async () => {
    const { groupId } = await workspace();
    await add(groupId, MAIN);
    expect((await call("ada", "PUT", `/api/groups/${groupId}/model-key`, { key: SECOND })).body).toMatchObject({ saved: true, kind: "api-key" });
    const view = (await call("ada", "GET", `/api/groups/${groupId}/model-center`)).body;
    expect(view.sources.find((each: { id: string }) => each.id === view.order[0]).end).toBe("0002");
  });
});

describe("the proxy with a Model center", () => {
  it("goes on to the next key at once when the main one reaches a limit, and lets the main one rest", async () => {
    const { groupId, proxy } = await workspace();
    await add(groupId, MAIN);
    await add(groupId, SECOND);
    internet.answer = (request) => (request.headers.get("x-api-key") === MAIN ? limited("30") : new Response("ok"));
    const answer = await modelCall(proxy);
    expect(answer).toMatchObject({ status: 200, text: "ok" });
    expect(internet.sent.map(keyOf)).toEqual([MAIN, SECOND]);
    const view = (await call("ada", "GET", `/api/groups/${groupId}/model-center`)).body;
    const main = view.sources.find((each: { id: string }) => each.id === view.order[0]);
    expect(main.limitedUntil).toBeGreaterThan(Date.now());
    expect(main.limitedUntil).toBeLessThanOrEqual(Date.now() + 31_000);
    expect(main.lastProblem).toBe("Number of requests has exceeded your rate limit.");
    expect(view.agents[0].sourceId).toBe(view.order[1]);
    // While the main key rests, calls go straight to the second.
    internet.sent.length = 0;
    expect((await modelCall(proxy)).status).toBe(200);
    expect(internet.sent.map(keyOf)).toEqual([SECOND]);
    // An Owner says to try it again, and the main key is used again.
    await call("ada", "PATCH", `/api/groups/${groupId}/model-center/sources/${view.order[0]}`, { tryAgain: true });
    internet.sent.length = 0;
    internet.answer = () => new Response("ok");
    await modelCall(proxy);
    expect(internet.sent.map(keyOf)).toEqual([MAIN]);
  });

  it("goes on to the next key when an API key runs out of credit", async () => {
    const { groupId, proxy } = await workspace();
    await add(groupId, MAIN);
    await add(groupId, SECOND);
    internet.answer = (request) =>
      request.headers.get("x-api-key") === MAIN
        ? Response.json({ type: "error", error: { type: "invalid_request_error", message: "Your credit balance is too low to access the Anthropic API." } }, { status: 400 })
        : new Response("ok");
    expect((await modelCall(proxy)).status).toBe(200);
    expect(internet.sent.map(keyOf)).toEqual([MAIN, SECOND]);
    // Another refusal of the same status is passed on, and no key rests for it.
    internet.answer = () => Response.json({ type: "error", error: { type: "invalid_request_error", message: "max_tokens is too large" } }, { status: 400 });
    const other = await modelCall(proxy);
    expect(other.status).toBe(400);
    expect(other.text).toContain("max_tokens is too large");
  });

  it("stops at the main key's limit when the workspace says to stop, and says so", async () => {
    const { groupId, proxy } = await workspace();
    await add(groupId, MAIN);
    await add(groupId, SECOND);
    await call("ada", "PUT", `/api/groups/${groupId}/model-center/at-limit`, { atLimit: "stop" });
    internet.answer = () => limited("60");
    const answer = await modelCall(proxy);
    expect(answer.status).toBe(429);
    expect(answer.headers.get("retry-after")).toBe("60");
    expect(JSON.parse(answer.text).error.message).toBe(CENTER_WORDS.stopped);
    expect(internet.sent.map(keyOf)).toEqual([MAIN]);
  });

  it("passes on the maker's own refusal when every key is at its limit", async () => {
    const { groupId, proxy } = await workspace();
    await add(groupId, MAIN);
    internet.answer = () => limited("45");
    const first = await modelCall(proxy);
    expect(first.status).toBe(429);
    expect(first.headers.get("retry-after")).toBe("45");
    expect(first.text).toContain("rate limit");
    // The next call is refused before it reaches the maker, while the key rests.
    internet.sent.length = 0;
    const next = await modelCall(proxy);
    expect(next.status).toBe(429);
    expect(JSON.parse(next.text).error.message).toBe(CENTER_WORDS.resting);
    expect(internet.sent).toHaveLength(0);
  });

  it("keeps an agent on the way in it started on, and moves it at its next start when only the other way is left", async () => {
    const { groupId, agentId, stub, proxy } = await workspace();
    await add(groupId, MAIN);
    await add(groupId, TOKEN);
    // The agent starts on the main key, an API key.
    await runInDurableObject(stub, async (instance: WorkspaceObject) => expect(await instance.modelKeyKindFor(agentId)).toBe("api-key"));
    internet.answer = (request) => (request.headers.get("x-api-key") === MAIN ? limited("30") : new Response("ok"));
    const answer = await modelCall(proxy);
    expect(answer.status).toBe(429);
    expect(JSON.parse(answer.text).error.message).toBe(CENTER_WORDS.restart);
    expect(internet.sent.map(keyOf)).toEqual([MAIN]);
    // At its next start it takes the token, and its calls carry the token.
    await runInDurableObject(stub, async (instance: WorkspaceObject) => expect(await instance.modelKeyKindFor(agentId)).toBe("subscription-token"));
    internet.sent.length = 0;
    expect((await modelCall(proxy)).status).toBe(200);
    expect(keyOf(internet.sent[0]!)).toBe(`Bearer ${TOKEN}`);
  });

  it("names a subscription that reached its usage limit in plain words when no key is left", async () => {
    const { groupId, proxy } = await workspace();
    await add(groupId, TOKEN);
    internet.answer = () => limited("60");
    const answer = await modelCall(proxy);
    expect(answer.status).toBe(429);
    expect(JSON.parse(answer.text).error.message).toBe(TOKEN_WORDS.limit);
  });

  it("rests a key for the time the maker gave, within a minimum and an hour", () => {
    expect(restAfter("60")).toBe(60_000);
    expect(restAfter("1")).toBe(30_000);
    expect(restAfter(null)).toBe(3_600_000);
    expect(restAfter("999999")).toBe(3_600_000);
    expect(restAfter("soon")).toBe(3_600_000);
  });
});
