import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { FirstUseView, GroupView } from "@catervas/daemon";
import { checklistChosen, checklistWorkspace, stepsFor, type Seen } from "../src/firstUseLogic.js";
import { CHECKLIST_WORDS, START_WORDS } from "../src/FirstUse";
import { gitHubWay, withoutGitHub } from "../src/GitHubConnect";
import { CHOICES } from "../src/firstUseLogic.js";

// The owner's faults of 6 December 2026 in Catervas Cloud: the welcome page offered agents in two places and a GitHub
// step with no button, the checklist lived on that page instead of the workspace's Home, and a hidden checklist could
// not be brought back, because the cloud has no Settings page.
const source = (name: string) => readFileSync(new URL(`../src/${name}`, import.meta.url), "utf8");

function firstUse(overrides: Partial<FirstUseView> = {}): FirstUseView {
  return { use: "software", words: null, asked: true, hidden: false, ticks: {}, replies: {}, ...overrides };
}
function group(id: string, members: string[]): GroupView {
  return { id, name: id, members, github: null, connectors: [], items: [] } as unknown as GroupView;
}
function seen(overrides: Partial<Seen> = {}): Seen {
  return { agents: [], groups: [], jobStatuses: [], firstUse: firstUse(), ...overrides };
}

describe("the start page", () => {
  it("signs the workspace in to GitHub on the start page, with one of this computer's GitHub accounts", () => {
    expect(gitHubWay({ github: true })).toBe("computer");
    expect(gitHubWay({ github: false })).toBeNull();
  });

  it("keeps the kind and the checklist when the page reloads during the GitHub part", () => {
    const page = source("FirstUse.tsx");
    expect(page).toMatch(/useState<FirstUseChoice \| null>\(firstUse\?\.use \?\? null\)/);
    expect(page).toMatch(/await store\.changeFirstUse\(\{ asked: true \}, \{ keepAsking: github !== null \}\)/);
  });

  it("is shown to every person with no workspace, even one who answered before", () => {
    // The question no longer waits for "not asked yet": a person who answered or skipped before still has no workspace.
    expect(source("App.tsx")).toMatch(/const empty = noAgents && state\.groups\.length === 0;/);
    expect(source("App.tsx")).toMatch(/\(empty \|\| state\.askingFirstUse\)/);
  });

  it("starts with the quick start, which leaves for the chat although it hid the sidebar", () => {
    // The page once waited for ever at "Start your agent": it hid the sidebar, and the hidden sidebar kept it open.
    expect(source("App.tsx")).toMatch(/const noRail = empty \|\| starting;/);
    expect(source("App.tsx")).not.toMatch(/state\.firstUse && \(noRail/);
  });
});

describe("the checklist", () => {
  it("lives on the workspace's Home only, not on the welcome page or the old Home", () => {
    expect(source("Welcome.tsx")).not.toMatch(/<Checklist\b/);
    expect(source("Home.tsx")).not.toMatch(/<Checklist\b/);
    expect(source("Groups.tsx")).toMatch(/<Checklist groupId=\{group\.id\} \/>/);
  });

  it("is about one workspace, the person's oldest, whether or not it has an agent", () => {
    expect(checklistWorkspace({ groups: [] })).toBeNull();
    const a = { ...group("a", []), createdAt: 1 } as GroupView;
    const b = { ...group("b", ["x"]), createdAt: 2 } as GroupView;
    // A newer workspace with an agent no longer takes the checklist away from the first one (QA, 7 December 2026).
    expect(checklistWorkspace({ groups: [b, a] })?.id).toBe("a");
  });

  it("gives the GitHub step a button that signs the workspace in where it is, in every host", () => {
    const steps = stepsFor("software", seen({ groups: [group("g", [])] }));
    expect(steps.find((step) => step.id === "github")?.button?.action).toEqual({ kind: "github", groupId: "g" });
  });

  it("can be brought back after it was hidden, from the sidebar, and says so", () => {
    expect(checklistChosen(firstUse({ hidden: true }))).toBe(true);
    expect(checklistChosen(firstUse({ use: null }))).toBe(false);
    expect(CHECKLIST_WORDS.hidden).toMatch(/First steps/);
  });
});

// The owner asked on 7 December 2026 for fewer words and more symbols, and no explaining of what is obvious.
describe("the start page's and the checklist's words", () => {
  it("shows GitHub's mark in place of the word in its buttons, and keeps the word as their label", () => {
    expect(withoutGitHub("Connect GitHub")).toBe("Connect");
    expect(withoutGitHub("Choose one")).toBe("Choose one");
    expect(source("GitHubConnect.tsx")).toMatch(/"aria-label": label, title: label/);
    expect(source("FirstUse.tsx")).toMatch(/Connect <GitHubMark size=\{18\} label="GitHub"/);
  });

  it("keeps one line under the heading and one short line or none under each step", () => {
    expect(START_WORDS.lead.length).toBeLessThanOrEqual(100);
    for (const choice of CHOICES) expect(choice.line.length).toBeLessThanOrEqual(60);
    for (const use of CHOICES.map((choice) => choice.id))
      for (const step of stepsFor(use, seen({ groups: [group("g", [])] }))) expect(step.explain.length, step.id).toBeLessThanOrEqual(110);
  });

  it("still says that Catervas provides no AI model where an AI account is asked for", () => {
    const step = stepsFor("other", seen({ groups: [group("g", [])] })).find((each) => each.id === "sign-in")!;
    expect(step.explain).toMatch(/Catervas provides no AI model/);
  });

  it("hides the checklist with a close symbol that keeps its words as its label and tooltip", () => {
    expect(source("FirstUse.tsx")).toMatch(/iconOnly aria-label="Hide the checklist" title="Hide the checklist"/);
  });
});

describe("optional sign-in on a new installation", () => {
  it("offers the account before either project setup path", () => {
    const entry = source("App.tsx").split("function StartPage(")[1]!;
    expect(entry).toMatch(/<AccountStart\b[\s\S]*<QuickStart\b[\s\S]*<FirstUseQuestion\b/);
    expect(source("FirstUse.tsx")).not.toContain("<AccountStart");
  });
});
