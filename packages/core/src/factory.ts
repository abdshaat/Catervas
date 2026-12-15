/**
 * The records of the software factory (MVP epic, card kcard_0d1c843466): one run of Cato from an approved spec to a
 * delivered application, its steps, the evidence for each requirement, and the policy under which the delivered
 * application is maintained. They are plain data, scoped by workspace and application, and checked here so that
 * the daemon and Catervas Cloud keep and change them by the same rules. No record holds a secret.
 */
import { z } from "zod";

export const FACTORY_SCHEMA_VERSION = 1 as const;

/** The states of a run. An approved spec starts without a second approval. */
export const RUN_STATES = ["draft", "approved", "planning", "executing", "verifying", "delivered", "paused", "blocked", "failed", "cancelled"] as const;
export type RunState = (typeof RUN_STATES)[number];

/** The states after which a run never changes again. */
export const FINAL_RUN_STATES: readonly RunState[] = ["delivered", "failed", "cancelled"];

const NEXT: Record<RunState, readonly RunState[]> = {
  draft: ["approved", "cancelled"],
  approved: ["planning", "paused", "cancelled"],
  planning: ["executing", "paused", "blocked", "failed", "cancelled"],
  executing: ["verifying", "paused", "blocked", "failed", "cancelled"],
  verifying: ["executing", "delivered", "paused", "blocked", "failed", "cancelled"],
  paused: ["planning", "executing", "verifying", "cancelled"],
  blocked: ["planning", "executing", "verifying", "paused", "failed", "cancelled"],
  delivered: [],
  failed: [],
  cancelled: [],
};

export function canMoveRun(from: RunState, to: RunState): boolean {
  return NEXT[from].includes(to);
}

const Id = z.string().min(1).max(100);
const Time = z.number().int().nonnegative();

/** What an approval binds: the exact spec, repository, branch, tests, budget and permitted operations. */
export const Approval = z.object({
  approvedBy: Id,
  approvedAt: Time,
  specPage: Id,
  specRevision: z.number().int().positive(),
  repository: z.string().regex(/^[\w.-]+\/[\w.-]+$/),
  branch: z.string().min(1).max(200),
  tests: z.array(z.string().min(1).max(500)).min(1),
  /** The most automatic repair attempts for one fault. */
  repairLimit: z.number().int().min(0).max(3).default(3),
  /** The budget in whole cents of the maker's currency, or null for none set. Never above it. */
  budgetCents: z.number().int().nonnegative().nullable(),
  operations: z.array(z.enum(["write-branch", "open-pull-request", "merge", "deploy-test", "deploy-production"])).default([]),
});
export type Approval = z.infer<typeof Approval>;

export const STEP_STATES = ["waiting", "running", "verified", "failed", "skipped"] as const;
export type StepState = (typeof STEP_STATES)[number];

const STEP_NEXT: Record<StepState, readonly StepState[]> = {
  waiting: ["running", "skipped"],
  running: ["verified", "failed", "waiting"],
  verified: [],
  failed: ["running", "skipped"],
  skipped: [],
};

export const FactoryStep = z.object({
  id: Id,
  runId: Id,
  title: z.string().min(1).max(200),
  /** The board card of this step in the epic's own hierarchy: epic, task, subtask. */
  cardId: Id.nullable(),
  /** Step ids that must be verified first. */
  after: z.array(Id).default([]),
  /** Requirement ids this step covers. */
  covers: z.array(Id).default([]),
  state: z.enum(STEP_STATES),
  attempt: z.number().int().nonnegative().default(0),
  /** The handover for the next step, which is saved when it ends. */
  handover: z.string().max(4000).nullable().default(null),
});
export type FactoryStep = z.infer<typeof FactoryStep>;

export const Evidence = z.object({
  id: Id,
  workspaceId: Id,
  applicationId: Id,
  runId: Id,
  specRevision: z.number().int().positive(),
  requirementId: Id,
  stepId: Id,
  attempt: z.number().int().nonnegative(),
  /** The commit it was taken at, as 7 to 40 hex characters. */
  commit: z.string().regex(/^[0-9a-f]{7,40}$/),
  kind: z.enum(["unit", "integration", "install", "journey", "negative", "deploy", "measurement"]),
  result: z.enum(["passed", "failed"]),
  /** What was run and what happened, without any secret. */
  summary: z.string().min(1).max(1000),
  at: Time,
});
export type Evidence = z.infer<typeof Evidence>;

