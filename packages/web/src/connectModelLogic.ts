import type { ModelCenterView, ModelSourceKind } from "@catervas/core";
import type { AgentView } from "@catervas/daemon";

/**
 * The panel "Connect <agent> to a model": the first thing the chat of a new agent shows while the agent has no model to
 * think with. Catervas provides no model, so a person brings an account of their own: an Anthropic API key or a Claude
 * token for Claude Code, a ChatGPT plan for Codex. It goes in the agent's own Model center (owner, 20 December 2026).
 */

/** The two kinds of key the panel's one field takes, from the start of the key. */
export type PastedKeyKind = Extract<ModelSourceKind, "anthropic" | "claude">;

/**
 * The kind of a pasted key, or null when it is neither. A Claude token is told apart first, because it also starts
 * with "sk-ant-". Any other "sk-ant-" key is an Anthropic key.
 */
export function pastedKeyKind(key: string): PastedKeyKind | null {
  const k = key.trim();
  if (k.startsWith("sk-ant-oat")) return "claude";
  if (k.startsWith("sk-ant-")) return "anthropic";
  return null;
}

/** The words of the panel, kept together so that the tests can read them. */
export const CONNECT_WORDS = {
  title: (agent: string) => `Connect ${agent} to a model`,
  lead: (agent: string) => `Catervas includes no AI model. ${agent} thinks with your own account, and you pay its maker.`,
  signInChatGpt: "Sign in with ChatGPT",
  chatgpt: "Use your ChatGPT plan. Your browser opens, and you approve on OpenAI's page.",
  claude: "Use your Claude plan. You sign in on Anthropic's page.",
  /** The field beside the button Sign in to Claude, and the one of an agent in a container, which cannot sign in. */
  apiKeyLabel: "Or paste an Anthropic API key",
  keyLabel: "Paste a Claude token or an Anthropic key",
  /** Where the account goes. */
  shared: (agent: string) => `It goes in ${agent}'s own Model center, in the workspace's Settings. Other agents do not get it.`,
  claudeWhere: "A Claude token starts with sk-ant-oat. With a Claude plan, the command claude setup-token prints one.",
  anthropicWhere: "An Anthropic key starts with sk-ant-api. Make one at platform.claude.com, under API keys.",
  /** Said when a pasted key is neither kind. */
  refused: (agent: string, signsIn: boolean) =>
    `${agent} cannot use this key. Paste ${signsIn ? "" : "a Claude token (sk-ant-oat…) or "}an Anthropic key (sk-ant-api…).`,
  starting: (agent: string) => `${agent} starts again with your key.`,
  /** Closes the panel for a person whose agent has a sign-in that Catervas does not see, such as one made in its terminal. */
  otherWay: "I signed in another way",
  /** Under the Home box, for an agent with no model: the message would fail, so the person is sent to the panel. */
  home: (agent: string) => `Connect ${agent} to a model before its first message.`,
};

/**
 * Whether an agent's chat shows the panel: an agent of a workspace whose own Model center gives it no model (owner,
 * 20 December 2026). An agent in no workspace has no Model center, a program that cannot use the Model center has
 * nothing to connect there, and an agent whose program left Catervas cannot start. An agent that finished a reply before
 * had a model, so its message box stays: a key that ran out is said in the chat instead. Until the Model center is read
 * (`center` undefined), nothing is said, so that the panel never shows for a moment before a source there closes it.
 */
export function needsModel(
  agent: Pick<AgentView, "id" | "jobsOnly" | "group" | "retired">,
  center: ModelCenterView | null | undefined,
): boolean {
  if (agent.retired !== undefined || agent.jobsOnly || agent.group === null) return false;
  if (!center || center.agent.id !== agent.id) return false;
  return connectableKinds(center).length > 0 && center.agent.sourceId === null && center.agent.answered !== true;
}

/** The kinds of access the panel can connect for this agent, by what its program takes. */
export function connectableKinds(center: ModelCenterView | null | undefined): ModelSourceKind[] {
  return (center?.agent.kinds ?? []).filter((kind) => kind === "anthropic" || kind === "claude" || kind === "chatgpt" || kind === "google");
}
