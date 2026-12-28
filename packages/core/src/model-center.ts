import type { ModelCapability } from "./model-provider.js";
/**
 * The Model center of an agent: the keys and subscriptions it thinks with, any number of each kind, and the order in
 * which it uses them (owner, 12 December 2026; each agent has its own since 20 December 2026). The first in the order
 * is the main one. Every one after it is a fallback, used when those before it reach their limit, unless the person
 * chose that the agent stops instead.
 *
 * Catervas provides no model: each key and subscription is the person's own, paid to its maker.
 */

/** The kinds of model access the Model center keeps. */
export const MODEL_SOURCE_KINDS = ["anthropic", "openai", "google", "xai", "openrouter", "claude", "chatgpt"] as const;
export type ModelSourceKind = (typeof MODEL_SOURCE_KINDS)[number];

/** How each kind is named and recognised. `starts` are the starts its keys have; a key with another start is refused. */
export const MODEL_SOURCE_INFO: Record<
  ModelSourceKind,
  { name: string; maker: string; subscription: boolean; starts: readonly string[]; where: string }
> = {
  anthropic: { name: "Anthropic", maker: "Anthropic", subscription: false, starts: ["sk-ant-"], where: "platform.claude.com" },
  openai: { name: "OpenAI", maker: "OpenAI", subscription: false, starts: ["sk-"], where: "platform.openai.com" },
  google: { name: "Google", maker: "Google", subscription: false, starts: ["AIza", "AQ."], where: "aistudio.google.com" },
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
  if (k.startsWith("AIza") || k.startsWith("AQ.")) return "google";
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
  /**
   * Set for the agent's own Claude sign-in (`claude auth login`, owner, 22 December 2026), which Claude Code keeps
   * itself: Catervas has no secret of it, and the agent starts on it with no key in its environment.
   */
  signIn?: true;
  /**
   * "unchecked": the maker could not be asked about the key. "refused": the maker refused it, at a test or in a reply.
   * Left out when nothing speaks against the key.
   */
  keyState?: "unchecked" | "refused";
  /** What the last connection test showed: signed in, called a tool, renewal, isolation. Left out until it has run. */
  capability?: ModelCapability;
}

/** What happens when the source in use reaches its limit. */
export type ModelAtLimit = "fallback" | "stop";

/** A kind as a person names one of it: "an Anthropic key", "a Claude subscription", "a ChatGPT plan". */
export function modelKindWords(kind: ModelSourceKind): string {
  const info = MODEL_SOURCE_INFO[kind];
  const words = info.subscription ? info.name : `${info.name} key`;
  return `${/^[AEIOx]/.test(words) ? "an" : "a"} ${words}`;
}

