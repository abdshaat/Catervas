import { manifestAdapter, type HarnessManifestInput } from "./manifest.js";
import type { HarnessAdapter } from "./types.js";
import { CHATGPT_PLAN_ADDED_MODELS, CHATGPT_PLAN_MODEL } from "./acp.js";
import { PR_SIGNATURE } from "@catervas/core";

/**
 * The harnesses Catervas knows out of the box. Each entry moves the harness's
 * config and state into the agent's own profile through the variable the
 * harness itself documents for that purpose.
 */
/** Claude Code's effort levels, as its settings file and its "effort" option name them. */
const CLAUDE_EFFORT = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
  { value: "xhigh", label: "Extra high" },
];

/** The Goose release Catervas installs and was tried with (default-agent trial, 5 December 2026). */
const GOOSE_RELEASE = "https://github.com/aaif-goose/goose/releases/download/v1.62.0";

/**
 * Claude Code and its ACP helper, at the versions Catervas checked, for Cato on a Claude token: Goose's `claude-acp`
 * service runs the helper `claude-agent-acp`, which runs Claude Code.
 * Claude Code 2.x keeps its program in an optional package for each kind of computer and puts it in place with
 * `install.cjs`. The helper is installed without the copy of Claude Code it would bring, and is pointed at this one.
 */
// Claude Code 2.1.354 (21 December 2026) is the first that knows Claude Opus 5.6 and Claude Sonnet 5.6: its "opus",
// "sonnet" and "default" go to them, where 2.1.329 sent Claude Opus 5.5 and Claude Sonnet 5.5.
const CLAUDE_CODE_FOR_CATO = { package: "@anthropic-ai/claude-code", version: "2.1.354", optional: true, setup: "install.cjs", env: "CLAUDE_CODE_EXECUTABLE" };
// Cato's helper stays at the version that was tried under Goose. Claude Code's own agents use a newer one, below.
const CLAUDE_ACP_FOR_CATO = { package: "@agentclientprotocol/claude-agent-acp", version: "0.102.0" };

/** The instruction files Cato reads from its settings folder, in this order (Context center spec, "Shared names"). */
export const GOOSE_CONTEXT_FILE_NAMES = [".goosehints", "AGENTS.md", "CATERVAS.md", "PROJECT.md", "MEMORY.md", "CODEMAP.md"] as const;

