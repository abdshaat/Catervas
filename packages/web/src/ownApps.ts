import type { ConnectorConfig } from "@catervas/core";

/*
 * The apps a person may register with Microsoft, Google, Slack and GitHub for their own copy of Catervas. The
 * Catervas people install carries no app of its own with those services (owner, 27 November 2026): it signs people
 * in through Catervas's sign-in relay at catervas.com, which holds Catervas's apps. A person may use an app of their
 * own instead, from Settings, Your own apps; and where the relay is not ready for a service, the first press of its
 * sign-in button shows the numbered steps for one (OwnAppSetup.tsx). Catervas Cloud shows none of this.
 */

export type AppProvider = "microsoft" | "google" | "slack" | "github";

/** What Catervas says about one service's app, as `GET /api/own-apps` gives it. */
export interface OwnAppView {
  provider: AppProvider;
  ready: boolean;
  clientId: string | null;
  /** Given as a setting when Catervas started, so it cannot be changed from the dashboard. */
  fixed: boolean;
  /** True when Catervas's sign-in relay at catervas.com can sign the person in to this service. */
  relay: boolean;
  /** The address the person registers with the service, or null when it needs none. */
  returnAddress: string | null;
  /** Slack's only: the text the person pastes into Slack's "From a manifest" page. */
  manifest: string | null;
}

export const APP_PROVIDERS: AppProvider[] = ["microsoft", "google", "slack", "github"];

export const PROVIDER_NAME: Record<AppProvider, string> = { microsoft: "Microsoft", google: "Google", slack: "Slack", github: "GitHub" };

/** What each service's app is used for, in the person's words. */
export const PROVIDER_USE: Record<AppProvider, string> = {
  microsoft: "Outlook calendar",
  google: "Google Calendar",
  slack: "the Slack connector",
  github: "connecting your agents to GitHub",
};

/** True when the service's sign-in page opens in a new tab, which must be opened by the person's own press. */
export function opensTab(provider: AppProvider): boolean {
  return provider !== "github";
}

/** The service whose app a connector signs in with, or null for a connector that needs no app of the person's. */
export function appProviderOf(config: ConnectorConfig): AppProvider | null {
  if (config.kind !== "http") return null;
  if (config.google) return "google";
  if (config.microsoft) return "microsoft";
  if (config.slack) return "slack";
  return null;
}

/** True when the person must register an app with this service before signing in: they have none, and the relay is not ready for it. */
export function needsOwnApp(offered: boolean, apps: OwnAppView[] | null, provider: AppProvider): boolean {
  if (!offered || apps === null) return false;
  const app = apps.find((each) => each.provider === provider);
  return app !== undefined && !app.ready && !app.relay;
}
