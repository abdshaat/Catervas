import { ANSWERED_BY } from "./sign-in-relay.js";
import { CatervasError, TooManySignIns } from "./errors.js";
import { newId } from "./names.js";
import { stateFrom, type PullRequestState } from "./remote.js";
import type { Secrets } from "./vault.js";

/**
 * Signing in to GitHub without anyone handling a token. Catervas shows a short
 * code, the user confirms it on github.com, and GitHub hands Catervas the sign-in.
 * This is GitHub's "device flow", the same one the `gh` command uses.
 *
 * A sign-in belongs to an account, and an account can be given to any number
 * of agents: ten agents on one GitHub account cost one approval, not ten.
 */
export interface GitHubAccount {
  id: string;
  login: string;
  name: string;
  email: string;
}

/** A comment on a pull request, as the watch for pull request comments reads it. */
export interface GitHubComment {
  /** Unique across both kinds, such as "review:123". */
  id: string;
  kind: "conversation" | "review";
  /** The pull request's number. */
  number: number;
  url: string;
  author: string;
  /** GitHub's word for how the author is tied to the repository, such as OWNER, MEMBER, COLLABORATOR or NONE. */
  association: string;
  body: string;
  path: string | null;
  createdAt: number;
}

export interface GitHubConfig {
  /**
   * The public ID of the OAuth app the person registered with GitHub, read each time it is needed, because the
   * person can register one from the dashboard while Catervas runs.
   */
  clientId: string | null | (() => string | null);
  /** True where Catervas's sign-in relay can give an app. It is asked only when a sign-in begins or is renewed. */
  relayed?: boolean;
  /** Ask again where the ID comes from before a sign-in begins, such as Catervas's sign-in relay. */
  refresh?: () => Promise<unknown>;
  /**
   * True while the sign-in uses Catervas's own GitHub app, which everyone shares. GitHub gives that app 50 sign-in
   * codes an hour for everyone together, so this copy of Catervas asks for only a few (owner, 27 November 2026).
   */
  sharedApp?: () => boolean;
  /**
   * Renew a sign-in that GitHub is about to end, made with the app whose public ID is given. GitHub ends a sign-in
   * through a GitHub App eight hours after it was made and hands over a renewal key with it, but renewing needs the
   * app's secret, which only Catervas's sign-in relay holds. Answers with the relay's reply, marked with who answered,
   * or with nothing when that app cannot be renewed here.
   */
  renew?: (clientId: string, refreshToken: string) => Promise<Response | null>;
  /** Overridable so the tests can stand in for GitHub. */
  webUrl: string;
  apiUrl: string;
  now?: () => number;
  /** How GitHub's API is reached. Left out, the internet. */
  fetch?: typeof fetch;
}

/**
 * How many new sign-in codes this copy of Catervas asks GitHub for with Catervas's own app, in any hour and in any 24
 * hours: enough to connect an account for each of several clients on one day. A cancelled code that is shown again is
 * not a new one.
 */
export const SHARED_GITHUB_SIGN_INS = { perHour: 10, perDay: 20 };

/** A cancelled code is shown again only while the person has at least this long to type it on GitHub. */
const CODE_TIME_LEFT_MS = 2 * 60_000;

export interface SignInAttempt {
  id: string;
  /** The code the user types on GitHub's page. */
  userCode: string;
  verificationUri: string;
  status: "waiting" | "done" | "failed";
  account?: GitHubAccount;
  error?: string;
}

// Public client ID of github.com/apps/catervas. A custom app must never send a person to our installation.
const CATERVAS_APP_ID = "Iv23li8L4ohtrjzwxLzk";

const SCOPES = "repo read:user user:email";

/** How long before GitHub ends a sign-in Catervas renews it, so that a push started just before the end still works. */
export const RENEW_BEFORE_MS = 10 * 60_000;

/**
 * How long Catervas waits before it tries to renew an account's sign-in again, after a try that changed nothing, such
 * as when catervas.com could not be reached. Every try counts towards what catervas.com allows this copy of Catervas
 * each day, shared with the Microsoft and Google sign-ins, so a busy agent must not ask at every push.
 */
export const RENEW_PAUSE_MS = 5 * 60_000;

/** How many pages of a hundred repositories are read at most, so that a very large account still answers soon. */
const REPOSITORY_PAGES = 10;

/** How many pages of lists are asked for at the same moment. GitHub allows an account 100 questions, and likes fewer. */
const PAGES_AT_ONCE = 10;

/** Asks for some pages at a time, in their order. After one fails, no other is asked for, and the first failure counts. */
class Pages {
  private asking = 0;
  private readonly waiting: (() => void)[] = [];
  private failed: { error: unknown } | null = null;

