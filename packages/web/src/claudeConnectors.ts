import type { ClaudeConnectorsView } from "@catervas/core";

/*
 * The words and small rules of an agent's tab Claude Connectors (ClaudeConnectors.tsx): the connectors that a person
 * connects in their own Claude account at claude.ai, for an agent on Claude Code (owner, 22 December 2026).
 */

/** Where a person chooses the connectors of their Claude account. */
export const CLAUDE_CONNECTORS_PAGE = "https://claude.ai/customize/connectors";

const DAY_MS = 24 * 60 * 60 * 1000;

/** "Max plan" for "max", as people know it from claude.ai. */
export function planWords(plan: string | null): string {
  return plan === null ? "Claude account" : `${plan.slice(0, 1).toUpperCase()}${plan.slice(1)} plan`;
}

/** What to say about the end of a sign-in, in its last week and after it. */
export function endsSoonWords(endsAt: number | null, now: number): string | null {
  if (endsAt === null) return null;
  if (endsAt <= now) return "This sign-in ended. Sign in again.";
  const days = Math.ceil((endsAt - now) / DAY_MS);
  return days > 7 ? null : `This sign-in ends in ${days} ${days === 1 ? "day" : "days"}.`;
}

/** When a limit ends, in the reader's own time: "16:00", or with the day when it is not today. */
export function restEndWords(until: number, now: number = Date.now()): string {
  const at = new Date(until);
  const time = at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return at.toDateString() === new Date(now).toDateString() ? time : `${at.toLocaleDateString([], { weekday: "long" })} at ${time}`;
}

/** The name under which Catervas keeps a service's mark. A service without one shows its first letter. */
export function claudeLogo(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

/** The connectors that can be switched come first, each part by name, so that a switch never moves a row. */
export function inOrder(connectors: ClaudeConnectorsView["connectors"]): ClaudeConnectorsView["connectors"] {
  return [...connectors].sort((a, b) => Number(b.state === "ready") - Number(a.state === "ready") || a.name.localeCompare(b.name));
}

/** "Gmail and Notion", "Gmail, Notion and Slack". */
export function listWords(names: string[]): string {
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}
