import { describeWorkflow, type JobStepInput } from "@catervas/core";
import { parseJobSave, type JobBook } from "./job-book.js";
import type { Store } from "./store.js";
import type { Secrets } from "./vault.js";

/*
 * Visibility left Catervas (owner, 13 December 2026). The jobs it owned stay, so that nothing disappears, but nothing
 * runs by surprise either: the step of the database's layout that dropped Visibility's tables switched them off and
 * kept their ids in `jobs_from_visibility`. At each start, before any job can run, each such job is given to its
 * workspace's first agent, with a note on it that says to check its steps, because they may call Visibility's tools.
 * It runs in code, not in that step, because only code knows a workspace's agents: in the cloud they live elsewhere.
 */

/** The note each job that belonged to Visibility is given. */
export const VISIBILITY_LEFT_NOTE = "Visibility left Catervas. Check the steps before you switch this job on.";

/** The key of that note among the job's steps. */
const NOTE_KEY = "visibility-left";

/**
 * Hand over every job that belonged to Visibility and waits: to the workspace's first agent (or the agent it had,
 * when the workspace has none), switched off, with the note. A job that cannot be saved with the note stays switched
 * off, and the error goes in the log. Gives the number handed over.
 */
export function handOverJobsFromVisibility(store: Store, book: JobBook, members: (groupId: string) => { id: string }[]): number {
  let handed = 0;
  for (const { jobId, groupId } of store.jobsFromVisibility()) {
    const job = store.getJob(jobId);
    if (job) {
      try {
        const described = describeWorkflow(job.workflow);
        const noted = described.steps.some((step) => step.kind === "note" && step.instructions === VISIBILITY_LEFT_NOTE);
        const note: JobStepInput = { key: NOTE_KEY, kind: "note", title: "Visibility left", instructions: VISIBILITY_LEFT_NOTE };
        const steps = noted ? described.steps : [...described.steps, note];
        const runner = members(groupId)[0]?.id ?? job.workflow.runnerId ?? null;
        store.setJobEnabled(jobId, false, Date.now());
        book.save(jobId, parseJobSave({ ...described, steps, runner }));
        handed++;
      } catch (error) {
        store.setJobEnabled(jobId, false, Date.now());
        console.error(`Catervas could not give the job "${job.workflow.name}" (${jobId}), which belonged to Visibility, its note: ${(error as Error).message}. It stays switched off.`);
      }
    }
    store.forgetJobFromVisibility(jobId);
  }
  return handed;
}

/**
 * Forget the secrets Visibility kept for a workspace: its OpenRouter key, each person's WordPress password and, in
 * the cloud, the sign-ins it had under way. All its saved data goes with it (owner, 13 December 2026). The old
 * Search Console sign-in is not among them: it sits under the connector's name, for the one-time copy.
 */
export function forgetVisibilitySecrets(secrets: Secrets, groupId: string): void {
  secrets.removePrefix(`agent/${groupId}/visibility/`);
  secrets.removePrefix("visibility-pending/");
}
