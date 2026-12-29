import fs from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ClaudeConnectorsView } from "@catervas/core";
import type { AgentView } from "@catervas/daemon";
import { agentTabsFor, AGENT_TAB_LABELS } from "../src/agentTabs";
import { ClaudeConnectors } from "../src/ClaudeConnectors";
import { CLAUDE_DIRECTORY_PAGE, connectPage, endsSoonWords, ownAccountWay, planWords, popularLeft, usedByWords } from "../src/claudeConnectorsLogic";
import { claudeLogo, connectorId } from "../src/claudeLogo";
import { POPULAR_CONNECTORS } from "../src/claudePopular";
import { ConnectModel } from "../src/ConnectModel";
import { connectMessage } from "../src/connectService";
import { placeAt } from "../src/address";
import { store } from "../src/store";

/** The tab Claude Connectors of an agent on Claude Code (owner, 22 December 2026). */
const agent = { id: "ag_1", name: "Rosa", group: { id: "grp_1", name: "Shop" }, claudeConnectors: true, state: "running", runtime: { type: "local" } } as unknown as AgentView;
const base: ClaudeConnectorsView = { account: null, connectors: [], removed: [], checkedAt: null, checking: false, signingIn: null, problem: null, justAdded: [], nothingNew: false, otherKey: false, limitedUntil: null };
type Row = ClaudeConnectorsView["connectors"][number];
const row = (name: string, more: Partial<Row> = {}): Row => ({ id: `srv_${name}`, name, service: name, address: null, state: "ready", on: false, usedBy: null, ...more });
const account = { email: "ada@example.com", plan: "max", endsAt: null };
const draw = (view: Partial<ClaudeConnectorsView> | null) => {
  vi.spyOn(store, "snapshot").mockReturnValue({ ...store.snapshot(), claudeConnectors: view ? { ag_1: { ...base, ...view } } : {} });
  return renderToStaticMarkup(createElement(ClaudeConnectors, { agent }));
};
afterEach(() => vi.restoreAllMocks());

