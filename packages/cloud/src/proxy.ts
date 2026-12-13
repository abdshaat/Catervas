import { WorkerEntrypoint } from "cloudflare:workers";
import { CONNECTOR_CONVERSATION_PARAM } from "@catervas/core";
import type { ModelUse } from "./spending.js";
import type { CloudEnv } from "./workspace-object.js";
import { trace } from "./trace.js";
import { modelRefusedWords, refusedModel } from "./model-choices.js";
import { CENTER_WORDS, restAfter } from "./model-center-cloud.js";

/**
 * Where a container's outgoing call was handed to the proxy, as the agent's object said when it handed it:
 * - `model`: the model provider, where the workspace's model key is put in, and what the call used is counted;
 * - `github`: GitHub, where the agent's GitHub token is put in;
 * - `tools`: Catervas's own tools for agents, at `http://catervas.internal`, passed to the workspace's object;
 * - `keyed`: a service a connector program calls, whose stand-in key is swapped for the one kept in the vault;
 * - `open`: an address an Owner let a locked agent reach, passed on untouched;
 * - `chatgpt` and `openrouter`: a ChatGPT plan or an OpenRouter key of the workspace's Model center, put in on each call
 *   in place of the stand-in the container holds.
 */
export type ProxyRoute = "model" | "github" | "tools" | "keyed" | "open" | "chatgpt" | "openrouter";

export interface ProxyProps {
  agentId: string;
  groupId: string | null;
  to: ProxyRoute;
  /** For `keyed`: the name in the agent's vault of the key for this address. */
  secret?: string;
}

/** The address inside a container of Catervas's own tools for agents. Calls to it never leave Cloudflare. */
export const TOOLS_HOST = "catervas.internal";

/**
 * What a container is given in place of each key. None is a secret: the proxy swaps each for the real key, so a
 * program that prints its key prints only these.
 */
export const STAND_INS = {
  model: "sk-ant-api03-catervas-stand-in-not-a-real-key-000000000000000000000000000000000000000000000000000000000000000-AAAAAA",
  /** In place of a Claude subscription token, which Claude Code is given as CLAUDE_CODE_OAUTH_TOKEN. */
  token: "sk-ant-oat01-catervas-stand-in-not-a-real-token-00000000000000000000000000000000000000000000000000000000-AAAAAA",
  github: "ghp_catervasStandInNotARealToken0000000",
  /** In place of a shared ChatGPT plan's access token, in Goose's sign-in file. */
  chatgpt: "catervas-stand-in-not-a-real-chatgpt-sign-in",
  /** In place of an OpenRouter key of the Model center, which Goose is given as OPENROUTER_API_KEY. */
  openrouter: "sk-or-v1-catervas-stand-in-not-a-real-key-0000000000000000000000000000000000000000000000",
} as const;

/** The addresses of each kind that a container's calls are handed to the proxy for, beside a deployment's own. */
export const PROXIED = {
  model: ["api.anthropic.com"],
  github: ["github.com", "api.github.com", "codeload.github.com", "uploads.github.com"],
} as const;

/** An answer in the model provider's own form for an error, so that the harness shows the words to the person. */
function providerError(status: number, message: string, headers?: HeadersInit): Response {
  const type =
    status === 400 ? "invalid_request_error" : status === 404 ? "not_found_error" : status === 403 ? "permission_error" : status === 429 ? "rate_limit_error" : "api_error";
  return Response.json({ type: "error", error: { type, message } }, { status, headers });
}

/** The beta flag Anthropic asks for on a call made with a Claude subscription token. */
export const OAUTH_BETA = "oauth-2025-04-20";

/** The words for a subscription token that Anthropic refused, or for a subscription that reached its own usage limit. */
export const TOKEN_WORDS = {
  refused: "Anthropic refused this workspace's Claude subscription token: it has expired or was withdrawn. An Owner makes a new one with claude setup-token and adds it in the Model center, in the workspace's Settings.",
  limit: "This workspace's Claude subscription has reached its own usage limit for now, so the agent cannot answer until Anthropic lets it again. Catervas sets no limit of its own on a subscription.",
} as const;

/**
 * The headers of a model call with the kept key put in, the way Anthropic takes each kind: an API key as x-api-key,
 * a subscription token as a Bearer token with the OAuth beta flag. Whatever the container sent in their place, a
 * stand-in of either kind, is taken out, so that a key changed to the other kind while the agent is awake still works.
 */
