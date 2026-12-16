/**
 * The repair of a deployed regression (MVP epic, card kcard_488bb74605). One open incident of a maintained application
 * gets at most one repair. The repair is proven by results pinned to commits, as a run's final check is: the fault is
 * reproduced in a clean copy at the release the policy names, a new regression test fails there, and the same test,
 * the approved tests, the policy's journeys and every earlier repair's regression test pass at one fix commit. Only
 * then may the fix leave as a tested pull request. These are plain data and pure rules, so that the daemon and
 * Catervas Cloud decide alike. No record holds a secret.
 */
import { z } from "zod";
import { FACTORY_SCHEMA_VERSION, sameRelease } from "./factory.js";

const Id = z.string().min(1).max(100);
const Time = z.number().int().nonnegative();
const Commit = z.string().regex(/^[0-9a-f]{7,40}$/);

/** The states of a repair. Only "repairing" may lead to a release; the last four never change again. */
export const REPAIR_STATES = ["reproducing", "repairing", "delivered", "unreproduced", "failed", "stopped"] as const;
export type RepairState = (typeof REPAIR_STATES)[number];
export const FINAL_REPAIR_STATES: readonly RepairState[] = ["delivered", "unreproduced", "failed", "stopped"];

/**
 * One result the agent ran for a repair. "reproduction" shows the incident's fault, "regression" is the new test
 * that must catch it, and "check" is one of the tests the repair must keep passing. For every kind, "failed" means
 * the check failed: a failed reproduction at the release is the fault shown.
 */
export const RepairEvidence = z.object({
  kind: z.enum(["reproduction", "regression", "check"]),
  /** The test command, journey or file that ran. */
  test: z.string().min(1).max(500),
  result: z.enum(["passed", "failed"]),
  commit: Commit,
  attempt: z.number().int().positive(),
  summary: z.string().min(1).max(1000),
  at: Time,
});
export type RepairEvidence = z.infer<typeof RepairEvidence>;

export const Repair = z.object({
  version: z.literal(FACTORY_SCHEMA_VERSION),
  id: Id,
  workspaceId: Id,
  applicationId: Id,
  incidentId: Id,
  symptom: z.string().min(1).max(200),
  /** The release the fault is reproduced at: the one the policy names. */
  release: z.string().min(1).max(200),
  /** The policy revision the repair was planned under. A later revision stops its release. */
  policyRevision: z.number().int().positive(),
  /** The allowed fix of the policy that this repair makes. */
  scope: z.string().min(1).max(200),
  /** The agent that works the repair, and the board card it works from, when Catervas made one. */
  agentId: Id,
  cardId: Id.nullable().default(null),
  state: z.enum(REPAIR_STATES),
  attempt: z.number().int().positive().default(1),
  /** The most fix attempts, from the run's approval. */
  attemptLimit: z.number().int().min(1).max(3),
  /** The new regression test: its command and the file that holds it in the repository. */
  regression: z.object({ test: z.string().min(1).max(500), file: z.string().min(1).max(300) }).nullable().default(null),
  evidence: z.array(RepairEvidence).max(400).default([]),
  /** What the agent had spent, in US dollars, when the repair began, where the host measures it. */
  spentAtStartUsd: z.number().nonnegative().nullable().default(null),
  /** Set once the repair ends: the pull request and fix commit when delivered, and why in words. */
  pullRequest: z.number().int().positive().nullable().default(null),
  fixCommit: Commit.nullable().default(null),
  outcome: z.string().max(2000).nullable().default(null),
  report: Id.nullable().default(null),
  createdAt: Time,
  updatedAt: Time,
});
export type Repair = z.infer<typeof Repair>;

const same = (a: string, b: string) => a.trim().replace(/\s+/g, " ").toLowerCase() === b.trim().replace(/\s+/g, " ").toLowerCase();

/** The newest result of each test of one kind among some evidence: a later result replaces an earlier one. */
function newestOf(list: RepairEvidence[], kind: RepairEvidence["kind"]): Map<string, RepairEvidence> {
  const latest = new Map<string, RepairEvidence>();
  for (const each of [...list].sort((a, b) => a.at - b.at)) if (each.kind === kind) latest.set(each.test.trim().replace(/\s+/g, " ").toLowerCase(), each);
  return latest;
}

/** Whether a commit is the release the repair reproduces at. */
export const atRelease = (repair: Repair, commit: string): boolean => sameRelease(repair.release, commit);

/**
 * Add one result to a repair and move it on: a failed reproduction at the release makes it "repairing"; a failed
 * result at another commit while repairing ends the attempt, and the last allowed attempt ends the repair as failed.
 * Throws with a sentence for the agent when the result cannot count.
 */
