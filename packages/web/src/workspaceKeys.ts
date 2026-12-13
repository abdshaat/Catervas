/** What the cloud host says of a workspace's model key. The key itself is never sent back. */
export interface ModelKeyStatus {
  saved: boolean;
  /** Which kind is kept: an API key, or a Claude subscription token made with `claude setup-token`. */
  kind?: "api-key" | "subscription-token";
  /** Whether this Catervas takes a Claude subscription token in place of an API key. Only where the deployment switches it on. */
  tokensOffered?: boolean;
  savedAt?: number;
  savedBy?: string | null;
}

/** A workspace's spending this month, as the cloud host says it. Money is in US dollars. */
export interface Spending {
  month: string;
  limitUsd: number | null;
  usedUsd: number;
  calls: number;
  /** True once the limit is reached, so that model calls are refused. */
  reached: boolean;
  /** Whether the deployment has prices to count tokens in money. */
  priced: boolean;
}

/** A notice to an Owner about the workspace's spending, which the cloud host puts under Waiting on you. */
export interface SpendingNotice {
  id: string;
  groupId: string;
  kind: "spending.warning" | "spending.reached";
  /** The host's own sentence, written for the person. */
  text: string;
  at: number;
}

/** The heading of a notice under Waiting on you, naming the workspace. */
export function noticeTitle(notice: Pick<SpendingNotice, "kind">, workspace: string): string {
  return notice.kind === "spending.reached" ? `${workspace}: the monthly limit is reached` : `${workspace}: four fifths of the monthly limit is used`;
}

/** The share of the limit at which each Owner is told, as the cloud host counts it. */
export const WARNING_SHARE = 0.8;

export type SpendingLevel = "no-limit" | "fine" | "near" | "reached";

/** How the month stands against the limit: nothing set, below four fifths, from four fifths, or at the limit. */
export function levelOf(spending: Spending): SpendingLevel {
  if (spending.limitUsd === null) return "no-limit";
  if (spending.reached || spending.usedUsd >= spending.limitUsd) return "reached";
  return spending.usedUsd >= spending.limitUsd * WARNING_SHARE ? "near" : "fine";
}

/** The share of the limit used, from 0 to 1, or null where there is no limit. A limit of nothing counts as all used. */
export function shareUsed(spending: Spending): number | null {
  if (spending.limitUsd === null) return null;
  if (spending.limitUsd === 0) return 1;
  return Math.min(1, spending.usedUsd / spending.limitUsd);
}

/** Money as a person reads it: whole cents, or four decimals for an amount below a dollar that is not whole cents. */
export function dollars(value: number): string {
  const cents = Math.round(value * 100) / 100;
  const whole = Math.abs(cents - value) < 1e-9;
  const digits = whole || value >= 1 ? 2 : 4;
  return "$" + (digits === 2 ? cents : value).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "2026-11" as "November 2026". */
export function monthName(month: string): string {
  const [year, number] = month.split("-");
  const name = MONTHS[Number(number) - 1];
  return name ? `${name} ${year}` : month;
}

/** What the limit has come to, in a sentence the whole workspace can read. */
export function spendingWords(spending: Spending): string {
  const used = dollars(spending.usedUsd);
  const limit = spending.limitUsd === null ? "" : dollars(spending.limitUsd);
  switch (levelOf(spending)) {
    case "no-limit":
      return `${used} used this month. No monthly limit.`;
    case "fine":
      return `${used} of ${limit} used this month.`;
    case "near":
      return `${used} of ${limit} used this month. That is four fifths of the limit or more, so the Owners were told.`;
    case "reached":
      return `${used} of ${limit} used this month. The limit is reached, so agents in this workspace cannot use the model until an Owner raises the limit or the month ends.`;
  }
}

/** A limit typed by an Owner in dollars. Empty text takes the limit away. */
export function parseLimit(text: string): { ok: true; limitUsd: number | null } | { ok: false; problem: string } {
  const clean = text.trim().replace(/^[$]/, "").replace(/,/g, "");
  if (clean === "") return { ok: true, limitUsd: null };
  const value = Number(clean);
  if (!Number.isFinite(value) || value < 0) return { ok: false, problem: "Write the limit as a number of dollars, such as 50." };
  if (value > 1_000_000) return { ok: false, problem: "The limit can be at most 1,000,000 dollars." };
  return { ok: true, limitUsd: Math.round(value * 100) / 100 };
}

/** A model key typed or pasted by an Owner, checked the way the host checks it. */
export function checkModelKey(text: string): { ok: true; key: string } | { ok: false; problem: string } {
  const key = text.trim();
  if (key.length < 20 || key.length > 400 || /\s/.test(key)) return { ok: false, problem: "That does not look like a model key. Paste the whole key, with no spaces." };
  return { ok: true, key };
}

/** The sentence on the screen where a subscription token is saved, by the owner's brief of 2026-11-21. */
export const TOKEN_NOTE =
  "A Claude subscription token is for testing only, for a limited time. Once it is saved, every member's messages here run on the subscription of the person who made the token.";

/** What the Spending panel says where the workspace keeps a subscription token, which Catervas does not count. */
export const TOKEN_SPENDING = "Catervas does not count a Claude subscription, and the limit below does not apply to it. Anthropic applies its own limits.";

/** How the kept key is named on the screen. */
export function keptKindWords(kind: ModelKeyStatus["kind"]): string {
  return kind === "subscription-token" ? "A Claude subscription token" : "A model key";
}

/**
 * What an agent's chat says above the message box when the agent's workspace has no model key, so that a person who
 * has just made an agent learns at once why it will not answer, and what to do, instead of after a refused message.
 * Nothing is said where the host keeps no workspace keys, while the key's status is not known yet, or once a key is
 * saved. An Owner is offered the tab where the key goes; anyone else is told whom to ask.
 */
export function missingKeyNotice(
  key: ModelKeyStatus | undefined,
  agentName: string,
  workspace: string,
  owner: boolean,
  /** True for an agent that can also think with an account of its own, as Goose can with ChatGPT or OpenRouter. */
  ownAccount = false,
): { text: string; action: "add" | null; signIn?: boolean } | null {
  if (!key || key.saved) return null;
  // Goose can sign in to a ChatGPT plan or to OpenRouter by itself, so the way to that sign-in is offered first. The
  // owner found no "Sign in with ChatGPT" on staging on 6 December 2026: it sat only in Settings, under Agent program.
  if (ownAccount) {
    return owner
      ? { text: `${agentName} has no AI account to think with yet. Sign it in with your ChatGPT plan or your OpenRouter account, or add a model key for all of ${workspace} in the Model center of its Settings.`, action: "add", signIn: true }
      : { text: `${agentName} has no AI account to think with yet. Only an Owner of ${workspace} can sign it in or add a model key, so ask an Owner.`, action: null };
  }
  return owner
    ? { text: `${agentName} cannot answer yet, because ${workspace} has no model key. Add the key from your model provider's account in the Model center of the workspace's Settings, and every agent here can answer.`, action: "add" }
    : { text: `${agentName} cannot answer yet, because ${workspace} has no model key. Only an Owner of ${workspace} can add one, in the Model center of its Settings, so ask an Owner.`, action: null };
}
