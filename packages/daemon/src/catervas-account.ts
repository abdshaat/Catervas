import { createHash, createPrivateKey, generateKeyPairSync, randomBytes, sign, type JsonWebKey } from "node:crypto";
import { isRelayAddress } from "@catervas/remote";
import { CatervasError } from "./errors.js";
import type { Secrets } from "./vault.js";

/**
 * The optional Catervas account (owner, 21 December 2026). A person may link this copy of Catervas to an account at
 * catervas.com, and then connect Outlook, and later Gmail, with Catervas's own app instead of an app of their own.
 * Nothing else needs it: a copy with no account works as before and never calls the account service.
 *
 * Linking makes a key of its own for this computer (ES256). The account service keeps the public half, and Catervas
 * signs every later request to the account service or to the sign-in relay with the private half, which stays in
 * the vault. A copied credential is then of no use on another computer. The account service's code is in the
 * operations repository, `accounts/`.
 */

/** Where the account service is, unless a setting names another, such as a test's stand-in. */
export const ACCOUNTS_URL = "https://accounts.catervas.com";

/** A phone that may reach this computer, as the account service tells of it. */
export interface AccountPhone {
  id: string;
  name: string;
  platform: "ios" | "android" | "web";
  /** Its public key for the encrypted channel. */
  channel: string;
  /** Whether it signed in to the account, or was paired with a code of this computer. */
  way: "account" | "code";
}

function isAccountPhone(value: unknown): value is AccountPhone {
  const phone = value as Partial<AccountPhone> | null;
  return (
    typeof phone?.id === "string" &&
    /^phn_[A-Za-z0-9_-]{1,76}$/.test(phone.id) &&
    typeof phone.name === "string" &&
    ["ios", "android", "web"].includes(phone.platform ?? "") &&
    /^[A-Za-z0-9_-]{43}$/.test(phone.channel ?? "") &&
    (phone.way === "account" || phone.way === "code")
  );
}

/** A browser that signed in to reach this computer, as the account service tells of it. */
export interface AccountBrowser {
  id: string;
  name: string;
  /** Its public key for the encrypted channel. */
  channel: string;
}

function isAccountBrowser(value: unknown): value is AccountBrowser {
  const browser = value as Partial<AccountBrowser> | null;
  return typeof browser?.id === "string" && /^web_[A-Za-z0-9_-]{1,76}$/.test(browser.id) && typeof browser.name === "string" && /^[A-Za-z0-9_-]{43}$/.test(browser.channel ?? "");
}

/** What the dashboard is told about this copy's account. */
export interface AccountView {
  skipped?: boolean;
  remote?: boolean;
  dashboard?: boolean;
  /** False where the account service is switched off: the dashboard then shows nothing about accounts. */
  offered: boolean;
  linked: boolean;
  email: string | null;
  /** The person's name, or null for an account without one. */
  name: string | null;
  /** The name this computer has on the person's account page. */
  computer: string | null;
  /** True when the owner invited this account to mail providers that are not open to everybody yet. */
  tester: boolean;
  /** The person's account page at the account service, for the browser, or null where no account is offered. */
  page: string | null;
  /** What the person should know, such as that the link was removed, or null. */
  problem: string | null;
}

/** What is kept in the vault while this copy is linked. */
interface Link {
  dashboard?: boolean;
  computer: string;
  account: string;
  email: string;
  /** The person's own name, where the way they signed in gave one. */
  person?: string | null;
  /** The name of this computer. */
  name: string;
  privateJwk: JsonWebKey;
  tester: boolean;
  /** The phone relay's address, where phones are open for this account. */
  phoneRelay?: string | null;
}

/** A link under way, kept only in memory until the person confirmed it in the browser. */
interface Pending {
  privateJwk: JsonWebKey;
  verifier: string;
  state: string;
  /** The name this computer asked to be known by. */
  name: string;
}

