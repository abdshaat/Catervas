import { describeWorkflow, type JobStepInput } from "@catervas/core";
import { parseJobSave, type JobBook } from "./job-book.js";
import type { Store } from "./store.js";
import type { Secrets } from "./vault.js";

/*
 * Email left Catervas (owner, 16 December 2026: "This product is intended to be a pure software factory rather than
 * personal assistance. Catervas agents will not be able to read or write emails."). The owner chose that all the
 * mail Catervas kept goes, with no copy. The step of the database's layout that dropped the mail tables switched off
 * each job that woke when an email arrived and kept its id in `jobs_from_email`. At each start, before any job can
 * run, each such job loses the email from its wake-up, so that it has no time to wake, and gets a note that says so.
 * It runs in code, not in that step, because only code reads and writes a job's steps.
 *
 * Personal email, a mailbox of one person for one agent, came on 20 December 2026 and left a week later (owner,
 * 27 December 2026: "catervas will provide no email connection of its own").
 */

/** The note each job that woke when an email arrived is given. */
export const EMAIL_LEFT_NOTE =
  "Email left Catervas, so this job no longer wakes when an email arrives. Give it a schedule or a column of the board before you switch it on.";

/** The key of that note among the job's steps. */
const NOTE_KEY = "email-left";

/**
 * Give every job that woke when an email arrived its note, switched off and with no time to wake. A job that cannot be
 * saved with the note stays switched off, and the error goes in the log. Gives the number of jobs changed.
 */
export function noteJobsFromEmail(store: Store, book: JobBook): number {
  let noted = 0;
  for (const { jobId } of store.jobsFromEmail()) {
    const job = store.getJob(jobId);
    if (job) {
      try {
        // The stored wake-up's email is no part of a job any more, so it is read as a schedule with no days.
        const described = describeWorkflow(job.workflow);
        const hasNote = described.steps.some((step) => step.kind === "note" && step.instructions === EMAIL_LEFT_NOTE);
        const note: JobStepInput = { key: NOTE_KEY, kind: "note", title: "Email left", instructions: EMAIL_LEFT_NOTE };
        const steps = hasNote ? described.steps : [...described.steps, note];
        store.setJobEnabled(jobId, false, Date.now());
        // With no day to wake on, the job is not ready to run, so it is kept as it is, switched off, until a person
        // gives it a schedule or a column.
        book.save(jobId, parseJobSave({ ...described, steps, runner: job.workflow.runnerId ?? null }), undefined, { unready: true });
        noted++;
      } catch (error) {
        store.setJobEnabled(jobId, false, Date.now());
        console.error(`Catervas could not give the job "${job.workflow.name}" (${jobId}), which woke when an email arrived, its note: ${(error as Error).message}. It stays switched off.`);
      }
    }
    store.forgetJobFromEmail(jobId);
  }
  return noted;
}

/**
 * Forget a workspace's mail sign-ins and keys: the Outlook mailbox's sign-in and settings, the Cloudflare sign-in for
 * its own domains, and the key and push token of its mailbox at the Catervas mail Worker.
 */
export function forgetEmailSecrets(secrets: Secrets, groupId: string): void {
  secrets.removePrefix(`agent/${groupId}/connector/email-outlook/`);
  secrets.removePrefix(`agent/${groupId}/connector/email-cloudflare/`);
  secrets.removePrefix(`group/${groupId}/mail-box/`);
}

/** Where Catervas noted that chats of an agent held unsent emails. */
export const mailDraftsKey = (agentId: string): string => `mail-drafts/${agentId}`;

/**
 * Forget an agent's part of Personal email: its Gmail and Outlook sign-ins, the person's own mail app with its secret,
 * and the emails that the agent wrote and nobody sent. Their texts are still in the chat, in the agent's calls.
 */
export function forgetPersonalMail(secrets: Secrets, agentId: string): void {
  secrets.removePrefix(`agent/${agentId}/personal-mail/`);
  secrets.removePrefix(`agent/${agentId}/mail-drafts/`);
}
