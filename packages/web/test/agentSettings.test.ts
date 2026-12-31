import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { AgentView, SessionView } from "@catervas/daemon";
import { CONNECT_WORDS } from "../src/connectModelLogic";
import { choiceWarning, modeWords } from "../src/modeWords";
import { changesBuiltIn, forReading, ownPart, withOwnPart } from "../src/ownInstructions";
import { QUICK_WORDS } from "../src/quickStartLogic";
import { RestartNotice } from "../src/RestartNotice";
import { restartQuestion, waitingWords } from "../src/restartWords";
import { suggestedAgentName } from "../src/startWords";

// The faults of the user test of 29 December 2026 about the settings and the modes of an agent.
const source = (name: string) => readFileSync(new URL(`../src/${name}`, import.meta.url), "utf8");
const agent = (more: Partial<AgentView> = {}) => ({ id: "ag_1", name: "Baker", state: "running", activity: "idle", approvals: "ask", options: [], runtime: { type: "local" }, ...more }) as AgentView;
const thread = (title: string | null, status: SessionView["status"]) => ({ id: String(title), title, status }) as SessionView;

describe("changes that wait for a restart", () => {
  it("are said on every page of the agent, once", () => {
    const html = renderToStaticMarkup(createElement(RestartNotice, { agent: agent({ restartWaiting: { itself: false } }) }));
    expect(html).toContain("They take effect when Baker restarts.");
    expect(html).toContain("Restart now");
    expect(html).toContain('aria-label="Close"');
    // This one goes away by itself, when Catervas has done the restart.
    expect(renderToStaticMarkup(createElement(RestartNotice, { agent: agent({ restartWaiting: { itself: true }, activity: "busy" }) }))).not.toContain('aria-label="Close"');
    expect(renderToStaticMarkup(createElement(RestartNotice, { agent: agent() }))).toBe("");
    // Above all tabs, so that no tab needs one of its own.
    const page = source("App.tsx");
    const at = page.indexOf('<div ref={tabPanel} id="agent-view"');
    expect(page.slice(page.indexOf("function AgentPage("), at)).toContain("<RestartNotice agent={agent} />");
    for (const file of ["Settings.tsx", "Skills.tsx"]) expect(source(file), file).not.toContain("Changes are waiting");
  });

  it("say when Catervas does the restart itself, and that nothing is cut off", () => {
    expect(waitingWords(agent({ restartWaiting: { itself: true }, activity: "busy" }))).toBe("A new connection waits. Baker restarts by itself when its work has ended.");
    expect(waitingWords(agent({ restartWaiting: { itself: true }, activity: "awaiting-approval" }))).toBe("A new connection waits. Baker restarts by itself when you have answered it and its work has ended.");
    expect(waitingWords(agent({ state: "stopped", restartWaiting: { itself: false } }))).toBeNull();
  });
});

describe("a restart that the person asks for", () => {
  it("asks nothing while the agent does nothing", () => {
    expect(restartQuestion(agent(), [thread("Prices", "done")])).toBeNull();
    expect(restartQuestion(agent({ state: "stopped", activity: "busy" }), [])).toBeNull();
  });

  it("says in the middle of work what stops", () => {
    expect(restartQuestion(agent({ activity: "busy" }), [thread("Prices", "working"), thread("News", "waiting"), thread("Old", "done")])).toEqual({
      title: "Restart Baker in the middle of its work?",
      words: "This stops its work in 2 threads: “Prices” and “News”. Programs and commands that it started stop too. After the restart, Catervas tells Baker to go on with the work.",
    });
    expect(restartQuestion(agent({ activity: "busy" }), [thread(null, "working")])!.words).toMatch(/^This stops its work in 1 thread\. /);
    // The threads of an agent that was not opened yet are not known.
    expect(restartQuestion(agent({ activity: "busy" }), undefined)!.words).toMatch(/^This stops its work\. /);
    expect(restartQuestion(agent({ activity: "busy" }), ["A", "B", "C", "D"].map((each) => thread(each, "working")))!.words).toMatch(/^This stops its work in 4 threads: “A”, “B” and 2 more\. /);
  });

  it("goes through that question from every button that restarts an agent", () => {
    for (const file of ["Menu.tsx", "CommandBar.tsx", "Groups.tsx", "RestartNotice.tsx"]) {
      expect(source(file), file).not.toMatch(/lifecycle\([^)]*"restart"\)/);
      // The page of a workspace has the button in the notice that it shares with the page of an agent.
      expect(source(file), file).toContain(file === "Groups.tsx" ? "<RestartNoticeOfAll agents={waiting} />" : "store.askRestart(");
    }
    expect(source("RestartNotice.tsx").match(/store\.askRestart\(/g)).toHaveLength(2);
  });
});

