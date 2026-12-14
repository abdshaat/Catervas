/**
 * What a task of a software factory run must prove before it may finish (MVP epic, card kcard_12eec4c01d). A task
 * finishes only with passed evidence from its current attempt for each requirement it covers, and a passed negative
 * check where it must refuse something. The final check of the whole product proves the integrated application on one
 * revision, the runnable revision: a clean install, unit and integration tests, and for each requirement a journey and
 * a negative check, all passed at that commit. A failed result at that commit, or a result from another commit, never
 * counts as proof, so a broken journey stops completion even when the unit tests pass.
 */
import type { Evidence, FactoryRun, FactoryStep } from "@catervas/core";
import type { FactoryPlan } from "./plan.js";

/** The kinds of check the integrated application needs once at the runnable revision. */
const ONCE = ["install", "unit", "integration"] as const;
/** The kinds each requirement needs at the runnable revision. */
const EACH = ["journey", "negative"] as const;

/** The newest result for each (requirement, kind) among some evidence: a later failure replaces an earlier pass. */
function newest(list: Evidence[]): Map<string, Evidence> {
  const latest = new Map<string, Evidence>();
  for (const each of [...list].sort((a, b) => a.at - b.at)) latest.set(`${each.requirementId}|${each.kind}`, each);
  return latest;
}

/** The commit the integrated application was installed from: that of the newest passed clean install of the step. */
export function runnableRevision(run: FactoryRun, step: FactoryStep): string | null {
  const installs = run.evidence.filter((each) => each.stepId === step.id && each.attempt === step.attempt && each.kind === "install" && each.result === "passed");
  return installs.sort((a, b) => b.at - a.at)[0]?.commit ?? null;
}

/**
 * Why a step may not finish yet, as a sentence for the agent, or null when its proof is complete. `final` says it is
 * the check of the whole product.
 */
export function finishProblem(run: FactoryRun, stepId: string, plan: FactoryPlan, final: boolean): string | null {
  const step = run.steps.find((each) => each.id === stepId);
  if (!step) return null;
  if (step.state !== "running") return null;
  const mine = run.evidence.filter((each) => each.stepId === step.id && each.attempt === step.attempt);
  if (!final) {
    const latest = newest(mine);
    const missing: string[] = [];
    for (const requirement of step.covers) {
      const results = [...latest.values()].filter((each) => each.requirementId === requirement);
      if (!results.some((each) => each.result === "passed")) missing.push(`a passed check of ${requirement}`);
      const failed = results.filter((each) => each.result === "failed");
      if (failed.length > 0) missing.push(`a passed repeat of the failed ${failed.map((each) => each.kind).join(" and ")} check of ${requirement}`);
    }
    const refusals = step.cardId ? (plan.refusals[step.cardId] ?? []) : [];
    if (refusals.length > 0 && !mine.some((each) => each.kind === "negative" && each.result === "passed")) {
      missing.push(`a passed negative check of what it must refuse (${refusals.slice(0, 2).join("; ")})`);
    }
    return missing.length > 0 ? `This task cannot finish yet. Record with record_evidence, for this attempt: ${missing.join(", ")}.` : null;
  }
  const commit = runnableRevision(run, step);
  if (!commit) return "The whole product cannot be checked yet. Install it from a clean copy of the repository, launch it, and record the passed result with kind install and the commit you installed.";
  const at = mine.filter((each) => each.commit === commit);
  const latest = newest(at);
  const missing: string[] = [];
  for (const kind of ONCE) if (!at.some((each) => each.kind === kind && each.result === "passed")) missing.push(`a passed ${kind} check`);
  for (const requirement of run.requirements) {
    for (const kind of EACH) {
      const result = latest.get(`${requirement.id}|${kind}`);
      if (!result) missing.push(`a passed ${kind} check of ${requirement.id}`);
      else if (result.result === "failed") missing.push(`a passed repeat of the failed ${kind} check of ${requirement.id}`);
    }
  }
  // Any failure at the runnable revision that no later pass of the same check replaced stops completion.
  const broken = [...latest.values()].filter((each) => each.result === "failed" && !EACH.includes(each.kind as (typeof EACH)[number]));
  for (const each of broken) missing.push(`a passed repeat of the failed ${each.kind} check of ${each.requirementId}`);
  if (missing.length > 0) {
    return `The whole product is not proven at the runnable revision ${commit.slice(0, 12)}. Results from other commits do not count. Still needed: ${[...new Set(missing)].join(", ")}.`;
  }
  return null;
}
