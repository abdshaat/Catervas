import { env } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { STAND_IN_HEADER } from "../../daemon/src/sockets.js";
import { internetFrom, standInEnv } from "../src/agent-object.js";
import { countable, NOT_COUNTED, STAND_INS, standInFor, usageFrom, type ProxyProps } from "../src/proxy.js";
import { internet } from "./worker.js";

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

async function until<T>(check: () => Promise<T> | T, ms = 10_000): Promise<NonNullable<T>> {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value as NonNullable<T>;
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

const KEY = "sk-ant-api03-the-workspace-key-made-up-for-the-tests-000000";

let made = 0;
/** A workspace of Ada's with agents of these names in it. */
async function workspace(...names: string[]) {
  const groupId = (await call("ada", "POST", "/api/groups", { name: `Proxy ${++made}` })).body.id as string;
  const agents: Record<string, string> = {};
  for (const name of names) {
    const created = await call("ada", "POST", "/api/agents", { name, harness: { id: "claude-code" }, groupId });
    expect(created.status).toBe(201);
    agents[name] = created.body.id;
  }
  return { groupId, agents, stub: env.WORKSPACES.get(env.WORKSPACES.idFromName(groupId)) };
}

/** A streamed answer of the model provider, with what it used. */
function streamed(model: string, input: number, output: number): Response {
  const lines = [
    `event: message_start\ndata: ${JSON.stringify({ type: "message_start", message: { model, usage: { input_tokens: input, output_tokens: 1 } } })}\n`,
    `event: message_delta\ndata: ${JSON.stringify({ type: "message_delta", usage: { output_tokens: output } })}\n`,
    `event: message_stop\ndata: {"type":"message_stop"}\n`,
  ];
  return new Response(lines.join("\n"), { headers: { "content-type": "text/event-stream" } });
}

/** A model call as a harness makes it, reading the whole answer, which is what lets the proxy count it. */
async function modelCall(proxy: Fetcher, apiKey = STAND_INS.model): Promise<{ status: number; text: string }> {
  const answer = await proxy.fetch("https://api.anthropic.com/v1/messages", { method: "POST", headers: { "x-api-key": apiKey, "content-type": "application/json" }, body: JSON.stringify({ model: "model-small", stream: true }) });
  return { status: answer.status, text: await answer.text() };
}

beforeEach(() => {
  internet.sent.length = 0;
  internet.answer = () => new Response("ok");
});

describe("the proxy", () => {
  it("gives the container only stand-ins, which are no secret", () => {
    const given = standInEnv();
    expect(given.ANTHROPIC_API_KEY).toBe(STAND_INS.model);
    expect(given.GH_TOKEN).toBe(STAND_INS.github);
    expect(JSON.stringify(given)).not.toContain(KEY);
  });

  // Gap 6 of the cloud audit: a batch of messages went to the provider with the workspace's key and was never counted.
  it("passes on only the model calls it can count, and refuses a batch before it reaches the provider", async () => {
    expect(countable("POST", "/v1/messages")).toBe(true);
    expect(countable("POST", "/v1/messages/count_tokens")).toBe(true);
    expect(countable("GET", "/v1/models")).toBe(true);
    expect(countable("GET", "/v1/messages/batches/batch_1/results")).toBe(true);
    expect(countable("POST", "/v1/messages/batches")).toBe(false);
    expect(countable("post", "/v1/complete")).toBe(false);
    expect(countable("POST", "/v1/messages/")).toBe(false);
    const { groupId, agents } = await workspace("Ann");
    expect((await call("ada", "PUT", `/api/groups/${groupId}/model-key`, { key: KEY })).status).toBe(200);
    const proxy = proxyFor({ agentId: agents.Ann!, groupId, to: "model" });
    const batch = await proxy.fetch("https://api.anthropic.com/v1/messages/batches", { method: "POST", headers: { "x-api-key": STAND_INS.model, "content-type": "application/json" }, body: JSON.stringify({ requests: [] }) });
    expect(batch.status).toBe(400);
    expect(((await batch.json()) as { error: { message: string } }).error.message).toBe(NOT_COUNTED);
    expect(internet.sent).toHaveLength(0);
  });

  it("puts the workspace's model key in outside the container, and counts what each call used", async () => {
    const { groupId, agents } = await workspace("Ann");
    const proxy = proxyFor({ agentId: agents.Ann!, groupId, to: "model" });
    // With no key kept, the call is refused in words the harness shows.
    const none = await modelCall(proxy);
    expect(none.status).toBe(400);
    expect((JSON.parse(none.text) as { error: { message: string } }).error.message).toContain("no model key yet, so its agents cannot answer. Catervas provides no AI model. An Owner adds a key in the Model center, in the workspace's Settings.");
    expect(internet.sent).toHaveLength(0);

    expect((await call("ada", "PUT", `/api/groups/${groupId}/model-key`, { key: KEY })).status).toBe(200);
    internet.answer = () => streamed("model-small-20261101", 100_000, 2_000);
    const answer = await modelCall(proxy);
    expect(answer.status).toBe(200);
    expect(answer.text).toContain("message_stop");
    expect(internet.sent[0]!.headers["x-api-key"]).toBe(KEY);
    expect(internet.sent[0]!.headers.authorization).toBeUndefined();
    // 100,000 input tokens at $1 a million and 2,000 output tokens at $5 a million: 11 cents.
    const spending = await until(async () => {
      const read = (await call("ada", "GET", `/api/groups/${groupId}/spending`)).body;
      return read.calls === 1 && read;
    });
    expect(spending.usedUsd).toBeCloseTo(0.11);
    expect(spending.tokens).toMatchObject({ input: 100_000, output: 2_000 });
  });

  it("says in plain words when the provider refuses the workspace's key", async () => {
    const { groupId, agents } = await workspace("Ann");
    await call("ada", "PUT", `/api/groups/${groupId}/model-key`, { key: KEY });
    const proxy = proxyFor({ agentId: agents.Ann!, groupId, to: "model" });
    internet.answer = () => Response.json({ type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } }, { status: 401 });
    const refused = await modelCall(proxy);
    expect(refused.status).toBe(400);
    const message = (JSON.parse(refused.text) as { error: { message: string } }).error.message;
    expect(message).toContain("refused this workspace's model key");
    expect(message).toContain("in the Model center, in the workspace's Settings");
    expect(refused.text).not.toContain(KEY);
  });

  it("refuses a model call once the spending limit is reached, after the notice at four fifths", async () => {
    const { groupId, agents } = await workspace("Ann");
    await call("ada", "PUT", `/api/groups/${groupId}/model-key`, { key: KEY });
    await call("ada", "PUT", `/api/groups/${groupId}/spending`, { limitUsd: 0.1 });
    const proxy = proxyFor({ agentId: agents.Ann!, groupId, to: "model" });
    internet.answer = () => streamed("model-small", 85_000, 0);
    expect((await modelCall(proxy)).status).toBe(200);
    // Asked of this workspace's object alone: the Worker's list goes through every workspace Ada has.
    const stub = env.WORKSPACES.get(env.WORKSPACES.idFromName(groupId));
    await until(async () => (await stub.notices("ada")).some((notice) => notice.kind === "spending.warning"));
    internet.answer = () => streamed("model-small", 20_000, 0);
    expect((await modelCall(proxy)).status).toBe(200);
    await until(async () => (await call("ada", "GET", `/api/groups/${groupId}/spending`)).body.reached);
    const refused = await modelCall(proxy);
    expect(refused.status).toBe(400);
    expect((JSON.parse(refused.text) as { error: { message: string } }).error.message).toContain("spending limit for the month");
    expect(internet.sent).toHaveLength(2);
  });

  it("puts a plain sentence in place of the provider's refusal of a model the key cannot use, and passes every other refusal on", async () => {
    const { groupId, agents } = await workspace("Ann");
    await call("ada", "PUT", `/api/groups/${groupId}/model-key`, { key: KEY });
    const proxy = proxyFor({ agentId: agents.Ann!, groupId, to: "model" });
    const refusal = (status: number, type: string, message: string) => () => Response.json({ type: "error", error: { type, message } }, { status });
    const words = (answer: { text: string }) => (JSON.parse(answer.text) as { error: { type: string; message: string } }).error;

    // The provider does not know the model for this key.
    internet.answer = refusal(404, "not_found_error", "model: claude-opus-5-5");
    const unknown = await modelCall(proxy);
    expect(unknown.status).toBe(404);
    expect(words(unknown).type).toBe("not_found_error");
    expect(words(unknown).message).toBe(
      "This workspace's model key cannot use the model claude-opus-5-5, so the agent could not answer. Choose another model under the message box, or ask an Owner of the workspace to add a key that can use it, in the Model center, in the workspace's Settings.",
    );
    // The key's organisation may not use the model: the sentence names the model the call asked for.
    internet.answer = refusal(403, "permission_error", "Your organization does not have access to this model.");
    const forbidden = await modelCall(proxy);
    expect(forbidden.status).toBe(403);
    expect(words(forbidden).message).toContain("cannot use the model model-small, so the agent could not answer");

    // Any other refusal is the provider's own.
    internet.answer = refusal(403, "permission_error", "Your API key does not have permission to use this endpoint.");
    expect(words(await modelCall(proxy)).message).toBe("Your API key does not have permission to use this endpoint.");
    internet.answer = refusal(404, "not_found_error", "Not found");
    expect(words(await modelCall(proxy)).message).toBe("Not found");
  });

  it("reads what a call used from an answer that was not streamed", () => {
    expect(usageFrom(JSON.stringify({ model: "m", usage: { input_tokens: 3, output_tokens: 4, cache_read_input_tokens: 5 } }), false)).toEqual({ model: "m", input: 3, output: 4, cacheWrite: 0, cacheRead: 5 });
    expect(usageFrom("not json", false)).toBeNull();
  });

  it("puts the agent's GitHub token in for git and for GitHub's API, in place of whatever the container sent", async () => {
    const { groupId, agents } = await workspace("Ann");
    const stub = env.AGENTS.get(env.AGENTS.idFromName(agents.Ann!));
    await stub.saveSecret("github-token", "ghp_realTokenMadeUpForTheTests", "ada");
    const proxy = proxyFor({ agentId: agents.Ann!, groupId, to: "github" });
    await proxy.fetch("https://github.com/Catervas/stage0-push-test.git/info/refs?service=git-receive-pack", { headers: { authorization: `Basic ${btoa(`x-access-token:${STAND_INS.github}`)}` } });
    await proxy.fetch("https://api.github.com/user", { headers: { authorization: `token ${STAND_INS.github}` } });
    expect(atob(internet.sent[0]!.headers.authorization!.replace("Basic ", ""))).toBe("x-access-token:ghp_realTokenMadeUpForTheTests");
    expect(internet.sent[1]!.headers.authorization).toBe("Bearer ghp_realTokenMadeUpForTheTests");
    // Limited to one repository, the agent reaches that one and who it is, and nothing else.
    expect((await call("ada", "PUT", `/api/agents/${agents.Ann}/github/repositories`, { repositories: ["Catervas/stage0-push-test"] })).body).toEqual({ repositories: ["catervas/stage0-push-test"] });
    internet.sent.length = 0;
    expect((await proxy.fetch("https://github.com/Catervas/stage0-push-test.git/git-receive-pack", { method: "POST", body: "x" })).status).toBe(200);
    expect((await proxy.fetch("https://api.github.com/user")).status).toBe(200);
    const elsewhere = await proxy.fetch("https://github.com/Catervas/Catervas.git/git-receive-pack", { method: "POST", body: "x" });
    expect(elsewhere.status).toBe(403);
    expect(await elsewhere.text()).toContain("only these repositories");
    expect((await proxy.fetch("https://api.github.com/graphql", { method: "POST", body: "{}" })).status).toBe(403);
    expect(internet.sent.map((each) => each.url)).toEqual(["https://github.com/Catervas/stage0-push-test.git/git-receive-pack", "https://api.github.com/user"]);
    // Nothing a route answers gives the token back.
    expect(JSON.stringify(await stub.secrets())).not.toContain("realToken");
    expect(await stub.secretFor("anything-else")).toBeUndefined();
  });

  // Gap 10 of the cloud audit: the key was swapped into the address too, which a service can repeat back.
  it("swaps a connector program's stand-in key for the one kept in the agent's vault, in the headers and never in the address", async () => {
    const { groupId, agents } = await workspace("Ann");
    await env.AGENTS.get(env.AGENTS.idFromName(agents.Ann!)).saveSecret("connector/weather/api-key", "real-weather-key", "ada");
    const stand = standInFor("connector/weather/api-key");
    const proxy = proxyFor({ agentId: agents.Ann!, groupId, to: "keyed", secret: "connector/weather/api-key" });
    await proxy.fetch(`https://api.weather.example/v1/today?key=${stand}`, { headers: { "x-key": stand, authorization: `Bearer ${stand}` } });
    expect(internet.sent[0]!.url).toBe(`https://api.weather.example/v1/today?key=${stand}`);
    expect(internet.sent[0]!.headers["x-key"]).toBe("real-weather-key");
    expect(internet.sent[0]!.headers.authorization).toBe("Bearer real-weather-key");
  });

  it("refuses to lock an agent with an address that is not a host name, and keeps the list it was given", async () => {
    const { agents } = await workspace("Ann");
    const stub = env.AGENTS.get(env.AGENTS.idFromName(agents.Ann!));
    expect(() => internetFrom({ locked: true, allow: ["https://example.com/x"] })).toThrow(/not an address/);
    expect(() => internetFrom({ locked: true, allow: Array.from({ length: 200 }, (_, n) => `host${n}.example.com`) })).toThrow(/at most/);
    expect(await stub.setInternet({ locked: true, allow: ["Registry.npmjs.org", "registry.npmjs.org"] })).toEqual({ locked: true, allow: ["registry.npmjs.org"] });
    expect(await stub.internet()).toEqual({ locked: true, allow: ["registry.npmjs.org"] });
  });
});

