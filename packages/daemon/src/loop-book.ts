import { randomBytes } from "node:crypto";
import { buildWorkflow, checkWorkflow, describeWorkflow, NEW_LOOP_OPENING, shortTitle, WORKFLOW_LIMITS, type Workflow } from "@catervas/core";
import { z, ZodError } from "zod";
import { CatervasError } from "./errors.js";
import { AGENT_EFFORT, loopLimitWords, roundSummary, type EffortLevels, type JobRunner, type LoopLimits } from "./job-runs.js";
import { BUILT_IN_LOOP_TEMPLATES, LOOP_SYMBOLS, isLoopSymbol, type LoopSymbol, type LoopTemplateView } from "./loop-templates.js";
import { NO_JOB_EXTRAS, type JobRow, type JobRunRecord, type JobRunState, type LoopConversations, type LoopTemplateRow, type Store } from "./store.js";

/**
 * Loops: work an agent repeats round after round, from the Loops tab of its chat, until a yes-or-no question
 * after a round is answered no. Idea 7 on the page "Product Ideas", planned on the page "Spec: loops".
 *
 * A loop is kept as a job with two steps, "Do the work" and "Go on?", whose yes arrow is a Repeat arrow back to
 * the work, so that it is run by the same runner as every job: its agent is started if it is stopped, a round cut
 * short by a restart is carried on, and so on. What makes it a loop is a row in `job_loops`, which keeps it out of
 * every list of jobs, and it has no schedule: it starts only when the person presses Start. It stops by itself
 * after a number of rounds or an amount of work, and asks the person whether to go on (owner's decision,
 * 23 November 2026: 20 rounds or 2 hours, changed in Settings for every loop and on each loop for itself).
 *
 * Four smaller choices were settled on 24 November 2026 as the spec suggested: any agent may run a loop; the agent
 * itself answers the question after each round; an agent runs one loop at a time; and it was built once the agents
 * that only run jobs were finished.
 */

/** The limits a loop has when neither it nor Settings says otherwise. */
export const LOOP_DEFAULTS = { rounds: 20, minutes: 120 } as const;

/** The most a limit can be set to: a loop must still stop and ask now and then. */
export const LOOP_MAX = { rounds: 500, minutes: 24 * 60 } as const;

const Rounds = z.number().int().min(1, "A loop goes at least 1 round before it asks.").max(LOOP_MAX.rounds, `A loop asks at least every ${LOOP_MAX.rounds} rounds.`);
const Minutes = z.number().int().min(1, "A loop works at least 1 minute before it asks.").max(LOOP_MAX.minutes, "A loop asks at least once a day of work.");

/** A loop as the Loops tab and the agent's save_loop tool save it: the whole loop at once. */
export const LoopSave = z.object({
  name: z.string().trim().min(1, "Give the loop a name.").max(WORKFLOW_LIMITS.name),
  /** What the agent does each round. */
  work: z.string().trim().min(1, "Write what the agent does each round.").max(WORKFLOW_LIMITS.text),
  /** The yes-or-no question the agent answers after each round: yes goes on, no ends the loop. */
  goOn: z.string().trim().min(1, "Write the yes-or-no question the agent answers after each round.").max(WORKFLOW_LIMITS.text),
  /** Its own limits, or null to follow Settings. Unchanged, or Settings for a new loop, if left out. */
  rounds: Rounds.nullable().optional(),
  minutes: Minutes.nullable().optional(),
  /**
   * "each" to open a new conversation of the agent for every round, "one" to keep every round in one conversation.
   * Unchanged, or "each" for a new loop, if left out.
   */
  conversations: z.enum(["each", "one"], { message: 'A loop\'s conversations are "each" (a new one for each round) or "one" (one for all rounds).' }).optional(),
  /** How hard the agent thinks in its rounds, or "agent" for as the agent is set. Unchanged, or "agent", if left out. */
  effort: z.string().min(1).max(40).optional(),
  /** The version the change was made on, as read. A save made on an older one is refused. */
  version: z.number().int().min(0).optional(),
});
export type LoopSave = z.output<typeof LoopSave>;

