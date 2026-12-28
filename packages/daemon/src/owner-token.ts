import { createHmac, timingSafeEqual } from "node:crypto";

/** What the sign-in check is shown of a web call: its headers and its cookies, by name, in lower case. */
export interface Call {
  headers: Record<string, string | undefined>;
  cookies: Record<string, string | undefined>;
}

/** Whether two secrets are the same, taking as long whatever they hold. */
export function sameToken(given: string | undefined, expected: string): boolean {
  if (given === undefined) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * The value of the dashboard's sign-in cookie: worked out from the daemon's secret one way only, so that a cookie that
 * reaches somewhere it should not cannot be turned back into the secret. Until 27 November 2026 the cookie held the
 * secret itself, and browsers send a cookie for 127.0.0.1 to every port of it, so an agent's preview server could
 * read the secret when the owner opened the preview (security audit of 26 November 2026). It stays the same across
 * restarts, as the secret does, so a browser stays signed in.
 */
export function sessionValueFor(token: string): string {
  return createHmac("sha256", token).update("catervas dashboard session").digest("hex");
}

/**
 * The sign-in check: the one owner of this Catervas is known by the secret the daemon made when it was first
 * started, in the `Authorization` header, or by the session value worked out from it, in one of the named cookies the
 * browser was given, together with the page's own proof (page-key.ts). A cookie that holds the secret itself is not
 * taken, and a cookie without the proof is not either, because an agent's page on another port can receive it.
 */
export class OwnerToken {
  private readonly session: string;

  constructor(
    private readonly token: string,
    private readonly cookieNames: string[],
    /** Whether a call shows the proof that only the dashboard's own page can give. */
    private readonly pageProven: (call: Call) => boolean,
  ) {
    this.session = sessionValueFor(token);
  }

  signedIn(call: Call): boolean {
    const bearer = call.headers.authorization?.replace(/^Bearer\s+/i, "");
    if (sameToken(bearer, this.token)) return true;
    // A page on another port of this address can set a cookie of the same name, and the browser then sends both. So each
    // one is looked at. One that takes the place of the correct one does sign the person out, and opens nothing.
    const sent = (call.headers.cookie ?? "").split(";").map((each) => each.trim());
    const signedIn = this.cookieNames.some((name) => sameToken(call.cookies[name], this.session) || sent.some((each) => each.startsWith(`${name}=`) && sameToken(each.slice(name.length + 1), this.session)));
    return this.pageProven(call) && signedIn;
  }
}
