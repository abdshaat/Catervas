import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { AgentView } from "@catervas/daemon";
import { expect, it, vi } from "vitest";

it("remembers the choice of sidebar across visits and avoids a write when the choice stays the same", async () => {
  const setItem = vi.fn();
  vi.stubGlobal("localStorage", { getItem: () => "hidden", setItem });
  try {
    vi.resetModules();
    const { chooseHistory } = await import("../src/conversationSidebarChoice");
    chooseHistory(false);
    expect(setItem).not.toHaveBeenCalled();
    chooseHistory(true);
    expect(setItem).toHaveBeenCalledWith("catervas.conversationSidebar", "shown");
  } finally {
    vi.unstubAllGlobals();
  }
});

it("offers search, a new thread and the option to hide the conversations of this agent", async () => {
  const { ConversationSidebar } = await import("../src/ConversationSidebar");
  const agent = { id: "a", name: "Alex", harness: { id: "fake" } } as AgentView;
  const { store } = await import("../src/store");
  const show = () => renderToStaticMarkup(createElement(ConversationSidebar, { agent, onShown: () => {} }));
  expect(show()).not.toContain('type="search"');
  Object.assign(store.snapshot(), { sessions: { a: [{ id: "s1", title: "First day", createdAt: 1 }] } });
  const sidebar = show();
  expect(sidebar).toContain("First day");
  expect(sidebar).toContain('aria-label="Conversations with Alex"');
  expect(sidebar).toContain('aria-label="New thread with Alex"');
  expect(sidebar).toContain('aria-label="Hide the conversations"');
  expect(sidebar).toContain("Search conversations");
});

it("leaves out a thread in which nobody wrote, once the person went elsewhere", async () => {
  const { ConversationSidebar } = await import("../src/ConversationSidebar");
  const agent = { id: "a", name: "Alex", harness: { id: "fake" } } as AgentView;
  const { store } = await import("../src/store");
  const empty = { id: "s2", title: null, status: null, createdAt: 2, lastActiveAt: 2, pushed: false, pullRequest: null };
  const show = (selected: string) => {
    Object.assign(store.snapshot(), { sessions: { a: [{ id: "s1", title: "First day", createdAt: 1 }, empty] }, selectedSession: { a: selected } });
    return renderToStaticMarkup(createElement(ConversationSidebar, { agent, onShown: () => {} })).split("New thread").length;
  };
  // The word also stands on the button that opens one.
  expect(show("s2")).toBeGreaterThan(show("s1"));
});
