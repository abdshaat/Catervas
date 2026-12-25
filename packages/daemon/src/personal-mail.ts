import { randomBytes, createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { z } from "zod";
import type { Secrets } from "./vault.js";
import { CatervasError } from "./errors.js";
import { MailDrafts, type Delivery, type DraftBatch, type DraftPlace, type MailDraft } from "./mail-drafts.js";
import { mailRequest, type MailAction, type Operation, type Provider } from "./mail-provider.js";
import type { CallLimits } from "./call-limits.js";
import type { CatervasAccount } from "./catervas-account.js";
import { signInPage, SIGN_IN_PAGE_RULES } from "./sign-in-page.js";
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
  /** The person allowed Catervas to put emails into the Drafts folder. */
  drafts?: boolean;
  token: string;
  refresh: string;
  expires: number;
};
/** What the person knows an email by. It comes from the email itself, so it is shown as plain words only. */
type About = { subject: string; from?: string };
type Asked = Extract<MailAction, { action: "search" | "read" }>;
type Review = Asked & { idOfReview: string; address: string; google?: string; about?: About };
/**
 * How long the agent waits for an answer about a search or a read. Agent programs give up on a tool after 60 seconds.
 * After this time the question stays in the chat, the agent ends its reply, and the answer goes to it as a message.
 */
const ANSWER_MS = 45_000;
const STILL_WAITS = "The person did not answer yet. The question stays in the chat. End your reply now, and say in one sentence what you wait for. Do not call this tool again before Catervas writes that the person answered.";
/** What the manager does for the mail: it shows drafts in the chat, and it tells the agent about a late answer. */
export interface MailHost {
  /** `mailbox` is true for emails that wait for the permission to use the Drafts folder. */
  opened(place: DraftPlace, thread: string, id: string, mailbox?: boolean): void;
  closed(place: DraftPlace, thread: string, id: string, sent: number, total: number, mailbox?: boolean): void;
  answeredLate(s: MailScope, thread: string, allowed: string): void;
}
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
/** The search or read that a question is about, as the agent gave it. */
function operationOf(review: Review): Asked {
  return review.action === "search" ? { action: "search", query: review.query } : { action: "read", id: review.id };
}
const opaque = () => randomBytes(32).toString("base64url");
const fail = () => new CatervasError(403, "Check your account and reconnect in Catervas Skills.");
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

function scopes(service: Provider, send: boolean, drafts: boolean) {
  return service === "gmail"
    ? "https://www.googleapis.com/auth/gmail.readonly" + (send ? " https://www.googleapis.com/auth/gmail.send" : "") + (drafts ? " https://www.googleapis.com/auth/gmail.compose" : "")
    : "offline_access User.Read Mail.Read" + (send ? " Mail.Send" : "") + (drafts ? " Mail.ReadWrite" : "");
}
/** At most this many emails go into the Drafts folder in one reply, so that an agent that repeats itself stops. */
const DRAFTS_IN_A_REPLY = 50;
const mailName = (service: Provider) => (service === "gmail" ? "Gmail" : "Outlook");
type Email = Omit<Extract<Operation, { action: "draft" }>, "action">;

export class PersonalMail {
  constructor(
    private vault: Secrets,
    private http: typeof fetch = fetch,
    /** The account way. Left out, only the person's own app is offered. */
    private byAccount?: MailByAccount,
  ) {
    this.drafts = new MailDrafts(vault, {
      opened: (...given) => this.host?.opened(...given),
      closed: (...given) => this.host?.closed(...given),
    });
    this.toMailbox = new MailDrafts(
      vault,
      {
        opened: (place, thread, id) => this.host?.opened(place, thread, id, true),
        closed: (place, thread, id, sent, total) => this.host?.closed(place, thread, id, sent, total, true),
      },
      "mailbox",
    );
  }
  /** Set by the manager, which shows the drafts in the chat and writes to the agent. */
  host?: MailHost;
  /** The single emails that wait on a card in the chat. */
  readonly drafts: MailDrafts;
  /** Several emails that wait for the person's permission to put them into the Drafts folder. */
  readonly toMailbox: MailDrafts;
  /** What the agent wrote in the reply that goes on, as "<mailbox> <thread>": the emails on a card, and the count. */
  private written = new Map<string, { onCard: string[]; saved: number; noAddress: number }>();

