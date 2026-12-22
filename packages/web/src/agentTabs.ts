/**
 * A way for any menu to ask the agent page to show one of its tabs: Chat,
 * Connectors, Skills, Terminal or Customize. The page subscribes once. On a phone the
 * tab row is hidden for lack of room, so until 2026-11-17 an agent's Skills
 * and Terminal could not be reached there at all; its menu now offers them.
 */
export type AgentTab = "chat" | "connectors" | "claude-connectors" | "chatgpt-connectors" | "skills" | "loops" | "terminal" | "customize" | "jobs";

export const AGENT_TAB_LABELS: Record<AgentTab, string> = {
  chat: "Chat",
  connectors: "Connectors",
  "claude-connectors": "Claude Connectors",
  "chatgpt-connectors": "ChatGPT Connectors",
  skills: "Skills",
  loops: "Loops",
  terminal: "Terminal",
  customize: "Customize",
  jobs: "Schedule",
};

/**
 * The tabs an agent's page shows. Only an agent in no workspace has a Jobs
 * tab: a workspace's jobs are on the workspace's own Schedule tab. Loops sit beside
 * Skills, where a host offers them (idea 7 on the page "Product Ideas"). Claude Connectors sits beside Connectors, for
 * an agent whose program can use the person's own Claude account, and ChatGPT Connectors for one that can use their
 * ChatGPT account (owner, 22 December 2026).
 */
export function agentTabsFor(agent: { group: unknown; claudeConnectors?: boolean | undefined; chatgptConnectors?: boolean | undefined }, offers: { loops?: boolean } = {}): AgentTab[] {
  // Customize sits beside Terminal: everything about the agent, from its instruction files to its permissions.
  const tabs: AgentTab[] = ["chat", "connectors", ...(agent.claudeConnectors ? (["claude-connectors"] as const) : []), ...(agent.chatgptConnectors ? (["chatgpt-connectors"] as const) : []), "skills", ...(offers.loops ? (["loops"] as const) : []), "terminal", "customize"];
  return agent.group ? tabs : [...tabs, "jobs"];
}

const listeners = new Set<(tab: AgentTab) => void>();

export function onAgentTabWanted(listener: (tab: AgentTab) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function wantAgentTab(tab: AgentTab): void {
  for (const listener of listeners) listener(tab);
}
