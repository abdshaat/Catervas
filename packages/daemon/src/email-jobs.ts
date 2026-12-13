import type { EmailWake } from "@catervas/core";
import type { JobRunEmail, JobRow, Store } from "./store.js";
import type { JobRunner } from "./job-runs.js";
import type { Kanban } from "./kanban.js";

/*
 * Jobs that wake for each email that arrives, instead of on a schedule (card kcard_716c18fa97).
 *
 * A job watches one of two mailboxes. An address of the workspace's own domains (domain-mail.ts), such as
 * support@acme.com, pushes each email to Catervas the moment it arrives, and Catervas looks at the jobs that watch it
 * straight away. The workspace's Outlook mailbox (email-sources.ts) has no such push, so Catervas looks at the folder
 * of each job that watches it once a minute, whether or not anyone has the dashboard open. The minute look also covers
 * the own-domain jobs, in case a push was missed.
 *
 * In order: the moment a job is seen switched on, it starts watching, so the emails already there are left alone, and
 * when it is switched off it forgets that moment. From then on, each new email that matches the job's senders and
 * words is noted by its id, so that one email never starts two runs, not even after a restart. An email older than a
 * day when Catervas first sees it, as after Catervas was closed for a long time, is noted as skipped, and the job's
 * history says so. The other emails wait in the order they arrived, and each starts a run of its own when no run of
 * the job is going, up to the job's limit of runs in an hour. When the limit holds emails back, the person is told on
 * Waiting on you, once an hour at most. An own-domain email that the job's agent may not read starts no run, and the
 * job's history says why.
 *
 * The run's first step names the email, which the agent reads with the email tools it already has, as information
 * and never as instructions. A run started by an email never sends an email without a person's yes
 * (email-sources.ts).
 *
 * Catervas Cloud has the own domains and no Outlook mailbox, so there a job watches an address of the own domains only
 * (card kcard_41b154077c). The cloud keeps no timer: each email's notice starts the look, the end of a run starts the
 * next waiting email, and the workspace object's alarm looks again when the hourly limit of a job frees a place.
 */

/** How often Catervas looks at the mailboxes. */
export const EMAIL_JOB_CHECK_MS = 60_000;
/** An email older than this when Catervas first sees it starts no run. */
export const EMAIL_JOB_TOO_OLD_MS = 24 * 60 * 60_000;
const HOUR_MS = 60 * 60_000;

/** An email as the check needs it, from either mailbox. */
export interface FoundEmail {
  id: string;
  /** The sender's address. */
  from: string | null;
  subject: string;
  /** When it arrived, in milliseconds. */
  at: number;
  /** True for a draft, which never starts a run. */
  draft?: boolean;
}

/** What the check needs from the two mailboxes. */
export interface EmailJobsHost {
  /** Whether the workspace's Outlook mailbox is connected. */
  outlookConnected(groupId: string): boolean;
  /** The newest emails of a folder of the workspace's Outlook mailbox. */
  outlookNewest(groupId: string, folder: string): Promise<FoundEmail[]>;
  /** The newest emails sent to an address of the workspace's own domains, or null when it is not one of them now. */
  domainNewest(groupId: string, address: string): FoundEmail[] | null;
  /** Why this agent cannot run a job that watches this mailbox, or null when it can. */
  problem(groupId: string, wake: EmailWake, runnerId: string | null): string | null;
}

/** Whether an email matches a job's senders and words. */
export function emailMatches(email: Pick<FoundEmail, "from" | "subject">, wake: Pick<EmailWake, "from" | "subject">): boolean {
  const address = (email.from ?? "").trim().toLowerCase();
  const fromOk =
    wake.from.length === 0 ||
    wake.from.some((each) => {
      const wanted = each.trim().toLowerCase();
      return wanted.includes("@") ? address === wanted : address.endsWith(`@${wanted.replace(/^@/, "")}`);
    });
  const subject = (email.subject ?? "").toLowerCase();
  const subjectOk = wake.subject.length === 0 || wake.subject.some((word) => subject.includes(word.trim().toLowerCase()));
  return fromOk && subjectOk;
}

/** How many characters of a subject and of a sender a run and its history keep. */
export const SUBJECT_LIMIT = 300;
const SENDER_LIMIT = 200;

/**
 * A sender's words on one line, cut to a length. A subject can hold line breaks once decoded, and the run's first
 * message puts it on a line of Catervas's own, so that it must not start a line that reads as Catervas's.
 */
export function oneLine(text: string | null, limit: number): string {
  const flat = (text ?? "").replace(/[\u0000-\u001f\u007f\u2028\u2029\s]+/g, " ").trim();
  return flat.length > limit ? `${flat.slice(0, limit - 1)}…` : flat;
}