/** What a person gives when saving a loop as a template, or changing a saved template's details. */
export const LoopTemplateDetails = z.object({
  name: z.string().trim().min(1, "Give the template a name.").max(64, "A template's name is at most 64 characters."),
  symbol: z.enum(LOOP_SYMBOLS, { message: `A template's symbol is one of: ${LOOP_SYMBOLS.join(", ")}.` }).optional(),
  description: z.string().trim().max(255, "A template's description is at most 255 characters.").optional(),
});
export type LoopTemplateDetails = z.output<typeof LoopTemplateDetails>;

export function parseLoopTemplateDetails(body: unknown): LoopTemplateDetails {
  return parse(LoopTemplateDetails, body, "The template could not be read.");
}

export const LoopSettings = z.object({ rounds: Rounds, minutes: Minutes });
export type LoopSettings = z.output<typeof LoopSettings>;

/** How a loop stands: stopped, waiting for its agent to be free, going, or waiting for the person's answer. */
export type LoopState = "stopped" | "waiting" | "running" | "asking";

/** A loop as the Loops tab shows it. */
export interface LoopView {
  id: string;
  agentId: string;
  name: string;
  work: string;
  goOn: string;
  /** Its own limits, or null where it follows Settings. */
  rounds: number | null;
  minutes: number | null;
  /** The limits that apply to it now: its own, or those of Settings. */
  limits: { rounds: number; minutes: number; words: string };
  /** "each": every round opens a new conversation of the agent; "one": every round goes on in one conversation. */
  conversations: LoopConversations;
  effort: string;
  /** The effort levels the agent's harness offers, or null when it offers none. */
  efforts: EffortLevels;
  state: LoopState;
  /** Its run while it goes. */
  run: LoopRunView | null;
  /** Its last run that ended. */
  last: LoopRunView | null;
  /** When its words or its settings last changed. */
  updatedAt: number;
  version: number;
}

export interface LoopRunView {
  id: string;
  state: JobRunState;
  /** What it is waiting for, or how it ended, in a sentence. */
  reason: string | null;
  /** The round it is on, or the last it went. */
  round: number;
  /** How long the agent has worked in it, not counting waiting for the person. */
  workedMs: number;
  startedAt: number | null;
  endedAt: number | null;
  /** True once the person pressed Stop: it ends after the round under way. */
  stopAfterRound: boolean;
  /** Why it waits for the person, while it does. */
  waitingFor: "limit" | "failed" | null;
  /** While its agent waits for the person's Yes to a step of the round: the id of that question. Left out otherwise. */
  asks?: string;
  /**
   * Where it stops and asks: the last round, and the work in all, that it may reach. After the person says to go on,
   * both lie further on.
   */
  until: { round: number; workMs: number };
  /** What the agent said, in one line, that it did in the last round it reported. */
  lastSummary: string;
  /** Its conversation now: the one of the round under way, or of the last round. */
  sessionId: string | null;
  /**
   * The conversation of each round, in order, when each round had its own; empty when every round went on in one
   * conversation. A round that had to be opened again, after a restart, shows its newest conversation. `summary` is
   * what the agent said it did in that round, in one line, or empty while the round is under way.
   */
  rounds: { round: number; sessionId: string; summary: string }[];
}

/** What the loop book needs from the rest of Catervas. */
export interface LoopBookHost {
  /** The agent, or null when it has been deleted. */
  agent(agentId: string): { name: string; groupId: string | null } | null;
  /** The agents of a workspace. */
  members(groupId: string): string[];
  efforts(agentId: string): EffortLevels;
  /**
   * Open a conversation with the agent and send it a message, for the agent to write a loop the person described in
   * words. Says the conversation's id. A host that cannot leaves this out.
   */
  converse?(agentId: string, title: string, text: string): Promise<string>;
}

/** Read a save, refusing it with plain sentences when it cannot be read. */
export function parseLoopSave(body: unknown): LoopSave {
  return parse(LoopSave, body, "The loop could not be read.");
}

export function parseLoopSettings(body: unknown): LoopSettings {
  return parse(LoopSettings, body, "The loop settings could not be read.");
}

function parse<T extends z.ZodType>(schema: T, body: unknown, opening: string): z.output<T> {
  try {
    return schema.parse(body);
  } catch (error) {
    if (error instanceof ZodError) {
      const first = error.issues
        .slice(0, 5)
        .map((issue) => (issue.path.length > 0 ? `${issue.path.join(".")}: ${issue.message}` : issue.message))
        .join(" ");
      throw new CatervasError(400, `${opening} ${first}`);
    }
    throw error;
  }
}

