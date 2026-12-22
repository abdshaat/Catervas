import { retiredProgram } from "@catervas/adapters";
import { cleanupNeeds, itemLine, projectSections, type CleanupNeed, type ContextFile, type ContextProposal } from "@catervas/core";
import { CatervasError } from "../errors.js";
import { parseJobSave, type JobBook } from "../job-book.js";
import type { ContextCenter } from "./context-center.js";

/*
 * The job context-cleanup (spec "Context center: each project's context", "How the context improves
 * itself", 5): when a file is within CONTEXT_LIMITS.cleanupWithin of its limit, or the text that loads on every call
 * is within that share of the shared limit, Catervas starts a run of this job, in which an agent of the workspace
 * proposes changes one item at a time. It joins items that say the same thing and removes items that no longer hold,
 * with a reason for each. It never adds an item and never writes a new text for a whole file.
 *
 * - When. Code decides, never the model: cleanupNeeds (core) after each new version of a file. No run starts while one
 *   is going, while proposals of an earlier clean-up still wait, or within CLEANUP_GAP_MS of the last start, so that
 *   approving its proposals one by one does not start a paid run each time.
 * - Proof of origin. Catervas makes the job itself and keeps its id in context_jobs, with the run it started last. A
 *   proposal counts as the clean-up's only from the conversation of that run (ContextCenter.contextJobOfRun). An agent
 *   can make a job of any name or change this job's steps, so the steps are written again from code before each run.
 * - What it may propose (refuseCleanup): only change and remove, and only on the files the run was started for.
 * - Approval (cleanupWaits): with "Accept lessons by themselves" on, Catervas approves a clean-up proposal by itself
 *   only while the run's changes together remove at most CONTEXT_LIMITS.removalWaitsAbove of the file, measured
 *   against its size when the run started. A clean-up of five small removals is one clean-up.
 */

/** The job's name, as the Schedule tab shows it and as its proposals' source names it ("job context-cleanup"). */
export const CLEANUP_JOB = "context-cleanup";
export const CLEANUP_SOURCE = `job ${CLEANUP_JOB}`;

/** The least time between two runs that Catervas starts itself. */
export const CLEANUP_GAP_MS = 24 * 60 * 60 * 1000;

/** What the clean-up needs of the host. */
export interface CleanupHost {
  book: Pick<JobBook, "create" | "save" | "runNow" | "list">;
  /** The agent that runs the workspace's own jobs: its first agent people talk to, or null. */
  runner(groupId: string): string | null;
}

/** The agent that runs the workspace's own jobs: its first agent people talk to whose program Catervas still runs. */
export function workspaceRunner(members: readonly { id: string; jobsOnly?: boolean; harness?: { id: string } }[]): string | null {
  return members.find((member) => !member.jobsOnly && (member.harness === undefined || retiredProgram(member.harness.id) === null))?.id ?? null;
}

/** Why a file is cleaned, in words for the step. */
function whyWords(need: CleanupNeed, total: { characters: number; limit: number }): string {
  const number = (value: number) => value.toLocaleString("en-US");
  return need.why === "file"
    ? `It holds ${number(need.characters)} of its ${number(need.limit)} characters.`
    : `The project description, the code map indexes and the memory load on every call, and together they hold ${number(total.characters)} of ${number(total.limit)} characters.`;
}

/** How a proposal names the file, as propose_context_change takes it. */
export function fileArgument(file: Pick<ContextFile, "kind" | "name" | "repository">): string {
  return file.kind === "codemap-note" ? `${file.repository}/${file.name}` : file.kind;
}

const RULES = [
  "Rules:",
  "- Join items that say the same thing: change the item you keep to one text that holds what each said (action change, item its id), then remove each other one (action remove), with the reason \"Joined into <id of the kept item>\".",
  "- Remove an item that no longer holds (action remove), with the reason it no longer holds.",
  "- Give each proposal its evidence: for a join, the ids of the items that say the same thing; for a removal, what shows it no longer holds, such as a commit, a file, a test or a newer item.",
  "- Keep each item's kind. Propose one item at a time. Never add an item, and never write a new text for a whole file. Catervas refuses both.",
  "- Leave an item as it is when you are not sure. A rule the person gave (person-rule) stays unless it says the same as another one.",
  "- Each proposal waits for the person in the Context center unless the workspace accepts lessons by themselves.",
  "- At the end, report the step with finish_step. In its summary, list each item you proposed to remove, with its reason.",
].join("\n");

/** The step's text for one file: why, the rules, and the items with their ids (or the sections of the project). */
export function cleanupStepText(file: ContextFile, need: CleanupNeed, total: { characters: number; limit: number }): string {
  const lines =
    file.kind === "project"
      ? projectSections(file.text).map((section) => `- Section "${section.heading || "(text before the first heading)"}" (${section.text.length.toLocaleString("en-US")} characters)`)
      : (file.items ?? []).map(itemLine);
  const what = file.kind === "project" ? "Its sections" : "Its items";
  return [
    `Clean up the context file "${fileArgument(file)}" with propose_context_change (file: "${fileArgument(file)}"). ${whyWords(need, total)}`,
    "",
    RULES,
    file.kind === "project"
      ? '- In the project description, a proposal changes or removes one section: item is the section\'s heading, and a changed text starts with the heading.'
      : "",
    "",
    `${what}, as the file holds them now:`,
    ...lines,
  ]
    .filter((line, index, all) => !(line === "" && all[index - 1] === ""))
    .join("\n");
}