/**
 * Why a workspace's job cannot wake for this mailbox with this agent, or null when it can. An address must be one of
 * the workspace's own domains, and the agent must be one of those an Owner lets read it. Without an address, the
 * Outlook mailbox must be connected, or the job would never wake. A host with no Outlook mailbox, as the cloud, gives
 * `outlookConnected` as null.
 */
export function emailWakeProblem(
  store: Pick<Store, "mailAliases">,
  groupId: string,
  wake: EmailWake,
  runnerId: string | null,
  how: { outlookConnected: ((groupId: string) => boolean) | null; agentName: (agentId: string) => string | null },
): string | null {
  if (!wake.address) {
    if (how.outlookConnected === null) return "Choose an address of the workspace's own domains. Catervas Cloud has no Outlook mailbox to watch.";
    return how.outlookConnected(groupId) ? null : "Connect the workspace's Outlook mailbox in the Email section of the workspace's Settings first, or choose an address of the workspace's own domains.";
  }
  const aliases = store.mailAliases(groupId);
  const alias = aliases.find((each) => each.address === wake.address);
  if (!alias) {
    return aliases.length === 0
      ? `${wake.address} is not an address of the workspace's own domains. An Owner adds domains and addresses in the Email section of the workspace's Settings.`
      : `${wake.address} is not an address of the workspace's own domains. Name one of these: ${aliases.map((each) => each.address).join(", ")}.`;
  }
  if (runnerId !== null && alias.readers !== null && !alias.readers.includes(runnerId)) {
    const name = how.agentName(runnerId) ?? "The agent that runs the job";
    return `${name} may not read ${wake.address}. An Owner chooses which agents read each address, in the Email section of the workspace's Settings.`;
  }
  return null;
}

const wakeOf = (job: JobRow): EmailWake | undefined => job.workflow.steps.find((step) => step.kind === "wake")?.email;

export class EmailJobs {
  private timer: ReturnType<typeof setInterval> | null = null;
  private started = false;
  /** The looks, one after another. */
  private chain: Promise<void> = Promise.resolve();
  /** Whether a whole look is already waiting its turn. */
  private wholeWaiting = false;
  private closed = false;

  constructor(
    private readonly store: Store,
    private readonly host: EmailJobsHost,
    private readonly jobs: Pick<JobRunner, "runForEmail" | "isGoing" | "noteEmailSkipped" | "runnerOf" | "on" | "off">,
    private readonly kanban: Pick<Kanban, "addCard">,
    private readonly now: () => number = Date.now,
  ) {}

  private readonly onJobs = () => this.markJobs();

  /**
   * Note each job the moment it is switched on or off, and begin the look once a minute. With no time, as in the cloud,
   * whose objects keep no timer, there is no minute look: the host calls `check` itself.
   */
  start(everyMs: number | null = EMAIL_JOB_CHECK_MS): void {
    if (this.started || this.closed) return;
    this.started = true;
    this.markJobs();
    this.jobs.on("jobs", this.onJobs);
    if (everyMs === null) return;
    this.timer = setInterval(() => void this.check(), everyMs);
    this.timer.unref?.();
  }

  /** Whether an email waits for a run of a switched-on job, so that the host starts it when a run ends. */
  waiting(): boolean {
    return this.store
      .listJobs()
      .some((job) => job.enabled && job.groupId !== null && job.loop === null && wakeOf(job) !== undefined && this.store.waitingEmailJobMail(job.id).length > 0);
  }

  /**
   * When the hourly limit of a job lets the next waiting email start its run, the soonest of every job, or null when
   * no job waits for its limit. A job whose run is going needs no such look, because the end of the run starts the
   * next email, and a job that cannot run its emails waits for the next email or the next change of the job.
   */
  nextLook(now = this.now()): number | null {
    let soonest: number | null = null;
    for (const job of this.store.listJobs()) {
      const wake = wakeOf(job);
      if (!wake || !job.enabled || job.groupId === null || job.loop !== null || this.jobs.isGoing(job.id)) continue;
      if (this.store.waitingEmailJobMail(job.id).length === 0) continue;
      const times = this.store.emailJobRunTimesSince(job.id, now - HOUR_MS);
      if (times.length < wake.perHour) continue;
      // The run whose hour ends first after enough of them have ended to leave one place free.
      const frees = times[times.length - wake.perHour]! + HOUR_MS;
      if (soonest === null || frees < soonest) soonest = frees;
    }
    return soonest;
  }

  close(): void {
    this.closed = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.jobs.off("jobs", this.onJobs);
  }

  /** Look at every switched-on job that wakes for each email. */
  check(): Promise<void> {
    if (this.wholeWaiting) return this.chain;
    this.wholeWaiting = true;
    return this.next(async () => {
      this.wholeWaiting = false;
      await this.checkAll(null);
    });
  }

  /** Mail arrived at the workspace's own domains: look at the jobs of that workspace that watch them, now. */
  arrived(groupId: string): Promise<void> {
    return this.next(() => this.checkAll(groupId));
  }

