import { CatervasError } from "./errors.js";
import type { Secrets } from "./vault.js";

/**
 * The app a person registered with GitHub for their own copy of Catervas.
 *
 * Signing in to GitHub works without one: Catervas's own app is used, through the sign-in relay (sign-in-relay.ts).
 * A person who wants an app of their own registers it by the numbered steps the dashboard shows and pastes its ID
 * here. An app given as a setting when Catervas starts, `CATERVAS_GITHUB_CLIENT_ID`, wins over a saved one and cannot
 * be changed from the dashboard.
 *
 * Until 25 December 2026 there were also apps for Microsoft, Google and Slack, for connectors that left Catervas.
 * What a person saved for them stays in the vault, unused.
 */

export const APP_PROVIDERS = ["github"] as const;
export type AppProvider = (typeof APP_PROVIDERS)[number];

export interface OwnApp {
  clientId: string;
}

/** What the dashboard is told about one service's app. */
export interface OwnAppView {
  provider: AppProvider;
  /** True when Catervas has an app to sign in to this service with. */
  ready: boolean;
  /** The app's public ID, to show which app it is. */
  clientId: string | null;
  /** True when the app was given as a setting when Catervas started, so the dashboard cannot change it. */
  fixed: boolean;
  /**
   * True when Catervas's sign-in relay at catervas.com can sign the person in to this service with Catervas's own
   * app. The person's own app, when they registered one, is used instead.
   */
  relay: boolean;
}

const NAME: Record<AppProvider, string> = { github: "GitHub" };

/**
 * What each service's IDs look like, so that a value pasted into the wrong box, or with a word missing, is refused
 * at once with a plain reason, rather than at the service's own page.
 */
const LOOKS_RIGHT: Record<AppProvider, { id: RegExp; label: string; idWords: string }> = {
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
  ) {}

  private key(provider: AppProvider): string {
    return `install/app/${provider}/`;
  }

  /** The app to sign in to this service with, or null when there is none yet. */
  get(provider: AppProvider): OwnApp | null {
    if (provider in this.fixed) return this.fixed[provider] ?? null;
    const clientId = this.vault.get(`${this.key(provider)}client-id`);
    return clientId ? { clientId } : null;
  }

  view(relay?: { github: unknown }): OwnAppView[] {
    return APP_PROVIDERS.map((provider) => {
      const app = this.get(provider);
      return {
        provider,
        ready: app !== null,
        clientId: app?.clientId ?? null,
        fixed: provider in this.fixed,
        relay: relay ? relay.github !== null : false,
      };
    });
  }

  /** Keep the app a person registered, in place of any kept before. */
  save(provider: AppProvider, given: { clientId?: unknown }): OwnAppView {
    if (provider in this.fixed) {
      throw new CatervasError(409, `This copy of Catervas was started with a ${NAME[provider]} app given as a setting, so it cannot be changed here.`);
    }
    const clientId = typeof given.clientId === "string" ? given.clientId.trim() : "";
    if (!clientId) throw new CatervasError(400, `Paste the ${NAME[provider]} app's Client ID first.`);
    const rule = LOOKS_RIGHT[provider];
    if (!rule.id.test(clientId)) throw new CatervasError(400, `That does not look like a ${rule.label}. ${rule.idWords}`);
    this.vault.removePrefix(this.key(provider));
    this.vault.set(`${this.key(provider)}client-id`, clientId);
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