/** The two steps of every loop, by the keys a save of a job uses. */
const WORK_KEY = "work";
const CHECK_KEY = "go-on";

/** The settings' names in `host_settings`. */
const SETTING = { rounds: "loops.rounds", minutes: "loops.minutes" } as const;

export class LoopBook {
  constructor(
    private readonly store: Store,
    private readonly runner: JobRunner,
    private readonly host: LoopBookHost,
    private readonly now: () => number = Date.now,
  ) {}

  // ---- Settings ------------------------------------------------------------

  /** The limits every loop has unless it has its own. */
  settings(): LoopSettings {
    const read = (key: string, fallback: number, schema: z.ZodNumber) => {
      const value = Number(this.store.hostSetting(key));
      return schema.safeParse(value).success ? value : fallback;
    };
    return { rounds: read(SETTING.rounds, LOOP_DEFAULTS.rounds, Rounds), minutes: read(SETTING.minutes, LOOP_DEFAULTS.minutes, Minutes) };
  }

  setSettings(settings: LoopSettings): LoopSettings {
    this.store.setHostSetting(SETTING.rounds, String(settings.rounds));
    this.store.setHostSetting(SETTING.minutes, String(settings.minutes));
    this.runner.refresh();
    return this.settings();
  }

  // ---- reading -------------------------------------------------------------

  list(agentId: string): LoopView[] {
    this.agent(agentId);
    return this.store.loopsOf(agentId).map((job) => this.view(job));
  }

  detail(agentId: string, loopId: string): LoopView {
    return this.view(this.loop(agentId, loopId));
  }

  /** One loop of an agent, refusing one that is gone or belongs to another agent. */
  private loop(agentId: string, loopId: string): JobRow {
    const job = this.store.getJob(loopId);
    if (!job || job.loop === null || job.loop.agentId !== agentId) throw new CatervasError(404, "There is no such loop. It may have been deleted.");
    return job;
  }

  private agent(agentId: string): { name: string; groupId: string | null } {
    const agent = this.host.agent(agentId);
    if (!agent) throw new CatervasError(404, "There is no such agent.");
    return agent;
  }

  /** The limits that apply to a loop: its own, or those of Settings. */
  limitsOf(job: JobRow): { rounds: number; minutes: number } {
    const settings = this.settings();
    return { rounds: job.loop?.rounds ?? settings.rounds, minutes: job.loop?.minutes ?? settings.minutes };
  }

  private view(job: JobRow): LoopView {
    const steps = describeWorkflow(job.workflow).steps;
    const work = steps.find((step) => step.kind === "task");
    const check = steps.find((step) => step.kind === "check");
    const limits = this.limitsOf(job);
    const records = this.runner.records(job.id, 4);
    const going = records.find((record) => record.endedAt === null) ?? null;
    const last = records.find((record) => record.endedAt !== null && record.startedAt !== null) ?? null;
    const asks = going === null ? null : this.runner.waitsForYes(going);
    const state: LoopState = going === null ? "stopped" : going.state === "asking" ? "asking" : going.state === "waiting" ? "waiting" : "running";
    return {
      id: job.id,
      agentId: job.loop!.agentId,
      name: job.workflow.name,
      work: work?.instructions ?? "",
      goOn: check?.instructions ?? "",
      rounds: job.loop!.rounds,
      minutes: job.loop!.minutes,
      limits: { ...limits, words: loopLimitWords({ rounds: limits.rounds, workMs: limits.minutes * 60_000 }) },
      conversations: job.loop!.conversations,
      effort: job.effort,
      efforts: this.host.efforts(job.loop!.agentId),
      state,
      run: going ? { ...runView(going, this.runner.chatsOf(going)), workedMs: this.runner.workedMs(going), ...(asks !== null && { asks }) } : null,
      last: last ? runView(last, this.runner.chatsOf(last)) : null,
      updatedAt: job.updatedAt,
      version: job.version,
    };
  }

  // ---- making and changing -------------------------------------------------

