import { describe, expect, it } from "vitest";
import { AGENT_EXPIRY, AGENT_REFRESH, agentChatGptFile, ChatGptRenewalError, CHATGPT_CLIENT_ID, isAgentCopy, needsRenewal, parseChatGptTokens, renewChatGpt, type ChatGptTokens } from "../src/chatgpt-pass.js";

// A ChatGPT plan shared by every agent of a workspace: Catervas keeps the only real sign-in and renews it, and each
// agent gets a file that Goose never renews (owner, 12 December 2026).

const NOW = Date.parse("2026-12-12T12:00:00Z");
const tokens: ChatGptTokens = { access_token: "access-1", refresh_token: "refresh-1", id_token: null, expires_at: "2026-12-12T13:00:00Z", account_id: "acct_1" };

describe("a shared ChatGPT plan", () => {
  it("gives each agent a file with the access token, an expiry far off and a renewal token worth nothing", () => {
    const file = parseChatGptTokens(agentChatGptFile(tokens))!;
    expect(file).toEqual({ access_token: "access-1", refresh_token: AGENT_REFRESH, id_token: null, expires_at: AGENT_EXPIRY, account_id: "acct_1" });
    expect(isAgentCopy(file)).toBe(true);
    expect(isAgentCopy(tokens)).toBe(false);
    // In the cloud the file holds a stand-in in place of the access token.
    expect(parseChatGptTokens(agentChatGptFile(tokens, "stand-in"))!.access_token).toBe("stand-in");
    expect(JSON.stringify(agentChatGptFile(tokens))).not.toContain("refresh-1");
  });

  it("is renewed only when its access token expires within half an hour", () => {
    expect(needsRenewal(tokens, NOW)).toBe(false);
    expect(needsRenewal(tokens, NOW + 31 * 60_000)).toBe(true);
    expect(needsRenewal({ ...tokens, expires_at: "soon" }, NOW)).toBe(true);
    expect(parseChatGptTokens("not a file")).toBeNull();
  });

  it("is renewed with OpenAI as Goose renews it, and keeps the new renewal token", async () => {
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
