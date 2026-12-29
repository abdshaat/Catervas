import type { StoredEvent } from "@catervas/core";
import { buildTranscript, type Transcript } from "./chatLogic";

/**
 * A subagent that the main agent of a conversation started (owner, 15 December 2026): Claude
 * Code's Agent call, or, in a conversation from before 21 December 2026, Cato's delegate call. The
 * Progress panel lists each one, and a click opens its thread beside the chat.
 */
export interface Subagent {
  /** The id of the call that started it, which marks every step it took. */
  id: string;
  /** What it was asked to do, in a few words, such as "Count files". */
  name: string;
  /** What kind of subagent the agent chose, in plain words, such as "General purpose", or null when it did not say. */
  kind: string | null;
  /** Everything it was told, or null when the agent program did not pass it on. */
  instructions: string | null;
  /** Whether it works in the background, so that the main agent goes on without waiting for it. */
  background: boolean;
  state: "working" | "done" | "failed" | "stopped";
  /** How many steps it took, as far as the agent program reports them. */
  steps: number;
  /** While it works, its latest step, such as "pnpm test". */
  latest: string | null;
  /** When it started and ended, in milliseconds since 1970; `ended` is null while it works or when no end was seen. */
  started: number;
  ended: number | null;
  /** Its answer, as the call that started it gave it back, when it gave one. */
  result: string | null;
  /**
   * False when the agent program reports none of the subagent's own steps or words, as conversations from before 15
   * December 2026 do (and Cato's from before 17 December 2026): the thread then shows its instructions and answer.
   */
  reported: boolean;
  /**
   * Its letter, A for the first subagent of the conversation, B for the second and so on, so that a person tells them
   * apart at a glance in the Progress panel, the chat and the thread (owner, 16 December 2026).
   * The mark stays grey: in the dashboard's design system colour marks only places, states and workspaces.
   */
  letter: string;
  /** The model it runs on, as the agent program named it, such as "claude-haiku-5-5", or null when unknown. */
  model: string | null;
  /** The effort it was given, such as "low", or null when the agent program gives none of its own. */
  effort: string | null;
}

/**
 * The two groups of the Progress panel's Subagents part (owner, 19 December 2026): those at
 * work, in the order they started, then those that finished (done, failed or stopped), the newest end first.
 */
export function subagentGroups(subagents: Subagent[]): { working: Subagent[]; finished: Subagent[] } {
  const working = subagents.filter((subagent) => subagent.state === "working").sort((a, b) => a.started - b.started);
  const finished = subagents
    .filter((subagent) => subagent.state !== "working")
    .sort((a, b) => (b.ended ?? b.started) - (a.ended ?? a.started));
  return { working, finished };
}

/** A, B, … Z, then AA, AB and so on. */
export function subagentLetter(at: number): string {
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  return at < 26 ? letters[at]! : subagentLetter(Math.floor(at / 26) - 1) + letters[at % 26]!;
}

/** A model's name in plain words: "claude-haiku-5-5" is "Claude Haiku 5.5", and Claude Code's "haiku" is "Haiku". */
export function modelWords(model: string): string {
  // After the version can come the day it was made, such as "-20250514", and Claude Code's mark of a large context, "[1m]".
  const claude = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?(?:\[\w+\])?$/i.exec(model);
  if (claude) return `Claude ${claude[1]![0]!.toUpperCase()}${claude[1]!.slice(1)} ${claude[2]}${claude[3] ? `.${claude[3]}` : ""}`;
  if (/^(haiku|sonnet|opus|fable)$/i.test(model)) return model[0]!.toUpperCase() + model.slice(1).toLowerCase();
  const slash = model.lastIndexOf("/");
  return slash >= 0 ? model.slice(slash + 1) : model;
}

/** How the agent program names its kinds of subagent, in plain words. */
const KIND_WORDS: Record<string, string> = {
  "general-purpose": "General purpose",
  Explore: "Explorer",
  Plan: "Planner",
  "statusline-setup": "Status line",
};

