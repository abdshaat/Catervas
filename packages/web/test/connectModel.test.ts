import { describe, expect, it } from "vitest";
import type { ModelSourceKind } from "@catervas/core";
import { CONNECT_WORDS, afterFirstKey, connectableKinds, needsModel, pastedKeyKind } from "../src/connectModelLogic";

const agent = (change: Record<string, unknown> = {}) => ({ id: "agt_1", harness: { id: "claude-code" }, jobsOnly: false, group: { id: "grp_1", name: "Catervas" }, ...change }) as never;
// The agent's own Model center (owner, 20 December 2026).
const center = (sourceId: string | null, id = "agt_1", kinds: ModelSourceKind[] = ["anthropic", "claude"]) =>
  ({ sources: [], order: [], atLimit: "fallback", signingIn: null, agent: { id, name: "Catervas-agent", program: "Claude Code", kinds, sourceId, why: null } }) as never;

describe("what the panel does after it saved the agent's first key", () => {
  it("starts an agent that does not run", () => {
    expect(afterFirstKey(false, center(null))).toBe("start");
    expect(afterFirstKey(false, undefined)).toBe("start");
  });

  it("leaves a running agent alone when the agent thinks with the key already (owner, 30 December 2026)", () => {
    expect(afterFirstKey(true, center("msrc_1"))).toBeNull();
  });

  it("starts a running agent again when its program reads a key only at its start", () => {
    expect(afterFirstKey(true, center(null))).toBe("restart");
    expect(afterFirstKey(true, undefined)).toBe("restart");
  });
});

describe("the key field of the panel Connect to a model", () => {
  it("knows an Anthropic key and a Claude token by their start", () => {
    expect(pastedKeyKind("sk-ant-api03-abc")).toBe("anthropic");
    expect(pastedKeyKind("  sk-ant-oat01-abc ")).toBe("claude");
    // Any other Anthropic key, such as the sk-ant-usr- key a person pasted on 12 December 2026, is an Anthropic key.
    expect(pastedKeyKind("sk-ant-usr-abc")).toBe("anthropic");
  });

  it("refuses any other key, with words that name the two kinds", () => {
    for (const key of ["sk-proj-abc", "AIzaSyabc", "xai-abc", "sk-or-v1-abc", "hello", ""]) expect(pastedKeyKind(key), key).toBeNull();
    for (const words of ["Builder", "Anthropic key", "Claude token", "sk-ant-api", "sk-ant-oat"]) expect(CONNECT_WORDS.refused("Builder", false)).toContain(words);
    // An agent that signs in to Claude itself is not asked for a token (owner, 22 December 2026).
    expect(CONNECT_WORDS.refused("Builder", true)).toContain("sk-ant-api");
    expect(CONNECT_WORDS.refused("Builder", true)).not.toMatch(/token|sk-ant-oat/);
  });

  it("says where to get an Anthropic key and a Claude token", () => {
    expect(CONNECT_WORDS.anthropicWhere).toContain("platform.claude.com");
    expect(CONNECT_WORDS.claudeWhere).toContain("claude setup-token");
  });
});

describe("when the chat shows the panel", () => {
  it("offers Google keys for Gemini", () => {
    const gemini = center(null, "agt_1", ["google"]);
    expect(needsModel(agent({ harness: { id: "gemini" } }), gemini)).toBe(true);
    expect(connectableKinds(gemini)).toEqual(["google"]);
  });
  it("shows it for an agent with no model, with what its program can use", () => {
    expect(needsModel(agent(), center(null))).toBe(true);
    expect(connectableKinds(center(null))).toEqual(["anthropic", "claude"]);
    const codex = center(null, "agt_1", ["chatgpt"]);
    expect(needsModel(agent({ harness: { id: "codex" } }), codex)).toBe(true);
    expect(connectableKinds(codex)).toEqual(["chatgpt"]);
  });

  it("waits until the agent's own Model center is read", () => {
    expect(needsModel(agent(), undefined)).toBe(false);
    expect(needsModel(agent(), null)).toBe(false);
    expect(needsModel(agent(), center(null, "agt_other"))).toBe(false);
  });

  it("closes once the agent's own Model center gives it a key", () => {
    expect(needsModel(agent(), center("src_1"))).toBe(false);
  });

  it("stays away from an agent that finished a reply before, which then has a sign-in of another kind", () => {
    const view = center(null) as unknown as { agent: Record<string, unknown> };
    expect(needsModel(agent(), { ...view, agent: { ...view.agent, answered: true } } as never)).toBe(false);
    expect(needsModel(agent(), { ...view, agent: { ...view.agent, answered: false } } as never)).toBe(true);
  });

  it("never shows for a program with nothing to connect, a retired agent, an agent in no workspace or one that only runs jobs", () => {
    expect(needsModel(agent(), center(null, "agt_1", []))).toBe(false);
    expect(needsModel(agent({ retired: { program: "Cato", why: "Catervas no longer runs Cato." } }), center(null))).toBe(false);
    expect(needsModel(agent({ group: null }), center(null))).toBe(false);
    expect(needsModel(agent({ jobsOnly: true }), center(null))).toBe(false);
  });
});
