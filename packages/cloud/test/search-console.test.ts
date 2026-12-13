import { env, runInDurableObject } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { CATALOG } from "../../daemon/src/catalog.js";
import { STAND_IN_HEADER } from "../../daemon/src/sockets.js";
import { cloudConnectorOf, cloudLibraryNotHere } from "../src/ecosystems.js";
import type { ProxyProps } from "../src/proxy.js";
import { services } from "./worker.js";

/*
 * The Search Console connector in the cloud (card kcard_0366a13b5e). An agent holds the connector, but its sign-in is
 * the workspace's: the workspace's object begins it through Catervas's sign-in relay, keeps it, and answers the
 * tools itself, so every agent of the workspace shares one sign-in, as Visibility's.
 */

const worker = (exports as unknown as { default: Fetcher }).default;
const proxyFor = (props: ProxyProps) => (exports as unknown as { TestAgentProxy: (options: { props: ProxyProps }) => Fetcher }).TestAgentProxy({ props });
const stubOf = (groupId: string) => env.WORKSPACES.get(env.WORKSPACES.idFromName(groupId));

async function call(who: string, method: string, path: string, body?: unknown): Promise<{ status: number; body: any; text: string }> {
  const response = await worker.fetch(`https://catervas.test${path}`, {
    method,
    redirect: "manual",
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
async function workspace(): Promise<string> {
  const groupId = (await call("ada", "POST", "/api/groups", { name: `Search Console ${++made}` })).body.id as string;
  await call("ada", "POST", `/api/groups/${groupId}/invitations`, { email: "bo@example.com", role: "member" });
  await call("bo", "GET", "/api/me");
  return groupId;
}

async function agentIn(groupId: string, name = "Ann"): Promise<string> {
  return (await call("ada", "POST", "/api/agents", { name, harness: { id: "goose" }, groupId })).body.id as string;
}

/**
 * The agent's program lists the connector's tools, as a real one does when it starts: Catervas keeps the list, and a
 * tool it has seen marked as only reading is allowed without a question.
 */
async function listTools(agentId: string, groupId: string): Promise<string[]> {
  const listed = await proxyFor({ agentId, groupId, to: "tools" }).fetch("http://catervas.internal/mcp/search-console", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
  return ((await listed.json()) as { result: { tools: { name: string }[] } }).result.tools.map((each) => each.name);
}

/** Call one tool of the agent's Search Console connector through the proxy, as its container would. */
async function tool(agentId: string, groupId: string, name: string, args: Record<string, unknown> = {}): Promise<{ error?: string } & Record<string, any>> {
  const answer = await proxyFor({ agentId, groupId, to: "tools" }).fetch("http://catervas.internal/mcp/search-console", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const read = (await answer.json()) as { result: { content: { text: string }[]; isError?: boolean } };
  const text = read.result.content[0]!.text;
  return read.result.isError ? { error: text } : JSON.parse(text);
}

/** Sign the workspace in to Search Console through the stand-in relay, from one agent's connector. */
async function signIn(agentId: string, groupId: string): Promise<void> {
  const begun = await call("ada", "POST", `/api/agents/${agentId}/connectors/search-console/sign-in`);
  expect(begun.status).toBe(200);
  const start = new URL(begun.body.url);
  expect(start.origin + start.pathname).toBe("https://auth.catervas.com/start");
  expect(start.searchParams.get("provider")).toBe("google");
  expect(start.searchParams.get("scope")).toBe("https://www.googleapis.com/auth/webmasters.readonly");
  const back = new URL(start.searchParams.get("return")!);
  expect(back.href).toBe(`https://catervas.test/api/groups/${groupId}/oauth/callback`);
  const done = await call("ada", "GET", `${back.pathname}?state=${start.searchParams.get("state")}&code=relay-code`);
  expect(done.text).toContain("Google Search Console is now signed in");
}

describe("Google Search Console for agents in the cloud", () => {
  it("is offered from the library as a connector the workspace answers", () => {
    const entry = CATALOG.find((each) => each.name === "search-console")!;
    expect(cloudConnectorOf(entry)).toEqual({ connector: { name: "search-console", kind: "web", url: "https://www.googleapis.com/webmasters/v3", workspace: true } });
    expect(cloudLibraryNotHere()["search-console"]).toBeUndefined();
  });

  it("signs the workspace in once, which every agent of the workspace that holds the connector uses", async () => {
    services.relayApps = { google: true, cloudflare: false };
    try {
      const groupId = await workspace();
      const first = await agentIn(groupId);
      // Only someone who may change the agent's connectors adds it.
      expect((await call("bo", "POST", `/api/agents/${first}/connectors/from-library`, { name: "search-console" })).status).toBe(403);
      const added = await call("ada", "POST", `/api/agents/${first}/connectors/from-library`, { name: "search-console" });
      expect(added.status).toBe(201);
      expect(added.body.connectors.find((each: { name: string }) => each.name === "search-console")).toMatchObject({ kind: "web", signedIn: false });

      // Before the sign-in the tools are listed, and a call says how to sign in.
      expect(await listTools(first, groupId)).toEqual(["list_sites", "query_search_analytics", "list_sitemaps", "inspect_url"]);
      expect((await tool(first, groupId, "list_sites")).error).toMatch(/not signed in to Google Search Console/);

      expect((await call("bo", "POST", `/api/agents/${first}/connectors/search-console/sign-in`)).status).toBe(403);
      await signIn(first, groupId);
      expect((await call("bo", "GET", `/api/agents/${first}/connectors`)).body.find((each: { name: string }) => each.name === "search-console")).toMatchObject({ signedIn: true });

      services.searchAsks.length = 0;
      expect(await tool(first, groupId, "list_sites")).toEqual({ sites: [{ site: "https://acme.example/", permission: "siteOwner" }] });
      const query = await tool(first, groupId, "query_search_analytics", { site: "https://acme.example/", start_date: "2026-11-01", end_date: "2026-11-30", dimensions: ["query"], row_limit: 25000 });
      expect(query.rows.map((row: { query: string }) => row.query)).toEqual(["acme tea", "green tea online", "tea gifts"]);
      expect(services.searchAsks).toEqual(["GET /webmasters/v3/sites", `POST /webmasters/v3/sites/${encodeURIComponent("https://acme.example/")}/searchAnalytics/query`]);
      expect((await tool(first, groupId, "inspect_url", { site: "https://acme.example/", url: "https://acme.example/shop" })).indexStatusResult).toMatchObject({ verdict: "PASS" });

      // A second agent of the workspace that is given the connector is signed in already.
      const second = await agentIn(groupId, "Ben");
      const given = await call("ada", "POST", `/api/agents/${second}/connectors/from-library`, { name: "search-console" });
      expect(given.body.connectors.find((each: { name: string }) => each.name === "search-console")).toMatchObject({ signedIn: true });
      await listTools(second, groupId);
      expect((await tool(second, groupId, "list_sites")).sites).toHaveLength(1);

      // Removing it from one agent leaves the workspace's sign-in for the other.
      await call("ada", "DELETE", `/api/agents/${second}/connectors/search-console`);
      expect((await tool(first, groupId, "list_sites")).sites).toHaveLength(1);

      // An agent that does not hold the connector cannot reach it.
      const third = await agentIn(groupId, "Cy");
      const refused = await proxyFor({ agentId: third, groupId, to: "tools" }).fetch("http://catervas.internal/mcp/search-console", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
      expect(refused.status).toBe(404);
    } finally {
      services.relayApps = { google: false, cloudflare: false };
    }
  });

  it("keeps a workspace's Search Console sign-in for Visibility, so nobody signs in again", async () => {
    services.relayApps = { google: true, cloudflare: false };
    try {
      const groupId = await workspace();
      const begun = await call("ada", "POST", `/api/groups/${groupId}/visibility/connect`);
      const start = new URL(begun.body.url);
      const back = new URL(start.searchParams.get("return")!);
      expect((await call("ada", "GET", `${back.pathname}?state=${start.searchParams.get("state")}&code=relay-code`)).text).toContain("is now signed in");

      // The workspace's object is made again, as after a release, and copies the sign-in when it opens its sign-ins.
      await runInDurableObject(stubOf(groupId), async (instance) => {
        (instance as unknown as { signInMade: unknown }).signInMade = null;
      });
      const agentId = await agentIn(groupId);
      const added = await call("ada", "POST", `/api/agents/${agentId}/connectors/from-library`, { name: "search-console" });
      expect(added.body.connectors.find((each: { name: string }) => each.name === "search-console")).toMatchObject({ signedIn: true });
      await listTools(agentId, groupId);
      expect((await tool(agentId, groupId, "list_sites")).sites).toEqual([{ site: "https://acme.example/", permission: "siteOwner" }]);
      // Visibility keeps its own sign-in.
      expect((await call("ada", "GET", `/api/groups/${groupId}/visibility`)).body.google).toMatchObject({ connected: true });
    } finally {
      services.relayApps = { google: false, cloudflare: false };
    }
  });
});
