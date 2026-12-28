import { itemLine, type ContextFile } from "@catervas/core";
import { CatervasError } from "../errors.js";
import { parseJobSave } from "../job-book.js";
import type { WakeupsFor, Wakeups } from "../wakeups.js";
import { workspaceRunner, type CleanupHost } from "./cleanup.js";
import type { ContextCenter } from "./context-center.js";
import type { ContextFaultRecord } from "./context-data.js";

/*
 * The job context-learn (spec "Context center: each project's context", "How the context improves itself", 6): once a
 * week, Catervas starts a run of this job, in which an agent of the workspace reads the threads whose work went
 * wrong, groups the faults that repeat, and proposes one `trap` item for each group, with the runs as evidence,
 * through propose_context_change.
 *
 * - What it reads. The faults recorded in context_faults (ContextCenter.recordFault), one row for each fault and
 *   conversation. Since threads (19 December 2026) a thread records there when the person opens a finished request
 *   again, when every pull request of a code request closes without a merge, when the agent stops three times without
 *   progress, and when a check of a linked pull request fails (threads.ts, thread-pull-requests.ts). The agent cannot
 *   read other conversations, so the step carries what each recorded: the fault's key, its text and the thread.
 * - When. Code decides, never the model, and never the job's schedule: the first fault a conversation records sets a
 *   wake-up a week after the last run (or a week from now before the first). When it goes off, check() starts a run
 *   only when a conversation failed since the last run and at least two conversations of the last four weeks failed,
 *   because a fault seen once cannot repeat. No run starts within a week of the last, or while its proposals wait.
 * - Proof of origin. As for context-cleanup: Catervas makes the job itself, keeps its id and its last run in
 *   context_jobs, and writes its steps again from code before each run. Only that run's conversation can propose as
 *   "job context-learn". context_learn_runs keeps the conversations the run was started with.
 * - What it may propose (refuseLearn): only add, only the kind trap, only in the memory or a code map note, and only with
 *   evidence that names at least two of the run's conversations. A group of runs that already backs a proposal of an
 *   earlier run that waits or was approved is not proposed again. Approval is the same as for every proposal
 *   (proposals.ts decideByItself): it waits for the person unless the workspace accepts lessons by themselves.
 */

export const LEARN_JOB = "context-learn";
export const LEARN_SOURCE = `job ${LEARN_JOB}`;

const DAY_MS = 24 * 60 * 60 * 1000;
/** The least time between two runs. */
export const LEARN_EVERY_MS = 7 * DAY_MS;
/** How far back a run looks for conversations that failed, so that a fault of last week can repeat this week. */
export const LEARN_LOOKBACK_MS = 28 * DAY_MS;
/** The most conversations one run reads, the newest first. */
export const LEARN_MOST_RUNS = 30;
/** The characters of a fault's text the step carries. */
const FAULT_TEXT_KEPT = 400;

/** What the job needs of the host: the job book and runner of context-cleanup, and the wake-ups. */
export interface LearnHost extends CleanupHost {
  wakeupsFor: WakeupsFor;
  /**
   * The agent that reads these conversations, and which of them it can read. Left out, `runner` reads them all. An
   * agent in a container writes a part of what its threads record, so that text goes to no agent on this computer.
   */
  reader?(groupId: string, conversations: readonly string[]): LearnReader;
}

export interface LearnReader {
  runner: string | null;
  conversations: readonly string[];
}

/** A member of the workspace, as the choice of the reader sees it. */
type Member = Parameters<typeof workspaceRunner>[0][number] & { runtime: { type: string } };

/**
 * Who reads the conversations that failed. When an agent in a container had one of them, or nobody knows whose it was,
 * an agent in a container reads them all. Without one that can, an agent on this computer reads only those of the
 * agents on this computer: work never leaves a container without a question to the person (askToHandOver, manager.ts).
 */
