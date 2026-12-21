import { describe, expect, it } from "vitest";
import { getAdapter, manifestAdapter } from "../src/index.js";

/** Which variable a key goes in, and what is set beside it, as the daemon's start decides. */
function route(harnessId: string, key: string) {
  const adapter = getAdapter(harnessId)!;
  const kind = adapter.keyEnvFor?.find((each) => key.startsWith(each.prefix));
  return { env: kind?.env ?? adapter.keyEnv, extra: kind?.extraEnv ?? adapter.keyExtraEnv ?? {}, helpers: kind?.helpers ?? [] };
}

describe("Cato, the built-in program goose", () => {
  it("keeps the id goose and shows the name Cato, built on Goose", () => {
    const cato = getAdapter("goose")!;
    expect(cato.displayName).toBe("Cato");
    expect(cato.description).toContain("built on Goose");
  });

  it("sends every Anthropic API key to Goose's anthropic service, never to OpenRouter", () => {
    for (const key of ["sk-ant-api03-made-up", "sk-ant-usr-1-made-up", "sk-ant-admin01-made-up"]) {
      expect(route("goose", key)).toEqual({
        env: "ANTHROPIC_API_KEY",
        extra: { GOOSE_PROVIDER: "anthropic", GOOSE_MODEL: "claude-sonnet-5-5" },
        helpers: [],
      });
    }
  });

  it("sends a Claude token to claude-acp, with Claude Code and its helper at checked versions", () => {
    const { env, extra, helpers } = route("goose", "sk-ant-oat01-made-up");
    expect(env).toBe("CLAUDE_CODE_OAUTH_TOKEN");
    expect(extra).toMatchObject({ GOOSE_PROVIDER: "claude-acp", GOOSE_MODEL: "default", CLAUDE_CONFIG_DIR: "{{profile}}/.claude" });
    expect(helpers.map((each) => `${each.package}@${each.version}`)).toEqual([
      "@anthropic-ai/claude-code@2.1.354",
      "@agentclientprotocol/claude-agent-acp@0.102.0",
    ]);
    expect(helpers[0]).toMatchObject({ optional: true, setup: "install.cjs", env: "CLAUDE_CODE_EXECUTABLE" });
  });

  it("keeps an OpenRouter key, and any other, on OpenRouter as before", () => {
    for (const key of ["sk-or-v1-made-up", "something-else"]) {
      expect(route("goose", key)).toEqual({
        env: "OPENROUTER_API_KEY",
        extra: { GOOSE_PROVIDER: "openrouter", GOOSE_MODEL: "anthropic/claude-sonnet-5.5" },
        helpers: [],
      });
    }
  });

  it("takes every kind of a workspace's Model center through Goose's own service for it", () => {
    const kinds = getAdapter("goose")!.modelKinds!;
    expect(kinds.openai).toMatchObject({ env: "OPENAI_API_KEY", extraEnv: { GOOSE_PROVIDER: "openai" } });
    expect(kinds.google).toMatchObject({ env: "GOOGLE_API_KEY", extraEnv: { GOOSE_PROVIDER: "google" } });
    expect(kinds.xai).toMatchObject({ env: "XAI_API_KEY", extraEnv: { GOOSE_PROVIDER: "xai" } });
    expect(kinds.anthropic).toMatchObject({ env: "ANTHROPIC_API_KEY", extraEnv: { GOOSE_PROVIDER: "anthropic" } });
    expect(kinds.claude).toMatchObject({ env: "CLAUDE_CODE_OAUTH_TOKEN", extraEnv: { GOOSE_PROVIDER: "claude-acp" } });
    expect(kinds.chatgpt).toMatchObject({ signIn: "chatgpt" });
    // Each kind lists the models the chat offers, the first being the one Goose starts on.
    expect(kinds.chatgpt?.models?.[0]?.value).toBe("gpt-6.2-sol");
    expect(kinds.anthropic?.models?.[0]?.value).toBe("claude-sonnet-5-5");
    // Claude Opus 5.6 and Claude Sonnet 5.6 (21 December 2026) are in the chat's list, with the 5.5 models kept,
    // because each thread keeps the model chosen for it.
    expect(kinds.anthropic?.models?.map((each) => each.value)).toEqual(
      expect.arrayContaining(["claude-opus-5-6", "claude-sonnet-5-6", "claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"]),
    );
    expect(kinds.openrouter?.models?.map((each) => each.value)).toEqual(
      expect.arrayContaining(["anthropic/claude-opus-5.6", "anthropic/claude-sonnet-5.6", "anthropic/claude-opus-5.5", "anthropic/claude-sonnet-5.5"]),
    );
    expect(kinds.google?.models?.map((each) => each.value)).toContain("gemini-2.5-pro");
    // On a Claude subscription, Claude Code would read an Anthropic key first, so none is at hand.
    expect(kinds.claude?.notWith).toEqual(["anthropic"]);
    // Claude Code takes only Anthropic's two kinds.
    expect(Object.keys(getAdapter("claude-code")!.modelKinds!).sort()).toEqual(["anthropic", "claude"]);
  });

  it("keeps the ChatGPT and OpenRouter sign-ins", () => {
    expect(getAdapter("goose")!.signIns?.map((each) => each.id)).toEqual(["chatgpt", "openrouter"]);
  });
});

describe("a program file", () => {
  it("takes extraEnv and helpers on a kind of key", () => {
    const adapter = manifestAdapter({
      id: "personal",
      displayName: "Personal",
      binaries: ["personal"],
      launch: { kind: "binary", args: [] },
      keyEnv: "KEY",
      keyEnvFor: [{ prefix: "x-", env: "X_KEY", extraEnv: { SERVICE: "x" }, helpers: [{ package: "p", version: "1.0.0", env: "P" }] }],
    });
    expect(adapter.keyEnvFor).toEqual([{ prefix: "x-", env: "X_KEY", extraEnv: { SERVICE: "x" }, helpers: [{ package: "p", version: "1.0.0", env: "P" }] }]);
  });
});
