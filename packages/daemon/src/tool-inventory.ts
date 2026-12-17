/**
 * The inventory of the system tools Cato is given (MVP epic, card kcard_06a2251968): for every tool the workspace,
 * jobs and whiteboard connections expose, which part of Catervas owns it, what it is for, and whether it is kept,
 * combined into another or retired, with the replacement. It is read from the tools themselves, so a tool cannot be
 * added without an owner and a disposition, and a tool cannot be retired while a saved job, a skill or an agent's
 * instructions still call it.
 */
import { JOBS_TEXT } from "./jobs-mcp.js";
import type { McpTool } from "./mcp-server.js";
import { WHITEBOARD_TEXT } from "./whiteboard-mcp.js";
import { REMOVED_TOOLS, workspaceTools } from "./workspace-mcp.js";

export type Disposition = "keep" | "combine" | "retire";

export interface ToolEntry {
  name: string;
  /** The connection that offers it. */
  connection: "catervas-workspace" | "catervas-jobs" | "catervas-whiteboard";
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
  [/(^|_)(email|emails|domain)(_|$)|^(send|write|reply_to)_email$|^change_email_draft$|^delete_email_draft$/, "Mailbox"],
  [/design_system/, "Design System"],
  [/goal/, "Goal"],
  [/run_context|run_status|evidence|deliver_run|_repair|_improvement|_deployment|_recovery/, "Software factory"],
  [/job|loop|finish_step/, "Jobs"],
  [/whiteboard|diagram/, "Whiteboard"],
  [/board_card|epic|task|column|finish_task|blocker|ask_the_person/, "Board"],
  [/table|field|records|spreadsheet/, "Spreadsheets"],
  [/chat|^give_file$|^ask_|sign_in/, "Conversation with the person"],
  [/page|knowledge|folder|item|search_pages/, "Pages and knowledge"],
  [/overview/, "Workspace overview"],
];

export const ownerOf = (name: string): string => OWNERS.find(([pattern]) => pattern.test(name))?.[1] ?? "Unowned";

const firstSentence = (text: string): string => (text.replace(/\s+/g, " ").trim().match(/^.*?[.!?](?=\s|$)/)?.[0] ?? text).slice(0, 200);

/**
 * Tools that are still offered but to be combined or retired, with what replaces them. Empty until a compatibility
 * test of each caller exists: nothing is retired on a guess. Retiring one means adding it here first.
 */
export const PLANNED: Readonly<Record<string, { disposition: "combine" | "retire"; replacement: string }>> = {};

export function toolInventory(): ToolEntry[] {
  const exposed: { tool: McpTool; connection: ToolEntry["connection"] }[] = [
    ...workspaceTools({ goal: true, mail: true, domainMail: true, designSystem: true, factory: true }).map((tool) => ({ tool, connection: "catervas-workspace" as const })),
    ...JOBS_TEXT.tools(true).map((tool) => ({ tool, connection: "catervas-jobs" as const })),
    ...WHITEBOARD_TEXT.tools().map((tool) => ({ tool, connection: "catervas-whiteboard" as const })),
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
