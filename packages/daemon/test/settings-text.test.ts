import { describe, expect, it } from "vitest";
import { tomlProblem, yamlProblem } from "../src/settings-text.js";

describe("checking a TOML settings file before it is saved", () => {
  it("passes what Codex's own settings look like", () => {
    const codex = [
      "# Codex settings for this agent",
      'model = "gpt-5-codex"',
      'approval_policy = "on-request"',
      "",
      "[mcp_servers.catervas-workspace]",
      'url = "http://127.0.0.1:21040/mcp" # the workspace',
      'env = { TOKEN_NAME = "x", OTHER = "a # not a comment" }',
      "args = [",
      '  "--one",',
      '  "--two",',
      "]",
      '[[profiles]]',
      'name = "fast"',
      'notes = """',
      "several lines",
      "with = signs and [brackets",
      '"""',
    ].join("\n");
    expect(tomlProblem(codex)).toBeNull();
  });

  it("refuses the mistakes that would stop Codex from starting", () => {
    expect(tomlProblem('model = "gpt\nsandbox = 1')).toMatch(/quotation on line 1 is not closed/);
    expect(tomlProblem("just some words")).toMatch(/line 1 is neither a heading/);
    expect(tomlProblem("args = [\n  1,\n")).toMatch(/opened and never closed/);
    expect(tomlProblem("model =")).toMatch(/no value/);
    expect(tomlProblem("a = 1]")).toMatch(/never opened/);
    expect(tomlProblem('x = """\nnever closed')).toMatch(/triple quotes/);
  });
});

describe("checking a YAML settings file before it is saved", () => {
  it("passes what a program's own settings look like", () => {
    const settings = [
      "model:",
      "  provider: openrouter",
      '  name: "anthropic/claude" # chosen in setup',
      "toolsets:",
      "  - web",
      "  - terminal",
      "notes: |",
      "  A tab\tinside a block of text is allowed.",
      "after: true",
    ].join("\n");
    expect(yamlProblem(settings)).toBeNull();
  });

  it("refuses a tab used to indent, and a quotation left open", () => {
    expect(yamlProblem("model:\n\tprovider: x")).toMatch(/line 2 is indented with a tab/);
    expect(yamlProblem('name: "open')).toMatch(/quotation on line 1 is not closed/);
  });
});
