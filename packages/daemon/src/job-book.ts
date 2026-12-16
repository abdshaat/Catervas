import { randomBytes } from "node:crypto";
import {
  WAKE_CHOICES,
  buildWorkflow,
  checkWorkflow,
  describeWorkflow,
  JobInput,
  JobStepInput,
  nextWake,
  placeForNewWorkflow,
  stepLabel,
  type BoardDoc,
  type BoardScope,
  type EmailWake,
  type Schedule,
  type Workflow,
} from "@catervas/core";
import { z, ZodError } from "zod";
import { CatervasError } from "./errors.js";
import { JOB_RUN_EFFORT, type EffortLevels, type JobRunner, type JobRunView } from "./job-runs.js";
import { DEFAULT_JOB_EFFORT, NO_JOB_EXTRAS, type JobDrawing, type JobExtras, type JobRow, type JobRunRecord, type JobRunState, type Store } from "./store.js";

/**
 * Jobs, kept on their own. A job belongs to a workspace, or to an agent in no
 * workspace, and needs no whiteboard: it is made, read, changed, switched,
 * run and deleted here, by the Jobs screen and by the agents' job tools alike.
 * It may also be drawn on one whiteboard, when the person or an agent asks;
 * the drawing shows the job itself, so changing either changes the job.
 * Removing the drawing, or deleting the whiteboard, leaves the job as it is.
 * Running is job-runs.ts's.
 */

/** Who a job belongs to: a workspace, or an agent in no workspace. */
export type JobOwner = { groupId: string } | { agentId: string };

/** What the job book needs from the rest of Catervas. */
export interface JobBookHost {
  /** The agents of a workspace, and whether each only runs jobs. */
  members(groupId: string): { id: string; name: string; jobsOnly?: boolean }[];
  /** An agent's name, or null when it has been deleted. */
  agentName(agentId: string): string | null;
  /** The effort levels the agent's harness offers, or null when it offers none. */
  efforts(agentId: string): EffortLevels;
  /** The whiteboards a job of this owner may be drawn on. */
  boards(owner: JobOwner): { scope: BoardScope; boardId: string; name: string }[];
  /** What is on a whiteboard now. */
  doc(scope: BoardScope): BoardDoc;
  /** Tell open dashboards that these whiteboards changed, by their rows. */
  boardsChanged(boardIds: string[]): void;
  /**
   * The models the agent's program offers, once a conversation has told Catervas, or null while they are not known.
   * A host whose agents cannot be given a model per job leaves this out.
   */
  models?(agentId: string): ModelChoices;
  /** The connectors and skills on the shelf, which a job can be given. A host without a shelf leaves this out. */
  shelf?(): JobShelf;
  /** Of a connector's keys, those a job does not hold yet. */
  missingKeys?(jobId: string, connector: string): string[];
  /** Forget the keys a deleted job held. */
  forgetKeys?(jobId: string): void;
  /**
   * For a host that watches GitHub for pull request comments, so that a job can wake for them (card kcard_716c18fa97):
   * the repositories the person chose for a workspace, or null when it has no GitHub account or no choice yet. A host
   * that does not watch, such as the cloud for now, leaves this out, and such jobs are refused.
   */
  pullRequestRepositories?(groupId: string): string[] | null;
  /**
   * For a host with the Email section of Settings, so that a job can wake for each email that arrives (card kcard_716c18fa97): why
   * a workspace's job cannot watch this mailbox with this agent, or null when it can. A host without the Email section of Settings,
   * such as the cloud for now, leaves this out, and such jobs are refused.
   */
  emailWakeProblem?(groupId: string, wake: EmailWake, runnerId: string | null): string | null;
  /**
   * The categories of connectors that runs of a job had to ask about and that are still at Ask for the agent that
   * runs it. A host without levels of access, such as the cloud for now, leaves this out.
   */
  accessNeeds?(jobId: string, runnerId: string): JobAccessNeed[];
  /**
   * True where Catervas can run a job's Run code steps (card kcard_00634ff13a). A host that cannot yet, such as the
   * cloud, leaves this out, and a job with such a step is refused.
   */
  runsCode?: boolean;
}

/** A category of a connector that a job's runs ask about, as the job's screen names it. */
export interface JobAccessNeed {
  connector: string;
  /** The connector's name for the person, such as "Gmail". */
  title: string;
  category: string;
}

/** The models an agent's program offers, or null while they are not known. */
export type ModelChoices = { value: string; label: string }[] | null;

/** What a job can be given from the shelf. */
export interface JobShelf {
  /** `signIn` connectors are signed in through the browser, which only an agent can hold; a job cannot be given one. */
  connectors: { name: string; title: string; secrets: string[]; signIn: boolean }[];
  skills: { name: string; description: string }[];
}

/** At most this many connectors, and this many skills, can be given to one job. */
export const JOB_EXTRAS_LIMIT = 10;

