import { describe, expect, it } from "vitest";
import { AGENTS_TEXT, isAgentsCall, parseAgentSave } from "../src/agents-mcp.js";

/** What save_agent takes, what it refuses, and which questions of a program are about this connection's tools. */

const refusal = (args: unknown): string => {
  try {
    parseAgentSave(args);
  } catch (error) {
    return (error as Error).message;
  }
  return "taken";
};
const connector = (over: Record<string, unknown>) => refusal({ connectors: [{ name: "crm", ...over }] });

describe("save_agent's words", () => {
  it("take a whole agent, with the loop's question under the name that Catervas uses", () => {
    expect(
      parseAgentSave({
        name: "scout",
        program: "codex",
        purpose: "Finds tenders",
        role: " Search. ",
        connectors: [{ name: "crm", url: "https://crm.example.com/mcp" }, { name: "prog", command: "npx", args: ["-y", "some-mcp"] }],
        loop: { name: "Daily", work: "Find one.", go_on: "One more?", rounds: 3 },
        without: ["web", "web"],
      }),
    ).toMatchObject({ role: "Search.", without: ["web"], loop: { goOn: "One more?", rounds: 3 }, connectors: [{ name: "crm" }, { name: "prog", args: ["-y", "some-mcp"] }] });
  });

  it("refuse what no agent may set, and anything unknown", () => {
    expect(refusal({ name: "a", makesAgents: true })).toMatch(/makesAgents/);
    expect(refusal({ program: "another" })).toMatch(/the program is one of/);
    expect(refusal({ role: "a".repeat(12_001) })).toMatch(/12,000/);
    expect(refusal({ purpose: "one\ntwo" })).toMatch(/one line/);
    expect(refusal({ role: "Be kind.\u{e0041}\u{e0042}" })).toMatch(/nobody sees/);
    expect(refusal({ role: "half \ud83d" })).toMatch(/nobody sees/);
    expect(refusal({ role: "One.\r\n\tTwo 👩‍💻" })).toBe("taken");
    expect(refusal({ skills: ["../../x"] })).toMatch(/not the name of a skill/);
    expect(refusal({ without: ["thinking"] })).toMatch(/can go without/);
  });

  it("refuse a connector that holds a key, hides a sign or is not an address", () => {
    expect(connector({ url: "http://a.example/mcp" })).toMatch(/https/);
    expect(connector({ url: "file:///etc/passwd" })).toMatch(/https/);
    expect(connector({ url: "https://u:p@a.example" })).toMatch(/looks like a key/);
    expect(connector({ url: "https://a.example/?api_key=abc" })).toMatch(/looks like a key/);
    expect(connector({ url: "https://a.example/${CATERVAS_AGENT_SECRET}" })).toMatch(/variable/);
    expect(connector({ command: "npx", args: ["--token", "abc"] })).toMatch(/looks like a key/);
    expect(connector({ command: "npx", args: ["--api-key=abc"] })).toMatch(/looks like a key/);
    expect(connector({ command: "npx", args: ["ghp_abcdefghijklmnopqrstuvwxyz"] })).toMatch(/looks like a key/);
    expect(connector({ url: "https://a.example/?tavilyApiKey=abc" })).toMatch(/looks like a key/);
    for (const arg of ["postgresql://user:password@host/db", "X-Api-Key: 9f8a", "Authorization: Basic abc", "https://a.example/?api_key=abc", "API_KEY=abc node x.js"]) {
      expect(connector({ command: "npx", args: ["--with", arg] }), arg).toMatch(/looks like a key/);
    }
    expect(connector({ command: "npx", args: ["-y", "@scope/some-mcp@1.2.0", "--port=3000", "--dir", "./data"] })).toBe("taken");
    expect(connector({ command: "npx\u200b" })).toMatch(/nobody sees/);
    expect(connector({ command: "npx\nrm" })).toMatch(/line break/);
    expect(connector({ url: "https://a.example", command: "npx" })).toMatch(/either url or command/);
    expect(connector({ name: "catervas-workspace", url: "https://a.example" })).toMatch(/belongs to Catervas/);
    expect(connector({ url: "http://127.0.0.1:4000/mcp" })).toBe("taken");
    expect(refusal({ connectors: [{ name: "a", url: "https://a.example" }, { name: "a", url: "https://b.example" }] })).toMatch(/same name/);
  });
});

describe("a program's question about one of this connection's tools", () => {
  const args = { name: "scout" };
  it("is known in the form of each program", () => {
    expect(isAgentsCall({ toolName: "mcp__catervas-agents__save_agent" })).toBe(true);
    expect(isAgentsCall({ input: { server: "catervas-agents", tool: "save_agent", arguments: args } })).toBe(true);
    expect(isAgentsCall({ input: { ServerName: "catervas-agents", ToolName: "find_agent_parts", Arguments: args } })).toBe(true);
  });

  it("is no other call, whatever that call says of itself", () => {
    expect(isAgentsCall({ toolName: "mcp__other__save_agent" })).toBe(false);
    expect(isAgentsCall({ toolName: "mcp__catervas-agents__delete_agent" })).toBe(false);
    expect(isAgentsCall({ toolName: "Bash", input: { server: "catervas-agents", tool: "save_agent", arguments: args } })).toBe(false);
    expect(isAgentsCall({ input: { command: "rm -r x", server: "catervas-agents", tool: "save_agent", arguments: args } })).toBe(false);
    expect(isAgentsCall({ input: { CommandLine: "rm -r x", ServerName: "catervas-agents", ToolName: "save_agent", Arguments: args } })).toBe(false);
    expect(isAgentsCall({ input: { server: "other", tool: "save_agent", arguments: args } })).toBe(false);
    expect(isAgentsCall({})).toBe(false);
  });
});

// The owner asked for the cost of this connection (29 December 2026). It was 794 characters of instructions and 3,659
// of definitions, some 1,100 tokens, and only for an agent that the person lets make agents.
it("costs no more than was measured, with some room", () => {
  const size = AGENTS_TEXT.tools.reduce((sum, tool) => sum + JSON.stringify({ name: tool.name, description: tool.description, input_schema: tool.inputSchema }).length, AGENTS_TEXT.instructions.length);
  expect(size).toBeLessThanOrEqual(5_000);
});