const MANIFESTS: HarnessManifestInput[] = [
  // Goose is the default agent program (owner, 5 December 2026), so it comes first: the first program in this list
  // is the one a new person is offered. Catervas installs its ACP-only build, one program of about 11 MB.
  {
    id: "goose",
    // Cato is Catervas's agent, built on the original Goose (Cato build, 12 December 2026). The id stays "goose", so
    // that every Goose agent of before becomes a Cato agent with no move of data.
    displayName: "Cato",
    description: "Catervas's own agent, built on Goose.",
    // Its agents call themselves Cato and get the skill catervas-guide.
    cato: true,
    binaries: ["goose-acp"],
    install: {
      docs: "https://goose-docs.ai/docs/getting-started/installation",
      // Each archive holds the one program goose-acp. Release 1.62.0 publishes no full goose program.
      download: {
        binary: "goose-acp",
        assets: {
          "linux-x64": { url: `${GOOSE_RELEASE}/goose-acp-x86_64-unknown-linux-gnu.tar.gz`, sha256: "c894594b7ed90d1b24961bc1194fbfab0154d284258cd56624d8b73e04b5446f" },
          "linux-arm64": { url: `${GOOSE_RELEASE}/goose-acp-aarch64-unknown-linux-gnu.tar.gz`, sha256: "d5d056dc69773299b4d027483c55b2df3061e2f05873bfcaaa224924ea9fa3f7" },
          "darwin-arm64": { url: `${GOOSE_RELEASE}/goose-acp-aarch64-apple-darwin.tar.gz`, sha256: "ee00c535375358fd7539d30d239677b175f59319e940f22dd1920bee6e7e4b21" },
          "darwin-x64": { url: `${GOOSE_RELEASE}/goose-acp-x86_64-apple-darwin.tar.gz`, sha256: "219d278ab9fa89c3f9f78ba73394db82a093d50f3fe4f9b0d8520ff4357beb02" },
        },
      },
    },
    // goose-acp speaks ACP on its input and output when started with no arguments.
    launch: { kind: "binary", args: [] },
    env: {
      // Every file Goose keeps (settings, sessions, secrets) goes under the agent's own folder.
      GOOSE_PATH_ROOT: "{{profile}}/.goose",
      // Without this Goose keeps keys in the computer's keyring, which every program on the computer shares.
      GOOSE_DISABLE_KEYRING: "1",
      // Goose sends no usage data unless someone turns it on in its settings; this keeps it off whatever they say.
      GOOSE_TELEMETRY_OFF: "1",
      // The instruction files Goose reads from its settings folder before every call to the model. PROJECT.md,
      // MEMORY.md and CODEMAP.md are the workspace's context, which Catervas writes before each conversation
      // (daemon context/delivery.ts).
      CONTEXT_FILE_NAMES: JSON.stringify(GOOSE_CONTEXT_FILE_NAMES),
    },
    directories: ["{{profile}}/.goose/config"],
    skillsDir: "{{profile}}/.agents/skills",
    // Goose acts without asking in its default mode, "auto". "approve" asks before every tool call.
    askMode: { option: "mode", value: "approve", neverAsks: ["auto"] },
    // The sign-ins offered for now are a ChatGPT plan and OpenRouter (owner, 5 December 2026). An OpenRouter key,
    // from its sign-in or pasted, goes in as Goose's OpenRouter key, with OpenRouter chosen as the service.
    // The service follows the sign-in, so Goose's own choice of service (91 of them) is not shown.
    hideOptions: ["provider"],
    keyEnv: "OPENROUTER_API_KEY",
    // An Anthropic key and a Claude token go to Goose's own services for them (Cato build, 12 December 2026). The
    // token goes through `claude-acp`, which runs Claude Code under Goose, so Catervas installs Claude Code and its
    // helper for that agent at its start. Claude Code keeps its own files in the agent's folder.
    // The first kind whose prefix fits wins. Any other key that starts with "sk-ant-", such as "sk-ant-api…" or the
    // "sk-ant-usr…" key that a person pasted on 12 December 2026, is an Anthropic key: it never goes to OpenRouter.
    keyEnvFor: [
      {
        prefix: "sk-ant-oat",
        env: "CLAUDE_CODE_OAUTH_TOKEN",
        extraEnv: { GOOSE_PROVIDER: "claude-acp", GOOSE_MODEL: "default", CLAUDE_CONFIG_DIR: "{{profile}}/.claude" },
        helpers: [CLAUDE_CODE_FOR_CATO, CLAUDE_ACP_FOR_CATO],
      },
      {
        prefix: "sk-ant-",
        env: "ANTHROPIC_API_KEY",
        extraEnv: { GOOSE_PROVIDER: "anthropic", GOOSE_MODEL: "claude-sonnet-5-5" },
      },
    ],
    // The workspace's Model center (owner, 12 December 2026): each kind goes to Goose's own service for it, with a
    // model that Goose 1.62.0 knows. A model chosen in the chat is still given to each conversation as it opens. The
    // variable names are Goose's own (openai.rs, google.rs, xai.rs); the ChatGPT plan is Goose's sign-in file below.
    // Each kind lists the models a person can choose in the chat (owner, 12 December 2026: one Cato runs every
    // model of the Model center). The first is the one Goose starts on, and the same as GOOSE_MODEL beside it. The
    // names are Goose 1.62.0's own for each service; a Claude subscription runs through Claude Code, which takes
    // its own short names.
    modelKinds: {
      anthropic: {
        env: "ANTHROPIC_API_KEY",
        extraEnv: { GOOSE_PROVIDER: "anthropic", GOOSE_MODEL: "claude-sonnet-5-5" },
        proxy: { hostEnv: "ANTHROPIC_HOST", upstream: "https://api.anthropic.com", auth: "x-api-key", keyStart: "sk-ant-api03-" },
        models: [
          { value: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" },
          // Claude Opus 5.6 and Claude Sonnet 5.6 came out on 21 December 2026. Goose 1.62.0 does not list them but
          // sends their names to Anthropic as they are. The 5.5 models stay, because each thread keeps its model.
          { value: "claude-sonnet-5-6", name: "Claude Sonnet 5.6" },
          { value: "claude-opus-5-6", name: "Claude Opus 5.6" },
          { value: "claude-opus-5-5", name: "Claude Opus 5.5" },
          { value: "claude-haiku-5-5", name: "Claude Haiku 5.5" },
        ],
      },
      openai: {
        env: "OPENAI_API_KEY",
        extraEnv: { GOOSE_PROVIDER: "openai", GOOSE_MODEL: "gpt-6.1-sol" },
        proxy: { hostEnv: "OPENAI_HOST", upstream: "https://api.openai.com", auth: "bearer", keyStart: "sk-" },
        models: [
          { value: "gpt-6.1-sol", name: "GPT-6.1 Sol" },
          { value: "gpt-6.2-sol", name: "GPT-6.2 Sol" },
          { value: "gpt-6-luna", name: "GPT-6 Luna" },
        ],
      },
      google: {
        env: "GOOGLE_API_KEY",
        extraEnv: { GOOSE_PROVIDER: "google", GOOSE_MODEL: "gemini-2.5-flash" },
        proxy: { hostEnv: "GOOGLE_HOST", upstream: "https://generativelanguage.googleapis.com", auth: "x-goog-api-key", keyStart: "AIza" },
        models: [
          { value: "gemini-2.5-flash", name: "Gemini 2.5 Flash" },
          { value: "gemini-2.5-pro", name: "Gemini 2.5 Pro" },
          { value: "gemini-3.1-pro-preview", name: "Gemini 3.1 Pro (preview)" },
          { value: "gemini-3-flash-preview", name: "Gemini 3 Flash (preview)" },
        ],
      },
      xai: {
        env: "XAI_API_KEY",
        extraEnv: { GOOSE_PROVIDER: "xai", GOOSE_MODEL: "grok-4-fast" },
        // Goose adds /chat/completions to xAI's address, which therefore ends in /v1.
        proxy: { hostEnv: "XAI_HOST", upstream: "https://api.x.ai/v1", auth: "bearer", keyStart: "xai-" },
        models: [{ value: "grok-4-fast", name: "Grok 4 Fast" }],
      },
      openrouter: {
        env: "OPENROUTER_API_KEY",
        extraEnv: { GOOSE_PROVIDER: "openrouter", GOOSE_MODEL: "anthropic/claude-sonnet-5.5" },
        proxy: { hostEnv: "OPENROUTER_HOST", upstream: "https://openrouter.ai", auth: "bearer", keyStart: "sk-or-v1-" },
        models: [
          { value: "anthropic/claude-sonnet-5.5", name: "Claude Sonnet 5.5" },
          { value: "anthropic/claude-sonnet-5.6", name: "Claude Sonnet 5.6" },
          { value: "anthropic/claude-opus-5.6", name: "Claude Opus 5.6" },
          { value: "anthropic/claude-opus-5.5", name: "Claude Opus 5.5" },
          { value: "google/gemini-3.5-flash", name: "Gemini 3.5 Flash" },
        ],
      },
      claude: {
        env: "CLAUDE_CODE_OAUTH_TOKEN",
        extraEnv: { GOOSE_PROVIDER: "claude-acp", GOOSE_MODEL: "default", CLAUDE_CONFIG_DIR: "{{profile}}/.claude" },
        helpers: [CLAUDE_CODE_FOR_CATO, CLAUDE_ACP_FOR_CATO],
        // Claude Code takes an Anthropic API key before the subscription token, so none is at hand beside it.
        notWith: ["anthropic"],
        // Claude Code sends the subscription token as a bearer token to ANTHROPIC_BASE_URL.
        proxy: { hostEnv: "ANTHROPIC_BASE_URL", upstream: "https://api.anthropic.com", auth: "bearer", keyStart: "sk-ant-oat01-" },
        models: [
          { value: "default", name: "Claude (its own choice)" },
          { value: "opus", name: "Claude Opus" },
          { value: "sonnet", name: "Claude Sonnet" },
          { value: "haiku", name: "Claude Haiku" },
        ],
      },
      chatgpt: {
        signIn: "chatgpt",
        models: [{ value: CHATGPT_PLAN_MODEL, name: "GPT-6.2 Sol" }, ...CHATGPT_PLAN_ADDED_MODELS.filter((each) => each.value !== CHATGPT_PLAN_MODEL).map((each) => ({ value: each.value, name: each.name }))],
      },
    },
    modelEnv: "GOOSE_MODEL",
    // Goose keeps the service and the model in each conversation, and picks a conversation up again only with that
    // service's key at hand (Goose 1.62.0: "Failed to get provider while loading ACP session"). So a conversation
    // that moved to another key or subscription is picked up on its first service and then moved to the new one.
    reopenOptions: { provider: "GOOSE_PROVIDER", model: "GOOSE_MODEL" },
    // Goose 1.62.0 waits as long as a 429's retry-after says (an hour in a test) before it reports the limit, and
    // with this variable reports it at once (0.3 seconds), so that Catervas moves to the next key without the wait.
    // It also leaves out Goose's own short retries, so it is set only when there is a next key to move to.
    fallbackEnv: { GOOSE_PROVIDER_SKIP_BACKOFF: "true" },
    // Goose 1.62.0 refuses to open a conversation without GOOSE_MODEL when the service comes from GOOSE_PROVIDER, and
    // its sign-ins save none, so each sign-in names Goose's own default model for its service. A model chosen in
    // the chat is still given to each conversation as it opens.
    keyExtraEnv: { GOOSE_PROVIDER: "openrouter", GOOSE_MODEL: "anthropic/claude-sonnet-5.5" },
    keyHelp:
      "Or paste a key: an Anthropic API key from platform.claude.com, a Claude subscription token that the command claude setup-token prints, or an OpenRouter key from openrouter.ai/keys.",
    signIns: [
      {
        id: "chatgpt",
        name: "ChatGPT",
        description: "Use your ChatGPT plan. Goose runs this sign-in itself.",
        via: "harness",
        // Goose's own request for a service's sign-in (goose-acp 1.62.0). It opens the ChatGPT page through the
        // BROWSER program and waits for the browser to come back to port 1455 on the agent's computer.
        request: { method: "_goose/unstable/providers/config/authenticate", params: { providerId: "chatgpt_codex" } },
        pageOrigin: "https://auth.openai.com",
        signedInFile: "{{profile}}/.goose/config/chatgpt_codex/tokens.json",
        env: { GOOSE_PROVIDER: "chatgpt_codex", GOOSE_MODEL: CHATGPT_PLAN_MODEL },
        port: 1455,
      },
      {
        id: "openrouter",
        name: "OpenRouter",
        description: "Use an OpenRouter account, which reaches models of many makers.",
        via: "openrouter",
      },
    ],
    files: [
      {
        path: "{{profile}}/.goose/config/AGENTS.md",
        label: "Instructions",
        description: "What this agent is told at the start of every conversation.",
      },
      {
        path: "{{profile}}/.goose/config/config.yaml",
        label: "Settings",
        description: "Goose's own settings file for this agent.",
        format: "yaml",
      },
    ],
    docker: {
      install: [
        'case "$(uname -m)" in x86_64) t=x86_64-unknown-linux-gnu ;; aarch64|arm64) t=aarch64-unknown-linux-gnu ;; *) echo "Goose has no build for this machine" >&2; exit 1 ;; esac && curl -fsSL "' +
          GOOSE_RELEASE +
          '/goose-acp-$t.tar.gz" | tar -xz -C /usr/local/bin goose-acp',
      ],
      bin: "/usr/local/bin/goose-acp",
    },
  },
  {
    id: "claude-code",
    displayName: "Claude Code",
    binaries: ["claude"],
    install: { command: "npm install -g @anthropic-ai/claude-code", docs: "https://docs.anthropic.com/en/docs/claude-code/setup" },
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
    keyEnv: "ANTHROPIC_API_KEY",
    // What "claude setup-token" prints is a long-lived sign-in, which goes in a variable of its own.
    keyEnvFor: [{ prefix: "sk-ant-oat", env: "CLAUDE_CODE_OAUTH_TOKEN" }],
    // From a workspace's Model center, Claude Code takes an Anthropic key or a Claude subscription token.
    // Through Catervas, as Cato's: Claude Code calls ANTHROPIC_BASE_URL with the key or the subscription token.
    modelKinds: {
      anthropic: { env: "ANTHROPIC_API_KEY", proxy: { hostEnv: "ANTHROPIC_BASE_URL", upstream: "https://api.anthropic.com", auth: "x-api-key", keyStart: "sk-ant-api03-" } },
      claude: { env: "CLAUDE_CODE_OAUTH_TOKEN", proxy: { hostEnv: "ANTHROPIC_BASE_URL", upstream: "https://api.anthropic.com", auth: "bearer", keyStart: "sk-ant-oat01-" } },
    },
    keyHelp:
      "To use your Claude subscription: open this agent’s Terminal tab, type claude setup-token and press Enter, sign in on the page it opens, then copy the long code it prints and paste it here. To pay as you go instead, paste an API key from the Anthropic Console.",
    // Claude Code can decide by itself what is safe to do. In its "default" mode it asks.
    // Its modes, as claude-agent-acp 0.116.0 reports them: Manual ("default"),
    // Accept edits, Plan, Auto (Claude decides what to ask) and Bypass permissions,
    // which never asks.
    askMode: { option: "mode", value: "default", neverAsks: ["bypassPermissions"] },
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
      mcp: { file: "{{home}}/.claude.json", key: "mcpServers" },
    },
  },
  {
    id: "codex",
    displayName: "Codex",
    binaries: ["codex"],
    install: { command: "npm install -g @openai/codex", docs: "https://github.com/openai/codex" },
    launch: { kind: "bridge", package: "@agentclientprotocol/codex-acp", version: "2.6.0" },
    env: {
      CODEX_HOME: "{{profile}}/.codex",
      CODEX_PATH: "{{bin}}",
    },
    directories: ["{{profile}}/.codex"],
    skillsDir: "{{profile}}/.agents/skills",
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
    keyEnv: "CODEX_API_KEY",
    // Codex starts in a mode that only asks about actions it judges unsafe. In
    // "read-only" it needs approval before it changes a file or uses the network.
    // Its modes, as codex-acp 2.6.0 reports them: Read-only, Workspace access,
    // Auto review ("agent") and Full access, which never asks.
    askMode: { option: "mode", value: "read-only", neverAsks: ["agent-full-access"] },
    keyHelp: "Paste an API key from the OpenAI platform.",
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
    id: "hermes",
    displayName: "Hermes",
    binaries: ["hermes"],
    // The makers' own installer script, run as their documentation says.
    install: {
      command: "curl -fsSL https://hermes-agent.nousresearch.com/install.sh | bash",
      docs: "https://hermes-agent.nousresearch.com/docs/getting-started/installation",
    },
    launch: { kind: "binary", args: ["acp"] },
    env: { HERMES_HOME: "{{profile}}/.hermes" },
    directories: ["{{profile}}/.hermes"],
    skillsDir: "{{profile}}/.hermes/skills",
    files: [
      {
        path: "{{profile}}/.hermes/SOUL.md",
        label: "Instructions",
        description: "Who this agent is and how it should behave, in its own words file.",
      },
      {
        path: "{{profile}}/.hermes/config.yaml",
        label: "Settings",
        description: "Hermes's own settings file for this agent.",
        format: "yaml",
      },
    ],
    context: {
      source: "{{home}}/.hermes",
      sourceEnv: "HERMES_HOME",
      target: "{{profile}}/.hermes",
      copy: [
        { path: "SOUL.md", label: "instructions" },
        { path: "memories", label: "memory file" },
        { path: "config.yaml", label: "settings" },
        { path: "skills", label: "skill" },
      ],
    },
  },
  {
    id: "openclaw",
    displayName: "OpenClaw",
    binaries: ["openclaw"],
    install: { command: "npm install -g openclaw@latest", docs: "https://docs.openclaw.ai/install" },
    launch: { kind: "binary", args: ["acp"] },
    env: { OPENCLAW_STATE_DIR: "{{profile}}/.openclaw" },
    unsupported:
      "OpenClaw runs as a standing background service and needs its own connection, which Catervas does not have yet.",
  },
];

export const builtinAdapters: HarnessAdapter[] = MANIFESTS.map(manifestAdapter);
