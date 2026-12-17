/**
 * The factory tools Cato reads and writes a run with (MVP epic, card kcard_31962d3217): get_run_context for the
 * approved scope and the agent's own step, get_run_status for how the run stands, and record_evidence for a result of
 * the step the agent is on. Each answer is short. Every change goes through the store's single-step change, so a
 * result is recorded once also across a restart, and evidence for another revision, run or step is refused.
 */
import { addEvidence, Evidence, FactoryError, type FactoryRun } from "@catervas/core";
import { CatervasError } from "../errors.js";
import type { Kanban } from "../kanban.js";
import type { McpTool } from "../mcp-server.js";
import { REPAIR_TOOL_NAMES, REPAIR_TOOLS, type RepairTools } from "./repair.js";
import { IMPROVEMENT_TOOL_NAMES, IMPROVEMENT_TOOLS, type ImprovementTools } from "./improvement.js";
import { DEPLOYMENT_TOOL_NAMES, DEPLOYMENT_TOOLS, type DeploymentTools } from "./deployment.js";

/** The part of the workspace store that the tools use. Daemon and Cloud both give it. */
export interface RunStore {
  factoryRun(groupId: string, runId: string): FactoryRun | null;
  unfinishedFactoryRuns(groupId: string): FactoryRun[];
  changeFactoryRun(groupId: string, runId: string, change: (run: FactoryRun) => FactoryRun): FactoryRun;
}

const RUN = { type: "string", description: "The run's id. Leave it out when the workspace has one run going." };

export const FACTORY_TOOLS: readonly McpTool[] = [
  {
    name: "get_run_context",
    description:
      "Read what you are building and which step is yours, for the software factory run of this workspace: the approved spec (its page and revision), the repository, the target branch the work is merged into and the tests you must pass, the repair limit, what you may do, the requirements, your step (the one running, else the ones ready to start, among the steps whose card is given to you) and the hand-over notes of the steps yours waits for. Read it at the start of each step. Work only inside this scope.",
    inputSchema: { type: "object", properties: { run: RUN } },
  },
  {
    name: "get_run_status",
    description:
      "Read how the run stands in a few lines: its state, how many steps are waiting, running, verified or failed, the requirements that no passed evidence covers yet, and the count of passed and failed evidence.",
    inputSchema: { type: "object", properties: { run: RUN } },
  },
  {
    name: "record_evidence",
    description:
      "Save the result of a check you ran for the step you are on: what was run and what happened, with the requirement it covers, the kind of check, passed or failed, the commit it was taken at (7 to 40 hex characters) and the spec revision from get_run_context. Save a failed result only when this attempt cannot pass: Catervas then gives the task out again in a fresh conversation, up to the approval's repair limit, and ends the run as failed after it. It is refused when the step is not yours or not running, the revision is not the approved one, the requirement or step is unknown, or the text holds a key. Saving the same result twice records it once. finish_task needs proof from this attempt: a passed check of each requirement the task covers and a passed negative check. The final check of the whole product needs, at one commit, a passed clean install (kind install), unit and integration tests, and a passed journey and negative check of each requirement; results from other commits do not count. Never write a secret in the summary.",
    inputSchema: {
      type: "object",
      properties: {
        run: RUN,
        step: { type: "string", description: "Your step's id, from get_run_context." },
        requirement: { type: "string", description: "The id of the requirement this result covers." },
        kind: { type: "string", enum: ["unit", "integration", "install", "journey", "negative", "deploy", "measurement"] },
        result: { type: "string", enum: ["passed", "failed"] },
        summary: { type: "string", description: "What was run and what happened, up to 1,000 characters." },
        commit: { type: "string", description: "The commit the check ran at." },
        spec_revision: { type: "number", description: "The approved spec's revision." },
      },
      required: ["step", "requirement", "kind", "result", "summary", "commit", "spec_revision"],
    },
  },
  {
    name: "deliver_run",
    description:
      "Deliver a run once every task, the final check of the whole product included, is verified. Name the pull request that holds the proven work. Catervas asks GitHub about it and delivers only when its newest commit is the revision the final check proved, it goes into the approved branch, and no required check failed or still runs. Then Catervas writes one report page for the person: where the work is (open or merged; a merge is not a deployment), how to launch it, the proof of each requirement and what is left. Delivering again gives the same report. Afterwards, write what a later run would need with add_knowledge.",
    inputSchema: {
      type: "object",
      properties: {
        run: RUN,
        pull_request: { type: "string", description: "The pull request's link or number." },
        launch: { type: "string", description: "How to install and launch the application from a clean copy, as numbered steps." },
        limitations: { type: "string", description: "What is not done, not proven or limited. Write \"nothing known\" when there is nothing." },
      },
      required: ["pull_request", "launch", "limitations"],
    },
  },
  // The repair of a deployed regression (card kcard_488bb74605), in factory/repair.ts.
  ...REPAIR_TOOLS,
  // The improvement against a policy's measurable targets (card kcard_9871f621fb), in factory/improvement.ts.
  ...IMPROVEMENT_TOOLS,
  // Rollouts of delivered changes to the test environment and their recovery (card kcard_37a2fcc3ec), in factory/deployment.ts.
  ...DEPLOYMENT_TOOLS,
];