type Call = {
  id: string;
  /** The name the call first had, such as Claude Code's "Task", before the harness renamed it after its description. */
  first: string;
  name: string;
  input: Record<string, unknown>;
  status: "waiting" | "running" | "ok" | "failed";
  output: unknown;
  task: string | null;
  seq: number;
  ts: number;
  endTs: number | null;
  finishedInTurn: boolean;
  /** The model its subagent runs on, as the agent program reported it on the call. */
  model: string | null;
};

const record = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const words = (value: unknown): string | null => (typeof value === "string" && value.trim() !== "" ? value.trim() : null);

/**
 * Whether a call started a subagent, by what went into it: Claude Code's Agent tool, or the delegate call of
 * Cato, an agent program that left Catervas and whose conversations stay to read. A real Claude Code (Haiku,
 * 15 December 2026) named the call "Task", then renamed it after its description, and gave no subagent_type, so the
 * first name counts, so that a subagent shows before its first step.
 */
function startsSubagent(call: Call, marked: Set<string>): boolean {
  if (marked.has(call.id) || call.task !== null) return true;
  if (words(call.input.subagent_type) !== null) return true;
  if ((/^(Agent|Task)$/.test(call.first) || /^(Agent|Task)$/.test(call.name)) && (words(call.input.prompt) !== null || words(call.input.description) !== null)) return true;
  return /delegate/i.test(call.name) && (words(call.input.instructions) !== null || words(call.input.source) !== null);
}

/** The readable text of a tool's output: plain text, or the text blocks of its content. */
export function outputText(output: unknown): string | null {
  if (typeof output === "string") return words(output);
  const parts: string[] = [];
  const visit = (value: unknown) => {
    if (typeof value === "string") return;
    if (Array.isArray(value)) return value.forEach(visit);
    const entry = record(value);
    if (entry.type === "text" && typeof entry.text === "string") parts.push(entry.text);
    else if (entry.content !== undefined) visit(entry.content);
  };
  const out = record(output);
  visit(out.content ?? output);
  if (parts.length === 0 && typeof out.raw === "string") parts.push(out.raw);
  const text = parts.join("\n\n").trim();
  return text === "" ? null : text;
}

/** Claude Code's answer to a launch in the background, which is a note for the model and not the subagent's answer. */
const LAUNCH_NOTE = /^Async agent launched successfully/;

/** Cato's answer to a delegate call in a conversation from before 17 December 2026, which is a note too. */
const DELEGATED_NOTE = /^Delegated to subagent \S+$/;

/** What a subagent's step does, as its latest step shows it: the command it runs, or the tool's name. */
function latestWords(name: string, input: unknown): string {
  const given = record(input);
  const command = words(given.command) ?? words(given.path) ?? words(given.file_path) ?? words(given.query);
  const line = (command ?? name).split("\n")[0]!;
  return line.length > 80 ? `${line.slice(0, 79)}…` : line;
}

/** Claude Code's answer to a call whose subagent handed its report back with SubagentHandback, which is a note too. */
const HANDED_NOTE = /^This agent's report was delivered to you/;

/**
 * Claude Code 2.1.329's subagent hands its report back with the tool SubagentHandback, whose input `message` is the
 * report (real check, 15 December 2026). Its words never come as text, so this call is the subagent's answer.
 */
export function isHandback(name: string): boolean {
  return name.trim() === "SubagentHandback";
}

/**
 * Every subagent the conversation's main agent started, in the order they started, with what is known of each.
 * `busy` and `waitingForResult` say whether the conversation still works or waits: a background subagent that never
 * reported its end is counted as ended once neither holds.
 */
