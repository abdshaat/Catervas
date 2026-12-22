import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ClaudeConnectorsView } from "@catervas/core";
import type { AgentView } from "@catervas/daemon";
import { agentTabsFor, AGENT_TAB_LABELS } from "../src/agentTabs";
import { ClaudeConnectors } from "../src/ClaudeConnectors";
import { CLAUDE_CONNECTORS_PAGE, claudeLogo, endsSoonWords, planWords } from "../src/claudeConnectors";
import { needsModel } from "../src/connectModel";
import { placeAt } from "../src/address";
import { store } from "../src/store";

/** The tab Claude Connectors of an agent on Claude Code (owner, 22 December 2026). */
const agent = { id: "ag_1", name: "Rosa", group: { id: "grp_1", name: "Shop" }, connectors: [], claudeConnectors: true, state: "running" } as unknown as AgentView;
const base: ClaudeConnectorsView = { account: null, connectors: [], checkedAt: null, checking: false, signingIn: null, problem: null, justAdded: [], usesPlan: false, hasKey: true };
const account = { email: "ada@example.com", plan: "max", endsAt: null };
const draw = (view: Partial<ClaudeConnectorsView> | null) => {
  vi.spyOn(store, "snapshot").mockReturnValue({ ...store.snapshot(), claudeConnectors: view ? { ag_1: { ...base, ...view } } : {} });
  return renderToStaticMarkup(createElement(ClaudeConnectors, { agent }));
};
afterEach(() => vi.restoreAllMocks());

describe("the tab", () => {
  it("sits beside Connectors, only for an agent whose program can use a Claude account", () => {
    expect(agentTabsFor({ group: null, claudeConnectors: true }).slice(0, 4)).toEqual(["chat", "connectors", "claude-connectors", "skills"]);
    expect(agentTabsFor({ group: null })).not.toContain("claude-connectors");
    expect(AGENT_TAB_LABELS["claude-connectors"]).toBe("Claude Connectors");
  });

  it("has an address of its own", () => {
    expect(JSON.stringify(placeAt("/agents/ag_1/claude-connectors"))).toContain("claude-connectors");
  });
});

describe("before the sign-in", () => {
  it("shows the three steps and one main button", () => {
    const html = draw({});
    for (const words of ["Sign in to Claude", "Choose at claude.ai", "Rosa"]) expect(html).toContain(words);
    expect(html).not.toContain('role="switch"');
  });

  it("shows the page to open and the box for a code while a sign-in waits", () => {
    const html = draw({ signingIn: { page: "https://claude.com/cai/oauth/authorize?code=true", codePage: "https://claude.ai/oauth/authorize?z-abc" } });
    expect(html).toContain('href="https://claude.com/cai/oauth/authorize?code=true"');
    expect(html).toContain('href="https://claude.ai/oauth/authorize?z-abc"');
    expect(html).toContain("paste the code");
    expect(html).toContain("Cancel");
  });

  it("says what went wrong", () => {
    expect(draw({ problem: "That code wasn't accepted." })).toContain("That code wasn&#x27;t accepted.");
  });
});

describe("after the sign-in", () => {
  const connectors = [
    { name: "Gmail", host: "gmail.example", state: "ready" as const, on: true },
    { name: "Plane", host: "plane.example", state: "sign-in" as const, on: false },
  ];

  it("names the account and gives each connected service a switch", () => {
    const html = draw({ account, connectors, usesPlan: true });
    expect(html).toContain("ada@example.com");
    expect(html).toContain("Max plan");
    expect(html).toMatch(/role="switch" aria-checked="true" aria-label="Gmail for Rosa"/);
    expect(html).not.toContain('aria-label="Plane for Rosa"');
    expect(html).toContain("Not connected at claude.ai yet");
    expect(html).toContain("Choose at claude.ai");
  });

  it("says that the agent thinks with the Claude plan while a connector is on, only when it has a key that waits", () => {
    expect(draw({ account, connectors, usesPlan: true, hasKey: true })).toContain("thinks with this Claude plan");
    expect(draw({ account, connectors, usesPlan: true, hasKey: false })).not.toContain("thinks with this Claude plan");
  });

  it("says that Catervas's levels of access do not cover these connectors", () => {
    expect(draw({ account, connectors })).toContain("levels of access");
  });

  it("names what was just switched on, and what to do with an empty account", () => {
    expect(draw({ account, connectors, justAdded: ["Gmail"] })).toContain("Gmail is on for Rosa");
    expect(draw({ account, connectors: [] })).toContain("No connectors in this Claude account yet");
  });
});

describe("the words and marks", () => {
  it("sends people to the connectors page of claude.ai", () => {
    expect(CLAUDE_CONNECTORS_PAGE).toBe("https://claude.ai/customize/connectors");
  });

  it("names the plan, and the end of a sign-in only in its last week", () => {
    expect(planWords("max")).toBe("Max plan");
    expect(planWords(null)).toBe("Claude account");
    const now = Date.parse("2027-01-10T12:00:00Z");
    expect(endsSoonWords(Date.parse("2027-01-30T12:00:00Z"), now)).toBeNull();
    expect(endsSoonWords(Date.parse("2027-01-13T12:00:00Z"), now)).toBe("This sign-in ends in 3 days.");
    expect(endsSoonWords(Date.parse("2027-01-09T12:00:00Z"), now)).toBe("This sign-in ended. Sign in again.");
  });

  it("finds a known service's mark by its name", () => {
    expect(claudeLogo("Notion")).toBe("notion");
    expect(claudeLogo("Gmail")).toBe("gmail");
  });

  it("asks for no key where the agent thinks with its own Claude sign-in", () => {
    const center = { sources: [], order: [], agent: { id: "ag_1", kinds: ["claude"], sourceId: null, claudePlan: true } };
    expect(needsModel({ id: "ag_1", jobsOnly: false, group: agent.group } as never, center as never)).toBe(false);
  });
});