export function learnReader(members: readonly Member[], conversations: readonly string[], holds: (agentId: string, conversation: string) => boolean): LearnReader {
  const runner = workspaceRunner(members);
  const onComputer = members.filter((member) => member.runtime.type === "local");
  const own = conversations.filter((conversation) => onComputer.some((member) => holds(member.id, conversation)));
  if (own.length === conversations.length || !onComputer.some((member) => member.id === runner)) return { runner, conversations };
  const contained = workspaceRunner(members.filter((member) => member.runtime.type !== "local"));
  return contained !== null ? { runner: contained, conversations } : { runner, conversations: own };
}

/** One conversation that failed, with the faults it recorded. */
export interface LearnRun {
  conversation: string;
  /** Where its faults came from, such as "card kcard_…", from the newest record that names one. */
  source: string;
  /** When it last recorded a fault. */
  at: number;
  faults: { fault: string; text: string }[];
}

/** The conversations that recorded faults, the newest first, each with its faults. */
export function learnRuns(records: readonly ContextFaultRecord[]): LearnRun[] {
  const runs = new Map<string, LearnRun>();
  for (const record of records) {
    const run = runs.get(record.conversation) ?? { conversation: record.conversation, source: "", at: 0, faults: [] };
    run.at = Math.max(run.at, record.at);
    if (record.source) run.source = record.source;
    run.faults.push({ fault: record.fault, text: record.text });
    runs.set(record.conversation, run);
  }
  return [...runs.values()].sort((a, b) => b.at - a.at || a.conversation.localeCompare(b.conversation));
}

const day = (at: number) => new Date(at).toISOString().slice(0, 10);
const cut = (text: string, most: number) => (text.length <= most ? text : `${text.slice(0, most - 1).trimEnd()}…`);

const RULES = [
  "Rules:",
  "- Group the runs whose faults have the same cause, even when their words differ. Propose one trap for each group of at least two runs: propose_context_change with action add, kind trap. When the same runs share two causes, write both in one trap, because Catervas takes one trap for each group of runs.",
  '- Put the trap in the memory (file "memory"), or in the code map note of the one area it belongs to (file "repository/area", as the code map index names it).',
  "- Write the trap in one or two sentences: what goes wrong, and what to do instead. Write no card ids, dates or names of conversations in it.",
  '- In evidence, name each run of the group by its conversation, as "conversation <id> (<card>): <what failed>". Catervas refuses a trap that names fewer than two of the runs listed here.',
  "- Propose nothing for a fault that only one run hit, for a fault of the model's service, a sign-in or the network, or for a trap that the memory already holds.",
  "- Each proposal waits for the person in the Context center unless the workspace accepts lessons by themselves.",
  "- At the end, report the step with finish_step. In its summary, list each trap you proposed and the runs behind it, or say that no fault repeats.",
].join("\n");

/** The step's text: the rules, the runs and their faults, and what the context already holds. */
/** The most characters of a job step (WORKFLOW_LIMITS.text, with room to spare). */
const STEP_LIMIT = 9_800;

/**
 * The step's text: the rules, the runs and their faults, and what the context already holds. The runs that do not fit
 * are left out from the oldest, never the rules or the context at the end. Gives back the runs it lists too, which are
 * the only ones a proposal of the run may name.
 */
export function learnStep(runs: readonly LearnRun[], context: { traps: string[]; notes: string[] }, limit = STEP_LIMIT): { text: string; listed: LearnRun[] } {
  const block = (run: LearnRun, index: number) =>
    [
      `Run ${index + 1}: conversation ${run.conversation}${run.source ? ` (${run.source})` : ""}, ${day(run.at)}`,
      ...run.faults.map((fault) => `  - ${fault.fault}${fault.text ? `: ${cut(fault.text.replace(/\s+/g, " ").trim(), FAULT_TEXT_KEPT)}` : ""}`),
    ].join("\n");
  const end = [
    "",
    context.traps.length > 0 ? "The traps the memory holds now:" : "The memory holds no trap yet.",
    ...context.traps,
    ...(context.notes.length > 0 ? ["", `The code map notes: ${context.notes.join(", ")}.`] : []),
  ].join("\n");
  const listed: LearnRun[] = [];
  const blocks: string[] = [];
  let used = RULES.length + end.length + 400;
  for (const run of runs) {
    const text = block(run, listed.length);
    if (used + text.length + 1 > limit) break;
    used += text.length + 1;
    listed.push(run);
    blocks.push(text);
  }
  const text = [
    `Learn from the threads of this workspace whose work went wrong in the last four weeks: a result the person sent back, a pull request closed without a merge, an agent that stopped without progress, or a failed check. ${listed.length} are listed${listed.length < runs.length ? `, the newest of ${runs.length}` : ""}.`,
    "",
    RULES,
    "",
    "The runs, the newest first, with the faults each recorded:",
    ...blocks,
    end,
  ].join("\n");
  // The memory's traps alone can take a step over its limit: cut them at a whole line, keeping the rules and the runs.
  return { text: text.length <= limit ? text : `${text.slice(0, text.lastIndexOf("\n", limit - 30))}\n(More traps did not fit.)`, listed };
}

