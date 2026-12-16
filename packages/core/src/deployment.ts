/**
 * Deployments of a maintained application to its test environment (MVP epic, card kcard_37a2fcc3ec). A delivered
 * repair or improvement is a tested pull request. When the maintenance policy gives the right to deploy to the test
 * environment, its agent may roll that exact commit out there, and Catervas itself verifies the rollout: the health
 * address must name that commit as the release it runs, and every journey on the site must answer, after the rollout
 * began. A rollout that fails holds every later maintenance write, except one recovery: a rollout of the release that
 * ran before, which passed a check earlier. These are plain data and pure rules, so that the daemon and Catervas
 * Cloud decide alike. No record holds a secret.
 */
import { z } from "zod";
import { FACTORY_SCHEMA_VERSION, sameRelease, type MaintenancePolicy } from "./factory.js";

const Id = z.string().min(1).max(100);
const Time = z.number().int().nonnegative();
const Commit = z.string().regex(/^[0-9a-f]{7,40}$/);

/** "deploying" waits for Catervas's verification; "verified" and "failed" never change again. */
export const DEPLOYMENT_STATES = ["deploying", "verified", "failed"] as const;
export type DeploymentState = (typeof DEPLOYMENT_STATES)[number];

/** How long after a rollout began the old release may still answer, before the rollout counts as failed. */
export const ROLLOUT_WAIT_MS = 15 * 60_000;

/** The symptom of the incident a failed rollout opens. Catervas opens and closes these itself. */
export const ROLLOUT_SYMPTOM = "rollout-failed";

/** One check Catervas ran to verify a rollout: the health address or one journey on the site. */
export const RolloutCheck = z.object({
  what: z.string().min(1).max(500),
  result: z.enum(["passed", "failed"]),
  summary: z.string().min(1).max(500),
  at: Time,
});
export type RolloutCheck = z.infer<typeof RolloutCheck>;

export const Deployment = z.object({
  version: z.literal(FACTORY_SCHEMA_VERSION),
  id: Id,
  workspaceId: Id,
  applicationId: Id,
  /** The policy revision the rollout was allowed under, and the environment it names. */
  policyRevision: z.number().int().positive(),
  environment: z.string().min(1).max(100),
  /** "release" rolls out a delivered change; "recovery" rolls the release that ran before back out after a failure. */
  purpose: z.enum(["release", "recovery"]),
  /** The delivered repair or improvement it rolls out, with its tested pull request; null for a recovery. */
  source: z.object({ kind: z.enum(["repair", "improvement"]), id: Id, pullRequest: z.number().int().positive() }).nullable(),
  /** For a recovery: the failed rollout it recovers from. */
  recovers: Id.nullable().default(null),
  /** The exact commit to roll out, and the release that ran before it. */
  commit: Commit,
  previous: z.string().min(1).max(200),
  agentId: Id,
  state: z.enum(DEPLOYMENT_STATES),
  startedAt: Time,
  endedAt: Time.nullable().default(null),
  /** The release the last verification saw, or null when it saw none. */
  seen: z.string().max(200).nullable().default(null),
  checks: z.array(RolloutCheck).max(60).default([]),
  outcome: z.string().max(2000).nullable().default(null),
  report: Id.nullable().default(null),
  /** For a failed rollout: the recovery that passed, or the person who resumed maintenance without one. */
  recoveredBy: Id.nullable().default(null),
  clearedBy: Id.nullable().default(null),
  updatedAt: Time,
});
export type Deployment = z.infer<typeof Deployment>;

/**
 * The failed rollout that holds an application's maintenance, or null. A failed rollout of a change holds it until a
 * recovery passes or a person resumes; a failed recovery leaves the hold of the rollout it tried to recover from.
 */
export function rolloutHold(deployments: readonly Deployment[]): Deployment | null {
  return deployments.filter((each) => each.purpose === "release" && each.state === "failed" && each.recoveredBy === null && each.clearedBy === null).sort((a, b) => b.startedAt - a.startedAt)[0] ?? null;
}

/** The rollout that is going now, or null. One application has at most one at a time. */
export function rolloutGoing(deployments: readonly Deployment[]): Deployment | null {
  return deployments.find((each) => each.state === "deploying") ?? null;
}

/** The verified rollouts under the policy's revision, newest first. */
function verifiedUnder(policy: MaintenancePolicy, deployments: readonly Deployment[]): Deployment[] {
  return deployments.filter((each) => each.state === "verified" && each.policyRevision === policy.revision).sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0) || b.startedAt - a.startedAt);
}