/** A step's text fits a job step (WORKFLOW_LIMITS.text); a longer one is cut at its last whole line. */
function fitStep(text: string, limit = 9_800): string {
  if (text.length <= limit) return text;
  const cut = text.slice(0, limit);
  return `${cut.slice(0, cut.lastIndexOf("\n"))}\n(The file holds more items than fit here. Clean up these first.)`;
}

export class ContextCleanup {
  private readonly now: () => number;
  private readonly gapMs: number;

  constructor(
    private readonly center: ContextCenter,
    private readonly host: CleanupHost,
    options: { now?: () => number; gapMs?: number } = {},
  ) {
    this.now = options.now ?? Date.now;
    this.gapMs = options.gapMs ?? CLEANUP_GAP_MS;
    center.onChanged((groupId) => void this.check(groupId));
  }

  /** The files to clean now, by code. */
  needs(groupId: string): CleanupNeed[] {
    const files = this.center.list(groupId).files.map((summary) => this.center.read(groupId, summary.id));
    return cleanupNeeds(files, this.center.limits);
  }

  /**
   * Start a run of the clean-up when a file needs it and nothing holds it back. Gives back the run's id, or why no
   * run started. A run that cannot start, for example because the workspace has no agent, changes nothing.
   */
  check(groupId: string): { runId: string } | { skipped: string } {
    const needs = this.needs(groupId);
    if (needs.length === 0) return { skipped: "No file is near its limit." };
    if (this.center.proposals(groupId, "waiting").some((proposal) => proposal.source === CLEANUP_SOURCE)) {
      return { skipped: "Proposals of the last clean-up still wait for the person." };
    }
    const kept = this.center.contextJob(groupId, CLEANUP_JOB);
    if (kept?.startedAt != null && this.now() - kept.startedAt < this.gapMs) return { skipped: "A clean-up started less than a day ago." };
    const runner = this.host.runner(groupId);
    if (runner === null) return { skipped: "The workspace has no agent to run the clean-up." };
    try {
      const jobId = this.writeJob(groupId, runner, needs, kept?.jobId ?? null);
      const run = this.host.book.runNow(jobId, { groupId });
      this.center.contextJobStarted(groupId, CLEANUP_JOB, run.id, Object.fromEntries(needs.map((need) => [need.id, need.characters])));
      return { runId: run.id };
    } catch (error) {
      if (error instanceof CatervasError) return { skipped: error.message };
      throw error;
    }
  }

  /** Make the job, or write its steps again from the files as they are now. Gives back its id. */
  private writeJob(groupId: string, runner: string, needs: CleanupNeed[], jobId: string | null): string {
    const total = this.center.list(groupId).sizes.alwaysLoaded;
    const steps = needs.map((need, index) => {
      const file = this.center.read(groupId, need.id);
      return {
        key: `file${index + 1}`,
        kind: "task" as const,
        title: `Clean up ${fileArgument(file)}`,
        instructions: fitStep(cleanupStepText(file, need, total)),
      };
    });
    const input = parseJobSave({
      name: CLEANUP_JOB,
      // Catervas starts it itself; it stays off, so that it never wakes on this schedule (a job needs one way to wake).
      schedule: { days: "every day", time: "03:00" },
      steps,
      runner,
    });
    const exists = jobId !== null && this.host.book.list({ groupId }).some((job) => job.id === jobId);
    if (exists) return this.host.book.save(jobId, input, { groupId }).id;
    // A person deleted it, or it was never made: Catervas makes it again, because the Context center needs it.
    const made = this.host.book.create({ groupId }, input, { on: false });
    this.center.keepContextJob(groupId, CLEANUP_JOB, made.id);
    return made.id;
  }
}

/**
 * Why a clean-up proposal is refused, or null: the clean-up only joins and removes, and only in the files its run was
 * started for.
 */
export function refuseCleanup(center: ContextCenter, groupId: string, file: Pick<ContextFile, "id">, action: unknown): string | null {
  if (action === "add") return "The clean-up only joins and removes items: use change or remove. It never adds an item.";
  const run = center.contextJob(groupId, CLEANUP_JOB);
  if (!run || !(file.id in run.files)) return "The clean-up works only on the files it was started for, which its steps name.";
  return null;
}

/**
 * Why a proposal of the clean-up waits for the person even with "Accept lessons by themselves" on, or null: when the
 * run's changes to the file, this one with them, remove more than removalWaitsAbove of the file as the run found it.
 */
export function cleanupWaits(center: ContextCenter, groupId: string, proposal: ContextProposal): string | null {
  if (proposal.source !== CLEANUP_SOURCE) return null;
  const started = center.contextJob(groupId, CLEANUP_JOB)?.files[proposal.fileId];
  const size = center.sizeWith(groupId, proposal.id);
  if (size === null) return null;
  const before = started ?? size.now;
  if (before === 0) return null;
  const share = Math.max(0, before - size.after) / before;
  if (share > center.limits.removalWaitsAbove) {
    return `With this change the clean-up removes more than ${Math.round(center.limits.removalWaitsAbove * 100)} % of the file, so it waits for a person.`;
  }
  return null;
}
