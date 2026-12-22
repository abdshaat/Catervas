import { randomBytes, createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { z } from "zod";
import type { Secrets } from "./vault.js";
import { CatervasError } from "./errors.js";
import { MailDrafts, type Delivery, type DraftBatch, type DraftPlace, type MailDraft } from "./mail-drafts.js";
import { mailRequest, type MailAction, type Operation, type Provider } from "./mail-provider.js";

export type MailScope = { agent: string; person: string; group: string; provider: Provider };
export const mailKey = (s: MailScope) => ["agent", s.agent, "personal-mail", s.group, s.person, s.provider, ""].join("/");
type Registration = { clientId: string; secret?: string; tenant?: string };
type Account = Registration & {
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
const fail = () => new CatervasError(403, "Check your account and reconnect in Catervas Skills & Connectors.");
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
  status(s: MailScope) {
    const a = this.account(s),
      key = mailKey(s);
    return { address: a?.address, send: !!a?.send, mayDraft: a?.drafts === true, waiting: this.sessions.has(key), error: this.problems.get(key) };
  }
  cancel(s: MailScope) {
    const key = mailKey(s);
    this.sessions.get(key)?.();
    this.problems.delete(key);
  }
  disconnect(s: MailScope) {
    const key = mailKey(s);
    this.cancel(s);
    for (const entry of [...this.pending.values()]) if (entry.key === key) entry.resolve(null);
    for (const each of this.readable) if (each.startsWith(key + " ")) this.readable.delete(each);
    this.found.delete(key);
    this.vault.removePrefix(key);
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

  async begin(s: MailScope, input: unknown, send: boolean, valid: () => boolean, drafts = false) {
    const key = mailKey(s),
      old = this.account(s);
    if (!valid() || ((send || drafts) && !old)) throw fail();
    // One more permission comes on top of those that the person gave before.
    if (old) {
      send ||= old.send;
      drafts ||= old.drafts === true;
    }
    const reg: Registration = registration(s.provider, old ?? input);
    this.cancel(s);
    const state = opaque(),
      verifier = opaque(),
      google = s.provider === "gmail";
    const host = google ? "127.0.0.1" : "localhost";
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
        callback.pathname !== "/" ||
        callback.searchParams.get("state") !== state ||
        req.headers.host !== new URL(redirect).host
      ) {
        res.writeHead(400).end("This sign-in link is invalid.");
        return;
      }
      used = true;
      let message = "Sign-in stopped. Return to Catervas and check the account, permissions and app details.";
      try {
        const code = callback.searchParams.get("code");
        if (!code || !valid()) throw fail();
        const grant = await this.exchange(reg, {
          code,
          grant_type: "authorization_code",
          redirect_uri: redirect,
          code_verifier: verifier,
        });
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
        const response = await this.http(urls(reg).profile, {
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
          JSON.stringify({ ...reg, token: grant.token, expires: grant.expires, refresh, address, identity, send, drafts }),
        );
        if (drafts) void this.saveWaiting(s, valid);
        res.end("Connected. Return to Catervas. You can close this tab.");
      } catch {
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
      redirect = "http://" + host + ":" + address.port + "/";
      const params = new URLSearchParams({
        client_id: reg.clientId,
        response_type: "code",
        scope: scopes(s.provider, send, drafts),
        redirect_uri: redirect,
        state,
        code_challenge_method: "S256",
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        prompt: google ? "consent" : "select_account",
        ...(google ? { access_type: "offline" } : {}),
      });
      return { url: urls(reg).auth + "?" + params };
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
      const moved = this.drafts.take(s, thread, now.onCard);
      now.onCard = [];
      let answer = "";
      for (const each of [...moved.map(({ id: _id, state: _state, problem: _problem, asks: _asks, about: _about, ...first }) => first), plain]) answer = await this.file(s, thread, account, each, valid);
      return `You write several emails, so Catervas took the first one off its card and handles them all as drafts. ${answer} Use draft and not send for the others.`;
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
    if (!account.drafts) {
      const { waiting } = this.toMailbox.add(s, thread, email, this.about(s, email.replyTo));
      return `This email waits, ${waiting} in all. ${name} must allow drafts one time, and a card in the chat asks the person for it. After that, Catervas puts all of them into the Drafts folder by itself. When you wrote all emails, say this in one or two sentences and end your reply.${missing}`;
    }
    const saved = await this.save(s, email, valid);
    if (!saved.sent) throw new CatervasError(502, saved.problem);
    return `Saved in the Drafts folder of ${name}. Nothing is sent. When all emails are saved, tell the person in one sentence how many drafts are in their ${name}, where they can read and send them. Do not list them and do not repeat their texts.${missing}`;
  }
  private async save(s: MailScope, email: Email, valid: () => boolean): Promise<Delivery> {
    const account = this.account(s);
    if (!valid() || !account) return { sent: false, problem: "This mailbox is not connected. Connect it under Catervas Skills & Connectors." };
    const current = () => valid() && this.account(s)?.identity === account.identity;
    try {
      await this.renew(s, account, current);
      await mailRequest(s.provider, account.token, { action: "draft", ...email }, this.http, async () => false, current);
      return { sent: true };
    } catch (error) {
      return { sent: false, problem: (error as Error).message };
    }
  }
  /** The person allowed drafts, or tries again: the emails that wait go into the Drafts folder. */
  async saveWaiting(s: MailScope, valid: () => boolean, thread?: string): Promise<void> {
    for (const batch of this.toMailbox.all(s)) {
      if (thread !== undefined && batch.thread !== thread) continue;
      await this.toMailbox.send(s, batch.thread, batch.drafts.map((each) => each.id), ({ id: _id, state: _state, problem: _problem, asks: _asks, about: _about, ...email }) => this.save(s, email, valid));
    }
  }
  /** The person wants to read and send the emails in the chat, and not in the mailbox. */
  keepInChat(s: MailScope, thread: string): void {
    for (const { id: _id, state: _state, problem: _problem, asks: _asks, about, ...email } of this.toMailbox.take(s, thread)) this.drafts.add(s, thread, email, about);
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
    if (!valid() || !account) return { sent: false, problem: "This mailbox is not connected. Connect it under Catervas Skills & Connectors, then send the email." };
    if (!account.send) return { sent: false, problem: "This mailbox does not allow sending yet." };
    if (draft.to.length === 0) return { sent: false, problem: "Add an address first." };
    const { id: _, state: _state, problem: _problem, asks, about: _about, ...email } = draft;
    const current = () => valid() && this.account(s)?.identity === account.identity;
    // The person saw what Google asks on the card, and chose Send again.
    let question: string | undefined;
    const google = async (words: string) => {
      question = words;
      return words === asks;
    };
    try {
      await this.renew(s, account, current);
      await mailRequest(s.provider, account.token, { action: "send", ...email }, this.http, google, current);
      return { sent: true };
    } catch (error) {
      if (question !== undefined && question !== asks) return { sent: false, problem: "Google asks one more question before it sends this email.", asks: question };
      return { sent: false, problem: (error as Error).message };
    }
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
    const grant = await this.exchange(account, { grant_type: "refresh_token", refresh_token: account.refresh }).catch(() => {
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
    const place = `${key} ${thread}`;
    const same = `${place} ${JSON.stringify(op)}`;
    const current = () => valid() && this.account(s)?.identity === account.identity;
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
        }, ANSWER_MS);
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
    const result = await mailRequest(s.provider, account.token, op, this.http, async (words) => (await ask(words)) === true && current(), current);
    if (!current()) throw fail();
    if (op.action === "search") this.found.set(key, new Map(emailsIn(result)));
    return result;
  }
}
