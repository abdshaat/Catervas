import { CONVERSATION_PLACEHOLDER, type McpServerSpec } from "@catervas/core";
import { CatervasError } from "../../daemon/src/errors.js";
import { newId } from "../../daemon/src/names.js";
import { ConnectorSignIn, DESCRIBED_RETURN_PATH, type PendingSignIn, type PendingSignIns } from "../../daemon/src/oauth.js";
import { TOOLS_HOST, standInFor } from "./proxy.js";
import { ObjectSecrets, ObjectVault } from "./vault.js";

/**
 * A connector of a cloud agent, in the three kinds of the hosting plan, by where its key is kept:
 * - `web`: a service reached over the web, signed in from the browser. The key is outside the container: the
 *   proxy adds it to each call, which the agent makes to `http://catervas.internal/mcp/<name>`.
 * - `program`: a program inside the container that calls a service whose address is known. The key is outside:
 *   the program is given a stand-in, which the proxy swaps for the real key on calls to that address.
 * - `inside`: any other program inside the container. Its keys are inside the container, where the agent could
 *   read them, as for a Docker agent. Only an Owner adds a connector, and its view says where its key is.
 *
 * A web connector with a `keyHeader` is a service that takes a key rather than a browser sign-in: the key is sealed
 * in the agent's vault and the proxy puts it in that header of each call (as "Bearer <key>" in `authorization`).
 *
 * A web connector marked `open` is a service that needs no key and no sign-in, such as Context7: the proxy passes
 * the agent's calls on to it as they are.
 *
 * A web connector marked `workspace` is one whose tools Catervas answers itself with the workspace's own sign-in,
 * which every agent of the workspace shares: Google Search Console (card kcard_0366a13b5e). Its sign-in is begun,
 * kept and used by the workspace's object, never by the agent's.
 */
export type CloudConnector =
  | { name: string; kind: "web"; url: string; open?: boolean; keyHeader?: string; workspace?: boolean }
  | { name: string; kind: "program"; command: string; args: string[]; keyEnv: string; service: string }
  | { name: string; kind: "inside"; command: string; args: string[]; envNames: string[] };

export interface ConnectorView {
  name: string;
  kind: CloudConnector["kind"];
  /** Where its key is kept, in words for the person. */
  keyKept: string;
  /** For a web connector: whether it is signed in. */
  signedIn?: boolean;
  /** For a web connector: true when its service needs no sign-in at all. */
  open?: boolean;
  /** For a web connector: true when it takes a key, which Catervas keeps and adds to each call, and no sign-in. */
  keyed?: boolean;
  url?: string;
  service?: string;
}

/** Where the image keeps the program that stands between the agent program and a connector's program. */
export const GATE_PROGRAM = "/opt/catervas/connector-gate.mjs";

/** A program connector as the harness is given it: started through the gate, which asks Catervas before each tool call. */
function gated(connector: { name: string; command: string; args: string[] }, env: { name: string; value: string }[]): McpServerSpec {
  return {
    name: connector.name,
    command: "node",
    args: [GATE_PROGRAM, connector.command, ...connector.args],
    env: [...env, { name: "CATERVAS_GATE_URL", value: `http://${TOOLS_HOST}/gate/${connector.name}` }, { name: "CATERVAS_GATE_SECRET", value: "catervas-proxy" }],
  };
}

const NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
const ENV = /^[A-Z_][A-Z0-9_]{0,63}$/;
const HOST = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
/** The name of a header a key is sent in, such as authorization or x-api-key. */
const HEADER = /^[a-z0-9][a-z0-9-]{0,63}$/;
/**
 * Catervas's own tools reach the agent under names such as catervas-workspace, after the agent's own connectors, so
 * a connector of the same name was lost when the agent started (seen on staging, 25 November 2026).
 */
const OWN_NAMES = /^catervas/;

/**
 * A connector as an Owner gave it, checked, with the secrets that go with it: the key of a `program` connector,
 * the environment of an `inside` one. Throws a refusal in plain words.
 */