export function addRepairEvidence(repair: Repair, input: Omit<RepairEvidence, "attempt" | "at">, required: readonly string[], now: number): Repair {
  if (FINAL_REPAIR_STATES.includes(repair.state)) throw new RepairError(`The repair is ${repair.state}, so it takes no more results.`);
  const evidence = RepairEvidence.parse({ ...input, attempt: repair.attempt, at: now });
  const release = atRelease(repair, evidence.commit);
  let next: Repair = { ...repair, updatedAt: now };
  if (evidence.kind === "reproduction") {
    if (!release) throw new RepairError(`Reproduce the fault at the release the policy names, ${repair.release.slice(0, 12)}, in a clean copy. A result at ${evidence.commit.slice(0, 12)} does not count.`);
    next = { ...next, evidence: [...repair.evidence, evidence] };
    if (evidence.result === "failed" && repair.state === "reproducing") next = { ...next, state: "repairing" };
    return Repair.parse(next);
  }
  if (repair.state === "reproducing") throw new RepairError("Reproduce the fault first: record a failed reproduction at the release the policy names.");
  if (evidence.kind === "regression") {
    if (repair.regression && !same(repair.regression.test, evidence.test)) {
      throw new RepairError(`The regression test of this repair is "${repair.regression.test}". Record results of that test, or of a check.`);
    }
  } else if (!required.some((each) => same(each, evidence.test))) {
    throw new RepairError(`"${evidence.test}" is not one of the checks this repair must pass: ${required.map((each) => `"${each}"`).join(", ")}.`);
  }
  next = { ...next, evidence: [...repair.evidence, evidence] };
  // A failure at the release is what the regression test must show; a failure anywhere else ends this attempt.
  if (evidence.result === "failed" && !release) {
    next = repair.attempt >= repair.attemptLimit
      ? { ...next, state: "failed", outcome: `Attempt ${repair.attempt} of ${repair.attemptLimit} failed: "${evidence.test}" failed at ${evidence.commit.slice(0, 12)}. No automatic repair is left.` }
      : { ...next, attempt: repair.attempt + 1 };
  }
  return Repair.parse(next);
}

export class RepairError extends Error {}

/**
 * Why a repair may not leave as a release yet, as a sentence for the agent, or null with the fix commit when its
 * proof is complete. `required` are the checks it must pass: the approved tests, the policy's journeys and every
 * earlier repair's regression test. Results of an earlier attempt or of another commit never count.
 */
export function repairProofProblem(repair: Repair, required: readonly string[]): { problem: string } | { fixCommit: string } {
  if (repair.state === "reproducing") return { problem: "The fault was not reproduced at the release the policy names, so nothing may be released. End the repair as not reproduced, or reproduce it first." };
  if (repair.state !== "repairing") return { problem: `The repair is ${repair.state}, so nothing may be released.` };
  if (!repair.regression) return { problem: "Name the regression test of this repair, with the file that holds it." };
  const regression = repair.evidence.filter((each) => each.kind === "regression" && same(each.test, repair.regression!.test));
  if (!regression.some((each) => each.result === "failed" && atRelease(repair, each.commit))) {
    return { problem: `The regression test "${repair.regression.test}" must fail at the release ${repair.release.slice(0, 12)} first, to show that it catches the fault.` };
  }
  const mine = repair.evidence.filter((each) => each.attempt === repair.attempt && !atRelease(repair, each.commit));
  const fix = [...mine].filter((each) => each.kind === "regression" && same(each.test, repair.regression!.test) && each.result === "passed").sort((a, b) => b.at - a.at)[0];
  if (!fix) return { problem: `Record a passed result of the regression test "${repair.regression.test}" at the fix commit, in attempt ${repair.attempt}.` };
  const at = mine.filter((each) => each.commit === fix.commit);
  const checks = newestOf(at, "check");
  const missing: string[] = [];
  for (const test of required) {
    const result = checks.get(test.trim().replace(/\s+/g, " ").toLowerCase());
    if (!result) missing.push(`a passed "${test}"`);
    else if (result.result === "failed") missing.push(`a passed repeat of the failed "${test}"`);
  }
  if (newestOf(at, "regression").get(repair.regression.test.trim().replace(/\s+/g, " ").toLowerCase())?.result !== "passed") missing.push(`a passed "${repair.regression.test}"`);
  if (missing.length > 0) return { problem: `The fix at ${fix.commit.slice(0, 12)} is not proven yet. Results from other commits do not count. Still needed at that commit: ${missing.join(", ")}.` };
  return { fixCommit: fix.commit };
}