export type LearnCheck = { runId: string; conversations: string[] } | { skipped: string };

export class ContextLearn {
  private readonly now: () => number;
  private readonly wakeups: Wakeups;

  constructor(
    private readonly center: ContextCenter,
    private readonly host: LearnHost,
    options: { now?: () => number } = {},
  ) {
    this.now = options.now ?? Date.now;
    this.wakeups = host.wakeupsFor(LEARN_JOB, (groupId) => this.woken(groupId), this.now);
    center.onFault((groupId) => this.arm(groupId));
  }

  /** Begin going off: a wake-up kept from before goes off at its time, or at once if that has passed. */
  start(): void {
    this.wakeups.start();
  }

  close(): void {
    this.wakeups.close();
  }

  /** Whether a look at the workspace is set. */
  armed(groupId: string): boolean {
    return this.wakeups.has(groupId);
  }

  /** A week after the last run, or a week from now before the first. */
  private dueAt(groupId: string): number {
    const started = this.center.contextJob(groupId, LEARN_JOB)?.startedAt;
    return started != null ? Math.max(this.now(), started + LEARN_EVERY_MS) : this.now() + LEARN_EVERY_MS;
  }

  /** A conversation recorded a fault: look a week after the last run, unless a look is already set. */
  arm(groupId: string): void {
    if (this.wakeups.has(groupId)) return;
    this.wakeups.set(groupId, this.dueAt(groupId));
  }

  private woken(groupId: string): void {
    const result = this.check(groupId);
    if ("runId" in result) return;
    // Nothing started, though something may still be learned: look again, at the earliest a day from now.
    const started = this.center.contextJob(groupId, LEARN_JOB)?.startedAt ?? null;
    if (this.center.faultRecords(groupId, started ?? this.now() - LEARN_LOOKBACK_MS).length > 0) {
      this.wakeups.set(groupId, Math.max(this.now() + DAY_MS, (started ?? 0) + LEARN_EVERY_MS));
    }
  }

  /** The conversations a run started now would read, the newest first. */
  runs(groupId: string, now = this.now()): LearnRun[] {
    return learnRuns(this.center.faultRecords(groupId, now - LEARN_LOOKBACK_MS)).slice(0, LEARN_MOST_RUNS);
  }

  /**
   * Start a run of the learning job when it is due and something can repeat. Gives back the run's id and the
   * conversations it reads, or why no run started. A run that cannot start changes nothing.
   */
  check(groupId: string, now = this.now()): LearnCheck {
    const kept = this.center.contextJob(groupId, LEARN_JOB);
    if (kept?.startedAt != null && now - kept.startedAt < LEARN_EVERY_MS) return { skipped: "The learning job ran less than a week ago." };
    if (this.center.proposals(groupId, "waiting").some((proposal) => proposal.source === LEARN_SOURCE)) {
      return { skipped: "Proposals of the last learning run still wait for the person." };
    }
    const failed = this.runs(groupId, now);
    const { runner, conversations: readable } = this.host.reader?.(groupId, failed.map((run) => run.conversation)) ?? {
      runner: this.host.runner(groupId),
      conversations: failed.map((run) => run.conversation),
    };
    const runs = failed.filter((run) => readable.includes(run.conversation));
    const since = kept?.startedAt ?? Number.NEGATIVE_INFINITY;
    if (!runs.some((run) => run.at >= since)) return { skipped: "No card conversation failed or needed a repair since the last learning run." };
    if (runs.length < 2) return { skipped: "Only one conversation failed, so no fault can repeat yet." };
    if (runner === null) return { skipped: "The workspace has no agent to run the learning job." };
    try {
      const { jobId, listed } = this.writeJob(groupId, runner, runs, kept?.jobId ?? null);
      const run = this.host.book.runNow(jobId, { groupId });
      const conversations = listed.map((each) => each.conversation);
      this.center.contextJobStarted(groupId, LEARN_JOB, run.id, {});
      this.center.learnRunStarted(groupId, run.id, conversations);
      return { runId: run.id, conversations };
    } catch (error) {
      if (error instanceof CatervasError) return { skipped: error.message };
      throw error;
    }
  }