/** A job as the agent tools and the Jobs screen save it: the whole job at once. */
export const JobSave = JobInput.extend({
  /** For a workspace's job, the id of the workspace's agent that runs it. An agent's own job is run by that agent. */
  runner: z.string().min(1).nullable().optional(),
  /** How hard the agent thinks in its runs, where its harness offers that choice. Unchanged, or low for a new job, if left out. */
  effort: z.string().min(1).max(40).optional(),
  /** The model its runs open with, or null for the agent's own. Unchanged, or the agent's own for a new job, if left out. */
  model: z.string().min(1).max(120).nullable().optional(),
  /** Connectors from the shelf, by name, given to its runs alone. Unchanged, or none for a new job, if left out. */
  connectors: z.array(z.string().min(1).max(120)).max(JOB_EXTRAS_LIMIT).optional(),
  /** Skills from the shelf, by name, given to its runs alone. Unchanged, or none for a new job, if left out. */
  skills: z.array(z.string().min(1).max(120)).max(JOB_EXTRAS_LIMIT).optional(),
  /** The version the change was made on, as read. A save made on an older one is refused. */
  version: z.number().int().min(0).optional(),
});
export type JobSave = z.input<typeof JobSave>;

/** What a run came to, in the words the Jobs screen shows. */
export type RunResult = "done" | "failed" | "waiting-for-you" | "running" | "not-run";
export const RUN_RESULT_WORDS: Record<RunResult, string> = {
  done: "Done",
  failed: "Failed",
  "waiting-for-you": "Waiting for you",
  running: "Running",
  "not-run": "Not run yet",
};

function resultOf(state: JobRunState): RunResult {
  if (state === "done") return "done";
  if (state === "asking") return "waiting-for-you";
  if (state === "waiting" || state === "running") return "running";
  return "failed";
}

/** A job as the Jobs screen lists it. */
export interface JobSummary {
  id: string;
  groupId: string | null;
  agentId: string | null;
  name: string;
  on: boolean;
  /** The agent that runs it, or null when none is chosen. */
  agent: { id: string; name: string } | null;
  schedule: { days: number[]; time: string; everyMinutes?: number } | null;
  /** For a job that wakes each time a card lands in a column, that column and its limit of runs in an hour (card kcard_716c18fa97). */
  card: { column: string; perHour: number } | null;
  /** For a job that wakes each time someone comments on a pull request, the repository (null for every connected one) and its limit of runs in an hour. */
  pullRequestComment: { repository: string | null; perHour: number } | null;
  /** For a job that wakes for each email that arrives, the mailbox, senders, words and limit of runs in an hour. */
  email: EmailWake | null;
  /** Such as "on weekdays at 09:00", "when a card lands in To do" or "when someone comments on a pull request". */
  scheduleWords: string;
  /** When it next wakes up, while it is switched on and ready; null otherwise. */
  nextWake: number | null;
  lastRun: { result: RunResult; words: string; at: number | null; runId: string | null };
  effort: string;
  /** Its own model, or null when its runs use the agent's. */
  model: string | null;
  /** The connectors and skills from the shelf given to its runs alone, by name. */
  connectors: string[];
  skills: string[];
  /** Where it is drawn, or null when it is drawn on no whiteboard. */
  drawing: JobDrawing | null;
  /** Whether it passes the checks a job must pass before it can run. */
  ready: boolean;
  version: number;
}

/** A job in full, as the Jobs screen opens it and an agent reads it. */
export interface JobDetail extends JobSummary {
  /** Its steps, in the form a save takes, each step's key being its id. */
  steps: JobStepInput[];
  /** What stops it from running, in sentences. Empty when it is ready. */
  problems: string[];
  /** The effort levels its agent's harness offers, or null when it offers none: then effort is not shown. */
  efforts: EffortLevels;
  /** The models its agent's program offers, or null while they are not known: then only "Same as the agent" is offered. */
  models: ModelChoices;
  /** What it can be given from the shelf, or null where there is no shelf. */
  shelf: JobShelf | null;
  /** Of each of its connectors, the keys it does not hold yet. A connector missing none is left out. */
  missingKeys: Record<string, string[]>;
  /** The agents that can be chosen to run it: a workspace's agents, or null for an agent's own job. */
  agents: { id: string; name: string }[] | null;
  /** The whiteboards it can be drawn on. */
  whiteboards: { boardId: string; name: string }[];
  /** Its run that is going, if one is. */
  run: JobRunView | null;
  /**
   * The categories of connectors its runs had to ask the person about and that are still at Ask, so that its screen
   * says a run waits there. Empty until a run asks, and where there are no levels of access.
   */
  accessNeeds: JobAccessNeed[];
}

