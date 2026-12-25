import { createHash, createPublicKey, randomBytes, verify } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";

/*
 * A stand-in for Catervas's account service (accounts.catervas.com), for the daemon's tests. It holds to the same
 * rules as the real one for a link and for a computer's signed proof: ES256 over { iss, htm, htu, iat, bh }, with the
 * typ "catervas-proof+jwt", at most 120 seconds old. So a daemon that passes here signs as the real service checks.
 */

const sha = (text: string) => createHash("sha256").update(text).digest("base64url");
const fromB64 = (text: string) => JSON.parse(Buffer.from(text, "base64url").toString("utf8"));

interface Computer {
  id: string;
  email: string;
  name: string;
  publicJwk: JsonWebKey;
  installation: string;
  /** Its public key for the encrypted channel, once it lets phones in. */
  channel?: string | null;
  /** The same for browsers, with a key of its own. */
  browserChannel?: string;
}

/** A browser that signed in to the account at catervas.com. */
interface Browser {
  id: string;
  email: string;
  name: string;
  channel: string;
}

interface Phone {
  id: string;
  email: string;
  /** The one computer it reaches, or null for a phone that signed in to the account. */
  computer: string | null;
  name: string;
  platform: string;
  channel: string;
  publicJwk: JsonWebKey;
}

export interface SeenRequest {
  method: string;
  path: string;
  computer: string | null;
}

export class FakeAccounts {
  origin = "";
  /** Every request that reached the service, in order. The silent test reads its length. */
  readonly requests: SeenRequest[] = [];
  readonly computers = new Map<string, Computer>();
  /** Accounts the owner invited to mail providers that are not open to everybody. */
  readonly testers = new Set<string>();
  /** Accounts the owner opened phones for: only their computers are told of the phone relay. */
  readonly phonesOpen = new Set<string>();
  /** Ended connections, as the daemon asked. */
  readonly ended: string[] = [];
  /** The phones of every account, by id. */
  readonly phones = new Map<string, Phone>();
  /** Phones the person said yes to in the browser, by the code the app then collects. */
  private readonly phoneCodes = new Map<string, Omit<Phone, "id" | "computer"> & { challenge: string }>();
  /** Who is signed in to the account service in the phone's browser. */
  phoneBrowser = "sam@example.com";
  /** The browsers of every account, by id. */
  readonly browsers = new Map<string, Browser>();
  /** The relay for browsers, which each computer is told while it is set. */
  dashboardRelay: string | null = null;
  /** The phone relay's address, which a phone is told. */
  relay: string | null = null;
  /** A refusal for the next phones, or null to register them. */
  refusePhones: { status: number; words: string } | null = null;
  /** Answers with 503 to these addresses, as when the service is away for them. */
  readonly away = new Set<string>();
  /** Called before `GET /me` is answered, to try what happens while the question is open. */
  beforeMe: (() => Promise<void>) | null = null;
  /** Called after `GET /me` made its answer and before it sends it, to let a newer answer overtake it. */
  afterMe: (() => Promise<void>) | null = null;
  /** Phones that a service in the wrong hands names beside the true ones. */
  readonly falsePhones: unknown[] = [];
  /** Seconds to add to this service's clock, to try a computer whose clock is wrong. */
  clockSkewSeconds = 0;
  private counter = 0;
  /** The names of the people, by email address. One who signs in by email code has none. */
  readonly names = new Map<string, string>();
  private readonly links = new Map<string, { email: string; installation: string; publicJwk: JsonWebKey; name: string; challenge: string }>();
  private readonly server = http.createServer((request, response) => void this.handle(request, response));

  async start(): Promise<this> {
    await new Promise<void>((resolve) => this.server.listen(0, "127.0.0.1", resolve));
    this.origin = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    return this;
  }

  stop(): Promise<void> {
    return new Promise((resolve) => this.server.close(() => resolve()));
  }

