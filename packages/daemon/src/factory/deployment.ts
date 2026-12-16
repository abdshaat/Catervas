/**
 * Rolling a delivered repair or improvement out to the test environment, verified by Catervas (MVP epic, card
 * kcard_37a2fcc3ec). A delivered change is a tested pull request. When the maintenance policy gives the right to
 * deploy to the test environment, the change's agent calls start_deployment; Catervas asks the policy again, checks
 * that the pull request is still open or merged with no failed check and that the commit holds the release that runs
 * now, and records the rollout. The agent rolls that exact commit out with the project's own deploy step, then calls
 * verify_deployment, and Catervas checks the test environment itself: the health address must name that commit, and
 * every journey on the site must answer. Catervas never takes an agent's word for it.
 *
 * Without the right to deploy, start_deployment refuses and the tested pull request stays the result, so nothing
 * ever reads as live. A rollout that fails opens an incident and holds every maintenance write of the application,
 * through checkMaintenanceWrite, except one recovery: start_recovery rolls the release that ran before back out, but
 * only when that release passed a check before, the policy still gives the right to deploy and no person stopped the
 * maintenance. A verified recovery closes the incident and lifts the hold; a person's Resume lifts it too.
 *
 * Catervas runs no deploy command itself and never touches production: the policy names a test environment only.
 * Both hosts use these with their own store, GitHub sign-in and fetch.
 */
import { randomBytes } from "node:crypto";
import {
  CHECK_SYMPTOM,
  currentRelease,
  FACTORY_SCHEMA_VERSION,
  httpJourney,
  judgeRollout,
  releaseFromHealth,
  rolloutGoing,
  rolloutHold,
  ROLLOUT_SYMPTOM,
  ROLLOUT_WAIT_MS,
  sameRelease,
  type Deployment,
  type FactoryRun,
  type HealthObservation,
  type Improvement,
  type Incident,
  type MaintenancePolicy,
  type Repair,
  type RolloutCheck,
  type RolloutSight,
} from "@catervas/core";
import { CatervasError } from "../errors.js";
import type { McpTool } from "../mcp-server.js";
import { ask, HEALTH_LIMITS, type Fetch } from "./ask.js";
import { pullRequestFacts, type GitHubGet } from "./deliver.js";
import { checkMaintenanceWrite } from "./maintenance.js";
import { maintainedRun } from "./repair.js";
import type { HealthState } from "../store-workspace.js";

/** The parts of a workspace's store that rollouts use. Daemon and Cloud both give them. */
export interface DeploymentStore {
  factoryRuns(groupId: string, applicationId?: string): FactoryRun[];
  maintenancePolicy(groupId: string, applicationId: string): MaintenancePolicy | null;
  healthState(groupId: string, applicationId: string): HealthState | null;
  saveHealthState(groupId: string, applicationId: string, change: Partial<Omit<HealthState, "groupId" | "applicationId">>): void;
  setLastFactoryCheck(groupId: string, applicationId: string, at: number): void;
  repair(groupId: string, repairId: string): Repair | null;
  improvement(groupId: string, improvementId: string): Improvement | null;
  observations(groupId: string, applicationId: string, limit?: number, only?: "checks" | "gaps"): HealthObservation[];
  addObservation(groupId: string, observation: HealthObservation): void;
  noteIncident(groupId: string, failure: { id: string; applicationId: string; release: string; symptom: string; at: number; summary: string }): { incident: Incident; opened: boolean };
  recoverIncidents(groupId: string, applicationId: string, at: number, recovers?: (symptom: string) => boolean): number;
  addDeployment(groupId: string, deployment: Deployment): { deployment: Deployment; added: boolean };
  deployment(groupId: string, deploymentId: string): Deployment | null;
  deployments(groupId: string, applicationId: string, limit?: number): Deployment[];
  changeDeployment(groupId: string, deploymentId: string, change: (deployment: Deployment) => Deployment): Deployment;
  getKanbanCard(id: string): { groupId: string; title: string } | undefined;
}

