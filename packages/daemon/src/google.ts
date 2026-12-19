import { CatervasError } from "./errors.js";

/**
 * The Google app that Catervas signs people in to Google with. Google asks every program that reads a person's
 * mail or calendar to be registered with it. The Catervas people install themselves carries no app of its own
 * (owner, 27 November 2026): the person makes one in Google's console, of the kind Google calls "Desktop app", and
 * pastes its Client ID and Client secret into Catervas (own-apps.ts).
 *
 * Each sign-in is protected by the one-time code check (PKCE). Google also asks for the Desktop app's client secret
 * when the code is exchanged, although it does not treat that secret as secret. No sign-in passes through a service
 * of ours: Catervas talks to Google directly from the person's own computer.
 */

export interface GoogleEndpoints {
  /** Google's page where the person approves. */
  authorizationEndpoint: string;
  tokenEndpoint: string;
  /** Where a sign-in is cancelled at Google when the person signs out. */
  revocationEndpoint: string;
  /** A stand-in for Google's services, for tests. Left out, only Google's own addresses are used. */
  serviceOrigin?: string;
}

export const GOOGLE_ENDPOINTS: GoogleEndpoints = {
  authorizationEndpoint: "https://accounts.google.com/o/oauth2/v2/auth",
  tokenEndpoint: "https://oauth2.googleapis.com/token",
  revocationEndpoint: "https://oauth2.googleapis.com/revoke",
};

export interface GoogleClient {
  clientId: string;
  /** The Desktop app's client secret, which Google asks for when the one-time code is exchanged. */
  clientSecret?: string;
}

export class GoogleApp {
  private readonly app: () => GoogleClient | null;

  constructor(
    app: GoogleClient | null | (() => GoogleClient | null),
    readonly endpoints: GoogleEndpoints = GOOGLE_ENDPOINTS,
    /** True where the person can register an app of their own from the dashboard, as on their own computer. */
    readonly settable = false,
  ) {
    this.app = typeof app === "function" ? app : () => app;
  }

  /** True when this copy of Catervas has a Google app to sign in with. */
  get available(): boolean {
    return this.app() !== null;
  }

  /** True when a Google sign-in is shown: there is an app, or the person can register one first. */
  get offered(): boolean {
    return this.settable || this.available;
  }

  /**
   * A Google sign-in is only ever sent to Google. Without this, a connector
   * added by hand with Google's permissions and some other address would hand
   * the person's Google sign-in to that address.
   */
  checkService(url: string): void {
    const target = new URL(url);
    const google = target.protocol === "https:" && target.hostname.endsWith(".googleapis.com");
    const standIn = this.endpoints.serviceOrigin !== undefined && target.origin === this.endpoints.serviceOrigin;
    if (!google && !standIn) {
      throw new CatervasError(400, "A connector that signs in with Google can only be reached at one of Google's own addresses.");
    }
  }

  /** The app to sign in with, or a plain refusal when this copy of Catervas has none yet. */
  client(): GoogleClient {
    const app = this.app();
    if (!app) {
      throw new CatervasError(400, "Google sign-in needs an app of your own with Google first. Press the sign-in button to see the steps.");
    }
    return app;
  }
}
