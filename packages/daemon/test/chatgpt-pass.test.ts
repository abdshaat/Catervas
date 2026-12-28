import { describe, expect, it } from "vitest";
import { ChatGptRenewalError, CHATGPT_CLIENT_ID, needsRenewal, parseChatGptTokens, renewChatGpt, type ChatGptTokens } from "../src/chatgpt-pass.js";

// Catervas keeps the only real sign-in of a ChatGPT plan and renews it (owner, 12 December 2026). The file that Codex
// gets is in codex-plan.test.ts.

const NOW = Date.parse("2026-12-12T12:00:00Z");
const tokens: ChatGptTokens = { access_token: "access-1", refresh_token: "refresh-1", id_token: null, expires_at: "2026-12-12T13:00:00Z", account_id: "acct_1" };

describe("a ChatGPT plan", () => {
  it("is renewed only when its access token expires within half an hour", () => {
    expect(needsRenewal(tokens, NOW)).toBe(false);
    expect(needsRenewal(tokens, NOW + 31 * 60_000)).toBe(true);
    expect(needsRenewal({ ...tokens, expires_at: "soon" }, NOW)).toBe(true);
    expect(parseChatGptTokens("not a file")).toBeNull();
  });

  it("is renewed with OpenAI, and keeps the new renewal token", async () => {
    const sent: { url: string; body: string }[] = [];
    const renewed = await renewChatGpt(
      tokens,
      async (url, init) => {
        sent.push({ url, body: String(init.body) });
        return Response.json({ access_token: "access-2", refresh_token: "refresh-2", expires_in: 864_000 });
      },
      NOW,
    );
    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toBe("https://auth.openai.com/oauth/token");
    expect(Object.fromEntries(new URLSearchParams(sent[0]!.body))).toEqual({ grant_type: "refresh_token", refresh_token: "refresh-1", client_id: CHATGPT_CLIENT_ID });
    expect(renewed).toEqual({ access_token: "access-2", refresh_token: "refresh-2", id_token: null, expires_at: new Date(NOW + 864_000_000).toISOString(), account_id: "acct_1" });
  });

  it("says when OpenAI refused the sign-in itself, so that only a new sign-in helps", async () => {
    const refused = renewChatGpt(tokens, async () => new Response('{"error":"refresh_token_reused"}', { status: 401 }), NOW);
    await expect(refused).rejects.toBeInstanceOf(ChatGptRenewalError);
    await expect(refused).rejects.toMatchObject({ signedOut: true });
    await expect(renewChatGpt(tokens, async () => new Response("busy", { status: 503 }), NOW)).rejects.toMatchObject({ signedOut: false });
  });
});