  /**
   * Wait a moment for what the relay offers. It is asked for the first time when a screen about email opens, so without
   * this the screen would first say that the account way is closed. A relay that is away does not hold the screen.
   */
  async learnWays(): Promise<void> {
    const relay = this.byAccount?.relay();
    if (relay) await Promise.race([relay.apps(), new Promise((resolve) => setTimeout(resolve, 2_000).unref())]);
  }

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
  private pending = new Map<string, { key: string; thread: string; review: Review; late: boolean; resolve: (answer: boolean | null) => void }>();
  /** Searches and reads that the person allowed after the agent stopped its wait, each for one more call. */
  private granted = new Set<string>();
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
      mayDraft: a?.drafts === true,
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
    for (const entry of [...this.pending.values()]) if (entry.key === key) entry.resolve(null);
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
  /**
   * The reply that asked ended, or the question was taken away: nothing it asked about happens. With `replyEnded`, a
   * question that the agent no longer waits for stays, because its answer goes to the agent as a message.
   */
  withdraw(agent: string, thread: string, replyEnded = false) {
    for (const entry of [...this.pending.values()]) if (entry.thread === thread && entry.key.startsWith(`agent/${agent}/`) && !(replyEnded && entry.late)) entry.resolve(null);
    for (const place of this.written.keys()) if (place.startsWith(`agent/${agent}/`) && place.endsWith(` ${thread}`)) this.written.delete(place);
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
  async begin(s: MailScope, input: unknown, send: boolean, valid: () => boolean, owner = false, drafts = false) {
    const key = mailKey(s),
      old = this.account(s);
    if (!valid() || ((send || drafts) && !old)) throw fail();
    // One more permission comes on top of those that the person gave before.
    if (old) {
      send ||= old.send;
      drafts ||= old.drafts === true;
    }
    const viaAccount = old ? old.way === "account" : (input as { way?: unknown } | null)?.way === "account";
    let reg: Registration | null = null;
    if (viaAccount) {
      await this.learnWays();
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
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.setHeader("Content-Security-Policy", SIGN_IN_PAGE_RULES);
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
        res.writeHead(400).end(signInPage("Not connected", "This sign-in link is invalid.", false));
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
          !(permissions.includes(google ? "gmail.readonly" : "mail.read") || permissions.includes("mail.readwrite")) ||
          (send && !permissions.includes(google ? "gmail.send" : "mail.send")) ||
          (drafts && !permissions.includes(google ? "gmail.compose" : "mail.readwrite"))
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
              ? { way: "account", connection, computer: this.byAccount!.account.computer, token: grant.token, expires: grant.expires, refresh, address, identity, send, drafts }
              : { ...reg, token: grant.token, expires: grant.expires, refresh, address, identity, send, drafts },
          ),
        );
        kept = true;
        this.problems.delete(key);
        if (connection) this.keepConnection(s.agent, connection);
        // A new sign-in by account is a new connection: the one it replaces stops counting.
        if (viaAccount && old?.connection && old.connection !== connection) this.endConnection(s.agent, old.connection);
        if (drafts) this.saveWaiting(s, valid).catch((error: unknown) => console.error("The emails that wait were not saved:", error));
        res.end(signInPage("Connected", `Catervas can use ${address} now. You can close this tab.`));
      } catch {
        if (connection && !kept) void this.byAccount?.account.endConnection(connection);
        if (this.sessions.get(key) === stop) this.problems.set(key, message);
        res.writeHead(400).end(signInPage("Not connected", message, false));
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
          relay.startUrl(relayProvider(s.provider), scopes(s.provider, send, drafts).split(" "), redirect, createHash("sha256").update(verifier).digest("base64url"), state, {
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
        scope: scopes(s.provider, send, drafts),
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
  /** The questions that wait in this chat, oldest first. */
  reviews(s: MailScope, thread: string): Review[] {
    return [...this.pending.values()].filter((entry) => entry.key === mailKey(s) && entry.thread === thread).map((entry) => entry.review);
  }
  /** `always` allows every search and read in this chat, those that wait now included. */
  answer(s: MailScope, thread: string, id: string, allow: boolean, always = false) {
    const key = mailKey(s);
    const entry = this.pending.get(id);
    if (!entry || entry.key !== key || entry.thread !== thread) throw new CatervasError(409, "This review expired.");
    if (allow && always && !entry.review.google) {
      this.readable.add(`${key} ${thread}`);
      for (const other of [...this.pending.values()]) if (other !== entry && other.key === key && other.thread === thread && !other.review.google) other.resolve(true);
    }
    entry.resolve(allow);
  }

  private about(s: MailScope, replyTo: string | undefined): string | undefined {
    return replyTo === undefined ? undefined : this.found.get(mailKey(s))?.get(replyTo)?.subject;
  }
  /**
   * One email for the person: a card in the chat, where they read and send it. A second email in the same reply means
   * that the agent writes several, so all of them go into the Drafts folder, without cards.
   */
  private async write(s: MailScope, thread: string, account: Account, { action: _, ...email }: Extract<Operation, { action: "send" }>, valid: () => boolean): Promise<string> {
    const now = this.inReply(s, thread);
    const { draft: replaces, ...plain } = email;
    if (replaces === undefined && (now.onCard.length > 0 || now.saved > 0)) {
      const moved = this.drafts.take(s, thread, now.onCard.filter((id) => !this.drafts.isHeld(id)));
      now.onCard = [];
      let answer = "";
      for (const { id: _id, state: _state, problem: _problem, asks: _asks, version: _version, about, ...first } of moved) {
        try {
          answer = await this.file(s, thread, account, first, valid);
        } catch (error) {
          // The person saw it on its card already, so it goes back there and is not lost.
          now.onCard = [this.drafts.add(s, thread, first, about, false).id];
          throw error;
        }
      }
      answer = await this.file(s, thread, account, plain, valid);
      return `You write several emails, so Catervas handles them as drafts${moved.length > 0 ? " and took the first one off its card" : ""}. ${answer} Use draft and not send for the others.`;
    }
    if (replaces !== undefined && this.toMailbox.of(s, thread)?.drafts.some((each) => each.id === replaces)) {
      this.toMailbox.add(s, thread, email, this.about(s, email.replyTo));
      return "You changed this email. It still waits for the Drafts folder. Say so in one short sentence and end your reply.";
    }
    const { id } = this.drafts.add(s, thread, email, this.about(s, email.replyTo));
    if (replaces === undefined) now.onCard.push(id);
    return `The person sees this email on a card in the chat, with the number ${id}. It is not sent: the person reads and sends it there. Say so in one short sentence and end your reply. Do not repeat its text, and do not ask for permission in words. For two or more emails, use draft and not send.`;
  }
  private inReply(s: MailScope, thread: string) {
    const place = `${mailKey(s)} ${thread}`;
    const now = this.written.get(place) ?? { onCard: [], saved: 0, noAddress: 0 };
    this.written.set(place, now);
    return now;
  }

  /** Put one of several emails into the Drafts folder, or keep it until the person allows that. */
  private async file(s: MailScope, thread: string, account: Account, email: Email, valid: () => boolean): Promise<string> {
    const now = this.inReply(s, thread);
    if (now.saved >= DRAFTS_IN_A_REPLY) throw new CatervasError(409, `You wrote ${DRAFTS_IN_A_REPLY} drafts in this reply, which is the limit. Tell the person, and go on after their next message.`);
    now.saved++;
    if (email.to.length === 0) now.noAddress++;
    const missing = now.noAddress === 0 ? "" : ` ${now.noAddress} of them ${now.noAddress === 1 ? "has" : "have"} no address: say in the same sentence that the person must add it.`;
    const name = mailName(s.provider);
    if (!account.drafts || this.outlived(account)) {
      const { waiting } = this.toMailbox.add(s, thread, email, this.about(s, email.replyTo));
      return `This email waits, ${waiting} in all. ${name} must allow drafts one time, and a card in the chat asks the person for it. After that, Catervas puts all of them into the Drafts folder by itself. When you wrote all emails, say this in one or two sentences and end your reply.${missing}`;
    }
    const saved = await this.save(s, email, valid);
    if (!saved.sent) throw new CatervasError(502, saved.problem);
    return `Saved in the Drafts folder of ${name}. Nothing is sent. When all emails are saved, tell the person in one sentence how many drafts are in their ${name}, where they can read and send them. Do not list them and do not repeat their texts.${missing}`;
  }
  private async save(s: MailScope, email: Email, valid: () => boolean): Promise<Delivery> {
    const account = this.account(s);
    if (!valid() || !account) return { sent: false, problem: "This mailbox is not connected. Connect it under Catervas Skills." };
    if (this.outlived(account)) return { sent: false, problem: CONNECT_AGAIN };
    const current = () => valid() && this.account(s)?.identity === account.identity;
    try {
      await this.renew(s, account, current);
      await mailRequest(s.provider, account.token, { action: "draft", ...email }, this.http, async () => false, current, this.inTurn(s, account));
      return { sent: true };
    } catch (error) {
      return { sent: false, problem: (error as Error).message };
    }
  }
  /** The person allowed drafts, or tries again: the emails that wait go into the Drafts folder. */
  async saveWaiting(s: MailScope, valid: () => boolean, thread?: string): Promise<void> {
    for (const place of this.toMailbox.all(s).map((each) => each.thread)) {
      if (thread !== undefined && place !== thread) continue;
      // Read again at its turn: the person can take the emails to another place, or delete the agent, in the meantime.
      const batch = this.toMailbox.of(s, place);
      if (!batch) continue;
      await this.toMailbox.send(s, batch.thread, batch.drafts.map((each) => each.id), ({ id: _id, state: _state, problem: _problem, asks: _asks, about: _about, version: _version, ...email }) => this.save(s, email, valid));
    }
  }
  /** The person wants to read and send the emails in the chat, and not in the mailbox. */
  keepInChat(s: MailScope, thread: string): void {
    for (const { id: _id, state: _state, problem: _problem, asks: _asks, version: _version, about, ...email } of this.toMailbox.take(s, thread)) this.drafts.add(s, thread, email, about, false);
  }
  /** The chat is deleted, and the emails that wait in it. */
  forgetThread(s: MailScope, thread: string): void {
    this.drafts.forget(s, thread);
    this.toMailbox.forget(s, thread);
  }
  /** What waits in this chat: single emails, and emails that go into the Drafts folder. */
  batches(s: MailScope, thread: string): Array<DraftBatch & { mailbox?: true }> {
    const chat = this.drafts.of(s, thread);
    const mailbox = this.toMailbox.of(s, thread);
    return [...(chat ? [chat] : []), ...(mailbox ? [{ ...mailbox, mailbox: true as const }] : [])];
  }
  /** Send one draft, after the person chose Send on its card. */
  async deliver(s: MailScope, draft: MailDraft, valid: () => boolean): Promise<Delivery> {
    const account = this.account(s);
    if (!valid() || !account) return { sent: false, problem: "This mailbox is not connected. Connect it under Catervas Skills, then send the email." };
    if (this.outlived(account)) return { sent: false, problem: CONNECT_AGAIN };
    if (!account.send) return { sent: false, problem: "This mailbox does not allow sending yet." };
    if (draft.to.length === 0) return { sent: false, problem: "Add an address first." };
    const { id: _, state: _state, problem: _problem, asks, about: _about, version: _version, ...email } = draft;
    const current = () => valid() && this.account(s)?.identity === account.identity;
    // The person saw what Google asks on the card, and chose Send again.
    let question: string | undefined;
    const google = async (words: string) => {
      question = words;
      return words === asks;
    };
    try {
      await this.renew(s, account, current);
      await mailRequest(s.provider, account.token, { action: "send", ...email }, this.http, google, current, this.inTurn(s, account));
      return { sent: true };
    } catch (error) {
      if (question !== undefined && question !== asks) return { sent: false, problem: "Google asks one more question before it sends this email.", asks: question };
      return { sent: false, problem: (error as Error).message };
    }
  }
  /** Counted for the mailbox, not for the agent: two agents on one mailbox share its allowance. */
  private inTurn(s: MailScope, account: Account) {
    const limits = account.way === "account" ? this.byAccount?.limits : undefined;
    return <T>(call: () => Promise<T>) => (limits ? limits.run(s.provider === "gmail" ? "google" : "microsoft", `mail|${account.identity}`, call) : call());
  }
  /** Renew the sign-in when it is near its end. */
  private async renew(s: MailScope, account: Account, current: () => boolean) {
    if (account.expires >= Date.now() + 60000) return;
    // An agent can write many emails at the same moment. One renewal is enough for all of them.
    const key = mailKey(s);
    const going = this.renewing.get(key);
    if (going) {
      await going;
      Object.assign(account, this.account(s));
      return;
    }
    const mine = this.renewNow(s, account, current).finally(() => this.renewing.delete(key));
    this.renewing.set(key, mine);
    await mine;
  }
  private readonly renewing = new Map<string, Promise<void>>();
  private async renewNow(s: MailScope, account: Account, current: () => boolean) {
    const grant =
      account.way === "account"
        ? await this.renewByAccount(s, account)
        : await this.exchange(account as Registration, { grant_type: "refresh_token", refresh_token: account.refresh }).catch(() => {
            throw fail();
          });
    if (!current()) throw fail();
    Object.assign(account, { token: grant.token, expires: grant.expires, refresh: grant.refresh ?? account.refresh });
    this.vault.set(mailKey(s), JSON.stringify(account));
  }

  /**
   * One call of the agent's email tool. `shown` tells that a question waits and gives back what to call with its
   * answer: true, false, or null when nobody answered it.
   */
  async use(s: MailScope, thread: string, op: Operation, valid: () => boolean, shown?: (review: Review) => (answer: boolean | null) => void) {
    const key = mailKey(s),
      account = this.account(s);
    if (!valid() || !account) throw fail();
    if (op.action === "drafts") return this.batches(s, thread).flatMap((batch) => batch.drafts).map(({ id, to, subject, state, problem }) => ({ draft: id, to, subject, state: state === "waiting" ? "in draft" : state, problem }));
    if ((op.action === "send" || op.action === "draft") && op.replyTo !== undefined && op.to.length === 0) throw new CatervasError(400, "A reply needs the address of the sender. Read the original message, and put that address in to.");
    if (op.action === "send") return this.write(s, thread, account, op, valid);
    if (op.action === "draft") {
      const { action: _, ...email } = op;
      return this.file(s, thread, account, email, valid);
    }
    if (this.outlived(account)) throw new CatervasError(403, `${CONNECT_AGAIN} Ask the person to do this in Catervas Skills, under Personal email.`);
    const place = `${key} ${thread}`;
    const same = `${place} ${JSON.stringify(op)}`;
    const current = () => valid() && this.account(s)?.identity === account.identity;
    // The agent waits for the whole call, so the second question of a call gets only the time that is left.
    const until = Date.now() + ANSWER_MS;
    /** The person's answer, or "later" when the agent must not wait any longer. */
    const ask = (google?: string) => {
      if (!current()) throw new CatervasError(409, "Check the account first.");
      return new Promise<boolean | "later">((done) => {
        const resolve = (answer: boolean | null) => {
          if (!this.pending.delete(review.idOfReview)) return;
          clearTimeout(timer);
          answered?.(answer);
          if (!entry.late) return done(answer === true);
          // The agent ended its reply. It makes the same call again, one time, without another question.
          if (answer !== true) return;
          this.granted.add(same);
          this.host?.answeredLate(s, thread, op.action === "search" ? `search the email for ${JSON.stringify(op.query)}` : "read the email that you asked for");
        };
        const timer = setTimeout(() => {
          // What Google asks belongs to a call that ends now, so an answer after that is of no use.
          if (google !== undefined) return resolve(null);
          entry.late = true;
          done("later");
        }, Math.max(1_000, until - Date.now()));
        timer.unref();
        const about = op.action === "read" ? this.found.get(key)?.get(op.id) : undefined;
        const review: Review = { ...op, address: account.address, idOfReview: randomUUID(), google, ...(about && { about }) };
        const entry = { key, thread, review, late: false, resolve };
        this.pending.set(review.idOfReview, entry);
        const answered = shown?.(review);
      });
    };
    if (!this.readable.has(place) && !this.granted.delete(same)) {
      const asked = [...this.pending.values()].some((entry) => entry.key === key && entry.thread === thread && same === `${place} ${JSON.stringify(operationOf(entry.review))}`);
      const answer = asked ? "later" : await ask();
      if (answer === "later") return STILL_WAITS;
      if (!answer || !current()) throw new CatervasError(403, "The person did not allow this. Nothing happened. Do not try again by yourself.");
    }
    await this.renew(s, account, current);
    if (!current()) throw fail();
    const result = await mailRequest(s.provider, account.token, op, this.http, async (words) => (await ask(words)) === true && current(), current, this.inTurn(s, account));
    if (!current()) throw fail();
    if (op.action === "search") this.found.set(key, new Map(emailsIn(result)));
    return result;
  }
}