export function modelHeaders(sent: Headers, key: string, kind: "api-key" | "subscription-token"): Headers {
  const headers = new Headers(sent);
  headers.delete("authorization");
  headers.delete("x-api-key");
  const betas = (headers.get("anthropic-beta") ?? "").split(",").map((each) => each.trim()).filter((each) => each !== "" && each !== OAUTH_BETA);
  if (kind === "subscription-token") {
    headers.set("authorization", `Bearer ${key}`);
    betas.unshift(OAUTH_BETA);
  } else {
    headers.set("x-api-key", key);
  }
  if (betas.length > 0) headers.set("anthropic-beta", betas.join(","));
  else headers.delete("anthropic-beta");
  return headers;
}

/** What a model call used, from the provider's answer, whether it was streamed or not. */
export function usageFrom(text: string, streamed: boolean): ModelUse | null {
  const used: ModelUse = { model: "", input: 0, output: 0, cacheWrite: 0, cacheRead: 0 };
  let found = false;
  const take = (usage: Record<string, unknown> | undefined) => {
    if (!usage) return;
    found = true;
    if (typeof usage.input_tokens === "number") used.input = usage.input_tokens;
    if (typeof usage.output_tokens === "number") used.output = usage.output_tokens;
    if (typeof usage.cache_creation_input_tokens === "number") used.cacheWrite = usage.cache_creation_input_tokens;
    if (typeof usage.cache_read_input_tokens === "number") used.cacheRead = usage.cache_read_input_tokens;
  };
  if (streamed) {
    for (const line of text.split("\n")) {
      if (!line.startsWith("data:")) continue;
      let event: { type?: string; message?: { model?: string; usage?: Record<string, unknown> }; usage?: Record<string, unknown> };
      try {
        event = JSON.parse(line.slice(5));
      } catch {
        continue;
      }
      if (event.type === "message_start") {
        used.model = event.message?.model ?? used.model;
        take(event.message?.usage);
      }
      // The last count of a streamed answer is the whole answer's.
      if (event.type === "message_delta") take(event.usage);
    }
  } else {
    try {
      const read = JSON.parse(text) as { model?: string; usage?: Record<string, unknown> };
      used.model = read.model ?? "";
      take(read.usage);
    } catch {
      return null;
    }
  }
  return found ? used : null;
}

/**
 * The code outside every container that a container's calls to some addresses are handed to. Cloudflare hands it
 * only the calls of the one container whose object handed them, with that object's props, so the proxy knows
 * the agent from where the call came and not from anything the container says. It adds the key outside the
 * container and passes the call on: the container holds only stand-ins. Every other address is reached directly,
 * as from a self-hosted agent.
 *
 * Each key is read at the moment of the call, from the object that keeps it, so that a key taken away stops
 * working at once, and a proxy left over from before a release asks the same objects as a new one.
 */
export class AgentProxy extends WorkerEntrypoint<CloudEnv, ProxyProps> {
  override async fetch(request: Request): Promise<Response> {
    const props = this.ctx.props;
    const began = Date.now();
    const answer = await this.pass(request, props);
    // One line for each call the container made through Catervas, under the turns the agent is in the middle of.
    // The address's host only: a path may hold a repository's or a page's name.
    const turns = props.to === "open" || props.to === "keyed" ? [] : ((await this.agent(props.agentId)?.turnsNow().catch(() => [])) ?? []);
    trace("proxy", props.to, { turn: turns.length === 1 ? turns[0] : turns.length === 0 ? null : turns, agent: props.agentId, host: new URL(request.url).hostname, status: answer.status, ms: Date.now() - began });
    return answer;
  }

  private async pass(request: Request, props: ProxyProps): Promise<Response> {
    switch (props.to) {
      case "model":
        return this.model(request, props);
      case "github":
        return this.github(request, props);
      case "tools":
        return this.tools(request, props);
      case "keyed":
        return this.keyed(request, props);
      case "open":
        return this.send(request);
      case "chatgpt":
      case "openrouter":
        return this.centerCall(request, props, props.to);
      default:
        return new Response("Catervas does not pass this call on.", { status: 403 });
    }
  }

  /** Send a call on to where it was going. The tests put a stand-in for the internet here. */
  protected send(request: Request): Promise<Response> {
    return fetch(request);
  }

  private workspace(groupId: string | null) {
    return groupId ? this.env.WORKSPACES.get(this.env.WORKSPACES.idFromName(groupId)) : null;
  }

  private agent(agentId: string) {
    return this.env.AGENTS ? this.env.AGENTS.get(this.env.AGENTS.idFromName(agentId)) : null;
  }

