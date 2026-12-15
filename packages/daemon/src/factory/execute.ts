/**
 * Carrying out a software factory run on the epic runner (MVP epic, card kcard_4f38e34dcf). The board is the one
 * truth of who works on what: the epic gives each ready task to its one agent, in a conversation of its own, and the
 * agent finishes it with a hand-over note. This runner keeps the run's steps in line with the board, and it can be
 * run again at any time with the same result, so that a restart in the middle never does work twice. It also decides
 * whether the epic may give out a task at all: only while its run executes and its budget lasts.
 *
 * A failed attempt: the agent records failed evidence for its step when this attempt cannot pass. The step is then
 * failed, the task goes back to the epic, and the epic gives it out again in a fresh conversation. When a step has
 * used the repair limit of the approval, the run fails and the epic pauses, without asking the person for help.
 */
import { FINAL_RUN_STATES, moveRun, moveStep, type FactoryRun, type FactoryStep } from "@catervas/core";
import { EPIC_FINAL_CHECK, type EpicRunHooks, type Kanban, type KanbanEpicNode } from "../kanban.js";
import type { KanbanEpicRecord } from "../store-workspace.js";
import type { FactoryPlan } from "./plan.js";
import { finishProblem } from "./verify.js";

/** The parts of a workspace's store that the runner uses. Daemon and Cloud both give them. */
export interface RunnerStore {
  factoryRuns(groupId: string, applicationId?: string): FactoryRun[];
  changeFactoryRun(groupId: string, runId: string, change: (run: FactoryRun) => FactoryRun): FactoryRun;
  factoryPlan(groupId: string, epicId: string): FactoryPlan | null;
  listKanbanEpics(cardIds: string[]): Map<string, KanbanEpicRecord>;
  listKanbanHandovers(cardIds: string[]): Map<string, { note: string }>;
}

/** What one agent has spent in all, in US dollars, where the host keeps it; null where it does not. */
export type SpentSoFar = (groupId: string, agentId: string) => number | null;

const live = (run: FactoryRun) => !FINAL_RUN_STATES.includes(run.state);

/** The run of an epic that has not ended, if any. An epic holds one at a time. */
export function liveRunOf(store: Pick<RunnerStore, "factoryRuns">, groupId: string, epicId: string): FactoryRun | null {
  return store.factoryRuns(groupId, epicId).find(live) ?? null;
}

/** How much of the run's budget is used, in whole cents, or null when it cannot be measured or none is set. */
export function budgetUsedCents(run: FactoryRun, spent: number | null): number | null {
  if (run.approval?.budgetCents == null || run.spentAtStartUsd === null || spent === null) return null;
  return Math.max(0, Math.round((spent - run.spentAtStartUsd) * 100));
}

/**
 * The steps as the board shows them now. A task given to the epic's agent and not done is a running step. A done
 * task is a verified step, with its hand-over note. A task that went back to nobody after a failed attempt waits to
 * be given out again. A step whose move the rules refuse keeps its state. Repeating it changes nothing.
 */