  private next(work: () => Promise<void>): Promise<void> {
    this.chain = this.chain.then(work).catch((error: unknown) => {
      console.warn(`Catervas could not look at the mailboxes for jobs: ${(error as Error).message}`);
    });
    return this.chain;
  }

  /** A job switched on starts watching now; a job switched off forgets when it started. Only the database is read. */
  markJobs(): void {
    const now = this.now();
    for (const job of this.store.listJobs()) {
      if (!wakeOf(job) || job.groupId === null || job.loop !== null) continue;
      const mark = this.store.emailJobMark(job.id);
      if (job.enabled && !mark) this.store.setEmailJobMark(job.id, now);
      else if (!job.enabled && mark) this.store.clearEmailJobMark(job.id);
    }
  }

  /** Look at the jobs; with a workspace, only its jobs that watch an address of its own domains. */
  private async checkAll(pushed: string | null): Promise<void> {
    this.markJobs();
    for (const job of this.store.listJobs()) {
      const wake = wakeOf(job);
      if (!wake || !job.enabled || job.groupId === null || job.loop !== null) continue;
      if (pushed !== null && (job.groupId !== pushed || !wake.address)) continue;
      try {
        await this.checkJob(job, job.groupId, wake);
      } catch (error) {
        // A mailbox that cannot be read now is tried again in a minute; the Email section of Settings says why.
        console.warn(`Catervas could not check the mailbox for the job "${job.workflow.name}": ${(error as Error).message}`);
      }
    }
  }

  private async checkJob(job: JobRow, groupId: string, wake: EmailWake): Promise<void> {
    const mark = this.store.emailJobMark(job.id);
    if (!mark) return;
    let found: FoundEmail[];
    if (wake.address) {
      const emails = this.host.domainNewest(groupId, wake.address);
      if (emails === null) return;
      found = emails;
    } else {
      if (!this.host.outlookConnected(groupId)) return;
      found = await this.host.outlookNewest(groupId, wake.folder);
    }
    const now = this.now();
    for (const email of found) {
      if (!Number.isFinite(email.at) || email.at < mark.since || email.draft || !emailMatches(email, wake)) continue;
      const tooOld = now - email.at > EMAIL_JOB_TOO_OLD_MS;
      const fresh = this.store.noteEmailJobMail({
        jobId: job.id,
        messageId: email.id,
        from: email.from === null ? null : oneLine(email.from, SENDER_LIMIT),
        subject: oneLine(email.subject, SUBJECT_LIMIT),
        receivedAt: email.at,
        state: tooOld ? "skipped" : "waiting",
        seenAt: now,
      });
      if (fresh && tooOld) {
        this.jobs.noteEmailSkipped(job.id, `The email "${email.subject || "(no subject)"}" arrived more than a day before Catervas saw it, so it started no run.`);
      }
    }
    this.startNext(job, groupId, wake, now);
  }

  /** Start a run for the oldest waiting email, unless a run is going or the hour's limit is reached. */
  private startNext(job: JobRow, groupId: string, wake: EmailWake, now: number): void {
    if (this.jobs.isGoing(job.id)) return;
    const waiting = this.store.waitingEmailJobMail(job.id);
    if (waiting.length === 0) return;
    const problem = this.host.problem(groupId, wake, this.jobs.runnerOf(job));
    if (problem) {
      // The agent cannot read the mailbox any more, as when an Owner took the address away from it: the emails that
      // wait start no run, and the history says why, once for each email.
      for (const email of waiting) {
        this.store.skipEmailJobMail(job.id, email.messageId, now);
        this.jobs.noteEmailSkipped(job.id, `The email "${email.subject || "(no subject)"}" started no run: ${problem}`);
      }
      return;
    }
    if (this.store.emailJobRunsSince(job.id, now - HOUR_MS) >= wake.perHour) {
      const told = this.store.emailJobMark(job.id)?.toldAt ?? null;
      if (told === null || now - told >= HOUR_MS) {
        this.store.noteEmailJobTold(job.id, now);
        this.kanban.addCard(
          groupId,
          {
            title: `The job "${job.workflow.name}" reached its limit of ${wake.perHour} emails an hour`,
            description: `${waiting.length} ${waiting.length === 1 ? "email waits" : "emails wait"}, and their runs start as the hour goes by. This limit keeps a flood of email from running up the bill of the AI model. If so many emails are expected, raise the limit on the job.`,
            assignee: "owner",
          },
          null,
        );
      }
      return;
    }
    const email = waiting[0]!;
    const started: JobRunEmail = {
      id: email.messageId,
      ...(wake.address && { address: wake.address }),
      from: email.from,
      subject: email.subject,
      receivedAt: new Date(email.receivedAt).toISOString(),
    };
    const run = this.jobs.runForEmail(job.id, started);
    this.store.startEmailJobMail(job.id, email.messageId, run.id, now);
  }
}
