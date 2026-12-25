import path from "node:path";
import { agentPaths } from "@catervas/core";
import type { UsageRow, UsageSum } from "./store-agent.js";
import type { Store } from "./store.js";
import { USAGE_KINDS, readRecord, recordFiles, shareOf, subAgentOf, type RecordFile, type UsageKind, type UsageRequest, type UsageTokens } from "./usage-records.js";

/*
 * How many tokens each thread draws, and on what (owner, 24 December 2026). The person sees it in Settings, under Usage.
 *
 * The numbers come from the session records that Claude Code keeps on this computer. They can hold gigabytes, so they
 * are read in the background, one file at a time and only what is new, and the sums are kept in the database. The sums
 * stay when a record is deleted. Other agent programs are not measured yet.
 */

/** The periods that the person can choose, in days with today. 0 is everything. */
export const USAGE_DAYS = [1, 7, 30, 0] as const;
export type UsageDays = (typeof USAGE_DAYS)[number];

export interface UsageTotals extends UsageTokens {
  /** All four together. */
  tokens: number;
  requests: number;
}

export type UsageByKind = { kind: UsageKind; tokens: number }[];

export interface UsageThread {
  agentId: string;
  agentName: string;
  /** Null for use that belongs to no thread of Catervas: a deleted thread, or Claude Code in the terminal. */
  sessionId: string | null;
  title: string | null;
  /** Null for a thread of a program that Catervas does not measure yet. */
  tokens: number | null;
  requests: number;
  /** The model that drew most in the thread itself. */
  model: string | null;
  /** The program's name, such as "Codex". */
  program: string;
  working: boolean;
  settled: boolean;
  job: string | null;
  lastActiveAt: number | null;
}

export interface UsageView {
  /** How far the reading is, or null when nothing is read now. */
  reading: { done: number; total: number } | null;
  /** When the records were last read to their end, since Catervas started. */
  at: number | null;
  /** How many records could not be read the last time. */
  failed: number;
  totals: UsageTotals;
  kinds: UsageByKind;
  /** The threads that drew most, first. Those that are not measured are at the end. */
  threads: UsageThread[];
  /** How many more threads there are than the list holds. */
  more: number;
  measured: number;
  unmeasured: number;
  /** The programs of the threads that are not measured. */
  programs: string[];
  /** What the use cost at API prices. `since` is the first day that Catervas noted. Null when it noted nothing. */
  cost: { usd: number; since: string } | null;
  /** The first day with counted tokens. */
  since: string | null;
  /** The first day of the chosen period, or null for everything. */
  from: string | null;
}

export interface UsageThreadView {
  totals: UsageTotals;
  kinds: UsageByKind;
  subAgents: { id: string; name: string | null; model: string | null; tokens: number }[];
  /** How many tokens the last request sent, over all time. */
  context: number | null;
  createdAt: number;
}

export interface UsageSession {
  sessionId: string;
  /** The id that the agent's program gave it, which names its record. */
  programId: string;
  title: string | null;
  createdAt: number;
  lastActiveAt: number;
  working: boolean;
  job: string | null;
}

export interface UsageHost {
  /** Every agent, with its program. */
  agents(): { id: string; name: string; program: string; programId: string }[];
  sessions(agentId: string): UsageSession[];
  settled(agentId: string, sessionId: string): boolean;
}

/** The programs whose records Catervas reads. */
const MEASURED = new Set(["claude-code"]);
/** The longest list of threads. */
const LISTED = 100;
/** How long after a reply its thread is read, so that the program wrote everything. */
const AFTER_REPLY_MS = 3000;
const DAY = 24 * 60 * 60 * 1000;

/** The day of a moment on this computer's own clock, such as "2026-12-24". */
export function dayOf(ms: number): string {
  const date = new Date(ms);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/** The first day of a period of so many days that ends today. */
export function firstDay(days: UsageDays, now: number): string | null {
  if (days === 0) return null;
  const date = new Date(now);
  // Noon, so that a day of 23 or 25 hours changes nothing.
  return dayOf(new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12).getTime() - (days - 1) * DAY);
}

const tokensOf = (each: UsageTokens) => each.input + each.cacheWrite + each.cacheRead + each.output;

/** What a request adds to the sums of its day. */
export function rowsOf(request: UsageRequest, kind: RecordFile["kind"]): UsageRow[] {
  return [...shareOf(request, kind)].map(([work, share]) => ({
    day: dayOf(request.at),
    model: request.model ?? "",
    kind: work,
    requests: share,
    input: share * request.input,
    cacheWrite: share * request.cacheWrite,
    cacheRead: share * request.cacheRead,
    output: share * request.output,
  }));
}

function totalsOf(sums: UsageSum[]): UsageTotals {
  const totals = { tokens: 0, requests: 0, input: 0, cacheWrite: 0, cacheRead: 0, output: 0 };
  for (const each of sums) {
    totals.tokens += tokensOf(each);
    for (const key of ["requests", "input", "cacheWrite", "cacheRead", "output"] as const) totals[key] += each[key];
  }
  for (const key of Object.keys(totals) as (keyof UsageTotals)[]) totals[key] = Math.round(totals[key]);
  return totals;
}

