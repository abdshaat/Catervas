import { describe, expect, it } from "vitest";
import type { AgentView } from "@catervas/daemon";
import { asksFirst, asksFirstWords } from "../src/asksFirst";

type Asking = Pick<AgentView, "id" | "name" | "approvals" | "options">;
const modes = [
  { value: "default", name: "Manual", description: null },
  { value: "acceptEdits", name: "Accept edits", description: null },
  { value: "bypassPermissions", name: "Bypass permissions", description: null, neverAsks: true },
];
const agent = (more: { mode?: string; approvals?: AgentView["approvals"]; name?: string } = {}): Asking => ({
  id: "ag_1",
  name: more.name ?? "Dogs-agent",
  approvals: more.approvals ?? "ask",
  options: more.mode === undefined ? [] : [{ id: "mode", name: "Mode", description: null, category: "mode", value: more.mode, choices: modes }],
});

/** The user test of 29 December 2026 (F112, F112b): nothing said before Start that a loop or a job stops for a Yes. */
describe("the warning before a loop or a job starts", () => {
  it("names the mode in which the agent asks", () => {
    expect(asksFirst(agent({ mode: "default" }))).toEqual({ mode: "Manual" });
    expect(asksFirst(agent({ mode: "acceptEdits" }))).toEqual({ mode: "Accept edits" });
    // Before the first conversation the modes are not known yet. The approvals of the agent still say that it asks.
    expect(asksFirst(agent())).toEqual({ mode: null });
  });

  it("says nothing for an agent that never asks", () => {
    expect(asksFirst(agent({ mode: "bypassPermissions" }))).toBeNull();
    expect(asksFirst(agent({ mode: "default", approvals: "auto-all" }))).toBeNull();
  });

  it("says that the run goes on without a question, which is the first choice of Settings", () => {
    expect(asksFirstWords([agent({ mode: "default" })], "loop", "never")).toBe("Dogs-agent does each step of this loop without asking you, also a command.");
    expect(asksFirstWords([agent(), agent({ name: "Cats-agent" })], "job", "never")).toBe("Dogs-agent and Cats-agent do each step of a job without asking you, also a command.");
    expect(asksFirstWords([agent({ mode: "bypassPermissions" })], "loop", "never")).toBeNull();
  });

  it("says that only a dangerous step waits, when the person chose that", () => {
    expect(asksFirstWords([agent({ mode: "default" })], "loop", "dangerous")).toBe(
      "Dogs-agent asks you only before a dangerous step. The loop then waits until you answer, also at night.",
    );
  });

  it("says that each step waits, when the person chose that, for a loop and for jobs", () => {
    expect(asksFirstWords([agent({ mode: "default" })], "loop", "always")).toBe(
      "Dogs-agent works in the mode “Manual”, so it asks you before some steps, such as a command. The loop then waits until you answer, also at night.",
    );
    expect(asksFirstWords([agent()], "job", "always")).toBe("Dogs-agent asks you before some steps, such as a command. The job then waits until you answer, also at night.");
    expect(asksFirstWords([agent({ mode: "default" }), agent({ name: "Cats-agent", mode: "acceptEdits" })], "job", "always")).toBe(
      "Dogs-agent and Cats-agent ask you before some steps, such as a command. The job then waits until you answer, also at night.",
    );
    expect(asksFirstWords([agent({ mode: "bypassPermissions" })], "loop", "always")).toBeNull();
  });
});
