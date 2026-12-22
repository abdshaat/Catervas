import type { ChatGptItem } from "@catervas/core";
import type { WellKnownConnector } from "./AccountConnectors";
import { CHATGPT_POPULAR } from "./chatgptPopular";
import { connectorId } from "./claudeLogo";

/*
 * The words and small rules of an agent's tab ChatGPT Connectors (ChatGptConnectors.tsx): the connectors and skills
 * of a person's own ChatGPT account, for an agent on Codex (owner, 22 December 2026).
 */

/** Where a person finds every plugin and connector that ChatGPT offers. */
export const CHATGPT_DIRECTORY_PAGE = "https://chatgpt.com/plugins";

/** The page at chatgpt.com where a person connects one. OpenAI's own form of it: the name, then the id. */
export function chatgptPage(each: Pick<WellKnownConnector, "name" | "id">): string {
  const name = each.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `https://chatgpt.com/apps/${name || "app"}/${encodeURIComponent(each.id)}`;
}

/** The popular connectors that this account does not have yet. */
export function chatgptPopularLeft(items: Pick<ChatGptItem, "id" | "name" | "connector">[]): readonly WellKnownConnector[] {
  const have = items.filter((each) => each.connector);
  const ids = new Set(have.map((each) => each.id));
  const names = new Set(have.map((each) => connectorId(each.name)));
  return CHATGPT_POPULAR.filter((each) => !ids.has(each.id) && !names.has(connectorId(each.name)));
}

/** By name, with what the account lost at the end, so that a switch never moves a row. */
export function byName(items: ChatGptItem[]): ChatGptItem[] {
  return [...items].sort((a, b) => Number(a.gone === true) - Number(b.gone === true) || a.name.localeCompare(b.name));
}

/** What a thing is, in one line: what it is for, after the skills that it brings: "Connector and 3 skills · Plan work". */
export function itemWords({ connector, skills, about }: Pick<ChatGptItem, "connector" | "skills" | "about">): string {
  const count = skills?.length ?? 0;
  const brings = count === 0 ? null : `${connector ? "Connector and " : ""}${count} ${count === 1 ? "skill" : "skills"}`;
  return [brings, about].filter(Boolean).join(" · ") || (connector ? "Connector" : "Skills");
}

/** "ada@example.com" for the plan "ChatGPT ada@example.com", because the logo beside it says ChatGPT already. */
export function accountWords(name: string): string {
  return name.replace(/^ChatGPT (?=\S+@)/, "");
}
