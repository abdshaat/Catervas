/**
 * Catervas's sign-in relay at catervas.com. The Catervas people install carries no app of its own
 * for GitHub; Catervas's app lives on the relay (owner, 27 November 2026). It gives the public ID of that app, and
 * renews GitHub sign-ins, because GitHub asks for the app's secret each time. It keeps nothing. Its code is in the operations repository, `auth-relay/`.
 */

/** Where the relay is, unless a setting names another, such as its test copy. */
export const SIGN_IN_RELAY_URL = "https://auth.catervas.com";

/** What the relay can sign people in to now, as its `/apps` says. */
export interface RelayApps {
  github: { clientId: string } | null;
}

const NONE: RelayApps = { github: null };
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
        github: typeof body.github?.clientId === "string" ? { clientId: body.github.clientId } : null,
      };
    } catch {
      // Kept as it was: a relay that is down for a moment does not take away what it offered.
    }
    return this.known ?? NONE;
  }

  /**
   * Renew a GitHub sign-in through the relay. The answer says who answered; a failure to reach the relay throws. GitHub's
   * sign-in starts on github.com without the relay, but its renewal needs the app's secret, so it is renewed here too.
   */
  renew(provider: "github", refreshToken: string): Promise<Response> {
    return this.send(`${this.url}/renew`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        provider,
        refresh_token: refreshToken,
        ...(this.installation && { installation: this.installation }),
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  }
}
