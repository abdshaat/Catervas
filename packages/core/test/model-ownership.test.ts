import { describe, expect, it } from "vitest";
import { ownModelCredentialIn } from "../src/index.js";

describe("an agent has no model credentials of its own", () => {
  it("finds a credential or endpoint wherever the request hides it", () => {
    expect(ownModelCredentialIn({ harnessAccountId: "acct" })).toBe("harnessAccountId");
    expect(ownModelCredentialIn({ settings: { ANTHROPIC_API_KEY: "sk-ant-x" } })).toBe("ANTHROPIC_API_KEY");
    expect(ownModelCredentialIn({ settings: { env: { CLAUDE_CODE_OAUTH_TOKEN: "t" } } })).toBe("CLAUDE_CODE_OAUTH_TOKEN");
    expect(ownModelCredentialIn({ settings: { OPENAI_BASE_URL: "https://elsewhere.test" } })).toBe("OPENAI_BASE_URL");
  });
  it("leaves ordinary requests alone, and an empty or null credential field", () => {
    expect(ownModelCredentialIn({ name: "x", settings: { theme: "dark", model: "m" }, approvals: "ask" })).toBeNull();
    expect(ownModelCredentialIn({ harnessAccountId: null, settings: { apiKey: "" } })).toBeNull();
    expect(ownModelCredentialIn(null)).toBeNull();
  });
});