describe("the modes", () => {
  const modes = [
    { value: "default", name: "Manual", description: "Asks before each change" },
    { value: "acceptEdits", name: "Accept edits", description: "File changes go ahead" },
    { value: "bypassPermissions", name: "Bypass permissions", description: "Accepts all permissions", neverAsks: true },
    { value: "auto", name: "Auto", description: null, warning: "It needs the address of Anthropic." },
  ];
  const inMode = (value: string, more: Partial<AgentView> = {}) => agent({ options: [{ id: "mode", name: "Mode", description: null, category: "mode", value, choices: modes }], ...more });

  it("carry a warning in the list where one is needed", () => {
    expect(modes.map(choiceWarning)).toEqual([null, null, "The agent never asks you first. Use it only where it can harm nothing.", "It needs the address of Anthropic."]);
    expect(source("Chooser.tsx")).toContain("choice.warning");
  });

  it("are named beside the approvals, with what the two do together", () => {
    expect(modeWords(inMode("acceptEdits"))).toBe("New threads open in the mode “Accept edits”: File changes go ahead. The agent asks only about what this mode does not allow. The choice above then decides.");
    expect(modeWords(inMode("bypassPermissions"))).toBe("New threads open in the mode “Bypass permissions”. The agent asks about nothing in it, so the choice above has no effect.");
    expect(modeWords(inMode("default", { approvals: "auto-all" }))).toBe("The choice above answers yes to each question of the agent, in every mode.");
    expect(modeWords(agent())).toBeNull();
  });

  it("change the thread, and no words say that they change all threads", () => {
    expect(source("SlashMenu.tsx")).not.toContain("in all threads of");
    expect(source("Settings.tsx")).not.toContain("in conversations already open");
  });
});

describe("the instructions of an agent", () => {
  const catervas = "<!-- catervas:voice -->\n# How to write\n\nWords.\n";
  it("show the person's own words apart from those of Catervas", () => {
    expect(ownPart(catervas, catervas)).toBe("");
    expect(ownPart(`You bake.\n\n${catervas}`, catervas)).toBe("You bake.");
    expect(ownPart(`You bake.\n\n${catervas}\nNo sugar.\n`, catervas)).toBe("You bake.\n\nNo sugar.");
  });
  it("are saved together, the person's own words first", () => {
    expect(withOwnPart("You bake.\n", catervas)).toBe(`You bake.\n\n${catervas}`);
    expect(withOwnPart("  \n", catervas)).toBe(catervas);
    expect(ownPart(withOwnPart("You bake.", catervas), catervas)).toBe("You bake.");
  });
  it("show the text of Catervas without its marks and with whole lines", () => {
    expect(forReading("<!-- catervas:voice -->\n# How to write\n\nShort words\nare good.\n\n- One\n  point.\n- Two.\n<!-- /catervas:voice -->\n")).toBe("# How to write\n\nShort words are good.\n\n- One point.\n- Two.\n");
  });
  it("are the whole file while the person changes the text of Catervas too, so that it is not added twice", () => {
    expect(changesBuiltIn(withOwnPart("You bake.", catervas).replace("Words.", "Few words."), catervas)).toBe(true);
    for (const draft of [null, "You bake.", withOwnPart("You bake.", catervas)]) expect(changesBuiltIn(draft, catervas)).toBe(false);
    expect(changesBuiltIn("You bake.", undefined)).toBe(false);
  });
});

describe("a new agent", () => {
  it("gets a name that says where it works, which the person can change before it is made", () => {
    expect(suggestedAgentName("Harbour Bakery", ["Harbour Bakery-agent", "Baker"])).toBe("Harbour Bakery-agent-2");
    expect(suggestedAgentName(null, [])).toBe("");
    expect(source("Rail.tsx")).toContain("suggestedAgentName(");
  });

  it("is said to run on this computer, where nobody was asked for the place", () => {
    expect(CONNECT_WORDS.here("Baker")).toBe("Baker runs on this computer as you, so it can read your files. An agent in a container cannot: choose that when you make a new agent.");
    expect(QUICK_WORDS.where).toContain("runs on this computer as you");
  });

  it("is told where its account goes in one place, and what the other way to sign in is", () => {
    expect(CONNECT_WORDS.shared("Baker")).toBe("Only Baker uses this account. You can change it later in its Model center.");
    expect(CONNECT_WORDS.otherWayWhy("Baker")).toBe("Choose this if you signed in with the program itself, such as in Baker's terminal.");
  });

  it("does not get the heavy type or the pale colour of the heading that its menu hangs on", () => {
    expect(source("Rail.tsx")).toMatch(/<div ref=\{menu\} className=\{`pop [^`]*\bfont-normal text-ink /);
  });
});

describe("the menu of an agent", () => {
  it("names the page of its settings once", () => {
    const menu = source("Menu.tsx");
    const items = menu.slice(menu.indexOf("function AgentMenuItems("), menu.indexOf("/** Opens a menu at the pointer"));
    expect(items).not.toMatch(/>\s*Settings\s*<\/MenuItem>/);
  });
});
