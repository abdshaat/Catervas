/**
 * The improvement of a healthy application against one measurable target of its maintenance policy (MVP epic, card
 * kcard_9871f621fb). Each target of an approved policy gets one improvement, even when every health check passes. It
 * is proven by results pinned to commits, as a repair is: a controlled workload is measured at the release the
 * policy names (the baseline), the same workload with the same number of rows is measured again at one improved
 * commit (the outcome), and the improvement may leave as a tested pull request only when the outcome reaches the
 * target's goal, beats the baseline, returns exactly the same results, and every required check passes at that
 * commit. A regression, a missed goal or a change outside the policy's enhancements never leads to a release.
 * These are plain data and pure rules, so that the daemon and Catervas Cloud decide alike. No record holds a secret.
 */
import { z } from "zod";
import { FACTORY_SCHEMA_VERSION, sameRelease, targetReached, type MaintenancePolicy } from "./factory.js";

const Id = z.string().min(1).max(100);
const Time = z.number().int().nonnegative();
const Commit = z.string().regex(/^[0-9a-f]{7,40}$/);

/**
 * The states of an improvement. "waiting" has a card but no agent has started it. "measuring" has a scope and waits
 * for its baseline. "improving" has a baseline that misses the goal. The last four never change again: "delivered"
 * left as a tested pull request, "met" already reached the goal at the release so nothing changes, "missed" ended
 * without reaching it, and "stopped" ended because of the budget or a newer policy.
 */
export const IMPROVEMENT_STATES = ["waiting", "measuring", "improving", "delivered", "met", "missed", "stopped"] as const;
export type ImprovementState = (typeof IMPROVEMENT_STATES)[number];
export const FINAL_IMPROVEMENT_STATES: readonly ImprovementState[] = ["delivered", "met", "missed", "stopped"];

/** A digest of what a workload returned, such as "sha256:…", so that two runs can be compared without keeping the data. */
const Digest = z.string().regex(/^[A-Za-z0-9:+/=_-]{8,128}$/, "Give the results as a digest of 8 to 128 letters, digits or :+/=_-, such as sha256:<hex>.");

/**
 * One result the agent ran for an improvement. A "measurement" runs the controlled workload: what it is, how many
 * rows it lists, the measured value of the target's metric, and a digest of the results it returned. A "check" is
 * one of the tests the improvement must keep passing; "failed" means the check failed.
 */
export const ImprovementEvidence = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("measurement"),
    /** The workload that ran, word for word, such as "list 50 expenses as a manager". */
    workload: z.string().min(1).max(500),
    rows: z.number().int().positive().max(1_000_000),
    value: z.number().finite(),
    results: Digest,
    commit: Commit,
    attempt: z.number().int().positive(),
    summary: z.string().min(1).max(1000),
    at: Time,
  }),
  z.object({
    kind: z.literal("check"),
    test: z.string().min(1).max(500),
    result: z.enum(["passed", "failed"]),
    commit: Commit,
    attempt: z.number().int().positive(),
    summary: z.string().min(1).max(1000),
    at: Time,
  }),
]);
export type ImprovementEvidence = z.infer<typeof ImprovementEvidence>;
export type Measurement = Extract<ImprovementEvidence, { kind: "measurement" }>;

const Target = z.object({ id: Id, metric: z.string().min(1).max(200), baseline: z.number(), goal: z.number(), direction: z.enum(["down", "up"]) });

export const Improvement = z.object({
  version: z.literal(FACTORY_SCHEMA_VERSION),
  id: Id,
  workspaceId: Id,
  applicationId: Id,
  /** The policy's target, as approved: the stated baseline, the goal and which way is better. */
  target: Target,
  /** The release the baseline is measured at: the one the policy names. */
  release: z.string().min(1).max(200),
  /** The policy revision the improvement was planned under. A later revision stops it. */
  policyRevision: z.number().int().positive(),
  /** The allowed enhancement of the policy that this improvement makes, set when it starts. */
  scope: z.string().min(1).max(200).nullable().default(null),
  /** The agent the card went to, and then the agent that started it. */
  agentId: Id.nullable().default(null),
  cardId: Id.nullable().default(null),
  state: z.enum(IMPROVEMENT_STATES),
  attempt: z.number().int().positive().default(1),
  /** The most improvement attempts, from the run's approval. */
  attemptLimit: z.number().int().min(1).max(3),
  evidence: z.array(ImprovementEvidence).max(400).default([]),
  /** What the agent had spent, in US dollars, when it started, where the host measures it. */
  spentAtStartUsd: z.number().nonnegative().nullable().default(null),
  /** Set once it ends: the pull request and improved commit when delivered, and why in words. */
  pullRequest: z.number().int().positive().nullable().default(null),
  commit: Commit.nullable().default(null),
  outcome: z.string().max(2000).nullable().default(null),
  report: Id.nullable().default(null),
  createdAt: Time,
  updatedAt: Time,
});
export type Improvement = z.infer<typeof Improvement>;

