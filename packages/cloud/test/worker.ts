import { DurableObject } from "cloudflare:workers";
import { StandInPeople } from "../../daemon/src/sockets.js";
import { containerCeiling } from "../src/sockets.js";
import { cloudWorker } from "../src/worker.js";
import { WorkspaceObject as CloudWorkspaceObject, type WorkspacePieces } from "../src/workspace-object.js";
import type { PriceTable } from "../src/spending.js";
import { AgentObject, AGENT_TIMINGS, type AgentPieces } from "../src/agent-object.js";
import { StandInBox } from "./stand-in-box.js";
export { AgentFiles } from "../src/agent-files.js";
export { ContainerCountObject } from "../src/container-count.js";
import { ConversationBoxObject, type ConversationBoxPieces } from "../src/conversation-box.js";
import { AgentProxy } from "../src/proxy.js";

/** The calls the test proxy sent on, and the answer the stand-in internet gives the next one. */
export const internet = {
  sent: [] as { url: string; headers: Record<string, string>; body: string }[],
  answer: (_request: Request): Response => new Response("ok"),
};

/** The proxy, with a stand-in for the internet: what it sends on is kept, and answered by `internet.answer`. */
export class TestAgentProxy extends AgentProxy {
  protected override async send(request: Request): Promise<Response> {
    const body = request.body ? await request.text() : "";
    internet.sent.push({ url: request.url, headers: Object.fromEntries(request.headers), body });
    return internet.answer(request);
  }
}

/** What the tests change for every agent's object: the image's version, as after a release, and the idle time. */
export const agentSettings = { chatContainers: false, imageVersion: "v1", idleMs: 1_000 as number | undefined, subscriptions: true, waitRetryMs: 60_000, waitLimitMs: 3_600_000, longestAwakeMs: undefined as number | undefined, backgroundMs: undefined as number | undefined, boxSaveMs: 3_000, sleepSavesMs: undefined as number | undefined };

/** The cap on agents awake in each workspace of `WorkspaceObject`, the binding agents use. None unless a test sets one. */
export const workspaceCaps: { workspace?: number; organisation?: number } = {};

/**
 * Stand-ins for GitHub and for a connector's service with a browser sign-in, which the agents' objects reach in
 * place of the internet. What they were sent is kept in `services.seen`.
 */
export const services = {
  seen: [] as { url: string; authorization: string | null; userAgent: string | null }[],
  /** The key each call to the keyed service carried, in whichever header it came. */
  keyed: [] as (string | null)[],
  /** The tools the stand-in Memory connector was called with, in order. */
  levelsCalls: [] as string[],
  tokenAsks: 0,
  /** The models the stand-in model provider lists for a key, by the key; a key not here is refused. */
  models: {} as Record<string, string[]>,
  /** The keys the model provider was asked about, in order. */
  modelKeysAsked: [] as string[],
  /** What OpenRouter's key exchange was sent, in order. */
  openRouterAsks: [] as { code: string; code_verifier: string; code_challenge_method: string }[],
  /** What Catervas's stand-in sign-in relay offers, and the hand-overs it was asked to collect. */
  relayApps: { google: false, cloudflare: false } as Record<string, boolean>,
  relayCollects: [] as { code: string; verifier: string }[],
  /**
   * A person's Cloudflare account for email with a workspace's own domains: its domains, mail records, forward
   * addresses and rules.
   */
  cloudflare: {
    zones: [{ id: "zone-acme", name: "acme.com", account: { id: "acct-1", name: "Acme" } }],
    mx: new Map<string, string[]>(),
    rules: new Map<string, { zone: string; address: string; forwardTo: string }>(),
    destinations: new Map<string, { email: string; verified: string | null }>(),
    calls: [] as string[],
  },
  /** The Catervas mail Worker at mail.catervas.com: each mailbox's key, push address and Catervas address, and the emails waiting. */
  mail: {
    boxes: new Map<string, { key: string; push: string | null; address: string }>(),
    waiting: new Map<string, { tag: string; to: string; from: string; at: number; raw: string }>(),
  },
  /** The stand-in WordPress site's account checks, by the user name and password they carried. */
  wordpressChecks: [] as string[],
  /** The calls to the stand-in Search Console, as "METHOD path". */
  searchAsks: [] as string[],
  /** How many answers the stand-in OpenRouter gave. */
  openRouterChats: 0,
  /** What Visibility's Publish asked of the stand-in repository acme/docs, as "METHOD path". */
  gitHubWrites: [] as string[],
};