export function connectorFrom(body: unknown): { connector: CloudConnector; key?: string; env?: Record<string, string> } {
  const given = (body ?? {}) as Record<string, unknown>;
  const name = typeof given.name === "string" ? given.name.trim().toLowerCase() : "";
  if (!NAME.test(name)) throw new CatervasError(400, "Give the connector a short name of small letters, digits and dashes.");
  if (OWN_NAMES.test(name)) throw new CatervasError(400, 'Names that begin with "catervas" are kept for Catervas\'s own tools. Choose another name.');
  const words = (value: unknown) => Array.isArray(value) && value.every((each) => typeof each === "string");
  if (given.kind === "web") {
    let url: URL;
    try {
      url = new URL(String(given.url));
    } catch {
      throw new CatervasError(400, "Give the address of the connector's service, starting with https://.");
    }
    if (url.protocol !== "https:") throw new CatervasError(400, "A connector's service must be reached over https.");
    if (given.open !== undefined && typeof given.open !== "boolean") throw new CatervasError(400, 'Say with "open" true or false whether the service needs no sign-in.');
    if (given.key !== undefined) {
      // A service that takes a key: the key is kept outside the container and added to each call.
      if (given.open === true) throw new CatervasError(400, "A service that needs no sign-in takes no key. Leave one of the two out.");
      if (typeof given.key !== "string" || given.key.trim().length < 8) throw new CatervasError(400, "Paste the service's key.");
      const header = given.keyHeader === undefined ? "authorization" : String(given.keyHeader).trim().toLowerCase();
      if (!HEADER.test(header)) throw new CatervasError(400, 'Say in "keyHeader" the name of the header the service reads its key from, such as x-api-key.');
      return { connector: { name, kind: "web", url: url.href, keyHeader: header }, key: given.key.trim() };
    }
    // A service that needs no sign-in is called as it is; any other is signed in to from the browser after adding it.
    return { connector: { name, kind: "web", url: url.href, ...(given.open === true && { open: true }) } };
  }
  if (given.kind !== "program" && given.kind !== "inside") throw new CatervasError(400, 'Say what kind of connector it is: "web", "program" or "inside".');
  if (typeof given.command !== "string" || given.command.trim() === "") throw new CatervasError(400, "Say which command starts the connector's program.");
  const args = given.args === undefined ? [] : words(given.args) ? (given.args as string[]) : null;
  if (!args) throw new CatervasError(400, 'Give the program\'s arguments as a list of words, in "args".');
  if (given.kind === "program") {
    const keyEnv = String(given.keyEnv ?? "");
    const service = String(given.service ?? "").toLowerCase();
    if (!ENV.test(keyEnv)) throw new CatervasError(400, 'Say in "keyEnv" the name of the setting the program reads its key from, such as WEATHER_API_KEY.');
    if (!HOST.test(service)) throw new CatervasError(400, 'Say in "service" the address the program calls, as a host name such as api.example.com.');
    if (typeof given.key !== "string" || given.key.trim().length < 8) throw new CatervasError(400, "Paste the program's key.");
    return { connector: { name, kind: "program", command: given.command.trim(), args, keyEnv, service }, key: given.key.trim() };
  }
  const env = (given.env ?? {}) as Record<string, unknown>;
  if (typeof env !== "object" || Object.entries(env).some(([key, value]) => !ENV.test(key) || typeof value !== "string")) {
    throw new CatervasError(400, 'Give the program\'s settings in "env", each a name in capital letters with words as its value.');
  }
  return { connector: { name, kind: "inside", command: given.command.trim(), args, envNames: Object.keys(env) }, env: env as Record<string, string> };
}

const KEY_KEPT = {
  web: "Outside the container. Catervas adds it to each call, and the agent never sees it.",
  program: "Outside the container. The program is given a stand-in, which Catervas swaps for the key on its way out.",
  inside: "Inside the agent's container, where the agent could read it.",
} as const;
const OPEN_KEPT = "It needs no key and no sign-in.";
const KEYED_KEPT = "Its key is kept outside the container. Catervas adds it to each call, and the agent never sees it.";

/**
 * What GitHub's sign-in for one agent needs: Catervas's own app on GitHub, and GitHub's addresses. A person only
 * signs in; nobody registers an app or types a token.
 */