/** Several kinds as a person lists them: "an Anthropic key and a Claude subscription". */
export function modelKindsWords(kinds: readonly ModelSourceKind[]): string {
  const words = kinds.map(modelKindWords);
  return words.length <= 1 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

/** An agent's Model center as the dashboard sees it (owner, 20 December 2026: each agent has its own). */
export interface ModelCenterView {
  sources: ModelSource[];
  /** The ids of the sources in the order of use. The first is the main one. A source not listed is kept but unused. */
  order: string[];
  atLimit: ModelAtLimit;
  /** Resume work that paused at a model limit once the key is ready again. */
  continueAfterLimit: boolean;
  /**
   * The agent whose Model center this is: its program's name, the kinds of key that program can use (none for a
   * program that cannot use the Model center yet), the source it uses now or starts on next, and why when that needs
   * saying. `otherKinds` are those that only another program of this Catervas can use, `retired` marks an agent
   * whose program left Catervas, and `answered` one that finished a reply before. Such an agent had a model, possibly
   * by a sign-in of its program's own that Catervas does not see. `claudeSignIn` marks one that can sign in to
   * a Claude account itself, in place of a pasted Claude token.
   */
  agent: { id: string; name: string; program: string; kinds: ModelSourceKind[]; otherKinds?: ModelSourceKind[]; retired?: true; answered?: boolean; claudeSignIn?: true; sourceId: string | null; why: string | null };
  /** An active sign-in to a ChatGPT plan, with the page to open once it is known. */
  signingIn: ModelSignIn | null;
}

export interface ModelSignIn {
  /** Set where Catervas runs the sign-in, which it can then stop. Left out where a program with its own sign-in runs it. */
  kind?: "chatgpt";
  /** The maker's page, or null until it is known. */
  page: string | null;
  /** A code to type on that page. */
  code?: string;
}

/** How long a source counts as at its limit after a refusal, when the maker does not say. */
export const MODEL_LIMIT_PAUSE_MS = 60 * 60 * 1000;

/**
 * How long after the reset time a maker gives a source still rests. Claude refused once at 05:34 UTC after it had said
 * that the limit resets at 05:30 UTC (19 December 2026), so the time it gives is not exact to the minute.
 */
export const MODEL_LIMIT_MARGIN_MS = 5 * 60 * 1000;

/** The longest rest a maker's reset time can give: a weekly limit, and a day more. A later time is taken for a misreading. */
const LONGEST_LIMIT_MS = 8 * 24 * 60 * 60 * 1000;

/**
 * Whether a refusal from a model's maker means a limit was reached (rate, quota, credit or usage), as opposed to a
 * wrong key or another fault. Only a limit moves agents to the next source. Claude Code says its own words for a
 * subscription at its limit, such as "You've hit your 5-hour limit · resets 4pm (America/New_York)", "You've hit
 * your weekly limit" or "You've hit your monthly spend limit" (owner's fault of 19 December 2026).
 */
export function isLimitRefusal(text: string): boolean {
  return /rate.?limit|too many requests|\b429\b|quota|usage limit|limit (reached|exceeded)|exceeded your|credit balance|insufficient.?(credit|funds|balance)|out of credits|resource.?exhausted|overloaded_error|hit your (?:[\w'-]+ ){0,3}limit|try again (later|in)/i.test(
    text,
  );
}

/**
 * Whether a reply failed because the maker refused the key or token itself. `error` is what the program reported, and
 * `words` the last words of the reply: Claude Code says only "Authentication required" in the first and "Invalid API
 * key" in the second. Words in the middle of a reply do not count, because an agent can write about keys.
 */
export function isKeyRefusal(error: string, words = ""): boolean {
  return (
    /authentication required|authentication_error|invalid.{0,3}(x-)?api.?key|incorrect api key|\b401\b|API Error: 403\b/i.test(error) ||
    /^\s*(Invalid API key|Failed to authenticate|API Error: 40[13]\b)/.test(words)
  );
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

/** The date, time of day and weekday that a moment has on the clocks of a time zone. */
function wallClock(at: number, zone: string): { year: number; month: number; day: number; hour: number; minute: number; weekday: number } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", weekday: "short" })
      .formatToParts(new Date(at))
      .map((part) => [part.type, part.value]),
  );
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour) % 24,
    minute: Number(parts.minute),
    weekday: WEEKDAYS.indexOf(String(parts.weekday).slice(0, 3).toLowerCase()),
  };
}

/** The moment at which the clocks of a time zone show this date and time. */
function zonedMoment(year: number, month: number, day: number, hour: number, minute: number, zone: string): number {
  const wanted = Date.UTC(year, month - 1, day, hour, minute);
  let guess = wanted;
  // Twice, so that a change of summer time between the guess and the answer is taken into account.
  for (let i = 0; i < 2; i++) {
    const shown = wallClock(guess, zone);
    guess += wanted - Date.UTC(shown.year, shown.month - 1, shown.day, shown.hour, shown.minute);
  }
  return guess;
}

/**
 * The moment a maker's refusal says that the limit resets, or null when its words give none. Two ways of saying it
 * are read: Catervas's own "It resets at 2026-12-19 21:00 UTC." (from Claude Code's bridge, acp.ts) and Claude Code's
 * "resets 4pm (America/New_York)", with a weekday or a month and day before the time when the reset is not today. A
 * time with no zone is taken on this computer's clock, where Claude Code runs too. A time of day alone that has just
 * gone by is a reset that has come; one gone by for more than an hour is tomorrow's.
 */