async function standInServices(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const request = new Request(input, init);
  const url = new URL(request.url);
  services.seen.push({ url: request.url, authorization: request.headers.get("authorization"), userAgent: request.headers.get("user-agent") });
  const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => Response.json(body, { status, headers });
  if (url.host === "github.test") {
    if (url.pathname === "/login/device/code") return json({ device_code: "device-1", user_code: "ABCD-1234", verification_uri: "https://github.test/login/device", interval: 0, expires_in: 900 });
    if (url.pathname === "/login/oauth/access_token") {
      const form = new URLSearchParams(await request.text());
      if (form.get("grant_type") === "refresh_token") {
        if (form.get("client_secret") !== "stand-in-secret" || form.get("refresh_token") !== "ghr_standInRenewal") return json({ error: "bad_refresh_token" });
        return json({ access_token: "ghu_standInRenewedToken", refresh_token: "ghr_standInRenewal", expires_in: 28800 });
      }
      return json(++services.tokenAsks < 2 ? { error: "authorization_pending" } : { access_token: "ghu_standInTokenFromTheDeviceFlow", refresh_token: "ghr_standInRenewal", expires_in: 28800 });
    }
  }
  if (url.host === "api.anthropic.com" && url.pathname === "/v1/models") {
    const key = request.headers.get("x-api-key") ?? "";
    services.modelKeysAsked.push(key);
    const ids = services.models[key];
    if (!ids) return json({ type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } }, 401);
    return json({ data: ids.map((id) => ({ type: "model", id, display_name: id })), has_more: false });
  }
  if (url.host === "api.github.test" && url.pathname === "/user") return json({ login: "ada-on-github" });
  // The repositories the stand-in account reaches through Catervas's GitHub app, and that app's installation.
  if (url.host === "api.github.test" && url.pathname === "/user/repos") {
    return json([
      { full_name: "Ada/Site", private: false },
      { full_name: "ada/api", private: true },
      { full_name: "acme/docs", private: false },
    ]);
  }
  if (url.host === "api.github.test" && url.pathname === "/user/installations") return json({ installations: [{ app_slug: "catervas" }] });
  // The repository acme/docs, where Visibility's Publish opens a pull request with one new file.
  if (url.host === "api.github.test" && url.pathname.startsWith("/repos/acme/docs")) {
    if (request.headers.get("authorization") !== "Bearer ghu_standInTokenFromTheDeviceFlow") return json({ message: "Bad credentials" }, 401);
    const rest = url.pathname.slice("/repos/acme/docs".length);
    services.gitHubWrites.push(`${request.method} ${rest}`);
    if (rest === "" && request.method === "GET") return json({ default_branch: "main" });
    if (rest === "/git/ref/heads/main") return json({ object: { sha: "0123abcd" } });
    if (rest === "/git/refs" && request.method === "POST") return json({ ref: "made" }, 201);
    if (rest.startsWith("/contents/") && request.method === "PUT") return json({ content: {} }, 201);
    if (rest === "/pulls" && request.method === "POST") return json({ number: 7, html_url: "https://github.test/acme/docs/pull/7" }, 201);
    if (rest === "/pulls/7") return json({ number: 7, state: "open", merged: false, html_url: "https://github.test/acme/docs/pull/7" });
  }
  // OpenRouter's key exchange: a key for the code "good-code" with any secret, which the test checks separately.
  if (url.host === "openrouter.test" && url.pathname === "/api/v1/auth/keys" && request.method === "POST") {
    const asked = (await request.json()) as { code: string; code_verifier: string; code_challenge_method: string };
    services.openRouterAsks.push(asked);
    if (asked.code !== "good-code") return json({ error: "bad code" }, 403);
    return json({ key: "sk-or-v1-stand-in-openrouter-key" });
  }
  // Catervas's sign-in relay: what it offers, and the hand-over of a finished sign-in with Google's own answer.
  if (url.host === "auth.catervas.com" && url.pathname === "/apps") return json({ microsoft: false, slack: false, github: null, ...services.relayApps });
  if (url.host === "auth.catervas.com" && url.pathname === "/collect" && request.method === "POST") {
    const asked = (await request.json()) as { code: string; verifier: string };
    services.relayCollects.push(asked);
    if (asked.code !== "relay-code") return json({ relayError: "This sign-in has expired, or was already collected." }, 404);
    return json({ access_token: "ya29.stand-in-google", refresh_token: "1//stand-in-renewal", expires_in: 3600, scope: "https://www.googleapis.com/auth/webmasters.readonly" }, 200, { "x-catervas-relay": "provider" });
  }
  if (url.host === "api.cloudflare.com") return standInCloudflare(request, url);
  // The Catervas mail Worker, with one mailbox for each workspace.
  if (url.host === "mail.catervas.com") {
    const mail = services.mail;
    if (url.pathname === "/mailboxes" && request.method === "POST") {
      const asked = (await request.json()) as { push?: string };
      // A tag of 32 lowercase letters, as the real Worker makes them from base32.
      const tag = `tag${[...String(mail.boxes.size + 1)].map((digit) => "abcdefghij"[Number(digit)]).join("")}`.padEnd(32, "z");
      const key = `key-${tag}`;
      mail.boxes.set(tag, { key, push: asked.push ?? null, address: `in+${tag}@in.catervas.com` });
      return json({ tag, address: `in+${tag}@in.catervas.com`, key }, 201);
    }
    const [, tag, ...rest] = url.pathname.match(/^\/m\/([a-z2-7]{32})(\/.*)$/) ?? [];
    const box = tag ? mail.boxes.get(tag) : undefined;
    if (!box || request.headers.get("authorization") !== `Bearer ${box.key}`) return new Response("Not allowed.", { status: 401 });
    const path = rest.join("");
    if (path === "/" && request.method === "DELETE") {
      mail.boxes.delete(tag!);
      return new Response(null, { status: 204 });
    }
    if (path === "/mail") return json([...mail.waiting.entries()].filter(([, each]) => each.tag === tag).map(([id, each]) => ({ id, at: each.at, to: each.to, from: each.from, size: each.raw.length })));
    const id = path.match(/^\/mail\/([\w-]+)$/)?.[1];
    const each = id ? mail.waiting.get(id) : undefined;
    if (!id || !each || each.tag !== tag) return new Response("No such email.", { status: 404 });
    if (request.method === "DELETE") {
      mail.waiting.delete(id);
      return new Response(null, { status: 204 });
    }
    return new Response(each.raw, { headers: { "content-type": "message/rfc822", "x-to": each.to, "x-from": each.from, "x-at": String(each.at) } });
  }
  // Google's Search Console for the stand-in Google sign-in: one site, three searches, two pages, every page indexed.
  if (url.host === "www.googleapis.com" && url.pathname.startsWith("/webmasters/v3/")) {
    services.searchAsks.push(`${request.method} ${url.pathname}`);
    if (request.headers.get("authorization") !== "Bearer ya29.stand-in-google") return json({ error: { code: 401, message: "Request had invalid authentication credentials." } }, 401);
    const rest = url.pathname.slice("/webmasters/v3/".length);
    if (rest === "sites") return json({ siteEntry: [{ siteUrl: "https://acme.example/", permissionLevel: "siteOwner" }] });
    if (/^sites\/[^/]+\/sitemaps$/.test(rest)) return json({});
    if (/^sites\/[^/]+\/searchAnalytics\/query$/.test(rest) && request.method === "POST") {
      const sent = (await request.json()) as { startDate: string; endDate: string; dimensions?: string[] };
      const dimension = sent.dimensions?.[0];
      if (dimension === "date") {
        const rows = [];
        for (let day = sent.startDate; day <= sent.endDate; day = new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)) {
          rows.push({ keys: [day], clicks: 12, impressions: 120, ctr: 0.1, position: 9 });
        }
        return json({ rows });
      }
      const keys = dimension === "query" ? ["acme tea", "green tea online", "tea gifts"] : dimension === "country" ? ["usa", "gbr"] : dimension === "device" ? ["MOBILE", "DESKTOP"] : ["https://acme.example/", "https://acme.example/shop"];
      return json({ rows: keys.map((key, index) => ({ keys: [key], clicks: 30 - 10 * index, impressions: 300 - 50 * index, ctr: 0.1, position: index === 0 ? 9 : 3 + index })) });
    }
    return json({ error: { code: 404, message: "Not Found" } }, 404);
  }
  if (url.host === "searchconsole.googleapis.com" && url.pathname === "/v1/urlInspection/index:inspect") {
    return json({ inspectionResult: { inspectionResultLink: "https://search.google.com/x", indexStatusResult: { verdict: "PASS", coverageState: "Submitted and indexed", lastCrawlTime: "2026-12-01T10:00:00Z" } } });
  }
  // OpenRouter's models and answers, for Visibility's questions to AI assistants.
  if (url.host === "openrouter.test" && url.pathname === "/api/v1/models") {
    return json({ data: [
      { id: "openai/gpt-chat-latest", pricing: { prompt: "0.000005", completion: "0.00003", web_search: "0.01" } },
      { id: "google/gemini-3.8-flash", pricing: { prompt: "0.000000825", completion: "0.000004125", web_search: "0.014" } },
      { id: "anthropic/claude-sonnet-5.5", pricing: { prompt: "0.000002", completion: "0.00001", web_search: "0.01" } },
      { id: "perplexity/sonar", pricing: { prompt: "0.000001", completion: "0.000001", web_search: "0.005" } },
    ] });
  }
  if (url.host === "openrouter.test" && url.pathname === "/api/v1/chat/completions" && request.method === "POST") {
    if (request.headers.get("authorization") !== "Bearer sk-or-v1-stand-in-openrouter-key") return json({ error: { code: 401, message: "No auth credentials found" } }, 401);
    services.openRouterChats++;
    return json({
      choices: [{ message: { role: "assistant", content: "Acme Tea is a good choice; Other Tea is popular too.", annotations: [{ type: "url_citation", url_citation: { url: "https://acme.example/shop", title: "Shop", content: "...", start_index: 0, end_index: 1 } }] } }],
      usage: { prompt_tokens: 10, completion_tokens: 10, cost: 0.001 },
    });
  }
  // A WordPress site with application passwords, and the account Ada approves on it.
  if (url.host === "wp.test" && url.pathname === "/wp-json/") {
    return json({ authentication: { "application-passwords": { endpoints: { authorization: "https://wp.test/wp-admin/authorize-application.php" } } } });
  }
  if (url.host === "wp.test" && url.pathname === "/wp-json/wp/v2/users/me") {
    const given = atob((request.headers.get("authorization") ?? "").replace(/^Basic /, ""));
    services.wordpressChecks.push(given);
    if (given !== "ada:abcdefghijklmnopqrstuvwx") return json({ code: "incorrect_password" }, 401);
    return json({ name: "Ada Writer", slug: "ada", roles: ["author"], capabilities: { publish_posts: true } });
  }
  // A service of a person's own that takes a key rather than a browser sign-in, in the header its maker names.
  if (url.host === "keyed.test" && url.pathname === "/mcp") {
    const given = request.headers.get("x-api-key") ?? request.headers.get("authorization");
    services.keyed.push(given);
    if (given !== "keyed-service-key" && given !== "Bearer keyed-service-key") return json({ error: "no key" }, 401);
    return json({ jsonrpc: "2.0", id: 1, result: { tools: [{ name: "lookup" }] } });
  }
  // A service that registers only programs coming back to an address it approved, and takes Catervas's published
  // description instead, as Vercel does (10 December 2026). Its code is good only for the description's own return.
  if (url.host === "described.test") {
    if (url.pathname === "/mcp") {
      if (request.headers.get("authorization") !== "Bearer described-token") {
        return json({ error: "signed out" }, 401, { "www-authenticate": 'Bearer resource_metadata="https://described.test/.well-known/oauth-protected-resource"' });
      }
      return json({ jsonrpc: "2.0", id: 1, result: { tools: [{ name: "deployments" }] } });
    }
    if (url.pathname === "/.well-known/oauth-protected-resource") return json({ authorization_servers: ["https://described.test"] });
    if (url.pathname === "/.well-known/oauth-authorization-server") {
      return json({
        authorization_endpoint: "https://described.test/authorize",
        token_endpoint: "https://described.test/token",
        registration_endpoint: "https://described.test/register",
        client_id_metadata_document_supported: true,
      });
    }
    if (url.pathname === "/register") {
      return json({ error: "invalid_redirect_uri", error_description: "The provided redirect URIs are not approved for use by this authorization server." }, 400);
    }
    if (url.pathname === "/token") {
      const form = await request.formData();
      if (form.get("client_id") !== "https://catervas.com/oauth/client.json" || form.get("redirect_uri") !== "https://catervas.test/api/oauth/return") {
        return json({ error: "invalid_grant" }, 400);
      }
      return json({ access_token: "described-token", expires_in: 3600 });
    }
  }
  // A stand-in Memory connector that needs no sign-in, for the levels of access: it lists its tools and does each call.
  if (url.host === "levels.test" && url.pathname === "/mcp") {
    const message = (await request.json().catch(() => ({}))) as { id?: number; method?: string; params?: { name?: string } };
    if (message.method === "tools/list") {
      const tools = ["read_graph", "create_entities", "delete_entities", "mystery_tool"].map((name) => ({ name, description: `The ${name} tool.` }));
      return json({ jsonrpc: "2.0", id: message.id ?? 1, result: { tools } });
    }
    if (message.method === "tools/call") {
      services.levelsCalls.push(message.params?.name ?? "");
      return json({ jsonrpc: "2.0", id: message.id ?? 1, result: { content: [{ type: "text", text: `did ${message.params?.name}` }] } });
    }
    return json({ jsonrpc: "2.0", id: message.id ?? 1, result: {} });
  }
  if (url.host === "mcp.test") {
    if (url.pathname === "/mcp") {
      if (request.headers.get("authorization") !== "Bearer service-token-1") {
        return json({ error: "signed out" }, 401, { "www-authenticate": 'Bearer resource_metadata="https://mcp.test/.well-known/oauth-protected-resource"' });
      }
      return json({ jsonrpc: "2.0", id: 1, result: { tools: [{ name: "forecast" }] } });
    }
    if (url.pathname === "/.well-known/oauth-protected-resource") return json({ authorization_servers: ["https://mcp.test"] });
    if (url.pathname === "/.well-known/oauth-authorization-server") {
      return json({ authorization_endpoint: "https://mcp.test/authorize", token_endpoint: "https://mcp.test/token", registration_endpoint: "https://mcp.test/register" });
    }
    if (url.pathname === "/register") return json({ client_id: "catervas-client" });
    if (url.pathname === "/token") return json({ access_token: "service-token-1", expires_in: 3600 });
  }
  return new Response("There is no stand-in service at this address.", { status: 404 });
}