export const FACTORY_TOOL_NAMES: ReadonlySet<string> = new Set(FACTORY_TOOLS.map((tool) => tool.name));

const SECRET = /\b(sk-[A-Za-z0-9_-]{8,}|AIza[A-Za-z0-9_-]{8,}|xai-[A-Za-z0-9_-]{8,}|ghp_[A-Za-z0-9]{8,}|github_pat_[A-Za-z0-9_]{8,})/;
const text = (value: unknown): string | undefined => (typeof value === "string" && value.trim() !== "" ? value.trim() : undefined);

/** Who asks: an agent, in its workspace. */
export interface RunCaller {
  groupId: string;
  agentId: string;
  /** The conversation the call came from, where the host knows it. */
  conversation?: string | null;
}

export interface FactoryToolsOptions {
  now?: () => number;
  /** The id of the agent a board card is given to, or null when it is given to nobody, to a person or is gone. */
  cardHolder?: (groupId: string, cardId: string) => string | null;
  /** Deliver a verified run with its pull request: the host checks it with GitHub and writes the report page. */
  deliver?: (caller: RunCaller, run: FactoryRun, input: { pullRequest: unknown; launch: string; limitations: string }) => Promise<unknown>;
  /** A failed attempt of a step: the host retries it or ends the run, and says what the agent does next. */
  failedAttempt?: (groupId: string, run: FactoryRun, stepId: string) => { message: string };
  /** Failed evidence was saved, from this conversation: the host records it as a fault (context/learn.ts recordFailedAttempt). */
  failed?: (groupId: string, failure: { run: FactoryRun; stepId: string; agentId: string; evidence: Evidence; conversation: string | null | undefined }) => void;
  /** The current revision of a page of the workspace, or null when it is gone. */
  pageRevision?: (groupId: string, pageId: string) => number | null;
  /** The repairs of deployed regressions (factory/repair.ts), where the host offers them. */
  repairs?: RepairTools;
  /** The improvements against measurable targets (factory/improvement.ts), where the host offers them. */
  improvements?: ImprovementTools;
  /** The rollouts to the test environment (factory/deployment.ts), where the host offers them. */
  deployments?: DeploymentTools;
}

export class FactoryTools {
  private readonly now: () => number;

  constructor(
    private readonly store: RunStore,
    private readonly options: FactoryToolsOptions = {},
  ) {
    this.now = options.now ?? Date.now;
  }

  /**
   * Whether a step is the caller's own: its board card is given to the calling agent. A step with no card belongs to
   * whichever agent works the run, as does every step where the host cannot tell who holds a card.
   */
  private owns(caller: RunCaller, step: FactoryRun["steps"][number]): boolean {
    if (step.cardId === null || !this.options.cardHolder) return true;
    return this.options.cardHolder(caller.groupId, step.cardId) === caller.agentId;
  }

  private find(caller: RunCaller, args: Record<string, unknown>): FactoryRun {
    const groupId = caller.groupId;
    const id = text(args.run);
    if (id !== undefined) {
      const run = this.store.factoryRun(groupId, id);
      if (!run) throw new CatervasError(404, "There is no such run in this workspace.");
      return run;
    }
    const going = this.store.unfinishedFactoryRuns(groupId);
    if (going.length === 0) throw new CatervasError(404, "There is no run going in this workspace.");
    if (going.length === 1) return going[0]!;
    // Several runs at once, one for each epic: the one with a step given to the caller is the caller's.
    const own = going.filter((run) => this.options.cardHolder && run.steps.some((step) => step.cardId !== null && step.state !== "verified" && this.owns(caller, step)));
    if (own.length === 1) return own[0]!;
    throw new CatervasError(409, `More than one run is going. Say which: ${going.map((run) => run.id).join(", ")}.`);
  }