const DEPLOYMENT_ID = { type: "string", description: "The rollout's id, from start_deployment or start_recovery." };

export const DEPLOYMENT_TOOLS: readonly McpTool[] = [
  {
    name: "start_deployment",
    description:
      "Roll a delivered repair or improvement out to the test environment of its maintenance policy. Give the repair's or improvement's id; only its own agent may. Catervas asks the policy again (the right to deploy to the test environment, the fix or enhancement, the release), checks that its pull request is not closed and no GitHub check failed, and that its commit holds the release that runs now. Without the right to deploy it refuses: the tested pull request stays the result, and nothing is live. The answer names the exact commit and environment. Then roll that commit out with the project's own deploy step, never anything else and never production, and call verify_deployment. Starting the same change again gives the same rollout.",
    inputSchema: {
      type: "object",
      properties: { change: { type: "string", description: "The id of a delivered repair (rep_…) or improvement." } },
      required: ["change"],
    },
  },
  {
    name: "verify_deployment",
    description:
      "Ask Catervas to verify a rollout once you rolled the commit out. Catervas itself asks the policy's health address, which must name the exact commit as its release with a 2xx status, then tries every journey of the policy that is a web address on the same site; each must answer with a 2xx status. While the release before still answers, or no answer or no release comes yet, within 15 minutes, it says to wait and try again. The new commit with a fault, a third release or the end of the wait fails the rollout: Catervas opens an incident and holds every maintenance write of the application until a recovery passes or a person resumes. A verified rollout closes the repaired incident and writes a report page.",
    inputSchema: { type: "object", properties: { deployment: DEPLOYMENT_ID }, required: ["deployment"] },
  },
  {
    name: "start_recovery",
    description:
      "After a failed rollout, roll the release that ran before back out to the test environment. This is the only write while the rollout's failure holds maintenance. Give the failed rollout's id. Catervas allows it only when that release passed a check before, the policy still gives the right to deploy to the test environment and no person stopped the maintenance. Roll the named commit out with the project's own deploy step, then call verify_deployment with the recovery's id. A verified recovery closes the incident and lifts the hold. If it fails, stop and tell the person.",
    inputSchema: { type: "object", properties: { deployment: { type: "string", description: "The failed rollout's id." } }, required: ["deployment"] },
  },
];

export const DEPLOYMENT_TOOL_NAMES: ReadonlySet<string> = new Set(DEPLOYMENT_TOOLS.map((tool) => tool.name));

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");
const short = (commit: string) => commit.slice(0, 12);

export interface DeploymentCaller {
  groupId: string;
  agentId: string;
}

export interface DeploymentOptions {
  now?: () => number;
  /** How Catervas asks the test environment's addresses. */
  fetch?: Fetch;
  /** What an agent has spent so far, in US dollars, where the host measures it. */
  spent?: (groupId: string, agentId: string) => number | null;
  /** The GitHub sign-in the pull request and commits are checked with, or null when there is none. */
  github?: (caller: DeploymentCaller, run: FactoryRun) => GitHubGet | null;
  /** Make or replace the report page of that name, and give its id. */
  writeReport?: (caller: DeploymentCaller, name: string, markdown: string) => string;
}

/** The delivered change a rollout rolls out: a repair's fix commit or an improvement's improved commit. */
interface Change {
  kind: "repair" | "improvement";
  id: string;
  agentId: string | null;
  applicationId: string;
  state: string;
  release: string;
  policyRevision: number;
  scope: string | null;
  commit: string | null;
  pullRequest: number | null;
  symptom: string | null;
  spentAtStartUsd: number | null;
}

