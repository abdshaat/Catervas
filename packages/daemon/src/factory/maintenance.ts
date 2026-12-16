/**
 * The maintenance policy of a delivered application (MVP epic, card kcard_39a2f74f2d). A person approves, in the
 * workspace's Settings, how Catervas may look after one application that a software factory run delivered: the one
 * test environment, the release that runs there, the health address and schedule, the journeys to test, the fixes and
 * enhancements it may make, the measurable targets, the budget, the release rights and when to stop. Each approved
 * change makes a new revision. An agent never approves a policy.
 *
 * Every later maintenance write asks checkMaintenanceWrite first, so that an unknown release, a change outside the
 * approved scope, a policy changed since the work was planned or missing release rights stop the write. Both hosts
 * call these with their own workspace store.
 */
import { z } from "zod";
import {
  MaintenancePolicy,
  PolicySchedule,
  RELEASE_RIGHTS,
  maintainedReleases,
  maintenanceWriteProblem,
  rolloutHold,
  sameRelease,
  FACTORY_SCHEMA_VERSION,
  type Deployment,
  type FactoryRun,
  type MaintenanceWrite,
  type ReleaseRights,
} from "@catervas/core";
import { CatervasError } from "../errors.js";
import type { HealthStatus } from "./health.js";

const Lines = (max: number) => z.array(z.string().trim().min(1).max(max)).max(30);