/** The link's own place in the vault. "account/" holds the GitHub accounts and saved keys, which a sign-out must not touch. */
const LINK_KEY = "catervas-account/link";
const TIMEOUT_MS = 15_000;
const UNREACHABLE = "Catervas could not reach catervas.com. It will try again.";
const NO_LONGER_LINKED = "This computer is no longer linked to your Catervas account. Sign in again.";
const CLOCK = "Check the clock of this computer, then try again.";
const START_AGAIN = "This link was not started here, or it is too old. Select Sign in again.";

const b64 = (value: string | Buffer) => Buffer.from(value).toString("base64url");
const sha = (text: string) => createHash("sha256").update(text).digest("base64url");

/** What a proof says about a GET: the hash of its query, with the proof itself left out and the rest sorted by name. */
function queryHash(url: URL): string {
  const rest = [...url.searchParams].filter(([name]) => name !== "proof").sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return sha(new URLSearchParams(rest).toString());
}

/**
 * A signed proof for one request: a compact JWS (ES256, typ "catervas-proof+jwt") over who sends, the method, the
 * address without its query, the time, and a hash of what is sent. The account service checks it the same way
 * (`accounts/src/proof.ts` in the operations repository).
 */
function proofBy(privateJwk: JsonWebKey, iss: string, method: string, address: string, body: string | undefined, now: number): string {
  const url = new URL(address);
  const claims = { iss, htm: method, htu: url.origin + url.pathname, iat: Math.floor(now / 1000), bh: method === "GET" ? queryHash(url) : sha(body ?? "") };
  const signed = `${b64(JSON.stringify({ alg: "ES256", typ: "catervas-proof+jwt" }))}.${b64(JSON.stringify(claims))}`;
  const key = createPrivateKey({ key: privateJwk, format: "jwk" });
  return `${signed}.${b64(sign("sha256", Buffer.from(signed), { key, dsaEncoding: "ieee-p1363" }))}`;
}

export class CatervasAccount {
  private attempt = 0;
  private pending: Pending | null = null;
  private problem: string | null = null;
  private readonly dashboardListeners: ((address: string | null) => void)[] = [];

  onDashboard(listener: (address: string | null) => void): void {
    this.dashboardListeners.push(listener);
  }

  async publishDashboard(channel: string): Promise<boolean> {
    return (await this.signed("POST", "/dashboard/key", JSON.stringify({ channel })).catch(() => null))?.ok === true;
  }

  /**
   * The browsers that may reach this computer. An empty list means that none may, and each connected one is then
   * refused. Null means that nobody can say now, so a browser loses its connection only and can come back by itself.
   */
  async dashboardDevices(): Promise<AccountBrowser[] | null> {
    const computer = this.computer;
    const ask = () => this.signed("GET", "/browser-access").catch(() => null);
    let response = await ask();
    // One lost answer must not end a conversation.
    if (!response || response.status >= 500) response = await ask();
    if (response?.status === 401) {
      // The clock of this computer is wrong, such as after a sleep. That says nothing about the browser.
      const { error } = (await response.json().catch(() => ({}))) as { error?: string };
      return error === "late" ? null : [];
    }
    if (response?.status === 403 || response?.status === 404) return [];
    if (!response?.ok || !computer || computer !== this.computer) return null;
    const data = (await response.json()) as { devices?: unknown[]; dashboardRelay?: string };
    if (computer !== this.computer || !data.dashboardRelay || !Array.isArray(data.devices)) return null;
    return data.devices.filter(isAccountBrowser).map(({ id, name, channel }) => ({ id, name: name.slice(0, 80), channel }));
  }

  private readonly linkListeners: (() => void)[] = [];
  private readonly relayListeners: (() => void)[] = [];
  private readonly phoneListeners: ((phones: AccountPhone[], askedAt: number) => void)[] = [];

