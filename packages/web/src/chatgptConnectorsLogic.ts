import type { ChatGptConnectorsView, ChatGptPlugin } from "@catervas/core";
import type { WellKnownConnector } from "./AccountConnectors";
import { CHATGPT_POPULAR } from "./chatgptPopular";
import { connectorId } from "./claudeLogo";
import { listWords } from "./claudeConnectorsLogic";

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
export function chatgptPopularLeft(connectors: { id: string; name: string }[]): readonly WellKnownConnector[] {
  const ids = new Set(connectors.map((each) => each.id));
  const names = new Set(connectors.map((each) => connectorId(each.name)));
  return CHATGPT_POPULAR.filter((each) => !ids.has(each.id) && !names.has(connectorId(each.name)));
}

/** By name, with what the account lost at the end, so that a switch never moves a row. */
export function byName<Each extends { name: string; gone?: true }>(list: Each[]): Each[] {
  return [...list].sort((a, b) => Number(a.gone === true) - Number(b.gone === true) || a.name.localeCompare(b.name));
}

const NAMED = 3;

/** What a plugin brings, by the names of its skills: "Skills: triage, plan and 4 more". */
export function skillWords(plugin: Pick<ChatGptPlugin, "skills" | "about">): string {
  const { skills } = plugin;
  if (!skills || skills.length === 0) return plugin.about ?? "Skills";
  const more = skills.length - NAMED;
  return `${skills.length === 1 ? "Skill" : "Skills"}: ${more > 1 ? listWords([...skills.slice(0, NAMED), `${more} more`]) : listWords(skills)}`;
}

/** What the agent has on of the account, for the question before it loses them. */
export function onCount(view: Pick<ChatGptConnectorsView, "connectors" | "plugins">): number {
  return [...view.connectors, ...view.plugins].filter((each) => each.on).length;
}
