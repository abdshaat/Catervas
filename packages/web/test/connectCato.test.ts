import { describe, expect, it } from "vitest";
import { CLOUD_CATO_KEY_WORDS, CONNECT_CATO_WORDS, catoKeyKind, cloudCatoKeyProblem, needsModel } from "../src/connectCato";

const account = { methods: [], signingIn: null, signedIn: null, acceptsKey: true, hasKey: false, keyHelp: null, saved: null };
const cato = (change: Record<string, unknown> = {}) => ({ id: "agt_1", harness: { id: "goose" }, jobsOnly: false, account: { ...account, ...change } }) as never;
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

  it("closes once the agent has a key, a saved account, a ChatGPT sign-in or a key from the Model center", () => {
    expect(needsModel(cato({ hasKey: true }), center(null))).toBe(false);
    expect(needsModel(cato({ saved: { id: "acc_1", label: "OpenRouter …abcd", harnessId: "goose" } }), center(null))).toBe(false);
    expect(needsModel(cato({ signedIn: { id: "chatgpt", name: "ChatGPT" } }), center(null))).toBe(false);
    expect(needsModel(cato(), center("src_1"))).toBe(false);
  });

  it("never shows for another program, in the cloud, or for an agent that only runs jobs", () => {
    expect(needsModel({ ...(cato() as object), harness: { id: "claude-code" } } as never, center(null))).toBe(false);
    expect(needsModel({ ...(cato() as object), modelAccount: { uses: "workspace-key" } } as never, center(null))).toBe(false);
    expect(needsModel({ ...(cato() as object), jobsOnly: true } as never, center(null))).toBe(false);
  });
});

describe("the cloud's model panel for Cato (Cato build 4)", () => {
  const token = "sk-ant-oat01-made-up";
  const key = "sk-ant-api03-made-up";

  it("offers the Claude token only where the deployment takes pasted tokens", () => {
    expect(CLOUD_CATO_KEY_WORDS.label(true)).toBe("Or paste an Anthropic key or a Claude token");
    expect(CLOUD_CATO_KEY_WORDS.label(false)).toBe("Or paste an Anthropic key");
    expect(CLOUD_CATO_KEY_WORDS.label(false)).not.toContain("Claude token");
  });

  it("refuses a Claude token where pasted tokens are off, in words that say so, and takes it where they are on", () => {
    expect(cloudCatoKeyProblem(token, false)).toBe(CLOUD_CATO_KEY_WORDS.tokensOff);
    expect(CLOUD_CATO_KEY_WORDS.tokensOff).toContain("does not take a Claude token");
    expect(cloudCatoKeyProblem(token, true)).toBeNull();
  });

  it("takes an Anthropic key either way, and sends an OpenRouter key or anything else elsewhere", () => {
    expect(cloudCatoKeyProblem(` ${key} `, false)).toBeNull();
    expect(cloudCatoKeyProblem(key, true)).toBeNull();
    expect(cloudCatoKeyProblem("sk-or-v1-made-up", true)).toBe(CLOUD_CATO_KEY_WORDS.openrouter);
    expect(cloudCatoKeyProblem("sk-ant-admin01-made-up", true)).toBe(CLOUD_CATO_KEY_WORDS.refused(true));
    expect(cloudCatoKeyProblem("hello", false)).toBe(CLOUD_CATO_KEY_WORDS.refused(false));
  });
});