  async ask<T>(page: () => Promise<T>): Promise<T> {
    if (this.asking >= PAGES_AT_ONCE) await new Promise<void>((go) => this.waiting.push(go));
    else this.asking += 1;
    try {
      if (this.failed) throw this.failed.error;
      return await page();
    } catch (error) {
      this.failed ??= { error };
      throw error;
    } finally {
      // The place goes straight to the next one, so that no other can take it between.
      const next = this.waiting.shift();
      if (next) next();
      else this.asking -= 1;
    }
  }
}

/** The work that is under way for this key, or new work. */
function shared<T>(underway: Map<string, Promise<T>>, key: string, work: () => Promise<T>): Promise<T> {
  let answer = underway.get(key);
  if (!answer) {
    answer = work().finally(() => underway.delete(key));
    underway.set(key, answer);
  }
  return answer;
}

/** What GitHub said about one repository the person chose. */
export type RepositoryCheck =
  | { fullName: string; ok: true; private: boolean }
  | { fullName: string; ok: false; reason: string };

/** A repository the person can choose from. `reason` says why the agents cannot work on it, when they cannot. */
export interface ListedRepository {
  fullName: string;
  private: boolean;
  reason?: string;
}

/** A code that GitHub gave, which Catervas asks GitHub about until it is approved, refused or too old. */
interface SignInCode {
  attempt: SignInAttempt;
  /** The workspace or agent that the sign-in was begun for, or null for the card in Settings. */
  target: string | null;
  clientId: string;
  endsAt: number;
  /** Told, after the next question to GitHub, whether the code is still not approved. */
  asking: ((unapproved: boolean) => void)[];
}

/** Why nobody can push to a repository with this account, from what GitHub says about it, or nothing. */
function refusalOf(repo: any, login: string): string | null {
  if (repo.archived === true) return "It is archived on GitHub, so nothing can be pushed to it.";
  // GitHub says what this account may do there; an answer without it is taken as allowed, as GitHub Enterprise can
  // leave it out.
  if (repo.permissions && repo.permissions.push !== true) return `${login} can read it but not change it on GitHub.`;
  return null;
}

export interface AccountStore {
  listAccounts(): GitHubAccount[];
  saveAccount(account: GitHubAccount): void;
  deleteAccount(id: string): void;
}

export class GitHub {
  /** The sign-ins that a dialog shows, by the name that only that dialog has. */
  private readonly attempts = new Map<string, SignInCode>();
  /** Codes whose dialog was cancelled or closed. No dialog can ask about them under their old names. */
  private spare: SignInCode[] = [];
  /** When each sign-in with Catervas's own app started, in the last 24 hours. */
  private readonly sharedStarts: number[] = [];
  /**
   * Renewals on their way, by account. GitHub replaces the renewal key each time it is used and refuses the old one,
   * so several agents asking at once wait for one renewal instead of each sending the same key.
   */
  private readonly renewing = new Map<string, Promise<string | undefined>>();
  /** Until when each account's renewal is not tried again, after a try that changed nothing. */
  private readonly held = new Map<string, number>();
  /**
   * The lists that GitHub is asked for now, by account and sign-in: who asks meanwhile waits for the same answer. A
   * new sign-in asks for itself, so that the refusal of the old one never reaches a person who signed in again.
   */
  private readonly listing = new Map<string, Promise<ListedRepository[]>>();
  private readonly granting = new Map<string, Promise<RepositoryCheck[] | null>>();

  constructor(
    private readonly config: GitHubConfig,
    private readonly store: AccountStore,
    private readonly vault: Secrets,
  ) {}

  private clientId(): string | null {
    const { clientId } = this.config;
    return typeof clientId === "function" ? clientId() : clientId;
  }

  get available(): boolean {
    return this.clientId() !== null;
  }

  /** True when no app is known yet, but one can come from Catervas's relay, which is asked when a sign-in begins. */
  get asksFirst(): boolean {
    return !this.available && this.config.relayed === true;
  }

  accounts(): GitHubAccount[] {
    return this.store.listAccounts();
  }

  account(id: string): GitHubAccount {
    const account = this.accounts().find((candidate) => candidate.id === id);
    if (!account) throw new CatervasError(404, "There is no GitHub account with that id.");
    return account;
  }