/** What a person sends to approve a policy. Left-out journeys, budget and release rights come from the run's own approval. */
export const PolicyBody = z.object({
  applicationId: z.string().min(1).max(100),
  environment: z.string().trim().min(1, "Name the environment Catervas may work on, such as test.").max(100),
  releaseId: z.string().trim().min(1, "Choose the release that runs there now.").max(200),
  healthUrl: z
    .string()
    .trim()
    .url("Give the health address as a full web address, such as https://test.example.com/health.")
    .refine((value) => /^https?:\/\//i.test(value), "The health address must start with http:// or https://."),
  schedule: PolicySchedule,
  journeys: Lines(500).optional(),
  allowedFixes: Lines(200).default([]),
  allowedEnhancements: Lines(200).default([]),
  targets: z
    .array(z.object({ id: z.string().trim().min(1).max(100), metric: z.string().trim().min(1).max(200), baseline: z.number().finite(), goal: z.number().finite(), direction: z.enum(["down", "up"]) }))
    .max(20)
    .default([]),
  budgetCents: z.number().int().nonnegative().nullable().optional(),
  releaseRights: z.enum(RELEASE_RIGHTS).optional(),
  stopConditions: Lines(300).default([]),
});
export type PolicyBody = z.infer<typeof PolicyBody>;

/** The parts of a workspace's store that maintenance policies use. Daemon and Cloud both give them. */
export interface PolicyStore {
  factoryRuns(groupId: string, applicationId?: string): FactoryRun[];
  saveMaintenancePolicy(groupId: string, policy: MaintenancePolicy): void;
  maintenancePolicy(groupId: string, applicationId: string): MaintenancePolicy | null;
  maintenancePolicies(groupId: string): { policy: MaintenancePolicy; lastCheckAt: number | null }[];
  getKanbanCard(id: string): { groupId: string; title: string } | undefined;
  /** The application's rollouts to its test environment (deployment.ts), where the host keeps them. */
  deployments?(groupId: string, applicationId: string, limit?: number): Deployment[];
}

/** An environment name that means production. This epic never grants production access (MVP spec, "Not in this epic"). */
const PRODUCTION = /\b(prod|production|live)\b/i;

/**
 * The releases Catervas knows for a delivered run: the revision its delivery proved, and each commit a passed
 * deployment check names. A policy may only name one of these.
 */
export function knownReleases(run: FactoryRun): string[] {
  const releases = new Set<string>();
  for (const operation of run.operations) {
    const delivered = operation.match(/^deliver:\d+:([0-9a-f]{7,40})$/);
    if (delivered) releases.add(delivered[1]!);
  }
  for (const each of run.evidence) if (each.kind === "deploy" && each.result === "passed") releases.add(each.commit);
  return [...releases];
}

/** The newest delivered run of an application in this workspace, or null when none was delivered. */
function deliveredRun(store: PolicyStore, groupId: string, applicationId: string): FactoryRun | null {
  return store.factoryRuns(groupId, applicationId).find((run) => run.state === "delivered") ?? null;
}

/** The release rights the run's own approval already gave, for a policy that does not name its own. */
function rightsFromApproval(run: FactoryRun): ReleaseRights {
  const operations = run.approval?.operations ?? [];
  if (operations.includes("deploy-test")) return "deploy-test";
  return operations.includes("open-pull-request") ? "pull-request" : "none";
}

/** The parts of a policy that a person approves, to tell a real change from the same policy sent again. */
const terms = (policy: MaintenancePolicy) => JSON.stringify({ ...policy, revision: 0, approvedBy: "", approvedAt: 0 });

/**
 * Approve the maintenance policy of one delivered application. `person` is the person who approves; an agent never
 * does. Sending the same policy again keeps its revision; any change makes the next one.
 */
export function approveMaintenancePolicy(store: PolicyStore, groupId: string, input: unknown, person: string | null, now: number = Date.now()): MaintenancePolicy {
  if (!person) throw new CatervasError(403, "Only a person approves a maintenance policy, never an agent.");
  const parsed = PolicyBody.safeParse(input);
  if (!parsed.success) throw new CatervasError(400, parsed.error.issues.map((issue) => issue.message).join(" "));
  const body = parsed.data;
  const card = store.getKanbanCard(body.applicationId);
  if (!card || card.groupId !== groupId) throw new CatervasError(404, "There is no such application in this workspace.");
  const run = deliveredRun(store, groupId, body.applicationId);
  if (!run || !run.approval) throw new CatervasError(409, `"${card.title}" has no delivered run yet. A policy maintains an application that a run delivered.`);
  if (PRODUCTION.test(body.environment)) {
    throw new CatervasError(400, `"${body.environment}" sounds like production. A maintenance policy can only name a test environment. Production stays with the person.`);
  }
  // A commit that a verified rollout put on the test environment (card kcard_37a2fcc3ec) is a release too.
  const releases = [...knownReleases(run)];
  for (const each of store.deployments?.(groupId, body.applicationId, 200) ?? []) if (each.state === "verified" && !releases.some((one) => sameRelease(one, each.commit))) releases.push(each.commit);
  if (!releases.some((each) => sameRelease(each, body.releaseId))) {
    const named = releases.length > 0 ? ` It knows ${releases.map((each) => each.slice(0, 12)).join(", ")}.` : "";
    throw new CatervasError(409, `Catervas knows no release ${body.releaseId} of "${card.title}".${named}`);
  }
  const releaseRights = body.releaseRights ?? rightsFromApproval(run);
  const fresh = MaintenancePolicy.parse({
    version: FACTORY_SCHEMA_VERSION,
    workspaceId: groupId,
    applicationId: body.applicationId,
    runId: run.id,
    revision: 1,
    environment: body.environment,
    releaseId: releases.find((each) => sameRelease(each, body.releaseId))!,
    healthUrl: body.healthUrl,
    schedule: body.schedule,
    journeys: body.journeys && body.journeys.length > 0 ? body.journeys : run.approval.tests,
    allowedFixes: body.allowedFixes,
    allowedEnhancements: body.allowedEnhancements,
    targets: body.targets,
    budgetCents: body.budgetCents === undefined ? run.approval.budgetCents : body.budgetCents,
    releaseRights,
    stopConditions: body.stopConditions,
    approvedBy: person,
    approvedAt: now,
  });
  if (new Set(fresh.targets.map((each) => each.id)).size !== fresh.targets.length) throw new CatervasError(400, "Two targets have the same name.");
  const previous = store.maintenancePolicy(groupId, body.applicationId);
  if (previous && terms(previous) === terms({ ...fresh, revision: previous.revision })) return previous;
  const policy = { ...fresh, revision: previous ? previous.revision + 1 : 1 };
  store.saveMaintenancePolicy(groupId, policy);
  return policy;
}

/**
 * Check one maintenance write against the approved policy, and give the policy when it is allowed. A run that is not
 * delivered, such as one that was cancelled after the policy was approved, also stops every write.
 */
export function checkMaintenanceWrite(store: Pick<PolicyStore, "maintenancePolicy" | "factoryRuns" | "deployments">, groupId: string, write: MaintenanceWrite): MaintenancePolicy {
  const policy = store.maintenancePolicy(groupId, write.applicationId);
  // A release that a verified rollout put on the test environment under this revision counts as the policy's own
  // (card kcard_37a2fcc3ec), so that maintenance goes on after a rollout without a new approval.
  const deployments = policy ? (store.deployments?.(groupId, write.applicationId, 200) ?? []) : [];
  const release = policy ? maintainedReleases(policy, deployments).find((each) => sameRelease(each, write.releaseId)) : undefined;
  const problem = maintenanceWriteProblem(policy && release ? { ...policy, releaseId: release } : policy, write);
  if (problem) throw new CatervasError(policy ? 409 : 403, problem);
  const run = store.factoryRuns(groupId, write.applicationId).find((each) => each.id === policy!.runId);
  if (!run || run.state !== "delivered") throw new CatervasError(409, "The run this policy maintains is no longer delivered, so maintenance may not write anything.");
  // A failed rollout holds every write until its recovery passes or a person resumes. The recovery itself is not a
  // write of this kind: start_recovery checks its own rules.
  const hold = rolloutHold(deployments);
  if (hold) {
    throw new CatervasError(409, `The rollout of ${hold.commit.slice(0, 12)} to ${hold.environment} failed (${hold.id}). Maintenance writes nothing until its recovery passes or a person resumes it in Settings.`);
  }
  return policy!;
}

/** One application a person can give a policy to: a delivered epic, with its known releases and its policy if any. */
export interface MaintainedApplication {
  applicationId: string;
  title: string;
  runId: string;
  releases: string[];
  /** What the run's approval gave, used when the policy leaves these out. */
  defaults: { journeys: string[]; budgetCents: number | null; releaseRights: ReleaseRights };
  policy: MaintenancePolicy | null;
  lastCheckAt: number | null;
  /** How its health checks stand (card kcard_1fe3900834), where the host adds it; null without a policy. */
  health?: HealthStatus | null;
}

/** The workspace's delivered applications and their policies, for the Settings section. */
export function maintenanceView(store: PolicyStore, groupId: string): MaintainedApplication[] {
  const policies = new Map(store.maintenancePolicies(groupId).map((each) => [each.policy.applicationId, each]));
  const seen = new Set<string>();
  const result: MaintainedApplication[] = [];
  for (const run of store.factoryRuns(groupId)) {
    if (run.state !== "delivered" || seen.has(run.applicationId) || !run.approval) continue;
    seen.add(run.applicationId);
    const kept = policies.get(run.applicationId);
    result.push({
      applicationId: run.applicationId,
      title: store.getKanbanCard(run.applicationId)?.title ?? run.applicationId,
      runId: run.id,
      releases: [...knownReleases(run), ...(store.deployments?.(groupId, run.applicationId, 200) ?? []).filter((each) => each.state === "verified").map((each) => each.commit)].filter((each, index, all) => all.findIndex((one) => sameRelease(one, each)) === index),
      defaults: { journeys: run.approval.tests, budgetCents: run.approval.budgetCents, releaseRights: rightsFromApproval(run) },
      policy: kept?.policy ?? null,
      lastCheckAt: kept?.lastCheckAt ?? null,
    });
  }
  return result;
}
