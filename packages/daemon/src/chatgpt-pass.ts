/**
 * A ChatGPT plan in an agent's Model center (owner, 12 and 20 December 2026).
 *
 * An agent program that uses a ChatGPT plan keeps its sign-in in a file of its own and renews it by itself. OpenAI
 * ends the old sign-in at each renewal, so two copies of one sign-in would sign each other out.
 *
 * Catervas therefore keeps the only real sign-in, in the Model center, and renews it itself, once, before it
 * expires. The agent gets a file whose expiry lies far in the future and whose renewal token is worth nothing, so
 * that its program never renews. The file holds the real access token, and Catervas writes the new one into it after
 * each renewal. Codex's own file is written by codex-plan.ts.
 */

/** The sign-in as the Model center keeps it, and as a program with a sign-in of its own (HarnessAdapter.signIns) reads it. */
export interface ChatGptTokens {
  access_token: string;
  refresh_token: string;
  id_token?: string | null;
  /** When the access token expires, as an ISO time. */
  expires_at: string;
  account_id?: string | null;
}

/** OpenAI's sign-in service and the public client id that Codex signs in with. */
export const CHATGPT_ISSUER = "https://auth.openai.com";
export const CHATGPT_CLIENT_ID = "app_EMoamEEZ73f0CkXaXp7hrann";

/** The expiry written in an agent's file, so that its program never renews by itself. */
export const AGENT_EXPIRY = "2099-01-01T00:00:00Z";
/** The renewal token written in an agent's file. OpenAI refuses it, so it signs nobody out. */
export const AGENT_REFRESH = "catervas-shared-plan";

/** How long before the real expiry Catervas renews. */
export const RENEW_BEFORE_MS = 30 * 60_000;

/** A sign-in file, read; null when it is not one. */
export function parseChatGptTokens(text: string): ChatGptTokens | null {
  try {
    const data = JSON.parse(text) as Partial<ChatGptTokens>;
    if (typeof data.access_token !== "string" || typeof data.refresh_token !== "string" || typeof data.expires_at !== "string") return null;
    return { access_token: data.access_token, refresh_token: data.refresh_token, id_token: data.id_token ?? null, expires_at: data.expires_at, account_id: data.account_id ?? accountOf(data.id_token) ?? accountOf(data.access_token) };
  } catch {
    return null;
  }
}

/** Whether the sign-in must be renewed now: its access token expires within `RENEW_BEFORE_MS`, or has no clear expiry. */
export function needsRenewal(tokens: ChatGptTokens, now: number): boolean {
  const at = Date.parse(tokens.expires_at);
  return !Number.isFinite(at) || at - now < RENEW_BEFORE_MS;
}

/** Whether a file is one Catervas gave an agent, as opposed to a sign-in of the agent's own. */
export function isAgentCopy(tokens: ChatGptTokens): boolean {
  return tokens.refresh_token === AGENT_REFRESH;
}

/** The file an agent gets: the access token given (the real one, or a stand-in), an expiry far off, no renewal token. */
export function agentChatGptFile(tokens: ChatGptTokens, accessToken = tokens.access_token): string {
  const file: ChatGptTokens = { access_token: accessToken, refresh_token: AGENT_REFRESH, id_token: null, expires_at: AGENT_EXPIRY, account_id: tokens.account_id ?? null };
  return JSON.stringify(file);
}

/** Why a renewal failed, so that the Model center can say that the plan must be signed in again. */
export class ChatGptRenewalError extends Error {
  constructor(
    message: string,
    /** True when OpenAI refused the sign-in itself, so that only a new sign-in helps. */
    readonly signedOut: boolean,
  ) {
    super(message);
  }
}

/**
 * Renew the sign-in with OpenAI, as an agent program would: the renewal token is traded for a new access token and a new
 * renewal token. The answer is the new file.
 */
export async function renewChatGpt(tokens: ChatGptTokens, send: (url: string, init: RequestInit) => Promise<Response> = (url, init) => fetch(url, init), now = Date.now()): Promise<ChatGptTokens> {
  const answer = await send(`${CHATGPT_ISSUER}/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: CHATGPT_CLIENT_ID }).toString(),
  });
  const text = await answer.text();
  if (!answer.ok) {
    const signedOut = answer.status === 400 || answer.status === 401;
    throw new ChatGptRenewalError(`OpenAI did not renew the ChatGPT sign-in (${answer.status}): ${text.slice(0, 200)}`, signedOut);
  }
  const body = JSON.parse(text) as { access_token?: unknown; refresh_token?: unknown; id_token?: unknown; expires_in?: unknown };
  if (typeof body.access_token !== "string" || typeof body.refresh_token !== "string") throw new ChatGptRenewalError("OpenAI answered the renewal without a new sign-in.", false);
  const seconds = typeof body.expires_in === "number" && body.expires_in > 0 ? body.expires_in : 3600;
  const idToken = typeof body.id_token === "string" ? body.id_token : (tokens.id_token ?? null);
  return {
    access_token: body.access_token,
    refresh_token: body.refresh_token,
    id_token: idToken,
    expires_at: new Date(now + seconds * 1000).toISOString(),
    account_id: tokens.account_id ?? accountOf(idToken) ?? accountOf(body.access_token),
  };
}

/** The ChatGPT account id in a sign-in's token, which every call names in its chatgpt-account-id header. */
function accountOf(token: unknown): string | null {
  if (typeof token !== "string") return null;
  try {
    const part = token.split(".")[1];
    if (!part) return null;
    const claims = JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/"))) as {
      chatgpt_account_id?: string;
      "https://api.openai.com/auth"?: { chatgpt_account_id?: string };
      organizations?: { id: string }[];
    };
    return claims.chatgpt_account_id ?? claims["https://api.openai.com/auth"]?.chatgpt_account_id ?? claims.organizations?.[0]?.id ?? null;
  } catch {
    return null;
  }
}

/**
 * Which ChatGPT account a sign-in file is of, to tell that two workspaces are signed in to the same one: the account and,
 * because people of one company share an account, the person. Null when it cannot be read.
 */
export function chatGptAccount(file: string | undefined): string | null {
  const tokens = file === undefined ? null : parseChatGptTokens(file);
  if (!tokens?.account_id) return null;
  for (const token of [tokens.id_token, tokens.access_token]) {
    try {
      const claims = JSON.parse(Buffer.from(token!.split(".")[1]!, "base64url").toString()) as { sub?: unknown; "https://api.openai.com/auth"?: { chatgpt_user_id?: unknown } };
      const person = claims["https://api.openai.com/auth"]?.chatgpt_user_id ?? claims.sub;
      if (typeof person === "string") return `${tokens.account_id} ${person}`;
    } catch {
      // Not a token with a readable body; the next one may be.
    }
  }
  return tokens.account_id;
}

/**
 * The e-mail address of a ChatGPT account, read from a sign-in file, to name the plan in the Model center. The file
 * holds OpenAI's tokens; the ID token's middle part names the account. Null when it cannot be read.
 */
export function chatGptAccountName(file: string): string | null {
  for (const part of file.match(/(?<![\w-])eyJ[\w-]+\.([\w-]+)\.[\w-]*/g) ?? []) {
    try {
      const body = JSON.parse(atob(part.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/"))) as Record<string, unknown>;
      if (typeof body.email === "string") return `ChatGPT ${body.email}`;
    } catch {
      // Not a token with a readable body; the next one may be.
    }
  }
  return null;
}