/** A person's Cloudflare account, as far as email with a workspace's own domains reaches it. */
async function standInCloudflare(request: Request, url: URL): Promise<Response> {
  const account = services.cloudflare;
  const parts = url.pathname.replace("/client/v4", "").split("/").filter(Boolean);
  account.calls.push(`${request.method} /${parts.join("/")}`);
  const ok = (result: unknown) => Response.json({ success: true, errors: [], result });
  const refused = (status: number, message: string) => Response.json({ success: false, errors: [{ code: status, message }], result: null }, { status });
  if (request.headers.get("authorization") !== "Bearer ya29.stand-in-google") return refused(401, "Invalid access token");
  if (parts[0] === "zones" && parts.length === 1) return ok(account.zones);
  if (parts[0] === "zones" && parts[2] === "dns_records") {
    const name = url.searchParams.get("name.exact")!;
    return ok((account.mx.get(name) ?? []).map((content) => ({ name, content, type: "MX" })));
  }
  if (parts[0] === "zones" && parts[2] === "email" && parts[4] === "dns" && request.method === "POST") {
    const { name } = (await request.json()) as { name: string };
    account.mx.set(name, ["route1.mx.cloudflare.net", "route2.mx.cloudflare.net"]);
    return ok([]);
  }
  if (parts[0] === "zones" && parts[4] === "rules" && parts.length === 5 && request.method === "GET") {
    return ok([...account.rules.entries()].filter(([, rule]) => rule.zone === parts[1]).map(([id, rule]) => ({ id, matchers: [{ type: "literal", field: "to", value: rule.address }], actions: [{ type: "forward" }] })));
  }
  if (parts[0] === "zones" && parts[4] === "rules" && request.method === "POST") {
    const rule = (await request.json()) as { matchers: Array<{ value: string }>; actions: Array<{ type: string; value: string[] }> };
    const forwardTo = rule.actions[0]!.value[0]!;
    // Cloudflare refuses a forward rule to an address nobody confirmed (code 2054).
    if (![...account.destinations.values()].some((each) => each.email === forwardTo && each.verified)) return refused(400, "Destination address not verified.");
    const id = `rule-${account.rules.size + 1}`;
    account.rules.set(id, { zone: parts[1]!, address: rule.matchers[0]!.value, forwardTo });
    return ok({ id });
  }
  if (parts[0] === "accounts" && parts[2] === "email" && parts[4] === "addresses") {
    const shaped = (id: string, each: { email: string; verified: string | null }) => ({ id, email: each.email, verified: each.verified });
    if (parts.length === 5 && request.method === "GET") return ok([...account.destinations.entries()].map(([id, each]) => shaped(id, each)));
    if (parts.length === 5 && request.method === "POST") {
      const { email } = (await request.json()) as { email: string };
      const id = `dest-${account.destinations.size + 1}`;
      account.destinations.set(id, { email, verified: null });
      return ok(shaped(id, account.destinations.get(id)!));
    }
    const found = account.destinations.get(parts[5]!);
    if (!found) return refused(404, "No such address.");
    if (request.method === "DELETE") {
      account.destinations.delete(parts[5]!);
      return ok(null);
    }
    return ok(shaped(parts[5]!, found));
  }
  return refused(404, `The stand-in does not know ${request.method} ${url.pathname}.`);
}

