/**
 * The health checks of a maintained application (MVP epic, card kcard_1fe3900834). Each approved maintenance policy
 * gets one job of its workspace, which wakes on the policy's schedule and runs one Check health step. Catervas runs
 * that step by itself, with no model: it asks the health address, reads the release the application says it runs,
 * and tries the journeys that are plain web addresses on the same site. Every check is kept as an observation.
 *
 * The jobs' scheduler runs only the newest wake-up that was missed while Catervas was off, so a check counts the
 * scheduled wake-ups between it and the check before it, and keeps them as a gap. Failed checks with the same
 * symptom on the same release join one incident. A person's Stop switches the job off, and the check itself refuses
 * to run while stopped, so that switching the job on again, or a run that was waiting, checks nothing.
 *
 * Both hosts use these with their own store: the daemon's JobRunner and the Cloud workspace's are the same class.
 */
import { randomBytes } from "node:crypto";
import {
  buildWorkflow,
  CHECK_SYMPTOM,
  currentRelease,
  rolloutGoing,
  rolloutHold,
  type Deployment,
  httpJourney,
  missedWakeups,
  releaseFromHealth,
  sameRelease,
  baselineOf,
  statusSymptom,
  wakeupOf,
  type HealthObservation,
  type Incident,
  type JobInput,
  type MaintenancePolicy,
  type PolicySchedule,
  type Improvement,
  type Repair,
} from "@catervas/core";
import { CatervasError } from "../errors.js";
import { ask, HEALTH_LIMITS, type Fetch } from "./ask.js";
import { clearRolloutHolds, expireRollouts } from "./deployment.js";
import { maintenanceView, type MaintainedApplication } from "./maintenance.js";

export { HEALTH_LIMITS } from "./ask.js";
import type { Store } from "../store.js";
import type { HealthState } from "../store-workspace.js";

export { CHECK_SYMPTOM } from "@catervas/core";

/** The name a check gives a release when the application named none. */
export const UNKNOWN_RELEASE = "unknown";


/** What one run of a Check health step did. */
export type HealthCheckResult =
  | { ran: false; reason: string }
  | { ran: true; observation: HealthObservation; gap: HealthObservation | null; incidents: { incident: Incident; opened: boolean }[]; recovered: number };

const newId = (prefix: string, now: number): string => `${prefix}_${now.toString(36)}${randomBytes(5).toString("hex")}`;

/** Why the checks of an application cannot run now, or null when they can. */
function refusal(store: Store, state: HealthState, policy: MaintenancePolicy | null): string | null {
  if (!policy) return "This application has no approved maintenance policy any more, so nothing was checked.";
  if (state.stoppedAt !== null) return "A person stopped the health checks of this application, so nothing was checked.";
  const run = store.factoryRuns(state.groupId, state.applicationId).find((each) => each.id === policy.runId);
  if (!run || run.state !== "delivered") return "The run this policy maintains is no longer delivered, so nothing was checked.";
  return null;
}

const ok = (status: number) => status >= 200 && status < 300;

/** The words for a number of checks. */
const checks = (count: number) => (count === 1 ? "1 scheduled check" : `${count} scheduled checks`);

/**
 * Run the health check of the application whose checks a job runs. `dueAt` is the scheduled wake-up the job's run
 * belongs to, or null for a run started by hand. Refused, with nothing kept, while the checks are stopped.
 */