/** The tokens of each group, largest first. A group below one token is left out. */
function largest<T>(sums: UsageSum[], groupOf: (sum: UsageSum) => T): [T, number][] {
  const groups = new Map<T, number>();
  for (const each of sums) groups.set(groupOf(each), (groups.get(groupOf(each)) ?? 0) + tokensOf(each));
  return [...groups].filter(([, tokens]) => tokens >= 0.5).map(([group, tokens]): [T, number] => [group, Math.round(tokens)]).sort((a, b) => b[1] - a[1]);
}

const byKind = (sums: UsageSum[]): UsageByKind =>
  largest(sums, (each) => (USAGE_KINDS as readonly string[]).includes(each.kind) ? (each.kind as UsageKind) : "other").map(([kind, tokens]) => ({ kind, tokens }));

export class Usage {
  private reading: { done: number; total: number } | null = null;
  private at: number | null = null;
  private failed = 0;
  private work: Promise<void> | null = null;
  private readonly control = new AbortController();
  /** Threads whose reply just ended, by agent and program id, with the timer that reads them. */
  private readonly replied = new Map<string, NodeJS.Timeout>();

  constructor(
    private readonly home: string,
    private readonly store: Store,
    private readonly host: UsageHost,
    private readonly now: () => number = Date.now,
  ) {}

  /** Read what is new in every record, or join the reading that goes on. */
  measure(): void {
    if (this.work || this.control.signal.aborted) return;
    this.reading = { done: 0, total: 0 };
    this.work = this.readAll()
      .catch((error: Error) => {
        if (!this.control.signal.aborted) console.error("The reading of the session records ended early:", error);
      })
      .finally(() => {
        this.work = null;
        this.reading = null;
      });
  }

  /** A reply ended in a thread. Its records are read soon, so that its numbers stay when the program deletes them. */
  replyEnded(agentId: string, programId: string): void {
    if (this.control.signal.aborted) return;
    const key = `${agentId} ${programId}`;
    clearTimeout(this.replied.get(key));
    const timer = setTimeout(() => {
      this.replied.delete(key);
      // The reading of everything can be past this thread, so it is read after that.
      void Promise.resolve(this.work)
        .then(() => this.readAgent(agentId, programId))
        .catch((error: Error) => {
          if (!this.control.signal.aborted) console.error("The records of a thread could not be read:", error);
        });
    }, AFTER_REPLY_MS);
    timer.unref();
    this.replied.set(key, timer);
  }

  async close(): Promise<void> {
    this.control.abort();
    for (const timer of this.replied.values()) clearTimeout(timer);
    this.replied.clear();
    await this.work;
  }

  /** The use of some agents from the first day of a period on. */
  view(agentIds: ReadonlySet<string>, days: UsageDays): UsageView {
    const from = firstDay(days, this.now());
    const all: UsageSum[] = [];
    const measured: UsageThread[] = [];
    const unmeasured: UsageThread[] = [];
    const cost = { usd: 0, since: null as string | null };
    let since: string | null = null;
    const earlier = (a: string | null, b: string | null) => (a === null || (b !== null && b < a) ? b : a);
    for (const agent of this.host.agents()) {
      if (!agentIds.has(agent.id)) continue;
      const sums = this.store.usageSums(agent.id, from ?? "");
      all.push(...sums);
      since = earlier(since, this.store.usageSince(agent.id));
      const paid = this.store.usageCost(agent.id, from ?? "");
      cost.usd += paid.usd;
      cost.since = earlier(cost.since, paid.since);

      const byRecord = new Map<string, UsageSum[]>();
      for (const each of sums) byRecord.set(each.recordId, [...(byRecord.get(each.recordId) ?? []), each]);
      const agentOf = { agentId: agent.id, agentName: agent.name, program: agent.program };
      for (const session of this.host.sessions(agent.id)) {
        const own = byRecord.get(session.programId);
        byRecord.delete(session.programId);
        const { sessionId, title, working, job, lastActiveAt } = session;
        const thread = { ...agentOf, sessionId, title, working, job, lastActiveAt, settled: false };
        if (own) measured.push({ ...thread, ...drawn(own) });
        else if (!MEASURED.has(agent.programId) && title !== null && (from === null || dayOf(lastActiveAt) >= from)) unmeasured.push({ ...thread, tokens: null, requests: 0, model: null });
      }
      const rest = [...byRecord.values()].flat();
      if (rest.length > 0) measured.push({ ...agentOf, sessionId: null, title: null, working: false, job: null, lastActiveAt: null, settled: false, ...drawn(rest) });
    }
    measured.sort((a, b) => b.tokens! - a.tokens!);
    unmeasured.sort((a, b) => b.lastActiveAt! - a.lastActiveAt!);
    const threads = [...measured, ...unmeasured];
    return {
      reading: this.reading,
      at: this.at,
      failed: this.failed,
      totals: totalsOf(all),
      kinds: byKind(all),
      threads: threads.slice(0, LISTED).map((each) => (each.sessionId === null ? each : { ...each, settled: this.host.settled(each.agentId, each.sessionId) })),
      more: Math.max(0, threads.length - LISTED),
      measured: measured.filter((each) => each.sessionId !== null).length,
      unmeasured: unmeasured.length,
      programs: [...new Set(unmeasured.map((each) => each.program))].sort(),
      cost: cost.since === null ? null : { usd: cost.usd, since: cost.since },
      since,
      from,
    };
  }

