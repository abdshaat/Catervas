import type { UsageByKind, UsageDays, UsageKind, UsageThread } from "@catervas/daemon";
import { ago } from "./overview";
import { modelWords } from "./subagents";
import { threadTitle } from "./threadsLogic";

/** The words and the order of Usage in Settings (owner, 24 December 2026; design "Usage in Settings"). */

/** From this size on, the page says that a long context is read again with every request. */
export const LONG_CONTEXT = 200_000;

/** A number of tokens in short: "940", "12.4 k", "455.3 M" or "14,248 M". */
export function tokenWords(tokens: number): string {
  if (tokens < 1000) return String(Math.round(tokens));
  const [size, unit] = tokens < 999_950 ? [tokens / 1000, "k"] : [tokens / 1_000_000, "M"];
  return `${size < (unit === "k" ? 100 : 1000) ? size.toFixed(1) : Math.round(size).toLocaleString("en-US")} ${unit}`;
}

/** The share of a part, such as "47%". A small part that is there is "<1%" and not "0%". */
export function percentWords(part: number, whole: number, decimals = 0): string {
  if (part <= 0 || whole <= 0) return "0%";
  const percent = (part / whole) * 100;
  const least = 10 ** -decimals;
  return percent < least ? `<${least}%` : `${percent.toFixed(decimals)}%`;
}

export function costWords(usd: number): string {
  if (usd > 0 && usd < 0.01) return "Under $0.01";
  return `About $${usd < 100 ? usd.toFixed(2) : Math.round(usd).toLocaleString("en-US")}`;
}

export const PERIODS: { days: UsageDays; label: string }[] = [
  { days: 1, label: "Today" },
  { days: 7, label: "7 days" },
  { days: 30, label: "30 days" },
  { days: 0, label: "All" },
];

export function periodWords(days: UsageDays): string {
  return days === 0 ? "all time" : days === 1 ? "today" : `last ${days} days`;
}

/** A day "2026-12-24" as "24 December 2026". */
export function dayWords(day: string, locale?: string): string {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(year!, month! - 1, date!).toLocaleDateString(locale, { day: "numeric", month: "long", year: "numeric" });
}

/** "Opus 5.5" for "claude-opus-5-5". */
export function modelName(model: string | null): string | null {
  return model === null ? null : modelWords(model).replace(/^Claude /, "");
}

type Row = "coding" | Exclude<UsageKind, "shell" | "edits">;

const ROWS: Record<Row, { name: string; about: string }> = {
  coding: { name: "Coding", about: "Shell commands and file edits" },
  subagents: { name: "Sub-agents", about: "Requests of helpers (Agent tool)" },
  reasoning: { name: "Reasoning", about: "Extended thinking tokens" },
  connectors: { name: "Connectors", about: "MCP tool calls" },
  replies: { name: "Replies", about: "Requests with no tool call" },
  read: { name: "Read and search", about: "Read, Grep, Glob, web fetch and search" },
  summaries: { name: "Summaries", about: "Compaction of a long context" },
  other: { name: "Other tools", about: "Tools of no other kind" },
};

const CODING: Partial<Record<UsageKind, { name: string; about: string }>> = {
  shell: { name: "Shell commands", about: "Bash: programs, tests and git" },
  edits: { name: "File edits", about: "Edit and Write" },
};

export interface KindRow {
  id: Row;
  name: string;
  about: string;
  tokens: number;
  parts: { name: string; about: string; tokens: number }[];
}

/** The kinds of work as the page lists them, largest first. Shell commands and file edits are the two parts of Coding. */
export function kindRows(kinds: UsageByKind): KindRow[] {
  const parts = kinds.flatMap(({ kind, tokens }) => (CODING[kind] ? [{ ...CODING[kind], tokens }] : []));
  const rows: KindRow[] = kinds.flatMap(({ kind, tokens }) => (kind === "shell" || kind === "edits" ? [] : [{ id: kind, ...ROWS[kind], tokens, parts: [] }]));
  if (parts.length > 0) rows.push({ id: "coding", ...ROWS.coding, tokens: parts.reduce((sum, each) => sum + each.tokens, 0), parts: parts.sort((a, b) => b.tokens - a.tokens) });
  return rows.sort((a, b) => b.tokens - a.tokens);
}

/** A thread's name. Use that belongs to no thread is that of deleted threads and of Claude Code in the terminal. */
export function threadName(thread: Pick<UsageThread, "sessionId" | "title">): string {
  return thread.sessionId === null ? "Deleted threads and terminal use" : threadTitle(thread);
}

/** What a thread does now, and when it was last used. */
export function stateWords(thread: UsageThread, now: number = Date.now()): string | null {
  if (thread.sessionId === null || thread.lastActiveAt === null) return null;
  if (thread.working) return "Works now";
  return `${thread.job !== null ? "Job" : thread.settled ? "Settled" : "Open"} · ${ago(thread.lastActiveAt, now)}`;
}