/**
 * The release the test environment runs by the record: the newest verified rollout under the policy's revision, or
 * else the release the policy names. A person's new revision names the release again, so it counts from there.
 */
export function currentRelease(policy: MaintenancePolicy, deployments: readonly Deployment[]): string {
  return verifiedUnder(policy, deployments)[0]?.commit ?? policy.releaseId;
}

/** The releases maintenance may work from: the one the policy names and each verified rollout under its revision. */
export function maintainedReleases(policy: MaintenancePolicy, deployments: readonly Deployment[]): string[] {
  const list = [policy.releaseId];
  for (const each of verifiedUnder(policy, deployments)) if (!list.some((one) => sameRelease(one, each.commit))) list.push(each.commit);
  return list;
}

/** What one verification of a rollout saw: the health answer, or why there was none, and each journey on the site. */
export interface RolloutSight {
  health: { status: number; release: string | null } | { error: string };
  journeys: { line: string; status: number | null; error: string | null }[];
}

/**
 * Judge one verification of a rollout. "verified": the health address answers with a 2xx status and names the exact
 * commit, and every journey on the site answers with a 2xx status. "waiting": the rollout is younger than
 * ROLLOUT_WAIT_MS and the address gives no answer yet, names no release, or still names the release that ran before,
 * whatever its status. The new commit with a fault, or a third release, fails at once, and so does anything short of
 * verified once the wait is over.
 */
export function judgeRollout(deployment: Pick<Deployment, "commit" | "previous" | "startedAt">, sight: RolloutSight, now: number): { verdict: "verified" | "waiting" | "failed"; reasons: string[]; checks: RolloutCheck[] } {
  const reasons: string[] = [];
  const checks: RolloutCheck[] = [];
  const within = now - deployment.startedAt < ROLLOUT_WAIT_MS;
  let waiting = false;
  if ("error" in sight.health) {
    checks.push({ what: "health address", result: "failed", summary: `No answer: ${sight.health.error}.`, at: now });
    reasons.push(`The health address gave no answer: ${sight.health.error}.`);
    waiting = true;
  } else {
    const { status, release } = sight.health;
    const named = release === null ? "names no release" : `names release ${release.slice(0, 40)}`;
    const good = status >= 200 && status < 300 && release !== null && sameRelease(release, deployment.commit);
    checks.push({ what: "health address", result: good ? "passed" : "failed", summary: `Status ${status}, ${named}.`, at: now });
    if (release !== null && sameRelease(release, deployment.previous) && !sameRelease(release, deployment.commit)) {
      reasons.push(`The test environment still runs ${release.slice(0, 12)}, the release before the rollout.`);
      waiting = true;
    } else if (release === null) {
      // A program that starts may answer before it names its release; only the end of the wait makes this a failure.
      reasons.push("The health address names no release, so Catervas cannot tell which commit runs.");
      waiting = true;
    }
    else if (!sameRelease(release, deployment.commit)) reasons.push(`The test environment runs ${release.slice(0, 12)}, neither the rolled-out commit ${deployment.commit.slice(0, 12)} nor the release before it.`);
    if (!(status >= 200 && status < 300)) reasons.push(`The health address answered with status ${status}.`);
  }
  // Journeys count only once the new commit answers; while the old release still runs, they prove nothing new.
  const answersNew = !("error" in sight.health) && sight.health.release !== null && sameRelease(sight.health.release, deployment.commit);
  if (answersNew) {
    for (const journey of sight.journeys) {
      const ok = journey.status !== null && journey.status >= 200 && journey.status < 300;
      checks.push({ what: journey.line.slice(0, 500), result: ok ? "passed" : "failed", summary: journey.error ? `No answer: ${journey.error}.` : `Status ${journey.status}.`, at: now });
      if (!ok) reasons.push(journey.error ? `The journey "${journey.line}" gave no answer: ${journey.error}.` : `The journey "${journey.line}" answered with status ${journey.status}.`);
    }
    if (sight.journeys.length === 0) reasons.push("The policy has no journey on the site, so no journey proves the rollout.");
  }
  if (reasons.length === 0) return { verdict: "verified", reasons, checks };
  // Within the wait, only an answer from the new commit or from a third release decides; the old release, a program
  // that is still starting or no answer at all mean "try again".
  if (waiting && within) return { verdict: "waiting", reasons, checks };
  if (waiting && !within) reasons.push(`The rollout began more than ${ROLLOUT_WAIT_MS / 60_000} minutes ago.`);
  return { verdict: "failed", reasons, checks };
}
