import { randomBytes, createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { z } from "zod";
import type { Secrets } from "./vault.js";
import { CatervasError } from "./errors.js";
import { mailRequest, type Operation, type Provider } from "./mail-provider.js";
import type { CallLimits } from "./call-limits.js";
import type { CatervasAccount } from "./catervas-account.js";
import { ANSWERED_BY, type SignInRelay } from "./sign-in-relay.js";

export type MailScope = { agent: string; person: string; group: string; provider: Provider };
const connectionsKey = (agent: string) => `agent/${agent}/mail-connections`;
export const mailKey = (s: MailScope) => ["agent", s.agent, "personal-mail", s.group, s.person, s.provider, ""].join("/");
type Registration = { clientId: string; secret?: string; tenant?: string };
type Account = Partial<Registration> & {
  /**
   * How the mailbox was connected: with the person's own app, or with Catervas's own mail app through the sign-in
   * relay, for a Catervas account (owner, 21 December 2026). A saved account without it is the person's own app.
   */
  way?: "own" | "account";
  /** For the account way: the connection the account service counts, which each renewal names. */
  connection?: string;
  /** For the account way: the link of this computer that the connection belongs to. It ends with that link. */
  computer?: string;
  address: string;
  identity: string;
  send: boolean;
  token: string;
  refresh: string;
  expires: number;
};
/** What the person knows an email by. It comes from the email itself, so it is shown as plain words only. */
type About = { subject: string; from?: string };
type Review = Operation & { idOfReview: string; address: string; google?: string; about?: About };
/** How long a question about an email waits for the person. */
const REVIEW_MS = 10 * 60_000;
/** The emails of a search result, by their id, so that a later question can name one. */
function emailsIn(value: unknown): Array<[string, About]> {
  if (!value || typeof value !== "object") return [];
  const lists = Object.values(value).filter(Array.isArray) as unknown[][];
  return lists.flat().flatMap((each) => {
    const { id, subject, from, sender } = (each ?? {}) as { id?: unknown; subject?: unknown; from?: { emailAddress?: { name?: unknown; address?: unknown } }; sender?: unknown };
    if (typeof id !== "string" || typeof subject !== "string" || !subject.trim()) return [];
    const who = from?.emailAddress?.name || from?.emailAddress?.address || sender;
    return [[id, { subject: subject.slice(0, 200), ...(typeof who === "string" && who && { from: who.slice(0, 100) }) }] as [string, About]];
  });
}
const opaque = () => randomBytes(32).toString("base64url");
const fail = () => new CatervasError(403, "Check your account and reconnect in Skills & Connectors.");
function registration(service: Provider, input: unknown) {
  const parsed =
    service === "gmail"
      ? z
          .object({
            clientId: z.string().regex(/^[\w-]+\.apps\.googleusercontent\.com$/),
            secret: z.string().trim().min(1).max(500),
          })
          .safeParse(input)
      : z.object({ clientId: z.guid(), tenant: z.union([z.literal("consumers"), z.guid()]) }).safeParse(input);
  if (!parsed.success) throw new CatervasError(400, "Check the registration details in the provider tab.");
  return parsed.data;
}
function urls(reg: Registration) {
  const root = "https://login.microsoftonline.com/" + reg.tenant + "/oauth2/v2.0/";
  return reg.tenant
    ? {
        auth: root + "authorize",
        token: root + "token",
        profile: "https://graph.microsoft.com/v1.0/me?$select=id,mail,userPrincipalName",
      }
    : {
        auth: "https://accounts.google.com/o/oauth2/v2/auth",
        token: "https://oauth2.googleapis.com/token",
        profile: "https://gmail.googleapis.com/gmail/v1/users/me/profile",
      };
}
function profileUrl(service: Provider) {
  return service === "gmail" ? "https://gmail.googleapis.com/gmail/v1/users/me/profile" : "https://graph.microsoft.com/v1.0/me?$select=id,mail,userPrincipalName";
}
/** The relay's provider for Catervas's own mail app with each service. */
const relayProvider = (service: Provider) => (service === "gmail" ? "google-mail" : "microsoft-mail") as "google-mail" | "microsoft-mail";

/** What a person can do with the account way for one provider, as Personal email shows it. */
export type AccountWay = "ready" | "sign-in" | "unavailable";

/** What the account way needs: the sign-in relay, which holds Catervas's mail apps, and this copy's account. */
export interface MailByAccount {
  relay: () => SignInRelay | null;
  account: CatervasAccount;
  /** Everybody shares Catervas's mail apps, so each call to a mailbox connected with them is counted here first. */
  limits: Pick<CallLimits, "run">;
}

const ACCOUNT_AGAIN = "Sign in to your Catervas account again in Settings, then reconnect.";
const CONNECT_AGAIN = "The Catervas account of this computer changed. Connect this mailbox again.";
const SIGN_IN_FIRST = "Sign in to your Catervas account under Settings first, or use your own app.";
const NOT_OFFERED = "Email with a Catervas account is not available for this account yet. Use your own app instead.";
const OWNER_ONLY = "Only the owner of this computer can connect email with a Catervas account. Use your own app instead.";
const BLOCKED = "Your Catervas account cannot use Catervas's app for email. Use your own app instead.";
const TESTERS_ONLY = "Email with a Catervas account is open to invited people only for now. Use your own app instead.";
const CLOCK = "Check the clock of this computer, then try again.";
const RENEW_UNREACHABLE = "Catervas could not reach catervas.com to renew the email sign-in. Try again in a few minutes.";

/** The provider's answer to a sign-in or a renewal, read the same way whichever way it came. */
async function grantOf(response: Response) {
  if (!response.ok) throw fail();
  const grant = await response.json();
  if (!grant.access_token) throw fail();
  return {
    token: grant.access_token as string,
    refresh: grant.refresh_token as string | undefined,
    expires: Date.now() + Number(grant.expires_in ?? 3600) * 1000,
    scope: String(grant.scope ?? ""),
  };
}

function scopes(service: Provider, send: boolean) {
  return service === "gmail"
    ? "https://www.googleapis.com/auth/gmail.readonly" + (send ? " https://www.googleapis.com/auth/gmail.send" : "")
    : "offline_access User.Read Mail.Read" + (send ? " Mail.Send" : "");
}

export class PersonalMail {
  constructor(
    private vault: Secrets,
    private http: typeof fetch = fetch,
    /** The account way. Left out, only the person's own app is offered. */
    private byAccount?: MailByAccount,
  ) {}

  /**
   * Whether the account way is open to this person for this provider. Only the copy's owner may use it, because the
   * Catervas account belongs to the owner. "sign-in" asks a person with no account to sign in first; a provider open
   * to invited accounts only is offered to an invited, linked account alone.
   */
  accountWay(service: Provider, owner: boolean): AccountWay {
    const relay = this.byAccount?.relay();
    if (!this.byAccount || !relay || !owner) return "unavailable";
    // The relay's answer is kept for a few minutes; asking again in the background keeps it fresh.
    void relay.apps();
    const state = relay.last.mail[service === "gmail" ? "gmail" : "outlook"];
    const view = this.byAccount.account.view();
    if (!view.offered) return "unavailable";
    if (view.linked) return state === "open" || (state === "testers" && view.tester) ? "ready" : "unavailable";
    return state === "open" ? "sign-in" : "unavailable";
  }

  /** Whether the mailbox was connected through a link of this computer that ended: its sign-in cannot renew any more. */
  private outlived(account: Account | undefined): boolean {
    return account?.way === "account" && account.computer !== undefined && account.computer !== (this.byAccount?.account.computer ?? null);
  }

  /** Note what the person should know about this connection, and give the error for the agent. */
  private refused(key: string, status: number, words: string) {
    this.problems.set(key, words);
    return new CatervasError(status, words);
  }

  /** Renew a sign-in made with Catervas's own mail app: through the relay, which asks the account service first. */
  private async renewByAccount(s: MailScope, account: Account) {
    const key = mailKey(s);
    const by = this.byAccount;
    const relay = by?.relay();
    if (!by || !relay || !account.connection) throw this.refused(key, 403, ACCOUNT_AGAIN);
    const linked = by.account.computer;
    let response: Response;
    try {
      response = await relay.renewMail(relayProvider(s.provider), account.refresh, account.connection, (body) => {
        const computer = by.account.computer;
        const proof = by.account.proof("POST", `${relay.url}/renew`, body);
        return computer && proof ? { computer, proof } : null;
      });
    } catch {
      throw this.refused(key, 502, RENEW_UNREACHABLE);
    }
    if (response.headers.get(ANSWERED_BY) !== "relay") return grantOf(response);
    // The relay answered as itself: the sign-in is kept, and the person is told what to do.
    const refusal = (await response.json().catch(() => ({}))) as { relayError?: string; accountError?: string };
    switch (refusal.accountError) {
      case "unlinked":
      case "bad-proof":
        by.account.forget(linked);
        throw this.refused(key, 403, ACCOUNT_AGAIN);
      case "no-connection":
        throw this.refused(key, 403, ACCOUNT_AGAIN);
      case "blocked":
        throw this.refused(key, 403, BLOCKED);
      case "not-open":
        throw this.refused(key, 403, TESTERS_ONLY);
      case "late":
        throw this.refused(key, 403, CLOCK);
      case "over-limit":
        throw this.refused(key, 429, refusal.relayError ?? "Your Catervas account reached a limit for email. Try again later.");
      default:
        throw this.refused(key, 502, RENEW_UNREACHABLE);
    }
  }
  private sessions = new Map<string, () => void>();
  private problems = new Map<string, string>();
  private pending = new Map<string, { thread: string; review: Review; resolve: (answer: boolean | null) => void }>();
  /** The chats in which the person allowed every search and read, as "<mailbox> <thread>". Forgotten at a restart. */
  private readable = new Set<string>();
  /** The emails that a search found last, for each mailbox. */
  private found = new Map<string, Map<string, About>>();
  private account(s: MailScope): Account | undefined {
    const saved = this.vault.get(mailKey(s));
    return saved ? JSON.parse(saved) : undefined;
  }
  status(s: MailScope, owner = false) {
    const a = this.account(s),
      key = mailKey(s);
    return {
      address: a?.address,
      send: !!a?.send,
      way: a ? (a.way ?? "own") : undefined,
      waiting: this.sessions.has(key),
      error: this.problems.get(key) ?? (this.outlived(a) ? CONNECT_AGAIN : undefined),
      again: this.outlived(a),
      ways: { account: this.accountWay(s.provider, owner) },
    };
  }
  cancel(s: MailScope) {
    const key = mailKey(s);
    this.sessions.get(key)?.();
    this.problems.delete(key);
  }
  disconnect(s: MailScope) {
    const key = mailKey(s);
    // A connection made with Catervas's mail app stops counting at the account service.
    const connection = this.account(s)?.connection;
    if (connection) this.endConnection(s.agent, connection);
    this.cancel(s);
    this.pending.get(key)?.resolve(null);
    for (const each of this.readable) if (each.startsWith(key + " ")) this.readable.delete(each);
    this.found.delete(key);
    this.vault.removePrefix(key);
  }
  /** The connections of an agent, kept beside its mailboxes, because the vault cannot list what it holds. */
  private connections(agent: string): string[] {
    return JSON.parse(this.vault.get(connectionsKey(agent)) ?? "[]") as string[];
  }
  private keepConnection(agent: string, id: string) {
    this.vault.set(connectionsKey(agent), JSON.stringify([...this.connections(agent), id]));
  }
  private endConnection(agent: string, id: string) {
    const left = this.connections(agent).filter((each) => each !== id);
    if (left.length > 0) this.vault.set(connectionsKey(agent), JSON.stringify(left));
    else this.vault.removePrefix(connectionsKey(agent));
    void this.byAccount?.account.endConnection(id);
  }
  /** The agent is deleted: its connections stop counting at the account service. Its secrets go with the agent. */
  forgetAgent(agent: string) {
    for (const id of this.connections(agent)) this.endConnection(agent, id);
  }
  /** The reply that asked ended, or the question was taken away: nothing it asked about happens. */
  withdraw(agent: string, thread: string) {
    for (const [key, entry] of this.pending) if (entry.thread === thread && key.startsWith(`agent/${agent}/`)) entry.resolve(null);
  }
  private async exchange(reg: Registration, params: Record<string, string>) {
    const response = await this.http(urls(reg).token, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
      body: new URLSearchParams({ ...params, client_id: reg.clientId, ...(reg.secret ? { client_secret: reg.secret } : {}) }),
    });
    if (!response.ok) throw fail();
    const grant = await response.json();
    if (!grant.access_token) throw fail();
    return {
      token: grant.access_token as string,
      refresh: grant.refresh_token as string | undefined,
      expires: Date.now() + Number(grant.expires_in ?? 3600) * 1000,
      scope: String(grant.scope ?? ""),
    };
  }

  /**
   * Start a sign-in to the mailbox. `input.way === "account"` uses Catervas's own mail app through the sign-in relay,
   * for the copy's owner with a linked Catervas account; anything else uses the person's own app, as before. A
   * connected mailbox keeps its way when it asks for more, such as sending.
   */
  async begin(s: MailScope, input: unknown, send: boolean, valid: () => boolean, owner = false) {
    const key = mailKey(s),
      old = this.account(s);
    if (!valid() || (send && !old)) throw fail();
    // Connected again after the account changed: the person keeps what they allowed before.
    if (old?.send && this.outlived(old)) send = true;
    const viaAccount = old ? old.way === "account" : (input as { way?: unknown } | null)?.way === "account";
    let reg: Registration | null = null;
    if (viaAccount) {
      const way = this.accountWay(s.provider, owner);
      if (way !== "ready") throw new CatervasError(409, !owner ? OWNER_ONLY : way === "sign-in" || !this.byAccount?.account.view().linked ? SIGN_IN_FIRST : NOT_OFFERED);
    } else reg = registration(s.provider, old ?? input);
    this.cancel(s);
    const state = opaque(),
      verifier = opaque(),
      google = s.provider === "gmail";
    // The relay sends a sign-in back only to /api/oauth/callback on this computer.
    const host = viaAccount || google ? "127.0.0.1" : "localhost";
    const path = viaAccount ? "/api/oauth/callback" : "/";
    let redirect = "",
      used = false;
    const server = createServer(async (req, res) => {
      const callback = URL.parse(req.url ?? "/", redirect);
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Referrer-Policy", "no-referrer");
      if (
        !callback ||
        used ||
        req.method !== "GET" ||
        callback.pathname !== path ||
        callback.searchParams.get("state") !== state ||
        req.headers.host !== new URL(redirect).host
      ) {
        res.writeHead(400).end("This sign-in link is invalid.");
        return;
      }
      used = true;
      // The relay already counts this connection. It gives its place back unless the sign-in is kept.
      const connection = viaAccount ? callback.searchParams.get("connection") : null;
      let kept = false;
      let message = "Sign-in stopped. Return to Catervas and check the account, permissions and app details.";
      try {
        const code = callback.searchParams.get("code");
        if (!code || !valid()) throw fail();
        const grant = viaAccount
          ? await grantOf(await this.byAccount!.relay()!.collect(code, verifier))
          : await this.exchange(reg!, {
              code,
              grant_type: "authorization_code",
              redirect_uri: redirect,
              code_verifier: verifier,
            });
        if (viaAccount && !connection) throw fail();
        const permissions = grant.scope
          .toLowerCase()
          .split(" ")
          .map((v) => v.split("/").pop());
        if (
          !permissions.includes(google ? "gmail.readonly" : "mail.read") ||
          (send && !permissions.includes(google ? "gmail.send" : "mail.send"))
        )
          throw fail();
        const response = await this.http(profileUrl(s.provider), {
          headers: { Authorization: "Bearer " + grant.token },
          redirect: "error",
          signal: AbortSignal.timeout(15000),
        });
        if (!response.ok) throw fail();
        const profile = await response.json();
        const address = z.email().parse(google ? profile.emailAddress : profile.mail || profile.userPrincipalName);
        const identity = google ? address : profile.id;
        if (!identity || (old && old.identity !== identity)) {
          message = "The account differs. Choose the original account.";
          throw fail();
        }
        if (!valid() || this.sessions.get(key) !== stop) throw fail();
        const refresh = grant.refresh ?? old?.refresh;
        if (!refresh) throw fail();
        this.vault.set(
          key,
          JSON.stringify(
            viaAccount
              ? { way: "account", connection, computer: this.byAccount!.account.computer, token: grant.token, expires: grant.expires, refresh, address, identity, send }
              : { ...reg, token: grant.token, expires: grant.expires, refresh, address, identity, send },
          ),
        );
        kept = true;
        this.problems.delete(key);
        if (connection) this.keepConnection(s.agent, connection);
        // A new sign-in by account is a new connection: the one it replaces stops counting.
        if (viaAccount && old?.connection && old.connection !== connection) this.endConnection(s.agent, old.connection);
        res.end("Connected. Return to Catervas. You can close this tab.");
      } catch {
        if (connection && !kept) void this.byAccount?.account.endConnection(connection);
        if (this.sessions.get(key) === stop) this.problems.set(key, message);
        res.writeHead(400).end(message);
      } finally {
        stop();
      }
    });
    const stop = () => {
      clearTimeout(timeout);
      if (this.sessions.get(key) === stop) this.sessions.delete(key);
      server.close();
    };
    const timeout = setTimeout(() => {
      stop();
      this.problems.set(key, "Sign-in expired. Start again.");
    }, 300000);
    timeout.unref();
    this.sessions.set(key, stop);
    try {
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
      });
      const address = server.address();
      if (!address || typeof address === "string" || this.sessions.get(key) !== stop) throw fail();
      server.unref();
      redirect = "http://" + host + ":" + address.port + path;
      if (viaAccount) {
        const relay = this.byAccount!.relay()!;
        const account = this.byAccount!.account;
        const start = new URL(
          relay.startUrl(relayProvider(s.provider), scopes(s.provider, send).split(" "), redirect, createHash("sha256").update(verifier).digest("base64url"), state, {
            computer: account.computer ?? "",
          }),
        );
        // The proof is over this very request, and the account service checks it through the relay.
        const proof = account.proof("GET", start.href);
        if (!proof) throw fail();
        start.searchParams.set("proof", proof);
        return { url: start.href };
      }
      const params = new URLSearchParams({
        client_id: reg!.clientId,
        response_type: "code",
        scope: scopes(s.provider, send),
        redirect_uri: redirect,
        state,
        code_challenge_method: "S256",
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        prompt: google ? "consent" : "select_account",
        ...(google ? { access_type: "offline" } : {}),
      });
      return { url: urls(reg!).auth + "?" + params };
    } catch {
      stop();
      throw fail();
    }
  }
  review(s: MailScope, thread: string) {
    const entry = this.pending.get(mailKey(s));
    return entry?.thread === thread ? entry.review : undefined;
  }
  /** `always` allows every search and read in this chat. It means nothing for a send, which asks each time. */
  answer(s: MailScope, thread: string, id: string, allow: boolean, always = false) {
    if (this.review(s, thread)?.idOfReview !== id) throw new CatervasError(409, "This review expired.");
    const { review, resolve } = this.pending.get(mailKey(s))!;
    if (allow && always && review.action !== "send") this.readable.add(`${mailKey(s)} ${thread}`);
    resolve(allow);
  }
  /**
   * `shown` tells that a question waits and gives back what to call with its answer: true, false, or null when nobody
   * answered it.
   */
  async use(s: MailScope, thread: string, op: Operation, valid: () => boolean, shown?: (review: Review) => (answer: boolean | null) => void) {
    const key = mailKey(s),
      account = this.account(s);
    if (!valid() || !account) throw fail();
    if (op.action === "send" && !account.send)
      throw new CatervasError(403, "Open Skills & Connectors, choose the email account, then select Enable sending. Keep the draft in chat.");
    if (this.outlived(account)) throw new CatervasError(403, `${CONNECT_AGAIN} Ask the person to do this in Skills & Connectors, under Personal email.`);
    const current = () => valid() && this.account(s)?.token === account.token;
    const ask = (google?: string) => {
      if (!current() || this.pending.has(key))
        throw new CatervasError(409, "Check the account or finish the current review first.");
      return new Promise<boolean>((done) => {
        const resolve = (answer: boolean | null) => {
          if (this.pending.get(key)?.review !== review) return;
          clearTimeout(timer);
          this.pending.delete(key);
          answered?.(answer);
          done(answer === true);
        };
        const timer = setTimeout(() => resolve(null), REVIEW_MS);
        timer.unref();
        const id = op.action === "read" ? op.id : op.action === "send" ? op.replyTo : undefined;
        const about = id === undefined ? undefined : this.found.get(key)?.get(id);
        const review: Review = { ...op, address: account.address, idOfReview: randomUUID(), google, ...(about && { about }) };
        this.pending.set(key, { thread, review, resolve });
        const answered = shown?.(review);
      }).then((answer) => answer && current());
    };
    const allowed = op.action !== "send" && this.readable.has(`${key} ${thread}`);
    if (!allowed && !(await ask())) throw new CatervasError(403, "The person did not allow this, or did not answer. Nothing happened. Do not try again by yourself.");
    if (account.expires < Date.now() + 60000) {
      const grant =
        account.way === "account"
          ? await this.renewByAccount(s, account)
          : await this.exchange(account as Registration, { grant_type: "refresh_token", refresh_token: account.refresh }).catch(() => {
              throw fail();
            });
      if (!current()) throw fail();
      Object.assign(account, { token: grant.token, expires: grant.expires, refresh: grant.refresh ?? account.refresh });
      this.vault.set(key, JSON.stringify(account));
    }
    if (!current()) throw fail();
    if (op.action === "send") this.vault.set(key + "attempt", JSON.stringify({ time: Date.now(), result: "unknown" }));
    // Counted for the mailbox, not for the agent: two agents on one mailbox share its allowance.
    const limits = account.way === "account" ? this.byAccount?.limits : undefined;
    const inTurn = <T>(call: () => Promise<T>) => (limits ? limits.run(s.provider === "gmail" ? "google" : "microsoft", `mail|${account.identity}`, call) : call());
    const result = await mailRequest(s.provider, account.token, op, this.http, ask, current, inTurn);
    if (!current()) throw fail();
    if (op.action === "send") this.vault.set(key + "attempt", JSON.stringify({ time: Date.now(), result: "accepted" }));
    if (op.action === "search") this.found.set(key, new Map(emailsIn(result)));
    return result;
  }
}