  /** Make a loop on an agent's Loops tab. It is saved stopped: it starts only when the person presses Start. */
  create(agentId: string, input: LoopSave): LoopView {
    const agent = this.agent(agentId);
    let id = newId();
    while (this.store.jobIdTaken(id)) id = newId();
    // A loop of an agent in a workspace is kept by the workspace, as its jobs are; otherwise by the agent.
    const owner = agent.groupId !== null ? { groupId: agent.groupId } : { agentId };
    const runnerId = agent.groupId !== null ? agentId : null;
    const workflow = this.build(input, id, runnerId, agent.groupId);
    const effort = this.chooseEffort(agentId, input.effort, AGENT_EFFORT);
    const now = this.now();
    this.store.inTransaction(() => {
      this.store.insertJob({ id, ownerId: this.store.ownerIdOf(owner), owner, workflow, effort, enabled: false, now, extras: NO_JOB_EXTRAS });
      // A new loop gives each round a conversation of its own unless the person chose one for all rounds.
      this.store.writeJobLoop(id, { agentId, rounds: input.rounds ?? null, minutes: input.minutes ?? null, conversations: input.conversations ?? "each" });
    });
    this.runner.refresh();
    return this.detail(agentId, id);
  }

  /** Change a loop. A round under way goes on with the words it began with; the next run uses the new ones. */
  save(agentId: string, loopId: string, input: LoopSave): LoopView {
    const job = this.loop(agentId, loopId);
    if (input.version !== undefined && input.version !== job.version) {
      throw new CatervasError(409, "This loop was changed somewhere else since you opened it, so your change was not saved.");
    }
    const agent = this.agent(agentId);
    const workflow = this.build(input, job.id, job.workflow.runnerId, agent.groupId);
    const effort = this.chooseEffort(agentId, input.effort, job.effort);
    const loop = job.loop!;
    this.store.inTransaction(() => {
      this.store.updateJob(job.id, { workflow, effort }, this.now());
      this.store.writeJobLoop(job.id, {
        agentId,
        rounds: input.rounds === undefined ? loop.rounds : input.rounds,
        minutes: input.minutes === undefined ? loop.minutes : input.minutes,
        conversations: input.conversations ?? loop.conversations,
      });
    });
    this.runner.refresh();
    return this.detail(agentId, job.id);
  }

  /** Delete a loop for good. One that is going is stopped first. */
  async delete(agentId: string, loopId: string): Promise<void> {
    const job = this.loop(agentId, loopId);
    const going = this.runner.goingRun(job.id);
    if (going) await this.runner.stopRun(going.id).catch(() => undefined);
    this.store.deleteJob(job.id);
    this.runner.refresh();
  }

  // ---- running -------------------------------------------------------------

  start(agentId: string, loopId: string): LoopView {
    const job = this.loop(agentId, loopId);
    const limits = this.limitsOf(job);
    const loopLimits: LoopLimits = { rounds: limits.rounds, workMs: limits.minutes * 60_000, eachRound: job.loop!.conversations === "each" };
    this.runner.runLoop(job.id, loopLimits);
    return this.detail(agentId, job.id);
  }

  /** Stop a loop after the round under way, or at once with `now`. */
  async stop(agentId: string, loopId: string, now = false): Promise<LoopView> {
    const job = this.loop(agentId, loopId);
    const going = this.runner.goingRun(job.id);
    if (!going) throw new CatervasError(409, "This loop is not going.");
    await this.runner.stopLoop(going.id, now);
    return this.detail(agentId, job.id);
  }

  /** Take back Stop after this round, while that round is still under way. */
  keepGoing(agentId: string, loopId: string): LoopView {
    const job = this.loop(agentId, loopId);
    const going = this.runner.goingRun(job.id);
    if (!going) throw new CatervasError(409, "This loop has stopped already. Press Start to run it again.");
    this.runner.keepLoopGoing(going.id);
    return this.detail(agentId, job.id);
  }

