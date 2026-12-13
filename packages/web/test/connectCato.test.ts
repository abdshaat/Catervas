import { describe, expect, it } from "vitest";
import { CONNECT_CATO_WORDS, catoKeyKind, needsModel } from "../src/connectCato";

const cato = (change: Record<string, unknown> = {}) => ({ id: "agt_1", harness: { id: "goose" }, jobsOnly: false, group: { id: "grp_1", name: "Acme" }, ...change }) as never;
const center = (sourceId: string | null) => ({ sources: [], order: [], atLimit: "fallback", signingIn: null, agents: [{ id: "agt_1", name: "Acme-agent", sourceId, why: null }] }) as never;

describe("the key field of the panel Connect Cato to a model", () => {
  it("knows an Anthropic key, a Claude token and an OpenRouter key by their start", () => {
    expect(catoKeyKind("sk-ant-api03-abc")).toBe("anthropic-key");
    expect(catoKeyKind("  sk-ant-oat01-abc ")).toBe("claude-token");
    expect(catoKeyKind("sk-or-v1-abc")).toBe("openrouter");
    // Any other Anthropic key, such as the sk-ant-usr- key a person pasted on 12 December 2026, is an Anthropic key.
    expect(catoKeyKind("sk-ant-usr-abc")).toBe("anthropic-key");
  });

  it("refuses any other key, with words that name the three kinds", () => {
    for (const key of ["sk-proj-abc", "AIzaSyabc", "xai-abc", "hello", ""]) expect(catoKeyKind(key), key).toBeNull();
    for (const kind of ["Anthropic key", "Claude token", "OpenRouter key", "sk-ant-api", "sk-ant-oat", "sk-or-"]) {
      expect(CONNECT_CATO_WORDS.refused).toContain(kind);
    }
  });

  it("says where to get an Anthropic key and a Claude token", () => {
    expect(CONNECT_CATO_WORDS.anthropicWhere).toContain("platform.claude.com");
    expect(CONNECT_CATO_WORDS.claudeWhere).toContain("claude setup-token");
  });
});

describe("when the chat shows the panel", () => {
  it("shows it for a Cato agent with no model from any source", () => {
    expect(needsModel(cato(), center(null))).toBe(true);
    // A Model center that could not be read counts as empty.
    expect(needsModel(cato(), null)).toBe(true);
  });

  it("waits until the workspace's Model center is read", () => {
    expect(needsModel(cato(), undefined)).toBe(false);
  });

  // Every model access is the workspace's (owner, 13 December 2026): only the Model center closes the panel.
  it("closes only once the workspace's Model center gives the agent a key", () => {
    expect(needsModel(cato(), center("src_1"))).toBe(false);
    // A key of the agent's own from before counts for nothing: the agent view no longer carries one.
    expect(needsModel(cato({ account: { hasKey: true, saved: { id: "acc_1" }, signedIn: { id: "chatgpt" } } }), center(null))).toBe(true);
  });

  it("never shows for another program, for an agent in no workspace, or for an agent that only runs jobs", () => {
    expect(needsModel({ ...(cato() as object), harness: { id: "claude-code" } } as never, center(null))).toBe(false);
    expect(needsModel({ ...(cato() as object), group: null } as never, center(null))).toBe(false);
    expect(needsModel({ ...(cato() as object), jobsOnly: true } as never, center(null))).toBe(false);
  });
});
