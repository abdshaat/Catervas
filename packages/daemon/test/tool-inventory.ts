/**
 * The inventory of the system tools an agent is given: for every tool the workspace, jobs and agents connections expose,
 * which part of Catervas owns it and what it is for. It is read from the tools themselves, so a tool cannot be added
 * without an owner.
 */
import { AGENTS_TEXT } from "../src/agents-mcp.js";
import { JOBS_TEXT } from "../src/jobs-mcp.js";
import type { McpTool } from "../src/mcp-server.js";
import { REMOVED_TOOLS, workspaceTools } from "../src/workspace-mcp.js";

export interface ToolEntry {
  name: string;
  /** The connection that offers it. */
  connection: "catervas-workspace" | "catervas-jobs" | "catervas-agents";
  /** The part of Catervas that owns it. */
  owner: string;
  /** What it is for: the first sentence of its own description. */
  purpose: string;
}

const OWNERS: readonly [RegExp, string][] = [
  [/_request(s)?$|^hand_to_agent$/, "Threads"],
  // Documents and design systems, through one set of tools (plan "Artifacts", 19 December 2026).
  [/artifact/, "Artifacts"],
  // Agents that an agent makes for one job (owner, 29 December 2026).
  [/^(read_agents|find_agent_parts|save_agent)$/, "Agents"],
  // Pages and lessons for agents, in the Context center (owner, 20 December 2026).
  [/guide|context_change/, "Context center"],
  [/design_system/, "Design System"],
  // What an agent made for other agents, on the shelf of the machine (owner, 23 December 2026).
  [/skill/, "Skills"],
  [/code_review/, "Code review"],
  [/goal/, "Goal"],
  [/job|loop|finish_step/, "Jobs"],
  [/chat|^give_file$|^ask_|sign_in/, "Conversation with the person"],
  [/page|knowledge|folder|item|search_pages/, "Pages and knowledge"],
  [/overview/, "Workspace overview"],
];

export const ownerOf = (name: string): string => OWNERS.find(([pattern]) => pattern.test(name))?.[1] ?? "Unowned";

const firstSentence = (text: string): string => (text.replace(/\s+/g, " ").trim().match(/^.*?[.!?](?=\s|$)/)?.[0] ?? text).slice(0, 200);

export function toolInventory(): ToolEntry[] {
  const exposed: { tool: McpTool; connection: ToolEntry["connection"] }[] = [
    ...workspaceTools().map((tool) => ({ tool, connection: "catervas-workspace" as const })),
    ...JOBS_TEXT.tools(true).map((tool) => ({ tool, connection: "catervas-jobs" as const })),
    ...AGENTS_TEXT.tools.map((tool) => ({ tool, connection: "catervas-agents" as const })),
  ];
  return exposed.map(({ tool, connection }) => ({ name: tool.name, connection, owner: ownerOf(tool.name), purpose: firstSentence(tool.description) }));
}

/** The tools that are gone, each with the sentence that tells what to use instead. */
export function retiredTools(): { name: string; replacement: string }[] {
  return Object.entries(REMOVED_TOOLS).map(([name, replacement]) => ({ name, replacement }));
}
