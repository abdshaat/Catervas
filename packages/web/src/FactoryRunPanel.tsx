/**
 * The software factory run of an epic, on the epic's card (MVP epic, card kcard_71575f749a): where the run stands in
 * words, a proof line of the requirements with passed evidence, the approved scope, each task's step, the evidence
 * of each requirement and the result. Stop cancels the run; the epic's own Pause pauses it. It follows the design
 * system "Catervas · Factory MVP": a status always has words, the proof line never estimates time, and a run shows
 * success only once it is delivered, with "open" or "merged" and never "deployed" without a deployment's proof.
 */
import { useEffect, useState } from "react";
import type { FactoryRun } from "@catervas/core";
import { store } from "./store";
import { ConfirmButton } from "./ui";

const FINAL = "check the whole product";

/** The run's state in words, for the person. */
export function runStateWords(run: FactoryRun): { words: string; tone: "pass" | "wait" | "quiet" } {
  const failed = run.steps.find((step) => step.state === "failed");
  switch (run.state) {
    case "delivered": {
      const pr = run.operations.find((each) => each.startsWith("deliver:"))?.split(":")[1];
      return { words: `Delivered${pr ? ` as pull request ${pr}` : ""}. Read the run report for where it is; it is not deployed unless the report says so.`, tone: "pass" };
    }
    case "verifying":
      return { words: "Every task is verified. Cato checks the whole product now.", tone: "quiet" };
    case "executing":
      return { words: "Cato works through the tasks in order.", tone: "quiet" };
    case "paused":
      return { words: "Paused. Press Start again on the epic to go on, without a new approval.", tone: "wait" };
    case "blocked":
      return { words: "Waiting on you: Cato needs something only a person can give. Look in Waiting on you.", tone: "wait" };
    case "failed":
      return { words: `Stopped as failed${failed ? `: "${failed.title}" failed ${failed.attempt} times, the most the approval allows` : ""}.`, tone: "wait" };
    case "cancelled":
      return { words: "Stopped. No task is given out.", tone: "wait" };
    default:
      return { words: `The run is ${run.state}.`, tone: "quiet" };
  }
}

const STEP_WORDS: Record<string, string> = { waiting: "Waiting", running: "In work", verified: "Verified", failed: "Failed, given out again", skipped: "Done before the run" };

/** The requirements that passed evidence covers, out of all of them. */
export function proofCounts(run: FactoryRun): { covered: string[]; total: number } {
  const covered = run.requirements.filter((requirement) => run.evidence.some((each) => each.requirementId === requirement.id && each.result === "passed")).map((each) => each.id);
  return { covered, total: run.requirements.length };
}

export function FactoryRunPanel({ groupId, epicId }: { groupId: string; epicId: string }) {
  const [run, setRun] = useState<FactoryRun | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const load = () => void store.factoryRunOf(groupId, epicId).then((found) => live && setRun(found));
    load();
    // The run moves as Cato works, so the card reads it again while it is open.
    const every = setInterval(load, 10_000);
    return () => {
      live = false;
      clearInterval(every);
    };
  }, [groupId, epicId]);
  if (!run || !run.approval) return null;
  const state = runStateWords(run);
  const proof = proofCounts(run);
  const ended = ["delivered", "failed", "cancelled"].includes(run.state);
  const report = run.operations.find((each) => each.startsWith("report:"))?.slice("report:".length);
  const tone = state.tone === "pass" ? "text-run-ink" : state.tone === "wait" ? "text-wait-ink" : "text-ink-2";
  return (
    <section aria-label="Software factory run" className="space-y-3 rounded-md border border-line p-3 text-[13px]">
      <div className="flex flex-wrap items-start gap-2">
        <p className={`min-w-0 flex-1 font-medium ${tone}`} role="status">
          {state.words}
        </p>
        {!ended && (
          <ConfirmButton dense variant="danger" confirmLabel="Stop the run" question="The run ends for good, and no task is given out. A new run needs a new approval." onConfirm={() => void store.stopFactoryRun(groupId, epicId).then((answer) => ("error" in answer ? setRefused(answer.error) : setRun(answer.run)))}>
            Stop
          </ConfirmButton>
        )}
      </div>
      {refused && (
        <p role="alert" className="rounded-md bg-wait-soft px-2 py-1.5 text-wait-ink">
          {refused}
        </p>
      )}

      <div>
        <p className="mb-1.5 text-ink-3">
          Requirements with passed evidence · {proof.covered.length} of {proof.total}
        </p>
        <div className="flex gap-1" aria-hidden>
          {run.requirements.map((requirement) => (
            <i key={requirement.id} className={`h-1.5 flex-1 rounded-full ${proof.covered.includes(requirement.id) ? "bg-run" : "bg-line"}`} />
          ))}
        </div>
      </div>

      <dl className="grid grid-cols-[max-content_1fr] gap-x-3 gap-y-1 text-ink-2">
        <dt className="text-ink-3">Spec</dt>
        <dd>Revision {run.approval.specRevision} as approved</dd>
        <dt className="text-ink-3">Code</dt>
        <dd className="break-all">
          {run.approval.repository}, into {run.approval.branch}
        </dd>
        <dt className="text-ink-3">Tests</dt>
        <dd className="font-mono text-[12px] break-all">{run.approval.tests.join(" · ")}</dd>
        <dt className="text-ink-3">May</dt>
        <dd>{run.approval.operations.length > 0 ? run.approval.operations.join(", ") : "nothing beyond its own branch"}</dd>
        <dt className="text-ink-3">Budget</dt>
        <dd>{run.approval.budgetCents === null ? "None set" : `${(run.approval.budgetCents / 100).toFixed(2)} US dollars`}</dd>
      </dl>

      <ol className="divide-y divide-line rounded-md border border-line">
        {run.steps.map((step) => (
          <li key={step.id} className="flex items-center gap-2 px-2 py-1.5">
            <span className="min-w-0 flex-1 truncate">{step.title}</span>
            <span className={step.state === "verified" ? "text-run-ink" : step.state === "failed" ? "text-wait-ink" : "text-ink-3"}>
              {ended && (step.state === "running" || step.state === "waiting") ? "Stopped" : (STEP_WORDS[step.state] ?? step.state)}
              {step.attempt > 1 ? ` · attempt ${step.attempt}` : ""}
            </span>
          </li>
        ))}
      </ol>

      <details>
        <summary className="cursor-pointer text-ink-2">Evidence of each requirement</summary>
        <ul className="mt-2 space-y-2">
          {run.requirements.map((requirement) => {
            const found = run.evidence.filter((each) => each.requirementId === requirement.id);
            return (
              <li key={requirement.id}>
                <p className="font-medium">
                  {requirement.id} · {requirement.text}
                </p>
                {found.length === 0 ? (
                  <p className="text-ink-3">No evidence yet.</p>
                ) : (
                  <ul className="text-ink-2">
                    {found.map((each) => (
                      <li key={each.id}>
                        <span className={each.result === "passed" ? "text-run-ink" : "text-wait-ink"}>{each.result === "passed" ? "Passed" : "Failed"}</span> · {each.kind} at{" "}
                        <span className="font-mono text-[12px]">{each.commit.slice(0, 7)}</span> · {each.summary}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      </details>

      {report && (
        <button className="text-ink-2 underline underline-offset-2" onClick={() => store.showItem(groupId, report)}>
          Open the run report
        </button>
      )}
      {!ended && run.steps.some((step) => step.title.trim().toLowerCase() === FINAL && step.state === "verified") && <p className="text-ink-3">The whole product passed its final check. Delivery follows.</p>}
    </section>
  );
}