export function subagentsOf(events: StoredEvent[], sessionId: string, busy: boolean, waitingForResult: boolean): Subagent[] {
  const own = events.filter((stored) => stored.sessionId === sessionId);
  const calls = new Map<string, Call>();
  const marked = new Set<string>();
  const childSteps = new Map<string, { count: number; latest: string | null; running: Set<string>; last: number; failed: boolean; report: string | null }>();
  const waits: { seq: number; ids: Set<string> }[] = [];
  /** For each subagent in the background whose end the program told: whether it finished. */
  const finished = new Map<string, boolean>();
  for (const { event, seq, ts } of own) {
    const parent = "parent" in event ? event.parent : undefined;
    if (parent !== undefined) {
      marked.add(parent);
      const child = childSteps.get(parent) ?? { count: 0, latest: null, running: new Set<string>(), last: ts, failed: false, report: null };
      child.last = ts;
      if (event.type === "tool.call" && isHandback(event.name)) {
        child.report = words(record(event.input).message) ?? child.report;
      } else if (event.type === "tool.call") {
        child.count += 1;
        child.latest = latestWords(event.name, event.input);
        child.running.add(event.id);
      } else if (event.type === "tool.update") {
        if (event.name !== undefined && child.running.has(event.id)) child.latest = event.name;
        if (event.status !== "running") child.running.delete(event.id);
        child.failed = event.status === "failed";
      }
      childSteps.set(parent, child);
    }
    if (event.type === "turn.end") {
      // A call that never finished in its turn did not finish, unless it runs in the background.
      for (const call of calls.values()) if (call.status === "waiting" || call.status === "running") call.finishedInTurn = false;
    } else if (event.type === "waiting.update") {
      const ids = new Set(event.items.map((item) => item.id));
      if (event.unfinished) {
        for (const id of waits.at(-1)?.ids ?? []) if (!ids.has(id)) finished.set(id, true);
        for (const id of event.unfinished) finished.set(id, false);
      }
      waits.push({ seq, ids });
    } else if (event.type === "tool.call") {
      calls.set(event.id, { id: event.id, first: event.name, name: event.name, input: record(event.input), status: "waiting", output: undefined, task: null, seq, ts, endTs: null, finishedInTurn: true, model: null });
    } else if (event.type === "tool.update") {
      const call = calls.get(event.id);
      if (!call) continue;
      call.status = event.status;
      if (event.name !== undefined) call.name = event.name;
      if (event.input !== undefined) call.input = { ...call.input, ...record(event.input) };
      if (event.output !== undefined) call.output = event.output;
      if (event.task !== undefined) call.task = event.task;
      if (event.model !== undefined) call.model = event.model;
      if (event.status !== "running") call.endTs = ts;
    }
  }
  const list: Subagent[] = [];
  for (const call of calls.values()) {
    if (!startsSubagent(call, marked)) continue;
    const child = childSteps.get(call.id);
    const said = outputText(call.output);
    // A launch in the background, also in a conversation from before the call carried the subagent's id.
    const launchNote = said !== null && LAUNCH_NOTE.test(said);
    const handedNote = said !== null && (HANDED_NOTE.test(said) || DELEGATED_NOTE.test(said));
    const task = call.task ?? (launchNote ? (/agentId:\s*([A-Za-z0-9_-]+)/.exec(said!)?.[1] ?? null) : null);
    const background = call.input.run_in_background === true || task !== null || launchNote;
    let state: Subagent["state"];
    let ended: number | null = call.endTs;
    if (background && call.status === "ok") {
      // Its Agent call finished at once. It works until its id leaves the waiting list, or, without one, while the
      // conversation still works or waits.
      const after = waits.filter((wait) => wait.seq > call.seq);
      const last = after.at(-1);
      const gone = task !== null && last !== undefined && !last.ids.has(task);
      // Still on the waiting list, but the conversation no longer waits: the agent stopped before the subagent ended.
      const cut = task !== null && last !== undefined && last.ids.has(task) && !busy && !waitingForResult;
      const working = !gone && !cut && (busy || waitingForResult);
      state = working ? "working" : cut ? "stopped" : ((gone ? finished.get(task) : undefined) ?? !child?.failed) ? "done" : "failed";
      ended = working ? null : (child?.last ?? call.endTs);
    } else if (call.status === "ok") state = "done";
    else if (call.status === "failed") state = "failed";
    else if (!call.finishedInTurn || !busy) state = "stopped";
    else {
      state = "working";
      ended = null;
    }
    const type = words(call.input.subagent_type);
    const delegated = /delegate/i.test(call.name) && type === null;
    // Cato's helper has no short name of its own, so the first line of its instructions names it.
    const firstLine = words(call.input.instructions)?.split("\n")[0]!.slice(0, 80) ?? null;
    const name = words(call.input.description) ?? (delegated ? (firstLine ?? "Helper") : call.name.trim() === "" || /^(Agent|Task)$/.test(call.name) ? "Subagent" : call.name.trim());
    list.push({
      id: call.id,
      name,
      kind: type !== null ? (KIND_WORDS[type] ?? type.replace(/[-_]+/g, " ").replace(/^\w/, (letter) => letter.toUpperCase())) : delegated ? "Cato helper" : null,
      instructions: words(call.input.prompt) ?? words(call.input.instructions),
      background,
      state,
      steps: child?.count ?? 0,
      latest: state === "working" ? (child?.latest ?? null) : null,
      started: call.ts,
      ended,
      result: child?.report ?? (launchNote || handedNote ? null : said),
      reported: child !== undefined,
      letter: "",
      model: call.model ?? words(call.input.model),
      effort: words(call.input.effort) ?? words(call.input.reasoning_effort),
    });
  }
  // A subagent whose start is in a turn not loaded yet, such as one started in the background some turns ago: its
  // steps are kept out of the main chat, so it is listed from them, until the turn with its start loads.
  for (const [id, child] of childSteps) {
    if (calls.has(id)) continue;
    const first = own.find((stored) => "parent" in stored.event && stored.event.parent === id);
    const working = busy || waitingForResult;
    list.unshift({
      id,
      name: "Subagent",
      kind: null,
      instructions: null,
      background: true,
      state: working ? "working" : child.failed ? "failed" : "done",
      steps: child.count,
      latest: working ? child.latest : null,
      started: first?.ts ?? child.last,
      ended: working ? null : child.last,
      result: child.report,
      reported: true,
      letter: "",
      model: null,
      effort: null,
    });
  }
  // Letters follow the order of starting, so that a subagent keeps its own as more start.
  return list.map((subagent, at) => ({ ...subagent, letter: subagentLetter(at) }));
}