export class ImprovementError extends Error {}

const key = (text: string) => text.trim().replace(/\s+/g, " ").toLowerCase();

/** Whether a commit is the release the improvement measures its baseline at. */
export const atBaseline = (improvement: Improvement, commit: string): boolean => sameRelease(improvement.release, commit);

/** The newest baseline measurement: the controlled workload measured at the release. */
export function baselineOf(improvement: Improvement): Measurement | null {
  const list = improvement.evidence.filter((each): each is Measurement => each.kind === "measurement" && atBaseline(improvement, each.commit));
  return list.sort((a, b) => b.at - a.at)[0] ?? null;
}

/** Whether two measurements ran the same workload over the same number of rows. */
export const sameWorkload = (a: Pick<Measurement, "workload" | "rows">, b: Pick<Measurement, "workload" | "rows">): boolean => key(a.workload) === key(b.workload) && a.rows === b.rows;

/** Whether `value` is strictly better than `than` for the target. */
const better = (target: MaintenancePolicy["targets"][number], value: number, than: number) => (target.direction === "down" ? value < than : value > than);

/**
 * Why an outcome measurement does not prove the target, or null when it does: another workload or row count than the
 * baseline, other results (a regression of what the application returns), a missed goal, or no gain over the baseline.
 */
export function outcomeProblem(improvement: Improvement, baseline: Measurement, outcome: Pick<Measurement, "workload" | "rows" | "value" | "results">): string | null {
  if (!sameWorkload(baseline, outcome)) {
    return `The baseline ran "${baseline.workload}" over ${baseline.rows} rows. Measure exactly that workload over the same rows, or the two cannot be compared.`;
  }
  if (outcome.results !== baseline.results) return `The workload returned other results than at the release (${outcome.results.slice(0, 24)}, not ${baseline.results.slice(0, 24)}). That is a regression: an improvement never changes what the application returns.`;
  const { target } = improvement;
  if (!targetReached(target, outcome.value)) return `The measured ${outcome.value} misses the goal of ${target.goal} for "${target.metric}" (${target.direction === "down" ? "at most" : "at least"} ${target.goal}).`;
  if (!better(target, outcome.value, baseline.value)) return `The measured ${outcome.value} is no better than the baseline of ${baseline.value}.`;
  return null;
}

/**
 * Add one result to an improvement and move it on. The first baseline at the release that already reaches the goal
 * makes it "met"; one that misses it makes it "improving". While improving, a failed check, a regression or a missed
 * goal at any other commit ends the attempt, and the last allowed attempt ends the improvement as missed. Throws with
 * a sentence for the agent when the result cannot count.
 */