export const Requirement = z.object({ id: Id, text: z.string().min(1).max(1000) });

export const FactoryRun = z.object({
  version: z.literal(FACTORY_SCHEMA_VERSION),
  id: Id,
  workspaceId: Id,
  applicationId: Id,
  state: z.enum(RUN_STATES),
  approval: Approval.nullable(),
  requirements: z.array(Requirement).default([]),
  steps: z.array(FactoryStep).default([]),
  evidence: z.array(Evidence).default([]),
  /** Operation ids already done, so that a restart never does one twice. */
  operations: z.array(Id).default([]),
  /** What the run's agent had spent, in US dollars, when the run was approved; its budget counts from there. */
  spentAtStartUsd: z.number().nonnegative().nullable().default(null),
  createdAt: Time,
  updatedAt: Time,
});
export type FactoryRun = z.infer<typeof FactoryRun>;

export class FactoryError extends Error {}

/** A new run in draft. */
export function newRun(input: { id: string; workspaceId: string; applicationId: string; now: number; requirements?: { id: string; text: string }[] }): FactoryRun {
  return FactoryRun.parse({
    version: FACTORY_SCHEMA_VERSION,
    id: input.id,
    workspaceId: input.workspaceId,
    applicationId: input.applicationId,
    state: "draft",
    approval: null,
    requirements: input.requirements ?? [],
    steps: [],
    evidence: [],
    operations: [],
    spentAtStartUsd: null,
    createdAt: input.now,
    updatedAt: input.now,
  });
}

/** Save and reload: what comes back is validated again, so that a damaged record is refused, not trusted. */
export const saveRun = (run: FactoryRun): string => JSON.stringify(FactoryRun.parse(run));
export const loadRun = (text: string): FactoryRun => FactoryRun.parse(JSON.parse(text));

/** Move a run to a new state. A change that the table does not allow, or one that needs an approval, fails. */
export function moveRun(run: FactoryRun, to: RunState, now: number): FactoryRun {
  if (!canMoveRun(run.state, to)) throw new FactoryError(`A run cannot go from ${run.state} to ${to}.`);
  if (to !== "draft" && to !== "cancelled" && run.approval === null) throw new FactoryError("The run has no approval.");
  return { ...run, state: to, updatedAt: now };
}

/** Approve a draft run. The approver must not be the agent that made the spec, which the caller checks by id. */
export function approveRun(run: FactoryRun, approval: Approval, now: number, agentIds: readonly string[] = []): FactoryRun {
  if (run.state !== "draft") throw new FactoryError("Only a draft run can be approved.");
  if (agentIds.includes(approval.approvedBy)) throw new FactoryError("An agent cannot approve its own spec.");
  return { ...run, approval: Approval.parse(approval), state: "approved", updatedAt: now };
}

/** Record an operation once. A second record of the same id returns false and changes nothing. */
export function recordOperation(run: FactoryRun, operationId: string, now: number): { run: FactoryRun; first: boolean } {
  if (run.operations.includes(operationId)) return { run, first: false };
  return { run: { ...run, operations: [...run.operations, operationId], updatedAt: now }, first: true };
}

export function moveStep(run: FactoryRun, stepId: string, to: StepState, now: number): FactoryRun {
  const step = run.steps.find((each) => each.id === stepId);
  if (!step) throw new FactoryError(`There is no step ${stepId} in this run.`);
  if (!STEP_NEXT[step.state].includes(to)) throw new FactoryError(`A step cannot go from ${step.state} to ${to}.`);
  if (to === "running") {
    // A skipped step, such as a task that was done before the run, never holds up the steps after it.
    const open = step.after.filter((id) => !["verified", "skipped"].includes(run.steps.find((each) => each.id === id)?.state ?? ""));
    if (open.length > 0) throw new FactoryError(`Step ${stepId} waits for ${open.join(", ")}.`);
  }
  const attempt = to === "running" ? step.attempt + 1 : step.attempt;
  const limit = run.approval?.repairLimit ?? 3;
  if (to === "running" && step.state === "failed" && attempt > limit + 1) throw new FactoryError(`Step ${stepId} used its ${limit} repair attempts.`);
  return { ...run, steps: run.steps.map((each) => (each.id === stepId ? { ...each, state: to, attempt } : each)), updatedAt: now };
}

