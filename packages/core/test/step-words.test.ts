import { describe, expect, it } from "vitest";
import { askedLine, askedWords, plainAnswers, stepWords } from "../src/step-words.js";

/*
 * In the user test of 29 December 2026 an approval read "is asking to catervas-workspace: list_artifacts", and the
 * answers to a plan read "Yes, and bypass permissions".
 */
describe("what an agent asks to do", () => {
  it("is said in plain words for the tools of Catervas, however the program names them", () => {
    for (const tool of ["mcp__catervas-workspace__list_artifacts", "catervas-workspace: list_artifacts", "mcp.catervas-workspace.list_artifacts"]) {
      expect(askedWords({ tool, toolKind: "other" })).toEqual({ does: "look through the workspace", exact: null });
    }
    expect(askedWords({ tool: "catervas-workspace: create_job", toolKind: "other" })).toEqual({ does: "make a job", exact: null });
    expect(askedWords({ tool: "catervas-workspace: update_job", toolKind: "other" })).toEqual({ does: "change a job that exists already", exact: null });
    expect(askedWords({ tool: "catervas-workspace: rewrite_artifact", toolKind: "other" })).toEqual({ does: "rewrite a page", exact: null });
    expect(askedWords({ tool: "catervas-workspace: some_new_tool", toolKind: "other" })).toEqual({ does: "use a tool of Catervas", exact: "some new tool" });
  });

  it("never takes another service for Catervas", () => {
    expect(askedWords({ tool: "catervas-tools: list_artifacts", toolKind: "other" })).toEqual({ does: "use the service", exact: "Catervas tools: list artifacts" });
    expect(askedWords({ tool: "mail: send_email", toolKind: "other" })).toEqual({ does: "use the service", exact: "Mail: send email" });
  });

  it("knows the tools with which an agent makes other agents", () => {
    expect(askedWords({ tool: "catervas-agents: save_agent", toolKind: "other" })).toEqual({ does: "make or change an agent", exact: null });
    expect(stepWords({ name: "mcp__catervas-agents__read_agents", toolKind: "other" })).toBe("Looked at the agents of the workspace");
  });

  it("holds the whole command and the whole path", () => {
    const command = `cd /tmp && ${"echo one && ".repeat(100)}rm -rf notes`;
    expect(askedWords({ tool: command, toolKind: "execute" })).toEqual({ does: "run this command", exact: command });
    // A command that looks like a tool of Catervas stays a command.
    expect(askedWords({ tool: "catervas-workspace: list_artifacts", toolKind: "execute" })).toEqual({ does: "run this command", exact: "catervas-workspace: list_artifacts" });
    expect(askedWords({ tool: "Write src/a.ts", toolKind: "edit" })).toEqual({ does: "write the file", exact: "src/a.ts" });
    expect(askedWords({ tool: "Edit src/my notes.md", toolKind: "edit" })).toEqual({ does: "change the file", exact: "src/my notes.md" });
    expect(askedWords({ tool: "Read /etc/hosts", toolKind: "read" })).toEqual({ does: "read the file", exact: "/etc/hosts" });
    expect(askedWords({ tool: 'grep -n "x" /etc', toolKind: "search" })).toEqual({ does: "search in files", exact: 'grep -n "x" /etc' });
    expect(askedWords({ tool: "Fetch https://example.com/a", toolKind: "fetch" })).toEqual({ does: "read the web page", exact: "https://example.com/a" });
    expect(askedWords({ tool: 'Search "northwind"', toolKind: "fetch" })).toEqual({ does: "search the web for", exact: '"northwind"' });
    expect(askedWords({ tool: "Edit files", toolKind: "edit" })).toEqual({ does: "change files", exact: null });
  });

  it("says what a yes to a plan does", () => {
    expect(askedWords({ tool: "Approve Plan", toolKind: "switch_mode" })).toEqual({ does: "begin the work of its plan", exact: null });
    expect(askedWords({ tool: "EnterPlanMode", toolKind: "switch_mode" })).toEqual({ does: "write a plan before it changes anything", exact: null });
  });

  it("keeps the words of Catervas itself, and of a program that says more than a name", () => {
    expect(askedWords({ tool: 'delete the page "Plan"', toolKind: "other" })).toBeNull();
    expect(askedWords({ tool: "Edit the settings of the server: all", toolKind: "other" })).toBeNull();
    expect(askedWords({ tool: "ToolSearch", toolKind: "other" })).toEqual({ does: "use the tool", exact: "ToolSearch" });
  });

  it("is one text for Discord and Slack", () => {
    expect(askedLine({ tool: "git status", toolKind: "execute" })).toBe("run this command: git status");
    expect(askedLine({ tool: "catervas-workspace: list_artifacts", toolKind: "other" })).toBe("look through the workspace");
    expect(askedLine({ tool: 'delete the page "Plan"' })).toBe('delete the page "Plan"');
  });
});

describe("what a step did", () => {
  it("is said in plain words for a tool that Claude Code names by its service", () => {
    expect(stepWords({ name: "catervas-workspace: create_artifact", toolKind: "other" })).toBe("Made an artifact");
    expect(stepWords({ name: "notion: notion-create-pages", toolKind: "other" })).toBe("Notion: create pages");
  });

  it("tells why the conversation got shorter", () => {
    expect(stepWords({ name: "Compact conversation", toolKind: "think" })).toBe("Shortened the conversation to make room");
  });
});

describe("the answers to a step", () => {
  const named = (label: string, kind = "allow_always") => ({ id: label, label, kind });
  const labels = (asked: Parameters<typeof plainAnswers>[1], ...options: { label: string; kind: string }[]) => plainAnswers(options, asked).map((each) => each.label);

  it("say what the agent can do after the plan", () => {
    const plan = { tool: "Approve Plan", toolKind: "switch_mode" as const };
    expect(labels(plan, named("Yes, and use auto mode"), named("Yes, and bypass permissions"), named("Yes, auto-accept edits"), named("Yes, manually approve edits", "allow_once"), named("No, keep planning", "reject_once"))).toEqual([
      "Yes, and Claude decides when to ask me",
      "Yes, and never ask me again",
      "Yes, and change files without a question",
      "Yes, and ask me before each change",
      "No, keep planning",
    ]);
    expect(labels(plan, named("Yes, clear context (45% used) and bypass permissions"))).toEqual(["Yes, forget the conversation so far (45% used), and never ask me again"]);
  });

  it("name the tool of Catervas that a lasting yes is for", () => {
    const lasting = named("Yes, and don't ask again for Create Job commands");
    expect(labels({ tool: "catervas-workspace: create_job", toolKind: "other" }, lasting)).toEqual(["Yes, and don't ask again when it wants to make a job"]);
    expect(labels({ tool: "Use a tool", toolName: "mcp__catervas-workspace__create_job", toolKind: "other" }, lasting)).toEqual(["Yes, and don't ask again when it wants to make a job"]);
  });

  it("stay as they are for everything else", () => {
    const options = [named("Yes, and use auto mode"), named("Yes, and don't ask again for npm test commands"), named("No", "reject_once")];
    expect(plainAnswers(options, { tool: "npm test", toolKind: "execute" })).toEqual(options);
  });
});