  /** What one thread drew in a period, or null when there is no such thread. */
  thread(agentId: string, sessionId: string, days: UsageDays): UsageThreadView | null {
    const session = this.host.sessions(agentId).find((each) => each.sessionId === sessionId);
    if (!session) return null;
    const sums = this.store.usageSums(agentId, firstDay(days, this.now()) ?? "", session.programId);
    const known = this.store.usageSubAgents(agentId, session.programId);
    return {
      totals: totalsOf(sums),
      kinds: byKind(sums),
      subAgents: largest(sums.filter((each) => each.subAgentId !== ""), (each) => each.subAgentId).map(([id, tokens]) => ({ id, name: known.get(id)?.name ?? null, model: known.get(id)?.model ?? null, tokens })),
      context: this.store.usageContext(agentId, session.programId),
      createdAt: session.createdAt,
    };
  }

  private async readAll(): Promise<void> {
    const waiting: { agentId: string; files: Awaited<ReturnType<Usage["newIn"]>> }[] = [];
    for (const agent of this.host.agents()) waiting.push({ agentId: agent.id, files: await this.newIn(agent.id) });
    this.reading = { done: 0, total: waiting.reduce((sum, each) => sum + each.files.length, 0) };
    let failed = 0;
    for (const { agentId, files } of waiting) {
      for (const each of files) {
        if (!(await this.readFile(agentId, each))) failed += 1;
        this.reading = { ...this.reading, done: this.reading.done + 1 };
      }
    }
    this.failed = failed;
    this.at = this.now();
  }

  private async readAgent(agentId: string, recordId: string): Promise<void> {
    for (const each of await this.newIn(agentId, recordId)) await this.readFile(agentId, each);
  }

  /** The records of an agent that are longer or shorter than when they were last read, and where to read on. */
  private async newIn(agentId: string, recordId?: string): Promise<{ file: RecordFile; from: number }[]> {
    const { home } = agentPaths(agentId, this.home);
    const known = this.store.usageFiles(agentId);
    const found: { file: RecordFile; from: number }[] = [];
    for (const file of await recordFiles(home, recordId)) {
      this.control.signal.throwIfAborted();
      const before = known.get(path.relative(home, file.file));
      if (before?.size === file.size) continue;
      // A record that got shorter was written anew. Its requests are known by their ids.
      found.push({ file, from: before && before.readTo <= file.size ? before.readTo : 0 });
    }
    return found;
  }

  private async readFile(agentId: string, { file, from }: { file: RecordFile; from: number }): Promise<boolean> {
    const { signal } = this.control;
    const { home } = agentPaths(agentId, this.home);
    const name = path.relative(home, file.file);
    try {
      if (file.subAgentId !== "") {
        const { name: title, model } = await subAgentOf(file.file, home);
        if (!this.store.getAgent(agentId)) return true;
        this.store.setUsageSubAgent(agentId, file.recordId, file.subAgentId, title, model);
      }
      for (let start = from; ; ) {
        const part = await readRecord(file.file, file.kind, start, { signal, home });
        // The person can delete an agent at any moment.
        if (!this.store.getAgent(agentId)) return true;
        const last = file.kind === "thread" ? part.requests.at(-1) : undefined;
        this.store.addUsage(agentId, {
          file: name,
          recordId: file.recordId,
          subAgentId: file.subAgentId,
          requests: part.requests.map((request) => ({ id: request.id, rows: rowsOf(request, file.kind) })),
          open: part.open,
          readTo: part.next,
          size: part.end ? part.size : -1,
          context: last ? last.input + last.cacheWrite + last.cacheRead : null,
        });
        if (part.end) return true;
        start = part.next;
      }
    } catch (error) {
      signal.throwIfAborted();
      // The program can delete a record meanwhile.
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return true;
      console.error(`Catervas could not read the session record ${name}:`, error);
      return false;
    }
  }
}

/** What a thread drew, and the model that drew most in the thread itself. */
function drawn(sums: UsageSum[]): Pick<UsageThread, "tokens" | "requests" | "model"> {
  const { tokens, requests } = totalsOf(sums);
  const own = sums.filter((each) => each.subAgentId === "");
  return { tokens, requests, model: largest(own.length > 0 ? own : sums, (each) => each.model)[0]?.[0] || null };
}