export interface GitHubSignInConfig {
  clientId: string | null;
  /** The app's secret, which only renewing a sign-in needs. */
  clientSecret: string | null;
  webUrl: string;
  apiUrl: string;
}

/** Catervas's own app on GitHub and GitHub's addresses, from the deployment's settings. */
export async function gitHubConfigOf(env: {
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string | { get(): Promise<string> };
  GITHUB_WEB_URL?: string;
  GITHUB_API_URL?: string;
}): Promise<GitHubSignInConfig> {
  const secret = env.GITHUB_CLIENT_SECRET;
  return {
    clientId: env.GITHUB_CLIENT_ID?.trim() || null,
    clientSecret: (typeof secret === "string" ? secret : await secret?.get().catch(() => undefined))?.trim() || null,
    webUrl: env.GITHUB_WEB_URL || "https://github.com",
    apiUrl: env.GITHUB_API_URL || "https://api.github.com",
  };
}

interface DeviceAttempt {
  id: string;
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  intervalMs: number;
  nextAt: number;
  expiresAt: number;
  status: "waiting" | "done" | "failed";
  login?: string;
  error?: string;
}

export type Send = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

/** What the workspace's object does for a connector marked `workspace`, which answers it with the workspace's sign-in. */
export interface WorkspaceConnectors {
  signedIn(name: string): Promise<boolean>;
  /** Begin the workspace's sign-in, with the browser coming back to `origin`. */
  beginSignIn(name: string, origin: string): Promise<string>;
  /** Sign the whole workspace out, which signs out every agent of the workspace that holds the connector. */
  signOut(name: string): Promise<void>;
  call(name: string, method: string, headers: Record<string, string>, body: string | null): Promise<Response>;
}

const LIST = "agent.connectors";
const ATTEMPTS = "agent.github-attempts";
const ACCOUNT = "agent.github-account";
/** When GitHub ends the agent's sign-in, where it says so. */
const EXPIRES = "agent.github-expires";
/** Renew a GitHub sign-in this long before GitHub ends it. */
const RENEW_BEFORE_MS = 5 * 60_000;
const PENDING = "oauth-pending/";

/**
 * One agent's connectors and its GitHub sign-in, kept in the agent's object: what each connector is, in its list,
 * and every key and sign-in sealed in the agent's vault. What the container is given comes from here at each
 * waking, so a change holds from the agent's next waking.
 */
export class AgentConnections {
  private signIns: ConnectorSignIn | null = null;
  private secrets: ObjectSecrets | null = null;
  /** The address the browser is sent back to, set by the call that begins a sign-in. */
  private redirect = "";

  constructor(
    private readonly kv: SyncKvStorage,
    private readonly vault: ObjectVault,
    private readonly keyBytes: () => Promise<Uint8Array | null>,
    private readonly agentId: () => string,
    private readonly send: Send,
    private readonly workspace: WorkspaceConnectors | null = null,
  ) {}

  /** Whether the workspace is signed in to a connector marked `workspace`; false when the agent is in no workspace. */
  private async workspaceSignedIn(name: string): Promise<boolean> {
    return (await this.workspace?.signedIn(name).catch(() => false)) ?? false;
  }

  list(): CloudConnector[] {
    return this.kv.get<CloudConnector[]>(LIST) ?? [];
  }

  async views(): Promise<ConnectorView[]> {
    const signIns = await this.signInsOrNull();
    const workspaceSignedIn = new Map<string, boolean>();
    for (const connector of this.list()) if (connector.kind === "web" && connector.workspace) workspaceSignedIn.set(connector.name, await this.workspaceSignedIn(connector.name));
    return this.list().map((connector) => ({
      name: connector.name,
      kind: connector.kind,
      keyKept: connector.kind === "web" && connector.open ? OPEN_KEPT : connector.kind === "web" && connector.keyHeader ? KEYED_KEPT : KEY_KEPT[connector.kind],
      ...(connector.kind === "web" &&
        (connector.open
          ? { url: connector.url, open: true }
          : connector.keyHeader
            ? { url: connector.url, keyed: true }
            : connector.workspace
              ? { url: connector.url, signedIn: workspaceSignedIn.get(connector.name) ?? false }
              : { url: connector.url, signedIn: signIns?.isSignedIn(this.agentId(), connector.name) ?? false })),
      ...(connector.kind === "program" && { service: connector.service }),
    }));
  }

