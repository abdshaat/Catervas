import { CatervasError } from "./errors.js";

/**
 * Catervas's sign-in relay at catervas.com. The Catervas people install carries no app of its own with Microsoft,
 * Google, Slack or GitHub; Catervas's apps live on the relay (owner, 27 November 2026). A sign-in to one of them goes
 * through the relay unless the person registered an app of their own under Settings, Your own apps. The relay
 * finishes the sign-in with Catervas's app, hands it back to this Catervas alone and keeps nothing; it also renews
 * sign-ins, because Microsoft and Google ask for the app's secret each time. Its code is in the operations
 * repository, `auth-relay/`.
 */

/** Where the relay is, unless a setting names another, such as its test copy. */
export const SIGN_IN_RELAY_URL = "https://auth.catervas.com";

export type RelayProvider = "microsoft" | "google" | "slack" | "microsoft-mail" | "google-mail";

/**
 * Whether the relay offers mail with Catervas's own app (owner, 21 December 2026): off, open to invited Catervas
 * accounts only, or open to every Catervas account.
 */
export type MailState = "off" | "testers" | "open";

/** What the relay can sign people in to now, as its `/apps` says. */
export interface RelayApps {
  microsoft: boolean;
  google: boolean;
  slack: boolean;
  github: { clientId: string } | null;
  mail: { outlook: MailState; gmail: MailState };
}

const NONE: RelayApps = { microsoft: false, google: false, slack: false, github: null, mail: { outlook: "off", gmail: "off" } };
const mailState = (value: unknown): MailState => (value === "testers" || value === "open" ? value : "off");
/** How long the relay's list of services is trusted before it is asked again. */
const FRESH_MS = 5 * 60_000;
/** After the relay could not be reached, how long before it is asked again. */
const RETRY_MS = 60_000;
const TIMEOUT_MS = 15_000;

/** Who answered a renewal: the service itself, whose refusal ends a sign-in, or the relay, whose trouble never does. */
export const ANSWERED_BY = "x-catervas-relay";

export class SignInRelay {
  private known: RelayApps | null = null;
  private askedAt = 0;
  private asking: Promise<RelayApps> | null = null;

  constructor(
    readonly url: string,
    private readonly send: (input: string, init?: RequestInit) => Promise<Response> = (input, init) => fetch(input, init),
    private readonly now: () => number = Date.now,
    /** This copy of Catervas's random number, which the relay counts sign-ins and renewals by. */
    readonly installation?: string,
  ) {}

  /** What the relay offered when last asked, without waiting; nothing until it has been asked once. */
  get last(): RelayApps {
    return this.known ?? NONE;
  }

  /** What the relay can sign people in to, asked again when the answer is old. */
  async apps(): Promise<RelayApps> {
    // A question already on its way answers everyone who asks meanwhile.
    if (this.asking) return this.asking;
    const age = this.now() - this.askedAt;
    if (this.known && age < FRESH_MS) return this.known;
    if (!this.known && this.askedAt > 0 && age < RETRY_MS) return NONE;
    this.asking = this.ask().finally(() => {
      this.asking = null;
    });
    return this.asking;
  }

  private async ask(): Promise<RelayApps> {
    this.askedAt = this.now();
    try {
      const response = await this.send(`${this.url}/apps`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!response.ok) throw new Error(String(response.status));
      const body = (await response.json()) as Partial<RelayApps>;
      this.known = {
        microsoft: body.microsoft === true,
        google: body.google === true,
        slack: body.slack === true,
        github: typeof body.github?.clientId === "string" ? { clientId: body.github.clientId } : null,
        // An older relay sends no mail: then no mail is offered.
        mail: { outlook: mailState(body.mail?.outlook), gmail: mailState(body.mail?.gmail) },
      };
    } catch {
      // Kept as it was: a relay that is down for a moment does not take away what it offered.
    }
    return this.known ?? NONE;
  }

  /** The relay's page that starts a sign-in, for the browser. */
  startUrl(provider: RelayProvider, scopes: string[], returnTo: string, challenge: string, state: string, extra: Record<string, string> = {}): string {
    const url = new URL(`${this.url}/start`);
    url.search = new URLSearchParams({
      provider,
      scope: scopes.join(" "),
      return: returnTo,
      challenge,
      state,
      ...(this.installation && { installation: this.installation }),
      ...extra,
    }).toString();
    return url.href;
  }

  /**
   * Renew a mail sign-in made with Catervas's own mail app. The relay asks the account service to admit it, so the
   * request carries this computer's id and its proof over the very body sent, and the connection it belongs to.
   * `sign` gives the computer and the proof for the body, or null when this copy has no linked account.
   */
  renewMail(provider: "microsoft-mail" | "google-mail", refreshToken: string, connection: string, sign: (body: string) => { computer: string; proof: string } | null): Promise<Response> {
    const body = JSON.stringify({ provider, refresh_token: refreshToken, connection, ...(this.installation && { installation: this.installation }) });
    const signed = sign(body);
    if (!signed) return Promise.resolve(Response.json({ relayError: "Sign in to your Catervas account again in Settings, then reconnect.", accountError: "unlinked" }, { status: 403, headers: { [ANSWERED_BY]: "relay" } }));
    return this.send(`${this.url}/renew`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-catervas-computer": signed.computer, "x-catervas-proof": signed.proof },
      body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  }

  /** Collect a finished sign-in, once, with the verifier only this Catervas knows. Answers with the service's own reply. */
  async collect(code: string, verifier: string): Promise<Response> {
    let response: Response;
    try {
      response = await this.send(`${this.url}/collect`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code, verifier, ...(this.installation && { installation: this.installation }) }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new CatervasError(502, "Catervas could not reach catervas.com to finish the sign-in. Press Sign in again.");
    }
    if (response.headers.get(ANSWERED_BY) !== "provider") {
      throw new CatervasError(502, "catervas.com could not finish this sign-in. Press Sign in again.");
    }
    return response;
  }

  /**
   * Renew a sign-in through the relay. The answer says who answered; a failure to reach the relay throws. GitHub's
   * sign-in starts on github.com without the relay, but its renewal needs the app's secret, so it is renewed here too.
   */
  renew(provider: RelayProvider | "github", refreshToken: string, scope?: string): Promise<Response> {
    return this.send(`${this.url}/renew`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        provider,
        refresh_token: refreshToken,
        ...(scope && { scope }),
        ...(this.installation && { installation: this.installation }),
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  }
}
