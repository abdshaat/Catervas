import { randomBytes, createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { z } from "zod";
import type { Secrets } from "./vault.js";
import { CatervasError } from "./errors.js";
import { mailRequest, type Operation, type Provider } from "./mail-provider.js";

export type MailScope = { agent: string; person: string; group: string; provider: Provider };
export const mailKey = (s: MailScope) => ["agent", s.agent, "personal-mail", s.group, s.person, s.provider, ""].join("/");
type Registration = { clientId: string; secret?: string; tenant?: string };
type Account = Registration & {
  address: string;
  identity: string;
  send: boolean;
  token: string;
  refresh: string;
  expires: number;
};
type Review = Operation & { idOfReview: string; address: string; google?: string };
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
function scopes(service: Provider, send: boolean) {
  return service === "gmail"
    ? "https://www.googleapis.com/auth/gmail.readonly" + (send ? " https://www.googleapis.com/auth/gmail.send" : "")
    : "offline_access User.Read Mail.Read" + (send ? " Mail.Send" : "");
}

export class PersonalMail {
  constructor(
    private vault: Secrets,
    private http: typeof fetch = fetch,
  ) {}
  private sessions = new Map<string, () => void>();
  private problems = new Map<string, string>();
  private pending = new Map<string, { thread: string; review: Review; resolve: (answer: boolean) => void }>();
  private account(s: MailScope): Account | undefined {
    const saved = this.vault.get(mailKey(s));
    return saved ? JSON.parse(saved) : undefined;
  }
  status(s: MailScope) {
    const a = this.account(s),
      key = mailKey(s);
    return { address: a?.address, send: !!a?.send, waiting: this.sessions.has(key), error: this.problems.get(key) };
  }
  cancel(s: MailScope) {
    const key = mailKey(s);
    this.sessions.get(key)?.();
    this.problems.delete(key);
  }
  disconnect(s: MailScope) {
    const key = mailKey(s);
    this.cancel(s);
    this.pending.get(key)?.resolve(false);
    this.vault.removePrefix(key);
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

  async begin(s: MailScope, input: unknown, send: boolean, valid: () => boolean) {
    const key = mailKey(s),
      old = this.account(s);
    if (!valid() || (send && !old)) throw fail();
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
          !permissions.includes(google ? "gmail.readonly" : "mail.read") ||
          (send && !permissions.includes(google ? "gmail.send" : "mail.send"))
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
          JSON.stringify({ ...reg, token: grant.token, expires: grant.expires, refresh, address, identity, send }),
        );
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
        scope: scopes(s.provider, send),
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
  review(s: MailScope, thread: string) {
    const entry = this.pending.get(mailKey(s));
    return entry?.thread === thread ? entry.review : undefined;
  }
  answer(s: MailScope, thread: string, id: string, allow: boolean) {
    if (this.review(s, thread)?.idOfReview !== id) throw new CatervasError(409, "This review expired.");
    this.pending.get(mailKey(s))!.resolve(allow);
  }
  async use(s: MailScope, thread: string, op: Operation, valid: () => boolean) {
    const key = mailKey(s),
      account = this.account(s);
    if (!valid() || !account) throw fail();
    if (op.action === "send" && !account.send)
      throw new CatervasError(403, "Open Catervas Skills & Connectors, choose the email account, then select Enable sending. Keep the draft in chat.");
    const current = () => valid() && this.account(s)?.token === account.token;
    const ask = (google?: string) => {
      if (!current() || this.pending.has(key))
        throw new CatervasError(409, "Check the account or finish the current review first.");
      return new Promise<boolean>((done) => {
        const resolve = (answer: boolean) => {
          clearTimeout(timer);
          this.pending.delete(key);
          done(answer);
        };
        const timer = setTimeout(() => resolve(false), 180000);
        timer.unref();
        this.pending.set(key, { thread, review: { ...op, address: account.address, idOfReview: randomUUID(), google }, resolve });
      }).then((answer) => answer && current());
    };
    if (!(await ask())) throw new CatervasError(403, "The email action stopped.");
    if (account.expires < Date.now() + 60000) {
      const grant = await this.exchange(account, { grant_type: "refresh_token", refresh_token: account.refresh }).catch(() => {
        throw fail();
      });
      if (!current()) throw fail();
      Object.assign(account, { token: grant.token, expires: grant.expires, refresh: grant.refresh ?? account.refresh });
      this.vault.set(key, JSON.stringify(account));
    }
    if (!current()) throw fail();
    if (op.action === "send") this.vault.set(key + "attempt", JSON.stringify({ time: Date.now(), result: "unknown" }));
    const result = await mailRequest(s.provider, account.token, op, this.http, ask, current);
    if (!current()) throw fail();
    if (op.action === "send") this.vault.set(key + "attempt", JSON.stringify({ time: Date.now(), result: "accepted" }));
    return result;
  }
}
