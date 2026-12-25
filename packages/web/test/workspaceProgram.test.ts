import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { HarnessView } from "@catervas/daemon";
import { NO_PROGRAM_WORDS } from "../src/InstallPrograms";
import { store } from "../src/store";
import { defaultWorkspaceProgram, firstProjectProgram, workspacePrograms } from "../src/workspaceProgramLogic";
import { WorkspaceProgram, programFor } from "../src/WorkspaceProgram";

const harness = (id: string, installed = true, supported = true) =>
  ({ id, name: id, installed, supported, install: { command: `install ${id}`, docs: "https://example.com" }, context: [] }) as unknown as HarnessView;
const agent = (id: string, createdAt: number, jobsOnly = false) => ({ harness: { id }, createdAt, jobsOnly }) as never;

describe("the program of a new workspace's agent", () => {
  const harnesses = [harness("claude-code"), harness("codex"), harness("absent", false), harness("waiting", true, false)];

  it("never substitutes another plan for the one chosen on Quick Start", () => {
    expect(firstProjectProgram("codex", harnesses, "claude-code")).toBe("codex");
    expect(firstProjectProgram("absent", harnesses, "claude-code")).toBe("none");
    expect(firstProjectProgram("waiting", harnesses, "claude-code")).toBe("none");
    expect(firstProjectProgram("none", harnesses, "claude-code")).toBe("none");
    expect(firstProjectProgram("", harnesses, "claude-code")).toBe("claude-code");
  });

  it("offers only the programs installed and supported here", () => {
    expect(workspacePrograms(harnesses).map((each) => each.id)).toEqual(["claude-code", "codex"]);
  });

  it("offers first the program of the most recent agent the person talks to", () => {
    expect(defaultWorkspaceProgram([agent("claude-code", 1), agent("codex", 2), agent("claude-code", 3, true)], harnesses)).toBe("codex");
  });

  it("passes over an agent whose program cannot be used, and else offers Claude Code before Codex", () => {
    // An agent on a program that left Catervas (21 December 2026) decides nothing.
    expect(defaultWorkspaceProgram([agent("codex", 2), agent("goose", 5)], harnesses)).toBe("codex");
    expect(defaultWorkspaceProgram([agent("goose", 5)], harnesses)).toBe("claude-code");
    expect(defaultWorkspaceProgram([], [harness("codex")])).toBe("codex");
    expect(defaultWorkspaceProgram([], [harness("codex", false)])).toBeNull();
  });

  it("makes no agent when the person chose none", () => {
    expect(programFor("none")).toEqual({ withAgent: false });
    expect(programFor("codex")).toEqual({ withAgent: true, program: "codex" });
  });
});

describe("the program choice where none is installed", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("offers to install Claude Code or Codex, so that a new person needs no terminal", () => {
    const state = store.snapshot();
    const draw = (harnesses: HarnessView[]) => {
      vi.spyOn(store, "snapshot").mockReturnValue({ ...state, harnesses, offers: { ...state.offers, workspaceStarter: true, agents: true } });
      return renderToStaticMarkup(createElement(WorkspaceProgram, { value: "none", onChange: () => undefined }));
    };
    const empty = draw([harness("claude-code", false), harness("codex", false)]);
    expect(empty).toContain(NO_PROGRAM_WORDS);
    expect(empty.match(/>Install</g)).toHaveLength(2);
    expect(draw([harness("claude-code", false), harness("codex")])).not.toContain(NO_PROGRAM_WORDS);
  });
});