/** An agent's object with a stand-in container in the same process, and its times made short for the tests. */
export class TestAgentObject extends AgentObject {
  /** Off, as in every deployment that does not switch it on, unless a test turns it on. */
  protected override chatContainers(): boolean {
    return agentSettings.chatContainers && this.env.CONVERSATION_BOXES !== undefined;
  }

  /** The hand-overs of the container's outgoing calls, for the test that compares them with the old code. */
  async outboundForTest() {
    const self = this as unknown as { outboundRoutes(): Promise<unknown>; exports(): unknown };
    // The tests' Worker exports no entrypoint named AgentProxy, so a deployment's exports are stood in for here.
    const stand = { AgentFiles: () => ({}), AgentProxy: () => ({}) };
    const own = Object.getOwnPropertyDescriptor(self, "exports");
    Object.defineProperty(self, "exports", { value: () => stand, configurable: true });
    try {
      return await self.outboundRoutes();
    } finally {
      if (own) Object.defineProperty(self, "exports", own);
      else delete (self as { exports?: unknown }).exports;
    }
  }

  protected override pieces(): AgentPieces {
    return {
      ...super.pieces(),
      box: StandInBox.for(this.ctx.id.toString(), this.env.FILES),
      harness: { id: "claude-code", command: "stand-in", args: [], env: {}, askMode: { option: "mode", value: "ask" } },
      env: () => ({ ANTHROPIC_API_KEY: "stand-in" }),
      limits: { check: async () => ({ allowed: true }), idleTime: async () => agentSettings.idleMs },
      get imageVersion() {
        return agentSettings.imageVersion;
      },
      snapshots: true,
      get subscriptions() {
        return agentSettings.subscriptions;
      },
      keepSaves: 2,
      // As where the proxy adds the keys: the agents are given Catervas's own tools through it.
      keysOutside: true,
      send: standInServices,
      timings: {
        ...AGENT_TIMINGS,
        lookMs: 150,
        idleMs: 60_000,
        projectSaveMs: 400,
        bootMs: 2_000,
        stopMs: 500,
        boxCallMs: 1_000,
        get boxSaveMs() {
          return agentSettings.boxSaveMs;
        },
        get sleepSavesMs() {
          return agentSettings.sleepSavesMs;
        },
        get backgroundMs() {
          return agentSettings.backgroundMs;
        },
        memoryFullMs: 600,
        get waitRetryMs() {
          return agentSettings.waitRetryMs;
        },
        get waitLimitMs() {
          return agentSettings.waitLimitMs;
        },
        get longestAwakeMs() {
          return agentSettings.longestAwakeMs;
        },
      },
    };
  }
}

