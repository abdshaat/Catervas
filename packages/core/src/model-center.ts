/**
 * The Model center of a workspace (owner, 12 December 2026): the keys and subscriptions its agents think with, any
 * number of each kind, and the order in which agents use them. The first in the order is the main one; every one
 * after it is a fallback, used when those before it reach their limit, unless the workspace says to stop instead.
 *
 * Catervas provides no model: each key and subscription is the person's own, paid to its maker.
 */

/** The kinds of model access the Model center keeps. */
export const MODEL_SOURCE_KINDS = ["anthropic", "openai", "google", "xai", "claude", "chatgpt"] as const;
export type ModelSourceKind = (typeof MODEL_SOURCE_KINDS)[number];

/** An API key, typed or pasted, as opposed to a subscription. */
export const MODEL_KEY_KINDS = ["anthropic", "openai", "google", "xai"] as const satisfies readonly ModelSourceKind[];

/** How each kind is named and recognised. `starts` are the starts its keys have; a key with another start is refused. */
export const MODEL_SOURCE_INFO: Record<
  ModelSourceKind,
  { name: string; maker: string; subscription: boolean; starts: readonly string[]; where: string }
> = {
  anthropic: { name: "Anthropic", maker: "Anthropic", subscription: false, starts: ["sk-ant-"], where: "platform.claude.com" },
  openai: { name: "OpenAI", maker: "OpenAI", subscription: false, starts: ["sk-"], where: "platform.openai.com" },
  google: { name: "Google", maker: "Google", subscription: false, starts: ["AIza"], where: "aistudio.google.com" },
  xai: { name: "xAI", maker: "xAI", subscription: false, starts: ["xai-"], where: "console.x.ai" },
  claude: { name: "Claude subscription", maker: "Anthropic", subscription: true, starts: ["sk-ant-oat"], where: "claude setup-token" },
  chatgpt: { name: "ChatGPT plan", maker: "OpenAI", subscription: true, starts: [], where: "chatgpt.com" },
};

/**
 * The kind a pasted key belongs to, from its start, or null when it is not a key the Model center takes. A Claude
 * subscription token is told apart from an Anthropic API key first, and an OpenRouter key (sk-or-) or an Anthropic
 * key is never taken for an OpenAI key. Nothing unknown falls through to another service.
 */
export function modelKindOfKey(key: string): Exclude<ModelSourceKind, "chatgpt"> | null {
  const k = key.trim();
  if (k.startsWith("sk-ant-oat")) return "claude";
  if (k.startsWith("sk-ant-")) return "anthropic";
  if (k.startsWith("sk-or-")) return null;
  if (k.startsWith("xai-")) return "xai";
  if (k.startsWith("AIza")) return "google";
  if (k.startsWith("sk-")) return "openai";
  return null;
}

/** One key or subscription in a workspace's Model center. The secret itself is kept in the vault, never here. */
export interface ModelSource {
  id: string;
  kind: ModelSourceKind;
  /** A name the person gave it, or one made from the kind and the end of the key. */
  label: string;
  /** The last four characters of the key, or for a ChatGPT plan nothing. */
  end: string | null;
  addedAt: number;
  /** Until when it is taken to be at its limit, after its maker refused a reply for that reason. Null when it is not. */
  limitedUntil: number | null;
  /** The maker's own words when it last refused, shortened, for the person to read. */
  lastProblem: string | null;
}

/** What happens when the source in use reaches its limit. */
export type ModelAtLimit = "fallback" | "stop";

/** A workspace's Model center as the dashboard sees it. */
export interface ModelCenterView {
  sources: ModelSource[];
  /** The ids of the sources in the order of use. The first is the main one. A source not listed is kept but unused. */
  order: string[];
  atLimit: ModelAtLimit;
  /** For each agent of the workspace that takes its model from here: which source it uses now, or null for none. */
  agents: { id: string; name: string; sourceId: string | null; why: string | null }[];
  /** A ChatGPT sign-in under way for this Model center, with the page to open once the harness gave it. */
  signingIn: { page: string | null } | null;
}

/** How long a source counts as at its limit after a refusal, when the maker does not say. */
export const MODEL_LIMIT_PAUSE_MS = 60 * 60 * 1000;

/**
 * Whether a refusal from a model's maker means a limit was reached (rate, quota, credit or usage), as opposed to a
 * wrong key or another fault. Only a limit moves agents to the next source.
 */
export function isLimitRefusal(text: string): boolean {
  return /rate.?limit|too many requests|\b429\b|quota|usage limit|limit (reached|exceeded)|exceeded your|credit balance|insufficient.?(credit|funds|balance)|out of credits|resource.?exhausted|overloaded_error|hit your limit|try again (later|in)/i.test(
    text,
  );
}