/** Add evidence. It must belong to this run's workspace and application, and name a known step and requirement. */
export function addEvidence(run: FactoryRun, evidence: Evidence, now: number): FactoryRun {
  const checked = Evidence.parse(evidence);
  if (checked.workspaceId !== run.workspaceId || checked.applicationId !== run.applicationId || checked.runId !== run.id) {
    throw new FactoryError("The evidence belongs to another workspace, application or run.");
  }
  if (run.approval && checked.specRevision !== run.approval.specRevision) throw new FactoryError("The evidence is for another revision of the spec.");
  if (!run.steps.some((step) => step.id === checked.stepId)) throw new FactoryError(`There is no step ${checked.stepId} in this run.`);
  if (!run.requirements.some((requirement) => requirement.id === checked.requirementId)) throw new FactoryError(`There is no requirement ${checked.requirementId} in this run.`);
  if (run.evidence.some((each) => each.id === checked.id)) throw new FactoryError(`Evidence ${checked.id} is already recorded.`);
  return { ...run, evidence: [...run.evidence, checked], updatedAt: now };
}

/** The requirements that no passed evidence covers. A run is never delivered while this is not empty. */
export function uncoveredRequirements(run: FactoryRun): string[] {
  return run.requirements.filter((requirement) => !run.evidence.some((each) => each.requirementId === requirement.id && each.result === "passed")).map((each) => each.id);
}

/** Check the steps: no cycle, no missing prerequisite, and every requirement covered by at least one step. */
export function stepsProblem(run: FactoryRun): string | null {
  const ids = new Set(run.steps.map((step) => step.id));
  if (ids.size !== run.steps.length) return "Two steps have the same id.";
  for (const step of run.steps) {
    for (const id of step.after) if (!ids.has(id)) return `Step ${step.id} waits for ${id}, which does not exist.`;
  }
  const seen = new Map<string, 1 | 2>();
  const visit = (id: string): boolean => {
    if (seen.get(id) === 2) return false;
    if (seen.get(id) === 1) return true;
    seen.set(id, 1);
    const step = run.steps.find((each) => each.id === id)!;
    for (const next of step.after) if (visit(next)) return true;
    seen.set(id, 2);
    return false;
  };
  for (const step of run.steps) if (visit(step.id)) return "The steps wait for each other in a circle.";
  const covered = new Set(run.steps.flatMap((step) => step.covers));
  const missing = run.requirements.filter((requirement) => !covered.has(requirement.id)).map((each) => each.id);
  return missing.length > 0 ? `No step covers ${missing.join(", ")}.` : null;
}

/** Deliver a run: every step verified and every requirement covered by passed evidence. */
export function deliverRun(run: FactoryRun, now: number): FactoryRun {
  if (run.steps.some((step) => step.state !== "verified" && step.state !== "skipped")) throw new FactoryError("A step is not verified.");
  const open = uncoveredRequirements(run);
  if (open.length > 0) throw new FactoryError(`No passed evidence covers ${open.join(", ")}.`);
  return moveRun(run, "delivered", now);
}

/** The policy under which one deployed application is maintained. */
export const MaintenancePolicy = z.object({
  version: z.literal(FACTORY_SCHEMA_VERSION),
  workspaceId: Id,
  applicationId: Id,
  environment: z.string().min(1).max(100),
  releaseId: z.string().min(1).max(200),
  healthUrl: z.string().url(),
  /** A schedule as the workspace's jobs take it, such as a cron line. */
  schedule: z.string().min(1).max(100),
  journeys: z.array(z.string().min(1).max(500)).min(1),
  allowedFixes: z.array(z.string().min(1).max(200)).default([]),
  allowedEnhancements: z.array(z.string().min(1).max(200)).default([]),
  targets: z.array(z.object({ id: Id, metric: z.string().min(1).max(200), baseline: z.number(), goal: z.number(), direction: z.enum(["down", "up"]) })).default([]),
  budgetCents: z.number().int().nonnegative().nullable(),
  /** What it may do to the live release: nothing, a tested pull request only, or deploy to the test target. */
  releaseRights: z.enum(["none", "pull-request", "deploy-test"]),
  stopConditions: z.array(z.string().min(1).max(300)).default([]),
  approvedBy: Id,
  approvedAt: Time,
});
export type MaintenancePolicy = z.infer<typeof MaintenancePolicy>;

/** Whether a measured value reaches a target. */
export function targetReached(target: MaintenancePolicy["targets"][number], value: number): boolean {
  return target.direction === "down" ? value <= target.goal : value >= target.goal;
}