/** What the tests change for each conversation's own container: how often its project folder is saved, and looked at. */
export const conversationBoxSettings = { projectSaveMs: 60_000, lookMs: 150 };

/** A conversation's own container, as the tests run it: a stand-in box kept by the object's id, looked at often. */
export class TestConversationBoxObject extends ConversationBoxObject {
  protected override pieces(): ConversationBoxPieces {
    return {
      box: StandInBox.for(this.ctx.id.toString(), this.env.FILES),
      bootMs: 2_000,
      saveMs: 3_000,
      keepSaves: 2,
      get lookMs() {
        return conversationBoxSettings.lookMs;
      },
      callMs: 1_000,
      get projectSaveMs() {
        return conversationBoxSettings.projectSaveMs;
      },
    };
  }
}

/** An empty object, one for each of the tests every host must pass, whose database the test uses. */
export class HostTestObject extends DurableObject {}

/** Made-up prices for the tests, in dollars for a million tokens. A deployment gives the real ones. */
export const TEST_PRICES: PriceTable = {
  "model-small": { input: 1, output: 5, cacheWrite: 1.25, cacheRead: 0.1 },
  "model-large": { input: 10, output: 50, cacheWrite: 12.5, cacheRead: 1 },
};

/** A workspace's object as a deployment plugs its prices in. */
export class WorkspaceObject extends CloudWorkspaceObject {
  protected override pieces(): WorkspacePieces {
    return { ...super.pieces(), prices: TEST_PRICES, containerCaps: workspaceCaps, send: standInServices };
  }
}

