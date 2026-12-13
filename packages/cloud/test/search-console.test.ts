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
 * tools itself, so every agent of the workspace shares one sign-in.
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

  it("gives every agent of a workspace that Visibility signed in the connector with that sign-in, and an Owner signs it out", async () => {
    services.relayApps = { google: true, cloudflare: false };
    try {
      const groupId = await workspace();
      const ann = await agentIn(groupId, "Ann");
      const ben = await agentIn(groupId, "Ben");
      // A real sign-in through the relay, then kept only under Visibility's old name, as before Visibility left.
      await call("ada", "POST", `/api/agents/${ann}/connectors/from-library`, { name: "search-console" });
      await signIn(ann, groupId);
      await call("ada", "DELETE", `/api/agents/${ann}/connectors/search-console`);
      type Inside = { secrets(): Promise<{ get(name: string): string | undefined; set(name: string, value: string): void; has(name: string): boolean; removePrefix(prefix: string): void }>; giveSearchConsoleAfterVisibility(): Promise<void> };
      await runInDurableObject(stubOf(groupId), async (instance, state) => {
        const secrets = await (instance as unknown as Inside).secrets();
        const signedIn = secrets.get(`agent/${groupId}/connector/search-console/oauth`)!;
        expect(signedIn).toBeDefined();
        secrets.removePrefix(`agent/${groupId}/connector/search-console/`);
        secrets.set(`agent/${groupId}/connector/visibility-search-console/oauth`, signedIn);
        // Visibility's own secrets, which go with it: its OpenRouter key and a sign-in it had under way.
        secrets.set(`agent/${groupId}/visibility/openrouter-key`, "sk-or-old");
        secrets.set("visibility-pending/openrouter/state-1", "{}");
        state.storage.kv.delete("search-console.given");
        // What the workspace's object does when it wakes after the release.
        await (instance as unknown as Inside).giveSearchConsoleAfterVisibility();
        expect(secrets.has(`agent/${groupId}/visibility/openrouter-key`)).toBe(false);
        expect(secrets.has("visibility-pending/openrouter/state-1")).toBe(false);
      });
      for (const agentId of [ann, ben]) {
        const views = (await call("bo", "GET", `/api/agents/${agentId}/connectors`)).body as { name: string; signedIn?: boolean }[];
        expect(views.find((each) => each.name === "search-console")).toMatchObject({ signedIn: true });
        await listTools(agentId, groupId);
        expect((await tool(agentId, groupId, "list_sites")).sites).toEqual([{ site: "https://acme.example/", permission: "siteOwner" }]);
      }

      // Only an Owner signs the workspace out, and then no agent of the workspace is signed in, and the old copy is gone.
      expect((await call("bo", "DELETE", `/api/agents/${ann}/connectors/search-console/sign-in`)).status).toBe(403);
      const out = await call("ada", "DELETE", `/api/agents/${ann}/connectors/search-console/sign-in`);
      expect(out.status).toBe(200);
      expect(out.body.find((each: { name: string }) => each.name === "search-console")).toMatchObject({ signedIn: false });
      expect((await call("ada", "GET", `/api/agents/${ben}/connectors`)).body.find((each: { name: string }) => each.name === "search-console")).toMatchObject({ signedIn: false });
      expect((await tool(ben, groupId, "list_sites")).error).toMatch(/not signed in to Google Search Console/);
      await runInDurableObject(stubOf(groupId), async (instance) => {
        const secrets = await (instance as unknown as Inside).secrets();
        expect(secrets.has(`agent/${groupId}/connector/visibility-search-console/oauth`)).toBe(false);
      });
    } finally {
      services.relayApps = { google: false, cloudflare: false };
    }
  });
});

describe("the jobs Visibility owned in the cloud, after it left", () => {
  it("go to the workspace's first agent, switched off, with a note, when the workspace's object wakes", async () => {
    const groupId = await workspace();
    const ann = await agentIn(groupId, "Ann");
    const ben = await agentIn(groupId, "Ben");
    const job = await call("ada", "POST", `/api/groups/${groupId}/jobs`, {
      name: "Daily SEO",
      schedule: { days: "every day", time: "07:00" },
      runner: ben,
      steps: [{ key: "look", kind: "task", title: "Look", instructions: "Call read_visibility and write what you find." }],
    });
    expect(job.status, JSON.stringify(job.body)).toBe(201);
    expect((await call("ada", "PUT", `/api/jobs/${job.body.id}/switch`, { on: true })).status).toBe(200);
    // As the step of the database's layout leaves it: the job switched off and waiting in jobs_from_visibility.
    await runInDurableObject(stubOf(groupId), async (instance) => {
      const inside = instance as unknown as { workspace: { store: { inTransaction<T>(work: () => T): T } & Record<string, any> }; afterVisibilityLeft(): void };
      const db = (inside.workspace.store as unknown as { db: { prepare(sql: string): { run(...values: unknown[]): unknown } } }).db;
      db.prepare(`INSERT INTO jobs_from_visibility (job_id, group_id) VALUES (?, ?)`).run(job.body.id, groupId);
      db.prepare(`UPDATE jobs SET enabled = 0 WHERE id = ?`).run(job.body.id);
      inside.afterVisibilityLeft();
    });
    const handed = (await call("ada", "GET", `/api/jobs/${job.body.id}`)).body as { on: boolean; agent: { id: string } | null; steps: { kind: string; instructions?: string }[] };
    expect(handed.on).toBe(false);
    expect(handed.agent?.id).toBe(ann);
    expect(handed.steps.find((step) => step.kind === "note")?.instructions).toBe("Visibility left Catervas. Check the steps before you switch this job on.");
  });
});
