import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");

describe("a new chat with any agent from the sidebar", () => {
  // The owner found on 18 December 2026 that a new conversation could begin only from the agent's own page: the
  // sidebar's one New chat button reaches only the agent on screen, or the workspace's first agent.
  // Since 19 December 2026 every conversation is a thread, so the buttons say "New thread"; the code keeps its names.
  it("gives every agent row its own New thread button beside its menu", () => {
    const sidebar = read("Sidebar.tsx");
    const row = sidebar.slice(sidebar.indexOf("function AgentRow"), sidebar.indexOf("function ConversationSideRow"));
    expect(row).toMatch(/aria-label=\{`New thread with \$\{agent\.name\}`\}[\s\S]*?newChatWith\(agent\)[\s\S]*?<AgentMenuButton agent=\{agent\} \/>/);
    // An agent that only runs jobs has no chat, so it gets no button.
    expect(row).toMatch(/\{!agent\.jobsOnly && \(\s*<button/);
  });

  it("offers New thread in the agent's menu, which also opens on right-click and on Home", () => {
    const menu = read("Menu.tsx");
    const items = menu.slice(menu.indexOf("function AgentMenuItems"), menu.indexOf("export function useContextMenu"));
    expect(items).toMatch(/!agent\.jobsOnly && agent\.retired === undefined && \([\s\S]*?newChatWith\(agent\)[\s\S]*?New thread/);
  });

  it("uses one way to open the new chat everywhere, which starts a stopped agent first (owner, 19 December 2026)", () => {
    const menu = read("Menu.tsx");
    expect(menu).toMatch(/export function newChatWith\(agent: AgentView\): void \{\s*void store\.newChat\(agent\.id\);/);
    const store = read("store.ts");
    const newChat = store.slice(store.indexOf("async newChat("), store.indexOf("async promptFromHome("));
    expect(newChat).toMatch(/if \(!agent \|\| agent\.jobsOnly \|\| agent\.retired !== undefined\) return;/);
    const sidebar = read("Sidebar.tsx");
    expect(sidebar).toMatch(/aria-label=\{`New thread with \$\{chatAgent\.name\}`\}[\s\S]*?newChatWith\(chatAgent\)/);
  });

  it("opens a thread from the line above the chat in the same way, so a double click makes one thread there too", () => {
    const bar = read("Conversations.tsx");
    expect(bar).toMatch(/aria-label="New conversation"[\s\S]*?newChatWith\(agent\)/);
    expect(bar).not.toContain("store.newSession(");
  });
});