function changeOf(store: DeploymentStore, groupId: string, id: string): Change | null {
  const repair = store.repair(groupId, id);
  if (repair) return { kind: "repair", id, agentId: repair.agentId, applicationId: repair.applicationId, state: repair.state, release: repair.release, policyRevision: repair.policyRevision, scope: repair.scope, commit: repair.fixCommit, pullRequest: repair.pullRequest, symptom: repair.symptom, spentAtStartUsd: repair.spentAtStartUsd };
  const improvement = store.improvement(groupId, id);
  if (improvement) return { kind: "improvement", id, agentId: improvement.agentId, applicationId: improvement.applicationId, state: improvement.state, release: improvement.release, policyRevision: improvement.policyRevision, scope: improvement.scope, commit: improvement.commit, pullRequest: improvement.pullRequest, symptom: null, spentAtStartUsd: improvement.spentAtStartUsd };
  return null;
}

/** The journeys of a policy that Catervas can try itself: web addresses on the health address's site. */
export function siteJourneys(policy: MaintenancePolicy): { line: string; method: "GET" | "HEAD"; url: string }[] {
  return policy.journeys
    .map((line) => ({ line: line.trim(), http: httpJourney(line, policy.healthUrl) }))
    .filter((each) => each.http !== null)
    .slice(0, HEALTH_LIMITS.journeys)
    .map((each) => ({ line: each.line, method: each.http!.method, url: each.http!.url }));
}

/**
 * Whether a release passed a check before, so that rolling it back out is a tested recovery: a passed health check
 * that saw it, or a verified rollout of it, or a passed deployment check of the run that built the application.
 */
export function testedRelease(store: DeploymentStore, groupId: string, policy: MaintenancePolicy, release: string): boolean {
  if (store.observations(groupId, policy.applicationId, 500, "checks").some((each) => each.outcome === "passed" && each.release !== null && sameRelease(each.release, release))) return true;
  if (store.deployments(groupId, policy.applicationId, 200).some((each) => each.state === "verified" && sameRelease(each.commit, release))) return true;
  const run = store.factoryRuns(groupId, policy.applicationId).find((each) => each.id === policy.runId);
  return run?.evidence.some((each) => each.kind === "deploy" && each.result === "passed" && sameRelease(each.commit, release)) ?? false;
}

const newId = (prefix: string, now: number) => `${prefix}_${now.toString(36)}${randomBytes(4).toString("hex")}`;

/**
 * End a rollout as failed: keep what the verification saw, open the incident of a failed rollout (a symptom Catervas
 * itself closes), and so hold the application's maintenance until a recovery passes or a person resumes.
 */
export function failRollout(store: DeploymentStore, groupId: string, deployment: Deployment, reasons: string[], checks: RolloutCheck[], seen: string | null, now: number): Deployment {
  const outcome = `${deployment.purpose === "recovery" ? "The recovery" : "The rollout"} of ${short(deployment.commit)} to ${deployment.environment} failed. ${reasons.join(" ")}`.slice(0, 2000);
  const failed = store.changeDeployment(groupId, deployment.id, (current) =>
    current.state !== "deploying" ? current : { ...current, state: "failed", endedAt: now, seen, checks: [...current.checks, ...checks].slice(-60), outcome, updatedAt: now },
  );
  if (failed.state !== "failed" || failed.endedAt !== now) return failed;
  const policy = store.maintenancePolicy(groupId, deployment.applicationId);
  if (policy) {
    store.addObservation(groupId, {
      id: newId("obs", now),
      workspaceId: groupId,
      applicationId: deployment.applicationId,
      policyRevision: policy.revision,
      slotAt: now,
      at: now,
      outcome: "failed",
      release: seen,
      symptoms: [ROLLOUT_SYMPTOM],
      summary: outcome,
      missed: null,
    });
  }
  if (seen !== null) store.saveHealthState(groupId, deployment.applicationId, { lastRelease: seen });
  store.noteIncident(groupId, { id: newId("inc", now), applicationId: deployment.applicationId, release: deployment.commit, symptom: ROLLOUT_SYMPTOM, at: now, summary: outcome });
  return failed;
}

/**
 * Fail every rollout of an application that waited for its verification longer than ROLLOUT_WAIT_MS, as the scheduled
 * health check does, so that a rollout nobody verified never stays open. Says how many failed.
 */
