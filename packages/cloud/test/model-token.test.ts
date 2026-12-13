import { env, runInDurableObject } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { STAND_IN_HEADER } from "../../daemon/src/sockets.js";
import { modelHeaders, OAUTH_BETA, STAND_INS, TOKEN_WORDS, type ProxyProps } from "../src/proxy.js";
import { MODEL_KEY_WORDS, modelKeyFrom, modelKeyKind, TOKEN_NOT_TAKEN, type WorkspaceObject } from "../src/workspace-object.js";
import { StandInBox } from "./stand-in-box.js";
import { internet } from "./worker.js";

// A Claude subscription token as the workspace's model key: staging only, for the owner's own testing, by the
// owner's decision of 2026-11-21. The tests' deployment switches it on; the refusal where it is off is checked on
// the check the Worker makes before anything is kept.

type Answer = { status: number; body: any };
const worker = (exports as unknown as { default: Fetcher }).default;
const proxyFor = (props: ProxyProps) => (exports as unknown as { TestAgentProxy: (options: { props: ProxyProps }) => Fetcher }).TestAgentProxy({ props });
const boxOf = (agentId: string) => StandInBox.all.get(env.AGENTS.idFromName(agentId).toString())!;

async function call(who: string, method: string, path: string, body?: unknown): Promise<Answer> {
  const response = await worker.fetch(`https://catervas.test${path}`, {
    method,
    headers: { [STAND_IN_HEADER]: who, ...(body !== undefined && { "content-type": "application/json" }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return { status: response.status, body: text === "" ? undefined : JSON.parse(text) };
}

async function until<T>(check: () => Promise<T> | T, ms = 8_000): Promise<NonNullable<T>> {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value as NonNullable<T>;
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

const API_KEY = "sk-ant-api03-a-made-up-api-key-for-the-token-tests-000000";
const TOKEN = "sk-ant-oat01-a-made-up-subscription-token-for-the-tests-0000";

let made = 0;
async function workspace() {
  const groupId = (await call("ada", "POST", "/api/groups", { name: `Token ${++made}` })).body.id as string;
  const created = await call("ada", "POST", "/api/agents", { name: "Tia", harness: { id: "claude-code" }, groupId });
  expect(created.status).toBe(201);
  return { groupId, agentId: created.body.id as string };
}

async function modelCall(proxy: Fetcher, sent: Record<string, string>): Promise<{ status: number; text: string; headers: Headers }> {
  const answer = await proxy.fetch("https://api.anthropic.com/v1/messages?beta=true", { method: "POST", headers: { "content-type": "application/json", ...sent }, body: JSON.stringify({ model: "model-small", stream: true }) });
  return { status: answer.status, text: await answer.text(), headers: answer.headers };
}

const usedOnce = () =>
  new Response(`event: message_start\ndata: ${JSON.stringify({ type: "message_start", message: { model: "model-small", usage: { input_tokens: 500_000, output_tokens: 1 } } })}\n\n`, { headers: { "content-type": "text/event-stream" } });

beforeEach(() => {
  internet.sent.length = 0;
  internet.answer = () => new Response("ok");
});

describe("the two kinds of model key", () => {
  it("tells an API key from a subscription token, and refuses a token where the deployment does not take one", () => {
    expect(modelKeyKind(API_KEY)).toBe("api-key");
    expect(modelKeyKind(TOKEN)).toBe("subscription-token");
    expect(modelKeyFrom(` ${TOKEN} `, true)).toBe(TOKEN);
    expect(modelKeyFrom(API_KEY, true)).toBe(API_KEY);
    expect(() => modelKeyFrom(TOKEN, false)).toThrow(MODEL_KEY_WORDS.tokensOff);
    // The cloud sends model calls only to Anthropic, so a key of another form is refused whether tokens are on or off,
    // and any Anthropic key is taken, such as one that begins with sk-ant-usr.
    expect(() => modelKeyFrom("some-other-providers-key-000000", false)).toThrow(MODEL_KEY_WORDS.neither);
    expect(() => modelKeyFrom("some-other-providers-key-000000", true)).toThrow(MODEL_KEY_WORDS.neither);
    expect(modelKeyFrom("sk-ant-usr01-a-made-up-user-key-for-the-tests-000000", true)).toBe("sk-ant-usr01-a-made-up-user-key-for-the-tests-000000");
  });

  it("keeps a token sealed, says which kind is kept, and refuses anything else in words that name the two kinds", async () => {
    const { groupId } = await workspace();
    const wrong = await call("ada", "PUT", `/api/groups/${groupId}/model-key`, { key: "not-a-key-of-either-kind-00000" });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error).toBe(MODEL_KEY_WORDS.neither);
    const saved = await call("ada", "PUT", `/api/groups/${groupId}/model-key`, { key: TOKEN });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ saved: true, kind: "subscription-token" });
    expect(JSON.stringify(saved.body)).not.toContain(TOKEN);
    const read = await call("ada", "GET", `/api/groups/${groupId}/model-key`);
    expect(read.body).toMatchObject({ saved: true, kind: "subscription-token" });
    expect(JSON.stringify(read.body)).not.toContain(TOKEN);
    expect((await call("ada", "PUT", `/api/groups/${groupId}/model-key`, { key: API_KEY })).body.kind).toBe("api-key");
  });
});

describe("a token kept before the two kinds were told apart", () => {
  it("is called a subscription token, and is neither counted nor held to the spending limit", async () => {
    const { groupId, agentId } = await workspace();
    await call("ada", "PUT", `/api/groups/${groupId}/model-key`, { key: TOKEN });
    await call("ada", "PUT", `/api/groups/${groupId}/spending`, { limitUsd: 0.01 });
    // As it was kept then: the key sealed in the vault, and no kind written beside it.
    await runInDurableObject(env.WORKSPACES.get(env.WORKSPACES.idFromName(groupId)), (_, state) => state.storage.kv.delete("catervas.model-key-kind"));
    expect((await call("ada", "GET", `/api/groups/${groupId}/model-key`)).body).toMatchObject({ saved: true, kind: "subscription-token" });
    const proxy = proxyFor({ agentId, groupId, to: "model" });
    internet.answer = usedOnce;
    for (let i = 0; i < 3; i += 1) expect((await modelCall(proxy, { authorization: `Bearer ${STAND_INS.token}`, "anthropic-beta": OAUTH_BETA })).status).toBe(200);
    expect(internet.sent[0]!.headers.authorization).toBe(`Bearer ${TOKEN}`);
    // An API key kept in those days is still an API key.
    await call("ada", "PUT", `/api/groups/${groupId}/model-key`, { key: API_KEY });
    await runInDurableObject(env.WORKSPACES.get(env.WORKSPACES.idFromName(groupId)), (_, state) => state.storage.kv.delete("catervas.model-key-kind"));
    expect((await call("ada", "GET", `/api/groups/${groupId}/model-key`)).body.kind).toBe("api-key");
  });
});

// Gap 7 of the cloud audit: a token pasted while the deployment took them kept working, with no spending limit,
// after the setting was switched off.
describe("a token kept from before the deployment stopped taking them", () => {
  it("is refused in plain words and never given to the proxy, and an API key still works", async () => {
    const { groupId, agentId } = await workspace();
    await call("ada", "PUT", `/api/groups/${groupId}/model-key`, { key: TOKEN });
    const stub = env.WORKSPACES.get(env.WORKSPACES.idFromName(groupId));
    await runInDurableObject(stub, async (instance: WorkspaceObject) => {
      expect(await instance.mayCallModel(agentId)).toEqual({ allowed: true });
      // The deployment stops taking tokens, as on any deployment but staging.
      const self = instance as unknown as { env: Record<string, unknown> };
      self.env = { ...self.env, CLAUDE_SUBSCRIPTION_TOKENS: undefined };
      expect(await instance.mayCallModel(agentId)).toEqual({ allowed: false, reason: TOKEN_NOT_TAKEN });
      expect(await instance.modelCredentialFor(agentId)).toBeNull();
      await instance.saveModelKey(API_KEY, "ada");
      expect(await instance.modelCredentialFor(agentId)).toEqual({ key: API_KEY, kind: "api-key" });
      expect((await instance.mayCallModel(agentId)).allowed).toBe(true);
    });
  });
});

describe("the proxy with a subscription token", () => {
  it("sends the token as a Bearer token with the OAuth flag, in place of the stand-in, and counts nothing", async () => {
    const { groupId, agentId } = await workspace();
    await call("ada", "PUT", `/api/groups/${groupId}/model-key`, { key: TOKEN });
    await call("ada", "PUT", `/api/groups/${groupId}/spending`, { limitUsd: 0.01 });
    const proxy = proxyFor({ agentId, groupId, to: "model" });
    internet.answer = usedOnce;
    // Claude Code on its token way in sends the stand-in token as a Bearer token, with its own beta flags.
    for (let i = 0; i < 3; i += 1) {
      const answer = await modelCall(proxy, { authorization: `Bearer ${STAND_INS.token}`, "anthropic-beta": `${OAUTH_BETA},claude-code-20250219` });
      // A limit far below what was used refuses nothing: a subscription is limited by Anthropic, not by Catervas.
      expect(answer.status).toBe(200);
    }
    const sent = internet.sent[0]!.headers;
    expect(sent.authorization).toBe(`Bearer ${TOKEN}`);
    expect(sent["x-api-key"]).toBeUndefined();
    expect(sent["anthropic-beta"]).toBe(`${OAUTH_BETA},claude-code-20250219`);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect((await call("ada", "GET", `/api/groups/${groupId}/spending`)).body.calls).toBe(0);
  });

  it("works whichever stand-in the container sends, so that a key changed while an agent is awake still works", () => {
    const fromApiWay = modelHeaders(new Headers({ "x-api-key": STAND_INS.model, "anthropic-beta": "claude-code-20250219" }), TOKEN, "subscription-token");
    expect(fromApiWay.get("authorization")).toBe(`Bearer ${TOKEN}`);
    expect(fromApiWay.get("x-api-key")).toBeNull();
    expect(fromApiWay.get("anthropic-beta")).toBe(`${OAUTH_BETA},claude-code-20250219`);
    const fromTokenWay = modelHeaders(new Headers({ authorization: `Bearer ${STAND_INS.token}`, "anthropic-beta": `${OAUTH_BETA},claude-code-20250219` }), API_KEY, "api-key");
    expect(fromTokenWay.get("x-api-key")).toBe(API_KEY);
    expect(fromTokenWay.get("authorization")).toBeNull();
    expect(fromTokenWay.get("anthropic-beta")).toBe("claude-code-20250219");
  });

  it("says in plain words when Anthropic refuses the token, or when the subscription reaches its own limit", async () => {
    const { groupId, agentId } = await workspace();
    await call("ada", "PUT", `/api/groups/${groupId}/model-key`, { key: TOKEN });
    const proxy = proxyFor({ agentId, groupId, to: "model" });
    internet.answer = () => Response.json({ type: "error", error: { type: "authentication_error", message: "Invalid bearer token" } }, { status: 401 });
    const refused = await modelCall(proxy, { authorization: `Bearer ${STAND_INS.token}` });
    expect(refused.status).toBe(400);
    expect(JSON.parse(refused.text).error.message).toBe(TOKEN_WORDS.refused);
    expect(refused.text).not.toContain("API key");
    internet.answer = () => Response.json({ type: "error", error: { type: "rate_limit_error", message: "rate limited" } }, { status: 429, headers: { "retry-after": "60" } });
    const limited = await modelCall(proxy, { authorization: `Bearer ${STAND_INS.token}` });
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBe("60");
    expect(JSON.parse(limited.text).error.message).toBe(TOKEN_WORDS.limit);
  });
});

describe("an agent of a workspace that keeps a subscription token", () => {
  it("starts Claude Code on its token way in, with only a stand-in token, and answers; with an API key, as before", async () => {
    const { groupId, agentId } = await workspace();
    await call("ada", "PUT", `/api/groups/${groupId}/model-key`, { key: TOKEN });
    const sessionId = (await call("ada", "POST", `/api/agents/${agentId}/sessions`)).body.id as string;
    await call("ada", "POST", `/api/agents/${agentId}/sessions/${sessionId}/prompt`, { text: "hello token" });
    await until(async () => {
      const read = (await call("ada", "GET", `/api/agents/${agentId}/events?session=${sessionId}&limit=2000`)).body as { event: { type: string; role?: string; text?: string } }[];
      return read.some((each) => each.event.type === "message.delta" && each.event.role === "assistant" && each.event.text === "echo: hello token");
    });
    const started = boxOf(agentId).starts.at(-1)!.env;
    expect(started.CLAUDE_CODE_OAUTH_TOKEN).toBe(STAND_INS.token);
    expect(Object.keys(started)).not.toContain("ANTHROPIC_API_KEY");
    expect(JSON.stringify(boxOf(agentId).starts)).not.toContain(TOKEN);

    await call("ada", "POST", `/api/agents/${agentId}/stop`);
    await call("ada", "PUT", `/api/groups/${groupId}/model-key`, { key: API_KEY });
    await call("ada", "POST", `/api/agents/${agentId}/start`);
    await until(() => boxOf(agentId).starts.length >= 2);
    const again = boxOf(agentId).starts.at(-1)!.env;
    expect(again.ANTHROPIC_API_KEY).toBe("stand-in");
    expect(Object.keys(again)).not.toContain("CLAUDE_CODE_OAUTH_TOKEN");
  });
});
