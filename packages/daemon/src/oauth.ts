import { createHash, randomBytes } from "node:crypto";
import { CatervasError } from "./errors.js";
import type { GoogleApp } from "./google.js";
import type { MicrosoftApp } from "./microsoft.js";
import type { SlackApp } from "./slack-app.js";
import { ANSWERED_BY, type SignInRelay } from "./sign-in-relay.js";
import { checkPublished, checkScopes } from "./sign-in-limits.js";
import type { Secrets } from "./vault.js";

/**
 * Browser sign-in for connectors. The user presses "Connect", approves in the
 * service's own page, and the result is kept for one agent only. Nobody types
 * or sees a key. This follows the sign-in scheme MCP servers publish: the
 * server says where to sign in, Catervas registers itself there, and the browser
 * comes back to Catervas with a one-time code that Catervas exchanges for the sign-in.
 *
 * A service that does not let a program register itself may instead accept a published description of the program
 * (a "client ID metadata document"): the program's ID is the web address of a small file that says its name and the
 * addresses the browser may come back to. Catervas publishes one at CLIENT_METADATA_URL and uses it for such a
 * service. Shopify, MongoDB and Zendesk offer this; Shopify accepts only programs it has approved.
 *
 * Some services offer both, and register only programs that come back to an address they approved, such as the same
 * computer. Vercel refuses Catervas Cloud's address this way (10 December 2026). When such a service refuses the
 * registration, Catervas uses its published description instead. The description lists Catervas Cloud's one fixed
 * return address (`DESCRIBED_RETURN_PATH`), and the state of such a sign-in starts with the id of the agent or
 * workspace that holds it, so that the cloud knows where to take the code (`holderOfState`).
 *
 * Google is the exception. It publishes no way for a program to introduce
 * itself, so a Google connector signs in with a Google app the person registered
 * (see google.ts and own-apps.ts), at Google's fixed addresses, asking for the
 * connector's own permissions. Microsoft (microsoft.ts) and Slack (slack-app.ts)
 * are signed in to the same way, each with the person's own app there. The
 * Catervas people install carries no app of its own with any of them (owner,
 * 27 November 2026).
 */

/** Where Catervas's published description of itself is kept, used as its ID by services that accept one. */
export const CLIENT_METADATA_URL = "https://catervas.com/oauth/client.json";

/** Catervas Cloud's one return address for a sign-in made with the published description, under its own origin. */
export const DESCRIBED_RETURN_PATH = "/api/oauth/return";

/**
 * The id of the agent or workspace that holds a sign-in made with the published description, read from the start of
 * its state, or null for a state that does not carry one.
 */
export function holderOfState(state: string): string | null {
  const dot = state.lastIndexOf(".");
  if (dot <= 0) return null;
  const holder = state.slice(0, dot);
  return /^[A-Za-z0-9_-]{1,64}$/.test(holder) ? holder : null;
}

/**
 * The address a service with an app sends the browser back to after a sign-in, given Catervas's own return address.
 *
 * Slack's page for apps on a person's own computer names http://localhost:<port>/... as the address to come back
 * to, and Microsoft accepts a plain http address only under the name localhost, where it also lets the port change.
 * So the person registers their app with the localhost name, and Slack and Microsoft are given it. Catervas's own
 * address is 127.0.0.1, the same computer, and the daemon answers both names. Google lets a Desktop app come back
 * to any port of 127.0.0.1 without registering anything, so it is given Catervas's own address.
 */
export function appReturnAddress(provider: "google" | "microsoft" | "slack", redirectUri: string): string {
  if (provider === "google") return redirectUri;
  const local = new URL(redirectUri);
  if (local.hostname === "127.0.0.1") local.hostname = "localhost";
  return local.href;
}

/** What the sign-in needs to know about a connector. */
export interface SignInTarget {
  url: string;
  google?: { scopes: string[] };
  microsoft?: { scopes: string[] };
  slack?: { scopes: string[] };
  /** A person's own Cloudflare account, signed in to only through Catervas's sign-in relay. */
  cloudflare?: { scopes: string[] };
}

/**
 * A service that signs in with an app of Catervas's own, registered by its owner, instead of introducing itself.
 * Cloudflare has no app a person registers: it is signed in to only through the relay.
 */
type Provider = "google" | "microsoft" | "slack" | "cloudflare";

const PROVIDER_NAME: Record<Provider, string> = { google: "Google", microsoft: "Microsoft", slack: "Slack", cloudflare: "Cloudflare" };