export async function runHealthCheck(store: Store, jobId: string, options: { fetch: Fetch; now: () => number; dueAt: number | null; signal?: AbortSignal }): Promise<HealthCheckResult> {
  const state = store.healthOfJob(jobId);
  if (!state) return { ran: false, reason: "This job checks no application any more, so nothing was checked." };
  const policy = store.maintenancePolicy(state.groupId, state.applicationId);
  const refused = refusal(store, state, policy);
  if (refused || !policy) return { ran: false, reason: refused ?? "" };
  const { groupId, applicationId } = state;
  const started = options.now();
  const slotAt = wakeupOf(policy.schedule, options.dueAt ?? started);

  // The gap since the check before: the scheduled wake-ups that never ran. A run by hand in the same wake-up adds none.
  let gap: HealthObservation | null = null;
  const missed = state.lastSlotAt !== null && slotAt > state.lastSlotAt ? missedWakeups(policy.schedule, state.lastSlotAt, slotAt) : null;
  if (missed) {
    gap = {
      id: newId("obs", started),
      workspaceId: groupId,
      applicationId,
      policyRevision: policy.revision,
      slotAt: missed.to,
      at: started,
      outcome: "missed",
      release: null,
      symptoms: [],
      summary: `${checks(missed.count)} did not run${missed.count >= 10_000 ? " at least" : ""}, because Catervas was not running or the job was off at the time.`,
      missed,
    };
    store.addObservation(groupId, gap);
  }

  // The release the record says runs: the policy's, or the newest verified rollout's under its revision (card
  // kcard_37a2fcc3ec). A rollout that is going may answer with its own commit without being a fault of the check.
  const deployments = store.deployments(groupId, applicationId, 200);
  const expected = currentRelease(policy, deployments);
  const going = rolloutGoing(deployments);
  const symptoms: string[] = [];
  const lines: string[] = [];
  const health = await ask(options.fetch, policy.healthUrl, "GET", options.signal);
  let release: string | null = null;
  if ("error" in health) {
    symptoms.push("unreachable");
    lines.push(`The health address gave no answer: ${health.error}.`);
  } else {
    release = releaseFromHealth(health.body, health.header);
    lines.push(`The health address answered with status ${health.status}.`);
    if (!ok(health.status)) symptoms.push(statusSymptom("health", health.status));
    if (release === null) lines.push("Its answer named no release.");
    else if (going && sameRelease(release, going.commit) && !sameRelease(release, expected)) lines.push(`It runs release ${release}, which rollout ${going.id} is rolling out.`);
    else if (!sameRelease(release, expected)) {
      symptoms.push("unexpected-release");
      lines.push(`It runs release ${release}, but ${sameRelease(expected, policy.releaseId) ? "the policy names" : "the last verified rollout put in place"} ${expected}.`);
    } else lines.push(`It runs release ${release}, the one ${sameRelease(expected, policy.releaseId) ? "the policy names" : "the last verified rollout put in place"}.`);
    const journeys = policy.journeys.map((line) => ({ line, http: httpJourney(line, policy.healthUrl) })).filter((each) => each.http !== null);
    for (const { line, http } of journeys.slice(0, HEALTH_LIMITS.journeys)) {
      const answer = await ask(options.fetch, http!.url, http!.method, options.signal);
      const name = line.trim().replace(/\s+/g, " ").toLowerCase().slice(0, 150);
      if ("error" in answer) {
        symptoms.push(`journey-unreachable: ${name}`);
        lines.push(`The journey "${line.trim()}" gave no answer: ${answer.error}.`);
      } else if (!ok(answer.status)) {
        symptoms.push(`${statusSymptom("journey", answer.status)}: ${name}`);
        lines.push(`The journey "${line.trim()}" answered with status ${answer.status}.`);
      }
    }
    const others = policy.journeys.length - journeys.length;
    if (journeys.length > 0 && !symptoms.some((each) => each.startsWith("journey-"))) lines.push(`${journeys.length === 1 ? "The 1 journey" : `All ${journeys.length} journeys`} on the site answered.`);
    if (others > 0) lines.push(`${others === 1 ? "1 journey needs" : `${others} journeys need`} an agent, so the scheduled check did not try ${others === 1 ? "it" : "them"}.`);
  }

  // Catervas stopped while the check ran: keep nothing, and the run checks again when Catervas is back.
  if (options.signal?.aborted) return { ran: false, reason: "Catervas stopped while the check ran." };
  const at = options.now();
  const observation: HealthObservation = {
    id: newId("obs", at),
    workspaceId: groupId,
    applicationId,
    policyRevision: policy.revision,
    slotAt,
    at,
    outcome: symptoms.length === 0 ? "passed" : "failed",
    release,
    symptoms,
    summary: lines.join(" ").slice(0, 2000),
    missed: null,
  };
  store.addObservation(groupId, observation);
  // A short and a long form of the policy's commit are one release, so they make one incident.
  const releaseKey = release === null ? UNKNOWN_RELEASE : sameRelease(release, expected) ? expected : going && sameRelease(release, going.commit) ? going.commit : release;
  const incidents = symptoms.map((symptom) =>
    store.noteIncident(groupId, { id: newId("inc", at), applicationId, release: releaseKey, symptom, at, summary: observation.summary }),
  );
  const recovered = symptoms.length === 0 ? store.recoverIncidents(groupId, applicationId, at, (symptom) => CHECK_SYMPTOM.test(symptom)) : 0;
  store.saveHealthState(groupId, applicationId, {
    lastSlotAt: Math.max(slotAt, state.lastSlotAt ?? 0),
    ...(symptoms.length === 0 && { lastSuccessAt: at }),
    ...(release !== null && { lastRelease: release }),
  });
  if (symptoms.length === 0) store.setLastFactoryCheck(groupId, applicationId, at);
  // A rollout that nobody verified in time fails here, and holds maintenance until its recovery (card kcard_37a2fcc3ec).
  expireRollouts(store, groupId, applicationId, at);
  return { ran: true, observation, gap, incidents, recovered };
}

