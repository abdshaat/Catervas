import type { StoredEvent } from "@catervas/core";
import type { PhonePermission, PhoneStep } from "@catervas/remote";
import type { ChatItem } from "../chatLogic";
import { changesIn, compareLines, joined, type FileChange } from "../fileChangesLogic";
import type { Shown } from "../phoneWords";
import { outputText } from "../subagents";

/** The pure parts of what a thread shows when a person looks closer: its finished turns, its steps and its approvals. */

/** The end of a finished turn: its last reply to copy, how long it took, and the steps that changed files. */
export interface TurnEnd {
  kind: "end";
  /** The number of the event that ended it. */
  key: number;
  reply: string;
  /** When it ended, and how long it took when its beginning is known. */
  at: number;
  took: number | null;
  changes: { seq: number; name: string }[];
}

/** The items of a thread with the end of each finished turn that has a reply or changed a file. */
export function withEnds(shown: readonly Shown[], events: readonly StoredEvent[], items: readonly ChatItem[]): (Shown | TurnEnd)[] {
  const ends: TurnEnd[] = [];
  const failed = new Set(items.flatMap((item) => (item.kind === "tool" && item.status !== "ok" ? [item.key] : [])));
  const names = new Map(items.flatMap((item) => (item.kind === "tool" ? [[item.key, item.name] as const] : [])));
  let began: number | null = null;
  let from = 0;
  let changes: number[] = [];
  for (const { seq, ts, event } of events) {
    if (event.type === "turn.start") {
      began = ts;
      from = seq;
      changes = [];
    } else if (event.type === "tool.call" && event.kind === "edit") changes.push(seq);
    else if (event.type === "turn.end") {
      const reply = items.findLast((item) => item.kind === "assistant" && item.key > from && item.key < seq);
      const done = changes.filter((each) => !failed.has(each)).map((each) => ({ seq: each, name: names.get(each) ?? "" }));
      const text = reply?.kind === "assistant" ? reply.text.trim() : "";
      if (text !== "" || done.length > 0) ends.push({ kind: "end", key: seq, reply: text, at: ts, took: began === null ? null : ts - began, changes: done });
      began = null;
      from = seq;
      changes = [];
    }
  }
  const all: (Shown | TurnEnd)[] = [];
  let next = 0;
  for (const item of shown) {
    while (next < ends.length && ends[next]!.key < item.key) all.push(ends[next++]!);
    all.push(item);
  }
  return [...all, ...ends.slice(next)];
}

/** How long something took, in few words. */
export function tookWords(ms: number): string {
  const seconds = Math.max(1, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return seconds % 60 === 0 ? `${minutes} min` : `${minutes} min ${seconds % 60} s`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/** The time of day of something, with its date when that was another day. */
export function clockWords(at: number, now: number): string {
  const time = new Date(at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  return new Date(at).toDateString() === new Date(now).toDateString() ? time : `${new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}, ${time}`;
}

/** The names of changed files, from steps such as "Edit src/app.ts". */
export function changedNames(names: readonly string[]): string[] {
  return [...new Set(names.map((name) => name.replace(/^(edit|write|update|create|delete|change)\w*\s+/i, "").replace(/^[`"']|[`"']$/g, "").trim()).filter(Boolean))];
}

const record = (value: unknown): Record<string, unknown> => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

/** What went into a step: the command that ran, the change that it makes, and every other field, so that nothing is hidden. */
export interface Given {
  command: string | null;
  changes: FileChange[];
  others: [name: string, value: string][];
}
export function readGiven(input: unknown): Given {
  if (typeof input === "string") return { command: null, changes: [], others: input.trim() === "" ? [] : [["", input]] };
  const left = new Map(Object.entries(record(input)));
  const text = (name: string) => (typeof left.get(name) === "string" ? (left.get(name) as string) : null);
  const given: Given = { command: null, changes: [], others: [] };
  const command = left.get("command");
  if (typeof command === "string" || (Array.isArray(command) && command.every((each) => typeof each === "string"))) {
    given.command = typeof command === "string" ? command : command.join(" ");
    left.delete("command");
  }
  // The forms of Claude Code's tools for one change and for a whole file.
  const path = text("file_path");
  const [before, after, content] = [text("old_string"), text("new_string"), text("content")];
  if (path !== null && before !== null && after !== null) {
    given.changes.push({ path, parts: [{ before, after }] });
    for (const name of ["file_path", "old_string", "new_string"]) left.delete(name);
  } else if (path !== null && content !== null) {
    given.changes.push({ path, parts: [{ before: null, after: content }] });
    for (const name of ["file_path", "content"]) left.delete(name);
  }
  given.others = [...left].filter(([, value]) => value !== undefined && value !== null && value !== "").map(([name, value]) => [name, typeof value === "string" ? value : JSON.stringify(value, null, 2)]);
  return given;
}

/** The same of an approval, whose input comes as text. Null when that text is cut or has no fields. */
export function askedGiven(permission: Pick<PhonePermission, "input" | "inputCut">, agentId: string): Given | null {
  if (permission.input === undefined || permission.inputCut) return null;
  try {
    const input: unknown = JSON.parse(permission.input);
    if (Object.keys(record(input)).length === 0) return null;
    const given = readGiven(input);
    return { ...given, changes: inProject(given.changes, agentId) };
  } catch {
    return null;
  }
}

/** A step as its sheet shows it. */
export interface StepRead extends Given {
  output: string | null;
}
export function readStep(step: PhoneStep, agentId: string): StepRead {
  const given = readGiven(step.input);
  // The program tells the change better than what it was given, with the lines around it.
  const told = changesIn(step.output);
  const said = outputText(step.output) ?? (step.output === undefined || told ? null : typeof step.output === "object" ? JSON.stringify(step.output, null, 2) : String(step.output));
  // Claude Code puts what a command printed in a block of code.
  const fenced = said === null ? null : /^```\w*\n([^]*?)\n?```$/.exec(said.trim());
  const output = (fenced ? fenced[1]! : (said ?? "")).trimEnd();
  return { ...given, changes: inProject(told ?? given.changes, agentId), output: output.trim() === "" || output === "{}" ? null : output };
}

/**
 * A file of the agent's own project is told by its place in it. Any other file keeps its whole path, so that a person
 * who allows a change sees that it is outside.
 */
function inProject(changes: readonly FileChange[], agentId: string): FileChange[] {
  const own = `/agents/${agentId}/workspace/`;
  return changes.map((change) => {
    const at = change.path.indexOf(own);
    const path = at >= 0 ? change.path.slice(at + own.length) : change.path.replace(/^\/workspace\//, "");
    return { ...change, path: path.split("/").includes("..") ? change.path : path };
  });
}

/** The changes of several steps, one entry for each file. */
export const changesOf = (steps: readonly PhoneStep[], agentId: string): FileChange[] => joined(steps.flatMap((step) => readStep(step, agentId).changes));

/** How many lines all changes add and remove. */
export function countLines(changes: readonly FileChange[]): { added: number; removed: number } {
  let [added, removed] = [0, 0];
  for (const { parts } of changes) {
    for (const { before, after } of parts) {
      const compared = compareLines(before, after);
      added += compared.added;
      removed += compared.removed;
    }
  }
  return { added, removed };
}
