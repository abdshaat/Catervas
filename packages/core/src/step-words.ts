import type { ToolKind } from "./events.js";
import { connectorTool } from "./outside-links.js";

/*
 * What a step of an agent is, in plain words: what it did ("Made a page"), and what it asks to do ("make a page").
 */

/**
 * What Catervas's own tools do, in plain words. The tools of slides and creatives (13 December 2026), and of
 * spreadsheets and whiteboards (December 2026), left Catervas, but they stay here so that an older conversation still
 * says in plain words what its agent did.
 */
const OWN_TOOL_WORDS: Record<string, string> = {
  // The artifact tools (Artifacts phase 2), one set for pages and design systems.
  list_artifacts: "Looked through the workspace",
  create_artifact: "Made an artifact",
  read_artifact: "Read an artifact",
  edit_artifact: "Changed an artifact",
  rewrite_artifact: "Rewrote a page",
  rename_artifact: "Renamed something in the workspace",
  move_artifact: "Moved something in the workspace",
  delete_artifact: "Deleted or brought back something in the workspace",
  artifact_versions: "Looked at an artifact's versions",
  create_page: "Made a page",
  write_page: "Rewrote a page",
  edit_page: "Changed a page",
  append_to_page: "Added to a page",
  read_page: "Read a page",
  move_page: "Moved a page",
  set_page_emoji: "Gave a page an emoji",
  restore_page_version: "Brought back an earlier version of a page",
  undelete_page: "Brought back a deleted page",
  create_spreadsheet: "Made a spreadsheet",
  read_table: "Read a spreadsheet",
  add_records: "Added rows to a spreadsheet",
  update_records: "Changed rows of a spreadsheet",
  delete_records: "Deleted rows of a spreadsheet",
  add_field: "Added a column to a spreadsheet",
  change_field: "Changed a column of a spreadsheet",
  add_table: "Added a table to a spreadsheet",
  create_design: "Made slides or a creative",
  read_design: "Looked at slides or a creative",
  add_slide: "Added a slide",
  change_slide: "Changed a slide",
  delete_slide: "Deleted a slide",
  add_pieces: "Added to a slide",
  change_pieces: "Changed a slide",
  delete_pieces: "Took something off a slide",
  add_picture: "Added a picture",
  give_file: "Gave you a file",
  export_page: "Gave you an artifact as a file",
  show_in_chat: "Showed you something in the workspace",
  ask_the_person: "Asked you a question",
  ask_in_chat: "Asked you a question",
  ask_to_sign_in: "Asked you to sign in",
  add_skill: "Shared a skill",
  list_items: "Looked through the workspace",
  rename_item: "Renamed something in the workspace",
  delete_item: "Deleted something in the workspace",
  read_task_board: "Read the board",
  create_board_card: "Added a card to the board",
  move_board_card: "Moved a card on the board",
  comment_on_board_card: "Commented on a card",
  create_board_column: "Added a column to the board",
  read_board_card: "Read a card",
  change_board_card: "Changed a card",
  draw_diagram: "Drew on a whiteboard",
  add_request: "Recorded your request",
  settle_request: "Settled your request",
  close_request: "Closed a request",
  reopen_request: "Opened a request again",
  link_pull_request: "Linked a pull request to your request",
  read_requests: "Read the requests of the thread",
  review_request: "Looked for new facts to keep",
  no_new_request: "Went on with the open request",
  create_guide: "Wrote a guide",
  list_guides: "Looked through the guides",
  move_guide: "Moved a guide",
  add_knowledge: "Kept a fact for later",
  propose_context_change: "Proposed a change of a guide",
  read_workspace_overview: "Looked at the workspace",
  read_goal: "Read the goal of the workspace",
  report_goal: "Said how the goal stands",
  hand_to_agent: "Gave work to another agent",
  create_job: "Made a job",
  update_job: "Changed a job",
  read_job: "Read a job",
  list_jobs: "Looked through the jobs",
  delete_job: "Asked to delete a job",
  search_pages: "Searched the workspace",
  read_design_system: "Read a design system",
  write_design_system: "Changed a design system",
  comment_on_design_system: "Commented on a design system",
  list_page_versions: "Looked at the versions of a page",
  finish_step: "Finished a step of the job",
  read_agents: "Looked at the agents of the workspace",
  find_agent_parts: "Looked up what an agent can be made of",
  save_agent: "Made or changed an agent",
};

