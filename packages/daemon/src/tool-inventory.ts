/**
 * The inventory of the system tools an agent is given (MVP epic, card kcard_06a2251968): for every tool the workspace,
 * jobs connections expose, which part of Catervas owns it, what it is for, and whether it is kept,
 * combined into another or retired, with the replacement. It is read from the tools themselves, so a tool cannot be
 * added without an owner and a disposition, and a tool cannot be retired while a saved job, a skill or an agent's
 * instructions still call it.
 */
import { JOBS_TEXT } from "./jobs-mcp.js";
import type { McpTool } from "./mcp-server.js";
import { REMOVED_TOOLS, workspaceTools } from "./workspace-mcp.js";

export type Disposition = "keep" | "combine" | "retire";

export interface ToolEntry {
  name: string;
  /** The connection that offers it. */
  connection: "catervas-workspace" | "catervas-jobs";
  /** The part of Catervas that owns it. */
  owner: string;
  /** What it is for: the first sentence of its own description. */
  purpose: string;
  disposition: Disposition;
  /** For combine and retire: what to use instead. */
  replacement?: string;
  /** True while a tool marked retire or combine is still offered, until its callers are moved. */
  stillExposed: boolean;
}

const OWNERS: readonly [RegExp, string][] = [
  [/^personal_mail$/, "Personal email"],
  [/_request(s)?$|^hand_to_agent$/, "Threads"],
  // Documents and design systems, through one set of tools (plan "Artifacts", 19 December 2026).
  [/artifact/, "Artifacts"],
  // Pages for agents, in the Context center (owner, 20 December 2026).
  [/guide/, "Context center"],
  [/design_system/, "Design System"],
  // What an agent made for other agents, on the shelf of the machine (owner, 23 December 2026).
  [/skill/, "Skills & Connectors"],
  [/goal/, "Goal"],
  [/run_context|run_status|evidence|deliver_run|_repair|_improvement|_deployment|_recovery/, "Software factory"],
  [/job|loop|finish_step/, "Jobs"],
  // Whiteboards and spreadsheets left Catervas; their old tools stay in the table only as retired.
  [/whiteboard|diagram/, "Whiteboard"],
  [/board_card|epic|task|column|finish_task|blocker/, "Board"],
  [/table|field|records|spreadsheet/, "Spreadsheets"],
  [/chat|^give_file$|^ask_|sign_in/, "Conversation with the person"],
  [/page|knowledge|folder|item|search_pages/, "Pages and knowledge"],
  [/overview/, "Workspace overview"],
];

export const ownerOf = (name: string): string => OWNERS.find(([pattern]) => pattern.test(name))?.[1] ?? "Unowned";

const firstSentence = (text: string): string => (text.replace(/\s+/g, " ").trim().match(/^.*?[.!?](?=\s|$)/)?.[0] ?? text).slice(0, 200);

/**
 * Tools that are still offered but to be combined or retired, with what replaces them. Nothing is retired on a guess:
 * retiring one means adding it here first, and it stays offered until no saved job, skill or instructions name it.
 * The older page and Design System tools are combined into the artifact tools (plan "Artifacts", 19 December 2026),
 * and keep working until their callers are moved; set_page_emoji and comment_on_design_system have no artifact tool.
 */
const combine = (replacement: string) => ({ disposition: "combine" as const, replacement });
export const PLANNED: Readonly<Record<string, { disposition: "combine" | "retire"; replacement: string }>> = {
  list_items: combine("list_artifacts"),
  create_page: combine("create_artifact"),
  read_page: combine("read_artifact"),
  read_design_system: combine("read_artifact"),
  edit_page: combine("edit_artifact"),
  append_to_page: combine('edit_artifact with "append"'),
  write_design_system: combine("edit_artifact, and create_artifact for a new design system"),
  write_page: combine("rewrite_artifact"),
  rename_item: combine("rename_artifact"),
  move_page: combine("move_artifact"),
  delete_item: combine("delete_artifact"),
  undelete_page: combine('delete_artifact with "restore"'),
  list_page_versions: combine("artifact_versions"),
  restore_page_version: combine('artifact_versions with "restore"'),
};

export function toolInventory(): ToolEntry[] {
  const exposed: { tool: McpTool; connection: ToolEntry["connection"] }[] = [
    ...workspaceTools({ goal: true, threads: true, designSystem: true }).map((tool) => ({ tool, connection: "catervas-workspace" as const })),
    ...JOBS_TEXT.tools(true).map((tool) => ({ tool, connection: "catervas-jobs" as const })),
  ];
  return exposed.map(({ tool, connection }) => {
    const planned = PLANNED[tool.name];
    return {
      name: tool.name,
      connection,
      owner: ownerOf(tool.name),
      purpose: firstSentence(tool.description),
      disposition: planned?.disposition ?? "keep",
      ...(planned && { replacement: planned.replacement }),
      stillExposed: true,
    };
  });
}

/** The tools that are gone, each with the sentence that tells what to use instead. They stay in the table as retired. */
export function retiredTools(): ToolEntry[] {
  return Object.entries(REMOVED_TOOLS).map(([name, instead]) => ({
    name,
    connection: "catervas-workspace",
    owner: ownerOf(name),
    purpose: "Retired.",
    disposition: "retire",
    replacement: instead,
    stillExposed: false,
  }));
}

/** A place that may call a tool: a saved job's steps, a skill, an agent's instructions. */
export interface Caller {
  where: string;
  text: string;
}

/**
 * What stops a retirement: the callers that still name a tool that is to be combined or retired and is still
 * offered. The retirement may go ahead only when this is empty, and the answer names where each call is.
 */
export function retirementBlockers(inventory: readonly ToolEntry[], callers: readonly Caller[]): { tool: string; where: string; replacement: string }[] {
  const blockers: { tool: string; where: string; replacement: string }[] = [];
  for (const entry of inventory) {
    if (entry.disposition === "keep" || !entry.stillExposed) continue;
    const word = new RegExp(`(^|[^A-Za-z0-9_])${entry.name}([^A-Za-z0-9_]|$)`);
    for (const caller of callers) if (word.test(caller.text)) blockers.push({ tool: entry.name, where: caller.where, replacement: entry.replacement ?? "" });
  }
  return blockers;
}
