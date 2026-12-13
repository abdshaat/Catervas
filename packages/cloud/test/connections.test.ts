import { env, runInDurableObject } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { STAND_IN_HEADER } from "../../daemon/src/sockets.js";
import { standInFor, type ProxyProps } from "../src/proxy.js";
import { services } from "./worker.js";

const worker = (exports as unknown as { default: Fetcher }).default;
const proxyFor = (props: ProxyProps) => (exports as unknown as { TestAgentProxy: (options: { props: ProxyProps }) => Fetcher }).TestAgentProxy({ props });

async function call(who: string, method: string, path: string, body?: unknown): Promise<{ status: number; body: any; text: string }> {
  const response = await worker.fetch(`https://catervas.test${path}`, {
    method,
    headers: { [STAND_IN_HEADER]: who, ...(body !== undefined && { "content-type": "application/json" }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  let parsed: unknown;
  try {
    parsed = text === "" ? undefined : JSON.parse(text);
  } catch {
    parsed = undefined;
  }
  return { status: response.status, body: parsed, text };
}

let made = 0;
async function agent() {
  const groupId = (await call("ada", "POST", "/api/groups", { name: `Connections ${++made}` })).body.id as string;
  await call("ada", "POST", `/api/groups/${groupId}/invitations`, { email: "bo@example.com", role: "member" });
  await call("bo", "GET", "/api/me");
  const id = (await call("ada", "POST", "/api/agents", { name: "Ann", harness: { id: "goose" }, groupId })).body.id as string;
  return { id, groupId };
}

describe("an agent's GitHub sign-in from the browser", () => {
  it("shows a code to confirm on GitHub, and keeps the sign-in in the agent's vault, never giving it back", async () => {
    const { id } = await agent();
    expect((await call("bo", "POST", `/api/agents/${id}/github/sign-in`)).status).toBe(403);
    const begun = await call("ada", "POST", `/api/agents/${id}/github/sign-in`);
    expect(begun.status).toBe(201);
    expect(begun.body).toMatchObject({ userCode: "ABCD-1234", verificationUri: "https://github.test/login/device", status: "waiting" });
    expect(JSON.stringify(begun.body)).not.toContain("device-1");
    services.tokenAsks = 0;
    const first = await call("ada", "GET", `/api/agents/${id}/github/sign-in/${begun.body.id}`);
    expect(first.body.status).toBe("waiting");
    const done = await call("ada", "GET", `/api/agents/${id}/github/sign-in/${begun.body.id}`);
    expect(done.body).toMatchObject({ status: "done", login: "ada-on-github" });
    const seen = await call("bo", "GET", `/api/agents/${id}/github`);
    expect(seen.body).toMatchObject({ saved: true, account: { login: "ada-on-github" } });
    expect(JSON.stringify(seen.body)).not.toContain("ghu_");
    const stub = env.AGENTS.get(env.AGENTS.idFromName(id));
    expect(await stub.gitHubToken()).toBe("ghu_standInTokenFromTheDeviceFlow");
    // GitHub ends an app's sign-in after some hours; shortly before, it is renewed with the app's secret.
    await runInDurableObject(stub, async (_object, state) => {
      state.storage.kv.put("agent.github-expires", Date.now() + 60_000);
    });
    expect(await stub.gitHubToken()).toBe("ghu_standInRenewedToken");
    expect(await stub.gitHubToken()).toBe("ghu_standInRenewedToken");
  });
});

describe("an agent's connectors, of the three kinds", () => {
  it("signs a web connector in from the browser, and the proxy's calls to it carry the sign-in", async () => {
    const { id, groupId } = await agent();
    expect((await call("bo", "POST", `/api/agents/${id}/connectors`, { name: "weather", kind: "web", url: "https://mcp.test/mcp" })).status).toBe(403);
    expect((await call("ada", "POST", `/api/agents/${id}/connectors`, { name: "weather", kind: "web", url: "http://mcp.test/mcp" })).status).toBe(400);
    const added = await call("ada", "POST", `/api/agents/${id}/connectors`, { name: "weather", kind: "web", url: "https://mcp.test/mcp" });
    expect(added.status).toBe(201);
    expect(added.body[0]).toMatchObject({ name: "weather", kind: "web", signedIn: false, keyKept: expect.stringContaining("Outside the container") });
    // Before the sign-in, a call is refused in words.
    const proxy = proxyFor({ agentId: id, groupId, to: "tools" });
    const before = await proxy.fetch("http://catervas.internal/mcp/weather", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    expect(before.status).toBe(401);

    const begun = await call("ada", "POST", `/api/agents/${id}/connectors/weather/sign-in`);
    const page = new URL(begun.body.url);
    expect(page.origin + page.pathname).toBe("https://mcp.test/authorize");
    expect(page.searchParams.get("redirect_uri")).toBe(`https://catervas.test/api/oauth/callback/${id}`);
    const back = await call("ada", "GET", `/api/oauth/callback/${id}?state=${page.searchParams.get("state")}&code=one-time-code`);
    expect(back.status).toBe(200);
    expect(back.text).toContain("weather is connected");
    expect((await call("ada", "GET", `/api/oauth/callback/${id}?state=${page.searchParams.get("state")}&code=again`)).status).toBe(400);
    expect((await call("bo", "GET", `/api/agents/${id}/connectors`)).body[0]).toMatchObject({ signedIn: true });

    services.seen.length = 0;
    const after = await proxy.fetch("http://catervas.internal/mcp/weather", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
    expect(after.status).toBe(200);
    expect(((await after.json()) as { result: { tools: { name: string }[] } }).result.tools[0]!.name).toBe("forecast");
    // The call names its caller. On staging, 2026-11-22, Exa's firewall turned away calls that named none.
    expect(services.seen.at(-1)).toEqual({ url: "https://mcp.test/mcp", authorization: "Bearer service-token-1", userAgent: "Catervas" });
    const named = await proxy.fetch("http://catervas.internal/mcp/weather", { method: "POST", headers: { "content-type": "application/json", "user-agent": "claude-code/2" }, body: "{}" });
    expect(named.status).toBe(200);
    expect(services.seen.at(-1)!.userAgent).toBe("claude-code/2");
  });

  it("signs in with Catervas's published description when the service refuses to register Catervas, as Vercel does", async () => {
    const { id, groupId } = await agent();
    await call("ada", "POST", `/api/agents/${id}/connectors`, { name: "vercel", kind: "web", url: "https://described.test/mcp" });
    const begun = await call("ada", "POST", `/api/agents/${id}/connectors/vercel/sign-in`);
    expect(begun.status).toBe(200);
    const page = new URL(begun.body.url);
    expect(page.searchParams.get("client_id")).toBe("https://catervas.com/oauth/client.json");
    // The description lists one return address for the cloud, so the state names the agent instead of the address.
    expect(page.searchParams.get("redirect_uri")).toBe("https://catervas.test/api/oauth/return");
    const state = page.searchParams.get("state")!;
    expect(state.startsWith(`${id}.`)).toBe(true);
    // Only someone who may manage the agent's connections finishes it, as at the agent's own address.
    expect((await call("bo", "GET", `/api/oauth/return?state=${encodeURIComponent(state)}&code=one-time-code`)).status).toBe(403);
    expect((await call("ada", "GET", `/api/oauth/return?state=made-up&code=one-time-code`)).status).toBe(400);
    expect((await call("ada", "GET", `/api/oauth/return?state=ag_none.x&code=one-time-code`)).status).toBe(404);
    const back = await call("ada", "GET", `/api/oauth/return?state=${encodeURIComponent(state)}&code=one-time-code`);
    expect(back.status).toBe(200);
    expect(back.text).toContain("vercel is connected");
    expect((await call("bo", "GET", `/api/agents/${id}/connectors`)).body[0]).toMatchObject({ name: "vercel", signedIn: true });
    const proxy = proxyFor({ agentId: id, groupId, to: "tools" });
    const used = await proxy.fetch("http://catervas.internal/mcp/vercel", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
    expect(used.status).toBe(200);
    expect(((await used.json()) as { result: { tools: { name: string }[] } }).result.tools[0]!.name).toBe("deployments");
  });

  it("keeps a program connector's key outside, giving the program a stand-in, and says where an inside one's key is", async () => {
    const { id } = await agent();
    const program = await call("ada", "POST", `/api/agents/${id}/connectors`, {
      name: "maps",
      kind: "program",
      command: "npx",
      args: ["-y", "maps-mcp"],
      keyEnv: "MAPS_API_KEY",
      service: "api.maps.example",
      key: "real-maps-key-123",
    });
    expect(program.status).toBe(201);
    expect(JSON.stringify(program.body)).not.toContain("real-maps-key");
    const stub = env.AGENTS.get(env.AGENTS.idFromName(id));
    expect(await stub.secretFor("connector/maps/key")).toBe("real-maps-key-123");
    expect(standInFor("connector/maps/key")).not.toContain("real");
    const inside = await call("ada", "POST", `/api/agents/${id}/connectors`, { name: "notes", kind: "inside", command: "notes-mcp", env: { NOTES_TOKEN: "kept-inside" } });
    const views = inside.body as { name: string; keyKept: string }[];
    expect(views.find((each) => each.name === "maps")!.keyKept).toContain("stand-in");
    expect(views.find((each) => each.name === "notes")!.keyKept).toContain("Inside the agent's container");
    expect((await call("ada", "POST", `/api/agents/${id}/connectors`, { name: "bad", kind: "program", command: "x", keyEnv: "lower", service: "api.x.example", key: "12345678" })).status).toBe(400);
    expect((await call("ada", "DELETE", `/api/agents/${id}/connectors/maps`)).body.map((each: { name: string }) => each.name)).toEqual(["notes"]);
    expect(await stub.secretFor("connector/maps/key")).toBeUndefined();
  });

  // Since 2026-11-25 an Owner adds a connector of their own from the agent's Connectors tab.
  it("takes a service of the person's own that needs no sign-in, and refuses a name the agent already uses", async () => {
    const { id } = await agent();
    const added = await call("ada", "POST", `/api/agents/${id}/connectors`, { name: "docs", kind: "web", url: "https://mcp.test/mcp", open: true });
    expect(added.status).toBe(201);
    expect(added.body[0]).toMatchObject({ name: "docs", kind: "web", open: true, keyKept: "It needs no key and no sign-in." });
    expect(added.body[0].signedIn).toBeUndefined();
    expect((await call("ada", "POST", `/api/agents/${id}/connectors/docs/sign-in`)).status).toBe(400);
    expect((await call("ada", "POST", `/api/agents/${id}/connectors`, { name: "docs2", kind: "web", url: "https://mcp.test/mcp", open: "yes" })).status).toBe(400);
    const again = await call("ada", "POST", `/api/agents/${id}/connectors`, { name: "docs", kind: "inside", command: "docs-mcp" });
    expect(again.status).toBe(409);
    expect((await call("ada", "GET", `/api/agents/${id}/connectors`)).body).toEqual([expect.objectContaining({ name: "docs", kind: "web" })]);
  });

  // Since 2026-11-27 a service that takes a key, rather than a browser sign-in, can be added in the cloud too.
  it("keeps a service's key outside the container and adds it to each call, in the header the service reads", async () => {
    const { id, groupId } = await agent();
    const added = await call("ada", "POST", `/api/agents/${id}/connectors`, { name: "lookup", kind: "web", url: "https://keyed.test/mcp", key: "keyed-service-key", keyHeader: "X-Api-Key" });
    expect(added.status, added.text).toBe(201);
    expect(JSON.stringify(added.body)).not.toContain("keyed-service-key");
    expect(added.body[0]).toMatchObject({ name: "lookup", kind: "web", keyed: true, keyKept: expect.stringContaining("outside the container") });
    expect(added.body[0].signedIn).toBeUndefined();
    // It has no sign-in to begin.
    expect((await call("ada", "POST", `/api/agents/${id}/connectors/lookup/sign-in`)).status).toBe(400);
    const proxy = proxyFor({ agentId: id, groupId, to: "tools" });
    services.keyed.length = 0;
    // A header of the same name from inside the container is replaced, never passed on beside the key.
    const answer = await proxy.fetch("http://catervas.internal/mcp/lookup", { method: "POST", headers: { "content-type": "application/json", "X-Api-Key": "made-up-inside" }, body: "{}" });
    expect(answer.status).toBe(200);
    expect(((await answer.json()) as { result: { tools: { name: string }[] } }).result.tools[0]!.name).toBe("lookup");
    expect(services.keyed).toEqual(["keyed-service-key"]);
    // Left out, the header is authorization, with the key as a bearer token.
    expect((await call("ada", "POST", `/api/agents/${id}/connectors`, { name: "lookup2", kind: "web", url: "https://keyed.test/mcp", key: "keyed-service-key" })).status).toBe(201);
    const second = await proxy.fetch("http://catervas.internal/mcp/lookup2", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    expect(second.status).toBe(200);
    expect(services.keyed.at(-1)).toBe("Bearer keyed-service-key");
    // A key is refused beside "needs no sign-in", and a header name must be one.
    expect((await call("ada", "POST", `/api/agents/${id}/connectors`, { name: "x1", kind: "web", url: "https://keyed.test/mcp", key: "12345678", open: true })).status).toBe(400);
    expect((await call("ada", "POST", `/api/agents/${id}/connectors`, { name: "x2", kind: "web", url: "https://keyed.test/mcp", key: "12345678", keyHeader: "two words" })).status).toBe(400);
    // Removed, its key goes too.
    await call("ada", "DELETE", `/api/agents/${id}/connectors/lookup`);
    expect(await env.AGENTS.get(env.AGENTS.idFromName(id)).secretFor("connector/lookup/key")).toBeUndefined();
  });

  it("refuses a name that begins with catervas, which Catervas's own tools use", async () => {
    const { id } = await agent();
    for (const name of ["catervas-workspace", "catervas"]) {
      const refused = await call("ada", "POST", `/api/agents/${id}/connectors`, { name, kind: "web", url: "https://mcp.test/mcp", open: true });
      expect(refused.status).toBe(400);
      expect(refused.body.error).toMatch(/kept for Catervas's own tools/);
    }
    expect((await call("ada", "POST", `/api/agents/${id}/connectors`, { name: "my-catervas-notes", kind: "web", url: "https://mcp.test/mcp", open: true })).status).toBe(201);
  });
});
