import type { ClaudeConnectorsView } from "@catervas/core";
import { connectorId } from "./claudeLogo";
import { POPULAR_CONNECTORS, type PopularConnector } from "./claudePopular";

/*
 * The words and small rules of an agent's tab Claude Connectors (ClaudeConnectors.tsx): the connectors that a person
 * connects in their own Claude account at claude.ai, for an agent on Claude Code (owner, 22 December 2026).
 */

/** Where a person finds every connector that Claude offers. */
export const CLAUDE_DIRECTORY_PAGE = "https://claude.ai/directory";
/** Where a person sees and connects the connectors that their Claude account has. */
export const CLAUDE_CONNECTORS_PAGE = "https://claude.ai/customize/connectors";

/** The popular connectors that this account does not list yet, in Claude's own order. */
export function popularLeft(connectors: { name: string }[]): readonly PopularConnector[] {
  const have = new Set(connectors.map((each) => connectorId(each.name)));
  return POPULAR_CONNECTORS.filter((each) => !have.has(connectorId(each.name)));
}

/** The page at claude.ai where a person connects one: its own page when Catervas knows it. */
export function connectPage(name: string): string {
  const popular = POPULAR_CONNECTORS.find((each) => connectorId(each.name) === connectorId(name));
  return popular ? `${CLAUDE_DIRECTORY_PAGE}/${popular.id}` : CLAUDE_CONNECTORS_PAGE;
}

/** The services of which one Claude account holds several (Anthropic, 16 December 2026). */
const SEVERAL = new Set(["gmail", "google-calendar", "google-drive"]);

type Connection = ClaudeConnectorsView["connectors"][number];

/** One service of the account, with every account of it that Claude holds. */
export interface Service {
  name: string;
  accounts: Connection[];
}

/**
 * The connections by their service, so that a second Google account shows inside Gmail and not as a connector of its
 * own (owner, 22 December 2026). Services that can be switched come first, each part by name, so that a switch never
 * moves a row. In a service, the accounts that this workspace can use come before those of others.
 */
export function servicesOf(connectors: Connection[]): Service[] {
  const services = new Map<string, Service>();
  for (const each of connectors) {
    const service = services.get(each.service) ?? { name: each.service, accounts: [] };
    service.accounts.push(each);
    services.set(each.service, service);
  }
  const ready = ({ accounts }: Service) => accounts.some((each) => each.state === "ready");
  for (const { accounts } of services.values()) {
    accounts.sort((a, b) => Number(a.usedBy !== null) - Number(b.usedBy !== null) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  }
  return [...services.values()].sort((a, b) => Number(ready(b)) - Number(ready(a)) || a.name.localeCompare(b.name));
}

/** Who has a connection, as the person knows it. */
export function usedByWords(usedBy: { agent: string; workspace: string | null }): string {
  return `Used by ${usedBy.workspace ?? usedBy.agent}`;
}

/**
 * How this workspace gets an account of its own, where others have every account of a service: a second account in Claude, a
 * connector of Catervas's own, or neither. Null where nothing is to be said, as when a second one is there already.
 */
export function ownAccountWay({ name, accounts }: Service, catalog: { title: string }[]): "claude" | "catervas" | "none" | null {
  const free = accounts.some((each) => each.usedBy === null && each.state !== "problem");
  if (free || accounts.every((each) => each.usedBy === null)) return null;
  const service = connectorId(name);
  if (SEVERAL.has(service)) return "claude";
  return catalog.some((each) => connectorId(each.title) === service) ? "catervas" : "none";
}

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

/** "Gmail and Notion", "Gmail, Notion and Slack". */
export function listWords(names: string[]): string {
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}
