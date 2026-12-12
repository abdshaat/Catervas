import type { ModelCenterView } from "@catervas/core";
import type { AgentView } from "@catervas/daemon";

/**
 * The panel "Connect Cato to a model" (Cato build 3, 12 December 2026): the first thing the chat of a new Cato agent
 * shows while the agent has no model to think with. Catervas provides no model, so a person brings one of four: a
 * ChatGPT plan, an OpenRouter account, an Anthropic API key or a Claude token.
 */

/** The three kinds of key the panel's one field takes, from the start of the key. */
export type CatoKeyKind = "anthropic-key" | "claude-token" | "openrouter";

/**
 * The kind of a pasted key, or null when it is none of the three. A Claude token is told apart first, because it also
 * starts with "sk-ant-". Any other "sk-ant-" key is an Anthropic key, as Cato itself routes it (Catervas PR 221).
 */
export function catoKeyKind(key: string): CatoKeyKind | null {
  const k = key.trim();
  if (k.startsWith("sk-ant-oat")) return "claude-token";
  if (k.startsWith("sk-ant-")) return "anthropic-key";
  if (k.startsWith("sk-or-")) return "openrouter";
  return null;
}

/** The words of the panel, kept together so that the tests can read them. */
export const CONNECT_CATO_WORDS = {
  title: "Connect Cato to a model",
  lead: "Catervas includes no AI model. Cato thinks with your own account, and you pay its maker.",
  chatgpt: "Use your ChatGPT plan. You sign in on OpenAI's page.",
  openrouter: "Use an OpenRouter account. It reaches models of many makers.",
  keyLabel: "Or paste an Anthropic key or a Claude token",
  anthropicWhere: "An Anthropic key starts with sk-ant-api. Make one at platform.claude.com, under API keys.",
  claudeWhere: "A Claude token starts with sk-ant-oat. With a Claude plan, the command claude setup-token prints one.",
  /** Said when a pasted key starts with none of the three kinds. */
  refused:
    "Cato cannot use this key. Paste an Anthropic key (sk-ant-api…), a Claude token (sk-ant-oat…) or an OpenRouter key (sk-or-…).",
  /** Said while the agent starts again with a Claude token, which needs Claude Code once. */
  claudeWait: "Cato starts again with your Claude token. The first time, Catervas downloads Claude Code (about 450 MB), so this can take a few minutes.",
  starting: "Cato starts again with your key.",
  /** Under the Home box, for a Cato agent with no model: the message would fail, so the person is sent to the panel. */
  home: "Connect Cato to a model before its first message.",
  /** The way past the panel for a person who gave Cato a model another way. */
  skip: "I set a model another way. Show the message box.",
};

/**
 * Whether an agent's chat shows the panel: a Cato agent on a person's own computer that has no model from any of its
 * four sources. These are a key of its own, a saved account, a sign-in its program keeps (ChatGPT), and the
 * workspace's Model center. In the cloud the agent has `modelAccount`, and the cloud's own notice says what is missing.
 * Until the Model center is read (`center` undefined), nothing is said, so that the panel never shows for a moment
 * before a source there closes it.
 */
export function needsModel(
  agent: Pick<AgentView, "id" | "harness" | "account" | "modelAccount" | "jobsOnly">,
  center: ModelCenterView | null | undefined,
): boolean {
  if (agent.harness.id !== "goose" || agent.modelAccount !== undefined || agent.jobsOnly) return false;
  const { hasKey, saved, signedIn } = agent.account;
  if (hasKey || saved !== null || signedIn !== null) return false;
  if (center === undefined) return false;
  // A Model center that could not be read counts as empty: the person then sees the panel rather than a dead box.
  return !center?.agents.some((each) => each.id === agent.id && each.sourceId !== null);
}
