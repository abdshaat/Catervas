import { CatervasError } from "./errors.js";

/**
 * The app with Microsoft that Catervas signs people in to Outlook with. Microsoft asks every program that reads a
 * person's Outlook mail or calendar to be registered with it. The Catervas people install themselves carries no app
 * of its own (owner, 27 November 2026): the person registers one, in Microsoft's Entra admin centre, for "Any Entra
 * ID Tenant + Personal Microsoft accounts", with a return address of the kind Microsoft calls "Mobile and desktop
 * applications", and pastes its ID into Catervas (own-apps.ts).
 *
 * Only the app's ID is needed, and it is public. Microsoft treats a desktop app as unable to keep a secret, so it
 * protects each sign-in with the one-time code check (PKCE) instead.
 */

export interface MicrosoftEndpoints {
  /** Microsoft's page where the person approves. "common" lets work and personal accounts both sign in. */
  authorizationEndpoint: string;
  tokenEndpoint: string;
  /** A stand-in for Microsoft Graph, for tests. Left out, only Microsoft's own address is used. */
  serviceOrigin?: string;
}

export const MICROSOFT_ENDPOINTS: MicrosoftEndpoints = {
  authorizationEndpoint: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
  tokenEndpoint: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
};

export interface MicrosoftClient {
  clientId: string;
}

export class MicrosoftApp {
  private readonly app: () => MicrosoftClient | null;

  constructor(
    app: MicrosoftClient | null | (() => MicrosoftClient | null),
    readonly endpoints: MicrosoftEndpoints = MICROSOFT_ENDPOINTS,
    /** True where the person can register an app of their own from the dashboard, as on their own computer. */
    readonly settable = false,
  ) {
    this.app = typeof app === "function" ? app : () => app;
  }

  /** True when this copy of Catervas has a Microsoft app to sign in with. */
  get available(): boolean {
    return this.app() !== null;
  }

  /** True when a Microsoft sign-in is shown: there is an app, or the person can register one first. */
  get offered(): boolean {
    return this.settable || this.available;
  }

  /**
   * A Microsoft sign-in is only ever sent to Microsoft Graph. Without this, a
   * connector added by hand with Microsoft's permissions and some other address
   * would hand the person's Microsoft sign-in to that address.
   */
  checkService(url: string): void {
    const target = new URL(url);
    const graph = target.protocol === "https:" && target.hostname === "graph.microsoft.com";
    const standIn = this.endpoints.serviceOrigin !== undefined && target.origin === this.endpoints.serviceOrigin;
    if (!graph && !standIn) {
      throw new CatervasError(400, "A connector that signs in with Microsoft can only be reached at Microsoft Graph's own address.");
    }
  }

  /** The app to sign in with, or a plain refusal when this copy of Catervas has none yet. */
  client(): MicrosoftClient & { clientSecret?: string } {
    const app = this.app();
    if (!app) {
      throw new CatervasError(
        400,
        "Microsoft sign-in needs an app of your own with Microsoft first. Press Sign in with Microsoft to see the steps.",
      );
    }
    return app;
  }
}