/** One earlier run, as the Jobs screen lists it: the run as the dashboard shows it, and what it came to. */
export interface JobRunEntry extends JobRunView {
  result: RunResult;
  /** Its result in words: "Done", "Failed", "Waiting for you" or "Running". */
  words: string;
  /** When it began, or was noted when it never began. */
  at: number;
  /** How long it took, from beginning to end, in milliseconds; null while it goes or when it never began. */
  durationMs: number | null;
  /** The step it ended at (or is on), numbered from 1 in the job's order as it was when the run was made. */
  atStep: { number: number; label: string } | null;
  /** The conversation to open: the run's last, or null when it opened none. */
  sessionId: string | null;
}

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** When a job wakes for cards, in words, as a schedule reads: "when a card lands in To do". */
export function cardWakeWords(card: { column: string }): string {
  return `when a card lands in ${card.column}`;
}

/** When a job wakes for pull request comments, in words: "when someone comments on a pull request in acme/website". */
export function pullRequestCommentWords(wake: { repository?: string | null }): string {
  return `when someone comments on a pull request${wake.repository ? ` in ${wake.repository}` : ""}`;
}

/** When a job wakes for each email, in words: "when an email arrives at support@acme.com from acme.com". */
export function emailWakeWords(wake: EmailWake): string {
  const where = wake.address ? `at ${wake.address}` : `in ${wake.folder.toLowerCase() === "inbox" ? "Inbox" : wake.folder} of the Outlook mailbox`;
  const from = wake.from.length > 0 ? ` from ${wake.from.join(", ")}` : "";
  const words = wake.subject.length > 0 ? ` with ${wake.subject.map((word) => `"${word}"`).join(" or ")} in the subject` : "";
  return `when an email arrives ${where}${from}${words}`;
}

/** A schedule in words, such as "on weekdays at 09:00". */
export function scheduleWords(schedule: (Pick<Schedule, "days" | "time"> & { everyMinutes?: number | undefined }) | undefined | null): string {
  if (!schedule) return "no schedule";
  const days = [...new Set(schedule.days)].sort();
  const which =
    days.length === 7
      ? "every day"
      : days.join() === "1,2,3,4,5"
        ? "on weekdays"
        : days.join() === "0,6"
          ? "at weekends"
          : days.length === 0
            ? "on no day"
            : `on ${days.map((day) => DAY_NAMES[day]).join(", ")}`;
  if (schedule.everyMinutes) {
    const every = schedule.everyMinutes === 1 ? "every minute" : `every ${schedule.everyMinutes} minutes`;
    return days.length === 7 ? every : `${every}, ${which}`;
  }
  return `${which} at ${schedule.time}`;
}

