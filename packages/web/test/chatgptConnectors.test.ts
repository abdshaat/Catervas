import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChatGptConnectorsView } from "@catervas/core";
import type { AgentView } from "@catervas/daemon";
import { placeAt } from "../src/address";
import { AGENT_TAB_LABELS, agentTabsFor } from "../src/agentTabs";
import { ChatGptConnectors } from "../src/ChatGptConnectors";
import { byName, chatgptPage, chatgptPopularLeft, skillWords } from "../src/chatgptConnectorsLogic";
import { CHATGPT_POPULAR } from "../src/chatgptPopular";
import { claudeLogo } from "../src/claudeLogo";
import { store } from "../src/store";

/** The tab ChatGPT Connectors of an agent on Codex (owner, 22 December 2026). */
const agent = { id: "ag_1", name: "Rosa", group: { id: "grp_1", name: "Shop" }, connectors: [], chatgptConnectors: true, state: "running" } as unknown as AgentView;
const base: ChatGptConnectorsView = { plan: null, connectors: [], plugins: [], checkedAt: null, checking: false, problem: null, justAdded: [], otherKey: false, limitedUntil: null };
const plan = { sourceId: "msrc_1", name: "ChatGPT ada@example.com" };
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

  it("shows the steps and one button before the sign-in, and OpenAI's page while it waits", () => {
    const html = draw({});
    for (const words of ["Sign in with ChatGPT", "Choose at chatgpt.com", "Rosa"]) expect(html).toContain(words);
    expect(html).not.toContain('role="switch"');
    const waits = draw({}, { modelCenters: { ag_1: { signingIn: { kind: "chatgpt", page: "https://auth.openai.com/oauth/authorize?x=1" } } } });
    expect(waits).toContain('href="https://auth.openai.com/oauth/authorize?x=1"');
    expect(waits).toContain("Cancel");
  });

  it("gives each connector and each plugin with skills a switch, and says which one the account lost", () => {
    const html = draw({
      plan,
      checkedAt: 1,
      connectors: [
        { id: "a", name: "Gmail", about: null, page: null, on: true },
        { id: "b", name: "Notion", about: null, page: null, on: false },
        { id: "c", name: "Box", about: null, page: null, on: true, gone: true },
      ],
      plugins: [{ id: "w@m", name: "Writer", about: "Writes", skills: ["draft"], on: false }],
    });
    expect(html.match(/role="switch"/g)).toHaveLength(4);
    expect(html).toContain("ada@example.com");
    expect(html).toContain("On for Rosa");
    expect(html).toContain("Skill: draft");
    expect(html).toContain("No longer in this ChatGPT account");
  });

  it("says what went wrong, what a visit switched on, and what pauses at a limit", () => {
    const html = draw({ plan, checkedAt: 1, problem: "Catervas could not read the ChatGPT account", justAdded: [{ part: "connector", id: "a", name: "Gmail" }], connectors: [{ id: "a", name: "Gmail", about: null, page: null, on: true }], otherKey: true, limitedUntil: Date.now() + 60_000 });
    for (const words of ["could not read the ChatGPT account", "Gmail is on for Rosa.", "at its limit until", "thinks with this ChatGPT plan"]) expect(html).toContain(words);
  });
});

describe("the rules of the tab", () => {
  it("offers popular connectors that the account does not have, each with a logo and its page at chatgpt.com", () => {
    expect(new Set(CHATGPT_POPULAR.map((each) => each.id)).size).toBe(CHATGPT_POPULAR.length);
    for (const each of CHATGPT_POPULAR) expect(claudeLogo(each.logo), each.name).not.toBeNull();
    const left = chatgptPopularLeft([{ id: CHATGPT_POPULAR[0]!.id, name: "Another name" }, { id: "x", name: "Slack" }]).map((each) => each.name);
    expect(left).not.toContain("Gmail");
    expect(left).not.toContain("Slack");
    expect(left).toContain("Notion");
    expect(chatgptPage({ name: "monday.com", id: "connector_1" })).toBe("https://chatgpt.com/apps/monday-com/connector_1");
    expect(chatgptPage({ name: "日本", id: "a/b" })).toBe("https://chatgpt.com/apps/app/a%2Fb");
  });

  it("names a few skills of a plugin, and keeps rows in place", () => {
    expect(skillWords({ skills: ["a", "b", "c", "d", "e"], about: null })).toBe("Skills: a, b, c and 2 more");
    expect(skillWords({ skills: ["a", "b", "c", "d"], about: null })).toBe("Skills: a, b, c and d");
    expect(skillWords({ skills: null, about: "Plans work" })).toBe("Plans work");
    expect(byName([{ name: "Zoom" }, { name: "Box", gone: true as const }, { name: "Asana" }]).map((each) => each.name)).toEqual(["Asana", "Zoom", "Box"]);
  });
});