  async add(given: { connector: CloudConnector; key?: string; env?: Record<string, string> }, by: string | null): Promise<ConnectorView[]> {
    const { connector } = given;
    if (connector.kind === "program" || (connector.kind === "web" && connector.keyHeader)) await this.vault.set(`connector/${connector.name}/key`, given.key!, by);
    // A program with no settings has nothing to seal, which also lets a deployment without a vault key run it.
    if (connector.kind === "inside" && connector.envNames.length > 0) await this.vault.set(`connector/${connector.name}/env`, JSON.stringify(given.env ?? {}), by);
    this.kv.put(LIST, [...this.list().filter((each) => each.name !== connector.name), connector]);
    return this.views();
  }

  /**
   * The account a connector acts as, as the service named it when the person signed in, for the workspace's record
   * of the agent's actions. Null for a connector with a key or no sign-in, and for a service that did not say.
   */
  async accountOf(name: string): Promise<string | null> {
    if (!this.list().some((each) => each.name === name)) return null;
    return (await this.signInsOrNull())?.accountOf(this.agentId(), name) ?? null;
  }

  async remove(name: string): Promise<ConnectorView[]> {
    this.kv.put(LIST, this.list().filter((each) => each.name !== name));
    for (const kept of this.vault.names(`connector/${name}/`)) this.vault.remove(kept);
    // A connector marked `workspace` keeps the workspace's sign-in, which the workspace's other agents share.
    await (await this.signInsOrNull())?.signOut(this.agentId(), name);
    return this.views();
  }

  /**
   * The connectors as the harness is given them. A web connector's address is Catervas's own, which the proxy takes
   * and adds the sign-in to.
   *
   * A service that needs no sign-in has nothing to add, so an agent whose internet is open (`direct`) is given its
   * real address and calls it itself. Some services, Exa among them, turn away calls that come through Cloudflare's
   * Workers, as the proxy's do. An agent whose internet is locked still reaches it through the proxy. `direct` says
   * for each such connector whether it may go direct: only when Catervas's check of the levels of access would allow
   * every call to it anyway, because a direct call is never checked.
   *
   * A program connector runs inside the container through `connector-gate.mjs`, which asks Catervas, at
   * `http://catervas.internal/gate/<name>`, before each tool call, as on a person's own computer. The proxy knows the
   * agent from its container, so the secret it is given is only a word.
   */
  async servers(direct: (name: string) => boolean = () => false): Promise<McpServerSpec[]> {
    const servers: McpServerSpec[] = [];
    const signIns = await this.signInsOrNull();
    for (const connector of this.list()) {
      // A web connector nobody has signed in to yet is left out: the harness would be refused by it, and then says in
      // every conversation that the connector failed to start. It is given from the first waking after the sign-in.
      if (connector.kind === "web" && !connector.open && !connector.keyHeader) {
        const signedIn = connector.workspace ? await this.workspaceSignedIn(connector.name) : (signIns?.isSignedIn(this.agentId(), connector.name) ?? false);
        if (!signedIn) continue;
      }
      if (connector.kind === "web") {
        const url = connector.open && direct(connector.name) ? connector.url : `http://${TOOLS_HOST}/mcp/${connector.name}`;
        // The conversation's own id goes with each call, so that a question about a tool shows in the conversation that asked.
        servers.push({ type: "http", name: connector.name, url, headers: url === connector.url ? [] : [{ name: "X-Catervas-Conversation", value: CONVERSATION_PLACEHOLDER }] });
      }
      if (connector.kind === "program") {
        servers.push(gated(connector, [{ name: connector.keyEnv, value: standInFor(`connector/${connector.name}/key`) }]));
      }
      if (connector.kind === "inside") {
        const env = connector.envNames.length === 0 ? {} : (JSON.parse((await this.vault.get(`connector/${connector.name}/env`)) ?? "{}") as Record<string, string>);
        servers.push(gated(connector, Object.entries(env).map(([name, value]) => ({ name, value }))));
      }
    }
    return servers;
  }