function newId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}${randomBytes(5).toString("hex")}`;
}

/** Ids that are not used on the board, or in the job, yet. */
function idMaker(doc: BoardDoc | null, taken: string[] = []): (prefix: "s" | "l" | "w") => string {
  const used = new Set<string>([
    ...taken,
    ...(doc?.items.map((item) => item.id) ?? []),
    ...(doc?.arrows.map((arrow) => arrow.id) ?? []),
    ...(doc?.workflows.flatMap((workflow) => [workflow.id, ...workflow.steps.map((step) => step.id), ...workflow.links.map((link) => link.id)]) ?? []),
  ]);
  return (prefix) => {
    let id = newId(prefix);
    while (used.has(id)) id = newId(prefix);
    used.add(id);
    return id;
  };
}

/** The steps of a workflow in the order a save lists them, which is the order their numbers follow. */
function orderedSteps(workflow: Workflow): Workflow["steps"] {
  const keys = describeWorkflow(workflow).steps.map((step) => step.key);
  const byId = new Map(workflow.steps.map((step) => [step.id, step]));
  return keys.map((key) => byId.get(key)!).filter((step) => step !== undefined);
}

/** Read a save, refusing it with plain sentences when it cannot be read. */
export function parseJobSave(body: unknown): z.output<typeof JobSave> {
  try {
    const save = JobSave.parse(body);
    // A job wakes on a schedule or each time a card lands in a column: one of the two (card kcard_716c18fa97).
    // Or each time someone comments on a pull request (card kcard_716c18fa97).
    // Or for each email that arrives (card kcard_716c18fa97).
    const given = [save.schedule, save.card, save.pullRequestComment, save.email].filter((each) => each !== undefined).length;
    if (given > 1) throw new CatervasError(400, `A job wakes up in one way only. ${WAKE_CHOICES}`);
    if (given === 0) throw new CatervasError(400, `Say when the job wakes up. ${WAKE_CHOICES}`);
    return save;
  } catch (error) {
    if (error instanceof ZodError) {
      const first = error.issues
        .slice(0, 5)
        .map((issue) => (issue.path.length > 0 ? `${issue.path.join(".")}: ${issue.message}` : issue.message))
        .join(" ");
      throw new CatervasError(400, `The job could not be read. ${first}`);
    }
    throw error;
  }
}

export class JobBook {
  constructor(
    private readonly store: Store,
    private readonly runner: JobRunner,
    private readonly host: JobBookHost,
    private readonly now: () => number = Date.now,
  ) {}

  // ---- reading -------------------------------------------------------------

  /** One job, refusing one that is gone or, when `owner` is given, belongs to someone else. */
  job(jobId: string, owner?: JobOwner): JobRow {
    const job = this.store.getJob(jobId);
    // A loop is kept as a job, but it is its agent's, on the Loops tab: the Jobs screen and the job tools never reach it.
    if (!job || job.loop !== null || (owner !== undefined && !this.owns(owner, job))) {
      throw new CatervasError(404, "There is no such job. It may have been deleted.");
    }
    return job;
  }

  /**
   * Refuse a change to a job that Catervas keeps for a maintenance policy: its steps and schedule follow the policy,
   * and a person stops its checks with Stop, in the workspace's Settings, under Maintenance.
   */
  private refuseKept(job: JobRow): void {
    if (job.workflow.steps.some((step) => step.kind === "health")) {
      throw new CatervasError(409, "Catervas keeps this job from the application's maintenance policy. Change the policy, or stop its checks, in the workspace's Settings, under Maintenance.");
    }
  }

  private owns(owner: JobOwner, job: JobRow): boolean {
    return "groupId" in owner ? job.groupId === owner.groupId : job.agentId === owner.agentId;
  }

  private ownerOf(job: JobRow): JobOwner {
    return job.groupId !== null ? { groupId: job.groupId } : { agentId: job.agentId! };
  }

  /** The agent that runs a job: the agent it belongs to, or the one chosen for a workspace's job. */
  runnerOf(job: Pick<JobRow, "agentId" | "workflow">): string | null {
    return job.agentId ?? job.workflow.runnerId;
  }

  /** The whiteboards a job of this owner can be drawn on. */
  whiteboardsOf(owner: JobOwner): { boardId: string; name: string }[] {
    return this.host.boards(owner).map(({ boardId, name }) => ({ boardId, name }));
  }

  list(owner: JobOwner): JobSummary[] {
    return this.store.jobsOf(owner).map((job) => this.summary(job));
  }

  summary(job: JobRow): JobSummary {
    const wake = job.workflow.steps.find((step) => step.kind === "wake");
    const problems = this.runner.problemsOf(job);
    const runnerId = this.runnerOf(job);
    const runnerName = runnerId === null ? null : this.host.agentName(runnerId);
    const going = this.runner.goingRun(job.id);
    const last = this.runner.records(job.id, 8).find((run) => run.endedAt !== null);
    const next = job.enabled && problems.length === 0 && wake?.schedule ? nextWake(wake.schedule, new Date(this.now())) : null;
    let lastRun: JobSummary["lastRun"];
    if (going) {
      const result = resultOf(going.state);
      lastRun = { result, words: RUN_RESULT_WORDS[result], at: going.startedAt ?? going.createdAt, runId: going.id };
    } else if (last) {
      const result = resultOf(last.state);
      lastRun = { result, words: RUN_RESULT_WORDS[result], at: last.endedAt, runId: last.id };
    } else {
      lastRun = { result: "not-run", words: RUN_RESULT_WORDS["not-run"], at: null, runId: null };
    }
    return {
      id: job.id,
      groupId: job.groupId,
      agentId: job.agentId,
      name: job.workflow.name,
      on: job.enabled,
      agent: runnerId !== null && runnerName !== null ? { id: runnerId, name: runnerName } : null,
      schedule: wake?.schedule
        ? { days: wake.schedule.days, time: wake.schedule.time, ...(wake.schedule.everyMinutes !== undefined && { everyMinutes: wake.schedule.everyMinutes }) }
        : null,
      card: wake?.card ? { column: wake.card.column, perHour: wake.card.perHour } : null,
      pullRequestComment: wake?.pullRequestComment ? { repository: wake.pullRequestComment.repository ?? null, perHour: wake.pullRequestComment.perHour } : null,
      email: wake?.email ?? null,
      scheduleWords: wake?.card
        ? cardWakeWords(wake.card)
        : wake?.pullRequestComment
          ? pullRequestCommentWords(wake.pullRequestComment)
          : wake?.email
            ? emailWakeWords(wake.email)
            : scheduleWords(wake?.schedule),
      nextWake: next ? next.getTime() : null,
      lastRun,
      effort: job.effort,
      model: job.extras.model,
      connectors: job.extras.connectors,
      skills: job.extras.skills,
      drawing: job.drawing,
      ready: problems.length === 0,
      version: job.version,
    };
  }

  detail(jobId: string, owner?: JobOwner): JobDetail {
    const job = this.job(jobId, owner);
    const jobOwner = this.ownerOf(job);
    const runnerId = this.runnerOf(job);
    return {
      ...this.summary(job),
      steps: describeWorkflow(job.workflow).steps,
      problems: this.runner.problemsOf(job),
      efforts: runnerId === null ? null : this.host.efforts(runnerId),
      models: runnerId === null ? null : (this.host.models?.(runnerId) ?? null),
      shelf: this.host.shelf?.() ?? null,
      missingKeys: Object.fromEntries(
        job.extras.connectors
          .map((name) => [name, this.host.missingKeys?.(job.id, name) ?? []] as const)
          .filter(([, missing]) => missing.length > 0),
      ),
      agents: job.groupId === null ? null : this.host.members(job.groupId),
      whiteboards: this.whiteboardsOf(jobOwner),
      run: this.runner.goingRun(job.id),
      accessNeeds: runnerId === null ? [] : (this.host.accessNeeds?.(job.id, runnerId) ?? []),
    };
  }

  /** The earlier runs of a job, newest first. */
  runs(jobId: string, owner?: JobOwner): JobRunEntry[] {
    const job = this.job(jobId, owner);
    return this.runner.records(job.id).map((record) => this.runEntry(record));
  }

  private runEntry(record: JobRunRecord): JobRunEntry {
    const result = resultOf(record.state);
    const ordered = orderedSteps(record.workflow);
    const stepId = record.endedAt === null ? record.progress.stepId : (record.progress.reports.at(-1)?.stepId ?? record.progress.stepId);
    const index = stepId === null ? -1 : ordered.findIndex((step) => step.id === stepId);
    return {
      ...this.runner.view(record),
      result,
      words: RUN_RESULT_WORDS[result],
      at: record.startedAt ?? record.createdAt,
      durationMs: record.startedAt !== null && record.endedAt !== null ? record.endedAt - record.startedAt : null,
      atStep: index === -1 ? null : { number: index + 1, label: stepLabel(ordered[index]!) },
      sessionId: record.progress.sessionIds.at(-1) ?? null,
    };
  }

  // ---- making and changing -------------------------------------------------

  /**
   * Make a job from a whole description. It is refused, with what to fix, when it is not ready to run. It is
   * drawn on a whiteboard only when `drawOn` names one.
   */
  create(owner: JobOwner, input: z.output<typeof JobSave>, options: { on: boolean; drawOn?: string | null; defaultRunner?: string | null }): JobRow {
    const id = (() => {
      let made = newId("w");
      while (this.store.jobIdTaken(made)) made = newId("w");
      return made;
    })();
    const runnerId = this.chooseRunner(owner, input.runner === undefined ? (options.defaultRunner ?? null) : input.runner);
    const board = options.drawOn ? this.board(owner, options.drawOn) : null;
    const doc = board ? this.host.doc(board.scope) : null;
    const place = doc ? placeForNewWorkflow(doc) : { x: 0, y: 0 };
    const workflow = this.ready(owner, input, { id, ...place, runnerId }, doc);
    const effort = this.chooseEffort("agentId" in owner ? owner.agentId : runnerId, input.effort, DEFAULT_JOB_EFFORT);
    const extras = this.chooseExtras("agentId" in owner ? owner.agentId : runnerId, input, NO_JOB_EXTRAS);
    const ownerId = this.ownerIdOf(owner);
    const now = this.now();
    this.store.inTransaction(() => {
      this.store.insertJob({ id, ownerId, owner, workflow, effort, enabled: options.on, now, extras });
      if (board) this.store.drawJob(id, board.scope, workflow, now);
    });
    if (board) this.host.boardsChanged([board.boardId]);
    this.runner.refresh();
    return this.store.getJob(id)!;
  }

  /**
   * Replace a job with a whole description: its name, schedule, steps, agent and effort. Refused, with what to
   * fix, when it is not ready to run, and when it was changed since the version the change was made on. A job
   * that is drawn is laid out again where its frame is. A run that is going goes on with the steps it began with.
   */
  save(jobId: string, input: z.output<typeof JobSave>, owner?: JobOwner): JobRow {
    const job = this.job(jobId, owner);
    this.refuseKept(job);
    if (input.version !== undefined && input.version !== job.version) {
      throw new CatervasError(409, "This job was changed somewhere else since you opened it, so your change was not saved. The newest version is shown now.");
    }
    const jobOwner = this.ownerOf(job);
    const runnerId = this.chooseRunner(jobOwner, input.runner === undefined ? job.workflow.runnerId : input.runner);
    const doc = job.drawing ? this.host.doc(job.drawing.scope) : null;
    const others = doc ? { ...doc, workflows: doc.workflows.filter((each) => each.id !== job.id) } : null;
    const { x, y, needs } = job.workflow;
    const workflow = this.ready(jobOwner, input, { id: job.id, x, y, runnerId, needs }, others);
    const effort = this.chooseEffort(job.agentId ?? runnerId, input.effort, job.effort);
    const extras = this.chooseExtras(job.agentId ?? runnerId, input, job.extras);
    this.store.updateJob(job.id, { workflow, effort, extras }, this.now());
    if (job.drawing) this.host.boardsChanged([job.drawing.boardId]);
    this.runner.refresh();
    return this.store.getJob(job.id)!;
  }

  /** Change only a job's own model, connectors or skills. What is left out stays as it was. */
  setExtras(jobId: string, input: Pick<z.output<typeof JobSave>, "model" | "connectors" | "skills">, owner?: JobOwner): JobRow {
    const job = this.job(jobId, owner);
    this.refuseKept(job);
    const extras = this.chooseExtras(this.runnerOf(job), input as z.output<typeof JobSave>, job.extras);
    this.store.updateJob(job.id, { extras }, this.now());
    this.runner.refresh();
    return this.store.getJob(job.id)!;
  }

  /** Change only how hard a job's runs think. */
  setEffort(jobId: string, effort: string, owner?: JobOwner): JobRow {
    const job = this.job(jobId, owner);
    this.refuseKept(job);
    this.store.updateJob(job.id, { effort: this.chooseEffort(this.runnerOf(job), effort, job.effort) }, this.now());
    this.runner.refresh();
    return this.store.getJob(job.id)!;
  }

  /**
   * Put a job's effort back to low when its agent's harness does not offer the level chosen, as after the job
   * was given to an agent on another harness, or to none.
   */
  fitEffort(jobId: string): void {
    const job = this.store.getJob(jobId);
    if (!job || job.loop !== null || job.effort === DEFAULT_JOB_EFFORT) return;
    const runnerId = this.runnerOf(job);
    const levels = runnerId === null ? null : this.host.efforts(runnerId);
    if (!levels?.some((level) => level.value === job.effort)) {
      this.store.updateJob(job.id, { effort: DEFAULT_JOB_EFFORT }, this.now());
    }
  }

  setOn(jobId: string, on: boolean, owner?: JobOwner): void {
    const job = this.job(jobId, owner);
    this.runner.setEnabled(job.id, on);
  }

  runNow(jobId: string, owner?: JobOwner): JobRunView {
    return this.runner.runNow(this.job(jobId, owner).id);
  }

  /** Delete a job for good, and its drawing. A run that is going finishes with the steps it began with. */
  delete(jobId: string, owner?: JobOwner): void {
    const job = this.job(jobId, owner);
    this.refuseKept(job);
    this.store.deleteJob(job.id, this.now());
    this.host.forgetKeys?.(job.id);
    if (job.drawing) this.host.boardsChanged([job.drawing.boardId]);
    this.runner.refresh();
  }

  // ---- drawing -------------------------------------------------------------

  /** Draw a job on one of its owner's whiteboards, by the board's name or id, beside what is there. A job drawn elsewhere moves. */
  drawOn(jobId: string, wanted: string, owner?: JobOwner): JobRow {
    const job = this.job(jobId, owner);
    this.refuseKept(job);
    const board = this.board(this.ownerOf(job), wanted);
    if (job.drawing?.boardId === board.boardId) return job;
    const doc = this.host.doc(board.scope);
    let workflow: Workflow = { ...job.workflow, ...placeForNewWorkflow(doc) };
    // Steps whose ids are already used on that board get new ones, so the board keeps one id for each thing.
    const used = new Set([...doc.items.map((item) => item.id), ...doc.arrows.map((arrow) => arrow.id)]);
    for (const other of doc.workflows) for (const id of [other.id, ...other.steps.map((s) => s.id), ...other.links.map((l) => l.id)]) used.add(id);
    if (workflow.steps.some((step) => used.has(step.id)) || workflow.links.some((link) => used.has(link.id))) {
      const make = idMaker(doc, [job.id]);
      const ids = new Map(workflow.steps.map((step) => [step.id, make("s")]));
      workflow = {
        ...workflow,
        steps: workflow.steps.map((step) => ({ ...step, id: ids.get(step.id)! })),
        links: workflow.links.map((link) => ({ ...link, id: make("l"), from: ids.get(link.from) ?? link.from, to: ids.get(link.to) ?? link.to })),
      };
    }
    this.store.drawJob(job.id, board.scope, workflow, this.now());
    this.host.boardsChanged([...(job.drawing ? [job.drawing.boardId] : []), board.boardId]);
    this.runner.refresh();
    return this.store.getJob(job.id)!;
  }

  /** Take a job's drawing off its whiteboard. The job is kept as it is, switched on or off as it was. */
  removeDrawing(jobId: string, owner?: JobOwner): JobRow {
    const job = this.job(jobId, owner);
    if (job.drawing) {
      this.store.removeDrawing(job.id, this.now());
      this.host.boardsChanged([job.drawing.boardId]);
      this.runner.refresh();
    }
    return this.store.getJob(job.id)!;
  }

  // ---- checks --------------------------------------------------------------

  private board(owner: JobOwner, wanted: string): { scope: BoardScope; boardId: string; name: string } {
    const boards = this.host.boards(owner);
    const found = boards.find((each) => each.boardId === wanted) ?? boards.filter((each) => each.name === wanted)[0];
    if (!found) {
      const names = boards.map((each) => `"${each.name}"`).join(", ");
      throw new CatervasError(404, `There is no whiteboard called "${wanted}" to draw the job on. ${names ? `The whiteboards are: ${names}.` : "There is no whiteboard yet."}`);
    }
    if (boards.filter((each) => each.name === wanted).length > 1 && found.boardId !== wanted) {
      throw new CatervasError(409, `More than one whiteboard is called "${wanted}". Name it by its id.`);
    }
    return found;
  }

  private ownerIdOf(owner: JobOwner): string {
    return this.store.ownerIdOf(owner);
  }

  /**
   * Refuse an agent that gives a workspace's job to another agent the person talks to. The agents of a workspace work
   * independently and do not hand each other work (owner, 7 December 2026): an agent may choose itself, or an agent
   * that only runs jobs, as a job's runner. The person may choose any agent of the workspace.
   */
  refuseHandOver(groupId: string, wanted: string, callerId: string): void {
    const members = this.host.members(groupId);
    const member = members.find((each) => each.id === wanted) ?? members.find((each) => each.name === wanted);
    if (!member || member.id === callerId || member.jobsOnly === true) return;
    throw new CatervasError(
      403,
      `${member.name} is another agent that the person talks to, so you cannot give it a job. You can run the job yourself, or give it to an agent that only runs jobs. To tell ${member.name} something, write a comment on a board card that is given to it, or ask the person to choose ${member.name} as the runner in Catervas.`,
    );
  }

  /**
   * Refuse when an agent gives a job with Run code steps to another agent, even one that only runs jobs. Code runs
   * with the runner's own sign-ins and outside its approval setting, so an agent may set code to run only as itself.
   */
  refuseCodeHandOver(groupId: string, wanted: string, callerId: string): void {
    const members = this.host.members(groupId);
    const member = members.find((each) => each.id === wanted) ?? members.find((each) => each.name === wanted);
    if (!member || member.id === callerId) return;
    throw new CatervasError(
      403,
      `A job with Run code steps runs its code with the sign-ins of the agent that runs it, so you can only set it to run as yourself. Ask the person to choose ${member.name} as the runner in Catervas.`,
    );
  }

  /** The agent chosen to run a job. A workspace's job is run by one of its agents; an agent's own job by that agent. */
  private chooseRunner(owner: JobOwner, wanted: string | null): string | null {
    if ("agentId" in owner) return null;
    if (wanted === null) return null;
    const members = this.host.members(owner.groupId);
    const member = members.find((each) => each.id === wanted) ?? members.find((each) => each.name === wanted);
    if (!member) {
      throw new CatervasError(400, `No agent of this workspace is called "${wanted}". Its agents are: ${members.map((each) => each.name).join(", ") || "none"}.`);
    }
    return member.id;
  }

  /**
   * The effort a job is saved with. A level the agent's harness does not offer is refused, with the levels it
   * does. Left out, the job keeps what it had, unless the harness does not offer that, when it goes back to low.
   */
  private chooseEffort(runnerId: string | null, wanted: string | undefined, current: string): string {
    const levels = runnerId === null ? null : this.host.efforts(runnerId);
    if (wanted === undefined) {
      return levels?.some((level) => level.value === current) ? current : DEFAULT_JOB_EFFORT;
    }
    const value = wanted.trim().toLowerCase();
    if (!levels || levels.length === 0) {
      if (value === JOB_RUN_EFFORT) return value;
      throw new CatervasError(400, "The agent that runs this job has no effort to choose, so its runs go as the agent is set. Leave effort out.");
    }
    const level = levels.find((each) => each.value === value || each.label.toLowerCase() === value);
    if (!level) {
      throw new CatervasError(400, `"${wanted}" is not an effort the agent that runs this job offers. Choose one of: ${levels.map((each) => `${each.value} (${each.label})`).join(", ")}.`);
    }
    return level.value;
  }

  /**
   * The model, connectors and skills a job is saved with. What is left out stays as it was. A model the agent's
   * program is known not to offer is refused with those it does; while its models are not known yet, the one named
   * is kept, and a run whose agent turns out not to offer it opens with the agent's own. Connectors and skills must be
   * on the shelf, and a connector signed in through the browser cannot be given to a job, only to an agent.
   */
  private chooseExtras(runnerId: string | null, input: z.output<typeof JobSave>, current: JobExtras): JobExtras {
    let model = current.model;
    if (input.model !== undefined) {
      if (input.model === null) model = null;
      else {
        const wanted = input.model.trim();
        const models = runnerId === null ? null : (this.host.models?.(runnerId) ?? null);
        if (models && models.length > 0) {
          const found = models.find((each) => each.value === wanted || each.label.toLowerCase() === wanted.toLowerCase());
          if (!found) {
            throw new CatervasError(400, `"${wanted}" is not a model the agent that runs this job offers. Choose one of: ${models.map((each) => `${each.value} (${each.label})`).join(", ")}, or leave it as the agent's own.`);
          }
          model = found.value;
        } else model = wanted;
      }
    }
    const shelf = this.host.shelf?.() ?? null;
    let connectors = current.connectors;
    if (input.connectors !== undefined) {
      connectors = [...new Set(input.connectors.map((name) => name.trim()))];
      for (const name of connectors) {
        const found = shelf?.connectors.find((each) => each.name === name);
        if (!found) {
          throw new CatervasError(400, `There is no connector called "${name}" on the shelf to give this job. Add it to the shelf first, from Connectors and skills.`);
        }
        if (found.signIn) {
          throw new CatervasError(400, `${found.title} is signed in through the browser, and only an agent can hold such a sign-in. Give it to the agent instead.`);
        }
      }
    }
    let skills = current.skills;
    if (input.skills !== undefined) {
      skills = [...new Set(input.skills.map((name) => name.trim()))];
      for (const name of skills) {
        if (!shelf?.skills.some((each) => each.name === name)) {
          throw new CatervasError(400, `There is no skill called "${name}" on the shelf to give this job. Add it to the shelf first, from Connectors and skills.`);
        }
      }
    }
    return { model, connectors, skills };
  }

  /** Build the job's steps, and refuse it with what to fix, by the save's own step keys, when it is not ready to run. */
  private ready(owner: JobOwner, input: JobInput, frame: Parameters<typeof buildWorkflow>[1], doc: BoardDoc | null): Workflow {
    if (input.pullRequestComment) {
      if (!this.host.pullRequestRepositories) {
        throw new CatervasError(400, "A job that wakes when someone comments on a pull request works only in Catervas on your own computer for now.");
      }
      if (!("groupId" in owner)) throw new CatervasError(400, "Only a workspace's job can wake when someone comments on a pull request.");
      // Only the repositories the person chose for the workspace are watched.
      const chosen = this.host.pullRequestRepositories(owner.groupId);
      if (!chosen || chosen.length === 0) {
        throw new CatervasError(400, "Connect a GitHub account to the workspace and choose its repositories first: only those are watched for pull request comments.");
      }
      const named = input.pullRequestComment.repository;
      if (named && !chosen.some((each) => each.toLowerCase() === named.toLowerCase())) {
        throw new CatervasError(400, `${named} is not one of the workspace's repositories. Name one of these, or none for all of them: ${chosen.join(", ")}.`);
      }
    }
    if (input.steps.some((step) => step.kind === "health")) {
      throw new CatervasError(400, "Only Catervas makes a Check health step, from a maintenance policy a person approves in the workspace's Settings, under Maintenance.");
    }
    if (input.steps.some((step) => step.kind === "code") && this.host.runsCode !== true) {
      throw new CatervasError(400, "Run code steps work only in Catervas on a person's own computer for now. Make the job with agent steps instead.");
    }
    if (input.email) {
      if (!this.host.emailWakeProblem) {
        throw new CatervasError(400, "A job that wakes when an email arrives works only where Catervas offers email.");
      }
      if (!("groupId" in owner)) throw new CatervasError(400, "Only a workspace's job can wake when an email arrives, because the mailbox belongs to the workspace.");
      const problem = this.host.emailWakeProblem(owner.groupId, input.email, frame.runnerId ?? null);
      if (problem) throw new CatervasError(400, problem);
    }
    let workflow: Workflow;
    try {
      workflow = buildWorkflow(input, frame, idMaker(doc, [frame.id]));
    } catch (error) {
      if (error instanceof ZodError) throw new CatervasError(400, `The job could not be read. ${error.issues[0]?.message ?? ""}`);
      if (error instanceof Error) throw new CatervasError(400, error.message);
      throw error;
    }
    const members = "groupId" in owner ? this.host.members(owner.groupId).map((each) => each.id) : null;
    const problems = checkWorkflow(workflow, { members });
    if (problems.length > 0) {
      const keys = new Map(input.steps.map((step, index) => [workflow.steps[index + 1]?.id, step.key]));
      const lines = problems.map((problem) => {
        const key = problem.at ? keys.get(problem.at) : undefined;
        return `- ${key ? `At step "${key}": ` : ""}${problem.message}`;
      });
      throw new CatervasError(400, `The job was not saved, because it is not ready to run yet. Fix these and try again:\n${lines.join("\n")}`);
    }
    return workflow;
  }
}