interface Discovery {
  issuer: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  /** Where Catervas registers itself; null for a service that takes Catervas's published description instead. */
  registrationEndpoint: string | null;
  scope: string | null;
  /** The service's own name for itself, as its sign-in details give it, to compare with the one it sends back. */
  namedIssuer?: string | null;
  /** True when the service also takes Catervas's published description, for when it refuses to register Catervas. */
  takesDescription?: boolean;
  /** True when the service says it sends its name back with the code (RFC 9207), so that it must. */
  sendsIssuer?: boolean;
}

interface Client {
  clientId: string;
  clientSecret?: string;
}

interface Tokens {
  /** Set for a sign-in with an app of Catervas's own, which is looked up each time it is used. */
  provider?: Provider;
  /** Set for a sign-in made through Catervas's sign-in relay, which also renews it. */
  relay?: true;
  accessToken: string;
  refreshToken?: string;
  /** When the access token stops working, in milliseconds since 1970. */
  expiresAt?: number;
  tokenEndpoint: string;
  client: Client;
  resource: string;
  /**
   * The permissions the service says it granted, as its answer's "scope" gave them, space-separated. Left out by a
   * service that does not say, and for a sign-in kept before 26 November 2026, when Catervas began keeping it.
   */
  scope?: string;
  /**
   * Who signed in, as the service's own answer to the sign-in named them, such as an email address, for the
   * workspace's record of its agents' actions (card kcard_401b4c21ac). Left out when the service did not say, and for
   * a sign-in kept before 6 December 2026. Never looked up later or guessed.
   */
  account?: string;
}

interface Pending {
  provider?: Provider;
  /** Set for a sign-in made through the relay: the browser comes back with a hand-over code to collect there. */
  relay?: true;
  agentId: string;
  connector: string;
  verifier: string;
  redirectUri: string;
  discovery: Discovery;
  client: Client;
  resource: string;
  createdAt: number;
}

const PENDING_LIFETIME_MS = 15 * 60_000;
/** Renew a sign-in this long before it would stop working. */
const RENEW_MARGIN_MS = 60_000;
const TIMEOUT_MS = 15_000;

const base64url = (data: Buffer) => data.toString("base64url");

/** How a sign-in reaches the services. A host may give its own, as the tests do. */
type Send = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

async function getJson(url: string, fetch: Send): Promise<any | null> {
  try {
    const response = await fetch(url, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

/** Ask a connector's server where and how to sign in. */
async function discover(serverUrl: string, fetch: Send): Promise<Discovery> {
  const server = new URL(serverUrl);
  const path = server.pathname === "/" ? "" : server.pathname.replace(/\/$/, "");

  // An unauthenticated request is refused with a pointer to the sign-in details.
  let metadataUrl: string | null = null;
  let scope: string | null = null;
  try {
    const probe = await fetch(serverUrl, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: "{}",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const challenge = probe.headers.get("www-authenticate") ?? "";
    metadataUrl = /resource_metadata="([^"]+)"/.exec(challenge)?.[1] ?? null;
    scope = /scope="([^"]+)"/.exec(challenge)?.[1] ?? null;
  } catch {
    throw new CatervasError(502, "Catervas could not reach this connector's service.");
  }

  const resource =
    (metadataUrl && (await getJson(metadataUrl, fetch))) ??
    (await getJson(`${server.origin}/.well-known/oauth-protected-resource${path}`, fetch)) ??
    (await getJson(`${server.origin}/.well-known/oauth-protected-resource`, fetch));
  // Older services publish their sign-in details at their own address.
  const issuer = new URL(resource?.authorization_servers?.[0] ?? server.origin);
  const issuerPath = issuer.pathname === "/" ? "" : issuer.pathname.replace(/\/$/, "");
  const metadata =
    (await getJson(`${issuer.origin}/.well-known/oauth-authorization-server${issuerPath}`, fetch)) ??
    (await getJson(`${issuer.origin}/.well-known/openid-configuration${issuerPath}`, fetch)) ??
    (await getJson(`${issuer.origin}${issuerPath}/.well-known/openid-configuration`, fetch));

  if (!metadata?.authorization_endpoint || !metadata?.token_endpoint) {
    throw new CatervasError(
      400,
      "This service does not offer a browser sign-in that Catervas can use. Add it with a key instead.",
    );
  }
  if (!metadata.registration_endpoint && metadata.client_id_metadata_document_supported !== true) {
    throw new CatervasError(
      400,
      "This service does not let Catervas introduce itself automatically. Add it with a key instead.",
    );
  }
  // Nothing is sent to an address before it passes the checks of the security audit of 26 November 2026.
  checkPublished({
    issuer: issuer.href,
    authorizationEndpoint: metadata.authorization_endpoint,
    tokenEndpoint: metadata.token_endpoint,
    registrationEndpoint: metadata.registration_endpoint ?? null,
  });
  if (scope === null && Array.isArray(resource?.scopes_supported)) {
    scope = resource.scopes_supported.join(" ");
  }
  return {
    issuer: issuer.href,
    authorizationEndpoint: metadata.authorization_endpoint,
    tokenEndpoint: metadata.token_endpoint,
    registrationEndpoint: metadata.registration_endpoint ?? null,
    scope,
    namedIssuer: typeof metadata.issuer === "string" ? metadata.issuer : null,
    sendsIssuer: metadata.authorization_response_iss_parameter_supported === true,
    takesDescription: metadata.client_id_metadata_document_supported === true,
  };
}

