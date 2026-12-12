import { describe, expect, it } from "vitest";
import type { HarnessView } from "@catervas/daemon";
import { defaultWorkspaceProgram, workspacePrograms } from "../src/workspaceProgram";
import { programFor } from "../src/WorkspaceProgram";

const harness = (id: string, installed = true, supported = true) => ({ id, name: id, installed, supported, install: null }) as HarnessView;
/** Cato, the built-in Goose: Catervas can install it, so it is offered even when it is not installed yet. */
const cato = (installed = true) => ({ ...harness("goose", installed), cato: true, install: { command: "download", docs: "https://example.com" } }) as HarnessView;
const agent = (id: string, createdAt: number, jobsOnly = false) => ({ harness: { id }, createdAt, jobsOnly }) as never;

describe("the program of a new workspace's agent", () => {
  const harnesses = [harness("claude-code"), harness("codex"), harness("hermes", false), harness("openclaw", true, false)];

  it("offers only the programs installed and supported here", () => {
    expect(workspacePrograms(harnesses).map((each) => each.id)).toEqual(["claude-code", "codex"]);
  });

  it("offers first the program of the most recent agent the person talks to", () => {
    expect(defaultWorkspaceProgram([agent("claude-code", 1), agent("codex", 2), agent("claude-code", 3, true)], harnesses)).toBe("codex");
  });

  it("offers the first usable program when the most recent one cannot be used, and Goose before it", () => {
    expect(defaultWorkspaceProgram([agent("hermes", 5)], [harness("claude-code"), harness("goose")])).toBe("goose");
    expect(defaultWorkspaceProgram([agent("hermes", 5)], harnesses)).toBe("claude-code");
    expect(defaultWorkspaceProgram([], [harness("codex")])).toBe("codex");
    expect(defaultWorkspaceProgram([], [harness("codex", false)])).toBeNull();
  });

  // Cato build 3 (12 December 2026): every new workspace gets Cato, and the other programs stay as choices.
  it("offers Cato first, even after an agent on another program, and even before Catervas installs it", () => {
    expect(defaultWorkspaceProgram([agent("codex", 2)], [...harnesses, cato()])).toBe("goose");
    expect(defaultWorkspaceProgram([], [harness("claude-code"), cato(false)])).toBe("goose");
    expect(workspacePrograms([...harnesses, cato(false)]).map((each) => each.id)).toEqual(["goose", "claude-code", "codex"]);
  });

  it("does not offer Cato where it cannot be installed", () => {
    const stuck = { ...cato(false), install: null } as HarnessView;
    expect(workspacePrograms([harness("codex"), stuck]).map((each) => each.id)).toEqual(["codex"]);
    expect(defaultWorkspaceProgram([], [harness("codex"), stuck])).toBe("codex");
  });

  it("makes no agent when the person chose none", () => {
    expect(programFor("none")).toEqual({ withAgent: false });
    expect(programFor("codex")).toEqual({ withAgent: true, program: "codex" });
  });
});
