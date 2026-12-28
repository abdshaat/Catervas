import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { agentPlace, listAgentFolder, openAgentFile, readAgentText } from "@catervas/core/agent-files";
import { programRecords } from "./storage.js";

/*
 * The tokens of each request, read from the session records that Claude Code keeps on this computer, and what each
 * request worked on (owner, 24 December 2026). Only files are read here. usage.ts keeps the sums.
 *
 * Claude Code writes one request as several lines, one for each part of the answer, and every line repeats the same
 * token counts. So a request counts by its id, never by its lines.
 */

/** What a request worked on. */
export const USAGE_KINDS = ["shell", "edits", "subagents", "reasoning", "connectors", "replies", "read", "summaries", "other"] as const;
export type UsageKind = (typeof USAGE_KINDS)[number];

/** `thread` is the record of a thread, `subagent` that of a sub-agent, and `calls` holds the calls that summarised a thread. */
export type RecordKind = "thread" | "subagent" | "calls";

export interface UsageTokens {
  /** Input that was neither read from the prompt cache nor written to it. */
  input: number;
  cacheWrite: number;
  cacheRead: number;
  /** Thinking tokens are a part of these. */
  output: number;
}

export interface UsageRequest extends UsageTokens {
  id: string;
  at: number;
  model: string | null;
  /** The name of each tool that the answer called. */
  tools: string[];
  thinking: number;
}

export interface RecordFile {
  file: string;
  /** The id that the agent's program gave the thread. */
  recordId: string;
  /** Empty for the thread itself. */
  subAgentId: string;
  kind: RecordKind;
  size: number;
}

export interface RecordPart {
  requests: UsageRequest[];
  /** Where to read on: the first line of the last request, because more lines of it can follow. */
  next: number;
  /** The request that starts at `next` and is read again, or null. */
  open: string | null;
  /** Whether the file was read to its end, and how long it was then. */
  end: boolean;
  size: number;
}

const TOOL_KINDS: Readonly<Record<string, UsageKind>> = {
  Bash: "shell", BashOutput: "shell", KillShell: "shell", Monitor: "shell", TaskStop: "shell",
  Edit: "edits", Write: "edits", MultiEdit: "edits", NotebookEdit: "edits",
  Read: "read", Grep: "read", Glob: "read", LS: "read", WebFetch: "read", WebSearch: "read", ToolSearch: "read",
  Agent: "subagents", Task: "subagents", SendMessage: "subagents", Workflow: "subagents",
};

const kindOfTool = (name: string): UsageKind => (name.startsWith("mcp__") ? "connectors" : Object.hasOwn(TOOL_KINDS, name) ? TOOL_KINDS[name]! : "other");

/**
 * How the tokens of a request divide over what it worked on. The parts come to 1. The program tells how many of the
 * output tokens were thinking, and that part goes to reasoning. The tools of the answer share the rest equally.
 */
export function shareOf(request: UsageRequest, kind: RecordKind): Map<UsageKind, number> {
  if (kind === "subagent") return new Map([["subagents", 1]]);
  if (kind === "calls") return new Map([["summaries", 1]]);
  const shares = new Map<UsageKind, number>();
  const add = (to: UsageKind, part: number) => void (part > 0 && shares.set(to, (shares.get(to) ?? 0) + part));
  const reasoning = request.output > 0 ? Math.min(1, request.thinking / request.output) : 0;
  add("reasoning", reasoning);
  if (request.tools.length === 0) add("replies", 1 - reasoning);
  for (const tool of request.tools) add(kindOfTool(tool), (1 - reasoning) / request.tools.length);
  return shares;
}

/** Every record of an agent's Claude Code, by what it holds, or those of one thread. */
export async function recordFiles(agentHome: string, only?: string): Promise<RecordFile[]> {
  const found: RecordFile[] = [];
  let looked = 0;
  const add = async (each: Omit<RecordFile, "size">) => {
    // A folder can hold very many files, and others wait while each one is looked at.
    if (++looked % 200 === 0) await new Promise((resolve) => setImmediate(resolve));
    const stat = agentPlace(agentHome, each.file);
    if (stat?.isFile() && stat.size <= MOST_RECORD) found.push({ ...each, size: stat.size });
  };
  // The agent can change these folders, so a link in them is not followed.
  const filesUnder = (folder: string): string[] =>
    listAgentFolder(agentHome, folder).flatMap((entry) => {
      const place = path.join(folder, entry.name);
      return entry.isDirectory() ? filesUnder(place) : [place];
    });
  const claude = path.join(agentHome, ".claude", "projects") + path.sep;
  for (const [recordId, places] of await programRecords(agentHome)) {
    if (only !== undefined && recordId !== only) continue;
    for (const place of places) {
      if (!place.startsWith(claude)) continue;
      if (place.endsWith(".jsonl")) {
        await add({ file: place, recordId, subAgentId: "", kind: "thread" });
        continue;
      }
      let inside: string[] = [];
      try {
        inside = filesUnder(path.join(place, "subagents"));
      } catch {
        // Gone meanwhile, or a link that leads out of the agent's home.
      }
      for (const file of inside) {
        const subAgentId = /^agent-(.+)\.jsonl$/.exec(path.basename(file))?.[1];
        if (subAgentId) await add({ file, recordId, subAgentId, kind: "subagent" });
        else if (path.basename(file) === "calls.jsonl.record") await add({ file, recordId, subAgentId: "", kind: "calls" });
      }
    }
  }
  return found;
}