  /** The addresses a program connector calls, each with the name in the vault of the key the proxy swaps in. */
  keyed(): { host: string; secret: string }[] {
    return this.list().flatMap((connector) => (connector.kind === "program" ? [{ host: connector.service, secret: `connector/${connector.name}/key` }] : []));
  }

  // ---- Browser sign-in for a web connector ----------------------------

  /**
   * Sign a web connector out. For a connector marked `workspace` that is the workspace's sign-in, which the
   * workspace's other agents share: they are signed out too.
   */
  async signOut(name: string): Promise<ConnectorView[]> {
    const connector = this.list().find((each) => each.name === name);
    if (!connector || connector.kind !== "web") throw new CatervasError(404, "This agent has no web connector of that name.");
    if (connector.workspace) {
      if (!this.workspace) throw new CatervasError(409, `${connector.name} signs in for a whole workspace, and this agent is in none.`);
      await this.workspace.signOut(name);
    } else {
      await (await this.signInsOrNull())?.signOut(this.agentId(), name);
    }
    return this.views();
  }

  /** Start a connector's sign-in. Gives the page to open in the browser, which comes back to `origin`. */
  async beginSignIn(name: string, origin: string): Promise<string> {
    const connector = this.list().find((each) => each.name === name);
    if (!connector) throw new CatervasError(404, "This agent has no connector of that name.");
    if (connector.kind !== "web") throw new CatervasError(400, "Only a connector reached over the web is signed in from the browser.");
    if (connector.open) throw new CatervasError(400, `${connector.name} needs no sign-in: the agent can use it as it is.`);
    if (connector.keyHeader) throw new CatervasError(400, `${connector.name} uses the key it was added with, so it has no sign-in. To change the key, remove the connector and add it again.`);
    // The workspace's own sign-in, which comes back to the workspace and which every agent of the workspace shares.
    if (connector.workspace) {
      if (!this.workspace) throw new CatervasError(409, `${connector.name} signs in for a whole workspace, and this agent is in none.`);
      return this.workspace.beginSignIn(name, origin);
    }
    this.redirect = `${origin}/api/oauth/callback/${encodeURIComponent(this.agentId())}`;
    return (await this.signInsOrThrow()).begin(this.agentId(), name, { url: connector.url });
  }

  async completeSignIn(state: string, code: string, iss?: string): Promise<{ connector: string }> {
    const done = await (await this.signInsOrThrow()).complete(state, code, iss);
    return { connector: done.connector };
  }

  /**
   * A call from the agent's container to a web connector, passed on by the proxy, with the agent's sign-in put in.
   * A sign-in the service says has lapsed is renewed once and the call tried again.
   */
  async call(name: string, method: string, headers: Record<string, string>, body: string | null): Promise<Response> {
    const connector = this.list().find((each) => each.name === name);
    if (!connector || connector.kind !== "web") return Response.json({ error: "This agent has no web connector of that name." }, { status: 404 });
    if (connector.workspace) {
      if (!this.workspace) return Response.json({ error: `${name} signs in for a whole workspace, and this agent is in none.` }, { status: 409 });
      return this.workspace.call(name, method, headers, body);
    }
    // A call made from here names no program, and some services' firewalls turn such calls away.
    headers = { "user-agent": "Catervas", ...headers };
    if (connector.open) return this.send(connector.url, { method, headers, body });
    if (connector.keyHeader) {
      const key = await this.vault.get(`connector/${name}/key`);
      if (!key) return Response.json({ error: `${name} has no key kept. An Owner removes it and adds it again with its key.` }, { status: 401 });
      const header = connector.keyHeader;
      // Whatever the container put in that header is dropped, so that only the kept key reaches the service.
      const others = Object.fromEntries(Object.entries(headers).filter(([each]) => each.toLowerCase() !== header));
      return this.send(connector.url, { method, headers: { ...others, [header]: header === "authorization" ? `Bearer ${key}` : key }, body });
    }
    const signIns = await this.signInsOrNull();
    const go = async (renew: boolean) => {
      const token = await signIns?.accessToken(this.agentId(), name, renew);
      if (!token) return null;
      return this.send(connector.url, { method, headers: { ...headers, authorization: `Bearer ${token}` }, body });
    };
    let answer = await go(false);
    if (answer?.status === 401) answer = await go(true);
    return answer ?? Response.json({ error: `${name} is not signed in yet. An Owner signs it in from the agent's connectors.` }, { status: 401 });
  }