  context(caller: RunCaller, args: Record<string, unknown>): unknown {
    const run = this.find(caller, args);
    if (!run.approval) throw new CatervasError(409, "This run is not approved yet, so it has no scope to work in.");
    const verified = new Set(run.steps.filter((step) => step.state === "verified").map((step) => step.id));
    const own = run.steps.filter((step) => this.owns(caller, step));
    const running = own.filter((step) => step.state === "running");
    const ready = own.filter((step) => (step.state === "waiting" || step.state === "failed") && step.after.every((id) => verified.has(id)));
    // The spec may have changed since it was approved. The approved revision is the scope; a later one is not.
    const now = this.options.pageRevision?.(caller.groupId, run.approval.specPage);
    const specNote =
      now === undefined ? undefined
      : now === null ? "The approved spec page is gone. Work from this scope and report it."
      : now !== run.approval.specRevision ? `The spec page is at revision ${now} now, but revision ${run.approval.specRevision} was approved. Build only what revision ${run.approval.specRevision} says, and report the change.`
      : undefined;
    const mineSteps = running.length > 0 ? running : ready;
    const mine = mineSteps.map((step) => ({ id: step.id, title: step.title, state: step.state, attempt: step.attempt, covers: step.covers, cardId: step.cardId }));
    return {
      run: run.id,
      state: run.state,
      application: run.applicationId,
      approved: { specPage: run.approval.specPage, specRevision: run.approval.specRevision },
      ...(specNote && { specNote }),
      repository: run.approval.repository,
      // The branch the work is merged into in the end. Each task works on the epic's own branch first.
      targetBranch: run.approval.branch,
      tests: run.approval.tests,
      repairLimit: run.approval.repairLimit,
      mayDo: run.approval.operations,
      requirements: run.requirements,
      yourStep: mine,
      // The hand-over notes of the steps your step waits for, which hold what they built and how to use it.
      handovers: run.steps
        .filter((step) => step.handover && mineSteps.some((each) => each.after.includes(step.id)))
        .map((step) => ({ step: step.id, title: step.title, handover: step.handover!.slice(0, 1500) })),
    };
  }

  status(caller: RunCaller, args: Record<string, unknown>): unknown {
    const run = this.find(caller, args);
    const count = (state: string) => run.steps.filter((step) => step.state === state).length;
    const uncovered = run.requirements.filter((requirement) => !run.evidence.some((each) => each.requirementId === requirement.id && each.result === "passed")).map((each) => each.id);
    return {
      run: run.id,
      state: run.state,
      steps: { waiting: count("waiting"), running: count("running"), verified: count("verified"), failed: count("failed"), skipped: count("skipped") },
      uncoveredRequirements: uncovered,
      evidence: { passed: run.evidence.filter((each) => each.result === "passed").length, failed: run.evidence.filter((each) => each.result === "failed").length },
    };
  }

