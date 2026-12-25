import { describe, expect, it } from "vitest";
import { workspaceInstructions, workspaceTools, type WorkspaceOffers } from "../src/workspace-mcp.js";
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

const OFFERS: WorkspaceOffers[] = [];
for (const goal of [false, true]) OFFERS.push({ goal });
// The largest a workspace connection gets: every part offered.
OFFERS.push({ goal: true, threads: true, designSystem: true, context: true });

const CONNECTORS: Connector[] = [
  ...OFFERS.map((offers) => ({
    label: `catervas-workspace (${Object.entries(offers).filter(([, on]) => on).map(([name]) => name).join(", ") || "base"})`,
    instructions: workspaceInstructions(offers),
    tools: workspaceTools(offers) as readonly Tool[],
  })),
  { label: "catervas-jobs", instructions: JOBS_TEXT.instructions(false), tools: JOBS_TEXT.tools(false) as readonly Tool[] },
  { label: "catervas-jobs (loops)", instructions: JOBS_TEXT.instructions(true), tools: JOBS_TEXT.tools(true) as readonly Tool[] },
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
    const elsewhere = new Set(["finish_step", "save_loop", "list_loops"]);
    const known = knownWords(connector);
    const named = [...connector.instructions.matchAll(/\b[a-z]+(?:_[a-z]+)+\b/g)].map((match) => match[0]);
    expect(named.filter((word) => !known.has(word) && !elsewhere.has(word))).toEqual([]);
  });

  it("send an agent in a workspace to the tools for every kind of request, even in the shortest form", () => {
    const text = workspaceInstructions({ goal: true, threads: true });
    // The artifact tools come first (plan "Artifacts", 19 December 2026), and the older page tools are named as still working.
    for (const tool of ["create_artifact", "read_artifact", "edit_artifact", "rewrite_artifact", "list_artifacts", "search_pages", "create_page", "edit_page", "give_file", "add_request", "settle_request", "ask_the_person", "ask_in_chat", "create_job", "read_goal", "report_goal"]) {
      expect(text).toContain(tool);
    }
    // The calendar and the mailbox left Catervas (29 November and 16 December 2026), and the goal is named only where offered.
    expect(text).not.toMatch(/calendar|email|mailbox/i);
    const base = workspaceInstructions({ goal: false });
    expect(base).not.toMatch(/calendar|email|goal/i);
  });

  // Owner, 25 December 2026: an agent asked to change a document sometimes made a second one, although every document
  // keeps its versions.
  it("send an agent that is asked to change a document to that same document, never to a new one", () => {
    for (const offers of OFFERS) {
      expect(workspaceInstructions(offers)).toContain("Asked to change a document: change that same one, never make a new one or a copy, unless the person asks for that.");
      const tools = workspaceTools(offers) as readonly Tool[];
      const create = tools.find((tool) => tool.name === "create_artifact")!.description;
      expect(create).toContain("Never use it to change a document that exists: use edit_artifact or rewrite_artifact, which keep its earlier versions.");
      const createPage = tools.find((tool) => tool.name === "create_page")!.description;
      expect(createPage).toContain("Never use it to change a page that exists: use edit_page or write_page, which keep its earlier versions.");
    }
  });

  it("send an agent to the artifact tools for a design system, where the Design System is offered", () => {
    const text = workspaceInstructions({ goal: true, designSystem: true });
    expect(text).toContain("- Before you design a site, app or screen: read its design system with read_artifact, and fill gaps with edit_artifact.");
    // Where the host offers no Design System, the instructions name no design system at all.
    expect(workspaceInstructions({ goal: true })).not.toMatch(/design system/i);
  });

  it("send an agent to no spreadsheet, folder or whiteboard, which left Catervas", () => {
    // A list to keep track of goes in a table in a page instead.
    for (const offers of OFFERS) {
      const text = workspaceInstructions(offers);
      expect(text).not.toMatch(/spreadsheet|whiteboard|folder path|create_folder|draw_diagram/i);
      expect(text).toContain("a table in a page");
    }
  });
});