/** The first word of what a tool did, as it asks to do it: "Made a page" is "make a page". */
const TO_DO: Record<string, string> = {
  Looked: "look", Made: "make", Read: "read", Changed: "change", Rewrote: "rewrite", Renamed: "rename", Moved: "move", Added: "add",
  Gave: "give", Deleted: "delete", Showed: "show", Asked: "ask", Shared: "share", Commented: "comment", Drew: "draw", Recorded: "record", Settled: "settle",
  Closed: "close", Opened: "open", Linked: "link", Went: "go", Wrote: "write", Kept: "keep", Proposed: "propose", Said: "say", Searched: "search",
  Finished: "finish", Brought: "bring", Took: "take",
};
/** Where that is not enough: the person must know that the job is there already, and what a yes deletes. */
const ASKS_TO: Record<string, string> = {
  update_job: "change a job that exists already",
  delete_job: "delete a job",
  delete_artifact: "delete or bring back something in the workspace",
  save_agent: "make or change an agent",
};

/** What a tool of Catervas asks to do, such as "make a page", or null for one that this table does not know. */
function ownToDo(tool: string): string | null {
  if (Object.hasOwn(ASKS_TO, tool)) return ASKS_TO[tool]!;
  if (!Object.hasOwn(OWN_TOOL_WORDS, tool)) return null;
  const [first, ...rest] = OWN_TOOL_WORDS[tool]!.split(" ");
  return [TO_DO[first!] ?? first!.toLowerCase(), ...rest].join(" ");
}

/** The connectors of Catervas itself. Another one can have a name that begins the same. */
const OWN = new Set(["catervas-workspace", "catervas-jobs", "catervas-agents"]);

/** The name of a tool of Catervas, from the name that the program gives or shows, or null for any other step. */
export function ownTool(name: string): string | null {
  const named = connectorTool(name);
  return named !== null && OWN.has(named.connector) ? named.tool : null;
}

/** Whether a tool of Catervas only reads. */
export const onlyReads = (tool: string): boolean => /^(?:list|read|search)_/.test(tool) || tool === "artifact_versions";

/** "notion-create-pages" of the connector "notion" is "Notion: create pages". */
function connectorWords(connector: string, tool: string): string {
  const title = connector.replace(/[-_]+/g, " ").replace(/^\w/, (letter) => letter.toUpperCase());
  const prefix = new RegExp(`^${connector.replace(/[^\w]/g, ".")}[-_]`, "i");
  const words = tool.replace(prefix, "").replace(/^API[-_]/, "").replace(/[-_]+/g, " ").toLowerCase();
  return `${title}: ${words}`;
}

/** What a tool call did, in plain words, from the name the harness gave it. */
export function stepWords(tool: { name: string; toolKind: ToolKind }): string {
  const name = tool.name.trim();
  const named = connectorTool(name);
  if (named) {
    if (named.connector.startsWith("catervas-")) return OWN_TOOL_WORDS[named.tool] ?? named.tool.replace(/_/g, " ").replace(/^\w/, (letter) => letter.toUpperCase());
    return connectorWords(named.connector, named.tool);
  }
  // A harness that names a Catervas tool by its own name alone.
  if (Object.hasOwn(OWN_TOOL_WORDS, name)) return OWN_TOOL_WORDS[name]!;
  const skill = /^(?:Load skill|Skill):\s*(.+)$/i.exec(name);
  if (skill) return `Used the skill ${skill[1]}`;
  const search = /^Search\s+"?(\S.*?)"?$/i.exec(name);
  if (tool.toolKind === "fetch" && search) return `Searched the web for "${search[1]}"`;
  if (tool.toolKind === "fetch" && /^web search$/i.test(name)) return "Searched the web";
  const fetched = /^Fetch\s+(\S+)/i.exec(name);
  if (tool.toolKind === "fetch" && fetched) {
    try {
      return `Read a web page on ${new URL(fetched[1]!).hostname.replace(/^www\./, "")}`;
    } catch {
      return "Read a web page";
    }
  }
  if (tool.toolKind === "execute") return "Ran a command";
  if (name === "Compact conversation") return "Shortened the conversation to make room";
  if (tool.toolKind === "switch_mode") return /^EnterPlanMode$/.test(name) ? "Began a plan" : /^(Approve Plan|Exited Plan Mode)$/.test(name) ? "Began the work of its plan" : name;
  if (/^(Task|Agent)$/.test(name)) return "Asked a helper";
  if (/^ToolSearch$/.test(name)) return "Looked up a tool";
  if (/^Preparing/.test(name)) return "Prepared a file";
  const firstLine = name.split("\n")[0]!;
  return firstLine.length > 80 ? `${firstLine.slice(0, 79)}…` : firstLine;
}

