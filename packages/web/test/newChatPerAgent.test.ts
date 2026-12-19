import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");

describe("a new chat with any agent from the sidebar", () => {
  // The owner found on 18 December 2026 that a new conversation could begin only from the agent's own page: the
  // sidebar's one New chat button reaches only the agent on screen, or the workspace's first agent.
  it("gives every agent row its own New chat button beside its menu", () => {
    const sidebar = read("Sidebar.tsx");
    const row = sidebar.slice(sidebar.indexOf("function AgentRow"), sidebar.indexOf("function ConversationSideRow"));
    expect(row).toMatch(/aria-label=\{`New chat with \$\{agent\.name\}`\}[\s\S]*?newChatWith\(agent\)[\s\S]*?<AgentMenuButton agent=\{agent\} \/>/);
    // An agent that only runs jobs has no chat, so it gets no button.
    expect(row).toMatch(/\{!agent\.jobsOnly && \(\s*<button/);
  });

  it("offers New chat in the agent's menu, which also opens on right-click and on Home", () => {
    const menu = read("Menu.tsx");
    const items = menu.slice(menu.indexOf("function AgentMenuItems"), menu.indexOf("export function useContextMenu"));
    expect(items).toMatch(/!agent\.jobsOnly && \([\s\S]*?newChatWith\(agent\)[\s\S]*?New chat/);
  });

  it("uses one way to open the new chat everywhere, which leaves a stopped agent's chat with its Start button", () => {
    const menu = read("Menu.tsx");
    expect(menu).toMatch(/export function newChatWith\(agent: AgentView\): void \{[\s\S]*?showAgentTab\("chat"\)[\s\S]*?if \(canWrite\(agent\)\) void store\.newSession\(agent\.id\)/);
    const sidebar = read("Sidebar.tsx");
    expect(sidebar).toMatch(/aria-label=\{`New chat with \$\{chatAgent\.name\}`\}[\s\S]*?newChatWith\(chatAgent\)/);
  });
});
