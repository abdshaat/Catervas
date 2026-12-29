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
};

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
export function askedWords(_asked: { tool: string; toolKind?: ToolKind | undefined }): AskedWords | null {
  return null;
}

/** The same in one text, for a place without a second style of letters. */
export function askedLine(asked: { tool: string; toolKind?: ToolKind | undefined }): string {
  const words = askedWords(asked);
  return words === null ? asked.tool : words.exact === null ? words.does : `${words.does}: ${words.exact}`;
}

/** The answers of the agent's program in plain words. What each one allows stays the same. */
export function plainAnswers<T extends { label: string; kind: string }>(options: readonly T[], _asked: { tool: string; toolName?: string | undefined; toolKind?: ToolKind | undefined }): T[] {
  return [...options];
}
