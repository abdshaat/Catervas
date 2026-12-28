import { describe, expect, it } from "vitest";
import { OwnerToken, sessionValueFor } from "../src/owner-token.js";

const secret = "a".repeat(64);
const page = { "x-catervas-page": "proof" };
const owner = new OwnerToken(secret, ["catervas_session"], (call) => call.headers["x-catervas-page"] === "proof");

// The same check in a running Catervas, for every route, is in access.test.ts.
describe("the sign-in check", () => {
  // Security audit of 26 November 2026: the cookie reached agents' preview servers, so it must not hold the secret.
  it("knows the owner by the secret in the header, and by the session value, never the secret, in a cookie", () => {
    expect(owner.signedIn({ headers: { authorization: `Bearer ${secret}` }, cookies: {} })).toBe(true);
    expect(owner.signedIn({ headers: page, cookies: { catervas_session: sessionValueFor(secret) } })).toBe(true);
    expect(owner.signedIn({ headers: page, cookies: { catervas_session: secret } })).toBe(false);
    // The cookie reaches agents' pages too, so it opens nothing without the page's proof (25 December 2026).
    expect(owner.signedIn({ headers: {}, cookies: { catervas_session: sessionValueFor(secret) } })).toBe(false);
    // The session value is not the secret, cannot be used as it, and stays the same for the same secret.
    expect(sessionValueFor(secret)).not.toContain(secret);
    expect(sessionValueFor(secret)).toBe(sessionValueFor(secret));
    expect(owner.signedIn({ headers: { authorization: `Bearer ${sessionValueFor(secret)}` }, cookies: {} })).toBe(false);
  });

  it("knows no one behind a call that shows nothing, or the wrong thing", () => {
    expect(owner.signedIn({ headers: {}, cookies: {} })).toBe(false);
    expect(owner.signedIn({ headers: page, cookies: {} })).toBe(false);
    expect(owner.signedIn({ headers: { ...page, authorization: `Bearer ${"d".repeat(64)}` }, cookies: { catervas_session: "short" } })).toBe(false);
  });
});
