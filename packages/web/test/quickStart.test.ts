import { describe, expect, it } from "vitest";
import type { HarnessView } from "@catervas/daemon";
import { QUICK_WORDS, SIGN_IN_STOPPED, START_IDEAS, awaitsAnswer, claudeOutcome, pageToOpen, showsCodeBox, startPrograms, waitingWords } from "../src/quickStartLogic";

const harness = (id: string, change: Partial<HarnessView> = {}) =>
  ({ id, name: id === "codex" ? "Codex" : "Claude Code", installed: true, supported: true, install: { command: "x", docs: "https://example.com" }, context: [], ...change }) as unknown as HarnessView;

describe("the programs of the start page", () => {
  it("offers Gemini through Antigravity CLI and explains the key before setup", () => {
    const [ready] = startPrograms([harness("gemini", { name: "Gemini" })], {});
    expect(ready).toMatchObject({ id: "gemini", plan: "google", name: "Gemini" });
    expect(QUICK_WORDS.after(ready!)).toContain("Gemini API key");
    expect(QUICK_WORDS.after(ready!)).not.toContain("approve");
    const [missing] = startPrograms([harness("gemini", { installed: false, name: "Gemini" })], {});
    expect(QUICK_WORDS.button(missing!)).toContain("Install Antigravity CLI");
  });
  it("offers first the one that the person already uses on this computer", () => {
    const both = [harness("claude-code"), harness("codex")];
    expect(startPrograms(both, {}).map((each) => each.id)).toEqual(["claude-code", "codex"]);
    expect(startPrograms(both, { codex: true }).map((each) => each.id)).toEqual(["codex", "claude-code"]);
    expect(startPrograms(both, { codex: true })[0]!.state).toBe("You use Codex on this computer");
  });

  it("offers a program that is missing or too old, and says that Catervas takes care of it", () => {
    const [codex, claude] = startPrograms([harness("claude-code", { installed: false }), harness("codex", { update: "codex update" })], {});
    expect(codex).toMatchObject({ id: "codex", prepare: "update", state: "Catervas updates Codex for you", plan: "chatgpt" });
    expect(claude).toMatchObject({ id: "claude-code", prepare: "install", state: "Catervas installs Claude Code for you", plan: "claude" });
  });

  it("leaves out what cannot run an agent here", () => {
    expect(startPrograms([harness("claude-code", { supported: false }), harness("codex", { installed: false, install: null }), harness("other")], {})).toEqual([]);
  });
});

it("asks for the name of the project in words that no person takes for a filled field", () => {
  expect(QUICK_WORDS.projectName).toBe("Project name");
  expect(QUICK_WORDS.projectHint).toBe("Leave empty for “My project”");
});

it("installs a program only by a button that says so", () => {
  const [claude] = startPrograms([harness("claude-code")], {});
  const [missing] = startPrograms([harness("claude-code", { installed: false })], {});
  expect(QUICK_WORDS.button(claude!)).toBe("Connect Claude");
  expect(QUICK_WORDS.button(missing!)).toBe("Install Claude Code and connect");
  expect(QUICK_WORDS.key(claude!)).toBe("Use an API key instead");
  expect(QUICK_WORDS.key(missing!)).toBe("Install Claude Code and use an API key");
  expect(QUICK_WORDS.after(missing!)).toContain("Catervas installs Claude Code from Anthropic.");
});

it("names the program that it installs or updates, and keeps the command for a terminal", () => {
  const [missing] = startPrograms([harness("claude-code", { installed: false })], {});
  const [old] = startPrograms([harness("claude-code", { update: "claude update" })], {});
  const [ready] = startPrograms([harness("claude-code")], {});
  expect([missing, old, ready].map((each) => QUICK_WORDS.steps.prepare(each!))).toEqual(["Install Claude Code", "Update Claude Code", "Prepare your agent"]);
  expect([missing, old, ready].map((each) => each!.command)).toEqual(["x", "claude update", null]);
});

it("opens each sign-in page once", () => {
  expect(pageToOpen(null, null)).toBeNull();
  expect(pageToOpen({ page: null }, null)).toBeNull();
  expect(pageToOpen({ page: "https://a.example" }, null)).toBe("https://a.example");
  expect(pageToOpen({ page: "https://a.example" }, "https://a.example")).toBeNull();
});

it("shows the box for the code at once where the page cannot come back, as for an agent in a container", () => {
  const page = "https://claude.ai/oauth/authorize?x";
  // On this computer the page comes back by itself, so the box shows only when the person asks for it.
  expect(showsCodeBox({ page, codePage: page }, false)).toBe(false);
  expect(showsCodeBox({ page, codePage: page }, true)).toBe(true);
  expect(showsCodeBox({ page, codePage: null }, true)).toBe(false);
  expect(showsCodeBox({ page, codePage: page, byCode: true }, false)).toBe(true);
  expect(waitingWords("Claude", { page, codePage: page }, false)).toBe(QUICK_WORDS.waiting("Claude", false));
  // No words tell the person to wait for a page that never comes back.
  expect(waitingWords("Claude", { page, codePage: page, byCode: true }, false)).toBe("Sign in on the page of Claude in your browser. The page then shows a code.");
  expect(waitingWords("Claude", { page, codePage: page, byCode: true }, true)).toBe("Your browser did not open the page of Claude by itself. Press the button and sign in there. The page then shows a code.");
});

it("opens the code box again when Claude asks again for the code", () => {
  const page = "https://claude.ai/oauth/authorize?x";
  expect(awaitsAnswer(false, { page, codePage: page })).toBe(false);
  // A sent code waits for Claude's answer.
  expect(awaitsAnswer(true, { page, codePage: page })).toBe(true);
  // Claude asked again, for example for a code that is not whole: the person can paste once more.
  expect(awaitsAnswer(true, { page, codePage: page, codeProblem: "That doesn't look like the full code." })).toBe(false);
});

it("goes on as soon as the agent has the Claude account, and tells what went wrong", () => {
  const account = { email: "ada@example.com", plan: "max", endsAt: null };
  const waiting = { page: "https://claude.com/x", codePage: null };
  expect(claudeOutcome({ account: null, signingIn: waiting, problem: null })).toBeUndefined();
  // Claude Code still reads the connectors of the account here, and nobody waits for them.
  expect(claudeOutcome({ account, signingIn: waiting, problem: null })).toBeNull();
  expect(claudeOutcome({ account: null, signingIn: null, problem: "That code wasn't accepted." })).toBe("That code wasn't accepted.");
  expect(claudeOutcome({ account: null, signingIn: null, problem: null })).toBe(SIGN_IN_STOPPED);
});

it("gives every idea a whole request", () => {
  for (const idea of START_IDEAS) expect(idea.text.endsWith(".")).toBe(true);
});

describe("a sign-in page that the browser did not open", () => {
  // A browser opens a tab only shortly after a press. The installation takes about a minute, so on a new computer the
  // page never opens by itself (launch check, 23 December 2026).
  it("says so and names the button, and does not say that the page is open", () => {
    expect(QUICK_WORDS.waiting("Claude", true)).toMatch(/did not open the page of Claude by itself\. Press the button/);
    expect(QUICK_WORDS.waiting("Claude")).toMatch(/asks in your browser/);
  });
});