describe("an agent's GitHub token and internet, through the Worker", () => {
  it("takes no GitHub token typed in, and lets only an Owner lock the agent", async () => {
    const { groupId, agents } = await workspace("Ann");
    await call("ada", "POST", `/api/groups/${groupId}/invitations`, { email: "bo@example.com", role: "member" });
    await call("bo", "GET", "/api/me");
    // Nobody types a GitHub token in: there is no route to give one.
    expect((await call("ada", "PUT", `/api/agents/${agents.Ann}/github`, { token: "ghp_madeUpTokenForTheTests00000" })).status).not.toBe(200);
    expect((await call("bo", "GET", `/api/agents/${agents.Ann}/github`)).body).toEqual({ saved: false });

    const internet = `/api/agents/${agents.Ann}/internet`;
    expect((await call("bo", "PUT", internet, { locked: true, allow: [] })).status).toBe(403);
    expect((await call("ada", "PUT", internet, { locked: true, allow: ["not a host"] })).status).toBe(400);
    expect((await call("ada", "PUT", internet, { locked: true, allow: ["pypi.org"] })).body).toEqual({ locked: true, allow: ["pypi.org"] });
    expect((await call("bo", "GET", internet)).body).toEqual({ locked: true, allow: ["pypi.org"] });
  });
});