/** A workspace's object as a deployment would plug its own limit in: here, two containers awake at once. */
export class CeilingWorkspaceObject extends CloudWorkspaceObject {
  protected override pieces(): WorkspacePieces {
    return { ...super.pieces(), limits: containerCeiling(2) };
  }
}

/** The organisation of each workspace that `CappedWorkspaceObject` counts together, by the workspace's id. */
export const organisations: Record<string, string> = {};

/** A workspace's object with caps of its own: two containers awake in a workspace, three in an organisation. */
export class CappedWorkspaceObject extends CloudWorkspaceObject {
  protected override pieces(): WorkspacePieces {
    return { ...super.pieces(), containerCaps: { workspace: 2, organisation: 3 }, organisationOf: async (groupId) => organisations[groupId] ?? null };
  }
}

/** The Worker, with the stand-in people of the tests in place of a sign-in. */
/** The first Owners of the test deployment, by person id. Null, as in most tests, lets everyone make and invite. */
export const invitedPhase: { firstOwners: Set<string> | null; startsAlone: boolean } = { firstOwners: null, startsAlone: false };

export default cloudWorker({
  firstOwner: (person) => invitedPhase.firstOwners === null || invitedPhase.firstOwners.has(person.id),
  get startsAlone() {
    return invitedPhase.startsAlone;
  },
  identity: new StandInPeople({
    ada: { email: "ada@example.com", name: "Ada" },
    bo: { email: "bo@example.com", name: "Bo" },
    cy: { email: "cy@example.com", name: "Cy" },
    // A new person, who signs in only in the test of an invitation to Catervas Cloud.
    dee: { email: "dee@example.com", name: "Dee" },
  }),
});