export function expireRollouts(store: DeploymentStore, groupId: string, applicationId: string, now: number): number {
  let count = 0;
  for (const each of store.deployments(groupId, applicationId, 50)) {
    if (each.state !== "deploying" || now - each.startedAt < ROLLOUT_WAIT_MS) continue;
    failRollout(store, groupId, each, [`Nobody verified it within ${ROLLOUT_WAIT_MS / 60_000} minutes of its start.`], [], null, now);
    count += 1;
  }
  return count;
}

/** Whether the agent's spending since the change began reached the policy's budget. Null when it cannot be measured. */
function budgetUsed(policy: MaintenancePolicy, change: Change, spent: number | null): boolean | null {
  if (policy.budgetCents === null || change.spentAtStartUsd === null || spent === null) return null;
  return Math.round((spent - change.spentAtStartUsd) * 100) >= policy.budgetCents;
}

export class DeploymentTools {
  private readonly now: () => number;

  constructor(
    private readonly store: DeploymentStore,
    private readonly options: DeploymentOptions = {},
  ) {
    this.now = options.now ?? Date.now;
  }

  call(caller: DeploymentCaller, name: string, args: Record<string, unknown>): unknown {
    if (name === "start_deployment") return this.start(caller, args);
    if (name === "verify_deployment") return this.verify(caller, args);
    if (name === "start_recovery") return this.recover(caller, args);
    throw new CatervasError(404, `There is no tool ${name}.`);
  }

  /** How a rollout stands, for the agent: what to do next. */
  private view(deployment: Deployment): Record<string, unknown> {
    const policy = this.store.maintenancePolicy(deployment.workspaceId, deployment.applicationId);
    const next =
      deployment.state === "deploying" ? `Roll commit ${deployment.commit} out to ${deployment.environment} with the project's own deploy step, then call verify_deployment. Verify within ${ROLLOUT_WAIT_MS / 60_000} minutes of the start.`
      : deployment.state === "verified" ? "Verified. Tell the person on the card."
      : deployment.purpose === "release" && deployment.recoveredBy === null && deployment.clearedBy === null ? `Maintenance is held. The only write allowed is start_recovery with this rollout's id, which rolls ${short(deployment.previous)} back out.`
      : "Tell the person on the card.";
    return {
      deployment: deployment.id,
      purpose: deployment.purpose,
      state: deployment.state,
      commit: deployment.commit,
      releaseBefore: deployment.previous,
      environment: deployment.environment,
      healthUrl: policy?.healthUrl ?? null,
      ...(deployment.source && { change: deployment.source }),
      ...(deployment.recovers && { recovers: deployment.recovers }),
      seen: deployment.seen,
      outcome: deployment.outcome,
      report: deployment.report,
      next,
    };
  }

  private own(caller: DeploymentCaller, id: string): Deployment {
    const deployment = this.store.deployment(caller.groupId, id);
    if (!deployment) throw new CatervasError(404, "There is no such rollout in this workspace.");
    if (deployment.agentId !== caller.agentId) throw new CatervasError(403, "This rollout is the work of another agent.");
    return deployment;
  }

  private stopped(groupId: string, applicationId: string): boolean {
    return this.store.healthState(groupId, applicationId)?.stoppedAt != null;
  }