/** The job's description of a policy's checks, in the form jobs are made from. */
function healthJobInput(title: string, applicationId: string, schedule: PolicySchedule): JobInput {
  return {
    name: `Health checks: ${title}`.slice(0, 80),
    schedule: schedule.everyMinutes !== undefined ? { days: schedule.days, everyMinutes: schedule.everyMinutes } : { days: schedule.days, time: schedule.time! },
    steps: [{ key: "check", kind: "health", title: "Check health", instructions: applicationId, next: "end" }],
  } as JobInput;
}

/**
 * Make or bring up to date the job that runs one application's health checks: its schedule follows the policy, and
 * it is switched on only while the checks are not stopped and the run is still delivered. `members` are the
 * workspace's agents; the job is run by the one it had, or else by the first. Says the job's id, or null when the
 * workspace has no agent to run it.
 */
export function syncHealthJob(store: Store, groupId: string, applicationId: string, members: string[], now: number, options: { switchOn?: boolean } = {}): string | null {
  const policy = store.maintenancePolicy(groupId, applicationId);
  if (!policy) return null;
  const state = store.healthState(groupId, applicationId);
  const run = store.factoryRuns(groupId, applicationId).find((each) => each.id === policy.runId);
  const wanted = state?.stoppedAt == null && run?.state === "delivered";
  const job = state?.jobId ? store.getJob(state.jobId) : null;
  const title = store.getKanbanCard(applicationId)?.title ?? applicationId;
  const runnerId = job?.workflow.runnerId && members.includes(job.workflow.runnerId) ? job.workflow.runnerId : (members[0] ?? null);
  if (runnerId === null) return job?.id ?? null;
  let made = 0;
  const ids = (prefix: string) => `${prefix}_${now.toString(36)}${(made++).toString(36)}${randomBytes(3).toString("hex")}`;
  if (!job) {
    let id = ids("w");
    while (store.jobIdTaken(id)) id = ids("w");
    const workflow = buildWorkflow(healthJobInput(title, applicationId, policy.schedule), { id, x: 0, y: 0, runnerId }, ids);
    store.inTransaction(() => {
      store.insertJob({ id, ownerId: store.ownerIdOf({ groupId }), owner: { groupId }, workflow, effort: "low", enabled: wanted, now });
      // Checks count from the job's first wake-up: a check missed before the first one ran is a gap too.
      store.saveHealthState(groupId, applicationId, { jobId: id, lastSlotAt: wakeupOf(policy.schedule, now) });
    });
    return id;
  }
  const wake = job.workflow.steps.find((step) => step.kind === "wake");
  const same =
    job.workflow.runnerId === runnerId &&
    job.workflow.name === healthJobInput(title, applicationId, policy.schedule).name &&
    JSON.stringify(wake?.schedule?.days) === JSON.stringify(policy.schedule.days) &&
    (wake?.schedule?.everyMinutes ?? null) === (policy.schedule.everyMinutes ?? null) &&
    (policy.schedule.everyMinutes !== undefined || wake?.schedule?.time === policy.schedule.time);
  if (!same) {
    const workflow = buildWorkflow(healthJobInput(title, applicationId, policy.schedule), { id: job.id, x: job.workflow.x, y: job.workflow.y, runnerId }, ids);
    store.updateJob(job.id, { workflow }, now);
    // A new schedule counts from now, so that the wake-ups of the old one are not counted as missed.
    store.saveHealthState(groupId, applicationId, { lastSlotAt: wakeupOf(policy.schedule, now) });
  }
  // The job is switched off when the checks may not run. It is switched on again only when a person approves or
  // resumes, so that a person who switched it off on the Schedule keeps it off after a restart.
  if (job.enabled && !wanted) store.setJobEnabled(job.id, false, now);
  else if (!job.enabled && wanted && options.switchOn) store.setJobEnabled(job.id, true, now);
  return job.id;
}