  /**
   * The model provider: the spending limit is checked, a key from the workspace's Model center put in, and what the
   * call used counted. When the maker refuses the call because the key reached a limit, the key rests and the same
   * call goes again at once on the next key of the order, so that the agent does not notice the change.
   */
  private async model(request: Request, { agentId, groupId }: ProxyProps): Promise<Response> {
    const workspace = this.workspace(groupId);
    if (!workspace) return providerError(400, "This agent is in no workspace, so it has no model key.");
    if (!countable(request.method, new URL(request.url).pathname)) return providerError(400, NOT_COUNTED);
    const verdict = await workspace.mayCallModel(agentId);
    if (!verdict.allowed) return providerError(400, verdict.reason);
    const skip: string[] = [];
    // The route to Anthropic carries only Anthropic's two ways.
    let refusal: { answer: Response; text: string; kind: string } | null = null;
    for (;;) {
      const found = await workspace.modelCallCredential(agentId, skip, "model");
      const kept = "key" in found && (found.kind === "api-key" || found.kind === "subscription-token") ? { ...found, kind: found.kind } : null;
      if (!kept) {
        const why = "why" in found ? found : { why: "none" as const, words: "This workspace has no model key yet." };
        if (refusal === null) return providerError(why.why === "none" ? 400 : 429, why.words);
        // Every key reached a limit during this call: the maker's own refusal goes back, so that the harness waits as
        // the maker asked, and for a subscription in words a person can act on.
        const retry = refusal.answer.headers.get("retry-after");
        if (refusal.kind === "subscription-token") return providerError(429, TOKEN_WORDS.limit, retry ? { "retry-after": retry } : undefined);
        if (why.why !== "resting") return providerError(refusal.answer.status, why.words, retry ? { "retry-after": retry } : undefined);
        return new Response(refusal.text, refusal.answer);
      }
      const asked = request.method === "POST" ? request.clone() : null;
      const answer = await this.send(new Request(request.clone(), { headers: modelHeaders(request.headers, kept.key, kept.kind) }));
      // The provider refused the key itself: say so in words a person can act on, which the harness shows as they are,
      // instead of its own "Invalid API key", which points at a setting the person does not have in the cloud.
      if (answer.status === 401) {
        if (kept.kind === "subscription-token") return providerError(400, TOKEN_WORDS.refused);
        return providerError(400, "The model provider refused this workspace's model key: it may be mistyped, withdrawn or out of credit. An Owner of the workspace saves a new key in the Model center, in the workspace's Settings.");
      }
      // A limit: too many calls or a subscription's usage (429), or an API key out of credit (400 that says so).
      if (answer.status === 429 || answer.status === 400) {
        const text = await answer.text();
        if (answer.status === 429 || /credit balance/i.test(text)) {
          const rest = answer.status === 429 ? restAfter(answer.headers.get("retry-after")) : restAfter(null);
          await workspace.modelSourceLimited(agentId, kept.sourceId, limitWords(text), rest);
          skip.push(kept.sourceId);
          refusal = { answer, text, kind: kept.kind };
          continue;
        }
        return new Response(text, answer);
      }
      // A model the key or subscription cannot use is named in a plain sentence that says what to do.
      if (asked && (answer.status === 404 || answer.status === 403)) return this.modelRefusal(answer, asked);
      // A subscription is not counted: Anthropic keeps its usage, and Catervas has no price for it.
      if (kept.kind === "subscription-token") return answer;
      const url = new URL(request.url);
      if (request.method !== "POST" || !url.pathname.endsWith("/messages") || !answer.body || !answer.ok) return answer;
      const [mine, theirs] = answer.body.tee();
      const streamed = (answer.headers.get("content-type") ?? "").includes("event-stream");
      this.ctx.waitUntil(
        new Response(mine)
          .text()
          .then((text) => usageFrom(text, streamed))
          .then((used) => (used ? workspace.countModelUse(agentId, used) : undefined))
          .catch((error) => console.error(JSON.stringify({ proxy: "model-usage-not-counted", agentId, message: String(error) }))),
      );
      return new Response(theirs, answer);
    }
  }