  async start(caller: DeploymentCaller, args: Record<string, unknown>): Promise<unknown> {
    const { groupId } = caller;
    const change = changeOf(this.store, groupId, text(args.change));
    if (!change) throw new CatervasError(404, "There is no such repair or improvement in this workspace.");
    if (change.agentId !== caller.agentId) throw new CatervasError(403, "This change is the work of another agent.");
    // The same change again, such as after a restart, gives the same rollout and how it stands.
    const kept = this.store.deployments(groupId, change.applicationId, 200).find((each) => each.source?.id === change.id);
    if (kept) return { message: "This change already has its rollout.", ...this.view(kept) };
    if (change.state !== "delivered" || !change.commit || !change.pullRequest || !change.scope) {
      throw new CatervasError(409, `The ${change.kind} is ${change.state}. Only a delivered ${change.kind}, a tested pull request, may roll out.`);
    }
    const policy = this.store.maintenancePolicy(groupId, change.applicationId);
    const run = policy ? maintainedRun(this.store, groupId, policy) : null;
    if (!policy || !run) throw new CatervasError(409, "The application has no approved policy over a delivered run any more, so nothing rolls out.");
    // Denied rights leave the tested pull request as the result: nothing is deployed, and nothing reads as live.
    if (policy.releaseRights !== "deploy-test") {
      throw new CatervasError(
        409,
        `The policy gives ${policy.releaseRights === "none" ? "no release rights" : "the right to a tested pull request only"}, not to deploy. Nothing was deployed. The result is tested pull request ${change.pullRequest}, which is not live: tell the person on the card.`,
      );
    }
    if (this.stopped(groupId, change.applicationId)) throw new CatervasError(409, "A person stopped the maintenance of this application, so nothing rolls out until they resume it.");
    // The policy is asked again, with the revision and release the change was planned under; a failed rollout holds it.
    checkMaintenanceWrite(this.store, groupId, {
      applicationId: change.applicationId,
      environment: policy.environment,
      releaseId: change.release,
      policyRevision: change.policyRevision,
      change: { kind: change.kind === "repair" ? "fix" : "enhancement", scope: change.scope },
      operation: "deploy-test",
    });
    const deployments = this.store.deployments(groupId, change.applicationId, 200);
    const going = rolloutGoing(deployments);
    if (going) throw new CatervasError(409, `Rollout ${going.id} of ${short(going.commit)} is going. One rollout at a time: verify it first.`);
    if (siteJourneys(policy).length === 0) {
      throw new CatervasError(409, "The policy has no journey that is a web address on the health address's site, so Catervas cannot verify a rollout. Nothing was deployed. Ask the person to add one, such as GET /expenses.");
    }
    if (budgetUsed(policy, change, this.options.spent?.(groupId, caller.agentId) ?? null) === true) throw new CatervasError(409, "The policy's budget was used, so nothing rolls out. Tell the person.");
    const get = this.options.github?.(caller, run) ?? null;
    if (!get) throw new CatervasError(409, "The workspace has no GitHub sign-in, so Catervas cannot check the pull request and the commit.");
    const repository = run.approval!.repository;
    const facts = await pullRequestFacts(get, repository, change.pullRequest);
    if (!facts) throw new CatervasError(409, `GitHub does not show pull request ${change.pullRequest} of ${repository} to the workspace's sign-in.`);
    if (facts.state === "closed") throw new CatervasError(409, `Pull request ${change.pullRequest} was closed without a merge, so its change does not roll out.`);
    if (facts.checks === "failed") throw new CatervasError(409, `A check of pull request ${change.pullRequest} failed since it was delivered, so its change does not roll out.`);
    // The commit must hold the release that runs now, so that a rollout never takes away an earlier verified change.
    const before = currentRelease(policy, deployments);
    if (!sameRelease(before, change.commit)) {
      const compare = await get(`/repos/${repository}/compare/${before}...${change.commit}`);
      const status = compare.status === 200 ? String(compare.body?.status ?? "") : "";
      if (status !== "ahead" && status !== "identical") {
        throw new CatervasError(
          409,
          compare.status === 200
            ? `Commit ${short(change.commit)} does not hold ${short(before)}, the release that runs now, so rolling it out would take changes away. Nothing was deployed. Tell the person.`
            : `GitHub cannot compare ${short(before)} with ${short(change.commit)}, so Catervas cannot tell whether the commit holds the release that runs now.`,
        );
      }
    }
    const now = this.now();
    const { deployment, added } = this.store.addDeployment(groupId, {
      version: FACTORY_SCHEMA_VERSION,
      id: newId("dep", now),
      workspaceId: groupId,
      applicationId: change.applicationId,
      policyRevision: policy.revision,
      environment: policy.environment,
      purpose: "release",
      source: { kind: change.kind, id: change.id, pullRequest: change.pullRequest },
      recovers: null,
      commit: change.commit,
      previous: before,
      agentId: caller.agentId,
      state: "deploying",
      startedAt: now,
      endedAt: null,
      seen: null,
      checks: [],
      outcome: null,
      report: null,
      recoveredBy: null,
      clearedBy: null,
      updatedAt: now,
    });
    return { message: added ? `Rollout allowed. Roll commit ${deployment.commit} out to ${deployment.environment} now.` : "This change already has its rollout.", ...this.view(deployment) };
  }