/**
 * Where sign-ins under way are kept until the browser comes back. In memory by default; a host whose programs can
 * be put away between the two, as Cloudflare's objects can, keeps them in its own storage.
 */
export interface PendingSignIns {
  get(state: string): Pending | undefined;
  set(state: string, entry: Pending): void;
  delete(state: string): void;
  entries(): Iterable<[string, Pending]>;
}

export type { Pending as PendingSignIn };

export class ConnectorSignIn {
  private readonly pending: PendingSignIns;
  private readonly fetch: Send;
  private readonly clientMetadataUrl: string;
  /** The return address listed in the published description, when it differs from `redirectUri`. */
  private readonly describedReturn?: () => string;
  /** Renewals under way, so that two requests for one sign-in share a single renewal. */
  private readonly renewing = new Map<string, Promise<string | null>>();
  /**
   * When catervas.com last refused to renew, because this copy of Catervas was over its limit or blocked, until when
   * it asked Catervas to wait and what it said. Until then no renewal is sent, so that a refused copy does not keep
   * asking and use up the few requests its internet address is allowed.
   */
  private relayHeld: { until: number; said: string } | null = null;
  /** The Google app, for connectors that sign in with Google. */
  private readonly google?: GoogleApp;
  /** The app with Microsoft, for connectors that sign in with Microsoft. */
  private readonly microsoft?: MicrosoftApp;
  /** The app with Slack, for connectors that sign in with Slack. */
  private readonly slack?: SlackApp;

  constructor(
    private readonly vault: Secrets,
    /** The address the service sends the browser back to. */
    private readonly redirectUri: () => string,
    options: {
      pending?: PendingSignIns;
      fetch?: Send;
      clientMetadataUrl?: string;
      /**
       * The one return address that Catervas's published description lists for this host, for a host whose own return
       * address differs for each agent or workspace, as Catervas Cloud's does. A sign-in made with the description
       * comes back there, and its state starts with the holder's id. Left out, such a sign-in uses `redirectUri`.
       */
      describedReturn?: () => string;
      google?: GoogleApp;
      microsoft?: MicrosoftApp;
      slack?: SlackApp;
      /** Catervas's sign-in relay, used for a service where the person has no app of their own. */
      relay?: SignInRelay;
    } = {},
  ) {
    this.pending = options.pending ?? new Map<string, Pending>();
    this.clientMetadataUrl = options.clientMetadataUrl ?? CLIENT_METADATA_URL;
    this.describedReturn = options.describedReturn;
    this.fetch = options.fetch ?? ((input, init) => fetch(input, init));
    this.google = options.google;
    this.microsoft = options.microsoft;
    this.slack = options.slack;
    this.relay = options.relay;
  }

  /** Catervas's sign-in relay, when this copy of Catervas uses one. */
  private readonly relay?: SignInRelay;

  /**
   * How a service is signed in to now: with the person's own app when they registered one, else through the relay
   * when it is ready for that service, else not at all until the person registers an app.
   */
  async route(provider: Provider): Promise<"own" | "relay" | "none"> {
    if (this.appFor(provider)?.available) return "own";
    if (this.relay && (await this.relay.apps())[provider]) return "relay";
    return "none";
  }

  private appFor(provider: Provider): GoogleApp | MicrosoftApp | SlackApp | undefined {
    switch (provider) {
      case "google":
        return this.google;
      case "microsoft":
        return this.microsoft;
      case "slack":
        return this.slack;
      case "cloudflare":
        return undefined;
    }
  }

  // The holder of a sign-in is an agent, or a group of agents that share it.
  // A group's id is used here exactly as an agent's id is.
  private tokenKey(agentId: string, connector: string): string {
    return `agent/${agentId}/connector/${connector}/oauth`;
  }

  // Kept beside the sign-in, not under its key, so that removing the sign-in leaves it.
  private lapsedKey(agentId: string, connector: string): string {
    return `agent/${agentId}/connector/${connector}/lapsed`;
  }