  /**
   * A ChatGPT plan or an OpenRouter key of the workspace's Model center. The container holds only a stand-in; the
   * real access token or key goes in here, on each call. A ChatGPT plan is renewed by the workspace's object alone,
   * so that agents sharing it never sign each other out. At a limit the source rests, and the same call goes again
   * at once on the next source of the same way, as on the route to Anthropic. Nothing is counted: the maker limits it.
   */
  private async centerCall(request: Request, { agentId, groupId }: ProxyProps, route: "chatgpt" | "openrouter"): Promise<Response> {
    const workspace = this.workspace(groupId);
    if (!workspace) return providerError(400, "This agent is in no workspace, so it has no Model center.");
    const skip: string[] = [];
    let refusal: { answer: Response; text: string } | null = null;
    for (;;) {
      const kept = await workspace.modelCallCredential(agentId, skip, route);
      if (!("key" in kept)) {
        if (refusal === null) return providerError(kept.why === "none" ? 400 : 429, kept.words);
        const retry = refusal.answer.headers.get("retry-after");
        if (kept.why !== "resting") return providerError(refusal.answer.status, kept.words, retry ? { "retry-after": retry } : undefined);
        return new Response(refusal.text, refusal.answer);
      }
      const headers = new Headers(request.headers);
      headers.set("authorization", `Bearer ${kept.key}`);
      if (route === "chatgpt" && kept.account) headers.set("chatgpt-account-id", kept.account);
      const answer = await this.send(new Request(request.clone(), { headers }));
      // OpenAI refused the plan's sign-in itself: it rests until an Owner adds it again, and the next source is tried.
      if (route === "chatgpt" && answer.status === 401) {
        const text = await answer.text();
        await workspace.modelSourceLimited(agentId, kept.sourceId, CENTER_WORDS.chatgptEnded, 365 * 24 * 3_600_000);
        skip.push(kept.sourceId);
        refusal = { answer, text };
        continue;
      }
      // A limit: too many calls or a plan's usage (429), or an OpenRouter account out of credit (402).
      if (answer.status === 429 || (route === "openrouter" && answer.status === 402)) {
        const text = await answer.text();
        await workspace.modelSourceLimited(agentId, kept.sourceId, limitWords(text), restAfter(answer.headers.get("retry-after")));
        skip.push(kept.sourceId);
        refusal = { answer, text };
        continue;
      }
      return answer;
    }
  }

  /**
   * A refusal of the model provider. When it says the key cannot use the model asked for, the harness is given a
   * plain sentence in its place, with what to do, which the chat shows as the agent's answer. Any other refusal is
   * passed on untouched.
   */
  private async modelRefusal(answer: Response, asked: Request): Promise<Response> {
    const text = await answer.text();
    let model: string | null = null;
    try {
      const sent = (await asked.json()) as { model?: unknown };
      if (typeof sent.model === "string") model = sent.model;
    } catch {
      // A call with no model named, such as one that lists the models.
    }
    const refused = refusedModel(answer.status, text, model);
    if (refused === null) return new Response(text, answer);
    return providerError(answer.status, modelRefusedWords(refused));
  }

  /**
   * GitHub: the agent's own GitHub sign-in, in place of whatever the container sent. Where an Owner limited the
   * agent to some repositories, a call to any other is refused here, before it reaches GitHub.
   */
  private async github(request: Request, { agentId }: ProxyProps): Promise<Response> {
    const agent = this.agent(agentId);
    const allowed = ((await agent?.gitHubRepositories()) ?? []) as string[];
    if (allowed.length > 0) {
      const repository = repositoryOf(new URL(request.url));
      if (repository === null || (repository !== "" && !allowed.includes(repository))) {
        const words = `Catervas let this agent reach only these repositories on GitHub: ${allowed.join(", ")}.`;
        return new Response(`${words}\n`, { status: 403, headers: { "content-type": "text/plain; charset=utf-8" } });
      }
    }
    const token = await agent?.gitHubToken();
    const headers = new Headers(request.headers);
    headers.delete("authorization");
    if (token) {
      const host = new URL(request.url).hostname;
      // git sends a user name and a password; the API and the command line send the token itself.
      headers.set("authorization", host === "github.com" ? `Basic ${btoa(`x-access-token:${token}`)}` : `Bearer ${token}`);
    }
    return this.send(new Request(request, { headers }));
  }