  async recover(caller: DeploymentCaller, args: Record<string, unknown>): Promise<unknown> {
    const { groupId } = caller;
    const failed = this.own(caller, text(args.deployment));
    if (failed.purpose !== "release" || failed.state !== "failed") throw new CatervasError(409, "Only a failed rollout of a change has a recovery.");
    const kept = this.store.deployments(groupId, failed.applicationId, 200).find((each) => each.recovers === failed.id);
    if (kept) return { message: "This rollout already has its recovery.", ...this.view(kept) };
    if (failed.recoveredBy !== null || failed.clearedBy !== null) throw new CatervasError(409, "This failed rollout no longer holds maintenance, so it needs no recovery.");
    if (this.stopped(groupId, failed.applicationId)) throw new CatervasError(409, "A person stopped the maintenance of this application, so not even a recovery rolls out until they resume it.");
    const policy = this.store.maintenancePolicy(groupId, failed.applicationId);
    const run = policy ? maintainedRun(this.store, groupId, policy) : null;
    if (!policy || !run) throw new CatervasError(409, "The application has no approved policy over a delivered run any more, so nothing rolls out. Tell the person.");
    if (policy.releaseRights !== "deploy-test") throw new CatervasError(409, "The policy no longer gives the right to deploy to the test environment, so the recovery needs the person.");
    if (policy.environment !== failed.environment) throw new CatervasError(409, `The policy now names ${policy.environment}, not ${failed.environment}, so the recovery needs the person.`);
    if (!/^[0-9a-f]{7,40}$/i.test(failed.previous)) throw new CatervasError(409, `The release before the rollout, ${failed.previous}, is not a commit, so Catervas cannot name what to roll back out. Tell the person.`);
    if (!testedRelease(this.store, groupId, policy, failed.previous)) {
      throw new CatervasError(409, `No check ever passed on ${short(failed.previous)}, the release before the rollout, so rolling it back out is not a tested recovery. Tell the person.`);
    }
    const going = rolloutGoing(this.store.deployments(groupId, failed.applicationId, 200));
    if (going) throw new CatervasError(409, `Rollout ${going.id} is going. Verify it first.`);
    const now = this.now();
    const { deployment, added } = this.store.addDeployment(groupId, {
      version: FACTORY_SCHEMA_VERSION,
      id: newId("dep", now),
      workspaceId: groupId,
      applicationId: failed.applicationId,
      policyRevision: policy.revision,
      environment: policy.environment,
      purpose: "recovery",
      source: null,
      recovers: failed.id,
      commit: failed.previous.toLowerCase(),
      previous: failed.commit,
      agentId: caller.agentId,
      state: "deploying",
      startedAt: now,
      endedAt: null,
      seen: null,
      checks: [],
      outcome: null,
      report: null,
      recoveredBy: null,
      clearedBy: null,
      updatedAt: now,
    });
    return { message: added ? `Recovery allowed. Roll commit ${deployment.commit} back out to ${deployment.environment} now.` : "This rollout already has its recovery.", ...this.view(deployment) };
  }

