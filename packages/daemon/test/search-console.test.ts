import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AgentView, GroupView, LibraryConnector } from "../src/index.js";
import { catalogOffered } from "../src/catalog.js";
import { SEARCH_CONSOLE_CONNECTOR, VISIBILITY_SIGN_IN, keepVisibilitySignIn } from "../src/search-console.js";
import { SEARCH_CONSOLE_SCOPE } from "../src/sign-in-limits.js";
import type { Secrets } from "../src/vault.js";
import { FakeGoogle } from "./fakes.js";
import { Client, boot, tempHome } from "./helpers.js";

/*
 * The Search Console connector (card kcard_0366a13b5e): Catervas answers an agent's Search Console tools itself, with
 * the sign-in of the workspace that holds the connector, against a stand-in for Google.
 */

const SITE = "sc-domain:harbourbakery.com";
const PREFIX = "https://shop.harbourbakery.com/";

let home: string;
let client: Client;
let google: FakeGoogle;
let connector: LibraryConnector;

const googleOptions = () => ({ google: { ...google.endpoints, serviceOrigin: google.origin, app: { clientId: google.clientId } } });

/** Approve a sign-in page on Google's stand-in as the given person, and give the page Catervas showed after it. */
async function approve(url: string, as: string): Promise<string> {
  const approved = await fetch(`${url}&login=${as}`, { redirect: "manual" });
  const location = approved.headers.get("location");
  if (!location) throw new Error(`Google's stand-in refused: ${await approved.text()}`);
  return (await fetch(location)).text();
}

async function signInWorkspace(on: Client, groupId: string, as: string): Promise<void> {
  const { url } = await on.call<{ url: string }>("POST", `/api/groups/${groupId}/connectors/search-console/sign-in`);
  expect(await approve(url, as)).toContain("Connected");
}

/** A workspace holding the connector, and a started agent in it. */
async function workspaceWithConnector(name: string): Promise<{ group: GroupView; agent: AgentView }> {
  const group = await client.call<GroupView>("POST", "/api/groups", { name });
  await client.call("POST", `/api/groups/${group.id}/connectors`, { connectorId: connector.id });
  const made = await client.createAgent({ start: false, groupId: group.id });
  const agent = await client.call<AgentView>("POST", `/api/agents/${made.id}/start`);
  return { group, agent };
}

/** What the agent's harness was told about its Search Console connector. */
async function given(on: Client, agentId: string): Promise<{ url: string; secret: string }> {
  const session = await on.newSession(agentId);
  const servers = JSON.parse(await on.ask(agentId, session.id, "connectors"));
  const server = servers.find((each: { url: string }) => each.url.endsWith("/search-console"));
  if (!server) throw new Error(`No Search Console connector in ${JSON.stringify(servers)}`);
  return { url: server.url, secret: server.headers[0].value };
}