  /**
   * The account's sign-in, renewed first when GitHub ends it within ten minutes or has already ended it. A sign-in
   * that cannot be renewed is answered as it is, and GitHub's refusal of it then asks the person to sign in again.
   */
  async token(accountId: string): Promise<string | undefined> {
    const token = this.vault.get(`account/${accountId}/token`);
    if (!token) return undefined;
    const ends = Number(this.vault.get(`account/${accountId}/ends`));
    if (!Number.isFinite(ends) || ends <= 0 || ends - this.now() > RENEW_BEFORE_MS) return token;
    const refresh = this.vault.get(`account/${accountId}/refresh`);
    const app = this.vault.get(`account/${accountId}/app`);
    if (!refresh || !app || !this.config.renew) return token;
    if ((this.held.get(accountId) ?? 0) > this.now()) return token;
    let renewal = this.renewing.get(accountId);
    if (!renewal) {
      renewal = this.renew(accountId, token, app, refresh).finally(() => this.renewing.delete(accountId));
      this.renewing.set(accountId, renewal);
    }
    return renewal;
  }

  private now(): number {
    return (this.config.now ?? Date.now)();
  }

  private async renew(accountId: string, token: string, app: string, refresh: string): Promise<string> {
    let answer: Response | null;
    try {
      answer = await this.config.renew!(app, refresh);
    } catch {
      answer = null;
    }
    // Nothing but GitHub's own answer changes anything: when the relay could not be reached or was in trouble, the
    // sign-in and its renewal key are kept, and Catervas tries again after a pause, or after as long as catervas.com
    // asked it to wait, for at most an hour.
    if (!answer || answer.headers.get(ANSWERED_BY) !== "provider") {
      const said =
        answer && (answer.status === 429 || answer.status === 403)
          ? ((await answer.json().catch(() => null)) as { retryAfter?: unknown } | null)
          : null;
      const wait = typeof said?.retryAfter === "number" && said.retryAfter > 0 ? Math.min(said.retryAfter * 1000, 3_600_000) : RENEW_PAUSE_MS;
      this.held.set(accountId, this.now() + Math.max(wait, RENEW_PAUSE_MS));
      return token;
    }
    const body = (await answer.json().catch(() => null)) as Record<string, unknown> | null;
    // The person removed the account, or signed in to it again, while GitHub answered. What they did last holds, and
    // the sign-in that nobody asked for any more ends at GitHub.
    const current = this.vault.get(`account/${accountId}/token`);
    if (current !== token) {
      const unasked = [body?.access_token, body?.refresh_token].filter((value): value is string => typeof value === "string" && value !== "");
      if (unasked.length > 0) void this.end(unasked);
      return current ?? token;
    }
    if (typeof body?.access_token === "string" && body.access_token.length > 0) {
      this.held.delete(accountId);
      this.keep(accountId, body, app);
      return body.access_token;
    }
    this.held.set(accountId, this.now() + RENEW_PAUSE_MS);
    // GitHub no longer renews with this key: withdrawn on github.com, unused for six months, or used already. The
    // sign-in itself is answered until GitHub refuses it, and then the person is asked to sign in again.
    if (body?.error === "bad_refresh_token") {
      this.vault.removePrefix(`account/${accountId}/refresh`);
      this.vault.removePrefix(`account/${accountId}/ends`);
    }
    return token;
  }

  /**
   * Keep a sign-in GitHub handed over, with its renewal key and when it ends when GitHub gave them. A sign-in through
   * an OAuth app comes without either and lasts until it is withdrawn; anything kept from an earlier sign-in is
   * forgotten, so that it is never sent with the new one.
   */
  private keep(accountId: string, answer: Record<string, unknown>, app: string): void {
    const key = (name: string) => `account/${accountId}/${name}`;
    this.vault.set(key("token"), String(answer.access_token));
    this.vault.set(key("app"), app);
    const lifetime = Number(answer.expires_in);
    if (typeof answer.refresh_token === "string" && answer.refresh_token.length > 0 && Number.isFinite(lifetime) && lifetime > 0) {
      this.vault.set(key("refresh"), answer.refresh_token);
      this.vault.set(key("ends"), String(this.now() + lifetime * 1000));
    } else {
      this.vault.removePrefix(key("refresh"));
      this.vault.removePrefix(key("ends"));
    }
  }

  /** Forget an account, and tell GitHub to end its sign-in. The person never waits for GitHub, and its answer changes nothing. */
  remove(accountId: string): void {
    this.account(accountId);
    const kept = ["token", "refresh"].flatMap((name) => this.vault.get(`account/${accountId}/${name}`) ?? []);
    if (kept.length > 0) void this.end(kept);
    this.vault.removePrefix(`account/${accountId}/`);
    this.store.deleteAccount(accountId);
  }