  /**
   * What the person does in the browser: open the link address Catervas gave, sign in as `email` and press "Link
   * this computer". Gives the address the browser is sent back to, on the person's own computer.
   */
  confirm(linkUrl: string, email: string): string {
    const url = new URL(linkUrl);
    if (url.origin !== this.origin || url.pathname !== "/link") throw new Error(`Not this service's link address: ${linkUrl}`);
    const ask = url.searchParams;
    const returnTo = new URL(ask.get("return")!);
    if (!["127.0.0.1", "localhost", "[::1]"].includes(returnTo.hostname) || returnTo.pathname !== "/api/account/callback" || returnTo.search !== "") {
      throw new Error(`The real service refuses this return address: ${returnTo.href}`);
    }
    if (!/^[A-Za-z0-9_-]{43}$/.test(ask.get("challenge") ?? "") || !/^[A-Za-z0-9_-]{16,200}$/.test(ask.get("state") ?? "") || !/^[A-Za-z0-9_-]{16,64}$/.test(ask.get("installation") ?? "")) {
      throw new Error("The real service refuses this link: a part is missing or malformed.");
    }
    const publicJwk = fromB64(ask.get("key")!) as JsonWebKey;
    if (publicJwk.kty !== "EC" || publicJwk.crv !== "P-256" || "d" in publicJwk) throw new Error("The real service refuses this key.");
    const code = randomBytes(24).toString("base64url");
    this.links.set(code, { email, installation: ask.get("installation")!, publicJwk, name: ask.get("name")!, challenge: ask.get("challenge")! });
    returnTo.searchParams.set("code", code);
    returnTo.searchParams.set("state", ask.get("state")!);
    return returnTo.href;
  }

  /** Remove a computer, as the person does on their account page. */
  remove(computer: string): void {
    this.computers.delete(computer);
  }

  /** Check a computer's proof as the real account service does, for the relay's stand-in. */
  verify(computer: string, proof: string, expected: { htm: string; htu: string; bh: string }): "ok" | "late" | "bad" | "unlinked" {
    const known = this.computers.get(computer);
    return known ? this.proven(known.publicJwk, proof, { iss: computer, ...expected }) : "unlinked";
  }

  /** Check a phone's proof as the real account service does, for the phone relay's stand-in. */
  verifyPhone(phone: string, computer: string, proof: string, expected: { htm: string; htu: string; bh: string }): boolean {
    const known = this.phones.get(phone);
    return known !== undefined && this.reached(known).some((each) => each.id === computer) && this.proven(known.publicJwk, proof, { iss: phone, ...expected }) === "ok";
  }

  /** The computers that a phone may reach. */
  private reached(phone: Phone): Computer[] {
    return [...this.computers.values()].filter((each) => each.email === phone.email && !!each.channel && (phone.computer === null || phone.computer === each.id));
  }

  /** What the person does in the phone's browser: say yes. Gives the address the browser goes back to. */
  sayYesToPhone(signInUrl: string): string {
    const url = new URL(signInUrl);
    if (url.origin !== this.origin || url.pathname !== "/phone/sign-in") throw new Error(`Not this service's sign-in address: ${signInUrl}`);
    const ask = url.searchParams;
    const code = randomBytes(24).toString("base64url");
    this.phoneCodes.set(code, { email: this.phoneBrowser, name: ask.get("name")!, platform: ask.get("platform")!, channel: ask.get("channel")!, publicJwk: fromB64(ask.get("key")!) as JsonWebKey, challenge: ask.get("challenge")! });
    return `${ask.get("return")}?${new URLSearchParams({ code, state: ask.get("state")! })}`;
  }

  /** The phones that may reach a computer, as `GET /me` tells it. */
  phonesOf(computer: { id: string; email: string }): { id: string; name: string; platform: string; channel: string; way: "account" | "code" }[] {
    return [...this.phones.values()]
      .filter((phone) => phone.email === computer.email && (phone.computer === null || phone.computer === computer.id))
      .map(({ id, name, platform, channel, computer: only }) => ({ id, name, platform, channel, way: only === null ? "account" : "code" }));
  }