let rpcId = 0;
async function rpc(to: { url: string; secret: string }, method: string, params: Record<string, unknown> = {}) {
  const response = await fetch(to.url, {
    method: "POST",
    headers: { authorization: to.secret, "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
  });
  return { status: response.status, body: (await response.json()) as any };
}

async function tool(to: { url: string; secret: string }, name: string, args: Record<string, unknown> = {}) {
  const { body } = await rpc(to, "tools/call", { name, arguments: args });
  const text = body.result.content[0].text as string;
  return body.result.isError ? { error: text } : JSON.parse(text);
}

beforeAll(async () => {
  google = new FakeGoogle();
  await google.start();
  for (const account of ["alice", "erin"]) {
    google.searchSites.set(account, [
      { siteUrl: SITE, permissionLevel: "siteOwner" },
      { siteUrl: PREFIX, permissionLevel: "siteFullUser" },
    ]);
  }
  google.searchSitemaps.set(PREFIX, ["https://shop.harbourbakery.com/sitemap.xml"]);
  google.inspectionAnswers.set("https://shop.harbourbakery.com/old", { verdict: "NEUTRAL", coverageState: "Crawled - currently not indexed" });
  home = tempHome();
  client = await boot(home, undefined, googleOptions());
  connector = await client.call("POST", "/api/connectors", { ...SEARCH_CONSOLE_CONNECTOR, url: `${google.origin}/webmasters/v3` });
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  await google.stop();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("Google Search Console in the library", () => {
  it("is offered once a Google app is ready, as a reading connector that Catervas answers itself", async () => {
    expect(catalogOffered(false).some((entry) => entry.name === "search-console")).toBe(false);
    const entry = catalogOffered(true).find((each) => each.name === "search-console");
    expect(entry?.connector).toMatchObject({ kind: "http", signIn: true, url: "https://www.googleapis.com/webmasters/v3", google: { scopes: [SEARCH_CONSOLE_SCOPE], service: "search-console" } });
    const offered = await client.call<Array<{ name: string }>>("GET", "/api/catalog");
    expect(offered.some((each) => each.name === "search-console")).toBe(true);
  });
});

describe("Google Search Console, answered by Catervas with the workspace's sign-in", () => {
  it("lists its reading tools before the workspace is signed in, and asks for Connect when one is used", async () => {
    const { agent } = await workspaceWithConnector("Not yet signed in");
    const to = await given(client, agent.id);
    const started = await rpc(to, "initialize", { protocolVersion: "2025-06-18" });
    expect(started.body.result.serverInfo.title).toBe("Google Search Console");
    const listed = await rpc(to, "tools/list");
    expect(listed.body.result.tools.map((each: { name: string }) => each.name)).toEqual(["list_sites", "query_search_analytics", "list_sitemaps", "inspect_url"]);
    expect(listed.body.result.tools.every((each: { annotations?: { readOnlyHint?: boolean } }) => each.annotations?.readOnlyHint === true)).toBe(true);
    const before = google.searchRequests.length;
    expect((await tool(to, "list_sites")).error).toMatch(/not signed in to search-console.*Press Connect/);
    expect(google.searchRequests.length).toBe(before);
  });

  it("signs the workspace in with reading Search Console only, and every agent there uses that one sign-in", async () => {
    const { group, agent } = await workspaceWithConnector("Shared sign-in");
    await signInWorkspace(client, group.id, "alice");
    expect(google.lastAsked?.get("scope")).toBe(SEARCH_CONSOLE_SCOPE);
    const second = await client.createAgent({ start: false, groupId: group.id });
    await client.call("POST", `/api/agents/${second.id}/start`);
    for (const id of [agent.id, second.id]) {
      expect(await tool(await given(client, id), "list_sites")).toEqual({
        sites: [
          { site: SITE, permission: "siteOwner" },
          { site: PREFIX, permission: "siteFullUser" },
        ],
      });
    }
    expect((await client.agent(agent.id)).connectors.find((each) => each.name === "search-console")).toMatchObject({ signedIn: true, inherited: true });
  });

  it("passes every option of a query to Google as asked, and gives back every row with its dimensions named", async () => {
    const { group, agent } = await workspaceWithConnector("Query");
    await signInWorkspace(client, group.id, "alice");
    const to = await given(client, agent.id);
    const answer = await tool(to, "query_search_analytics", {
      site: SITE,
      start_date: "2025-01-01",
      end_date: "2026-12-01",
      dimensions: ["query", "page"],
      type: "image",
      filters: [{ dimension: "country", operator: "equals", expression: "usa" }, { dimension: "query", expression: "sourdough" }],
      aggregation: "byPage",
      data_state: "all",
      row_limit: 25000,
      start_row: 50000,
    });
    const sent = google.searchRequests.at(-1)!;
    expect(sent.path).toBe(`/webmasters/v3/sites/${encodeURIComponent(SITE)}/searchAnalytics/query`);
    expect(sent.body).toEqual({
      startDate: "2025-01-01",
      endDate: "2026-12-01",
      dimensions: ["query", "page"],
      type: "image",
      dimensionFilterGroups: [
        {
          groupType: "and",
          filters: [
            { dimension: "country", operator: "equals", expression: "usa" },
            { dimension: "query", operator: "contains", expression: "sourdough" },
          ],
        },
      ],
      aggregationType: "byPage",
      dataState: "all",
      rowLimit: 25000,
      startRow: 50000,
    });
    expect(answer.rows[0]).toEqual({ query: "sourdough near me", clicks: 30, impressions: 300, ctr: 0.1, position: 9 });
    expect(answer.aggregation).toBe("byProperty");
    expect(answer.next_start_row).toBeUndefined();

    // A full page of rows says where to read on.
    const paged = await tool(to, "query_search_analytics", { site: SITE, start_date: "2026-11-01", end_date: "2026-11-02", dimensions: ["date"], row_limit: 2 });
    expect(paged.rows).toEqual([
      { date: "2026-11-01", clicks: 11, impressions: 110, ctr: 11 / 110, position: 10 },
      { date: "2026-11-02", clicks: 12, impressions: 120, ctr: 12 / 120, position: 10 },
    ]);
    expect(paged.next_start_row).toBe(2);

    // A day in another form is refused before Google is asked.
    const before = google.searchRequests.length;
    expect((await tool(to, "query_search_analytics", { site: SITE, start_date: "1 Nov", end_date: "2026-11-02" })).error).toMatch(/YYYY-MM-DD/);
    expect(google.searchRequests.length).toBe(before);
  });

  it("lists a site's sitemaps, with the site's address encoded, and inspects one page", async () => {
    const { group, agent } = await workspaceWithConnector("Sitemaps and pages");
    await signInWorkspace(client, group.id, "alice");
    const to = await given(client, agent.id);
    const sitemaps = await tool(to, "list_sitemaps", { site: PREFIX });
    expect(google.searchRequests.at(-1)!.path).toBe(`/webmasters/v3/sites/${encodeURIComponent(PREFIX)}/sitemaps`);
    expect(sitemaps.sitemaps).toEqual([{ path: "https://shop.harbourbakery.com/sitemap.xml", type: "sitemap", isPending: false }]);

    const inspected = await tool(to, "inspect_url", { site: PREFIX, url: "https://shop.harbourbakery.com/old" });
    expect(google.inspected.at(-1)).toEqual({ inspectionUrl: "https://shop.harbourbakery.com/old", siteUrl: PREFIX });
    expect(inspected.indexStatusResult).toMatchObject({ verdict: "NEUTRAL", coverageState: "Crawled - currently not indexed" });
    expect(inspected.inspectionResultLink).toContain("search.google.com");
  });

  it("renews the hourly key when Google refuses it, and passes Google's own words on with a refusal", async () => {
    const { group, agent } = await workspaceWithConnector("Renewal");
    await signInWorkspace(client, group.id, "erin");
    const to = await given(client, agent.id);
    google.expireAccess();
    const renewals = google.renewals;
    expect((await tool(to, "list_sites")).sites).toHaveLength(2);
    expect(google.renewals).toBe(renewals + 1);

    const refused = await tool(to, "query_search_analytics", { site: "https://someone-else.example/", start_date: "2026-11-01", end_date: "2026-11-02" });
    expect(refused.error).toMatch(/no permission for that site.*Google said: User does not have sufficient permission/);
  });

  it("refuses a request that does not carry the agent's own secret", async () => {
    const { agent } = await workspaceWithConnector("Secret");
    const to = await given(client, agent.id);
    expect((await rpc({ url: to.url, secret: "Bearer not-the-secret" }, "tools/list")).status).toBe(401);
  });
});

describe("a workspace's Search Console sign-in from Visibility, which left Catervas", () => {
  it("becomes the sign-in of the workspace's Search Console connector at the next start, so nobody signs in again", async () => {
    const restartHome = tempHome();
    const options = { ...googleOptions(), searchConsoleUrl: `${google.origin}/webmasters/v3` };
    let daemon = await boot(restartHome, undefined, options);
    const vault = () => (daemon.daemon.manager as unknown as { vault: Secrets }).vault;
    try {
      // A workspace that Visibility signed in to Search Console, as it was before Visibility left: a real Google
      // sign-in, kept only under Visibility's old name, and no connector.
      const group = await daemon.call<GroupView>("POST", "/api/groups", { name: "Visibility first" });
      const shelved = await daemon.call<LibraryConnector>("POST", "/api/connectors", { ...SEARCH_CONSOLE_CONNECTOR, url: `${google.origin}/webmasters/v3` });
      await daemon.call("POST", `/api/groups/${group.id}/connectors`, { connectorId: shelved.id });
      await signInWorkspace(daemon, group.id, "alice");
      const signedIn = vault().get(`agent/${group.id}/connector/search-console/oauth`)!;
      expect(signedIn).toBeDefined();
      await daemon.call("DELETE", `/api/groups/${group.id}/connectors/search-console`);
      vault().removePrefix(`agent/${group.id}/connector/search-console/`);
      vault().set(`agent/${group.id}/connector/${VISIBILITY_SIGN_IN}/oauth`, signedIn);
      // Visibility's own secrets, which go with it.
      vault().set(`agent/${group.id}/visibility/openrouter-key`, "sk-or-old");
      vault().set(`agent/${group.id}/visibility/wordpress/person_1`, JSON.stringify({ user: "ada", password: "old" }));
      await daemon.daemon.close();

      daemon = await boot(restartHome, undefined, options);
      const after = (await daemon.call<GroupView[]>("GET", "/api/groups")).find((each) => each.id === group.id)!;
      expect(after.connectors.map((each) => each.name)).toContain("search-console");
      expect(vault().has(`agent/${group.id}/visibility/openrouter-key`)).toBe(false);
      expect(vault().has(`agent/${group.id}/visibility/wordpress/person_1`)).toBe(false);
      const made = await daemon.createAgent({ start: false, groupId: group.id });
      await daemon.call("POST", `/api/agents/${made.id}/start`);
      expect((await daemon.agent(made.id)).connectors.find((each) => each.name === "search-console")).toMatchObject({ signedIn: true });
      const asked = google.searchRequests.length;
      expect((await tool(await given(daemon, made.id), "list_sites")).sites).toHaveLength(2);
      expect(google.searchRequests.length).toBe(asked + 1);

      // Signing the workspace out ends the sign-in and the old copy Visibility kept, so nothing can copy it back.
      await daemon.call("DELETE", `/api/groups/${group.id}/connectors/search-console/sign-in`);
      expect(vault().has(`agent/${group.id}/connector/search-console/oauth`)).toBe(false);
      expect(vault().has(`agent/${group.id}/connector/${VISIBILITY_SIGN_IN}/oauth`)).toBe(false);

      // A third start changes nothing: the workspace keeps one connector.
      await daemon.destroyAll();
      await daemon.daemon.close();
      daemon = await boot(restartHome, undefined, options);
      const again = (await daemon.call<GroupView[]>("GET", "/api/groups")).find((each) => each.id === group.id)!;
      expect(again.connectors.filter((each) => each.name === "search-console")).toHaveLength(1);
    } finally {
      await daemon.destroyAll();
      await daemon.daemon.close();
      fs.rmSync(restartHome, { recursive: true, force: true });
    }
  });

  it("is copied once, and never over a sign-in the connector already has", () => {
    const kept = new Map<string, string>();
    const secrets: Secrets = {
      get: (name) => kept.get(name),
      has: (name) => kept.has(name),
      set: (name, value) => void kept.set(name, value),
      removePrefix: (prefix) => {
        for (const name of [...kept.keys()]) if (name.startsWith(prefix)) kept.delete(name);
      },
    };
    const old = "agent/grp_a/connector/visibility-search-console/oauth";
    const key = "agent/grp_a/connector/search-console/oauth";
    // Nothing to copy: nothing is marked, so a later Visibility sign-in is still copied.
    expect(keepVisibilitySignIn(secrets, "grp_a")).toBe(false);
    kept.set(old, "visibility-sign-in");
    expect(keepVisibilitySignIn(secrets, "grp_a")).toBe(true);
    expect(kept.get(key)).toBe("visibility-sign-in");
    expect(kept.get(old)).toBe("visibility-sign-in");
    // The person signs the connector in again later: the next start keeps that newer sign-in.
    kept.set(key, "newer-sign-in");
    expect(keepVisibilitySignIn(secrets, "grp_a")).toBe(false);
    expect(kept.get(key)).toBe("newer-sign-in");
    // A connector removed after the copy is not given the old sign-in again.
    secrets.removePrefix("agent/grp_a/connector/search-console/");
    expect(keepVisibilitySignIn(secrets, "grp_a")).toBe(false);
    expect(kept.has(key)).toBe(false);
    // A workspace whose connector already had its own sign-in is never overwritten, even on the first start.
    kept.set("agent/grp_b/connector/visibility-search-console/oauth", "old");
    kept.set("agent/grp_b/connector/search-console/oauth", "own");
    expect(keepVisibilitySignIn(secrets, "grp_b")).toBe(false);
    expect(kept.get("agent/grp_b/connector/search-console/oauth")).toBe("own");
  });
});