describe("the goal's tools through the proxy", () => {
  it("passes an agent's call about the goal to its workspace, and hands the goal to the agent, which is woken for it", async () => {
    const { groupId, agents } = await workspace("Ann");
    const proxy = proxyFor({ agentId: agents.Ann!, groupId, to: "tools" });
    const rpc = (method: string, params: Record<string, unknown> = {}) =>
      proxy
        .fetch("http://catervas.internal/workspace", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })
        .then((response) => response.json() as Promise<{ result: { content: { text: string }[]; isError?: boolean; tools?: { name: string }[] } }>);
    // The goal's tools are among the workspace connection's, and the old tools for writing to other agents are gone.
    const tools = (await rpc("tools/list")).result.tools!.map((tool) => tool.name);
    expect(tools).toEqual(expect.arrayContaining(["read_goal", "report_goal"]));
    expect(tools).not.toContain("send_message");
    expect((await rpc("tools/call", { name: "read_goal", arguments: {} })).result.content[0]!.text).toContain("no goal");
    expect((await call("ada", "PATCH", `/api/groups/${groupId}`, { goal: "Ship the guide" })).status).toBe(200);
    expect((await rpc("tools/call", { name: "read_goal", arguments: {} })).result.content[0]!.text).toContain("Ship the guide");

    // Ann is asleep. Handing her the goal wakes her, opens a conversation of its own and gives her the goal there.
    const started = await call("ada", "POST", `/api/groups/${groupId}/goal/start`);
    expect(started.status).toBe(200);
    expect(started.body).toMatchObject({ state: "working", agent: { id: agents.Ann, name: "Ann" } });
    const heard = await until(async () => {
      const sessions = (await call("ada", "GET", `/api/agents/${agents.Ann}/sessions`)).body as { id: string; title: string | null }[];
      for (const session of sessions) {
        const events = (await call("ada", "GET", `/api/agents/${agents.Ann}/events?session=${session.id}&limit=2000`)).body as { event: { type: string; role?: string; text?: string } }[];
        if (events.some((each) => each.event.type === "message.delta" && each.event.role === "assistant" && each.event.text?.includes("Ship the guide"))) return session;
      }
      return null;
    });
    expect(heard.title).toBe("Goal · Ship the guide");
    const ann = env.AGENTS.get(env.AGENTS.idFromName(agents.Ann!));
    expect((await ann.view()).asleep).toBe(false);

    // Her report is kept for the person, who reads it on the workspace's page.
    const reported = await rpc("tools/call", { name: "report_goal", arguments: { state: "done", summary: "The guide is on the page Guide." } });
    expect(reported.result.isError).toBeFalsy();
    expect((await call("ada", "GET", `/api/groups/${groupId}/goal`)).body).toMatchObject({ state: "done", summary: "The guide is on the page Guide." });
    expect((await call("ada", "GET", "/api/goals")).body).toContainEqual(expect.objectContaining({ groupId, state: "done" }));

    // The old connector for writing to other agents, and any other the cloud does not offer, is said not to be here.
    for (const gone of ["team", "nothing"]) {
      const other = await proxyFor({ agentId: agents.Ann!, groupId, to: "tools" }).fetch(`http://catervas.internal/${gone}`, { method: "POST", body: "{}" });
      expect(other.status).toBe(404);
    }
    // An agent of another workspace is not let in.
    const stranger = await proxyFor({ agentId: "ag_stranger", groupId, to: "tools" }).fetch("http://catervas.internal/workspace", { method: "POST", body: "{}" });
    expect(stranger.status).toBe(403);
  });
});
