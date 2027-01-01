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
  readsNewSkills: true,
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
  // The kinds of an agent's Model center, each with a variable of its own.
  modelKinds: {
    anthropic: {
      env: "FAKE_ANTHROPIC_KEY",
      proxy: { hostEnv: "FAKE_ANTHROPIC_HOST", upstream: "https://api.anthropic.example", auth: "x-api-key", keyStart: "sk-ant-api03-" },
    },
    openai: { env: "FAKE_OPENAI_KEY", proxy: { hostEnv: "FAKE_OPENAI_HOST", upstream: "https://api.openai.example/v1", auth: "bearer", keyStart: "sk-" } },
    google: { env: "FAKE_GOOGLE_KEY", proxy: { hostEnv: "FAKE_GOOGLE_HOST", upstream: "https://google.example", auth: "x-goog-api-key", keyStart: "AIza" } },
    xai: { env: "FAKE_XAI_KEY" },
    openrouter: { env: "FAKE_OPENROUTER_KEY" },
    claude: { env: "FAKE_LONG_SIGN_IN", proxy: { hostEnv: "FAKE_CLAUDE_HOST", upstream: "https://api.anthropic.example", auth: "bearer", keyStart: "sk-ant-oat01-" } },
  },
  // As its "effort" option offers them; "high" only with the large model, as Claude Code's levels follow its model.
  effort: [
    { value: "low", label: "Low" },
    { value: "medium", label: "Medium" },
    { value: "high", label: "High" },
  ],
  askMode: { option: "mode", value: "ask", neverAsks: ["auto"], order: ["plan", "ask", "auto"] },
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
