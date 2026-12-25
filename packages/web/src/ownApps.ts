/*
 * The app a person may register with GitHub for their own copy of Catervas. The Catervas people install carries no app
 * of its own (owner, 27 November 2026): it signs people in through Catervas's sign-in relay at catervas.com, which
 * holds Catervas's app. A person may use an app of their own instead, from Settings; and where the relay is not ready,
 * the first press of the sign-in button shows the numbered steps for one (OwnAppSetup.tsx).
 */

export type AppProvider = "github";

/** What Catervas says about one service's app, as `GET /api/own-apps` gives it. */
export interface OwnAppView {
  provider: AppProvider;
  ready: boolean;
  clientId: string | null;
  /** Given as a setting when Catervas started, so it cannot be changed from the dashboard. */
  fixed: boolean;
  /** True when Catervas's sign-in relay at catervas.com can sign the person in to this service. */
  relay: boolean;
}

export const PROVIDER_NAME: Record<AppProvider, string> = { github: "GitHub" };

/** What each service's app is used for, in the person's words. */
export const PROVIDER_USE: Record<AppProvider, string> = { github: "connecting your agents to GitHub" };

/** True when the person must register an app with this service before signing in: they have none, and the relay is not ready for it. */
export function needsOwnApp(offered: boolean, apps: OwnAppView[] | null, provider: AppProvider): boolean {
  if (!offered || apps === null) return false;
  const app = apps.find((each) => each.provider === provider);
  return app !== undefined && !app.ready && !app.relay;
}
