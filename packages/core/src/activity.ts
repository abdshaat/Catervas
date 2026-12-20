/**
 * One thing an agent of a workspace did, for the workspace's record of its agents' actions (card kcard_0ccf1ad774,
 * suggestion 2 on "What Linear, ClickUp and Notion teach us"). The record lets a person see, and show a client, that
 * the workspace's agent worked only with the workspace's own pages, cards, services and accounts.
 */
/** "whiteboard" stays for the entries written while agents could still draw on whiteboards; no new entry has it. */
export type ActivityKind = "item" | "card" | "job" | "question" | "file" | "knowledge" | "whiteboard" | "service" | "github";

export interface WorkspaceActivity {
  id: number;
  /** When it happened, in milliseconds since 1970. */
  at: number;
  agent: { id: string; name: string };
  kind: ActivityKind;
  /** What it did, as a sentence for the person, such as "Moved the card "Fix the checkout page" to Doing". */
  what: string;
  /** The outside service it used, such as "GitHub" or "notion", or null for Catervas's own. */
  service: string | null;
  /** The account it acted as on that service, such as a GitHub login, where Catervas knows it. */
  account: string | null;
  /** The page, spreadsheet or design it changed, for a link. */
  itemId: string | null;
  /**
   * For a page the agent changed, the number of the page's version just before the change, which the person can open
   * to see what the page held then (card kcard_401b4c21ac). Null for a new page, a spreadsheet or design, which keep
   * no versions, a change that made no new version, and entries written before 6 December 2026.
   */
  versionBefore: number | null;
  /** An address outside Catervas, such as a pull request. */
  link: string | null;
  /** The agent's conversation it happened in. */
  sessionId: string | null;
}

/** A page of the record, newest first, and whether older entries are left. */
export interface ActivityPage {
  entries: WorkspaceActivity[];
  more: boolean;
}

/** What an agent's Catervas tool did, as a sentence, from the tool's name and what it was given; null for a tool that only reads. */
export function catervasToolSentence(tool: string, input: Record<string, unknown>): { kind: ActivityKind; what: string } | null {
  const say = (key: string) => {
    const value = input[key];
    return typeof value === "string" && value.trim() !== "" ? `"${value.trim().slice(0, 120)}"` : null;
  };
  switch (tool) {
    case "create_board_card":
      return { kind: "card", what: `Made the card ${say("title") ?? "on the board"}` };
    case "move_board_card":
      return { kind: "card", what: `Moved the card ${say("card") ?? ""}${say("column") ? ` to ${String(input.column).trim()}` : ""}`.replace("card  ", "card ") };
    case "change_board_card":
      return { kind: "card", what: `Changed the card ${say("card") ?? ""}`.trim() };
    case "create_board_column":
      return { kind: "card", what: `Made the column ${say("name") ?? "on the board"}` };
    case "comment_on_board_card":
      return { kind: "card", what: `Wrote a comment on the card ${say("card") ?? ""}`.trim() };
    case "create_job":
      return { kind: "job", what: `Made the job ${say("name") ?? ""}`.trim() };
    case "update_job":
      return { kind: "job", what: `Changed the job ${say("job") ?? ""}`.trim() };
    case "delete_job":
      return { kind: "job", what: `Asked to delete the job ${say("job") ?? ""}`.trim() };
    case "delete_item":
      return { kind: "item", what: `Deleted ${say("item") ?? "an item"}` };
    // A document made or changed with the artifact tools is noted from the change it shows in the chat, as a page is.
    // Bringing one back is noted the same way, as undelete_page is.
    case "delete_artifact":
      return input.restore === true ? null : { kind: "item", what: `Deleted ${say("artifact") ?? "an artifact"}` };
    case "create_artifact":
      return typeof input.kind === "string" && /^design[\s_-]*system$/i.test(input.kind.trim())
        ? { kind: "item", what: `Made the design system ${say("name") ?? ""}`.trim() }
        : null;
    case "ask_the_person":
      return { kind: "question", what: `Asked you on Waiting on you: ${say("question") ?? "a question"}` };
    case "ask_in_chat":
      return { kind: "question", what: "Asked you a question in the chat" };
    case "ask_to_sign_in":
      return { kind: "question", what: `Asked you to sign in to ${say("connector") ?? "a connector"}` };
    case "show_in_chat":
      return { kind: "item", what: `Showed you ${say("item") ?? "an item"}` };
    case "give_file":
      return { kind: "file", what: `Gave you the file ${say("path") ?? say("name") ?? ""}`.trim() };
    case "export_page":
      return { kind: "file", what: `Gave you ${say("page") ?? "a page"} as a ${input.format === "pdf" ? "PDF" : "Word"} file` };
    case "add_knowledge":
      return { kind: "knowledge", what: "Wrote down something it learned in the Knowledge base" };
    default:
      return null;
  }
}