  isSignedIn(agentId: string, connector: string): boolean {
    return this.vault.has(this.tokenKey(agentId, connector));
  }

  /**
   * The permissions the service granted to a sign-in, as it named them, or null when it is not signed in or the
   * service did not say, as for a sign-in kept before Catervas began keeping them.
   */
  grantedScopes(agentId: string, connector: string): string[] | null {
    const saved = this.vault.get(this.tokenKey(agentId, connector));
    if (!saved) return null;
    try {
      const scope = (JSON.parse(saved) as Tokens).scope;
      return typeof scope === "string" ? scope.split(/[\s,]+/).filter((each) => each !== "") : null;
    } catch {
      return null;
    }
  }

  /**
   * Who signed in to a connector, as the service named them when the sign-in was made, or null when it did not say
   * or nobody is signed in.
   */
  accountOf(agentId: string, connector: string): string | null {
    const saved = this.vault.get(this.tokenKey(agentId, connector));
    if (!saved) return null;
    try {
      const account = (JSON.parse(saved) as Tokens).account;
      return typeof account === "string" ? account : null;
    } catch {
      return null;
    }
  }

  /**
   * True when Google stopped accepting the sign-in by itself. While the owner's
   * Google app is in its test state, Google ends every sign-in after seven days.
   */
  hasLapsed(agentId: string, connector: string): boolean {
    return this.vault.has(this.lapsedKey(agentId, connector));
  }

  /**
   * Note that a sign-in stopped being accepted, so that it is still known to have ended once its keys are gone, as
   * the workspace's mailbox does for Outlook. Signing in again or signing out clears the note.
   */
  markLapsed(agentId: string, connector: string): void {
    this.vault.set(this.lapsedKey(agentId, connector), String(Date.now()));
  }

  /** Forget the sign-in here, and ask Google to cancel it too. */
  async signOut(agentId: string, connector: string): Promise<void> {
    const saved = this.vault.get(this.tokenKey(agentId, connector));
    this.vault.removePrefix(this.tokenKey(agentId, connector));
    this.vault.removePrefix(this.lapsedKey(agentId, connector));
    if (!saved || !this.google) return;
    const tokens = JSON.parse(saved) as Tokens;
    if (tokens.provider !== "google") return;
    try {
      await this.fetch(this.google.endpoints.revocationEndpoint, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token: tokens.refreshToken ?? tokens.accessToken }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      // Signed out here all the same. Google ends an unused sign-in by itself in time.
    }
  }

