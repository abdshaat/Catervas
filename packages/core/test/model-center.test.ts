import { describe, expect, it } from "vitest";
import { isLimitRefusal, modelKindOfKey } from "../src/index.js";

describe("the kind of a pasted key", () => {
  it("tells each maker's keys apart, a Claude token before an Anthropic key", () => {
    expect(modelKindOfKey("sk-ant-oat01-abc")).toBe("claude");
    expect(modelKindOfKey("sk-ant-api03-abc")).toBe("anthropic");
    expect(modelKindOfKey("sk-ant-usr-1-abc")).toBe("anthropic");
    expect(modelKindOfKey("  sk-proj-abc ")).toBe("openai");
    expect(modelKindOfKey("AIzaSyabc")).toBe("google");
    expect(modelKindOfKey("xai-abc")).toBe("xai");
  });

  it("never takes an OpenRouter key or an unknown one for another maker's", () => {
    expect(modelKindOfKey("sk-or-v1-abc")).toBe("openrouter");
    expect(modelKindOfKey("ghp_abc")).toBeNull();
    expect(modelKindOfKey("")).toBeNull();
  });
});

describe("a refusal for a limit", () => {
  it("is told apart from a wrong key", () => {
    expect(isLimitRefusal("Rate limit reached for requests (429)")).toBe(true);
    expect(isLimitRefusal("You exceeded your current quota, please check your plan")).toBe(true);
    expect(isLimitRefusal("Your credit balance is too low to access the Anthropic API")).toBe(true);
    expect(isLimitRefusal("Claude AI usage limit reached")).toBe(true);
    expect(isLimitRefusal("Authentication required")).toBe(false);
    expect(isLimitRefusal("401 OAuth access token is invalid")).toBe(false);
  });
});