  /** Ask the test environment what it runs, and try every journey on the site once the new commit answers. */
  private async look(policy: MaintenancePolicy, deployment: Deployment): Promise<RolloutSight> {
    const fetcher = this.options.fetch ?? (globalThis.fetch as unknown as Fetch);
    const health = await ask(fetcher, policy.healthUrl, "GET");
    if ("error" in health) return { health: { error: health.error }, journeys: [] };
    const release = releaseFromHealth(health.body, health.header);
    const journeys: RolloutSight["journeys"] = [];
    if (release !== null && sameRelease(release, deployment.commit)) {
      for (const journey of siteJourneys(policy)) {
        const answer = await ask(fetcher, journey.url, journey.method);
        journeys.push("error" in answer ? { line: journey.line, status: null, error: answer.error } : { line: journey.line, status: answer.status, error: null });
      }
    }
    return { health: { status: health.status, release }, journeys };
  }

  async verify(caller: DeploymentCaller, args: Record<string, unknown>): Promise<unknown> {
    const { groupId } = caller;
    const deployment = this.own(caller, text(args.deployment));
    if (deployment.state !== "deploying") return { message: `The ${deployment.purpose === "recovery" ? "recovery" : "rollout"} ended already as ${deployment.state}.`, ...this.view(deployment) };
    const policy = this.store.maintenancePolicy(groupId, deployment.applicationId);
    if (!policy) throw new CatervasError(409, "The application has no approved policy any more, so Catervas has no health address to verify with. Tell the person.");
    const sight = await this.look(policy, deployment);
    const now = this.now();
    const judged = judgeRollout(deployment, sight, now);
    const seen = "error" in sight.health ? null : sight.health.release;
    const title = this.store.getKanbanCard(deployment.applicationId)?.title ?? deployment.applicationId;
    if (judged.verdict === "waiting") {
      this.store.changeDeployment(groupId, deployment.id, (current) => (current.state !== "deploying" ? current : { ...current, seen, updatedAt: now }));
      const left = Math.max(1, Math.ceil((deployment.startedAt + ROLLOUT_WAIT_MS - now) / 60_000));
      return { message: `Not yet: ${judged.reasons.join(" ")} Try verify_deployment again within ${left} minute${left === 1 ? "" : "s"}.`, ...this.view(this.store.deployment(groupId, deployment.id)!) };
    }
    if (judged.verdict === "failed") {
      let ended = failRollout(this.store, groupId, deployment, judged.reasons, judged.checks, seen, now);
      const report = this.options.writeReport?.(caller, `Deployment report: ${title} (${ended.id})`, deploymentReport(ended, title, policy)) ?? null;
      if (report) ended = this.store.changeDeployment(groupId, ended.id, (current) => ({ ...current, report }));
      const after =
        ended.purpose === "release"
          ? `Maintenance of this application is now held. The only write allowed is start_recovery with rollout ${ended.id}, which rolls ${short(ended.previous)} back out.`
          : "The recovery failed too. Stop, change nothing, and tell the person on the card.";
      return { message: `${ended.outcome} ${after}`, ...this.view(ended) };
    }
    // Verified: the exact commit runs, and every journey on the site answered after the rollout began.
    let verified = this.store.changeDeployment(groupId, deployment.id, (current) =>
      current.state !== "deploying" ? current : { ...current, state: "verified", endedAt: now, seen, checks: [...current.checks, ...judged.checks].slice(-60), outcome: `${current.purpose === "recovery" ? "Recovered to" : "Rolled out"} ${short(current.commit)} on ${current.environment}, verified by Catervas.`, updatedAt: now },
    );
    if (verified.state === "verified" && verified.endedAt === now) {
      const summary = `${verified.outcome} The health address names ${short(verified.commit)}, and ${judged.checks.length - 1 === 1 ? "the 1 journey" : `all ${judged.checks.length - 1} journeys`} on the site answered.`;
      this.store.addObservation(groupId, { id: newId("obs", now), workspaceId: groupId, applicationId: verified.applicationId, policyRevision: policy.revision, slotAt: now, at: now, outcome: "passed", release: seen, symptoms: [], summary, missed: null });
      this.store.saveHealthState(groupId, verified.applicationId, { lastSuccessAt: now, ...(seen !== null && { lastRelease: seen }) });
      this.store.setLastFactoryCheck(groupId, verified.applicationId, now);
      // The checks a verified rollout ran pass the scheduled check's own symptoms, the repaired fault, and after a
      // recovery the failed rollout's incident.
      const repaired = verified.source?.kind === "repair" ? this.store.repair(groupId, verified.source.id)?.symptom : undefined;
      this.store.recoverIncidents(groupId, verified.applicationId, now, (symptom) => CHECK_SYMPTOM.test(symptom) || symptom === repaired || (verified.purpose === "recovery" && symptom === ROLLOUT_SYMPTOM));
      if (verified.recovers) this.store.changeDeployment(groupId, verified.recovers, (current) => (current.recoveredBy ? current : { ...current, recoveredBy: verified.id, updatedAt: now }));
      const report = this.options.writeReport?.(caller, `Deployment report: ${title} (${verified.id})`, deploymentReport(verified, title, policy)) ?? null;
      if (report) verified = this.store.changeDeployment(groupId, verified.id, (current) => ({ ...current, report }));
    }
    return { message: `${verified.outcome} Tell the person on the card.`, ...this.view(verified) };
  }
}