/** Bring every policy's job up to date, as when Catervas starts: policies approved before health checks have none yet. */
export function syncAllHealthJobs(store: Store, members: (groupId: string) => string[], now: number): void {
  for (const { groupId, policy } of store.allMaintenancePolicies()) {
    try {
      syncHealthJob(store, groupId, policy.applicationId, members(groupId), now);
    } catch (error) {
      console.error(`The health checks of ${policy.applicationId} could not be set up: ${(error as Error).message}`);
    }
  }
}

/**
 * Stop or resume one application's health checks. Only a person does this. A stopped application's job is switched
 * off and its check refuses to run. Resuming counts no gap for the stopped time: the next check counts from now.
 */
export function setHealthStopped(store: Store, groupId: string, applicationId: string, stopped: boolean, person: string | null, members: string[], now: number): HealthState {
  if (!person) throw new CatervasError(403, "Only a person stops or resumes the health checks, never an agent.");
  const policy = store.maintenancePolicy(groupId, applicationId);
  if (!policy) throw new CatervasError(404, "This application has no approved maintenance policy.");
  const state = store.healthState(groupId, applicationId);
  if (stopped && state?.stoppedAt == null) store.saveHealthState(groupId, applicationId, { stoppedAt: now, stoppedBy: person });
  if (!stopped && state?.stoppedAt != null) store.saveHealthState(groupId, applicationId, { stoppedAt: null, stoppedBy: null, lastSlotAt: wakeupOf(policy.schedule, now) });
  // Resume also lifts the hold of a failed rollout (card kcard_37a2fcc3ec): the person decided that work goes on.
  if (!stopped) clearRolloutHolds(store, groupId, applicationId, person, now);
  syncHealthJob(store, groupId, applicationId, members, now, { switchOn: !stopped });
  return store.healthState(groupId, applicationId)!;
}

/** How one application's health checks stand, for the Settings section. */
export interface HealthStatus {
  jobId: string | null;
  jobOn: boolean;
  stoppedAt: number | null;
  stoppedBy: string | null;
  lastSuccessAt: number | null;
  /** The release the last check that got an answer saw, or null when none did, or it named none. */
  release: string | null;
  lastCheck: HealthObservation | null;
  /** Gaps already found, newest first. */
  gaps: HealthObservation[];
  /** Scheduled checks that have not run since the last one, as of now: a gap that the next check will keep. */
  overdue: { from: number; to: number; count: number } | null;
  incidents: Incident[];
  /** The repairs of its incidents, newest first (card kcard_488bb74605), without their evidence. */
  repairs: RepairSummary[];
  /** The improvements against the policy's targets, newest first (card kcard_9871f621fb), without their evidence. */
  improvements: ImprovementSummary[];
  /** The release the checks expect: the policy's, or the last verified rollout's (card kcard_37a2fcc3ec). */
  expectedRelease: string;
  /** The rollouts to the test environment, newest first, without their checks. */
  deployments: DeploymentSummary[];
  /** The failed rollout that holds maintenance, or null. */
  hold: DeploymentSummary | null;
}

/** What the Settings section shows of one rollout. */
export interface DeploymentSummary {
  id: string;
  purpose: Deployment["purpose"];
  state: Deployment["state"];
  commit: string;
  previous: string;
  environment: string;
  change: Deployment["source"];
  startedAt: number;
  endedAt: number | null;
  outcome: string | null;
  report: string | null;
}

const deploymentSummary = (each: Deployment): DeploymentSummary => ({
  id: each.id,
  purpose: each.purpose,
  state: each.state,
  commit: each.commit,
  previous: each.previous,
  environment: each.environment,
  change: each.source,
  startedAt: each.startedAt,
  endedAt: each.endedAt,
  outcome: each.outcome,
  report: each.report,
});