  // ---- GitHub, signed in with a code shown to the person ----------------

  /**
   * Begin the agent's GitHub sign-in by GitHub's "device flow", as the daemon does: the person is shown a short
   * code to confirm on github.com. No address of ours is given to GitHub, so nothing comes back to the Worker.
   */
  async beginGitHub(config: GitHubSignInConfig): Promise<Omit<DeviceAttempt, "deviceCode" | "intervalMs" | "nextAt">> {
    if (!config.clientId) throw new CatervasError(400, "GitHub sign-in is not set up for this deployment: it needs Catervas registered with GitHub as an OAuth app.");
    const response = await this.form(`${config.webUrl}/login/device/code`, { client_id: config.clientId, scope: "repo read:user user:email" });
    if (typeof response?.device_code !== "string") throw new CatervasError(502, "GitHub did not start the sign-in. Try again in a moment.");
    const now = Date.now();
    const interval = (typeof response.interval === "number" ? response.interval : 5) * 1000;
    const attempt: DeviceAttempt = {
      id: newId("gh"),
      deviceCode: response.device_code,
      userCode: response.user_code,
      verificationUri: response.verification_uri,
      intervalMs: interval,
      nextAt: now + interval,
      expiresAt: now + (typeof response.expires_in === "number" ? response.expires_in : 900) * 1000,
      status: "waiting",
    };
    this.kv.put(ATTEMPTS, [...(this.kv.get<DeviceAttempt[]>(ATTEMPTS) ?? []).filter((each) => each.expiresAt > now), attempt]);
    return this.shown(attempt);
  }

  /** How a GitHub sign-in stands. While it waits, GitHub is asked once, no sooner than it allows. */
  async gitHubAttempt(id: string, config: GitHubSignInConfig): Promise<Omit<DeviceAttempt, "deviceCode" | "intervalMs" | "nextAt">> {
    const all = this.kv.get<DeviceAttempt[]>(ATTEMPTS) ?? [];
    const attempt = all.find((each) => each.id === id);
    if (!attempt) throw new CatervasError(404, "That sign-in is no longer in progress.");
    const now = Date.now();
    if (attempt.status === "waiting" && now >= attempt.expiresAt) {
      attempt.status = "failed";
      attempt.error = "The code expired before it was confirmed. Start again.";
    } else if (attempt.status === "waiting" && now >= attempt.nextAt && config.clientId) {
      const response = await this.form(`${config.webUrl}/login/oauth/access_token`, {
        client_id: config.clientId,
        device_code: attempt.deviceCode,
        grant_type: "urn:ietf:params:oauth:grant-type:device_code",
      });
      attempt.nextAt = now + attempt.intervalMs;
      if (typeof response?.access_token === "string") {
        const user = await this.send(`${config.apiUrl}/user`, { headers: { authorization: `Bearer ${response.access_token}`, accept: "application/vnd.github+json", "user-agent": "Catervas" } })
          .then((answer) => (answer.ok ? (answer.json() as Promise<{ login?: string }>) : null))
          .catch(() => null);
        await this.keepGitHub(response);
        attempt.status = "done";
        attempt.login = user?.login ?? undefined;
        this.kv.put(ACCOUNT, { login: attempt.login ?? null, at: now });
      } else if (response?.error === "slow_down") {
        attempt.intervalMs += 5000;
        attempt.nextAt = now + attempt.intervalMs;
      } else if (response?.error !== "authorization_pending") {
        attempt.status = "failed";
        attempt.error = response?.error === "access_denied" ? "The sign-in was refused on GitHub." : "The code expired before it was confirmed. Start again.";
      }
    }
    this.kv.put(ATTEMPTS, all);
    return this.shown(attempt);
  }

