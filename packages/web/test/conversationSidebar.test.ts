import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { chooseHistory, useHistoryShown } from "../src/conversationSidebarChoice";

const read = (file: string) => readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");

// The owner asked on 19 December 2026: when an agent is opened, its conversations show in a second sidebar to the
// right of the first, instead of under the agent's row.
describe("the second sidebar with the open agent's conversations", () => {
  it("shows beside the sidebar only while an agent with a chat is open, and hides with the sidebar", () => {
    const app = read("App.tsx");
    const sidebar = app.indexOf("<Sidebar\n");
    const history = app.indexOf("<ConversationSidebar");
    expect(sidebar).toBeGreaterThan(0);
    expect(history).toBeGreaterThan(sidebar);
    expect(app).toMatch(
      /\{!noRail && !railHidden && historyShown && state\.offers\.agents && state\.page === "agents" && agent && !agent\.jobsOnly && \(\s*<ConversationSidebar key=\{agent\.id\}/,
    );
    // Only on a screen 1024 px wide or wider: on a narrower one there is no room for two columns and the chat.
    expect(app).toMatch(/<ConversationSidebar [\s\S]*?className="slide-from-left hidden lg:flex"/);
  });

  it("lists the conversations as the header's menu does, with a search box, New chat and a way to hide it", () => {
    const column = read("ConversationSidebar.tsx");
    expect(column).toContain("conversationGroups(folded.shown, query, new Date(), showOlder)");
    // The rounds of a loop are folded, except in a search, which looks through all of them.
    expect(column).toContain('query.trim() === "" ? foldRounds(all)');
    expect(column).toContain('aria-label={`Conversations with ${agent.name}`}');
    expect(column).toMatch(/aria-label=\{`New thread with \$\{agent\.name\}`\}[\s\S]*?newChatWith\(agent\)/);
    expect(column).toMatch(/aria-label="Hide the conversations" onClick=\{\(\) => chooseHistory\(false\)\}/);
    expect(column).toContain("Show older ({groups.older})");
    // Each row keeps the sidebar's Delete menu and its working and waiting dots.
    expect(column).toContain("<ConversationSideRow");
  });

  it("keeps the conversations under the agent's row only on a narrower screen, and a press on the agent shows the column again", () => {
    const sidebar = read("Sidebar.tsx");
    const row = sidebar.slice(sidebar.indexOf("function AgentRow"), sidebar.indexOf("function ConversationSideRow"));
    expect(row).toContain('className="side-tree unfold lg:hidden"');
    expect(row).toMatch(/void store\.selectAgent\(agent\.id\);\s*\/\/[^\n]*\n\s*chooseHistory\(true\);/);
    // On a wide screen the open agent's row keeps the Active grey, as its conversations are not under it.
    expect(row).toContain('"side-row-on-wide"');
    expect(read("styles.css")).toMatch(/@media \(min-width: 64rem\) \{\s*\.side-row-on-wide,/);
  });

  it("remembers whether the person hid the column, and shows it by default", () => {
    // The test runs with no browser storage, which the choice survives.
    expect(typeof useHistoryShown).toBe("function");
    chooseHistory(false);
    chooseHistory(true);
    expect(read("conversationSidebarChoice.ts")).toMatch(/return localStorage\.getItem\(HISTORY_KEY\) !== "hidden";/);
  });
});
