/**
 * The adapters of the key providers (MVP epic, card kcard_da198436f6): Anthropic, OpenAI, OpenRouter and any
 * OpenAI-compatible custom endpoint, each behind the provider contract of model-provider.ts. An adapter proves two
 * separate things with real requests: that the key signs in, and that the model called a tool with the right
 * arguments. The HTTP client is passed in, so tests use a fixture server and Catervas Cloud uses its own fetch.
 *
 * A key is only ever sent to the address of its own provider. A custom endpoint keeps its own key and address
 * together, and an address that is not https (other than the person's own computer) or that holds a login is refused.
 */
import type { AdapterOutcome, ModelProtocol, ProviderAdapter } from "./model-provider.js";

/** The part of fetch that the adapters use. */
export type HttpFetch = (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => Promise<{ status: number; text(): Promise<string> }>;

/** The tool every tool-use check asks the model to call. Its answer is known, so a wrong call is seen. */
const PROBE_TOOL = "record_word";
const PROBE_WORD = "catervas";
const PROBE_PROMPT = `Call the ${PROBE_TOOL} tool with the word "${PROBE_WORD}". Do not answer in text.`;

export class EndpointError extends Error {}

/** The address of a custom endpoint, checked: https, or http only on the person's own computer; no login in it. */
export function checkEndpointUrl(raw: string, options: { allowLocalHttp?: boolean } = {}): string {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new EndpointError("The endpoint's address is not a web address.");
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(options.allowLocalHttp && local && url.protocol === "http:")) {
    throw new EndpointError("The endpoint must use https.");
  }
  if (url.username !== "" || url.password !== "") throw new EndpointError("The endpoint's address must not hold a name or password.");
  if (url.search !== "" || url.hash !== "") throw new EndpointError("The endpoint's address must not hold a query or fragment.");
  return url.toString().replace(/\/+$/, "");
}

async function send(http: HttpFetch, url: string, headers: Record<string, string>, body?: unknown): Promise<{ status: number; json: any; text: string }> {
  const response = await http(url, { method: body === undefined ? "GET" : "POST", headers: { "content-type": "application/json", ...headers }, ...(body !== undefined && { body: JSON.stringify(body) }) });
  const text = await response.text();
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    // Not JSON: the status still tells.
  }
  return { status: response.status, json, text };
}

const refused = (status: number): AdapterOutcome =>
  status === 401 || status === 403
    ? { status: "failed", detail: "The provider refused the key." }
    : { status: "failed", detail: `The provider answered with status ${status}.` };

interface ChatStyle {
  protocol: ModelProtocol;
  base: string;
  model: string;
  headers(secret: string): Record<string, string>;
  /** The path that lists models, for a cheap sign-in check. */
  authPath: string;
}

function openAiStyle(protocol: ModelProtocol, base: string, model: string): ChatStyle {
  return { protocol, base, model, headers: (secret) => ({ authorization: `Bearer ${secret}` }), authPath: "/models" };
}

function adapterFor(style: ChatStyle, http: HttpFetch, anthropic: boolean): ProviderAdapter {
  const authenticate = async (secret: string): Promise<AdapterOutcome> => {
    const answer = await send(http, style.base + style.authPath, style.headers(secret));
    return answer.status === 200 ? { status: "passed", detail: "The key signed in." } : refused(answer.status);
  };
  const callTool = async (secret: string): Promise<AdapterOutcome> => {
    const answer = anthropic
      ? await send(http, `${style.base}/v1/messages`, style.headers(secret), {
          model: style.model,
          max_tokens: 100,
          tool_choice: { type: "tool", name: PROBE_TOOL },
          tools: [{ name: PROBE_TOOL, description: "Record one word.", input_schema: { type: "object", properties: { word: { type: "string" } }, required: ["word"] } }],
          messages: [{ role: "user", content: PROBE_PROMPT }],
        })
      : await send(http, `${style.base}/chat/completions`, style.headers(secret), {
          model: style.model,
          tool_choice: { type: "function", function: { name: PROBE_TOOL } },
          tools: [{ type: "function", function: { name: PROBE_TOOL, description: "Record one word.", parameters: { type: "object", properties: { word: { type: "string" } }, required: ["word"] } } }],
          messages: [{ role: "user", content: PROBE_PROMPT }],
        });
    if (answer.status !== 200) return refused(answer.status);
    let word: unknown;
    if (anthropic) {
      const block = (answer.json?.content ?? []).find((each: any) => each?.type === "tool_use" && each.name === PROBE_TOOL);
      word = block?.input?.word;
    } else {
      const call = answer.json?.choices?.[0]?.message?.tool_calls?.[0];
      if (call?.function?.name === PROBE_TOOL) {
        try {
          word = JSON.parse(call.function.arguments ?? "{}").word;
        } catch {
          word = undefined;
        }
      }
    }
    return word === PROBE_WORD
      ? { status: "passed", detail: "The model called the tool with the right arguments." }
      : { status: "failed", detail: "The key signs in, but the model did not call the tool correctly." };
  };
  return {
    protocol: style.protocol,
    authenticate,
    callTool,
    renew: async () => ({ status: "unsupported", detail: "A plain key does not expire; nothing to renew." }),
    // The same key must not work as another workspace's key by accident: two workspaces never share one secret.
    isolation: async (secret, other) =>
      other !== null && other === secret
        ? { status: "failed", detail: "Another workspace holds the same key." }
        : { status: "passed", detail: "No other workspace holds this key." },
  };
}

export const anthropicAdapter = (http: HttpFetch, model = "claude-haiku-5-5"): ProviderAdapter =>
  adapterFor(
    { protocol: "anthropic-messages", base: "https://api.anthropic.com", model, headers: (secret) => ({ "x-api-key": secret, "anthropic-version": "2023-06-01" }), authPath: "/v1/models" },
    http,
    true,
  );

export const openAiAdapter = (http: HttpFetch, model = "gpt-4o-mini"): ProviderAdapter => adapterFor(openAiStyle("openai-chat", "https://api.openai.com/v1", model), http, false);

export const openRouterAdapter = (http: HttpFetch, model = "openai/gpt-4o-mini"): ProviderAdapter => adapterFor(openAiStyle("openrouter", "https://openrouter.ai/api/v1", model), http, false);

/** A custom OpenAI-compatible endpoint. The address is checked here, and the key goes nowhere else. */
export function customEndpointAdapter(http: HttpFetch, endpoint: string, model: string, options: { allowLocalHttp?: boolean } = {}): ProviderAdapter {
  const base = checkEndpointUrl(endpoint, options);
  return adapterFor(openAiStyle("openai-compatible-custom", base, model), http, false);
}

/** The protocol each kind of key goes with. A key is only checked against its own provider. */
export const PROTOCOL_OF_KEY_KIND: Readonly<Record<string, ModelProtocol>> = {
  anthropic: "anthropic-messages",
  openai: "openai-chat",
  openrouter: "openrouter",
  google: "google-gemini",
};

/**
 * Whether a request may use a stored key: it must be this workspace's own, and meant for the protocol asked.
 * The refusal says nothing of the key, nor of whether another workspace has one.
 */
export function checkKeyBinding(
  stored: { workspaceId: string; protocol: ModelProtocol } | null,
  request: { workspaceId: string; protocol: ModelProtocol },
): void {
  if (!stored || stored.workspaceId !== request.workspaceId) throw new EndpointError("There is no such model access in this workspace.");
  if (stored.protocol !== request.protocol) throw new EndpointError("This key belongs to another provider.");
}
