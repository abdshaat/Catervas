import { manifestAdapter, type HarnessManifestInput } from "./manifest.js";
import type { HarnessAdapter } from "./types.js";
import { PR_SIGNATURE } from "@catervas/core";

/** Claude Code's effort levels, as its settings file and its "effort" option name them. */
const CLAUDE_EFFORT = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
  { value: "xhigh", label: "Extra high" },
];

/**
 * The harnesses Catervas knows out of the box. Each entry moves the harness's
 * config and state into the agent's own profile through the variable the
 * harness itself documents for that purpose.
 */
// Claude Code comes first: the first installed program in this list is the one a new workspace's agent runs on when
// the person has no agent yet (owner, 21 December 2026).
const MANIFESTS: HarnessManifestInput[] = [
  {
    id: "claude-code",
    displayName: "Claude Code",
    binaries: ["claude"],
    signedInArgs: ["auth", "status"],
    // The way its makers recommend (code.claude.com/docs/en/setup, checked 2026-12-22). It writes into the person's own
    // folder ~/.local/bin. `npm install -g` writes into the folder of Node.js, which belongs to the system where
    // Node.js came from the steps in our own guide, so it failed there for every new customer.
    install: { command: "curl -fsSL https://claude.ai/install.sh | bash", docs: "https://code.claude.com/docs/en/setup" },
    launch: {
      kind: "bridge",
      package: "@agentclientprotocol/claude-agent-acp",
      // Since 0.108.1 a finished reply no longer ends with the error "Claude ended the turn without returning results
      // for tool calls" when Claude Code's advisor gave no answer (their issue 1604). From 0.117.0 on, a message sent
      // into the work waits for a command that still runs, where the guide says that Claude Code reads it at once.
      version: "0.116.0",
      // It hands Claude Code the connectors and settings over standard input, which Claude Code reads since 2.1.328.
      needs: { version: "2.1.328", update: "claude update" },
    },
    env: {
      CLAUDE_CONFIG_DIR: "{{profile}}/.claude",
      CLAUDE_CODE_EXECUTABLE: "{{bin}}",
    },
    skillsDir: "{{profile}}/.claude/skills",
    // "Claude Code picks up the change within the current session" (code.claude.com/docs/en/skills). It watches only a
    // folder that is there when a thread opens, and Catervas makes it at each start. Measured with 2.1.354, 2026-12-30.
    readsNewSkills: true,
    // Claude Code reads every Markdown file here at the start of a conversation, as it reads CLAUDE.md
    // (code.claude.com/docs/en/memory, "Organize rules with .claude/rules/", checked 2026-11-22).
    extraFilesDir: "{{profile}}/.claude/rules",
    effort: CLAUDE_EFFORT,
    files: [
      {
        path: "{{profile}}/.claude/CLAUDE.md",
        label: "Instructions",
        description: "What this agent is told at the start of every conversation.",
      },
      {
        // Written by packages/daemon/src/agent-profile.ts, which also names it in the settings file.
        path: "{{profile}}/.claude/agents/catervas-role.md",
        label: "Role",
        description: "Who this agent is and how it works. It takes the place of Claude Code's own instructions for programmers.",
        onlyIfThere: true,
      },
      {
        path: "{{profile}}/.claude/settings.json",
        label: "Settings",
        description: "Claude Code's own settings file for this agent.",
        format: "json",
        // Short replies by default, as the owner asked: the built-in "Concise"
        // style leads with the result and drops lead-in, narration and closing
        // recap, yet still explains in full when asked. A style the person set
        // is kept; "default" turns it off.
        // Pull requests end with Catervas's signature in place of Claude Code's
        // own "Generated with Claude Code" line, so that the agent is not told
        // two different lines. Only the pull request line is set: Claude Code
        // keeps its own text for commits (code.claude.com/docs/en/settings-reference,
        // "attribution", checked 2026-11-26). A person's own "attribution" is kept.
        defaults: { outputStyle: "Concise", attribution: { pr: PR_SIGNATURE } },
        // Each key and its type is checked against Claude Code's published settings
        // schema (json.schemastore.org/claude-code-settings.json, 2026-11-11).
        // "model" and "permissions" are left out on purpose: the model is chosen
        // per conversation and the Approvals setting decides when Catervas asks.
        form: [
          {
            key: "effortLevel",
            label: "Effort",
            hint: "How hard it thinks by default.",
            kind: "choice",
            choices: CLAUDE_EFFORT,
          },
          {
            key: "outputStyle",
            label: "Reply style",
            hint: "Concise leads with the result and leaves out narration.",
            kind: "choice",
            choices: [
              { value: "Concise", label: "Concise" },
              { value: "default", label: "Standard" },
              { value: "Explanatory", label: "Explanatory" },
              { value: "Learning", label: "Learning" },
            ],
          },
          {
            key: "alwaysThinkingEnabled",
            label: "Think before answering",
            hint: "Extended thinking in every conversation.",
            kind: "toggle",
          },
          {
            key: "fastMode",
            label: "Fast mode",
            hint: "Faster replies, at a higher cost per word.",
            kind: "toggle",
          },
          {
            key: "language",
            label: "Reply language",
            hint: "For example: english, spanish, japanese.",
            kind: "text",
          },
          {
            key: "includeGitInstructions",
            label: "Git instructions",
            hint: "Claude Code's own advice on commits and pull requests.",
            kind: "toggle",
          },
          {
            key: "env",
            label: "Environment variables",
            hint: "Names and values set in every conversation.",
            kind: "pairs",
          },
        ],
      },
    ],
    claudeAccount: true,
    // From its agent's Model center, Claude Code takes an Anthropic key or a Claude subscription token, which "claude
    // setup-token" prints and which goes in a variable of its own.
    // Through Catervas: Claude Code calls ANTHROPIC_BASE_URL with the key or the subscription token.
    modelKinds: {
      anthropic: { env: "ANTHROPIC_API_KEY", proxy: { hostEnv: "ANTHROPIC_BASE_URL", upstream: "https://api.anthropic.com", auth: "x-api-key", keyStart: "sk-ant-api03-" } },
      claude: { env: "CLAUDE_CODE_OAUTH_TOKEN", proxy: { hostEnv: "ANTHROPIC_BASE_URL", upstream: "https://api.anthropic.com", auth: "bearer", keyStart: "sk-ant-oat01-" } },
    },
    // Claude Code reads both variables from `settings.env` of each conversation that opens (bridge 0.116.0, measured on
    // 31 December 2026 with a program that was started with neither). A conversation without them uses the agent's
    // own sign-in to Claude.
    keysAtOpening: true,
    // Claude Code can decide by itself what is safe to do. In its "default" mode it asks.
    // Its modes, as claude-agent-acp 0.116.0 reports them: Manual ("default"),
    // Accept edits, Plan, Auto (Claude decides what to ask) and Bypass permissions,
    // which never asks.
    askMode: { option: "mode", value: "default", neverAsks: ["bypassPermissions"], order: ["plan", "dontAsk", "default", "acceptEdits", "auto", "bypassPermissions"] },
    // Its helper accepts a system prompt when a conversation opens or is picked up again.
    briefing: "session",
    docker: {
      install: ["npm install -g @anthropic-ai/claude-code@{{version}}"],
      bin: "/usr/local/bin/claude",
    },
    context: {
      source: "{{home}}/.claude",
      sourceEnv: "CLAUDE_CONFIG_DIR",
      target: "{{profile}}/.claude",
      copy: [
        { path: "CLAUDE.md", label: "instructions" },
        { path: "settings.json", label: "settings" },
        { path: "rules", label: "rule" },
        { path: "skills", label: "skill" },
        { path: "agents", label: "subagent" },
        { path: "commands", label: "command" },
        // Settings can name scripts kept here. Without them the settings would point at nothing.
        { path: "hooks", label: "hook script" },
      ],
    },
  },
  {
    id: "codex",
    displayName: "Codex",
    binaries: ["codex"],
    signedInArgs: ["login", "status"],
    // The way its makers recommend (github.com/openai/codex, checked 2026-12-22), into ~/.local/bin as well. Without the
    // variable it can stop and ask, for example whether to start Codex now.
    install: { command: "curl -fsSL https://chatgpt.com/codex/install.sh | CODEX_NON_INTERACTIVE=1 sh", docs: "https://github.com/openai/codex" },
    launch: { kind: "bridge", package: "@agentclientprotocol/codex-acp", version: "2.6.0" },
    env: {
      CODEX_HOME: "{{profile}}/.codex",
      CODEX_PATH: "{{bin}}",
    },
    directories: ["{{profile}}/.codex"],
    skillsDir: "{{profile}}/.agents/skills",
    // Measured with 0.177.4 on 2026-12-30: an open thread has a new skill at once, or after some 10 seconds when
    // another one came just before it.
    readsNewSkills: true,
    // Codex's own skill for making skills writes them here.
    moreSkillsDirs: ["{{profile}}/.codex/skills"],
    files: [
      {
        path: "{{profile}}/.codex/AGENTS.md",
        label: "Instructions",
        description: "What this agent is told at the start of every conversation.",
      },
      {
        path: "{{profile}}/.codex/config.toml",
        label: "Settings",
        description: "Codex's own settings file for this agent.",
        format: "toml",
      },
    ],
    modelKinds: { chatgpt: { signIn: "codex-device" } },
    chatgptAccount: { program: "CODEX_PATH" },
    // Codex starts in a mode that only asks about actions it judges unsafe. In
    // "read-only" it needs approval before it changes a file or uses the network.
    // Its modes, as codex-acp 2.6.0 reports them: Read-only, Workspace access,
    // Auto review ("agent") and Full access, which never asks.
    askMode: { option: "mode", value: "read-only", neverAsks: ["agent-full-access"], order: ["read-only", "workspace-write", "agent", "agent-full-access"] },
    docker: {
      install: ["npm install -g @openai/codex@{{version}}"],
      bin: "/usr/local/bin/codex",
    },
    context: {
      source: "{{home}}/.codex",
      sourceEnv: "CODEX_HOME",
      target: "{{profile}}/.codex",
      copy: [
        { path: "AGENTS.md", label: "instructions" },
        { path: "config.toml", label: "settings" },
        { path: "prompts", label: "prompt" },
      ],
    },
  },
  {
    id: "gemini",
    displayName: "Gemini",
    description: "Gemini models through Google’s Antigravity CLI. Add a Gemini API key in the Model center.",
    binaries: ["agy"],
    install: { command: "curl -fsSL https://antigravity.google/cli/install.sh | bash", docs: "https://antigravity.google/docs/cli/" },
    launch: { kind: "binary", args: ["acp"] },
    env: { HOME: "{{profile}}" },
    skillsDir: "{{profile}}/.gemini/antigravity-cli/skills",
    // Measured with 1.6.5 on 2026-12-30: the model is told of a new skill with the next message. The list of commands of
    // an open thread stays as it was.
    readsNewSkills: true,
    files: [
      { path: "{{profile}}/.gemini/GEMINI.md", label: "Instructions", description: "Instructions for every Gemini thread." },
      {
        // Written by packages/daemon/src/agent-profile.ts. Antigravity CLI cuts a longer file at some 24,000 bytes.
        path: "{{profile}}/.gemini/config/rules/catervas-role.md",
        label: "Role",
        description: "Who this agent is and how it works.",
        onlyIfThere: true,
      },
      {
        path: "{{profile}}/.gemini/antigravity-cli/settings.json",
        label: "Settings",
        description: "Antigravity CLI settings for this agent. Keep modelProvider set to gemini.",
        format: "json",
        defaults: { modelProvider: "gemini" },
      },
    ],
    modelKinds: {
      google: {
        env: "GEMINI_API_KEY",
        proxy: { hostEnv: "GOOGLE_GEMINI_BASE_URL", upstream: "https://generativelanguage.googleapis.com", auth: "x-goog-api-key", keyStart: "AIza" },
      },
    },
    askMode: { option: "mode", value: "default", neverAsks: [], order: ["default"] },
  },
];

export const builtinAdapters: HarnessAdapter[] = MANIFESTS.map(manifestAdapter);

/**
 * The agent programs that left Catervas (owner, 21 December 2026), by the id that agents made on them still carry,
 * each with the name people knew it by. Such an agent stays, with its conversations and files, but cannot start.
 */
export const RETIRED_PROGRAMS: Readonly<Record<string, string>> = { goose: "Cato", hermes: "Hermes", openclaw: "OpenClaw" };

/** What a person reads when they start or make an agent on a program that left Catervas. */
export function retiredProgramWords(name: string): string {
  return `Catervas no longer runs ${name}. You can still read this agent's conversations and files. To go on working, make a new agent on Claude Code or Codex.`;
}
