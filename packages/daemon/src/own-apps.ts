import { CatervasError } from "./errors.js";
import type { Secrets } from "./vault.js";

/**
 * The apps a person registered with Microsoft, Google, Slack and GitHub for their own copy of Catervas.
 *
 * The Catervas people install themselves carries no app of its own with any of these services (owner, 27 November
 * 2026). Each service asks every program that signs a person in to be registered with it, so a person who wants one
 * of those connections registers an app of their own, following the numbered steps the dashboard shows when they
 * first press its sign-in button, and pastes its ID here.
 *
 * An app is kept in the vault, because Google's comes with a secret. The secret is never sent back to the
 * dashboard. An app given as a setting when Catervas starts, such as `CATERVAS_MICROSOFT_CLIENT_ID`, wins over a
 * saved one and cannot be changed from the dashboard.
 */

export const APP_PROVIDERS = ["microsoft", "google", "slack", "github"] as const;
export type AppProvider = (typeof APP_PROVIDERS)[number];

export interface OwnApp {
  clientId: string;
  /** Only Google's, which Google asks for even from an app on a person's own computer. */
  clientSecret?: string;
}

/** What the dashboard is told about one service's app. */
export interface OwnAppView {
  provider: AppProvider;
  /** True when Catervas has an app to sign in to this service with. */
  ready: boolean;
  /** The app's public ID, to show which app it is. Never the secret. */
  clientId: string | null;
  /** True when the app was given as a setting when Catervas started, so the dashboard cannot change it. */
  fixed: boolean;
  /**
   * True when Catervas's sign-in relay at catervas.com can sign the person in to this service with Catervas's own
   * app. The person's own app, when they registered one, is used instead.
   */
  relay: boolean;
  /** The address the service sends the browser back to, which the person registers with the service; null when none is needed. */
  returnAddress: string | null;
  /**
   * Slack's only: the app's description that the person pastes into Slack's "From a manifest" page, with the return
   * address, the permissions Catervas asks for and the one-time code check (PKCE) switched on.
   */
  manifest: string | null;
}

const NAME: Record<AppProvider, string> = { microsoft: "Microsoft", google: "Google", slack: "Slack", github: "GitHub" };

/**
 * What each service's IDs look like, so that a value pasted into the wrong box, or with a word missing, is refused
 * at once with a plain reason, rather than at the service's own page.
 */
const LOOKS_RIGHT: Record<AppProvider, { id: RegExp; label: string; idWords: string }> = {
  microsoft: {
    id: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    label: "Microsoft Application (client) ID",
    idWords: "It is 36 letters, digits and dashes, such as 1a2b3c4d-1a2b-1a2b-1a2b-1a2b3c4d5e6f.",
  },
  google: {
    id: /^[0-9]+-[0-9a-z]+\.apps\.googleusercontent\.com$/i,
    label: "Google Client ID",
    idWords: "It ends with .apps.googleusercontent.com.",
  },
  slack: {
    id: /^[0-9]+\.[0-9]+$/,
    label: "Slack Client ID",
    idWords: "It is two long numbers joined by a dot, such as 1234567890.1234567890.",
  },
  github: {
    id: /^[A-Za-z0-9._-]{16,40}$/,
    label: "GitHub Client ID",
    idWords: "It is about 20 letters and digits, such as Ov23liAbCdEf12345678.",
  },
};

export class OwnApps {
  constructor(
    private readonly vault: Secrets,
    /** Apps given as settings when Catervas started, or by a test. They win over saved ones. */
    private readonly fixed: Partial<Record<AppProvider, OwnApp | null>> = {},
    /** Where each service sends the browser back to, for the steps the dashboard shows. */
    private readonly returnAddress: (provider: AppProvider) => string | null = () => null,
    /** The user permissions the Slack connector asks for, written into Slack's manifest. */
    private readonly slackScopes: readonly string[] = [],
  ) {}

  /** The manifest for Slack's "From a manifest" page. PKCE is switched on there, so Slack accepts a localhost return address. */
  private slackManifest(): string {
    const returnAddress = this.returnAddress("slack");
    return JSON.stringify(
      {
        display_information: { name: "Catervas", description: "Lets your Catervas agents read Slack as you." },
        oauth_config: {
          ...(returnAddress && { redirect_urls: [returnAddress] }),
          scopes: { user: [...this.slackScopes] },
          pkce_enabled: true,
        },
      },
      null,
      2,
    );
  }

  private key(provider: AppProvider): string {
    return `install/app/${provider}/`;
  }

  /** The app to sign in to this service with, or null when there is none yet. */
  get(provider: AppProvider): OwnApp | null {
    if (provider in this.fixed) return this.fixed[provider] ?? null;
    const clientId = this.vault.get(`${this.key(provider)}client-id`);
    if (!clientId) return null;
    const clientSecret = this.vault.get(`${this.key(provider)}client-secret`);
    return { clientId, ...(clientSecret && { clientSecret }) };
  }

  view(relay?: { microsoft: boolean; google: boolean; slack: boolean; github: unknown }): OwnAppView[] {
    return APP_PROVIDERS.map((provider) => {
      const app = this.get(provider);
      return {
        provider,
        ready: app !== null,
        clientId: app?.clientId ?? null,
        fixed: provider in this.fixed,
        relay: relay ? (provider === "github" ? relay.github !== null : relay[provider]) : false,
        returnAddress: this.returnAddress(provider),
        manifest: provider === "slack" ? this.slackManifest() : null,
      };
    });
  }

  /** Keep the app a person registered, in place of any kept before. */
  save(provider: AppProvider, given: { clientId?: unknown; clientSecret?: unknown }): OwnAppView {
    if (provider in this.fixed) {
      throw new CatervasError(409, `This copy of Catervas was started with a ${NAME[provider]} app given as a setting, so it cannot be changed here.`);
    }
    const clientId = typeof given.clientId === "string" ? given.clientId.trim() : "";
    const clientSecret = typeof given.clientSecret === "string" ? given.clientSecret.trim() : "";
    if (!clientId) throw new CatervasError(400, `Paste the ${NAME[provider]} app's Client ID first.`);
    const rule = LOOKS_RIGHT[provider];
    if (!rule.id.test(clientId)) throw new CatervasError(400, `That does not look like a ${rule.label}. ${rule.idWords}`);
    if (provider === "google" && !clientSecret) {
      throw new CatervasError(400, "Paste the Google app's Client secret too. Google asks for it even from an app on your own computer.");
    }
    if (provider === "google" && !/^[A-Za-z0-9_-]{20,80}$/.test(clientSecret)) {
      throw new CatervasError(400, "That does not look like Google's Client secret. It usually starts with GOCSPX-.");
    }
    this.vault.removePrefix(this.key(provider));
    this.vault.set(`${this.key(provider)}client-id`, clientId);
    if (provider === "google") this.vault.set(`${this.key(provider)}client-secret`, clientSecret);
    return this.view().find((entry) => entry.provider === provider)!;
  }

  /** Forget the app a person registered. Sign-ins made with it stop working when they next need renewing. */
  remove(provider: AppProvider): void {
    if (provider in this.fixed) {
      throw new CatervasError(409, `This copy of Catervas was started with a ${NAME[provider]} app given as a setting, so it cannot be removed here.`);
    }
    this.vault.removePrefix(this.key(provider));
  }
}

export function isAppProvider(value: string): value is AppProvider {
  return (APP_PROVIDERS as readonly string[]).includes(value);
}
