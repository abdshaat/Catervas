import { describe, expect, it } from "vitest";
import { mayUseSubscription, runCapabilityChecks, subscriptionAdapter, type HttpFetch, type SubscriptionState } from "../src/index.js";

// A fixture provider: the access token "live" works; "dead" is refused; the refresh token "refresh-ok" renews.
const sent: string[] = [];
const fixture: HttpFetch = async (url, init) => {
  sent.push(url);
  const auth = init.headers.authorization ?? "";
  const body = JSON.parse(init.body ?? "{}");
  const reply = (status: number, json: unknown) => ({ status, text: async () => JSON.stringify(json) });
  if (url.endsWith("/refresh")) return body.refresh_token === "refresh-ok" ? reply(200, { access_token: "live" }) : reply(400, {});
  if (auth !== "Bearer live") return reply(401, {});
  if (body.tools) return reply(200, { choices: [{ message: { tool_calls: [{ function: { name: "record_word", arguments: '{"word":"catervas"}' } }] } }] });
  return reply(200, { choices: [] });
};
const endpoints = { chatUrl: "https://fixture.test/chat", refreshUrl: "https://fixture.test/refresh", model: "m" };

describe("subscription adapters", () => {
  it("a supported account completes a tool call", async () => {
    const found = await runCapabilityChecks(subscriptionAdapter(fixture, endpoints, { permitted: true }), { workspaceId: "w", sourceId: "chatgpt", secret: "live" });
    expect(found.results.authentication.status).toBe("passed");
    expect(found.results.toolUse.status).toBe("passed");
  });

  it("renews where allowed and says so where not", async () => {
    const renewing = await subscriptionAdapter(fixture, endpoints, { permitted: true }).renew("refresh-ok");
    expect(renewing.status).toBe("passed");
    expect((await subscriptionAdapter(fixture, endpoints, { permitted: true }).renew("revoked")).status).toBe("failed");
    expect((await subscriptionAdapter(fixture, { ...endpoints, refreshUrl: null }, { permitted: true }).renew("x")).status).toBe("unsupported");
  });

  it("an expired or revoked sign-in fails and is not swapped for anything else", async () => {
    const found = await runCapabilityChecks(subscriptionAdapter(fixture, endpoints, { permitted: true }), { workspaceId: "w", sourceId: "chatgpt", secret: "dead" });
    expect(found.results.authentication.status).toBe("failed");
    expect(found.usable).toBe(false);
  });

  it("a prohibited subscription sends nothing at all", async () => {
    sent.length = 0;
    const found = await runCapabilityChecks(subscriptionAdapter(fixture, endpoints, { permitted: false }), { workspaceId: "w", sourceId: "claude", secret: "live" });
    expect(found.results.authentication.status).toBe("unsupported");
    expect(found.usable).toBe(false);
    expect(sent).toEqual([]);
  });

  it("mayUseSubscription refuses revoked, expired, prohibited, other-account and other-workspace use", () => {
    const state: SubscriptionState = { workspaceId: "w", accountId: "a", expiresAt: 100, revoked: false, permitted: true };
    const ask = (change: Partial<SubscriptionState>, request = { workspaceId: "w", accountId: "a", now: 50 }) => mayUseSubscription({ ...state, ...change }, request);
    expect(ask({})).toEqual({ ok: true });
    expect(ask({ revoked: true })).toMatchObject({ reason: "revoked" });
    expect(ask({ permitted: false })).toMatchObject({ reason: "prohibited" });
    expect(ask({}, { workspaceId: "w", accountId: "a", now: 100 })).toMatchObject({ reason: "expired" });
    expect(ask({}, { workspaceId: "w", accountId: "b", now: 50 })).toMatchObject({ reason: "other-account" });
    expect(ask({}, { workspaceId: "x", accountId: "a", now: 50 })).toMatchObject({ reason: "other-workspace" });
  });
});
