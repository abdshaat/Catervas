import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChatGptConnectorsView, ChatGptItem } from "@catervas/core";
import type { AgentView } from "@catervas/daemon";
import { placeAt } from "../src/address";
import { AGENT_TAB_LABELS, agentTabsFor } from "../src/agentTabs";
import { ChatGptConnectors } from "../src/ChatGptConnectors";
import { accountWords, byName, chatgptPage, chatgptPopularLeft, itemWords } from "../src/chatgptConnectorsLogic";
import { CHATGPT_POPULAR } from "../src/chatgptPopular";
import { claudeLogo } from "../src/claudeLogo";
import { store } from "../src/store";

/** The tab ChatGPT Connectors of an agent on Codex (owner, 22 December 2026). */
const agent = { id: "ag_1", name: "Rosa", group: { id: "grp_1", name: "Shop" }, connectors: [], chatgptConnectors: true, state: "running" } as unknown as AgentView;
const base: ChatGptConnectorsView = { account: null, items: [], checkedAt: null, checking: false, problem: null, justAdded: [], otherKey: false, limitedUntil: null };
const account = { sourceId: "msrc_1", name: "ChatGPT ada@example.com" };
const item = (name: string, more: Partial<ChatGptItem> = {}): ChatGptItem => ({ id: name.toLowerCase(), name, about: null, connector: true, skills: [], on: false, builtIn: false, page: null, usedBy: null, ...more });
const draw = (view: Partial<ChatGptConnectorsView>, more: object = {}) => {
  vi.spyOn(store, "snapshot").mockReturnValue({ ...store.snapshot(), chatgptConnectors: { ag_1: { ...base, ...view } }, ...more });
  return renderToStaticMarkup(createElement(ChatGptConnectors, { agent }));
};
afterEach(() => vi.restoreAllMocks());

describe("the tab", () => {
  it("sits beside Connectors, only for an agent whose program can use a ChatGPT account, and has an address", () => {
    expect(agentTabsFor({ group: {}, chatgptConnectors: true }).slice(0, 4)).toEqual(["chat", "connectors", "chatgpt-connectors", "skills"]);
    expect(agentTabsFor({ group: {} })).not.toContain("chatgpt-connectors");
    expect(AGENT_TAB_LABELS["chatgpt-connectors"]).toBe("ChatGPT Connectors");
    expect(JSON.stringify(placeAt("/agents/ag_1/chatgpt-connectors"))).toContain("chatgpt-connectors");
  });

  it("shows one button before the sign-in, and OpenAI's page while it waits", () => {
    const html = draw({});
    for (const words of ["Connect Rosa to your ChatGPT account", "Sign in with ChatGPT"]) expect(html).toContain(words);
    expect(html).not.toContain('role="switch"');
    const waits = draw({}, { modelCenters: { ag_1: { signingIn: { kind: "chatgpt", page: "https://auth.openai.com/oauth/authorize?x=1" } } } });
    expect(waits).toContain('href="https://auth.openai.com/oauth/authorize?x=1"');
    expect(waits).toContain("Cancel");
  });

  it("gives each thing one switch, puts ChatGPT's own tools apart, and says what the account lost", () => {
    const html = draw({
      account,
      checkedAt: 1,
      items: [item("Gmail", { on: true, about: "Read email" }), item("Linear", { skills: ["triage", "plan"] }), item("Writer", { connector: false, skills: ["draft"] }), item("Box", { on: true, gone: true }), item("Sites", { builtIn: true })],
    });
    expect(html.match(/role="switch"/g)).toHaveLength(5);
    for (const words of [">ada@example.com<", "Read email", "Connector and 2 skills", "1 skill", "No longer in your ChatGPT account"]) expect(html).toContain(words);
    expect(html.indexOf("Comes with ChatGPT")).toBeGreaterThan(html.indexOf("Popular with ChatGPT"));
    expect(html.indexOf("Sites")).toBeGreaterThan(html.indexOf("Comes with ChatGPT"));
    // The owner does not want the Model center on this page (22 December 2026).
    expect(html).not.toContain("Model center");
  });

  it("gives no switch to a connector that another workspace has", () => {
    const html = draw({ account, checkedAt: 1, items: [item("Gmail", { usedBy: { agent: "Leo", workspace: "Client one" } })] });
    expect(html).toContain("Used by Client one");
    expect(html).not.toContain('role="switch"');
  });

  it("says that the account is read only until it was, and then that nothing was added", () => {
    expect(draw({ account, checking: true })).toContain("Reading your ChatGPT account");
    const empty = draw({ account, checkedAt: 1, checking: true, items: [item("Sites", { builtIn: true })] });
    expect(empty).toContain("You added nothing in ChatGPT yet");
    expect(empty).not.toContain("Reading your ChatGPT account");
    expect(draw({ account, problem: "Catervas could not read it" })).not.toContain("Reading your ChatGPT account");
  });

  it("says what went wrong, what a visit switched on, and what pauses at a limit", () => {
    const html = draw({ account, checkedAt: 1, problem: "Catervas could not read the ChatGPT account", justAdded: [{ id: "gmail", name: "Gmail" }], items: [item("Gmail", { on: true })], otherKey: true, limitedUntil: Date.now() + 60_000 });
    for (const words of ["could not read the ChatGPT account", "Gmail is on for Rosa.", "at its limit until", "goes on with the next plan"]) expect(html).toContain(words);
  });
});

describe("the rules of the tab", () => {
  it("offers popular connectors that the account does not have, each with a logo and its page at chatgpt.com", () => {
    expect(new Set(CHATGPT_POPULAR.map((each) => each.id)).size).toBe(CHATGPT_POPULAR.length);
    for (const each of CHATGPT_POPULAR) expect(claudeLogo(each.logo), each.name).not.toBeNull();
    const left = chatgptPopularLeft([{ id: CHATGPT_POPULAR[0]!.id, name: "Another name", connector: true }, { id: "x", name: "Slack", connector: true }, { id: "y", name: "Notion", connector: false }]).map((each) => each.name);
    expect(left).not.toContain("Gmail");
    expect(left).not.toContain("Slack");
    expect(left).toContain("Notion");
    expect(chatgptPage({ name: "monday.com", id: "connector_1" })).toBe("https://chatgpt.com/apps/monday-com/connector_1");
    expect(chatgptPage({ name: "日本", id: "a/b" })).toBe("https://chatgpt.com/apps/app/a%2Fb");
  });

  it("says in one line what a thing brings, and keeps rows in place", () => {
    const words = (more: Partial<ChatGptItem>) => itemWords(item("x", more));
    expect(words({})).toBe("Connector");
    expect(words({ skills: ["a"] })).toBe("Connector and 1 skill");
    expect(words({ connector: false, skills: ["a", "b"], about: "Plans work" })).toBe("2 skills · Plans work");
    expect(words({ connector: false, skills: null, about: "Plans work" })).toBe("Plans work");
    expect(byName([item("Zoom"), item("Box", { gone: true }), item("Asana")]).map((each) => each.name)).toEqual(["Asana", "Zoom", "Box"]);
    expect(accountWords("ChatGPT ada@example.com")).toBe("ada@example.com");
    expect(accountWords("ChatGPT plan (2)")).toBe("ChatGPT plan (2)");
  });
});