/** What Claude Code called a sub-agent, and its model. */
export async function subAgentOf(file: string, home: string): Promise<{ name: string | null; model: string | null }> {
  try {
    const meta = fieldsOf(JSON.parse(readAgentText(home, file.replace(/\.jsonl$/, ".meta.json"), 1024 * 1024) ?? "null"));
    return { name: textOf(meta.description) ?? textOf(meta.agentType), model: textOf(meta.model) };
  } catch {
    return { name: null, model: null };
  }
}

const textOf = (value: unknown): string | null => (typeof value === "string" && value !== "" ? value : null);
const countOf = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0);
const fieldsOf = (value: unknown): Record<string, unknown> => (typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {});

function tokensOf(usage: Record<string, unknown>): UsageTokens & { thinking: number } {
  return {
    input: countOf(usage.input_tokens),
    cacheWrite: countOf(usage.cache_creation_input_tokens),
    cacheRead: countOf(usage.cache_read_input_tokens),
    output: countOf(usage.output_tokens),
    thinking: countOf(fieldsOf(usage.output_tokens_details).thinking_tokens),
  };
}

/** A record is some hundreds of megabytes at most. The agent can write a larger file, which takes no room when it is empty. */
const MOST_RECORD = 4 * 1024 * 1024 * 1024;
/** The longest line that is kept while its end is looked for. */
const MOST_LINE = 8 * 1024 * 1024;
/** The most tools that are counted for one request. */
const MOST_TOOLS = 1_000;
const read = promisify(fs.read);
const PIECE = 1024 * 1024;
const PART = 8 * PIECE;

/**
 * Read a part of a record, from a place that an earlier part gave. A record can hold hundreds of megabytes, so it is
 * read in pieces and everybody else's work goes on between them. A line that is damaged, or that has no token counts,
 * is passed over, and so is one that is longer than `line`. `home` is the agent's home folder: a file that is not really in it any more is not read.
 */
export async function readRecord(file: string, kind: RecordKind, from: number, options: { signal?: AbortSignal; piece?: number; part?: number; line?: number; home?: string } = {}): Promise<RecordPart> {
  const { signal, piece = PIECE, part = PART, line: mostLine = MOST_LINE, home = path.dirname(file) } = options;
  const requests = new Map<string, UsageRequest>();
  let last: { id: string; at: number } | null = null;
  let sent: string | null = null;

  const take = (line: Buffer, at: number) => {
    if (!line.includes(kind === "calls" ? '"model_call"' : '"usage"')) return;
    let entry: Record<string, unknown>;
    try {
      entry = fieldsOf(JSON.parse(line.toString("utf8")));
    } catch {
      return;
    }
    const when = Date.parse(String(entry.timestamp));
    if (Number.isNaN(when)) return;
    if (kind === "calls") {
      const call = fieldsOf(entry.attachment);
      sent = textOf(fieldsOf(call.sent).model) ?? sent;
      const came = fieldsOf(call.came);
      const id = textOf(came.requestId);
      if (id && came.usage) requests.set(id, { id, at: when, model: sent, tools: [], ...tokensOf(fieldsOf(came.usage)) });
      return;
    }
    const message = fieldsOf(entry.message);
    const id = textOf(entry.requestId) ?? textOf(message.id);
    if (entry.type !== "assistant" || !id || !message.usage) return;
    const tokens = tokensOf(fieldsOf(message.usage));
    // A message that the program wrote by itself, such as one about an error, cost nothing.
    if (tokens.input + tokens.cacheWrite + tokens.cacheRead + tokens.output === 0) return;
    const before = requests.get(id);
    if (!before) last = { id, at };
    const tools = (Array.isArray(message.content) ? message.content : []).map(fieldsOf).flatMap((block) => (block.type === "tool_use" ? [textOf(block.name) ?? ""] : []));
    requests.set(id, { id, at: before?.at ?? when, model: textOf(message.model), tools: before && before.tools.length >= MOST_TOOLS ? before.tools : [...(before?.tools ?? []), ...tools].slice(0, MOST_TOOLS), ...tokens });
  };

  const opened = openAgentFile(home, file);
  if (opened === null) throw new Error(`${file} is gone.`);
  try {
    let position = from;
    let lineAt = from;
    let rest: Buffer[] = [];
    let kept = 0;
    let tooLong = false;
    for (;;) {
      signal?.throwIfAborted();
      const { bytesRead, buffer } = await read(opened, Buffer.allocUnsafe(piece), 0, piece, position);
      position += bytesRead;
      let start = 0;
      for (let end = buffer.subarray(0, bytesRead).indexOf(10); end !== -1; end = buffer.subarray(0, bytesRead).indexOf(10, start)) {
        if (!tooLong) take(Buffer.concat([...rest, buffer.subarray(start, end)]), lineAt);
        rest = [];
        kept = 0;
        tooLong = false;
        start = end + 1;
        lineAt = position - bytesRead + start;
      }
      if (start < bytesRead && !tooLong) {
        rest.push(buffer.subarray(start, bytesRead));
        kept += bytesRead - start;
        tooLong = kept > mostLine;
      }
      if (tooLong) {
        // Nothing of this line is kept. The reading can go on from here, also in a later part, where what is left of
        // the line counts as a damaged one.
        rest = [];
        kept = 0;
        last = null;
        lineAt = position;
      }
      const open = last as { id: string; at: number } | null;
      const next = open?.at ?? lineAt;
      const end = bytesRead === 0;
      // A part ends only where it brought the reading further, or one very long request would be read for ever.
      if (end || (position - from >= part && next > from)) return { requests: [...requests.values()], next, open: open?.id ?? null, end, size: position };
    }
  } finally {
    fs.closeSync(opened);
  }
}
