import { describe, expect, it } from "vitest";
import { workspaceInstructions, workspaceTools } from "../src/workspace-mcp.js";
import { AGENTS_TEXT } from "../src/agents-mcp.js";
import { JOBS_TEXT } from "../src/jobs-mcp.js";

/*
 * Claude Code cuts what a connector says at fixed lengths, and the agent sees only the text before the cut
 * (code.claude.com/docs/en/mcp, "Tool search for MCP server authors", checked 2026-11-29): a connector's
 * instructions, and the description of a tool that loads at the start, at 4,096 characters; a tool found through
 * tool search at 16,384; and every tool before Claude Code v2.1.296 at 2,048. Until 29 November 2026 the
 * workspace connector's instructions ran to 17,218 characters, so an agent never read what came after the
 * paragraph on spreadsheets: the board, jobs, the goal, the calendar and email. These tests keep every connector
 * Catervas serves within the shortest of those limits.
 */
const INSTRUCTIONS_LIMIT = 4096;
const DESCRIPTION_LIMIT = 2048;

type Tool = { readonly name: string; readonly description: string; readonly inputSchema: unknown };
interface Connector {
  label: string;
  instructions: string;
  tools: readonly Tool[];
}

const CONNECTORS: Connector[] = [
  { label: "catervas-workspace", instructions: workspaceInstructions(), tools: workspaceTools() as readonly Tool[] },
  { label: "catervas-jobs", instructions: JOBS_TEXT.instructions(false), tools: JOBS_TEXT.tools(false) as readonly Tool[] },
  { label: "catervas-jobs (loops)", instructions: JOBS_TEXT.instructions(true), tools: JOBS_TEXT.tools(true) as readonly Tool[] },
  { label: "catervas-agents", instructions: AGENTS_TEXT.instructions, tools: AGENTS_TEXT.tools as readonly Tool[] },
];

/** The names of a connector's tools and of their arguments, which its instructions may mention. */
function knownWords(connector: Connector): Set<string> {
  const words = new Set<string>();
  for (const tool of connector.tools) {
    words.add(tool.name);
    const properties = (tool.inputSchema as { properties?: Record<string, unknown> } | undefined)?.properties ?? {};
    for (const name of Object.keys(properties)) words.add(name);
  }
  return words;
}

describe("what each connector Catervas serves tells an agent", () => {
  it.each(CONNECTORS.map((each) => [each.label, each] as const))("fits within Claude Code's limits: %s", (_label, connector) => {
    expect(connector.instructions.length).toBeLessThanOrEqual(INSTRUCTIONS_LIMIT);
    const tooLong = connector.tools.filter((tool) => tool.description.length > DESCRIPTION_LIMIT).map((tool) => `${tool.name} (${tool.description.length})`);
    expect(tooLong).toEqual([]);
  });

  it.each(CONNECTORS.map((each) => [each.label, each] as const))("names only tools it has: %s", (_label, connector) => {
    // A word such as create_page in the instructions must be one of the connector's own tools or their arguments,
    // or a tool of another Catervas connector that the instructions name as being there.
    const elsewhere = new Set(["finish_step", "save_loop", "list_loops", "hand_to_agent"]);
    const known = knownWords(connector);
    const named = [...connector.instructions.matchAll(/\b[a-z]+(?:_[a-z]+)+\b/g)].map((match) => match[0]);
    expect(named.filter((word) => !known.has(word) && !elsewhere.has(word))).toEqual([]);
  });

  it("send an agent in a workspace to the tools for every kind of request", () => {
    const text = workspaceInstructions();
    // The artifact tools come first (plan "Artifacts", 19 December 2026), and the older page tools are named as still working.
    for (const tool of ["create_artifact", "read_artifact", "edit_artifact", "rewrite_artifact", "list_artifacts", "search_pages", "create_page", "edit_page", "give_file", "add_request", "settle_request", "ask_the_person", "ask_in_chat", "create_job", "read_goal", "report_goal"]) {
      expect(text).toContain(tool);
    }
  });

  // User test, 29 December 2026: every tool waited behind Claude Code's tool search, and an agent looked for a document
  // with find and git clone. A few tools are there from the start. Each call to the model carries them, so they stay few.
  it("shows Claude Code a few tools from the start, and keeps them short", () => {
    const first = (others?: boolean) => ((workspaceTools as (others?: boolean) => readonly Tool[])(others) as readonly (Tool & { _meta?: Record<string, unknown> })[]).filter((tool) => tool._meta?.["anthropic/alwaysLoad"] === true);
    expect(first().map((tool) => tool.name).sort()).toEqual(["add_request", "search_pages", "settle_request"]);
    // Only where there is another agent to give work to.
    expect(first(true).map((tool) => tool.name).sort()).toEqual(["add_request", "hand_to_agent", "search_pages", "settle_request"]);
    expect(first(true).reduce((words, tool) => words + JSON.stringify(tool).split(/\s+/).length, 0)).toBeLessThanOrEqual(620);
  });

  // Owner, 25 December 2026: an agent asked to change a document sometimes made a second one, although every document
  // keeps its versions.
  it("send an agent that is asked to change a document to that same document, never to a new one", () => {
    expect(workspaceInstructions()).toContain("Asked to change a document: change that same one, never make a new one or a copy, unless the person asks for that.");
    const tools = workspaceTools() as readonly Tool[];
    const create = tools.find((tool) => tool.name === "create_artifact")!.description;
    expect(create).toContain("Never use it to change a document that exists: use edit_artifact or rewrite_artifact, which keep its earlier versions.");
    const createPage = tools.find((tool) => tool.name === "create_page")!.description;
    expect(createPage).toContain("Never use it to change a page that exists: use edit_page or write_page, which keep its earlier versions.");
  });

  // Owner, 28 December 2026: agents still made a document for most analyses, tests and features, because no text said
  // that a new artifact needs a request. The rule opens each description, where the agent reads it before the call.
  it("make a new artifact only when the person's own words ask for one", () => {
    expect(workspaceInstructions()).toContain("Make a new artifact only when the person's own words ask for one.");
    const tools = workspaceTools() as readonly Tool[];
    for (const name of ["create_artifact", "create_page"]) {
      const description = tools.find((tool) => tool.name === name)!.description;
      expect(description).toMatch(/^Only when the person's own words ask for a new (artifact|page)/);
      expect(description).toContain("A request to analyze, audit, test, research, plan or build is not one: answer in your reply");
    }
  });

  it("send an agent to a guide that covers the subject before it makes a new one", () => {
    const tools = workspaceTools() as readonly Tool[];
    const description = tools.find((tool) => tool.name === "create_guide")!.description;
    expect(description).toMatch(/^First look with list_guides or search_pages for a guide that covers the subject, and change that one\./);
  });

  it("send an agent to the artifact tools for a design system", () => {
    const text = workspaceInstructions();
    expect(text).toContain("- Before you design a site, app or screen: read its design system with read_artifact, and fill gaps with edit_artifact.");
  });

  it("explains how to keep a list in a page", () => {
    expect(workspaceInstructions()).toContain("a table in a page");
  });
});