export function reconcileSteps(run: FactoryRun, tree: KanbanEpicNode[], agentId: string | null, now: number, handovers: Map<string, { note: string }> = new Map()): FactoryRun {
  const leaves = new Map<string, KanbanEpicNode>();
  const walk = (node: KanbanEpicNode) => (node.children.length === 0 ? leaves.set(node.card.id, node) : node.children.forEach(walk));
  tree.forEach(walk);
  let next = run;
  const tryMove = (step: FactoryStep, to: FactoryStep["state"]) => {
    try {
      next = moveStep(next, step.id, to, now);
    } catch {
      // The rules refuse it, such as a task given out before the step it waits for is verified: it stays as it is.
    }
  };
  // Passes until nothing changes, so that a step verified in one pass lets the step after it move in the next.
  for (let pass = 0; pass <= run.steps.length; pass++) {
    const before = next;
    reconcilePass();
    if (next === before) break;
  }
  return next;

  function reconcilePass(): void {
  for (const step of next.steps) {
    const node = step.cardId ? leaves.get(step.cardId) : undefined;
    if (!node) continue;
    const held = node.card.assignee?.kind === "agent" && node.card.assignee.id === agentId;
    if (node.done) {
      if (step.state === "waiting" || step.state === "failed") tryMove(step, "running");
      const now2 = next.steps.find((each) => each.id === step.id)!;
      if (now2.state === "running") tryMove(now2, "verified");
      const after = next.steps.find((each) => each.id === step.id)!;
      const note = handovers.get(node.card.id)?.note;
      if (after.state === "verified" && after.handover === null && note) {
        next = { ...next, steps: next.steps.map((each) => (each.id === step.id ? { ...each, handover: note.slice(0, 4000) } : each)) };
      }
    } else if (held && (step.state === "waiting" || step.state === "failed")) {
      tryMove(step, "running");
    }
  }
  }
}

export class FactoryRunner {
  constructor(
    private readonly store: RunnerStore,
    private readonly kanban: () => Pick<Kanban, "readEpic" | "pauseEpic" | "changeCard">,
    private readonly spent: SpentSoFar = () => null,
    private readonly now: () => number = Date.now,
  ) {}

  /**
   * Whether the epic may give out a task now. An epic made without a plan is an ordinary epic and always may. A
   * factory epic may only while its run executes or verifies and its budget lasts; the answer says why not.
   */
  mayDispatch(groupId: string, epicId: string): string | null {
    if (!this.store.factoryPlan(groupId, epicId)) return null;
    const run = liveRunOf(this.store, groupId, epicId);
    if (!run) return "This epic builds an application from a spec, so it starts only when a person approves the spec with Approve the spec and build it.";
    if (run.state !== "executing" && run.state !== "verifying") return `Its run is ${run.state}, so no task is given out.`;
    const epic = this.store.listKanbanEpics([epicId]).get(epicId);
    const used = budgetUsedCents(run, epic?.agentId ? this.spent(groupId, epic.agentId) : null);
    if (used !== null && used >= run.approval!.budgetCents!) return `The run used its budget of ${(run.approval!.budgetCents! / 100).toFixed(2)} US dollars, so no task is given out.`;
    return null;
  }

  /** Bring the run of an epic in line with its board. Nothing happens for an ordinary epic or one with no live run. */
  reconcile(groupId: string, epicId: string): FactoryRun | null {
    const run = liveRunOf(this.store, groupId, epicId);
    if (!run) return null;
    const epic = this.store.listKanbanEpics([epicId]).get(epicId);
    let tree: KanbanEpicNode[];
    try {
      tree = this.kanban().readEpic(groupId, epicId).tree;
    } catch {
      return run;
    }
    const handovers = this.store.listKanbanHandovers(run.steps.flatMap((step) => (step.cardId ? [step.cardId] : [])));
    const changed = this.store.changeFactoryRun(groupId, run.id, (current) => {
      const next = reconcileSteps(current, tree, epic?.agentId ?? null, this.now(), handovers);
      // Every task but the final check is verified: the run checks the whole product now.
      const rest = next.steps.filter((step) => step.title.trim().toLowerCase() !== EPIC_FINAL_CHECK.toLowerCase());
      const settled = rest.length > 0 && rest.every((step) => step.state === "verified" || step.state === "skipped");
      return next.state === "executing" && settled ? moveRun(next, "verifying", this.now()) : next;
    });
    // The budget ran out: the run pauses with its epic, so that nothing more is spent until a person looks.
    if (changed.state === "executing" && this.mayDispatch(groupId, epicId)?.includes("budget")) {
      this.pause(groupId, epicId, "the budget ran out");
    }
    return changed;
  }

