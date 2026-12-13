import { describe, expect, it } from "vitest";
import { isLimitRefusal, modelKindOfKey, modelPickValue, pickModelSource, readModelPick, type ModelSource } from "../src/index.js";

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

describe("the model chosen in the chat", () => {
  const source = (id: string, kind: ModelSource["kind"], limitedUntil: number | null = null): ModelSource => ({
    id, kind, label: id, end: null, addedAt: 0, limitedUntil, lastProblem: null,
  });
  const kinds = new Set<ModelSource["kind"]>(["anthropic", "openai", "google"]);

  it("is a source and a model, read back the same way", () => {
    expect(readModelPick(modelPickValue("msrc_1", "gemini-2.5-pro"))).toEqual({ sourceId: "msrc_1", model: "gemini-2.5-pro" });
    expect(readModelPick("no-space")).toBeNull();
    expect(readModelPick(" model")).toBeNull();
    expect(readModelPick(7)).toBeNull();
  });

  it("comes first while ready, and the order decides at its limit", () => {
    const center = { sources: [source("a", "anthropic"), source("o", "openai"), source("g", "google")], order: ["a", "o", "g"] };
    expect(pickModelSource(center, kinds, 10, { prefer: "g" })?.id).toBe("g");
    const resting = { ...center, sources: [source("a", "anthropic"), source("o", "openai"), source("g", "google", 20)] };
    expect(pickModelSource(resting, kinds, 10, { prefer: "g" })?.id).toBe("a");
    // A source left out of the order, or of a kind the program cannot use, is never chosen.
    expect(pickModelSource({ ...center, order: ["a", "o"] }, kinds, 10, { prefer: "g" })?.id).toBe("a");
    expect(pickModelSource(center, new Set(["openai"]), 10, { prefer: "g" })?.id).toBe("o");
  });
});