  constructor(
    private readonly vault: Secrets,
    /** The account service's address, or null where it is switched off. */
    readonly url: string | null,
    /** This copy of Catervas's random number, the same one the sign-in relay counts it by. */
    private readonly installation: string,
    private readonly send: (input: string, init?: RequestInit) => Promise<Response> = (input, init) => fetch(input, init),
    private readonly now: () => number = Date.now,
  ) {}

  private link(): Link | null {
    const kept = this.vault.get(LINK_KEY);
    return kept ? (JSON.parse(kept) as Link) : null;
  }

  /** Be told when this copy is linked, or its link ends. */
  onLinkChange(listener: () => void): void {
    this.linkListeners.push(listener);
  }

  /** Be told which phones may reach this computer, as the account service says, with the time it was asked. */
  onPhones(listener: (phones: AccountPhone[], askedAt: number) => void): void {
    this.phoneListeners.push(listener);
  }

  /** Be told when the account service opens or closes phones for this account. */
  onPhoneRelay(listener: () => void): void {
    this.relayListeners.push(listener);
  }

  /**
   * The phone relay's address, or null where phones are not open for this account, as the account service last said.
   * It is kept with the link, so that phones also reach this computer after a restart without catervas.com.
   */
  get phoneRelay(): string | null {
    return this.link()?.phoneRelay ?? null;
  }

  private linkChanged(): void {
    for (const listener of this.dashboardListeners) listener(null);
    for (const listener of this.linkListeners) listener();
  }

  /** What is known now, from this computer alone. It never calls the account service. */
  view(): AccountView {
    const link = this.link();
    return {
      offered: this.url !== null,
      ...(this.vault.has("catervas-account/skipped") && { skipped: true }),
      linked: link !== null,
      ...(!link && this.url && this.vault.has("catervas-account/remote") && { remote: true }),
      email: link?.email ?? null,
      name: link?.person || null,
      computer: link?.name ?? null,
      ...(link?.dashboard && { dashboard: true }),
      tester: link?.tester ?? false,
      page: this.url,
      problem: this.problem,
    };
  }

  /** A second installation remembers only where to open the dashboard. Its browser holds the sign-in. */
  openRemote(state: string): string {
    if (!this.url || !this.pending || this.pending.state !== state) throw new CatervasError(400, START_AGAIN);
    this.pending = null;
    if (!this.link()) this.vault.set("catervas-account/remote", "yes");
    return this.url + "/dashboard";
  }

  skipWelcome(): AccountView {
    this.vault.removePrefix("catervas-account/remote");
    this.attempt++;
    this.pending = null;
    this.vault.set("catervas-account/skipped", "yes");
    return this.view();
  }

  /** The id this computer has at the account service, or null when it is not linked. */
  get computer(): string | null {
    return this.link()?.computer ?? null;
  }

  /**
   * Start a link: make this computer's key and give the account service's address for the browser. Nothing is kept
   * and nothing is linked until the person confirmed there and `finish` collected the link.
   */
  begin(returnTo: string, computerName: string, replace = false): { url: string } {
    if (this.url === null) throw new CatervasError(404, "A Catervas account is not available in this copy of Catervas.");
    const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const { kty, crv, x, y } = publicKey.export({ format: "jwk" });
    const verifier = randomBytes(32).toString("base64url");
    const state = randomBytes(24).toString("base64url");
    const name = computerName.trim().slice(0, 80) || "This computer";
    this.attempt++;
    this.pending = { privateJwk: privateKey.export({ format: "jwk" }), verifier, state, name };
    const ask = new URLSearchParams({
      access: "dashboard",
      return_remote: "yes",
      ...(replace && { replace: "yes" }),
      installation: this.installation,
      key: b64(JSON.stringify({ kty, crv, x, y })),
      name,
      return: returnTo,
      challenge: sha(verifier),
      state,
    });
    return { url: `${this.url}/link?${ask}` };
  }