/** The report of a rollout, for the person: what rolled out, what Catervas checked, and what happens next. */
export function deploymentReport(deployment: Deployment, title: string, policy: MaintenancePolicy): string {
  const what = deployment.source ? `the ${deployment.source.kind} from tested pull request ${deployment.source.pullRequest}` : `the release before the failed rollout ${deployment.recovers}`;
  const plainWords = policy.journeys.length - siteJourneys(policy).length;
  const lines = [
    `This is the ${deployment.purpose === "recovery" ? "recovery" : "rollout"} of commit ${deployment.commit} of "${title}" to ${deployment.environment}: ${what}. The release before was ${deployment.previous}.`,
    "",
    "## Result",
    "",
    deployment.outcome ?? deployment.state,
    "",
    "## What Catervas checked itself",
    "",
    ...deployment.checks.map((each) => `- ${new Date(each.at).toISOString()}: ${each.what} ${each.result}. ${each.summary}`),
    ...(plainWords > 0 ? ["", `${plainWords === 1 ? "1 journey of the policy is" : `${plainWords} journeys of the policy are`} in plain words, so Catervas could not try ${plainWords === 1 ? "it" : "them"} on the test environment. The change passed ${plainWords === 1 ? "it" : "them"} at its commit before it was delivered.`] : []),
    "",
    "## What happens next",
    "",
    deployment.state === "verified"
      ? "The scheduled health checks now expect this release. Production is not touched: only a person releases there."
      : deployment.purpose === "release"
        ? `Maintenance of this application is held. The only write allowed is the recovery, which rolls ${deployment.previous} back out. A person can also resume the maintenance in Settings.`
        : "Maintenance stays held. A person must look at the test environment and resume the maintenance in Settings.",
  ];
  return lines.join("\n");
}

/**
 * A person resumed the maintenance: every failed rollout that held it holds it no longer, and the incidents of failed
 * rollouts close, since the person took them over. Says how many holds ended.
 */
export function clearRolloutHolds(store: Pick<DeploymentStore, "deployments" | "changeDeployment" | "recoverIncidents">, groupId: string, applicationId: string, person: string, now: number): number {
  let count = 0;
  for (let hold = rolloutHold(store.deployments(groupId, applicationId, 200)); hold; hold = rolloutHold(store.deployments(groupId, applicationId, 200))) {
    store.changeDeployment(groupId, hold.id, (current) => ({ ...current, clearedBy: person, updatedAt: now }));
    count += 1;
    if (count > 200) break;
  }
  if (count > 0) store.recoverIncidents(groupId, applicationId, now, (symptom) => symptom === ROLLOUT_SYMPTOM);
  return count;
}
