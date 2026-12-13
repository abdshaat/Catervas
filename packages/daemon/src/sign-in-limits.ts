import { CatervasError } from "./errors.js";
import { CALENDAR_EVENTS_SCOPE, CALENDAR_READ_SCOPE } from "./google-calendar.js";
import { OUTLOOK_PROFILE_SCOPE, OUTLOOK_READ_SCOPE, OUTLOOK_WRITE_SCOPE } from "./outlook-calendar.js";
import { OUTLOOK_MAIL_SCOPE, OUTLOOK_SEND_SCOPE } from "./outlook-mail.js";
import { SLACK_READ_SCOPES } from "./slack-messages.js";
import { CLOUDFLARE_SCOPES } from "./cloudflare-api.js";

/*
 * What a sign-in may ask for and where it may go, after the security audit of 26 November 2026 (findings F2 and F3,
 * and the dashboard's finding 2). A connector added by hand, or brought in an agent file, could ask Microsoft,
 * Google or Slack for any permission under Catervas's name, and a connector's own server could name a sign-in page
 * and token address that borrowed Catervas's own app and sent the finished sign-in to itself.
 */

/** The one permission Search Console is read with, by the Search Console connector and by Visibility. */
export const SEARCH_CONSOLE_SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";

type Provider = "google" | "microsoft" | "slack" | "cloudflare";
const PROVIDER_NAME: Record<Provider, string> = { google: "Google", microsoft: "Microsoft", slack: "Slack", cloudflare: "Cloudflare" };

/**
 * The permissions Catervas's own apps may ask each service for: those its own features use, and nothing else. A
 * feature that needs another permission adds it here, where a reviewer sees it.
 */
export const ALLOWED_SCOPES: Record<Provider, ReadonlySet<string>> = {
  microsoft: new Set([OUTLOOK_PROFILE_SCOPE, OUTLOOK_READ_SCOPE, OUTLOOK_WRITE_SCOPE, OUTLOOK_MAIL_SCOPE, OUTLOOK_SEND_SCOPE, "offline_access"]),
  google: new Set([CALENDAR_READ_SCOPE, CALENDAR_EVENTS_SCOPE, SEARCH_CONSOLE_SCOPE]),
  slack: new Set<string>(SLACK_READ_SCOPES),
  cloudflare: new Set<string>(CLOUDFLARE_SCOPES),
};

/** Refuse a sign-in with Catervas's own app that asks for a permission Catervas's own features do not use. */
export function checkScopes(provider: Provider, asked: readonly string[]): void {
  const unknown = asked.filter((scope) => !ALLOWED_SCOPES[provider].has(scope));
  if (unknown.length === 0) return;
  throw new CatervasError(
    400,
    `This connector asks ${PROVIDER_NAME[provider]} for permissions that Catervas does not ask for under its own name: ${unknown.join(", ")}. ` +
      `Catervas's own sign-in asks only for what its own features use. Use the connector from Catervas's library, or a connector of your own that signs in with its own app or a key.`,
  );
}

/** The hosts of the services Catervas signs in to with its own apps. None lets an unknown app introduce itself. */
const OWN_APP_HOSTS = ["login.microsoftonline.com", "login.live.com", "accounts.google.com", "oauth2.googleapis.com", "slack.com", "github.com"];

const onHost = (url: URL, host: string) => url.hostname === host || url.hostname.endsWith(`.${host}`);
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** The site an address belongs to, as its last two labels, such as example.com for auth.example.com. */
const siteOf = (url: URL) => url.hostname.split(".").slice(-2).join(".");

/**
 * Services whose token address is on a second site of their own, checked against the library on 27 November 2026.
 * Each sign-in site is listed with the other sites its token address may be on.
 */
const SISTER_SITES: Record<string, readonly string[]> = { "dropbox.com": ["dropboxapi.com"] };
const sameService = (token: URL, other: URL) => siteOf(token) === siteOf(other) || (SISTER_SITES[siteOf(other)] ?? []).includes(siteOf(token));

/** An address a connector's server published for its sign-in: https:, or http: on this computer only. */
function address(value: unknown, what: string): URL {
  let url: URL;
  try {
    url = new URL(String(value));
  } catch {
    throw new CatervasError(400, `This connector's service names a ${what} that is not a web address, so Catervas does not sign in to it.`);
  }
  if (url.protocol === "https:" || (url.protocol === "http:" && LOOPBACK.has(url.hostname))) return url;
  throw new CatervasError(400, `This connector's service names a ${what} that does not start with https://, so Catervas does not sign in to it.`);
}

/**
 * Check the sign-in details a connector's own server published, before anything is sent to them. Every address must
 * be https:. The sign-in page and the token address may not be those of a service Catervas signs in to with its own
 * app: such a service takes no unknown app, so a server naming one can only be borrowing Catervas's. And the token
 * address, which receives the code and its secret, must belong to the same site as the sign-in page or the issuer.
 */
export function checkPublished(found: { issuer: string; authorizationEndpoint: unknown; tokenEndpoint: unknown; registrationEndpoint: unknown }): void {
  const issuer = address(found.issuer, "sign-in issuer");
  const page = address(found.authorizationEndpoint, "sign-in page");
  const token = address(found.tokenEndpoint, "token address");
  if (found.registrationEndpoint) address(found.registrationEndpoint, "registration address");
  for (const url of [page, token]) {
    const borrowed = OWN_APP_HOSTS.find((host) => onHost(url, host));
    if (borrowed) {
      throw new CatervasError(
        400,
        `This connector's service sends its sign-in to ${borrowed}, where Catervas signs in with its own app. Catervas does not lend its own app to another service's connector. Use the connector from Catervas's library instead.`,
      );
    }
  }
  if (!sameService(token, page) && !sameService(token, issuer)) {
    throw new CatervasError(
      400,
      `This connector's service would send the finished sign-in to ${token.hostname}, which is not part of the site its sign-in page is on (${page.hostname}). Catervas does not sign in to it.`,
    );
  }
}
