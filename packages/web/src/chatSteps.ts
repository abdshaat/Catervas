import { askedWords, catervasOpening, connectorTool, conversationOverview, readAttachmentNote, stepWords, type ConversationOutput, type ConversationOverview, type StoredEvent } from "@catervas/core";
import type { ChatItem } from "./chatLogic";
import { changesIn, joined, type FileChange } from "./fileChangesLogic";
import { shortCommand } from "./phoneText";
import { subagentsOf } from "./subagents";

export { stepWords };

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
    // What is held is the newest part of the conversation.
    ...((fetched.work || held.work) && { work: { ...fetched.work, ...held.work } }),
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
  /** The person said no to it. It did not happen, and it is no failure. */
  refused?: true;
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
  Began: "Beginning", Deleted: "Deleting", Drew: "Drawing", Renamed: "Renaming", Commented: "Commenting", Brought: "Bringing",
  Took: "Taking", Prepared: "Preparing", Finished: "Finishing", Write: "Writing", Edit: "Changing",
};

export function doingWords(words: string): string {
  // This step can take minutes in which nothing else shows.
  if (words.startsWith("Shortened the conversation")) return `${words.replace("Shortened", "Shortening")}, which can take some minutes`;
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

/** A text with each file of the project named by its place in it. A path that goes up stays whole. */
export const inProject = (text: string, project: string): string => (text.split(/[/\s]/).includes("..") ? text : text.replaceAll(`${project}/`, ""));

/** What a step that did not happen was about, such as "Run this command" and the command. It is never told as done. */
export function notDoneLine(tool: Pick<ToolItem, "name" | "toolKind">): { words: string; exact: string | null } {
  const asked = askedWords({ tool: tool.name, toolKind: tool.toolKind });
  return asked ? { words: asked.does.charAt(0).toUpperCase() + asked.does.slice(1), exact: asked.exact } : { words: doingWords(stepWords(tool)), exact: null };
}
const wordsOf = ({ words, exact }: { words: string; exact: string | null }) => (exact === null ? words : `${words}: ${exact.replace(/\s+/g, " ")}`);

/** The commands of a step or of a run, such as "Ran 2 commands: npm test, git status". */
function ranWords(commands: readonly string[]): string {
  const told = commands.map(shortCommand).filter((each) => each !== "" && !/^(terminal|bash)$/i.test(each));
  if (commands.length === 1) return told.length === 1 ? `Ran ${told[0]}` : "Ran a command";
  return `Ran ${commands.length} commands${told.length > 0 ? `: ${told.join(", ")}` : ""}`;
}

const RUN_WORDS: Record<string, (n: number) => string> = {
  read: (n) => `Read ${n} files`,
  edit: (n) => `Changed ${n} ${n === 1 ? "file" : "files"}`,
  search: (n) => `Searched the web ${n} times`,
};

/**
 * The checkpoints of the agent's latest reply, for the card at the bottom of the panel: each finished step with the
 * mark of what it used and when it finished, alike steps in a row told as one, and while the agent works, what it
 * is doing now. Only what the conversation's events say is shown: Catervas cannot tell an attempt that was thrown
 * away, so none is marked.
 */
export function replyCheckpoints(events: StoredEvent[], sessionId: string, project?: string): ReplyCheckpoints {
  // A command stays whole. The name of any other step is shortened before it is cut to its length.
  const named = (name: string, kind: string) => (project === undefined || kind === "execute" ? name : inProject(name, project));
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
  if (userText.trim() !== "") task = (catervasOpening(userText) ?? readAttachmentNote(userText)).body.split("\n")[0]!.trim().slice(0, 120) || null;
  const start = reply[0]?.ts ?? 0;
  const tools = new Map<string, { name: string; kind: string; status: string; at: number; changes?: FileChange[] }>();
  let busy = false;
  let cost = 0;
  const asks = new Map<string, { call: string; yes: string[] }>();
  const saidNo = new Set<string>();
  for (const { event, ts } of reply) {
    if (event.type === "turn.start") busy = true;
    else if (event.type === "turn.end") busy = false;
    else if (event.type === "permission.request" && event.toolCallId !== undefined) asks.set(event.id, { call: event.toolCallId, yes: event.options.flatMap((option) => (option.kind.startsWith("allow") ? [option.id] : [])) });
    else if (event.type === "permission.resolved" && event.choice !== null && asks.get(event.id)?.yes.includes(event.choice) === false) saidNo.add(asks.get(event.id)!.call);
    else if (event.type === "usage" && event.costUsd !== undefined) cost += event.costUsd;
    // A subagent's own steps are in its thread beside the chat; its Agent call is the main agent's step.
    else if (event.type === "tool.call" && event.parent === undefined) tools.set(event.id, { name: named(event.name, event.kind), kind: event.kind, status: "running", at: ts });
    else if (event.type === "tool.update") {
      const tool = tools.get(event.id);
      if (!tool) continue;
      if (event.name !== undefined) tool.name = named(event.name, tool.kind);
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
  let run: { key: string; count: number; untold: number; names: string[]; step: CheckpointStep } | null = null;
  for (const [id, tool] of finished) {
    const refused = tool.status !== "ok" && saidNo.has(id);
    const failed = !refused && (tool.status === "failed" || (tool.status === "running" && !busy));
    const key = failed || refused ? null : runOf(tool.name, tool.kind);
    if (key && run && run.key === key) {
      run.count += 1;
      run.step.at = clockOf(tool.at - start);
      if (tool.changes) run.step.changes = joined([...(run.step.changes ?? []), ...tool.changes]);
      else run.untold += 1;
      if (key === "edit") run.step.files = (run.step.changes?.length ?? 0) + run.untold;
      run.names.push(tool.name);
      run.step.title = key === "execute" ? ranWords(run.names) : RUN_WORDS[key]!(run.step.files ?? run.count);
      continue;
    }
    const service = connectorTool(tool.name);
    const step: CheckpointStep = {
      id,
      title: subagentNamed.has(id)
        ? `Subagent ${subagentNamed.get(id)!.letter}: ${subagentNamed.get(id)!.name}`
        : subagentIds.has(id)
          ? `Subagent: ${tool.name}`
          : refused
            ? wordsOf(notDoneLine({ name: tool.name, toolKind: tool.kind as ToolItem["toolKind"] }))
            : tool.kind === "execute"
              ? ranWords([tool.name])
              : stepWords({ name: tool.name, toolKind: tool.kind as ToolItem["toolKind"] }),
      mark: service && !service.connector.startsWith("catervas-") ? { connector: service.connector } : { kind: tool.kind, ...(service && { tool: service.tool }) },
      at: clockOf(tool.at - start),
      ...(key === "edit" && { files: tool.changes?.length ?? 1 }),
      ...(tool.changes && { changes: tool.changes }),
      failed,
      ...(refused && { refused }),
    };
    steps.push(step);
    run = key ? { key, count: 1, untold: tool.changes ? 0 : 1, names: [tool.name], step } : null;
  }
  const going = busy ? [...tools.values()].filter((tool) => tool.status === "running" || tool.status === "waiting").at(-1) : undefined;
  const activity = busy ? (going ? doingWords(stepWords({ name: going.name, toolKind: going.kind as ToolItem["toolKind"] })) : "Thinking") : null;
  return { task, steps, activity, running: busy, cost: cost > 0 ? `$${cost.toFixed(2)}` : null };
}