export function addImprovementEvidence(improvement: Improvement, input: Omit<Measurement, "attempt" | "at"> | Omit<Extract<ImprovementEvidence, { kind: "check" }>, "attempt" | "at">, required: readonly string[], now: number): Improvement {
  if (FINAL_IMPROVEMENT_STATES.includes(improvement.state)) throw new ImprovementError(`The improvement is ${improvement.state}, so it takes no more results.`);
  if (improvement.state === "waiting") throw new ImprovementError("Start the improvement first, with start_improvement and one enhancement the policy allows.");
  const evidence = ImprovementEvidence.parse({ ...input, attempt: improvement.attempt, at: now });
  const release = atBaseline(improvement, evidence.commit);
  const next: Improvement = { ...improvement, evidence: [...improvement.evidence, evidence], updatedAt: now };
  if (evidence.kind === "measurement" && release) {
    if (improvement.state !== "measuring") {
      // Once the baseline is set, a new measurement at the release must agree with it: the baseline cannot be moved
      // to match a changed result or a worse value later.
      const kept = baselineOf(improvement);
      if (kept && !sameWorkload(kept, evidence)) throw new ImprovementError(`The baseline is "${kept.workload}" over ${kept.rows} rows. Measure that workload again, or nothing can be compared.`);
      if (kept && (kept.results !== evidence.results || kept.value !== evidence.value)) {
        throw new ImprovementError(`The release measured ${kept.value} with results ${kept.results.slice(0, 24)} before. The baseline stays as it was, so a release that now answers differently does not count.`);
      }
      return Improvement.parse(next);
    }
    if (targetReached(improvement.target, evidence.value)) {
      return Improvement.parse({ ...next, state: "met", outcome: `The release already reaches the goal: ${evidence.value} for "${improvement.target.metric}" (goal ${improvement.target.goal}). Nothing was changed.` });
    }
    return Improvement.parse({ ...next, state: "improving" });
  }
  if (improvement.state === "measuring") throw new ImprovementError(`Measure the baseline first: run the controlled workload at the release the policy names, ${improvement.release.slice(0, 12)}, in a clean copy.`);
  if (evidence.kind === "check" && !required.some((each) => key(each) === key(evidence.test))) {
    throw new ImprovementError(`"${evidence.test}" is not one of the checks this improvement must pass: ${required.map((each) => `"${each}"`).join(", ")}.`);
  }
  // A check at the release only shows how things stood before; it never ends an attempt.
  if (release) return Improvement.parse(next);
  let failure: string | null = null;
  if (evidence.kind === "check") {
    if (evidence.result === "failed") failure = `"${evidence.test}" failed at ${evidence.commit.slice(0, 12)}`;
  } else {
    const baseline = baselineOf(improvement)!;
    // Another workload is refused, not counted: it compares nothing, so it neither proves nor ends an attempt.
    if (!sameWorkload(baseline, evidence)) throw new ImprovementError(outcomeProblem(improvement, baseline, evidence)!);
    const problem = outcomeProblem(improvement, baseline, evidence);
    if (problem) failure = `the workload at ${evidence.commit.slice(0, 12)} did not prove the target: ${problem}`;
  }
  if (!failure) return Improvement.parse(next);
  return Improvement.parse(
    improvement.attempt >= improvement.attemptLimit
      ? { ...next, state: "missed", outcome: `Attempt ${improvement.attempt} of ${improvement.attemptLimit} ended because ${failure}. No automatic attempt is left, and nothing was released.` }
      : { ...next, attempt: improvement.attempt + 1 },
  );
}

/**
 * Why an improvement may not leave as a release yet, as a sentence for the agent, or the improved commit with the
 * baseline and outcome when its proof is complete. `required` are the checks it must pass: the approved tests, the
 * policy's journeys and every delivered repair's regression test. Results of an earlier attempt or another commit
 * never count, and the newest result of each check at the commit is the one that counts.
 */
export function improvementProofProblem(improvement: Improvement, required: readonly string[]): { problem: string } | { commit: string; baseline: Measurement; outcome: Measurement } {
  if (improvement.state === "met") return { problem: "The release already reaches the goal, so there is nothing to release." };
  if (improvement.state !== "improving") return { problem: improvement.state === "measuring" || improvement.state === "waiting" ? "Measure the baseline at the release first." : `The improvement is ${improvement.state}, so nothing may be released.` };
  const baseline = baselineOf(improvement);
  if (!baseline) return { problem: "Measure the baseline at the release first." };
  const mine = improvement.evidence.filter((each) => each.attempt === improvement.attempt && !atBaseline(improvement, each.commit));
  const candidate = mine.filter((each): each is Measurement => each.kind === "measurement").sort((a, b) => b.at - a.at)[0];
  if (!candidate) return { problem: `Measure "${baseline.workload}" over ${baseline.rows} rows at your improved commit, in attempt ${improvement.attempt}.` };
  const at = mine.filter((each) => sameRelease(each.commit, candidate.commit)).sort((a, b) => a.at - b.at);
  const outcome = at.filter((each): each is Measurement => each.kind === "measurement").at(-1)!;
  const problem = outcomeProblem(improvement, baseline, outcome);
  if (problem) return { problem };
  const checks = new Map<string, string>();
  for (const each of at) if (each.kind === "check") checks.set(key(each.test), each.result);
  const missing = required.filter((test) => checks.get(key(test)) !== "passed").map((test) => (checks.get(key(test)) === "failed" ? `a passed repeat of the failed "${test}"` : `a passed "${test}"`));
  if (missing.length > 0) return { problem: `The improvement at ${candidate.commit.slice(0, 12)} is not proven yet. Results from other commits do not count. Still needed at that commit: ${missing.join(", ")}.` };
  return { commit: candidate.commit, baseline, outcome };
}
