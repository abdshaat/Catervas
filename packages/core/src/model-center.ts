import type { ModelCapability } from "./model-provider.js";
/**
 * The Model center of a workspace (owner, 12 December 2026): the keys and subscriptions its agents think with, any
 * number of each kind, and the order in which agents use them. The first in the order is the main one; every one
 * after it is a fallback, used when those before it reach their limit, unless the workspace says to stop instead.
 *
 * Catervas provides no model: each key and subscription is the person's own, paid to its maker.
 */

/** The kinds of model access the Model center keeps. */
export const MODEL_SOURCE_KINDS = ["anthropic", "openai", "google", "xai", "openrouter", "claude", "chatgpt"] as const;
export type ModelSourceKind = (typeof MODEL_SOURCE_KINDS)[number];

/** An API key, typed or pasted, as opposed to a subscription. */
export const MODEL_KEY_KINDS = ["anthropic", "openai", "google", "xai", "openrouter"] as const satisfies readonly ModelSourceKind[];

/** How each kind is named and recognised. `starts` are the starts its keys have; a key with another start is refused. */
export const MODEL_SOURCE_INFO: Record<
  ModelSourceKind,
  { name: string; maker: string; subscription: boolean; starts: readonly string[]; where: string }
> = {
  anthropic: { name: "Anthropic", maker: "Anthropic", subscription: false, starts: ["sk-ant-"], where: "platform.claude.com" },
  openai: { name: "OpenAI", maker: "OpenAI", subscription: false, starts: ["sk-"], where: "platform.openai.com" },
  google: { name: "Google", maker: "Google", subscription: false, starts: ["AIza"], where: "aistudio.google.com" },
  xai: { name: "xAI", maker: "xAI", subscription: false, starts: ["xai-"], where: "console.x.ai" },
  openrouter: { name: "OpenRouter", maker: "OpenRouter", subscription: false, starts: ["sk-or-"], where: "openrouter.ai/keys" },
  claude: { name: "Claude subscription", maker: "Anthropic", subscription: true, starts: ["sk-ant-oat"], where: "claude setup-token" },
  chatgpt: { name: "ChatGPT plan", maker: "OpenAI", subscription: true, starts: [], where: "chatgpt.com" },
};

/**
 * The kind a pasted key belongs to, from its start, or null when it is not a key the Model center takes. A Claude
 * subscription token is told apart from an Anthropic API key first, and an OpenRouter key (sk-or-) or an Anthropic
 * key is never taken for an OpenAI key. Nothing unknown falls through to another service. OpenRouter joined the
 * kinds on 12 December 2026, when the owner moved every model access to the workspace.
 */
export function modelKindOfKey(key: string): Exclude<ModelSourceKind, "chatgpt"> | null {
  const k = key.trim();
  if (k.startsWith("sk-ant-oat")) return "claude";
  if (k.startsWith("sk-ant-")) return "anthropic";
  if (k.startsWith("sk-or-")) return "openrouter";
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
  /** What the last connection test showed: signed in, called a tool, renewal, isolation. Left out until it has run. */
  capability?: ModelCapability;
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
  /**
   * A ChatGPT sign-in under way for this Model center, with the page to open once the harness gave it. In Catervas
   * Cloud the sign-in uses a device code: the person opens the page and types the code there.
   */
  signingIn: { page: string | null; code?: string; expiresAt?: number } | null;
  /**
   * The kinds this Catervas takes, in place of all of them. Left out on a person's computer, which takes every kind.
   * The cloud takes Anthropic keys, Claude tokens where its deployment allows them, and ChatGPT plans.
   */
  kinds?: ModelSourceKind[];
  /**
   * In the cloud, a ChatGPT plan joins the Model center from an agent of the workspace that a person signed in to
   * ChatGPT: these are the agents whose plan can be shared. Left out on a person's computer.
   */
  chatgptAgents?: { id: string; name: string; person: string }[];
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

/** The parts of a Model center that decide which source is used, without the secrets. */
export interface ModelCenterOrder {
  sources: ModelSource[];
  order: string[];
}

/**
 * The source an agent uses: the first in the order whose kind it takes and that is not resting at its limit, after
 * the one given in `after` when there is one, and leaving out the ids in `skip`. Null when there is none. Both a
 * person's computer and the cloud pick this way, so that the dashboard and the agent agree.
 */
export function pickModelSource(
  center: ModelCenterOrder,
  kinds: ReadonlySet<ModelSourceKind>,
  now: number,
  options: { after?: string; skip?: ReadonlySet<string>; prefer?: string } = {},
): ModelSource | null {
  // The source the agent's person chose in the chat comes first while it is ready. At its limit the order decides.
  if (options.prefer !== undefined && options.after === undefined && !options.skip?.has(options.prefer) && center.order.includes(options.prefer)) {
    const chosen = center.sources.find((each) => each.id === options.prefer);
    if (chosen && kinds.has(chosen.kind) && (chosen.limitedUntil === null || chosen.limitedUntil <= now)) return chosen;
  }
  let order = center.order;
  if (options.after !== undefined) {
    const at = order.indexOf(options.after);
    order = at === -1 ? order : order.slice(at + 1);
  }
  for (const id of order) {
    if (options.skip?.has(id)) continue;
    const source = center.sources.find((each) => each.id === id);
    if (!source || !kinds.has(source.kind)) continue;
    if (source.limitedUntil !== null && source.limitedUntil > now) continue;
    return source;
  }
  return null;
}

/**
 * The agent setting that keeps the model a person chose in the chat's model list: a Model center source and one of
 * its models (owner, 12 December 2026: one Cato runs every model of the Model center).
 */
export const MODEL_PICK_SETTING = "catervas.model";

/** The value of one entry of the chat's model list: a source and a model, which has no space in its name. */
export function modelPickValue(sourceId: string, model: string): string {
  return `${sourceId} ${model}`;
}

/** The source and the model of a value of the chat's model list, or null when it is not one. */
export function readModelPick(value: unknown): { sourceId: string; model: string } | null {
  if (typeof value !== "string") return null;
  const at = value.indexOf(" ");
  if (at <= 0 || at === value.length - 1) return null;
  return { sourceId: value.slice(0, at), model: value.slice(at + 1) };
}

/** The chat's model list for an agent that thinks with the Model center: every model of every source it can use. */
export interface ModelPicks {
  /** The entry in use now, or chosen for the next start. Empty when there is none. */
  value: string;
  choices: { value: string; name: string; description: string | null }[];
}

/** The order of use as a person set it, checked: every id a saved source, each at most once. The problem, or null. */
export function modelOrderProblem(center: ModelCenterOrder, order: readonly string[]): string | null {
  if (new Set(order).size !== order.length) return "A key appears twice in the order.";
  for (const id of order) if (!center.sources.some((each) => each.id === id)) return "That key or subscription is not in this workspace's Model center.";
  return null;
}

/** The name a new source gets when the person gives none: its kind, numbered when the name is taken. */
export function modelSourceLabel(center: ModelCenterOrder, kind: ModelSourceKind, given?: string): string {
  const label = (given ?? "").trim().slice(0, 60);
  if (label !== "") return label;
  const info = MODEL_SOURCE_INFO[kind];
  const base = info.subscription ? info.name : `${info.name} key`;
  let name = base;
  for (let n = 2; center.sources.some((each) => each.label === name); n++) name = `${base} (${n})`;
  return name;
}