  /** Make the job, or write its step again from the runs as they are now. Gives back its id and the runs its step lists. */
  private writeJob(groupId: string, runner: string, runs: LearnRun[], jobId: string | null): { jobId: string; listed: LearnRun[] } {
    const files = this.center.list(groupId).files;
    const memory = files.find((file) => file.kind === "memory");
    const traps = memory ? (this.center.read(groupId, memory.id).items ?? []).filter((item) => item.kind === "trap").map(itemLine) : [];
    const notes = files.filter((file) => file.kind === "codemap-note").map((file) => `${file.repository}/${file.name}`);
    const step = learnStep(runs, { traps, notes });
    const input = parseJobSave({
      name: LEARN_JOB,
      // Catervas starts it itself; it stays off, so that it never wakes on this schedule (a job needs one way to wake).
      // A person who switches it on gets runs with old steps, which cannot propose: only the run Catervas started can.
      schedule: { days: ["monday"], time: "03:00" },
      steps: [{ key: "learn", kind: "task", title: "Learn from the faults that repeat", instructions: step.text }],
      runner,
    });
    const exists = jobId !== null && this.host.book.list({ groupId }).some((job) => job.id === jobId);
    if (exists) return { jobId: this.host.book.save(jobId, input, { groupId }).id, listed: step.listed };
    // A person deleted it, or it was never made: Catervas makes it again, because the Context center needs it.
    const made = this.host.book.create({ groupId }, input, { on: false });
    this.center.keepContextJob(groupId, LEARN_JOB, made.id);
    return { jobId: made.id, listed: step.listed };
  }
}

/** The conversations of a run of context-learn that a text names. */
function named(conversations: readonly string[], text: string): string[] {
  // A whole id only, so that "sess_1" is not found inside "sess_12".
  const whole = (id: string) => new RegExp(`(^|[^\\w-])${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\w-])`);
  return conversations.filter((conversation) => whole(conversation).test(text));
}

/**
 * Why a proposal of context-learn is refused, or null: it only adds traps, in the memory or a code map note, each with
 * at least two of its run's conversations as evidence, and never a group of runs that an earlier proposal stands on,
 * whatever the person decided about it.
 */
export function refuseLearn(center: ContextCenter, groupId: string, file: Pick<ContextFile, "kind">, args: Record<string, unknown>): string | null {
  if (args.action !== "add") return "The learning job only adds trap items: use action add.";
  if (args.kind !== "trap") return "The learning job only proposes items of the kind trap.";
  if (file.kind !== "memory" && file.kind !== "codemap-note") return 'A trap goes in the memory ("memory") or in a code map note ("repository/area").';
  const runId = center.contextJob(groupId, LEARN_JOB)?.runId;
  const conversations = runId ? center.learnRun(groupId, runId) : [];
  const evidence = typeof args.evidence === "string" ? args.evidence : "";
  const cited = named(conversations, evidence);
  if (cited.length < 2) {
    return "Name at least two of the runs that the step lists, each by its conversation id, in evidence: a trap stands on a fault that repeats.";
  }
  const earlier = center
    .proposals(groupId)
    .find((proposal) => proposal.source === LEARN_SOURCE && cited.every((conversation) => named([conversation], proposal.evidence).length > 0));
  if (earlier) return `These runs already back the proposal ${earlier.id} (${earlier.state}), so this trap is not proposed again.`;
  return null;
}