/**
 * The thread of one subagent, as the chat draws it: its thoughts, steps and words. Once the subagent has ended, a
 * step it left open did not finish.
 */
export function subagentThread(events: StoredEvent[], sessionId: string, subagent: Subagent): Transcript {
  const thread = buildTranscript(events, sessionId, subagent.id);
  // The report a subagent handed back is what it said, so it reads as its words, not as a step.
  const items = thread.items.map((item) => {
    if (item.kind !== "tool" || !isHandback(item.name)) return item;
    const report = words(record(item.input).message);
    return report === null ? item : ({ kind: "assistant", key: item.key, text: report } as const);
  });
  if (subagent.state !== "working") {
    for (const item of items) if (item.kind === "tool" && (item.status === "waiting" || item.status === "running")) item.status = "unfinished";
  }
  const busy = subagent.state === "working";
  return { items, busy, since: busy ? subagent.started : null };
}

/** How long a subagent took or has taken so far, such as "45 s" or "3 min". */
export function took(subagent: Pick<Subagent, "started" | "ended">, now: number): string {
  const seconds = Math.max(0, Math.round(((subagent.ended ?? now) - subagent.started) / 1000));
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/** The state in words, as the panel and the thread say it. */
export const SUBAGENT_STATE_WORDS: Record<Subagent["state"], string> = {
  working: "Working",
  done: "Done",
  failed: "Failed",
  stopped: "Stopped",
};
