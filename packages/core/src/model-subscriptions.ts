/**
 * The adapters of the subscription accounts (MVP epic, card kcard_98128839bf): a ChatGPT plan and a Claude
 * subscription token, behind the provider contract. A subscription belongs to the workspace, never to one agent, and a
 * subscription that cannot be used says so: it is never swapped for another account, and nothing here falls back to a
 * different source on its own. Which source takes over at a limit is the Model center's order, set by the person.
 */
import type { AdapterOutcome, ProviderAdapter } from "./model-provider.js";
import type { HttpFetch } from "./model-adapters.js";

/** What is kept of a subscription sign-in. The tokens themselves stay in the vault; this is the state around them. */
export interface SubscriptionState {
  workspaceId: string;
  /** The account the sign-in was made for, so a different account is noticed. */
  accountId: string;
  expiresAt: number | null;
  revoked: boolean;
  /** Whether the provider's terms allow this use. False for a Claude token unless the deployment allows it. */
  permitted: boolean;
}

export type SubscriptionUse = { ok: true } | { ok: false; reason: "revoked" | "expired" | "prohibited" | "other-workspace" | "other-account"; say: string };

/**
 * Whether a subscription may be used now, by this workspace, for the account the person connected. The answer never
 * names another source: the caller stops, or the Model center's own order decides, as the person set it.
 */
export function mayUseSubscription(state: SubscriptionState, request: { workspaceId: string; accountId: string; now: number }): SubscriptionUse {
  if (state.workspaceId !== request.workspaceId) return { ok: false, reason: "other-workspace", say: "There is no such model access in this workspace." };
  if (!state.permitted) return { ok: false, reason: "prohibited", say: "The maker's terms do not allow this subscription to be used here." };
  if (state.revoked) return { ok: false, reason: "revoked", say: "This sign-in was revoked. Connect it again." };
  if (state.accountId !== request.accountId) return { ok: false, reason: "other-account", say: "This is not the account that was connected." };
  if (state.expiresAt !== null && state.expiresAt <= request.now) return { ok: false, reason: "expired", say: "This sign-in has expired and was not renewed." };
  return { ok: true };
}

/** How a provider's sign-in is renewed, for the adapter. The refresh token comes from the vault as `secret`. */
export interface SubscriptionEndpoints {
  /** Where one real tool call is made with the access token. */
  chatUrl: string;
  /** Where the refresh token is exchanged. Null when this subscription cannot be renewed. */
  refreshUrl: string | null;
  model: string;
}

const PROBE = "record_word";

async function post(http: HttpFetch, url: string, headers: Record<string, string>, body: unknown): Promise<{ status: number; json: any }> {
  const response = await http(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  const text = await response.text();
  try {
    return { status: response.status, json: JSON.parse(text) };
  } catch {
    return { status: response.status, json: null };
  }
}

/**
 * An adapter for a subscription sign-in. `permitted` false makes every check "unsupported" without sending anything,
 * so a token is never used where the maker forbids it.
 */
export function subscriptionAdapter(http: HttpFetch, endpoints: SubscriptionEndpoints, options: { permitted: boolean; now?: () => number }): ProviderAdapter {
  const unsupported: AdapterOutcome = { status: "unsupported", detail: "The maker's terms do not allow this subscription to be used here." };
  const callTool = async (secret: string): Promise<AdapterOutcome> => {
    if (!options.permitted) return unsupported;
    const answer = await post(http, endpoints.chatUrl, { authorization: `Bearer ${secret}` }, {
      model: endpoints.model,
      tool_choice: { type: "function", function: { name: PROBE } },
      tools: [{ type: "function", function: { name: PROBE, description: "Record one word.", parameters: { type: "object", properties: { word: { type: "string" } }, required: ["word"] } } }],
      messages: [{ role: "user", content: `Call the ${PROBE} tool with the word "catervas".` }],
    });
    if (answer.status === 401 || answer.status === 403) return { status: "failed", detail: "The sign-in was refused: expired or revoked." };
    if (answer.status !== 200) return { status: "failed", detail: `The provider answered with status ${answer.status}.` };
    const call = answer.json?.choices?.[0]?.message?.tool_calls?.[0];
    let word: unknown;
    try {
      word = call?.function?.name === PROBE ? JSON.parse(call.function.arguments ?? "{}").word : undefined;
    } catch {
      word = undefined;
    }
    return word === "catervas" ? { status: "passed", detail: "The model called the tool with the right arguments." } : { status: "failed", detail: "Signed in, but the model did not call the tool correctly." };
  };
  return {
    protocol: "oauth-subscription",
    // For a subscription, signing in is proved by the real call: the access token has no cheaper check.
    authenticate: async (secret) => {
      if (!options.permitted) return unsupported;
      const answer = await post(http, endpoints.chatUrl, { authorization: `Bearer ${secret}` }, { model: endpoints.model, messages: [{ role: "user", content: "ping" }], max_tokens: 1 });
      return answer.status === 200 ? { status: "passed", detail: "The sign-in worked." } : { status: "failed", detail: answer.status === 401 || answer.status === 403 ? "The sign-in was refused: expired or revoked." : `The provider answered with status ${answer.status}.` };
    },
    callTool,
    renew: async (secret) => {
      if (!options.permitted) return unsupported;
      if (endpoints.refreshUrl === null) return { status: "unsupported", detail: "This sign-in cannot be renewed; connect it again when it expires." };
      const answer = await post(http, endpoints.refreshUrl, {}, { grant_type: "refresh_token", refresh_token: secret });
      return answer.status === 200 && typeof answer.json?.access_token === "string"
        ? { status: "passed", detail: "The sign-in was renewed." }
        : { status: "failed", detail: "The sign-in could not be renewed; it was revoked or has expired." };
    },
    isolation: async (secret, other) =>
      other !== null && other === secret ? { status: "failed", detail: "Another workspace holds the same sign-in." } : { status: "passed", detail: "No other workspace holds this sign-in." },
  };
}
