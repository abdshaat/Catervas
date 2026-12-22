import { describe, expect, it } from "vitest";
import type { HarnessView } from "@catervas/daemon";
import { START_IDEAS, pageToOpen, startPrograms } from "../src/quickStart";

const harness = (id: string, change: Partial<HarnessView> = {}) =>
  ({ id, name: id === "codex" ? "Codex" : "Claude Code", installed: true, supported: true, install: { command: "x", docs: "https://example.com" }, context: [], ...change }) as unknown as HarnessView;

describe("the programs of the start page", () => {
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

it("opens each sign-in page once", () => {
  expect(pageToOpen(null, null)).toBeNull();
  expect(pageToOpen({ page: null }, null)).toBeNull();
  expect(pageToOpen({ page: "https://a.example" }, null)).toBe("https://a.example");
  expect(pageToOpen({ page: "https://a.example" }, "https://a.example")).toBeNull();
});

it("gives every idea a whole request", () => {
  for (const idea of START_IDEAS) expect(idea.text.endsWith(".")).toBe(true);
});