  /** The browser came back from the account service: collect the link, once, with the one-time secret and the key. */
  async finish(code: string, state: string): Promise<AccountView> {
    const attempt = this.attempt;
    const pending = this.pending;
    if (this.url === null || !pending || pending.state !== state) throw new CatervasError(400, START_AGAIN);
    this.pending = null;
    const address = `${this.url}/link/collect`;
    const body = JSON.stringify({ code, verifier: pending.verifier });
    let response: Response;
    const collect = () =>
      this.send(address, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-catervas-computer": this.installation,
          "x-catervas-proof": proofBy(pending.privateJwk, this.installation, "POST", address, body, this.now()),
        },
        body,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    try {
      response = await collect().catch(() => {
        if (this.attempt !== attempt) throw new CatervasError(400, START_AGAIN);
        return collect();
      });
    } catch {
      throw new CatervasError(502, "Catervas could not reach catervas.com to finish the link. Select Sign in again.");
    }
    const answer = (await response.json().catch(() => null)) as {
      dashboard?: boolean;
      computer?: string;
      account?: { id?: string; email?: string; name?: string };
      words?: string;
    } | null;
    if (!response.ok || !answer?.computer || !answer.account?.email) {
      throw new CatervasError(response.ok ? 502 : response.status, answer?.words ?? "catervas.com could not finish the link. Select Sign in again.");
    }
    if (this.attempt !== attempt) throw new CatervasError(400, START_AGAIN);
    const link: Link = {
      ...(answer.dashboard === true && { dashboard: true }),
      computer: answer.computer,
      account: answer.account.id ?? "",
      email: answer.account.email,
      person: answer.account.name || null,
      name: pending.name,
      privateJwk: pending.privateJwk,
      tester: false,
    };
    this.vault.removePrefix("catervas-account/remote");
    this.vault.set(LINK_KEY, JSON.stringify(link));
    this.problem = null;
    this.linkChanged();
    return this.view();
  }

  /**
   * A proof by this computer's key for one request, or null when this copy is not linked. Every call to the account
   * service or to the relay's mail routes passes through here, so a copy with no account cannot make one.
   */
  proof(method: string, address: string, body?: string): string | null {
    const link = this.link();
    return link ? proofBy(link.privateJwk, link.computer, method, address, body, this.now()) : null;
  }