  /**
   * Ask the agent to write a loop the person described in words. The agent is sent the description in a
   * conversation of its own, and saves the loop with its save_loop tool, stopped, for the person to read, change
   * and start. Says the conversation's id.
   */
  async describe(agentId: string, words: string): Promise<{ sessionId: string }> {
    this.agent(agentId);
    const text = words.trim();
    if (text === "") throw new CatervasError(400, "Describe the loop in a sentence or two.");
    if (text.length > 4000) throw new CatervasError(400, "Describe the loop in at most 4,000 characters.");
    if (!this.host.converse) throw new CatervasError(409, "Loops cannot be written by an agent here.");
    const message = [
      `${NEW_LOOP_OPENING}, which they described on your Loops tab in these words:`,
      "",
      text,
      "",
      "A loop is one piece of work that you repeat in rounds. After each round you answer a yes-or-no question, and the loop goes on while the answer is yes. Write the loop with the save_loop tool of the catervas-jobs connection:",
      "- name: a short name for it, in a few words;",
      "- work: what you do in one round, in plain words, as an instruction to yourself, such as \"Take the oldest open issue on GitHub, fix it on a branch of its own, and open a pull request.\";",
      "- go_on: the yes-or-no question you answer after each round, where yes means there is more to do, such as \"Is there still an open issue?\".",
      "Leave the limits out unless the person named some. Do not start the loop and do not do any of its work now: the person reads it on the Loops tab and starts it there. When it is saved, say in one or two sentences what you wrote.",
    ].join("\n");
    const sessionId = await this.host.converse(agentId, shortTitle(`New loop: ${text}`), message);
    return { sessionId };
  }

  // ---- templates -----------------------------------------------------------

  /**
   * The templates an agent's Loops tab offers: those its workspace saved, first, then the built-in ones, as Linear
   * shows a workspace's own loop templates before its built-in ones. Agents in no workspace share theirs.
   */
  templates(agentId: string): { saved: LoopTemplateView[]; builtIn: readonly LoopTemplateView[] } {
    const agent = this.agent(agentId);
    return { saved: this.store.loopTemplatesOf(agent.groupId).map(templateView), builtIn: BUILT_IN_LOOP_TEMPLATES };
  }

  /**
   * Save a loop as a template of the agent's workspace: its words, limits and effort. Its state, its runs and the
   * agent it belongs to are not kept, so that any agent of the workspace can start from it.
   */
  saveAsTemplate(agentId: string, loopId: string, details: LoopTemplateDetails): LoopTemplateView {
    const agent = this.agent(agentId);
    const loop = this.view(this.loop(agentId, loopId));
    const now = this.now();
    let id = `ltpl_${randomBytes(6).toString("hex")}`;
    while (this.store.getLoopTemplate(id)) id = `ltpl_${randomBytes(6).toString("hex")}`;
    const row: LoopTemplateRow = {
      id,
      groupId: agent.groupId,
      name: details.name,
      symbol: details.symbol ?? "loop",
      description: details.description ?? "",
      work: loop.work,
      goOn: loop.goOn,
      rounds: loop.rounds,
      minutes: loop.minutes,
      effort: loop.effort,
      createdAt: now,
      updatedAt: now,
    };
    this.store.insertLoopTemplate(row);
    return templateView(row);
  }

  /** Change a saved template's name, symbol or description. What it fills in is changed by saving a loop as a new one. */
  editTemplate(agentId: string, templateId: string, details: LoopTemplateDetails): LoopTemplateView {
    const row = this.template(agentId, templateId);
    this.store.updateLoopTemplateDetails(row.id, { name: details.name, symbol: details.symbol ?? symbolOf(row), description: details.description ?? row.description }, this.now());
    return templateView(this.store.getLoopTemplate(row.id)!);
  }

  deleteTemplate(agentId: string, templateId: string): void {
    this.store.deleteLoopTemplate(this.template(agentId, templateId).id);
  }

  /** A template the agent's workspace saved, refusing a built-in one and one of another workspace. */
  private template(agentId: string, templateId: string): LoopTemplateRow {
    const agent = this.agent(agentId);
    if (BUILT_IN_LOOP_TEMPLATES.some((each) => each.id === templateId)) throw new CatervasError(409, "A built-in template cannot be changed or deleted.");
    const row = this.store.getLoopTemplate(templateId);
    if (!row || row.groupId !== agent.groupId) throw new CatervasError(404, "There is no such template. It may have been deleted.");
    return row;
  }

  // ---- checks --------------------------------------------------------------