/** A step that waits for the person's yes: what it does, and exactly what it does that with. */
export interface AskedWords {
  does: string;
  exact: string | null;
}

/** What the agent asks to do, after "wants to". Null when the program's own words say it. */
export function askedWords({ tool, toolKind }: { tool: string; toolKind?: ToolKind | undefined }): AskedWords | null {
  const name = tool.trim();
  // First, because a command can have any words, those of a tool too. It is never shortened.
  if (toolKind === "execute") return { does: "run this command", exact: tool };
  const own = ownTool(name);
  if (own !== null) {
    const does = ownToDo(own);
    return does === null ? { does: "use a tool of Catervas", exact: own.replace(/_/g, " ") } : { does, exact: null };
  }
  const named = connectorTool(name);
  if (named) return { does: "use the service", exact: connectorWords(named.connector, named.tool) };
  const [, first = "", rest = ""] = /^(\S+)\s+(\S[^]*)$/.exec(name) ?? [];
  switch (toolKind) {
    case "switch_mode":
      return name === "Approve Plan" ? { does: "begin the work of its plan", exact: null } : name === "EnterPlanMode" ? { does: "write a plan before it changes anything", exact: null } : null;
    case "edit":
      if (/^(?:edit|editing|change|update) files$/i.test(name)) return { does: "change files", exact: null };
      if (/^(?:write|create)$/i.test(first)) return { does: "write the file", exact: rest };
      return /^(?:edit|update|change)$/i.test(first) ? { does: "change the file", exact: rest } : null;
    case "read":
      return /^read$/i.test(first) ? { does: "read the file", exact: rest } : null;
    case "search":
      return { does: "search in files", exact: name };
    case "fetch":
      return /^fetch$/i.test(first) ? { does: "read the web page", exact: rest } : /^search$/i.test(first) ? { does: "search the web for", exact: rest } : null;
  }
  const skill = /^(?:Load skill|Skill):\s*(.+)$/i.exec(name);
  if (skill) return { does: "use the skill", exact: skill[1]! };
  // The name of a tool alone, such as "ToolSearch" or "web_run".
  return /^\w+$/.test(name) && /[A-Z_]/.test(name.slice(1)) ? { does: "use the tool", exact: name } : null;
}

/** The same in one text, for a place without a second style of letters. */
export function askedLine(asked: { tool: string; toolKind?: ToolKind | undefined }): string {
  const words = askedWords(asked);
  return words === null ? asked.tool : words.exact === null ? words.does : `${words.does}: ${words.exact}`;
}

/** What Claude Code calls the ways to work after a plan, and what each one lets the agent do. */
const AFTER_PLAN: Record<string, string> = {
  "use auto mode": "Claude decides when to ask me",
  "bypass permissions": "never ask me again",
  "auto-accept edits": "change files without a question",
  "manually approve edits": "ask me before each change",
};

/** The answers of the agent's program in plain words. What each one allows stays the same. */
export function plainAnswers<T extends { label: string; kind: string }>(options: readonly T[], asked: { tool: string; toolName?: string | undefined; toolKind?: ToolKind | undefined }): T[] {
  const words = (label: string): string => {
    if (asked.toolKind === "switch_mode") {
      const [, clears, used = "", way = ""] = /^Yes,(?: (clear context)( \([^)]*\))? and| and)? (.+)$/.exec(label) ?? [];
      const plain = AFTER_PLAN[way];
      return plain === undefined ? label : clears ? `Yes, forget the conversation so far${used}, and ${plain}` : `Yes, and ${plain}`;
    }
    const own = asked.toolKind === "execute" ? null : (ownTool(asked.toolName ?? "") ?? ownTool(asked.tool));
    const does = own === null ? null : ownToDo(own);
    return does !== null && /^Yes, and don't ask again for .+ commands$/.test(label) ? `Yes, and don't ask again when it wants to ${does}` : label;
  };
  return options.map((option) => ({ ...option, label: words(option.label) }));
}