  /** One signed call to the account service by the linked computer. Null when there is no link, so no call is made. */
  private async signed(method: "GET" | "POST", path: string, body?: string): Promise<Response | null> {
    const link = this.link();
    if (this.url === null || !link) return null;
    const address = `${this.url}${path}`;
    return this.send(address, {
      method,
      headers: {
        ...(body !== undefined && { "content-type": "application/json" }),
        "x-catervas-computer": link.computer,
        "x-catervas-proof": proofBy(link.privateJwk, link.computer, method, address, body, this.now()),
      },
      ...(body !== undefined && { body }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  }

  /**
   * The account service, or the relay, said that this computer is not linked any more: forget the link. `computer` is
   * the one the answer is about. An answer about an earlier link leaves a newer one alone.
   */
  forget(computer: string | null): AccountView {
    if (this.computer !== computer) return this.view();
    this.vault.removePrefix(LINK_KEY);
    this.problem = NO_LONGER_LINKED;
    this.linkChanged();
    return this.view();
  }

  /** Ask the account service what it knows of this computer. A copy with no account asks nothing. */
  async refresh(): Promise<AccountView> {
    const asked = this.computer;
    if (asked === null) return this.view();
    for (let attempt = 0; attempt < 2; attempt++) {
      const askedAt = this.now();
      let response: Response | null;
      try {
        response = await this.signed("GET", "/me");
      } catch {
        if (this.computer === asked) this.problem = UNREACHABLE;
        return this.view();
      }
      if (!response) return this.view();
      const answer = (await response.json().catch(() => null)) as {
        error?: string;
        account?: { email?: string; name?: string };
        computer?: { name?: string };
        tester?: boolean;
        dashboardRelay?: unknown;
        phoneRelay?: unknown;
        phones?: unknown[];
      } | null;
      // The person signed out, or linked again, while the service answered: the answer is about a link that is gone.
      const link = this.link();
      if (!link || link.computer !== asked) return this.view();
      if (response.ok && answer?.account?.email) {
        const phoneRelay = typeof answer.phoneRelay === "string" && isRelayAddress(answer.phoneRelay) ? answer.phoneRelay : null;
        const dashboardRelay = typeof answer.dashboardRelay === "string" && isRelayAddress(answer.dashboardRelay) ? answer.dashboardRelay : null;
        const next = JSON.stringify({
          ...link,
          email: answer.account.email,
          person: answer.account.name || null,
          name: answer.computer?.name ?? link.name,
          tester: answer.tester === true,
          dashboard: dashboardRelay ? true : undefined,
          phoneRelay,
        });
        // The whole vault is written anew for each change, so an answer with no news writes nothing.
        if (next !== JSON.stringify(link)) this.vault.set(LINK_KEY, next);
        this.problem = null;
        for (const listener of this.dashboardListeners) listener(dashboardRelay);
        if (phoneRelay !== (link.phoneRelay ?? null)) for (const listener of this.relayListeners) listener();
        if (Array.isArray(answer.phones)) for (const listener of this.phoneListeners) listener(answer.phones.filter(isAccountPhone), askedAt);
        return this.view();
      }
      // The key and the service no longer agree, or the person removed this computer: the person links again.
      if (response.status === 401 && (answer?.error === "unlinked" || answer?.error === "bad-proof")) return this.forget(asked);
      // A late proof is tried once more with a fresh time, before the clock is named.
      if (response.status === 401 && answer?.error === "late") {
        this.problem = CLOCK;
        continue;
      }
      this.problem = UNREACHABLE;
      return this.view();
    }
    return this.view();
  }

  /** End one mail connection at the account service, so that it no longer counts. It lapses by itself otherwise. */
  async endConnection(id: string): Promise<void> {
    await this.signed("POST", `/connections/${encodeURIComponent(id)}/end`, "{}").catch(() => null);
  }

  /**
   * Register a phone that was paired on this computer, so that the relay admits it. The account service is given the
   * phone's name and the public half of its key, and gives it an id.
   */
  async addPhone(phone: { name: string; platform: string; channel: string; key: { kty: string; crv: string; x: string; y: string } }): Promise<string> {
    const response = await this.signed("POST", "/phones", JSON.stringify(phone)).catch(() => {
      throw new CatervasError(502, "Your computer could not reach catervas.com to add this phone. Try again.");
    });
    const answer = (await response?.json().catch(() => null)) as { phone?: string; words?: string } | null;
    if (!response?.ok || typeof answer?.phone !== "string")
      throw new CatervasError(response?.status ?? 409, answer?.words ?? "catervas.com could not add this phone. Try again.");
    return answer.phone;
  }

  /**
   * Name this computer's public key for the encrypted channel, so that the phones of the account find it, or null when
   * no phone may reach it. Gives whether the account service took it.
   */
  async publishChannel(channel: string | null): Promise<boolean> {
    return (await this.signed("POST", "/channel-key", JSON.stringify({ channel })).catch(() => null))?.ok === true;
  }

  /**
   * Tell the account service that a phone or a browser was removed on this computer. Gives whether the phone is gone there: it said
   * yes, or it knows no such phone. This computer refuses the phone either way.
   */
  async removePhone(id: string): Promise<boolean> {
    const response = await this.signed("POST", `/phones/${encodeURIComponent(id)}/remove`, "{}").catch(() => null);
    return response !== null && (response.ok || response.status === 404);
  }

  /** Sign out on this computer: tell the account service when it can be reached, and forget the key either way. */
  async signOut(): Promise<AccountView> {
    this.attempt++;
    await this.signed("POST", "/unlink", "{}").catch(() => null);
    this.vault.removePrefix(LINK_KEY);
    this.pending = null;
    this.problem = null;
    this.linkChanged();
    return this.view();
  }
}