describe("the tab", () => {
  it("sits beside the chat, only for an agent whose program can use a Claude account", () => {
    expect(agentTabsFor({ group: null, claudeConnectors: true }).slice(0, 3)).toEqual(["chat", "claude-connectors", "skills"]);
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

  it("asks for the code at once for an agent in a container, whose program cannot take the answer of Claude's page", () => {
    const page = "https://claude.ai/oauth/authorize?z-abc";
    const html = draw({ signingIn: { page, codePage: page, byCode: true } });
    expect(html).toContain(`href="${page}"`);
    expect(html).toContain("The page then shows a code.");
    expect(html).toContain("Paste the code from Claude&#x27;s page here.");
    // Nothing there promises that the page changes by itself, or asks about another computer.
    expect(html).not.toMatch(/changes by itself|not on the computer/);
  });

  it("shows Claude's words about a code that is not whole beside the box, while the sign-in goes on", () => {
    const page = "https://claude.ai/oauth/authorize?z-abc";
    const html = draw({ signingIn: { page, codePage: page, byCode: true, codeProblem: "That doesn't look like the full code." } });
    expect(html).toMatch(/role="alert"[^>]*>[^<]*That doesn&#x27;t look like the full code\./);
    expect(html).toContain("Paste the code from Claude&#x27;s page here.");
  });

  it("says what went wrong", () => {
    expect(draw({ problem: "That code wasn't accepted." })).toContain("That code wasn&#x27;t accepted.");
  });
});

describe("after the sign-in", () => {
  const connectors = [
    row("Gmail", { on: true }),
    row("Plane", { state: "sign-in" }),
  ];

  it("names the account and gives each connected service a switch", () => {
    const html = draw({ account, connectors });
    expect(html).toContain("ada@example.com");
    expect(html).toContain("Max plan");
    expect(html).toMatch(/role="switch" aria-checked="true" aria-label="Gmail for Rosa"/);
    expect(html).not.toContain('aria-label="Plane for Rosa"');
    expect(html).toContain("Not connected at claude.ai yet");
    expect(html).toContain("Add from Claude");
  });

  it("says that the agent thinks with the Claude plan while a connector is on, only when it has a key that waits", () => {
    expect(draw({ account, connectors, otherKey: true })).toContain("thinks with this Claude plan");
    expect(draw({ account, connectors, otherKey: false })).not.toContain("thinks with this Claude plan");
    expect(draw({ account, connectors: connectors.map((each) => ({ ...each, on: false })), otherKey: true })).not.toContain("thinks with this Claude plan");
    expect(draw({ account, connectors, limitedUntil: Date.now() + 60_000 })).toContain("at its limit until");
  });

  it("says that Claude Code asks before it uses one", () => {
    expect(draw({ account, connectors })).toContain("Claude Code asks you before it uses one of these connectors");
  });

  it("names what was just switched on, and what to do with an empty account", () => {
    expect(draw({ account, connectors, justAdded: [{ id: "one", name: "Gmail" }] })).toContain("Gmail is on for Rosa");
    expect(draw({ account, connectors: [] })).toContain("No connectors in this Claude account yet");
  });
});

describe("the button that removes a connector", () => {
  it("is on every row, whatever its state, and on each account of a connector with several", () => {
    const html = draw({ account, connectors: [row("Notion", { on: true }), row("Plane", { state: "sign-in" }), row("Old one", { state: "problem", on: true })] });
    for (const name of ["Notion", "Plane", "Old one"]) expect(html).toContain(`aria-label="Remove ${name} from the list of Rosa"`);
    const two = draw({ account, connectors: [row("Gmail", { address: "one@example.com" }), row("Gmail 1f2e3d4c", { service: "Gmail" })] });
    expect(two).toContain('aria-label="Remove Gmail, one@example.com, from the list of Rosa"');
    expect(two).toContain('aria-label="Remove Gmail, Gmail 1f2e3d4c, from the list of Rosa"');
    expect(two.match(/aria-label="Remove Gmail/g)).toHaveLength(2);
    const taken = draw({ account, connectors: [row("Gmail", { usedBy: { agent: "Leo", workspace: "Client one" } }), row("Gmail 1f2e3d4c", { service: "Gmail", on: true })] });
    expect(taken).toContain('aria-label="Remove Gmail, the account of Client one, from the list of Rosa"');
    expect(taken).toContain('aria-label="Remove Gmail, the account of Shop, from the list of Rosa"');
  });

  it("tells two removed accounts of one connector apart, and does not offer that connector as a new one", () => {
    const html = draw({ account, removed: [{ id: "one", name: "Gmail", service: "Gmail", address: "one@example.com" }, { id: "two", name: "Gmail 1f2e3d4c", service: "Gmail", address: null }] });
    expect(html).toContain('aria-label="Put Gmail, one@example.com, back in the list of Rosa"');
    expect(html).toContain('aria-label="Put Gmail 1f2e3d4c back in the list of Rosa"');
    expect(html).not.toContain('aria-label="Connect Gmail at claude.ai"');
  });

  it("leaves a way to put it back, and says that Claude still has it", () => {
    const html = draw({ account, connectors: [row("Gmail")], removed: [{ id: "srv_Notion", name: "Notion", service: "Notion", address: null }] });
    expect(html).toContain("1 removed connector");
    expect(html).toContain('aria-label="Put Notion back in the list of Rosa"');
    expect(html).toContain("still in your Claude account");
    // It is in the account, so it is not offered as one to connect.
    expect(html).not.toContain('aria-label="Connect Notion at claude.ai"');
    expect(draw({ account, connectors: [row("Gmail")] })).not.toContain("removed connector");
  });

  it("does not call the account empty when everything in it was removed", () => {
    const html = draw({ account, removed: [{ id: "srv_Notion", name: "Notion", service: "Notion", address: null }] });
    expect(html).not.toContain("No connectors in this Claude account yet");
    expect(html).toContain("You removed every connector from this list");
  });
});

describe("a connection that another workspace has", () => {
  const usedBy = { agent: "Leo", workspace: "Client one" };

  it("has no switch, says who has it, and offers an account of this workspace's own", () => {
    const html = draw({ account, connectors: [row("Gmail", { usedBy })] });
    expect(html).toContain("Used by Client one");
    expect(html).not.toContain('role="switch"');
    expect(html).toContain('aria-label="Connect another Gmail account at claude.ai"');
    expect(html).toContain("Add another account");
  });

  it("shows two accounts of one service inside one connector, and asks for no more once the workspace has its own", () => {
    const html = draw({ account, connectors: [row("Gmail", { usedBy }), row("Gmail 1f2e3d4c", { service: "Gmail", on: true })] });
    expect(html.match(/>Gmail</g)).toHaveLength(1);
    expect(html).not.toContain("1f2e3d4c");
    expect(html).toContain("2 accounts");
    expect(html).toMatch(/aria-checked="true" aria-label="Gmail for Rosa, the account of Shop"/);
    expect(html.match(/role="switch"/g)).toHaveLength(1);
    expect(html).toContain("Account of Shop");
    expect(html).toContain("Account of Client one");
    expect(html).toContain("Not available here");
    expect(html).not.toContain("Connect another");
    // The workspace's own account comes first.
    expect(html.indexOf("Account of Shop")).toBeLessThan(html.indexOf("Account of Client one"));
  });

  it("names each Gmail account by its address where that is known, and says how it knows", () => {
    const html = draw({ account, connectors: [row("Gmail", { usedBy, address: "one@example.com" }), row("Gmail 1f2e3d4c", { service: "Gmail", on: true, address: "two@example.com" })] });
    expect(html).toContain("one@example.com");
    expect(html).toContain("Gmail account of Client one, not available here");
    expect(html).toMatch(/aria-checked="true" aria-label="Gmail for Rosa, two@example.com"/);
    expect(html).toContain("keeps only the address of the sender");
    expect(draw({ account, connectors: [row("Gmail", { on: true, address: "two@example.com" })] })).toContain("two@example.com");
    expect(draw({ account, connectors: [row("Notion")] })).not.toContain("sent email");
  });

  it("says in each account's row which connector it belongs to, so that no account reads as a connector of its own", () => {
    const html = draw({ account, connectors: [row("Gmail", { usedBy }), row("Gmail 1f2e3d4c", { service: "Gmail", on: true, address: "two@example.com" }), row("Notion")] });
    expect(html).toContain('<ul aria-label="Gmail accounts"');
    expect(html).toContain("Gmail account · On for Rosa");
    expect(html).toContain("Gmail account · Not available here");
    // The connector's own name still stands one time, at the top.
    expect(html.match(/>Gmail</g)).toHaveLength(1);
    // Google Calendar and Google Drive group in the same way, and show no address.
    const drive = draw({ account, connectors: [row("Google Drive"), row("Google Drive 9a8b7c6d", { service: "Google Drive", state: "sign-in" })] });
    expect(drive).toContain('<ul aria-label="Google Drive accounts"');
    expect(drive).toContain("Google Drive account · Off");
    expect(drive).toContain("Google Drive account · Not connected at claude.ai yet");
  });

  it("leaves a connector with one account as one row, with no second line that names the connector again", () => {
    const html = draw({ account, connectors: [row("Gmail", { on: true, address: "two@example.com" }), row("Notion")] });
    expect(html).not.toContain("accounts\"");
    expect(html).not.toContain("account ·");
  });

  it("tells free accounts apart by claude.ai's own names, and offers another one when every account is taken", () => {
    const free = draw({ account, connectors: [row("Gmail"), row("Gmail 1f2e3d4c", { service: "Gmail" })] });
    expect(free).toContain("Gmail 1f2e3d4c");
    expect(free.match(/role="switch"/g)).toHaveLength(2);
    // claude.ai names the first account as the connector itself. A row with that name alone reads as a second connector.
    expect(free.match(/>Gmail</g)).toHaveLength(1);
    expect(free).toContain(">First account<");
    expect(free).toContain('aria-label="Gmail for Rosa, the first account"');
    expect(free).not.toContain("Connect another");
    const taken = draw({ account, connectors: [row("Gmail", { usedBy }), row("Gmail 1f2e3d4c", { service: "Gmail", usedBy: { agent: "Mia", workspace: "Client two" } })] });
    expect(taken).toContain('aria-label="Connect another Gmail account at claude.ai"');
    expect(taken).not.toContain('role="switch"');
  });

  it("says that nothing new came from claude.ai, when the person comes back before the sign-in there is complete", () => {
    expect(draw({ account, connectors: [row("Gmail", { usedBy })], nothingNew: true })).toContain("Nothing new came from claude.ai yet");
    expect(draw({ account, connectors: [row("Gmail", { usedBy })] })).not.toContain("Nothing new came");
  });

  it("is replaced by a connection that the agent makes itself where Claude holds only one account of the service", () => {
    const way = (name: string) => ownAccountWay({ name, accounts: [row(name, { usedBy })] });
    expect(["Gmail", "Google Drive", "Google Calendar"].map(way)).toEqual(["claude", "claude", "claude"]);
    expect(["Notion", "HubSpot"].map(way)).toEqual(["agent", "agent"]);
    const html = draw({ account, connectors: [row("Notion", { usedBy })] });
    expect(html).toContain('aria-label="Ask Rosa to connect another Notion account"');
    expect(html).toContain("Rosa can connect another account itself, for this workspace alone.");
    expect(connectMessage("Notion", "Shop")).toMatch(/^Connect Notion with my account for Shop\. Use your own MCP connection/);
    expect(ownAccountWay({ name: "Gmail", accounts: [row("Gmail", { usedBy }), row("Gmail 1f2e3d4c", { service: "Gmail" })] })).toBeNull();
    expect(usedByWords({ agent: "Leo", workspace: null })).toBe("Used by Leo");
  });
});

describe("the words and marks", () => {
  it("sends people to a connector's own page at claude.ai, or else to the connectors of their account", () => {
    expect(CLAUDE_DIRECTORY_PAGE).toBe("https://claude.ai/directory");
    expect(connectPage("Gmail")).toBe("https://claude.ai/directory/2701e52f-b826-4aaf-8b25-11f2a97c98b0");
    expect(connectPage("Zoom for Claude")).toBe(connectPage("Zoom"));
    expect(connectPage("My own server")).toBe("https://claude.ai/customize/connectors");
  });

  it("names the plan, and the end of a sign-in only in its last week", () => {
    expect(planWords("max")).toBe("Max plan");
    expect(planWords(null)).toBe("Claude account");
    const now = Date.parse("2027-01-10T12:00:00Z");
    expect(endsSoonWords(Date.parse("2027-01-30T12:00:00Z"), now)).toBeNull();
    expect(endsSoonWords(Date.parse("2027-01-13T12:00:00Z"), now)).toBe("This sign-in ends in 3 days.");
    expect(endsSoonWords(Date.parse("2027-01-09T12:00:00Z"), now)).toBe("This sign-in ended. Sign in again.");
  });
});

describe("the logos", () => {
  const file = (address: string) => new URL(`../public${address}`, import.meta.url);

  it("are there for every popular connector, by its key and by its name", () => {
    for (const each of POPULAR_CONNECTORS) {
      for (const address of [claudeLogo(each.logo), claudeLogo(each.name)]) {
        expect(address, each.name).not.toBeNull();
        expect(fs.existsSync(file(address!)), `${each.name}: ${address}`).toBe(true);
      }
    }
  });

  it("are found under the names that an account gives, and never under a name that only begins alike", () => {
    const same = [["Google Drive", "google-drive"], ["Microsoft 365", "microsoft"], ["monday.com", "monday"], ["Atlassian Rovo", "atlassian"], ["Hostinger Connector", "hostinger"], ["Adobe for creativity", "adobe"], ["Cal.com", "cal-tile"], ["Fly.io", "flyio-tile"], ["Salesforce - Beta", "salesforce"], ["Claude Docs", "claude"], ["Higgsfield", "higgsfield"], ["Datadog", "datadog-tile"]];
    for (const [name, logo] of same) expect(claudeLogo(name!), name).toBe(`/logos/${logo}.svg`);
    for (const name of ["Make My Trip", "Box Office", "Timeless", "Some new service"]) expect(claudeLogo(name), name).toBeNull();
  });

  it("carry nothing that could run or load something from elsewhere", () => {
    for (const address of new Set(POPULAR_CONNECTORS.map((each) => claudeLogo(each.logo)!))) {
      expect(fs.readFileSync(file(address), "utf8"), address).not.toMatch(/<script|<foreignObject|\son[a-z]+\s*=|javascript:|(?:href|src)\s*=\s*["'](?!#)|@import|url\(\s*['"]?(?!#)/i);
    }
  });
});

describe("the popular connectors", () => {
  it("are each listed once, with a page of their own", () => {
    expect(POPULAR_CONNECTORS.length).toBeGreaterThan(50);
    expect(new Set(POPULAR_CONNECTORS.map((each) => each.id)).size).toBe(POPULAR_CONNECTORS.length);
    expect(new Set(POPULAR_CONNECTORS.map((each) => connectorId(each.name))).size).toBe(POPULAR_CONNECTORS.length);
    for (const each of POPULAR_CONNECTORS) expect(each.id).toMatch(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
  });

  it("leave out what the account has already, however it names it", () => {
    const left = popularLeft([{ name: "Gmail" }, { name: "Zoom for Claude" }, { name: "Atlassian Rovo" }]).map((each) => each.name);
    expect(left[0]).toBe("Google Drive");
    for (const name of ["Gmail", "Zoom", "Atlassian"]) expect(left).not.toContain(name);
  });

  it("show twelve at first, then a way to all of them and to Claude's whole directory", () => {
    const html = draw({ account, connectors: [row("Gmail", { on: true })] });
    expect(html.match(/aria-label="Connect [^"]+ at claude\.ai"/g)).toHaveLength(12);
    expect(html).toContain(`Show all ${POPULAR_CONNECTORS.length - 1}`);
    expect(html).toContain("Add more connectors from Claude");
    expect(html).toContain('src="/logos/gmail.svg"');
  });
});

describe("the sign-in in place of a pasted token", () => {
  const center = (claudeSignIn: boolean) => ({ sources: [], order: [], atLimit: "fallback", continueAfterLimit: true, signingIn: null, agent: { id: "ag_1", name: "Rosa", program: "Claude Code", kinds: ["anthropic", "claude"], sourceId: null, why: null, ...(claudeSignIn && { claudeSignIn: true }) } });
  const panel = (claudeSignIn: boolean, more: Record<string, unknown> = {}) => {
    vi.spyOn(store, "snapshot").mockReturnValue({ ...store.snapshot(), modelCenters: { ag_1: center(claudeSignIn) }, ...more } as never);
    return renderToStaticMarkup(createElement(ConnectModel, { agent: { ...agent, harness: { id: "claude-code" } } as never, onBusy: () => undefined, onClose: () => undefined }));
  };

  it("is the main button of a new agent's chat, and nothing there asks for a token", () => {
    const html = panel(true);
    expect(html).toContain("Sign in to Claude");
    expect(html).toContain("Or paste an Anthropic API key");
    expect(html).not.toMatch(/sk-ant-oat|setup-token|Claude token/);
  });

  it("shows the steps while it waits", () => {
    const html = panel(true, { claudeConnectors: { ag_1: { ...base, signingIn: { page: "https://claude.com/cai/oauth/authorize?code=true", codePage: null } } } });
    expect(html).toContain("Open the page again");
    expect(html).not.toContain(">Sign in to Claude<");
  });

  // An agent in a container signs in too since 24 December 2026, so this is only a program without the sign-in.
  it("leaves the token to an agent whose program cannot sign in", () => {
    const html = panel(false);
    expect(html).not.toContain("Sign in to Claude");
    expect(html).toContain("sk-ant-oat");
  });
});