/** What the Settings section shows of one improvement. */
export interface ImprovementSummary {
  id: string;
  metric: string;
  goal: number;
  direction: "down" | "up";
  state: Improvement["state"];
  scope: string | null;
  /** The measured baseline at the release and the measured value at the improved commit, once known. */
  baseline: number | null;
  outcome: number | null;
  attempt: number;
  attemptLimit: number;
  pullRequest: number | null;
  report: string | null;
  /** Why it ended, in words, once it ended. */
  ended: string | null;
  updatedAt: number;
}

/** What the Settings section shows of one repair. */
export interface RepairSummary {
  id: string;
  incidentId: string;
  symptom: string;
  state: Repair["state"];
  scope: string;
  attempt: number;
  attemptLimit: number;
  pullRequest: number | null;
  report: string | null;
  outcome: string | null;
  updatedAt: number;
}

export function healthStatus(store: Store, groupId: string, applicationId: string, now: number): HealthStatus | null {
  const policy = store.maintenancePolicy(groupId, applicationId);
  if (!policy) return null;
  const state = store.healthState(groupId, applicationId);
  const job = state?.jobId ? store.getJob(state.jobId) : null;
  // A check is overdue once its wake-up is more than a minute past, so that a check that is running now is not counted.
  const deployments = store.deployments(groupId, applicationId, 200);
  const hold = rolloutHold(deployments);
  const overdue = state && state.stoppedAt === null && state.lastSlotAt !== null ? missedWakeups(policy.schedule, state.lastSlotAt, now - 60_000 + 1) : null;
  return {
    jobId: job?.id ?? null,
    jobOn: job?.enabled === true,
    stoppedAt: state?.stoppedAt ?? null,
    stoppedBy: state?.stoppedBy ?? null,
    lastSuccessAt: state?.lastSuccessAt ?? null,
    release: state?.lastRelease ?? null,
    lastCheck: store.observations(groupId, applicationId, 1, "checks")[0] ?? null,
    gaps: store.observations(groupId, applicationId, 10, "gaps"),
    overdue,
    incidents: store.incidents(groupId, applicationId, 20),
    repairs: store.repairs(groupId, applicationId, 20).map((each) => ({
      id: each.id,
      incidentId: each.incidentId,
      symptom: each.symptom,
      state: each.state,
      scope: each.scope,
      attempt: each.attempt,
      attemptLimit: each.attemptLimit,
      pullRequest: each.pullRequest,
      report: each.report,
      outcome: each.outcome,
      updatedAt: each.updatedAt,
    })),
    improvements: store.improvements(groupId, applicationId, 20).map((each) => {
      const baseline = baselineOf(each);
      const measured = each.commit ? each.evidence.filter((one) => one.kind === "measurement" && sameRelease(one.commit, each.commit!)).at(-1) : undefined;
      return {
        id: each.id,
        metric: each.target.metric,
        goal: each.target.goal,
        direction: each.target.direction,
        state: each.state,
        scope: each.scope,
        baseline: baseline?.value ?? null,
        outcome: measured?.kind === "measurement" ? measured.value : null,
        attempt: each.attempt,
        attemptLimit: each.attemptLimit,
        pullRequest: each.pullRequest,
        report: each.report,
        ended: each.outcome,
        updatedAt: each.updatedAt,
      };
    }),
    expectedRelease: currentRelease(policy, deployments),
    deployments: deployments.slice(0, 10).map(deploymentSummary),
    hold: hold ? deploymentSummary(hold) : null,
  };
}

/** The workspace's delivered applications and their policies, each with how its health checks stand. */
export function maintenanceWithHealth(store: Store, groupId: string, now: number): MaintainedApplication[] {
  return maintenanceView(store, groupId).map((each) => ({ ...each, health: each.policy ? healthStatus(store, groupId, each.applicationId, now) : null }));
}

/** What a person sends to stop or resume one application's health checks. */
export function parseStopBody(body: unknown): { applicationId: string; stopped: boolean } {
  const value = body as { applicationId?: unknown; stopped?: unknown } | null;
  if (!value || typeof value.applicationId !== "string" || value.applicationId.length === 0 || value.applicationId.length > 100 || typeof value.stopped !== "boolean") {
    throw new CatervasError(400, "Say which application, and whether its health checks stop (true) or run again (false).");
  }
  return { applicationId: value.applicationId, stopped: value.stopped };
}