  record(caller: RunCaller, args: Record<string, unknown>): unknown {
    const groupId = caller.groupId;
    const run = this.find(caller, args);
    if (!run.approval) throw new CatervasError(409, "This run is not approved yet.");
    if (run.state !== "executing" && run.state !== "verifying") throw new CatervasError(409, `The run is ${run.state}, so it takes no evidence now.`);
    const summary = text(args.summary) ?? "";
    if (SECRET.test(summary)) throw new CatervasError(400, "The summary holds what looks like a key. Write what happened without it.");
    const stepId = text(args.step) ?? "";
    const step = run.steps.find((each) => each.id === stepId);
    if (!step) throw new CatervasError(404, `There is no step ${stepId} in this run.`);
    if (step.state !== "running") throw new CatervasError(409, `Step ${stepId} is ${step.state}, not running. Evidence is saved for the step you are on.`);
    if (!this.owns(caller, step)) throw new CatervasError(403, `Step ${stepId} is the work of card ${step.cardId}, which is not given to you. Evidence is saved only for your own step.`);
    const requirementId = text(args.requirement) ?? "";
    const commit = text(args.commit) ?? "";
    const id = `${stepId}.${requirementId}.${step.attempt}.${String(args.kind)}.${String(args.result)}.${commit.slice(0, 12)}`.replace(/[^\w.-]/g, "_");
    if (run.evidence.some((each) => each.id === id)) return { message: "That result was already recorded.", evidence: id };
    let candidate: Evidence;
    try {
      candidate = Evidence.parse({
        id,
        workspaceId: run.workspaceId,
        applicationId: run.applicationId,
        runId: run.id,
        specRevision: args.spec_revision,
        requirementId,
        stepId,
        attempt: step.attempt,
        commit,
        kind: args.kind,
        result: args.result,
        summary,
        at: this.now(),
      });
    } catch {
      throw new CatervasError(400, "The evidence is not complete: it needs a requirement, a kind, passed or failed, a commit of 7 to 40 hex characters, a spec revision and a summary of up to 1,000 characters.");
    }
    try {
      this.store.changeFactoryRun(groupId, run.id, (current) => (current.evidence.some((each) => each.id === id) ? current : addEvidence(current, candidate, this.now())));
    } catch (error) {
      if (error instanceof FactoryError) throw new CatervasError(409, error.message);
      throw error;
    }
    // Failed evidence ends this attempt: the task is given out again in a fresh conversation, up to the repair limit.
    if (candidate.result === "failed") this.options.failed?.(groupId, { run: this.store.factoryRun(groupId, run.id)!, stepId, agentId: caller.agentId, evidence: candidate, conversation: caller.conversation });
    if (candidate.result === "failed" && this.options.failedAttempt) {
      const saved = this.store.factoryRun(groupId, run.id)!;
      return { message: `Evidence saved. ${this.options.failedAttempt(groupId, saved, stepId).message}`, evidence: id };
    }
    return { message: "Evidence saved.", evidence: id };
  }

  call(caller: RunCaller, name: string, args: Record<string, unknown>): unknown {
    if (name === "deliver_run") {
      if (!this.options.deliver) throw new CatervasError(503, "This Catervas cannot deliver a run.");
      const run = this.find(caller, args);
      return this.options.deliver(caller, run, { pullRequest: args.pull_request, launch: text(args.launch) ?? "", limitations: text(args.limitations) ?? "" });
    }
    if (REPAIR_TOOL_NAMES.has(name)) {
      if (!this.options.repairs) throw new CatervasError(503, "This Catervas cannot repair an application.");
      return this.options.repairs.call(caller, name, args);
    }
    if (IMPROVEMENT_TOOL_NAMES.has(name)) {
      if (!this.options.improvements) throw new CatervasError(503, "This Catervas cannot improve an application.");
      return this.options.improvements.call(caller, name, args);
    }
    if (DEPLOYMENT_TOOL_NAMES.has(name)) {
      if (!this.options.deployments) throw new CatervasError(503, "This Catervas cannot roll an application out.");
      return this.options.deployments.call(caller, name, args);
    }
    if (name === "get_run_context") return this.context(caller, args);
    if (name === "get_run_status") return this.status(caller, args);
    if (name === "record_evidence") return this.record(caller, args);
    throw new CatervasError(404, `There is no tool ${name}.`);
  }
}

/**
 * The run tools over a workspace's store and board, as both hosts build them: a step is the caller's when its card is
 * given to the calling agent, and the spec's current revision is read from the page itself.
 */
export function workspaceFactoryTools(
  store: RunStore & { getItem(id: string): { groupId: string; kind: string; revision: number } | undefined },
  kanban: () => Pick<Kanban, "card">,
  extra: Pick<FactoryToolsOptions, "failedAttempt" | "failed" | "deliver" | "repairs" | "improvements" | "deployments"> = {},
): FactoryTools {
  return new FactoryTools(store, {
    ...extra,
    cardHolder: (groupId, cardId) => {
      try {
        const assignee = kanban().card(groupId, cardId).assignee;
        return assignee?.kind === "agent" ? assignee.id : null;
      } catch {
        return null;
      }
    },
    pageRevision: (groupId, pageId) => {
      const item = store.getItem(pageId);
      return item && item.groupId === groupId && item.kind === "page" ? item.revision : null;
    },
  });
}