  private build(input: LoopSave, id: string, runnerId: string | null, groupId: string | null): Workflow {
    let workflow: Workflow;
    try {
      workflow = buildWorkflow(
        {
          name: input.name,
          // A loop never wakes up by itself: it is never switched on, and the scheduler leaves loops out. A job's
          // workflow needs a schedule all the same.
          schedule: { days: [0, 1, 2, 3, 4, 5, 6], time: "00:00" },
          steps: [
            { key: WORK_KEY, kind: "task", title: "Do the work", instructions: input.work },
            { key: CHECK_KEY, kind: "check", title: "Go on?", instructions: input.goOn, yes: WORK_KEY, no: "end", repeat: ["yes"] },
          ],
        },
        { id, runnerId },
        (prefix) => `${prefix}_${randomBytes(6).toString("hex")}`,
      );
    } catch (error) {
      if (error instanceof Error) throw new CatervasError(400, error.message);
      throw error;
    }
    const problems = checkWorkflow(workflow, { members: groupId === null ? null : this.host.members(groupId) });
    if (problems.length > 0) throw new CatervasError(400, `The loop was not saved: ${problems[0]!.message}`);
    return workflow;
  }

  /** The effort a loop is saved with: "agent", for as the agent is set, or a level its harness offers. */
  private chooseEffort(agentId: string, wanted: string | undefined, current: string): string {
    const levels = this.host.efforts(agentId);
    if (wanted === undefined) return current === AGENT_EFFORT || levels?.some((level) => level.value === current) ? current : AGENT_EFFORT;
    const value = wanted.trim().toLowerCase();
    if (value === AGENT_EFFORT) return AGENT_EFFORT;
    const level = levels?.find((each) => each.value === value || each.label.toLowerCase() === value);
    if (!level) {
      const offered = levels && levels.length > 0 ? ` Choose one of: ${levels.map((each) => each.value).join(", ")}, or "agent" for as the agent is set.` : ' The agent has no effort to choose, so leave it as "agent".';
      throw new CatervasError(400, `"${wanted}" is not an effort the agent offers.${offered}`);
    }
    return level.value;
  }
}

/** A saved template's symbol; one saved with an emoji, before symbols, shows the symbol of a loop. */
function symbolOf(row: LoopTemplateRow): LoopSymbol {
  return isLoopSymbol(row.symbol) ? row.symbol : "loop";
}

function templateView(row: LoopTemplateRow): LoopTemplateView {
  return {
    id: row.id,
    kind: "saved",
    name: row.name,
    symbol: symbolOf(row),
    description: row.description,
    work: row.work,
    goOn: row.goOn,
    rounds: row.rounds,
    minutes: row.minutes,
    effort: row.effort,
    questions: [],
    needs: "",
  };
}

function newId(): string {
  return `w_${Date.now().toString(36)}${randomBytes(5).toString("hex")}`;
}

/** `chats` are the run's conversations that still exist: one that the person deleted is not named any more. */
function runView(record: JobRunRecord, chats: string[]): LoopRunView {
  const progress = record.progress;
  const loop = progress.loop;
  return {
    id: record.id,
    state: record.state,
    reason: record.reason,
    round: progress.pass,
    workedMs: progress.workMs,
    startedAt: record.startedAt,
    endedAt: record.endedAt,
    stopAfterRound: progress.loop?.stopAfterRound ?? false,
    waitingFor: progress.loop?.pause?.kind ?? null,
    until: loop ? { round: loop.fromRound + loop.rounds - 1, workMs: loop.fromWorkMs + loop.workMs } : { round: progress.pass, workMs: progress.workMs },
    lastSummary: oneLine(roundSummary(progress.reports)),
    sessionId: chats.at(-1) ?? null,
    rounds: roundsOf(loop?.roundSessions ?? []).filter((each) => chats.includes(each.sessionId)).map((each) => ({ ...each, summary: oneLine(roundSummary(progress.reports, each.round)) })),
  };
}

const oneLine = (text: string) => text.split("\n")[0]!.slice(0, 300);

/** The newest conversation of each round, in the order of the rounds. */
function roundsOf(list: { round: number; sessionId: string }[]): { round: number; sessionId: string }[] {
  const newest = new Map<number, string>();
  for (const each of list) newest.set(each.round, each.sessionId);
  return [...newest].sort(([a], [b]) => a - b).map(([round, sessionId]) => ({ round, sessionId }));
}