  /**
   * End sign-ins at GitHub itself, so that a copy of one is worth nothing. GitHub takes this from whoever holds the
   * sign-in, with no app secret, and ends only the ones named. A failure is left: the sign-in is forgotten here anyway.
   */
  private async end(credentials: string[]): Promise<void> {
    try {
      await (this.config.fetch ?? fetch)(`${this.config.apiUrl}/credentials/revoke`, {
        method: "POST",
        headers: { accept: "application/vnd.github+json", "content-type": "application/json", "user-agent": "catervas" },
        body: JSON.stringify({ credentials }),
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      // The person can still remove the app in their GitHub settings, as the guide says.
    }
  }

  /**
   * Count a new code from Catervas's own app, or refuse it when this copy of Catervas has had its share. Everyone
   * else who uses Catervas signs in to GitHub with the same app, and GitHub's limit is for all of them together.
   */
  private countSharedStart(): void {
    const now = this.now();
    while (this.sharedStarts.length > 0 && this.sharedStarts[0]! <= now - 24 * 60 * 60_000) this.sharedStarts.shift();
    const lastHour = this.sharedStarts.filter((at) => at > now - 60 * 60_000);
    const hour =
      lastHour.length >= SHARED_GITHUB_SIGN_INS.perHour
        ? { count: SHARED_GITHUB_SIGN_INS.perHour, span: "hour", from: lastHour[0]! + 60 * 60_000 }
        : null;
    const day =
      this.sharedStarts.length >= SHARED_GITHUB_SIGN_INS.perDay
        ? { count: SHARED_GITHUB_SIGN_INS.perDay, span: "24 hours", from: this.sharedStarts[0]! + 24 * 60 * 60_000 }
        : null;
    // With both full, the later one is told, so that the person is not refused again at the time given.
    const full = day && (!hour || day.from >= hour.from) ? day : hour;
    if (full) {
      // The dashboard says when, in the person's own time.
      throw new TooManySignIns(
        `Catervas started ${full.count} GitHub sign-ins in the last ${full.span}, and that is its limit. GitHub allows only a few for all people who use Catervas's app. To connect now, use an app of your own with GitHub under Settings › Accounts › Your own app.`,
        full.from,
      );
    }
    this.sharedStarts.push(now);
  }

  /**
   * Begin a sign-in for a workspace or an agent, or for none. The returned code is shown to the user; Catervas waits
   * for GitHub in the background.
   */
  async begin(target: string | null = null): Promise<SignInAttempt> {
    await this.config.refresh?.();
    const clientId = this.clientId();
    if (clientId === null) {
      throw new CatervasError(
        400,
        "GitHub sign-in needs an app of your own with GitHub first. Press Connect GitHub to see the steps.",
      );
    }
    const again = await this.showAgain(clientId, target);
    if (again) return again;
    if (this.config.sharedApp?.()) this.countSharedStart();
    const response = await this.post(`${this.config.webUrl}/login/device/code`, {
      client_id: clientId,
      scope: SCOPES,
    });
    if (!response?.device_code) {
      // GitHub's answers when the app the person registered is not set up as the steps say.
      if (response?.error === "device_flow_disabled") {
        throw new CatervasError(
          400,
          "GitHub refused, because Device Flow is not switched on for your app. Open the app on GitHub, tick Enable Device Flow, and press Update application.",
        );
      }
      // An ID GitHub does not know is answered with "Not Found" (tried on 27 November 2026).
      if (response?.error === "Not Found" || response?.error === "unauthorized_client" || response?.error === "incorrect_client_credentials") {
        throw new CatervasError(400, "GitHub does not know that Client ID. Check it in Settings, under Your own apps.");
      }
      throw new CatervasError(502, "GitHub did not start the sign-in. Try again in a moment.");
    }
    const attempt: SignInAttempt = {
      id: newId("gh"),
      userCode: response.user_code,
      verificationUri: response.verification_uri,
      status: "waiting",
    };
    const code: SignInCode = { attempt, target, clientId, endsAt: this.now() + (response.expires_in ?? 900) * 1000, asking: [] };
    this.attempts.set(attempt.id, code);
    void this.wait(code, response.device_code, response.interval ?? 5, response.expires_in ?? 900);
    return attempt;
  }

  /**
   * A code that a person cancelled, for the next dialog of the same target, so that no new one is needed. Never for
   * another target: the person can still approve the cancelled code on GitHub later, and that account must not reach a
   * different workspace. It gets a new name, so the dialog that cancelled it can no longer ask about it. GitHub is asked
   * first, and a code that is already approved is not shown again.
   */
  private async showAgain(clientId: string, target: string | null): Promise<SignInAttempt | null> {
    for (;;) {
      this.spare = this.spare.filter((code) => code.attempt.status === "waiting");
      const at = this.spare.findIndex((code) => code.target === target && code.clientId === clientId && code.endsAt - this.now() >= CODE_TIME_LEFT_MS);
      if (at < 0) return null;
      // Taken before anything is waited for, so that two dialogs never get the same code.
      const [code] = this.spare.splice(at, 1);
      if (await new Promise<boolean>((answer) => code!.asking.push(answer))) {
        code!.attempt.id = newId("gh");
        this.attempts.set(code!.attempt.id, code!);
        return code!.attempt;
      }
    }
  }

  /** The dialog that shows this sign-in was cancelled or closed. The code itself stays good at GitHub. */
  release(id: string): void {
    const code = this.attempts.get(id);
    if (!code) return;
    this.attempts.delete(id);
    if (code.attempt.status === "waiting") this.spare.push(code);
  }

  attempt(id: string): SignInAttempt {
    const code = this.attempts.get(id);
    if (!code) throw new CatervasError(404, "That sign-in is no longer in progress.");
    return code.attempt;
  }

  private async wait(
    code: SignInCode,
    deviceCode: string,
    intervalSeconds: number,
    expiresInSeconds: number,
  ): Promise<void> {
    const { attempt, clientId } = code;
    const deadline = Date.now() + expiresInSeconds * 1000;
    let interval = intervalSeconds * 1000;
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, interval));
      // Only those who asked before this question is sent can learn from its answer.
      const asking = code.asking.splice(0);
      const tell = (unapproved: boolean) => asking.forEach((answer) => answer(unapproved));
      const response = await this.post(`${this.config.webUrl}/login/oauth/access_token`, {
        client_id: clientId,
        device_code: deviceCode,
        grant_type: "urn:ietf:params:oauth:grant-type:device_code",
      });
      if (response?.access_token) {
        try {
          attempt.account = await this.remember(response, clientId);
          attempt.status = "done";
        } catch (error) {
          attempt.status = "failed";
          attempt.error = (error as Error).message;
        }
        tell(false);
        return;
      }
      if (response?.error === "authorization_pending") {
        tell(true);
        continue;
      }
      if (response?.error === "slow_down") {
        // GitHub did not say whether the code is approved, so the next answer decides.
        code.asking.push(...asking);
        interval += 5000;
        continue;
      }
      tell(false);
      attempt.status = "failed";
      attempt.error =
        response?.error === "access_denied"
          ? "The sign-in was refused on GitHub."
          : "The code expired before it was confirmed. Start again.";
      return;
    }
    code.asking.splice(0).forEach((answer) => answer(false));
    attempt.status = "failed";
    attempt.error = "The code expired before it was confirmed. Start again.";
  }

  /** Find out whose sign-in this is, and keep it. Signing in again as the same person updates it. */
  private async remember(answer: Record<string, unknown>, clientId: string): Promise<GitHubAccount> {
    const token = String(answer.access_token);
    const user = (await this.get("/user", token)).body;
    if (!user?.login) throw new Error("GitHub did not say whose account this is.");
    const existing = this.accounts().find((account) => account.login === user.login);
    const account: GitHubAccount = {
      id: existing?.id ?? newId("acc"),
      login: user.login,
      name: user.name ?? user.login,
      // GitHub gives every account an address that keeps the real one private.
      email: user.email ?? `${user.id}+${user.login}@users.noreply.github.com`,
    };
    this.store.saveAccount(account);
    this.keep(account.id, answer, clientId);
    return account;
  }

  /**
   * The repositories an account can reach, most recently changed first. GitHub hands them out a hundred at a time, and
   * up to ten of these pages are read. GitHub can take a second for each page, and a person who works for many clients
   * has many installations of the app, so pages and installations are read beside each other. A sign-in through Catervas's app lists only what the
   * app was given, because the agents reach nothing else. One that nobody can push to says why.
   */
  async repositories(accountId: string): Promise<ListedRepository[]> {
    return shared(this.listing, `${accountId} ${await this.signedIn(accountId)}`, () => this.readRepositories(accountId));
  }

  private async readRepositories(accountId: string): Promise<ListedRepository[]> {
    const token = await this.signedIn(accountId);
    const login = this.account(accountId).login;
    const granting = this.grantedRepositories(accountId);
    // When both lists fail, the person reads what is wrong with the first one.
    granting.catch(() => {});
    const repos = await this.everyPage("/user/repos?per_page=100&sort=pushed", token, REPOSITORY_PAGES, new Pages(), (answer) => {
      if (Array.isArray(answer.body)) return answer.body;
      const said = typeof answer.body?.message === "string" ? ` GitHub said: ${answer.body.message}` : "";
      throw new CatervasError(502, `GitHub did not list the repositories.${said}`);
    });
    const found = repos.map((repo): ListedRepository => {
      const reason = refusalOf(repo, login);
      return { fullName: String(repo.full_name), private: repo.private === true, ...(reason && { reason }) };
    });
    const granted = await granting;
    // The person can remove the account meanwhile.
    this.account(accountId);
    if (!granted) return found;
    const checks = new Map(granted.map((check) => [check.fullName.toLowerCase(), check]));
    const listed: ListedRepository[] = [];
    for (const repo of found) {
      const check = checks.get(repo.fullName.toLowerCase());
      if (!check) continue;
      checks.delete(repo.fullName.toLowerCase());
      listed.push({ fullName: repo.fullName, private: repo.private, ...(!check.ok && { reason: check.reason }) });
    }
    for (const check of checks.values()) {
      listed.push(
        check.ok
          ? { fullName: check.fullName, private: check.private }
          : { fullName: check.fullName, private: false, reason: check.reason },
      );
    }
    return listed;
  }

  /**
   * Every page of one of GitHub's lists, in its order. The first page says how many there are, and the others are
   * then read beside each other. When it does not say so, they are read one after another until one is not full.
   */
  private async everyPage(route: string, token: string, most: number, pages: Pages, read: (answer: { status: number | null; body: any }) => any[]): Promise<any[]> {
    const page = (number: number) =>
      pages.ask(async () => {
        const answer = await this.get(`${route}&page=${number}`, token);
        this.refuseLostSignIn(answer.status);
        return { entries: read(answer), last: answer.pages ?? 1 };
      });
    const first = await page(1);
    const others = Array.from({ length: Math.min(first.last, most) - 1 }, (_, at) => page(at + 2));
    const all = [first, ...(await Promise.all(others))].map((each) => each.entries);
    while (all.length < most && all.at(-1)!.length === 100) all.push((await page(all.length + 1)).entries);
    return all.flat();
  }

  /**
   * Ask GitHub whether the account can work on one repository: see it, and push to it. The answer says why not in
   * words for the person, such as a repository that GitHub does not show to this account.
   */
  async checkRepository(accountId: string, fullName: string): Promise<RepositoryCheck> {
    const token = await this.signedIn(accountId);
    const login = this.account(accountId).login;
    const answer = await this.get(`/repos/${fullName}`, token);
    this.refuseLostSignIn(answer.status);
    if (answer.status === 200 && answer.body && typeof answer.body === "object") {
      const name = typeof answer.body.full_name === "string" ? answer.body.full_name : fullName;
      const reason = refusalOf(answer.body, login);
      if (reason) return { fullName: name, ok: false, reason };
      return { fullName: name, ok: true, private: answer.body.private === true };
    }
    // GitHub also answers 403 when it was asked too often, which says nothing about the repository.
    const tooOften = answer.status === 403 && /rate limit/i.test(String(answer.body?.message ?? ""));
    if (answer.status === 404 || (answer.status === 403 && !tooOften)) {
      return {
        fullName,
        ok: false,
        reason: this.isAppSignIn(token)
          ? `GitHub does not show it to ${login} through Catervas's app. It may not exist, or the app has not been given this repository on GitHub.`
          : `GitHub does not show it to ${login}. It may not exist, or ${login} has no access to it.`,
      };
    }
    return { fullName, ok: false, reason: "GitHub did not answer about it. Try again in a moment." };
  }

  private async catervasInstallations(accountId: string) {
    const token = await this.signedIn(accountId);
    if (!this.isAppSignIn(token) || this.vault.get(`account/${accountId}/app`) !== CATERVAS_APP_ID) return null;
    const ids: number[] = [];
    for (let page = 1; ; page++) {
      const answer = await this.get(`/user/installations?per_page=100&page=${page}`, token);
      this.refuseLostSignIn(answer.status);
      const list = answer.body?.installations;
      if (answer.status !== 200 || !Array.isArray(list) || list.some(item => item?.app_slug !== "catervas" || !Number.isSafeInteger(item.id))) {
        throw new CatervasError(502, "GitHub did not confirm the Catervas installation. Try again.");
      }
      for (const item of list) if (!item.suspended_at) ids.push(item.id);
      if (list.length < 100) {
        if (!ids.length && (list.length || page > 1)) {
          throw new CatervasError(409, "GitHub suspended the app. Ask the account owner to restore access.");
        }
        return { ids, token };
      }
    }
  }

  async installation(accountId: string): Promise<{ installUrl: string | null }> {
    const app = await this.catervasInstallations(accountId);
    return { installUrl: app && !app.ids.length ? this.installUrl("catervas") : null };
  }

  private installUrl(slug: string): string {
    return `${this.config.webUrl}/apps/${encodeURIComponent(slug)}/installations/new`;
  }

  /** Only the grants for this app count, even if the user can see other repositories on GitHub. */
  async grantedRepositories(accountId: string): Promise<RepositoryCheck[] | null> {
    return shared(this.granting, `${accountId} ${await this.signedIn(accountId)}`, () => this.readGranted(accountId));
  }

  private async readGranted(accountId: string): Promise<RepositoryCheck[] | null> {
    const app = await this.catervasInstallations(accountId);
    if (!app) return null;
    const pages = new Pages();
    const lists = await Promise.all(
      app.ids.map((id) =>
        this.everyPage(`/user/installations/${id}/repositories?per_page=100`, app.token, Infinity, pages, (answer) => {
          const repos = answer.body?.repositories;
          if (answer.status === 200 && Array.isArray(repos)) return repos;
          throw new CatervasError(502, "GitHub did not list the repositories for Catervas. Try again.");
        }),
      ),
    );
    const checks: RepositoryCheck[] = [];
    for (const repo of lists.flat()) {
      const fullName = repo.full_name;
      if (repo.archived) checks.push({ fullName, ok: false, reason: "GitHub marks this repository as archived." });
      else if (repo.permissions?.push === true) checks.push({ fullName, ok: true, private: repo.private === true });
      else if (repo.permissions?.push === false) checks.push({ fullName, ok: false, reason: "This account only has read access." });
      else checks.push(await this.checkRepository(accountId, fullName));
    }
    return checks;
  }

  /**
   * Where on github.com the person gives Catervas's GitHub app more repositories, when the account signed in through a
   * GitHub App. Such a sign-in reaches only the repositories the app was given, whatever the person can reach
   * themselves. Nothing for a sign-in through an OAuth app, which reaches all of them.
   */
  async appSettingsUrl(accountId: string): Promise<string | null> {
    const token = await this.token(accountId);
    if (!token || !this.isAppSignIn(token)) return null;
    if (this.vault.get(`account/${accountId}/app`) === CATERVAS_APP_ID) return this.installUrl("catervas");
    const answer = await this.get("/user/installations", token);
    const installations = Array.isArray(answer.body?.installations) ? answer.body.installations : [];
    const slug = installations.find((each: any) => typeof each?.app_slug === "string")?.app_slug;
    return typeof slug === "string" ? this.installUrl(slug) : null;
  }

  /** A sign-in through a GitHub App starts "ghu_"; one through an OAuth app starts "gho_". */
  private isAppSignIn(token: string): boolean {
    return token.startsWith("ghu_");
  }

  private async signedIn(accountId: string): Promise<string> {
    const token = await this.token(accountId);
    if (!token) throw new CatervasError(409, "This GitHub account needs to be signed in again.");
    return token;
  }

  private refuseLostSignIn(status: number | null): void {
    // GitHub refuses a sign-in it no longer accepts: one withdrawn on github.com,
    // or one that ran out. A sign-in through a GitHub App runs out after eight
    // hours unless the app's owner has turned that off in the app's settings, and
    // Catervas renews it first when it can (see token()).
    if (status === 401) {
      throw new CatervasError(409, "GitHub no longer accepts this account's sign-in. Sign in to GitHub again.");
    }
    if (status === null) throw new CatervasError(502, "Catervas could not reach GitHub. Try again in a moment.");
  }

  /**
   * Ask GitHub what state a pull request is in. Returns nothing when GitHub
   * cannot be reached or does not show the pull request to this account.
   */
  async pullRequestState(accountId: string, repo: string, number: number): Promise<PullRequestState | null> {
    const token = await this.token(accountId);
    if (!token) return null;
    const answer = await this.get(`/repos/${repo}/pulls/${number}`, token);
    if (answer.status !== 200 || answer.body === null || typeof answer.body !== "object") return null;
    return stateFrom(answer.body);
  }

  /** A review can address only the repository selected by the workspace. Never forward a token on a redirect. */
  async reviewRequest(accountId: string, path: string, method = "GET", body?: unknown): Promise<any> {
    const token = await this.signedIn(accountId);
    const response = await (this.config.fetch ?? fetch)(this.config.apiUrl + path, {
      method, redirect: "error", signal: AbortSignal.timeout(30_000),
      headers: { authorization: "Bearer " + token, accept: "application/vnd.github+json", "content-type": "application/json" },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    }).catch(() => null);
    if (!response?.ok) throw new CatervasError(409, "GitHub could not complete the review request" +
      (response ? " (" + response.status + ")" : "") + ". Check the repository and app permissions.");
    return response.json();
  }

  /**
   * A GET of GitHub's API with an account's sign-in, for the software factory's delivery check. The status is null
   * when the account has no sign-in or GitHub cannot be reached.
   */
  async apiGet(accountId: string, route: string, etag?: string): Promise<{ status: number | null; body: any; etag?: string }> {
    const token = await this.token(accountId);
    if (!token) return { status: null, body: null };
    return this.get(route, token, etag);
  }

  /** A PUT of GitHub's API with an account's sign-in. The status is null when GitHub gave no answer: it can have done the work all the same. */
  async apiPut(accountId: string, route: string, body: object): Promise<{ status: number | null; body: any }> {
    const token = await this.signedIn(accountId);
    try {
      const response = await (this.config.fetch ?? fetch)(`${this.config.apiUrl}${route}`, {
        method: "PUT",
        redirect: "error",
        headers: { accept: "application/vnd.github+json", "content-type": "application/json", authorization: `Bearer ${token}`, "user-agent": "catervas" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
      });
      return { status: response.status, body: await response.json().catch(() => null) };
    } catch {
      return { status: null, body: null };
    }
  }

  /**
   * The comments on a repository's pull requests made or changed since a moment, oldest first:
   * those in a pull request's conversation and those on a line of its changes. Answers with nothing when GitHub cannot
   * be reached or refuses, so that the watch tries again later.
   */
  async pullRequestCommentsSince(accountId: string, repo: string, since: Date): Promise<GitHubComment[] | null> {
    const token = await this.token(accountId);
    if (!token) return null;
    const query = `since=${encodeURIComponent(since.toISOString())}&sort=created&direction=asc&per_page=100`;
    const [conversation, review] = await Promise.all([
      this.get(`/repos/${repo}/issues/comments?${query}`, token),
      this.get(`/repos/${repo}/pulls/comments?${query}`, token),
    ]);
    if (conversation.status !== 200 || review.status !== 200 || !Array.isArray(conversation.body) || !Array.isArray(review.body)) return null;
    const read = (raw: any, kind: GitHubComment["kind"]): GitHubComment | null => {
      if (!raw || typeof raw !== "object" || typeof raw.id !== "number" || typeof raw.html_url !== "string") return null;
      // A conversation comment belongs to an issue or a pull request: only a pull request's counts.
      const number = kind === "review" ? Number(String(raw.pull_request_url ?? "").split("/").pop()) : Number(/\/pull\/(\d+)/.exec(raw.html_url)?.[1]);
      if (!Number.isInteger(number) || number <= 0) return null;
      return {
        id: `${kind}:${raw.id}`,
        kind,
        number,
        url: raw.html_url,
        author: typeof raw.user?.login === "string" ? raw.user.login : "",
        association: typeof raw.author_association === "string" ? raw.author_association : "NONE",
        body: typeof raw.body === "string" ? raw.body : "",
        path: kind === "review" && typeof raw.path === "string" ? raw.path : null,
        createdAt: Date.parse(raw.created_at),
      };
    };
    return [
      ...conversation.body.map((raw: unknown) => read(raw, "conversation")),
      ...review.body.map((raw: unknown) => read(raw, "review")),
    ]
      .filter((comment): comment is GitHubComment => comment !== null && Number.isFinite(comment.createdAt))
      .sort((a, b) => a.createdAt - b.createdAt);
  }

  private async post(url: string, body: Record<string, string>): Promise<any | null> {
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { accept: "application/json", "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
      return await response.json();
    } catch {
      return null;
    }
  }

  /**
   * One GET of GitHub's API with the account's sign-in, whose whole answer the caller reads, such as a repository's
   * tarball for the code map (context/codemap). It refuses as the other calls do when the sign-in is gone or GitHub
   * cannot be reached.
   */
  async download(accountId: string, route: string, accept: string, timeoutMs = 120_000): Promise<Response> {
    const token = await this.signedIn(accountId);
    let response: Response;
    try {
      response = await (this.config.fetch ?? fetch)(`${this.config.apiUrl}${route}`, {
        headers: { accept, authorization: `Bearer ${token}`, "user-agent": "catervas" },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      this.refuseLostSignIn(null);
      throw new CatervasError(502, "Catervas could not reach GitHub. Try again in a moment.");
    }
    this.refuseLostSignIn(response.status);
    return response;
  }

  /**
   * Ask GitHub, keeping its answer. The status is null when GitHub could not be reached at all, and 304 when the
   * answer is still the one that came with this `etag`. GitHub does not count such a question against its limit.
   */
  private async get(route: string, token: string, etag?: string): Promise<{ status: number | null; body: any; etag?: string; pages?: number }> {
    try {
      const response = await (this.config.fetch ?? fetch)(`${this.config.apiUrl}${route}`, {
        headers: {
          accept: "application/vnd.github+json",
          authorization: `Bearer ${token}`,
          "user-agent": "catervas",
          ...(etag !== undefined && { "if-none-match": etag }),
        },
        signal: AbortSignal.timeout(15_000),
      });
      const body = await response.json().catch(() => null);
      const mark = response.headers.get("etag");
      // A list in several pages names the address of its last one.
      const last = /[?&]page=(\d+)[^>]*>; *rel="last"/.exec(response.headers.get("link") ?? "");
      return { status: response.status, body, ...(mark !== null && { etag: mark }), ...(last && { pages: Number(last[1]) }) };
    } catch {
      return { status: null, body: null };
    }
  }
}
