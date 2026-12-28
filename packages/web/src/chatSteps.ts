import { connectorTool, conversationOverview, readAttachmentNote, type ConversationOutput, type ConversationOverview, type StoredEvent } from "@catervas/core";
import type { ChatItem } from "./chatLogic";
import { changesIn, joined, type FileChange } from "./fileChangesLogic";
import { subagentsOf } from "./subagents";

type ToolItem = Extract<ChatItem, { kind: "tool" }>;

/** One step of the agent's latest reply, as the panel beside the chat shows it. */
export interface Step {
  key: number;
  words: string;
  /** The harness's own name for it, shown when the pointer rests on the step. */
  detail: string;
  /** "waiting" is a step of the agent's plan not begun yet. */
  state: "waiting" | "running" | "done" | "failed";
}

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
  export_page: "Gave you a page as a file",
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
export function stepWords(tool: Pick<ToolItem, "name" | "toolKind">): string {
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

const outputKey = (output: ConversationOutput) =>
  output.kind === "item" ? `item:${output.itemId}` : output.kind === "file" ? `file:${output.fileId}` : `outside:${output.link.url}`;

/**
 * The overview Catervas worked out over the whole conversation, brought up to date with the turns the chat holds,
 * which may be newer. Without one from Catervas, the turns held are all there is.
 */
export function mergedOverview(fetched: ConversationOverview | null, events: StoredEvent[], sessionId: string): ConversationOverview {
  const held = conversationOverview(events.filter((stored) => stored.sessionId === sessionId));
  if (!fetched) return held;
  const outputs = new Map<string, ConversationOutput>();
  for (const output of [...fetched.outputs, ...held.outputs]) {
    const was = outputs.get(outputKey(output));
    if (!was || was.seq < output.seq) {
      const made = was?.kind === "item" && output.kind === "item" ? was.made || output.made : undefined;
      outputs.set(outputKey(output), made === undefined ? output : { ...output, made } as ConversationOutput);
    }
  }
  const union = (a: string[], b: string[]) => [...new Set([...a, ...b])];
  return {
    outputs: [...outputs.values()].sort((a, b) => b.seq - a.seq),
    uploads: fetched.uploads.length >= held.uploads.length ? fetched.uploads : held.uploads,
    connectors: union(fetched.connectors, held.connectors),
    searches: Math.max(fetched.searches, held.searches),
    pagesRead: Math.max(fetched.pagesRead, held.pagesRead),
    skills: union(fetched.skills, held.skills),
  };
}

/** One row of the checkpoints card: a step, or a run of alike steps told as one, such as "Read 4 files". */
export interface CheckpointStep {
  id: string;
  title: string;
  /** What the icon shows: a connector's mark by its name, or the kind of step. */
  mark: { connector: string } | { kind: string; tool?: string };
  /** When it finished, counted from the start of the reply, such as "3:41". */
  at: string;
  /** How many files it changed, for steps that change files. */
  files?: number;
  /** What changed in them, when the agent's program told it. */
  changes?: FileChange[];
  failed: boolean;
}

export interface ReplyCheckpoints {
  /** What the person asked for, as the card's heading says it. */
  task: string | null;
  steps: CheckpointStep[];
  /** While the agent works: what it is doing now, such as "Searching the web". */
  activity: string | null;
  running: boolean;
  /** What the reply cost, when the agent program said, such as "$0.61". */
  cost: string | null;
}

/** "Made a page" while it happens is "Making a page". */
const DOING: Record<string, string> = {
  Made: "Making", Changed: "Changing", Read: "Reading", Ran: "Running", Searched: "Searching", Added: "Adding",
  Used: "Using", Asked: "Asking", Looked: "Looking", Moved: "Moving", Gave: "Giving", Rewrote: "Rewriting",
  Deleted: "Deleting", Drew: "Drawing", Renamed: "Renaming", Commented: "Commenting", Brought: "Bringing",
  Took: "Taking", Prepared: "Preparing", Finished: "Finishing", Write: "Writing", Edit: "Changing",
};

export function doingWords(words: string): string {
  const [first, ...rest] = words.split(" ");
  const doing = DOING[first!];
  return doing ? [doing, ...rest].join(" ") : words;
}

const clockOf = (ms: number) => {
  const seconds = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(seconds / 60);
  return minutes >= 60 ? `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}` : `${minutes}:${String(seconds % 60).padStart(2, "0")}`;
};

/** Which run of alike steps a step joins: reading files, running commands, changing files or searching the web. */
function runOf(name: string, kind: string): string | null {
  if (connectorTool(name)) return null;
  if (kind === "read") return "read";
  if (kind === "execute") return "execute";
  if (kind === "edit") return "edit";
  if (kind === "fetch" && /^(web search|search\b)/i.test(name.trim())) return "search";
  return null;
}

const RUN_WORDS: Record<string, (n: number) => string> = {
  read: (n) => `Read ${n} files`,
  execute: (n) => `Ran ${n} commands`,
  edit: (n) => `Changed ${n} ${n === 1 ? "file" : "files"}`,
  search: (n) => `Searched the web ${n} times`,
};

/**
 * The checkpoints of the agent's latest reply, for the card at the bottom of the panel: each finished step with the
 * mark of what it used and when it finished, alike steps in a row told as one, and while the agent works, what it
 * is doing now. Only what the conversation's events say is shown: Catervas cannot tell an attempt that was thrown
 * away, so none is marked.
 */
export function replyCheckpoints(events: StoredEvent[], sessionId: string): ReplyCheckpoints {
  const own = events.filter((stored) => stored.sessionId === sessionId);
  // The reply begins with the person's last message; its clock starts there. A message sent into the agent's work
  // is part of the reply it arrived in, and begins none of its own.
  let from = 0;
  for (let at = own.length - 1; at >= 0; at -= 1) {
    const { event } = own[at]!;
    if (event.type === "message.delta" && event.role === "user" && !event.steer) {
      from = at;
      while (from > 0 && own[from - 1]!.event.type === "message.delta" && (own[from - 1]!.event as { role?: string }).role === "user") from -= 1;
      break;
    }
  }
  const reply = own.slice(from);
  let task: string | null = null;
  let userText = "";
  for (const { event } of reply) {
    if (event.type === "message.delta" && event.role === "user") userText += event.text;
    else break;
  }
  if (userText.trim() !== "") task = readAttachmentNote(userText).body.split("\n")[0]!.trim().slice(0, 120) || null;
  const start = reply[0]?.ts ?? 0;
  const tools = new Map<string, { name: string; kind: string; status: string; at: number; order: number; changes?: FileChange[] }>();
  let busy = false;
  let cost = 0;
  for (const { event, ts } of reply) {
    if (event.type === "turn.start") busy = true;
    else if (event.type === "turn.end") busy = false;
    else if (event.type === "usage" && event.costUsd !== undefined) cost += event.costUsd;
    // A subagent's own steps are in its thread beside the chat; its Agent call is the main agent's step.
    else if (event.type === "tool.call" && event.parent === undefined) tools.set(event.id, { name: event.name, kind: event.kind, status: "running", at: ts, order: tools.size });
    else if (event.type === "tool.update") {
      const tool = tools.get(event.id);
      if (!tool) continue;
      if (event.name !== undefined) tool.name = event.name;
      tool.status = event.status;
      tool.changes = changesIn(event.output) ?? tool.changes;
      if (event.status !== "running") tool.at = ts;
    }
  }
  // The calls that started a subagent: those that a later step names as its subagent's.
  const subagentIds = new Set(reply.flatMap(({ event }) => ("parent" in event && event.parent !== undefined ? [event.parent] : [])));
  // Each subagent by its letter and task, as the Progress panel names it.
  const subagentNamed = new Map(subagentsOf(events, sessionId, busy, false).map((subagent) => [subagent.id, subagent]));
  const finished = [...tools.entries()].filter(([, tool]) => tool.status === "ok" || tool.status === "failed" || !busy);
  const steps: CheckpointStep[] = [];
  // `untold`: the steps of the run whose change the program did not tell. Each counts as one file.
  let run: { key: string; count: number; untold: number; step: CheckpointStep } | null = null;
  for (const [id, tool] of finished) {
    const failed = tool.status === "failed" || (tool.status === "running" && !busy);
    const key = failed ? null : runOf(tool.name, tool.kind);
    if (key && run && run.key === key) {
      run.count += 1;
      run.step.at = clockOf(tool.at - start);
      if (tool.changes) run.step.changes = joined([...(run.step.changes ?? []), ...tool.changes]);
      else run.untold += 1;
      if (key === "edit") run.step.files = (run.step.changes?.length ?? 0) + run.untold;
      run.step.title = RUN_WORDS[key]!(run.step.files ?? run.count);
      continue;
    }
    const named = connectorTool(tool.name);
    const step: CheckpointStep = {
      id,
      title: subagentNamed.has(id)
        ? `Subagent ${subagentNamed.get(id)!.letter}: ${subagentNamed.get(id)!.name}`
        : subagentIds.has(id)
          ? `Subagent: ${tool.name}`
          : stepWords({ name: tool.name, toolKind: tool.kind as ToolItem["toolKind"] }),
      mark: named && !named.connector.startsWith("catervas-") ? { connector: named.connector } : { kind: tool.kind, ...(named && { tool: named.tool }) },
      at: clockOf(tool.at - start),
      ...(key === "edit" && { files: tool.changes?.length ?? 1 }),
      ...(tool.changes && { changes: tool.changes }),
      failed,
    };
    steps.push(step);
    run = key ? { key, count: 1, untold: tool.changes ? 0 : 1, step } : null;
  }
  const going = busy ? [...tools.values()].filter((tool) => tool.status === "running" || tool.status === "waiting").at(-1) : undefined;
  const activity = busy ? (going ? doingWords(stepWords({ name: going.name, toolKind: going.kind as ToolItem["toolKind"] })) : "Thinking") : null;
  return { task, steps, activity, running: busy, cost: cost > 0 ? `$${cost.toFixed(2)}` : null };
}