  /**
   * Catervas introduces itself to a service once for each holder of a sign-in, an agent or a workspace, and each
   * connector, and reuses that for the holder's later sign-ins. Until 2026-11-21 one introduction was shared by
   * every agent. A service such as Cloudflare's ends a person's earlier approval of the same introduction when they
   * approve it again, so signing a second agent in signed the first one out. Kept under the holder's own connector,
   * the introduction goes when the connector, the agent or the workspace is removed, and it is kept across a sign-out,
   * which removes only the sign-in itself. Sign-ins made before that day carry their own copy of the shared
   * introduction, so they still renew; the shared records, under `oauth-client/`, are no longer read or written.
   */
  private async client(
    discovery: Discovery,
    redirectUri: string,
    holderId: string,
    connector: string,
  ): Promise<{ client: Client; returnTo: string; described: boolean }> {
    // A service that takes Catervas's published description needs no introduction: the description's address is the ID.
    const described = () => ({
      client: { clientId: this.clientMetadataUrl },
      returnTo: this.describedReturn?.() ?? redirectUri,
      described: this.describedReturn !== undefined,
    });
    if (!discovery.registrationEndpoint) return described();
    const key = `agent/${holderId}/connector/${connector}/client/${discovery.issuer}|${redirectUri}`;
    const saved = this.vault.get(key);
    if (saved) return { client: JSON.parse(saved) as Client, returnTo: redirectUri, described: false };
    let registered: any;
    try {
      const response = await this.fetch(discovery.registrationEndpoint, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({
          client_name: "Catervas",
          redirect_uris: [redirectUri],
          grant_types: ["authorization_code", "refresh_token"],
          response_types: ["code"],
          token_endpoint_auth_method: "none",
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      registered = response.ok ? await response.json() : null;
    } catch {
      registered = null;
    }
    if (!registered?.client_id) {
      // Vercel registers only programs that come back to an address it approved, and takes the description instead.
      if (discovery.takesDescription) return described();
      throw new CatervasError(502, "The service refused to let Catervas introduce itself.");
    }
    const client: Client = {
      clientId: registered.client_id,
      ...(registered.client_secret && { clientSecret: registered.client_secret }),
    };
    this.vault.set(key, JSON.stringify(client));
    return { client, returnTo: redirectUri, described: false };
  }

  /** Start a sign-in. Returns the page to open in the browser. */
  async begin(agentId: string, connector: string, target: SignInTarget): Promise<string> {
    const now = Date.now();
    for (const [state, entry] of [...this.pending.entries()]) {
      if (now - entry.createdAt > PENDING_LIFETIME_MS) this.pending.delete(state);
    }
    if (target.google) return this.beginWithApp("google", agentId, connector, target.url, target.google.scopes, now);
    if (target.microsoft) return this.beginWithApp("microsoft", agentId, connector, target.url, target.microsoft.scopes, now);
    if (target.slack) return this.beginWithApp("slack", agentId, connector, target.url, target.slack.scopes, now);
    if (target.cloudflare) {
      checkScopes("cloudflare", target.cloudflare.scopes);
      if ((await this.route("cloudflare")) !== "relay") throw new CatervasError(503, "Cloudflare sign-in is not ready on catervas.com yet.");
      return this.beginThroughRelay("cloudflare", agentId, connector, target.url, target.cloudflare.scopes, now);
    }
    const serverUrl = target.url;
    const discovery = await discover(serverUrl, this.fetch);
    const { client, returnTo: redirectUri, described } = await this.client(discovery, this.redirectUri(), agentId, connector);
    // A sign-in that comes back to the description's one address names its holder, so the host can find it.
    const state = (described ? `${agentId}.` : "") + base64url(randomBytes(24));
    const verifier = base64url(randomBytes(32));
    this.pending.set(state, {
      agentId,
      connector,
      verifier,
      redirectUri,
      discovery,
      client,
      resource: serverUrl,
      createdAt: now,
    });
    const url = new URL(discovery.authorizationEndpoint);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("client_id", client.clientId);
    url.searchParams.set("redirect_uri", redirectUri);
    url.searchParams.set("state", state);
    // The code that comes back is only usable by whoever holds this secret.
    url.searchParams.set("code_challenge", base64url(createHash("sha256").update(verifier).digest()));
    url.searchParams.set("code_challenge_method", "S256");
    url.searchParams.set("resource", serverUrl);
    if (discovery.scope) url.searchParams.set("scope", discovery.scope);
    return url.href;
  }

  private async beginWithApp(
    provider: Exclude<Provider, "cloudflare">,
    agentId: string,
    connector: string,
    serverUrl: string,
    asked: string[],
    now: number,
  ): Promise<string> {
    const app = this.appFor(provider);
    if (!app) throw new CatervasError(400, `${PROVIDER_NAME[provider]} sign-in is not available in this installation.`);
    app.checkService(serverUrl);
    // Catervas's own app asks only for what Catervas's own features use, whoever wrote the connector.
    checkScopes(provider, asked);
    if ((await this.route(provider)) === "relay") return this.beginThroughRelay(provider, agentId, connector, serverUrl, asked, now);
    const client = app.client();
    const endpoints = app.endpoints;
    // Microsoft gives a renewal key only when "offline_access" is asked for, and the sign-in would end within the hour.
    const scopes = provider === "microsoft" && !asked.includes("offline_access") ? [...asked, "offline_access"] : asked;
    const redirectUri = appReturnAddress(provider, this.redirectUri());
    const state = base64url(randomBytes(24));
    const verifier = base64url(randomBytes(32));
    this.pending.set(state, {
      provider,
      agentId,
      connector,
      verifier,
      redirectUri,
      discovery: {
        issuer: endpoints.authorizationEndpoint,
        authorizationEndpoint: endpoints.authorizationEndpoint,
        tokenEndpoint: endpoints.tokenEndpoint,
        registrationEndpoint: null,
        scope: scopes.join(" "),
      },
      // Only the client ID is kept here; a developer's own secret, if any, is read when it is needed.
      client: { clientId: client.clientId },
      resource: serverUrl,
      createdAt: now,
    });
    const url = new URL(endpoints.authorizationEndpoint);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("client_id", client.clientId);
    url.searchParams.set("redirect_uri", redirectUri);
    url.searchParams.set("state", state);
    url.searchParams.set("code_challenge", base64url(createHash("sha256").update(verifier).digest()));
    url.searchParams.set("code_challenge_method", "S256");
    switch (provider) {
      case "google":
        url.searchParams.set("scope", scopes.join(" "));
        // Without these two, Google gives no renewal key, and the sign-in would end within the hour.
        url.searchParams.set("access_type", "offline");
        url.searchParams.set("prompt", "consent");
        break;
      case "microsoft":
        url.searchParams.set("scope", scopes.join(" "));
        // So that the person can choose which Microsoft account this agent uses, not only the one the browser has.
        url.searchParams.set("prompt", "select_account");
        break;
      case "slack":
        // The person's own permissions. "scope" would ask for a bot's, which an app signing in without a secret may not.
        url.searchParams.set("user_scope", scopes.join(","));
        break;
    }
    return url.href;
  }

  /**
   * Start a sign-in through Catervas's sign-in relay. The relay sends the browser to the service with Catervas's
   * app, and back here with a one-time hand-over code, which only this Catervas can collect: the relay is given the
   * challenge of a verifier that never leaves this computer.
   */
  private beginThroughRelay(provider: Provider, agentId: string, connector: string, serverUrl: string, asked: string[], now: number): string {
    const relay = this.relay!;
    const scopes = provider === "microsoft" && !asked.includes("offline_access") ? [...asked, "offline_access"] : asked;
    const redirectUri = this.redirectUri();
    const state = base64url(randomBytes(24));
    const verifier = base64url(randomBytes(32));
    const relayRenew = `${relay.url}/renew`;
    this.pending.set(state, {
      provider,
      relay: true,
      agentId,
      connector,
      verifier,
      redirectUri,
      discovery: { issuer: relay.url, authorizationEndpoint: `${relay.url}/start`, tokenEndpoint: relayRenew, registrationEndpoint: null, scope: scopes.join(" ") },
      client: { clientId: "catervas-relay" },
      resource: serverUrl,
      createdAt: now,
    });
    return relay.startUrl(provider, scopes, redirectUri, base64url(createHash("sha256").update(verifier).digest()), state);
  }

  /** The browser came back with a one-time code: exchange it for the sign-in. */
  async complete(state: string, code: string, iss?: string): Promise<{ agentId: string; connector: string }> {
    const entry = this.pending.get(state);
    if (!entry) throw new CatervasError(400, "This sign-in has expired. Press Connect again.");
    this.pending.delete(state);
    // A connector's service that says it sends its name back must send its own, so that a code from a service it was
    // mixed up with is never sent on (RFC 9207; security audit of 26 November 2026, finding F2). A name it sends
    // unasked is compared too.
    if (!entry.provider && !entry.relay) {
      const expected = entry.discovery.namedIssuer ?? null;
      const wrong = (entry.discovery.sendsIssuer === true && iss === undefined) || (iss !== undefined && expected !== null && iss !== expected);
      if (wrong) throw new CatervasError(400, "The sign-in came back from a different service than the one it was sent to, so Catervas did not use it. Press Connect again.");
    }
    if (entry.relay && entry.provider) {
      const answer = await this.relay!.collect(code, entry.verifier);
      const tokens = { ...(await this.read(answer, entry.provider, entry.discovery.tokenEndpoint, entry.client, entry.resource)), relay: true as const };
      this.vault.set(this.tokenKey(entry.agentId, entry.connector), JSON.stringify(tokens));
      this.vault.removePrefix(this.lapsedKey(entry.agentId, entry.connector));
      return { agentId: entry.agentId, connector: entry.connector };
    }
    const tokens = await this.request(
      entry.discovery.tokenEndpoint,
      entry.client,
      entry.resource,
      {
        grant_type: "authorization_code",
        code,
        redirect_uri: entry.redirectUri,
        code_verifier: entry.verifier,
      },
      entry.provider,
    );
    this.vault.set(this.tokenKey(entry.agentId, entry.connector), JSON.stringify(tokens));
    this.vault.removePrefix(this.lapsedKey(entry.agentId, entry.connector));
    return { agentId: entry.agentId, connector: entry.connector };
  }

  /** The agent's current sign-in for a connector, renewed first if it is about to lapse. */
  async accessToken(agentId: string, connector: string, forceRenew = false): Promise<string | null> {
    const saved = this.vault.get(this.tokenKey(agentId, connector));
    if (!saved) return null;
    const tokens = JSON.parse(saved) as Tokens;
    // Checked on every use as well, so that a sign-in can never be sent elsewhere.
    if (tokens.provider) this.appFor(tokens.provider)?.checkService(tokens.resource);
    const lapsing =
      tokens.expiresAt !== undefined && tokens.expiresAt - Date.now() < RENEW_MARGIN_MS;
    if (!forceRenew && !lapsing) return tokens.accessToken;
    if (!tokens.refreshToken) return forceRenew ? null : tokens.accessToken;
    // A sign-in made with an app this copy of Catervas no longer has, such as the one built into earlier versions.
    if (tokens.provider && !tokens.relay && this.appFor(tokens.provider)?.available === false) {
      const name = PROVIDER_NAME[tokens.provider];
      // Where the relay can sign the person in again, they are asked to, once: the relay's app cannot renew a
      // sign-in made with another app.
      if ((await this.route(tokens.provider)) === "relay") {
        this.vault.removePrefix(this.tokenKey(agentId, connector));
        this.vault.set(this.lapsedKey(agentId, connector), String(Date.now()));
        return null;
      }
      // Otherwise it is kept, so that it carries on once the person pastes the same app's ID under Your own apps.
      throw new CatervasError(
        409,
        `${name} sign-in needs an app of your own with ${name} first. Set it up in Settings, under Your own apps, and the sign-in carries on.`,
      );
    }
    // Several agents in one group can ask at the same moment. They wait for one
    // renewal: a service that replaces the renewal token each time would refuse
    // the second request and the whole group would be signed out.
    const key = this.tokenKey(agentId, connector);
    let renewal = this.renewing.get(key);
    if (!renewal) {
      renewal = this.renew(agentId, connector, tokens).finally(() => this.renewing.delete(key));
      this.renewing.set(key, renewal);
    }
    return renewal;
  }

  private async renew(agentId: string, connector: string, tokens: Tokens): Promise<string | null> {
    try {
      const renewed = tokens.relay
        ? await this.renewThroughRelay(tokens)
        : await this.request(
            tokens.tokenEndpoint,
            tokens.client,
            tokens.resource,
            { grant_type: "refresh_token", refresh_token: tokens.refreshToken! },
            tokens.provider,
          );
      // Some services keep the same renewal token and do not send it again, and some do not repeat the permissions.
      renewed.refreshToken ??= tokens.refreshToken;
      if (renewed.scope === undefined && tokens.scope !== undefined) renewed.scope = tokens.scope;
      // A renewal names nobody, so the account the first sign-in named is kept.
      if (renewed.account === undefined && tokens.account !== undefined) renewed.account = tokens.account;
      this.vault.set(this.tokenKey(agentId, connector), JSON.stringify(renewed));
      return renewed.accessToken;
    } catch (error) {
      // Only the service's own refusal ends a sign-in. When the service, or catervas.com for a sign-in made through
      // the relay, could not be reached or was in trouble, the sign-in is kept and renewed at the next use.
      if ((error as { refused?: boolean }).refused !== true) {
        const where = tokens.relay ? "catervas.com" : tokens.provider ? PROVIDER_NAME[tokens.provider] : "the service";
        const relaySaid = (error as { relaySaid?: string }).relaySaid;
        if (relaySaid) throw new CatervasError(503, `catervas.com did not renew this sign-in: ${relaySaid} The sign-in is kept.`);
        throw new CatervasError(503, `Catervas could not reach ${where} to renew this sign-in. It is kept, and Catervas tries again at the next use.`);
      }
      // The service no longer accepts this sign-in. The user has to connect again.
      this.vault.removePrefix(this.tokenKey(agentId, connector));
      // Google answers "invalid_grant" when it has ended the sign-in, as it does after seven days in its test state.
      if (tokens.provider === "google" && (error as { refusal?: string }).refusal === "invalid_grant") {
        this.vault.set(this.lapsedKey(agentId, connector), String(Date.now()));
      }
      return null;
    }
  }

  /** Renew a sign-in made through the relay, which adds Catervas's app secret and passes the service's answer back. */
  private async renewThroughRelay(tokens: Tokens): Promise<Tokens> {
    if (!this.relay || !tokens.provider) throw new CatervasError(503, "This copy of Catervas has no sign-in relay.");
    if (this.relayHeld && Date.now() < this.relayHeld.until) {
      throw Object.assign(new CatervasError(503, "catervas.com asked Catervas to wait."), { refused: false, relaySaid: this.relayHeld.said });
    }
    let answer: Response | null = null;
    try {
      answer = await this.relay.renew(tokens.provider, tokens.refreshToken!);
    } catch {
      answer = null;
    }
    // Anything but the service's own answer is the relay's trouble, which never ends a sign-in.
    if (!answer || answer.headers.get(ANSWERED_BY) !== "provider") {
      // The relay says why, such as that this copy of Catervas has renewed too often today.
      const body = answer ? ((await answer.json().catch(() => null)) as { relayError?: unknown; retryAfter?: unknown } | null) : null;
      const said = body?.relayError;
      // Over its limit, or blocked: catervas.com says how long to wait, and is not asked again until then, for at most an hour.
      if (answer && (answer.status === 429 || answer.status === 403) && typeof said === "string") {
        const seconds = typeof body?.retryAfter === "number" && body.retryAfter > 0 ? Math.min(body.retryAfter, 3600) : 60;
        this.relayHeld = { until: Date.now() + seconds * 1000, said: said.slice(0, 300) };
      }
      throw Object.assign(new CatervasError(503, "Catervas could not reach catervas.com."), {
        refused: false,
        ...(typeof said === "string" && said.length <= 300 && { relaySaid: said }),
      });
    }
    return { ...(await this.read(answer, tokens.provider, tokens.tokenEndpoint, tokens.client, tokens.resource)), relay: true };
  }

  private async request(
    tokenEndpoint: string,
    client: Client,
    resource: string,
    fields: Record<string, string>,
    provider?: Provider,
  ): Promise<Tokens> {
    const body = new URLSearchParams({ ...fields, client_id: client.clientId });
    if (provider) {
      // Google, Microsoft and Slack do not know "resource". An app on a person's computer usually has no secret; Google's has one.
      const app = this.appFor(provider)?.client();
      if (!app || app.clientId !== client.clientId) {
        throw Object.assign(
          new CatervasError(502, `This copy of Catervas signs in to ${PROVIDER_NAME[provider]} with a different app now. Press Connect again.`),
          { refused: true, refusal: "different_app" },
        );
      }
      if (app.clientSecret) body.set("client_secret", app.clientSecret);
    } else {
      body.set("resource", resource);
      if (client.clientSecret) body.set("client_secret", client.clientSecret);
    }
    let response: Response | null;
    try {
      response = await this.fetch(tokenEndpoint, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
        body,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      response = null;
    }
    return this.read(response, provider, tokenEndpoint, client, resource);
  }

  /**
   * Read a service's answer to an exchange or a renewal. A failure says whether the service refused, which ends a
   * sign-in, or could not be reached or was in trouble, which does not.
   */
  private async read(response: Response | null, provider: Provider | undefined, tokenEndpoint: string, client: Client, resource: string): Promise<Tokens> {
    let data: any = null;
    // The whole answer, before Slack's part is taken out of it: it is what names who signed in.
    let answered: any = null;
    let refusal: string | undefined;
    let refused = false;
    if (response) {
      try {
        data = await response.json();
      } catch {
        data = null;
      }
      // Slack answers 200 even when it refuses, with "ok": false beside the reason.
      if (!response.ok || (provider === "slack" && data?.ok !== true)) {
        refusal = typeof data?.error === "string" ? data.error : undefined;
        refused = response.status < 500;
        data = null;
      }
    }
    answered = data;
    // Slack gives the person's own sign-in inside "authed_user" when it is exchanged for a code, and at the top when
    // it is renewed. Nothing else of the answer, such as a bot's key, is kept.
    if (provider === "slack" && data) {
      data = typeof data.authed_user?.access_token === "string" ? data.authed_user : data;
      if (data.token_type === "bot") data = null;
    }
    const account = accountOfAnswer(answered);
    if (!data?.access_token) {
      throw Object.assign(new CatervasError(502, "The service did not complete the sign-in."), { refusal, refused });
    }
    return {
      ...(provider && { provider }),
      accessToken: data.access_token,
      ...(data.refresh_token && { refreshToken: data.refresh_token }),
      ...(typeof data.expires_in === "number" && {
        expiresAt: Date.now() + data.expires_in * 1000,
      }),
      tokenEndpoint,
      client,
      resource,
      ...(typeof data.scope === "string" && { scope: data.scope }),
      ...(account !== null && { account }),
    };
  }
}

/**
 * Who signed in, from a service's answer to a sign-in, where it says so: the email address in an OpenID sign-in's
 * identity token, the person and workspace Notion names, or the person and team Slack names. Null when it does not
 * say. The identity token comes straight from the service over its own secure address, so it is read as it is.
 */
export function accountOfAnswer(data: any): string | null {
  if (!data || typeof data !== "object") return null;
  const clean = (value: unknown) => (typeof value === "string" && value.trim() !== "" ? value.trim().slice(0, 120) : null);
  if (typeof data.id_token === "string") {
    try {
      const claims = JSON.parse(Buffer.from(data.id_token.split(".")[1] ?? "", "base64url").toString("utf8"));
      const named = clean(claims?.email) ?? clean(claims?.preferred_username);
      if (named) return named;
    } catch {
      // Not a token Catervas can read: the answer names nobody.
    }
  }
  const notionPerson = data.owner?.user;
  if (notionPerson) {
    const person = clean(notionPerson.person?.email) ?? clean(notionPerson.name);
    const workspace = clean(data.workspace_name);
    if (person) return workspace ? `${person} in ${workspace}` : person;
  }
  const slackUser = clean(data.authed_user?.id);
  if (slackUser) {
    const team = clean(data.team?.name);
    return team ? `${slackUser} in ${team}` : slackUser;
  }
  return null;
}