  private proven(publicJwk: JsonWebKey, proof: string, expected: { iss: string; htm: string; htu: string; bh: string }): "ok" | "late" | "bad" {
    const [head, payload, signature] = proof.split(".");
    if (!head || !payload || !signature) return "bad";
    let header: Record<string, unknown>;
    let claims: Record<string, unknown>;
    try {
      header = fromB64(head);
      claims = fromB64(payload);
    } catch {
      return "bad";
    }
    if (header.alg !== "ES256" || header.typ !== "catervas-proof+jwt") return "bad";
    const key = createPublicKey({ key: publicJwk as never, format: "jwk" });
    if (!verify("sha256", Buffer.from(`${head}.${payload}`), { key, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url"))) return "bad";
    if (claims.iss !== expected.iss || claims.htm !== expected.htm || claims.htu !== expected.htu || claims.bh !== expected.bh) return "bad";
    if (typeof claims.iat !== "number") return "bad";
    return Math.abs(Date.now() / 1000 + this.clockSkewSeconds - claims.iat) <= 120 ? "ok" : "late";
  }

  private async handle(request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
    const url = new URL(request.url ?? "/", this.origin);
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const text = Buffer.concat(chunks).toString("utf8");
    const computerId = (request.headers["x-catervas-computer"] as string | undefined) ?? null;
    const proof = (request.headers["x-catervas-proof"] as string | undefined) ?? "";
    this.requests.push({ method: request.method ?? "", path: url.pathname, computer: computerId });
    // The app's web build, which only the tests use, asks from another origin. A phone's app has no such rule.
    const open = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
    const json = (status: number, body: unknown) => {
      response.writeHead(status, { "content-type": "application/json", ...open });
      response.end(JSON.stringify(body));
    };
    const htu = this.origin + url.pathname;
    if ([...this.away].some((path) => url.pathname.startsWith(path))) return json(503, { error: "away" });
    if (url.pathname === "/me" && this.beforeMe) {
      const before = this.beforeMe;
      this.beforeMe = null;
      await before();
    }
    if (request.method === "OPTIONS") {
      this.requests.pop();
      response.writeHead(204, open);
      return void response.end();
    }

    if (request.method === "GET" && url.pathname === "/phone/sign-in") {
      response.writeHead(200, { "content-type": "text/html" });
      return void response.end(`<!doctype html><title>Stand-in</title><h1>Sign in on this phone?</h1><a href="${this.sayYesToPhone(url.href).replaceAll("&", "&amp;")}">Sign in on this phone</a>`);
    }
    if (request.method === "POST" && url.pathname === "/phone/collect") {
      const body = JSON.parse(text) as { code: string; verifier: string };
      const waiting = this.phoneCodes.get(body.code);
      this.phoneCodes.delete(body.code);
      if (!waiting) return json(404, { error: "gone", words: "This sign-in is too old, or it was already used. Try again." });
      if (sha(body.verifier) !== waiting.challenge || this.proven(waiting.publicJwk, proof, { iss: waiting.challenge, htm: "POST", htu, bh: sha(text) }) !== "ok") return json(403, { error: "wrong", words: "This sign-in belongs to another phone." });
      const { challenge: _, ...phone } = waiting;
      const id = `phn_${String(++this.counter).padStart(20, "0")}`;
      this.phones.set(id, { id, computer: null, ...phone });
      return json(200, { phone: id, account: { email: phone.email, name: this.names.get(phone.email) ?? "" } });
    }
    if (url.pathname === "/phone/computers" || url.pathname === "/phone/leave") {
      const phone = this.phones.get((request.headers["x-catervas-phone"] as string | undefined) ?? "");
      if (!phone || this.proven(phone.publicJwk, proof, { iss: phone.id, htm: request.method!, htu, bh: sha(text) }) !== "ok") return json(401, { error: "unlinked", words: "This phone is not signed in any more." });
      if (url.pathname === "/phone/leave") {
        this.phones.delete(phone.id);
        return json(200, { left: true });
      }
      return json(200, { account: { email: phone.email, name: this.names.get(phone.email) ?? "" }, relay: this.relay, computers: this.reached(phone).map((each) => ({ id: each.id, name: each.name, channel: each.channel })) });
    }

    if (request.method === "POST" && url.pathname === "/link/collect") {
      const body = JSON.parse(text) as { code: string; verifier: string };
      const waiting = this.links.get(body.code);
      this.links.delete(body.code);
      if (!waiting) return json(404, { error: "gone", words: "This link has expired, or was already collected. Select Sign in again." });
      if (sha(body.verifier) !== waiting.challenge) return json(403, { error: "wrong", words: "This link belongs to another copy of Catervas." });
      const proven = this.proven(waiting.publicJwk, proof, { iss: waiting.installation, htm: "POST", htu, bh: sha(text) });
      if (computerId !== waiting.installation || proven === "bad") return json(403, { error: "wrong", words: "This link belongs to another copy of Catervas." });
      if (proven === "late") return json(403, { error: "late", words: "The time of this request does not match the time of catervas.com. Try again." });
      const id = `cmp_${String(++this.counter).padStart(20, "0")}`;
      this.computers.set(id, { id, email: waiting.email, name: waiting.name, publicJwk: waiting.publicJwk, installation: waiting.installation });
      return json(200, { computer: id, account: { id: `user_${waiting.email}`, email: waiting.email, name: this.names.get(waiting.email) ?? "" }, ...(this.dashboardRelay && { dashboard: true }) });
    }

    const ended = /^\/connections\/([A-Za-z0-9_-]+)\/end$/.exec(url.pathname);
    const phoneRemoved = /^\/phones\/([A-Za-z0-9_-]+)\/remove$/.exec(url.pathname);
    if ((request.method === "GET" && ["/me", "/browser-access"].includes(url.pathname)) || (request.method === "POST" && (["/unlink", "/phones", "/channel-key", "/dashboard/key"].includes(url.pathname) || ended || phoneRemoved))) {
      const computer = computerId ? this.computers.get(computerId) : undefined;
      if (!computer) return json(401, { error: "unlinked", words: "This computer is not linked to a Catervas account. Sign in again under Settings in Catervas." });
      const bh = request.method === "GET" ? sha(new URLSearchParams([...url.searchParams].filter(([name]) => name !== "proof").sort(([a], [b]) => (a < b ? -1 : 1))).toString()) : sha(text);
      const proven = this.proven(computer.publicJwk, proof, { iss: computer.id, htm: request.method!, htu, bh });
      if (proven !== "ok") return json(401, { error: proven === "late" ? "late" : "bad-proof", words: "catervas.com could not confirm this request." });
      if (url.pathname === "/me") {
        const answer = JSON.stringify({ account: { email: computer.email, name: this.names.get(computer.email) ?? "" }, computer: { id: computer.id, name: computer.name }, connections: 0, tester: this.testers.has(computer.email), phoneRelay: this.phonesOpen.has(computer.email) ? this.relay : null, phones: [...this.phonesOf(computer), ...this.falsePhones], ...(this.dashboardRelay && { dashboardRelay: this.dashboardRelay }) });
        const { afterMe } = this;
        this.afterMe = null;
        await afterMe?.();
        return json(200, JSON.parse(answer));
      }
      if (url.pathname === "/browser-access") {
        const devices = [...this.browsers.values()].filter((each) => each.email === computer.email).map(({ id, name, channel }) => ({ id, name, channel }));
        return json(200, { dashboardRelay: this.dashboardRelay, devices });
      }
      if (url.pathname === "/dashboard/key") {
        computer.browserChannel = (JSON.parse(text) as { channel: string }).channel;
        return json(200, { ok: true });
      }
      if (url.pathname === "/phones") {
        if (this.refusePhones) return json(this.refusePhones.status, { error: "refused", words: this.refusePhones.words });
        const { name, platform, channel, key: publicJwk } = JSON.parse(text) as { name: string; platform: string; channel: string; key: JsonWebKey };
        if (!/^[A-Za-z0-9_-]{43}$/.test(channel) || !["ios", "android", "web"].includes(platform)) return json(400, { error: "incomplete", words: "The real service refuses this phone." });
        const id = `phn_${String(++this.counter).padStart(20, "0")}`;
        this.phones.set(id, { id, email: computer.email, computer: computer.id, name, platform, channel, publicJwk });
        return json(200, { phone: id });
      }
      if (url.pathname === "/channel-key") {
        computer.channel = (JSON.parse(text) as { channel: string | null }).channel;
        return json(200, { kept: true });
      }
      if (phoneRemoved) {
        this.phones.delete(phoneRemoved[1]!);
        this.browsers.delete(phoneRemoved[1]!);
        return json(200, { removed: true });
      }
      if (url.pathname === "/unlink") {
        this.computers.delete(computer.id);
        return json(200, { unlinked: true });
      }
      this.ended.push(ended![1]!);
      return json(200, { ended: true });
    }
    json(404, { error: "not-found" });
  }
}

type MailState = "off" | "testers" | "open";

/**
 * A stand-in for the sign-in relay's mail by account (catervas-ops `auth-relay/`). It asks the account service's
 * stand-in to check each computer's proof, as the real relay asks the real one, and skips Microsoft's and Google's own
 * pages: a start goes straight back to Catervas with a one-time code and the connection. What the mail provider
 * answers is set in `token`.
 */
export class FakeMailRelay {
  origin = "";
  mail: { outlook: MailState; gmail: MailState } = { outlook: "open", gmail: "off" };
  /** A refusal the account service gives to every start and renewal, or null to admit them. */
  refuse: { status: number; reason: string; words: string; retryAfter?: number } | null = null;
  /** The relay itself cannot reach the account service. */
  down = false;
  /** What the mail provider answers a sign-in or a renewal with. */
  token: Record<string, unknown> = { access_token: "AT-1", refresh_token: "RT-1", expires_in: 3600, scope: "offline_access User.Read Mail.Read" };
  readonly starts: URLSearchParams[] = [];
  readonly renewals: Array<{ provider: string; connection: string; refresh: string }> = [];
  private counter = 0;
  private readonly handovers = new Map<string, string>();
  private readonly server = http.createServer((request, response) => void this.handle(request, response));

  constructor(private readonly accounts: FakeAccounts) {}

  async start(): Promise<this> {
    await new Promise<void>((resolve) => this.server.listen(0, "127.0.0.1", resolve));
    this.origin = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    return this;
  }

  stop(): Promise<void> {
    return new Promise((resolve) => {
      this.server.close(() => resolve());
      this.server.closeAllConnections();
    });
  }

  private async handle(request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
    const url = new URL(request.url ?? "/", this.origin);
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const text = Buffer.concat(chunks).toString("utf8");
    const json = (status: number, body: unknown, by: "relay" | "provider") => {
      response.writeHead(status, { "content-type": "application/json", "x-catervas-relay": by });
      response.end(JSON.stringify(body));
    };
    if (url.pathname === "/apps") return json(200, { microsoft: false, google: false, slack: false, github: null, mail: this.mail }, "relay");

    if (url.pathname === "/start") {
      this.starts.push(url.searchParams);
      const provider = url.searchParams.get("provider");
      const bh = sha(new URLSearchParams([...url.searchParams].filter(([name]) => name !== "proof").sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))).toString());
      const proven = this.accounts.verify(url.searchParams.get("computer") ?? "", url.searchParams.get("proof") ?? "", { htm: "GET", htu: `${this.origin}/start`, bh });
      const refusal = this.down ? { status: 503, words: "catervas.com could not check your Catervas account." } : proven !== "ok" ? { status: 403, words: `Refused: ${proven}.` } : this.refuse;
      if (refusal || (provider !== "microsoft-mail" && provider !== "google-mail")) {
        response.writeHead(refusal?.status ?? 400, { "content-type": "text/html" });
        return void response.end(refusal?.words ?? "Unknown provider.");
      }
      const code = `handover-${++this.counter}`;
      this.handovers.set(code, url.searchParams.get("challenge")!);
      const back = new URL(url.searchParams.get("return")!);
      back.searchParams.set("code", code);
      back.searchParams.set("state", url.searchParams.get("state")!);
      back.searchParams.set("relay", "1");
      back.searchParams.set("connection", `con_${this.counter}`);
      response.writeHead(302, { location: back.href });
      return void response.end();
    }

    if (request.method === "POST" && url.pathname === "/collect") {
      const body = JSON.parse(text) as { code: string; verifier: string };
      const challenge = this.handovers.get(body.code);
      this.handovers.delete(body.code);
      if (!challenge) return json(404, { relayError: "This sign-in has expired, or was already collected." }, "relay");
      if (sha(body.verifier) !== challenge) return json(403, { relayError: "This sign-in belongs to another Catervas." }, "relay");
      return json(200, this.token, "provider");
    }

    if (request.method === "POST" && url.pathname === "/renew") {
      const body = JSON.parse(text) as { provider: string; refresh_token: string; connection?: string };
      const computer = (request.headers["x-catervas-computer"] as string | undefined) ?? "";
      const proof = (request.headers["x-catervas-proof"] as string | undefined) ?? "";
      if (!computer || !proof || !body.connection) return json(400, { relayError: "Send the computer, its proof and the email connection." }, "relay");
      if (this.down) return json(503, { relayError: "catervas.com could not check your Catervas account. Try again in a few minutes." }, "relay");
      const proven = this.accounts.verify(computer, proof, { htm: "POST", htu: `${this.origin}/renew`, bh: sha(text) });
      if (proven !== "ok") return json(403, { relayError: `Refused: ${proven}.`, accountError: proven === "late" ? "late" : proven === "unlinked" ? "unlinked" : "bad-proof" }, "relay");
      if (this.refuse) {
        const { status, reason, words, retryAfter } = this.refuse;
        return json(status, { relayError: words, accountError: reason, ...(retryAfter !== undefined && { retryAfter }) }, "relay");
      }
      this.renewals.push({ provider: body.provider, connection: body.connection, refresh: body.refresh_token });
      return json(200, this.token, "provider");
    }
    json(404, { relayError: "There is nothing at this address." }, "relay");
  }
}
