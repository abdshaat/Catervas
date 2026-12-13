import path from "node:path";
import { fileURLToPath } from "node:url";
import { NODE_COMMAND, type HarnessAdapter } from "./types.js";

/**
 * A scripted harness used by the tests, so that they need no model and no
 * account. It is a real separate program that speaks ACP.
 */
export const fakeAgentPath = fileURLToPath(new URL("../assets/fake-agent.mjs", import.meta.url));

export const fakeAdapter: HarnessAdapter = {
  id: "fake",
  displayName: "Fake harness (for tests)",
  protocol: "acp",
  hidden: true,
  skillsDir: (paths) => path.join(paths.home, ".fake", "skills"),
  extraFilesDir: (paths) => path.join(paths.home, ".fake", "rules"),
  files: (paths) => [
    {
      id: "instructions",
      label: "Instructions",
      description: "What this agent is told at the start of every conversation.",
      path: path.join(paths.home, ".fake", "INSTRUCTIONS.md"),
      format: "text",
    },
    {
      id: "settings",
      label: "Settings",
      description: "The test harness's own settings file.",
      path: path.join(paths.home, ".fake", "settings.json"),
      format: "json",
      form: [
        { key: "mood", label: "Mood", kind: "choice", choices: [{ value: "calm", label: "Calm" }, { value: "brisk", label: "Brisk" }] },
        { key: "loud", label: "Loud", kind: "toggle" },
        { key: "env", label: "Environment variables", kind: "pairs" },
      ],
    },
  ],
  docker: { install: () => [], bin: "node" },
  keyEnv: "FAKE_API_KEY",
  keyEnvFor: [
    { prefix: "long-", env: "FAKE_LONG_SIGN_IN" },
    // As Cato's Claude token: its own variable, its own service in place of keyExtraEnv's, and a helper program.
    {
      prefix: "routed-",
      env: "FAKE_ROUTED_KEY",
      extraEnv: { FAKE_SERVICE: "routed", FAKE_SERVICE_HOME: "{{profile}}/.routed" },
      helpers: [{ package: "@catervas/fake-helper", version: "1.0.0", env: "FAKE_HELPER" }],
    },
  ],
  // As Cato's kinds of a workspace's Model center: each its own variable and service.
  modelKinds: {
    anthropic: {
      env: "FAKE_ANTHROPIC_KEY",
      extraEnv: { FAKE_SERVICE: "anthropic" },
      proxy: { hostEnv: "FAKE_ANTHROPIC_HOST", upstream: "https://api.anthropic.example", auth: "x-api-key", keyStart: "sk-ant-api03-" },
      models: [
        { value: "fake-claude-large", name: "Fake Claude Large" },
        { value: "fake-claude-small", name: "Fake Claude Small" },
      ],
    },
    openai: { env: "FAKE_OPENAI_KEY", extraEnv: { FAKE_SERVICE: "openai" }, proxy: { hostEnv: "FAKE_OPENAI_HOST", upstream: "https://api.openai.example/v1", auth: "bearer", keyStart: "sk-" }, models: [{ value: "fake-gpt", name: "Fake GPT" }] },
    google: { env: "FAKE_GOOGLE_KEY", extraEnv: { FAKE_SERVICE: "google" }, proxy: { hostEnv: "FAKE_GOOGLE_HOST", upstream: "https://google.example", auth: "x-goog-api-key", keyStart: "AIza" }, models: [{ value: "fake-gemini", name: "Fake Gemini" }] },
    xai: { env: "FAKE_XAI_KEY", extraEnv: { FAKE_SERVICE: "xai" } },
    openrouter: { env: "FAKE_OPENROUTER_KEY", extraEnv: { FAKE_SERVICE: "openrouter" } },
    claude: { env: "FAKE_LONG_SIGN_IN", extraEnv: { FAKE_SERVICE: "claude" }, proxy: { hostEnv: "FAKE_CLAUDE_HOST", upstream: "https://api.anthropic.example", auth: "bearer", keyStart: "sk-ant-oat01-" }, notWith: ["anthropic"], models: [{ value: "fake-claude-plan", name: "Fake Claude plan" }] },
  },
  // As Goose's GOOSE_MODEL: the model chosen in the chat's model list.
  modelEnv: "FAKE_MODEL",
  // As Goose's: a conversation moved to another kind of access is picked up on its first service, then moved.
  reopenOptions: { provider: "FAKE_SERVICE" },
  hideOptions: ["provider"],
  fallbackEnv: { FAKE_SKIP_WAIT: "1" },
  // As Goose's GOOSE_PROVIDER for an OpenRouter key: set beside any key that no kind above takes.
  keyExtraEnv: { FAKE_SERVICE: "plain" },
  keyHelp: "Any text will do.",
  // As its "effort" option offers them; "high" only with the large model, as Claude Code's levels follow its model.
  effort: [
    { value: "low", label: "Low" },
    { value: "medium", label: "Medium" },
    { value: "high", label: "High" },
  ],
  askMode: { option: "mode", value: "ask", neverAsks: ["auto"] },
  // It stands in for Claude Code in Visibility's route to Claude.
  answersAsClaude: true,
  plainMeta: { claudeCode: { options: { tools: ["WebSearch", "WebFetch"], settingSources: [] } } },
  briefing: "session",
  async detect() {
    return { path: fakeAgentPath, version: "test" };
  },
  async materialize({ paths }) {
    return {
      command: NODE_COMMAND,
      args: [fakeAgentPath],
      // Where it keeps its records of conversations, as Claude Code does under its own folder.
      env: { CLAUDE_CONFIG_DIR: path.join(paths.home, ".fake") },
      cwd: paths.workspace,
      mounts: [fakeAgentPath],
    };
  },
};