  /** Catervas's own tools for agents: passed to the workspace's object, as this agent, whoever the call claims to be. */
  private async tools(request: Request, { agentId, groupId }: ProxyProps): Promise<Response> {
    const workspace = this.workspace(groupId);
    if (!workspace) return Response.json({ error: "This agent is in no workspace." }, { status: 404 });
    const tool = new URL(request.url).pathname.replace(/^\/+|\/+$/g, "");
    const body = request.method === "GET" || request.method === "HEAD" ? null : await request.text();
    const headers: Record<string, string> = {};
    for (const name of ["accept", "content-type", "mcp-session-id", "mcp-protocol-version", "last-event-id", "user-agent", "x-catervas-conversation"]) {
      const value = request.headers.get(name);
      if (value !== null) headers[name] = value;
    }
    // The address is read before the header, as on a person's own computer (connectorCaller in the daemon). Goose
    // hands each header to Claude Code with its value replaced, so only the address still names the conversation.
    const conversation = new URL(request.url).searchParams.get(CONNECTOR_CONVERSATION_PARAM);
    if (conversation) headers["x-catervas-conversation"] = conversation;
    // A web connector: its sign-in is the agent's own, kept in the agent's object, which makes the call.
    const connector = /^mcp\/([a-z0-9-]+)$/.exec(tool);
    if (connector) {
      const agent = this.agent(agentId);
      if (!agent) return Response.json({ error: "This deployment has no agents." }, { status: 404 });
      return agent.connectorCall(connector[1]!, request.method, headers, body);
    }
    // A connector's program inside the container, through connector-gate.mjs, asks before each tool call.
    const gate = /^gate\/([a-z0-9-]+)$/.exec(tool);
    if (gate) {
      const agent = this.agent(agentId);
      if (!agent || request.method !== "POST") return Response.json({ error: "Catervas expected a tool call or a list of tools." }, { status: 400 });
      return agent.connectorGateAsk(gate[1]!, body ?? "");
    }
    return workspace.agentTool(agentId, tool, request.method, headers, body);
  }

  /**
   * A service a connector program calls: its stand-in key is swapped for the one kept in the agent's vault, in the
   * headers only. The address keeps the stand-in, because a service that repeats the address back, as many do in an
   * error message, would hand the real key to the container (gap 10 of the cloud audit). A program that sends its
   * key in the address is refused by its service, with the stand-in, and nothing leaks.
   */
  private async keyed(request: Request, { agentId, secret }: ProxyProps): Promise<Response> {
    const real = secret ? await this.agent(agentId)?.secretFor(secret) : undefined;
    if (!real || !secret) return this.send(request);
    const stand = standInFor(secret);
    const headers = new Headers();
    for (const [name, value] of request.headers) headers.set(name, value.split(stand).join(real));
    return this.send(new Request(request.url, { method: request.method, headers, body: request.body, redirect: "manual" }));
  }
}

/**
 * The repository a call to GitHub is about, as "owner/name" in small letters: null for a call that names none or
 * that cannot be told, such as GitHub's query language, and "" for a call about the signed-in person only.
 */
export function repositoryOf(url: URL): string | null {
  const parts = url.pathname.split("/").filter(Boolean);
  const pair = (owner?: string, name?: string) => (owner && name ? `${owner}/${name.replace(/\.git$/, "")}`.toLowerCase() : null);
  if (url.hostname === "github.com" || url.hostname === "codeload.github.com") return pair(parts[0], parts[1]);
  if (parts[0] === "repos") return pair(parts[1], parts[2]);
  if (url.hostname === "api.github.com" && (parts[0] === "user" || parts.length === 0)) return "";
  return null;
}

/** Why a call to the model provider that Catervas cannot count is refused. */
export const NOT_COUNTED =
  "Catervas in the cloud passes on only the model calls that it can count against the workspace's spending limit, and this is not one of them.";

/**
 * Whether Catervas can count what a call to the model provider costs, or knows that it costs nothing. A POST to the
 * provider's API is passed on only for a message and for counting a message's tokens, which cost nothing. Any other,
 * such as a batch of messages, is refused, because it costs money that the spending limit would never see (gap 6 of
 * the cloud audit). Reading, such as the list of models, and the provider's own calls outside its API are passed on.
 */
export function countable(method: string, pathname: string): boolean {
  if (method.toUpperCase() !== "POST" || !pathname.startsWith("/v1/")) return true;
  return pathname === "/v1/messages" || pathname === "/v1/messages/count_tokens";
}

/** The stand-in a connector program is given for the key kept under this name in the agent's vault. */
export function standInFor(secret: string): string {
  return `catervas-stand-in-${secret.replace(/[^A-Za-z0-9]+/g, "-")}`;
}

/** The maker's own words in a refusal, for the Model center to show beside the key that rests. */
function limitWords(text: string): string {
  try {
    const said = (JSON.parse(text) as { error?: { message?: unknown } }).error?.message;
    if (typeof said === "string" && said.trim() !== "") return said;
  } catch {
    // Not the maker's usual form of error.
  }
  return text.slice(0, 240) || "The model provider refused the call for a limit.";
}