  /**
   * The agent's GitHub sign-in, renewed first when GitHub is about to end it. GitHub ends a sign-in through an app
   * after some hours and gives a renewal with it; renewing needs the app's secret. A sign-in GitHub no longer
   * renews is forgotten, and the agent has to be signed in again.
   */
  async gitHubToken(config: GitHubSignInConfig): Promise<string | undefined> {
    const token = await this.vault.get("github-token");
    const expires = this.kv.get<number>(EXPIRES);
    if (!token || expires === undefined || expires - Date.now() > RENEW_BEFORE_MS) return token;
    const refresh = await this.vault.get("github-refresh");
    if (!refresh || !config.clientId || !config.clientSecret) return token;
    const renewed = await this.form(`${config.webUrl}/login/oauth/access_token`, {
      client_id: config.clientId,
      client_secret: config.clientSecret,
      grant_type: "refresh_token",
      refresh_token: refresh,
    });
    if (typeof renewed?.access_token !== "string") {
      if (expires < Date.now()) {
        this.vault.remove("github-token");
        this.vault.remove("github-refresh");
        this.kv.delete(EXPIRES);
        return undefined;
      }
      return token;
    }
    await this.keepGitHub(renewed);
    return renewed.access_token;
  }

  private async keepGitHub(response: Record<string, any>): Promise<void> {
    await this.vault.set("github-token", response.access_token, null);
    if (typeof response.refresh_token === "string") await this.vault.set("github-refresh", response.refresh_token, null);
    if (typeof response.expires_in === "number") this.kv.put(EXPIRES, Date.now() + response.expires_in * 1000);
    else this.kv.delete(EXPIRES);
  }

  /** The GitHub account the agent is signed in as, when it signed in from the browser. */
  gitHubAccount(): { login: string | null; at: number } | null {
    return this.kv.get(ACCOUNT) ?? null;
  }

  forgetGitHubAccount(): void {
    this.kv.delete(ACCOUNT);
    this.kv.delete(EXPIRES);
    this.vault.remove("github-refresh");
  }

  // ---- Inside ------------------------------------------------------------

  private shown(attempt: DeviceAttempt) {
    const { deviceCode: _code, intervalMs: _interval, nextAt: _next, ...shown } = attempt;
    return shown;
  }

  private async form(url: string, fields: Record<string, string>): Promise<Record<string, any> | null> {
    try {
      const answer = await this.send(url, { method: "POST", headers: { accept: "application/json", "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields) });
      return (await answer.json()) as Record<string, any>;
    } catch {
      return null;
    }
  }

  private async signInsOrNull(): Promise<ConnectorSignIn | null> {
    if (this.signIns) return this.signIns;
    const key = await this.keyBytes();
    if (!key) return null;
    this.secrets = new ObjectSecrets(this.kv, key);
    const secrets = this.secrets;
    // Sign-ins under way are kept sealed in the vault, because the object may be put away before the browser is back.
    const pending: PendingSignIns = {
      get: (state) => {
        const kept = secrets.get(PENDING + state);
        return kept ? (JSON.parse(kept) as PendingSignIn) : undefined;
      },
      set: (state, entry) => secrets.set(PENDING + state, JSON.stringify(entry)),
      delete: (state) => secrets.removePrefix(PENDING + state),
      entries: () => this.vault.names(PENDING).flatMap((name) => {
        const entry = pending.get(name.slice(PENDING.length));
        return entry ? [[name.slice(PENDING.length), entry] as [string, PendingSignIn]] : [];
      }),
    };
    // A service that refuses to register Catervas for this agent's own address comes back to the one address listed
    // in Catervas's published description instead (DESCRIBED_RETURN_PATH), as Vercel does.
    this.signIns = new ConnectorSignIn(secrets, () => this.redirect, {
      pending,
      fetch: this.send,
      describedReturn: () => new URL(DESCRIBED_RETURN_PATH, this.redirect).href,
    });
    return this.signIns;
  }

  private async signInsOrThrow(): Promise<ConnectorSignIn> {
    const signIns = await this.signInsOrNull();
    if (!signIns) throw new CatervasError(503, "This deployment has no vault key, so it cannot keep sign-ins.");
    return signIns;
  }
}