  /**
   * A failed attempt of a step: the step fails, and its task goes back to the epic to be given out again in a fresh
   * conversation. When the step used its repair limit, the run fails and the epic pauses instead.
   */
  failAttempt(groupId: string, run: FactoryRun, stepId: string): { retried: boolean; message: string } {
    const now = this.now();
    const failed = this.store.changeFactoryRun(groupId, run.id, (current) => moveStep(current, stepId, "failed", now));
    const step = failed.steps.find((each) => each.id === stepId)!;
    const limit = failed.approval?.repairLimit ?? 3;
    if (step.attempt > limit) {
      this.store.changeFactoryRun(groupId, run.id, (current) => moveRun(current, "failed", now));
      this.pauseEpic(groupId, run.applicationId);
      return { retried: false, message: `Step ${stepId} failed ${step.attempt} times, the most the approval allows, so the run stopped as failed. Tell the person in one short message what failed; do not ask for routine help.` };
    }
    if (step.cardId) this.kanban().changeCard(groupId, step.cardId, { assignee: null }, null);
    return { retried: true, message: `Attempt ${step.attempt} of step ${stepId} failed. Catervas gives the task out again in a fresh conversation, up to ${limit} repairs. End this conversation now.` };
  }

  /** The hooks the board's epic runner calls. */
  hooks(): EpicRunHooks {
    return {
      mayStart: (groupId, epicId) =>
        this.store.factoryPlan(groupId, epicId) && !liveRunOf(this.store, groupId, epicId)
          ? "This epic builds an application from a spec. Start it with Approve the spec and build it, so that the run has an approval."
          : null,
      mayDispatch: (groupId, epicId) => this.mayDispatch(groupId, epicId),
      reconcile: (groupId, epicId) => void this.reconcile(groupId, epicId),
      started: (groupId, epicId) => this.resume(groupId, epicId),
      paused: (groupId, epicId) => this.pause(groupId, epicId, "the epic paused"),
      mayFinish: (groupId, epicId, cardId) => this.mayFinish(groupId, epicId, cardId),
    };
  }

  /** Why a task of a factory run may not finish yet, or null. Tasks of ordinary epics always may. */
  mayFinish(groupId: string, epicId: string, cardId: string): string | null {
    const plan = this.store.factoryPlan(groupId, epicId);
    if (!plan) return null;
    const run = this.reconcile(groupId, epicId);
    if (!run) return null;
    const step = run.steps.find((each) => each.cardId === cardId);
    if (!step) return null;
    return finishProblem(run, step.id, plan, step.title.trim().toLowerCase() === EPIC_FINAL_CHECK.toLowerCase());
  }

  /** Pause a run with its epic. The run goes on with the epic's Start again, without a second approval. */
  pause(groupId: string, epicId: string, _why: string): void {
    const run = liveRunOf(this.store, groupId, epicId);
    if (run && (run.state === "executing" || run.state === "verifying" || run.state === "planning")) {
      this.store.changeFactoryRun(groupId, run.id, (current) => moveRun(current, "paused", this.now()));
    }
    this.pauseEpic(groupId, epicId);
  }

  /** Go on with a paused run, when its epic starts again. */
  resume(groupId: string, epicId: string): void {
    const run = liveRunOf(this.store, groupId, epicId);
    if (run?.state === "paused") this.store.changeFactoryRun(groupId, run.id, (current) => moveRun(current, "executing", this.now()));
  }

  /** Stop a run for good: it is cancelled, and its epic pauses so that no task is given out. */
  stop(groupId: string, epicId: string): FactoryRun | null {
    const run = liveRunOf(this.store, groupId, epicId);
    if (!run) return null;
    const stopped = this.store.changeFactoryRun(groupId, run.id, (current) => moveRun(current, "cancelled", this.now()));
    this.pauseEpic(groupId, epicId);
    return stopped;
  }

  private pauseEpic(groupId: string, epicId: string): void {
    if (this.store.listKanbanEpics([epicId]).get(epicId)?.state !== "running") return;
    try {
      this.kanban().pauseEpic(groupId, epicId, null);
    } catch {
      // It was paused meanwhile.
    }
  }
}