export function limitResetsAt(text: string, now: number): number | null {
  const utc = /resets at (\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::\d{2})? ?UTC/i.exec(text);
  if (utc) return Date.UTC(Number(utc[1]), Number(utc[2]) - 1, Number(utc[3]), Number(utc[4]), Number(utc[5]));
  const said =
    /resets\s+(?:at\s+|on\s+)?(?:(mon|tue|wed|thu|fri|sat|sun)[a-z]*,?\s+)?(?:(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2}),?\s+(?:at\s+)?)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b(?:\s*\(([A-Za-z_]+(?:\/[A-Za-z0-9_+-]+)*)\))?/i.exec(
      text,
    );
  if (!said) return null;
  let zone = said[7] ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
  } catch {
    zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  }
  const hour12 = Number(said[4]);
  const minute = said[5] === undefined ? 0 : Number(said[5]);
  if (hour12 < 1 || hour12 > 12 || minute > 59) return null;
  const hour = (hour12 % 12) + (said[6]!.toLowerCase() === "pm" ? 12 : 0);
  const today = wallClock(now, zone);
  if (said[2] !== undefined) {
    const month = MONTHS.indexOf(said[2].toLowerCase()) + 1;
    const day = Number(said[3]);
    if (day < 1 || day > 31) return null;
    const thisYear = zonedMoment(today.year, month, day, hour, minute, zone);
    // A date more than a day gone by is next year's, as "resets Jan 2" said on 30 December.
    return thisYear < now - 24 * 60 * 60 * 1000 ? zonedMoment(today.year + 1, month, day, hour, minute, zone) : thisYear;
  }
  if (said[1] !== undefined) {
    const weekday = WEEKDAYS.indexOf(said[1].toLowerCase());
    for (let ahead = 0; ahead <= 7; ahead++) {
      const date = wallClock(now + ahead * 24 * 60 * 60 * 1000, zone);
      if (date.weekday !== weekday) continue;
      const at = zonedMoment(date.year, date.month, date.day, hour, minute, zone);
      if (at > now - 60 * 60 * 1000) return at;
    }
    return null;
  }
  const at = zonedMoment(today.year, today.month, today.day, hour, minute, zone);
  if (at > now - 60 * 60 * 1000) return at;
  const tomorrow = wallClock(now + 24 * 60 * 60 * 1000, zone);
  return zonedMoment(tomorrow.year, tomorrow.month, tomorrow.day, hour, minute, zone);
}

/**
 * Until when a source rests after a refusal for its limit: the reset time its maker gave, with a few minutes more,
 * or an hour when the maker gave none or a time that cannot be right. A reset time already gone by rests the source
 * for the few minutes only, because the maker's limit is ending.
 */
export function limitRestsUntil(text: string, now: number): number {
  const resets = limitResetsAt(text, now);
  if (resets === null || resets > now + LONGEST_LIMIT_MS) return now + MODEL_LIMIT_PAUSE_MS;
  return Math.max(resets, now) + MODEL_LIMIT_MARGIN_MS;
}

/** The parts of a Model center that decide which source is used, without the secrets. */
export interface ModelCenterOrder {
  sources: ModelSource[];
  order: string[];
}

/**
 * The source an agent uses: the first in the order whose kind it takes and that is not resting at its limit, after
 * the one given in `after` when there is one, and leaving out the ids in `skip`. Null when there is none. Both a
 * person's computer and the dashboard pick this way, so that they agree.
 *
 * With `orResting`, when every source it can take rests, the one whose rest ends first is given instead of none.
 * An agent that starts then still has its key: a rest is Catervas's guess, and the maker may take calls again before
 * it ends. Started with no key at all, Claude Code answered only "Authentication required", and the chat said that
 * the agent had no AI account (owner's fault of 19 December 2026).
 */
export function pickModelSource(
  center: ModelCenterOrder,
  kinds: ReadonlySet<ModelSourceKind>,
  now: number,
  options: { after?: string; skip?: ReadonlySet<string>; prefer?: string; orResting?: boolean } = {},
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
  let resting: ModelSource | null = null;
  for (const id of order) {
    if (options.skip?.has(id)) continue;
    const source = center.sources.find((each) => each.id === id);
    if (!source || !kinds.has(source.kind)) continue;
    if (source.limitedUntil !== null && source.limitedUntil > now) {
      if (resting === null || source.limitedUntil < resting.limitedUntil!) resting = source;
      continue;
    }
    return source;
  }
  return options.orResting ? resting : null;
}

/**
 * The agent setting that keeps the model a person chose in the chat's model list: a Model center source and one of
 * its models (owner, 12 December 2026: one agent runs every model of the Model center).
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
