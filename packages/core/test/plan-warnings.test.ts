import { describe, expect, it } from "vitest";
import { PLAN_WARNINGS, twicePlanned, type ModelSource, type ModelSourceKind } from "../src/index.js";

const source = (id: string, kind: ModelSourceKind): ModelSource => ({ id, kind, label: id, end: null, addedAt: 0, limitedUntil: null, lastProblem: null });
const center = (kinds: ModelSourceKind[], order = kinds.map((_, at) => `s${at}`)) => ({ sources: kinds.map((kind, at) => source(`s${at}`, kind)), order });

describe("the warnings before something that can cost a person their account", () => {
  it("say what the maker can do and what to do instead", () => {
    const { claudeToken, claudeTokenOnly, secondPlan, otherPeople } = PLAN_WARNINGS;
    for (const warning of [claudeToken, claudeTokenOnly, secondPlan.claude, secondPlan.chatgpt, otherPeople]) {
      expect(warning.text).toContain("can limit or close your account");
    }
    expect(claudeToken.text).toContain("Anthropic");
    expect(claudeToken.text).toContain("Sign in to Claude");
    expect(claudeToken.text).toContain("API key");
    expect(claudeTokenOnly.text).toContain("API key");
    expect(claudeTokenOnly.text).not.toContain("Sign in to Claude");
    expect(secondPlan.chatgpt.text).toContain("OpenAI");
    expect(secondPlan.claude.text).toContain("choose Stop");
    expect(secondPlan.chatgpt.text).toContain("choose Stop");
    expect(otherPeople.text).toContain("API key");
  });
});

describe("a move from one subscription to another at a limit", () => {
  it("is found when the order holds two of one maker", () => {
    expect(twicePlanned(center(["chatgpt", "chatgpt"]))).toEqual(["chatgpt"]);
    expect(twicePlanned(center(["claude", "anthropic", "claude"]))).toEqual(["claude"]);
  });

  it("is not one subscription, with or without API keys after it", () => {
    expect(twicePlanned(center(["claude", "anthropic", "anthropic"]))).toEqual([]);
    expect(twicePlanned(center(["chatgpt"]))).toEqual([]);
    expect(twicePlanned(center([]))).toEqual([]);
  });

  it("does not count a subscription that is saved but out of the order", () => {
    expect(twicePlanned(center(["chatgpt", "chatgpt"], ["s0"]))).toEqual([]);
  });
});
