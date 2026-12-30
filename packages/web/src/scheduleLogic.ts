/*
 * The plain logic of the Schedule list (redesign of 20 December 2026): which group each job
 * stands in, the bars of its last runs, and the wake-ups of today for the Today strip. Kept apart from the screen so
 * that it can be tested without a browser.
 */
import { nextWake } from "@catervas/core";
import type { AgentView, JobRunBrief, JobSummary, SessionView } from "@catervas/daemon";

/** How many bars a job row shows. The daemon sends at most as many runs (RECENT_RUNS). */
export const BARS = 10;

/**
 * What a job needs from the person, if anything: a question to answer, a failed run to look at, a run whose agent did
 * not report how it went, or a fault to fix.
 */
export type Need = "question" | "failed" | "no-report" | "broken";

export interface ScheduleGroups {
  needs: { job: JobSummary; need: Need }[];
  running: JobSummary[];
  scheduled: JobSummary[];
  off: JobSummary[];
}

/** The newest of a job's last runs, or null when it never ran. */
export function newestRun(job: JobSummary): JobRunBrief | null {
  return job.recentRuns.at(-1) ?? null;
}

/** The question that a job's run asks now, with the agent that asks it, or null when it is not there. */
export function questionOf<Agent extends Pick<AgentView, "id" | "pendingPermissions">>(job: JobSummary, agents: readonly Agent[]): { agent: Agent; question: Agent["pendingPermissions"][number] } | null {
  // Each agent's program numbers its own questions, so the number alone can name a question of another agent.
  const agentId = newestRun(job)?.agentId ?? job.agent?.id;
  const agent = agents.find((each) => each.id === agentId);
  const question = agent?.pendingPermissions.find((each) => each.id === job.questionId);
  return agent && question ? { agent, question } : null;
}

/** What a switched-on job needs from the person. A switched-off job needs nothing: it waits in Switched off. */
export function needOf(job: JobSummary): Need | null {
  if (job.questionId !== null) return "question";
  if (!job.on) return null;
  if (!job.ready) return "broken";
  const newest = newestRun(job);
  // Only a run that truly failed asks for a look. A wake-up that was missed or skipped, or a run the person stopped,
  // reads as failed in `result` but needs nothing.
  if (newest && newest.state === "failed") return "failed";
  if (newest?.noReport) return "no-report";
  return null;
}

/** The four groups of the list, each in the order it shows. */
export function groupJobs(jobs: JobSummary[]): ScheduleGroups {
  const groups: ScheduleGroups = { needs: [], running: [], scheduled: [], off: [] };
  for (const job of jobs) {
    const need = needOf(job);
    if (need) groups.needs.push({ job, need });
    else if (job.lastRun.result === "running") groups.running.push(job);
    else if (job.on) groups.scheduled.push(job);
    else groups.off.push(job);
  }
  // Scheduled by the next wake-up; jobs that wake on an event, with no time, after those with one.
  groups.scheduled.sort((a, b) => (a.nextWake ?? Infinity) - (b.nextWake ?? Infinity) || a.name.localeCompare(b.name));
  groups.off.sort((a, b) => a.name.localeCompare(b.name));
  return groups;
}

/** The look of one bar: done, failed, asks you, running, a wake-up that did not run, stopped, or no run yet. */
export type Bar = "done" | "failed" | "asks" | "running" | "missed" | "stopped" | "none";

export const BAR_WORDS: Record<Bar, string> = {
  done: "Done",
  failed: "Failed",
  asks: "Asks you",
  running: "Running",
  missed: "Did not run",
  stopped: "Stopped",
  none: "No run yet",
};

export function barOf(run: JobRunBrief): Bar {
  if (run.state === "done") return "done";
  // Also while the run goes on but its agent waits for the person's Yes to a step of the work.
  if (run.state === "asking" || run.result === "waiting-for-you") return "asks";
  if (run.state === "running" || run.state === "waiting") return "running";
  if (run.state === "missed" || run.state === "skipped") return "missed";
  if (run.state === "stopped") return "stopped";
  return "failed";
}

/** The bars of a job row, oldest first, always BARS long: empty places first while it has run fewer times. */
export function barsOf(job: JobSummary): Bar[] {
  const bars = job.recentRuns.slice(-BARS).map(barOf);
  return [...Array<Bar>(BARS - bars.length).fill("none"), ...bars];
}

/** How many of its newest runs failed one after the other. */
export function failuresInARow(job: JobSummary): number {
  let count = 0;
  for (const run of [...job.recentRuns].reverse()) {
    if (run.state !== "failed") break;
    count += 1;
  }
  return count;
}

/** A mark on the Today strip: one wake-up of a job, and how its run went, or "later" while it has not come. */
export interface TodayMark {
  jobId: string;
  name: string;
  at: number;
  bar: Bar | "later";
}

export interface Today {
  /** The wake-ups of jobs that wake at set times. */
  marks: TodayMark[];
  /** The wake-ups of jobs that wake every few minutes, drawn as one thin line of ticks. */
  ticks: { at: number; bar: Bar | "later" }[];
  /** The names of the jobs that make the ticks. */
  frequent: string[];
  /** The next wake-up of any switched-on job, today or later. */
  next: { name: string; at: number } | null;
}

/** At most this many wake-ups of one job are worked out for one day, so that a job that wakes every minute stays cheap. */
const MOST_A_DAY = 1440;

/** The day that holds `now`: its first moment and the first moment of the next day. */
export function dayOf(now: number): { start: number; end: number } {
  const at = new Date(now);
  const start = new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime();
  const end = new Date(at.getFullYear(), at.getMonth(), at.getDate() + 1).getTime();
  return { start, end };
}

/** Every wake-up of a schedule from `start` to before `end`. */
export function wakesBetween(schedule: NonNullable<JobSummary["schedule"]>, start: number, end: number): number[] {
  const wakes: number[] = [];
  let from = start;
  while (wakes.length < MOST_A_DAY) {
    const next = nextWake({ days: schedule.days, time: schedule.time, ...(schedule.everyMinutes ? { everyMinutes: schedule.everyMinutes } : {}) }, new Date(from));
    if (!next || next.getTime() >= end) break;
    wakes.push(next.getTime());
    from = next.getTime() + 1000;
  }
  return wakes;
}

/** How the wake-up at `at` went: the run that began from it, up to the next wake-up, or none when it has not come. */
function barAt(job: JobSummary, at: number, until: number, now: number): Bar | "later" {
  if (at > now) return "later";
  const run = job.recentRuns.find((each) => each.at >= at - 60_000 && each.at < until);
  return run ? barOf(run) : "missed";
}

/** Today's wake-ups of every switched-on job that wakes at a time, for the Today strip. */
export function todayOf(jobs: JobSummary[], now: number): Today {
  const { start, end } = dayOf(now);
  const today: Today = { marks: [], ticks: [], frequent: [], next: null };
  for (const job of jobs) {
    if (job.nextWake !== null && (today.next === null || job.nextWake < today.next.at)) today.next = { name: job.name, at: job.nextWake };
    if (!job.on || !job.ready || !job.schedule || job.card || job.pullRequestComment) continue;
    const wakes = wakesBetween(job.schedule, start, end);
    if (wakes.length === 0) continue;
    if (job.schedule.everyMinutes) {
      today.frequent.push(job.name);
      wakes.forEach((at, index) => today.ticks.push({ at, bar: barAt(job, at, wakes[index + 1] ?? end, now) }));
    } else {
      wakes.forEach((at, index) => today.marks.push({ jobId: job.id, name: job.name, at, bar: barAt(job, at, wakes[index + 1] ?? end, now) }));
    }
  }
  today.marks.sort((a, b) => a.at - b.at);
  return today;
}

/** A time of day as the strip shows it, such as "09:30". */
export function clock(at: number): string {
  const when = new Date(at);
  return `${String(when.getHours()).padStart(2, "0")}:${String(when.getMinutes()).padStart(2, "0")}`;
}

/** How long until a moment, as "in 40 min", "in 4 h 40 min" or "in 3 days". */
export function inWords(at: number, now: number): string {
  const minutes = Math.max(0, Math.round((at - now) / 60_000));
  if (minutes < 1) return "now";
  if (minutes < 60) return `in ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `in ${hours} h${minutes % 60 ? ` ${minutes % 60} min` : ""}`;
  // The line above it already names the day, so a wake-up within two days says only the hours.
  if (hours < 48) return `in ${hours} h`;
  const { start } = dayOf(now);
  return `in ${Math.round((dayOf(at).start - start) / 86_400_000)} days`;
}

/** How long something has gone on, as "20 min" or "1 h 5 min". */
export function lengthWords(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60_000));
  if (minutes < 1) return "under a minute";
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ""}`;
}

/** What the Runs panel of one job says at the top: how many of its runs ended well, and how long one usually takes. */
export function runStats(runs: { result: string; state?: string; durationMs: number | null }[]): { done: number; counted: number; usualMs: number | null } {
  // A wake-up that was missed or skipped never ran, so it is not counted either way.
  const counted = runs.filter((run) => run.result !== "running" && run.result !== "waiting-for-you" && run.state !== "missed" && run.state !== "skipped");
  const done = counted.filter((run) => run.result === "done");
  const lengths = done.map((run) => run.durationMs).filter((ms): ms is number => ms !== null).sort((a, b) => a - b);
  const usualMs = lengths.length === 0 ? null : lengths[Math.floor((lengths.length - 1) / 2)]!;
  return { done: done.length, counted: counted.length, usualMs };
}

/** Where a run stands or ended, under its result: the step it is at. Null for a run that is done, or that reached no step. */
export function runStepWords(run: Pick<JobRunBrief, "result" | "atStep">): string | null {
  if (!run.atStep || run.result === "done") return null;
  const step = `step ${run.atStep.number}: ${run.atStep.label}`;
  if (run.result === "running") return `Now at ${step}`;
  if (run.result === "waiting-for-you") return `Waits for you at ${step}`;
  return `Ended at ${step}`;
}

/** How many of the finished runs ended well, such as "3 of 4". Null while no run has finished. */
export function finishedWords(stats: { done: number; counted: number }): string | null {
  return stats.counted === 0 ? null : `${stats.done} of ${stats.counted}`;
}

/** A conversation in which an agent writes a job or a loop that is not made yet. */
export interface InMaking {
  agentId: string;
  agentName: string;
  sessionId: string;
  status: SessionView["status"];
}

/** The conversations in which these agents write a job, or a loop, that is not made yet, the newest first. */
export function makingOf(kind: "job" | "loop", agents: readonly Pick<AgentView, "id" | "name">[], sessions: Record<string, SessionView[] | undefined>): InMaking[] {
  return agents
    .flatMap((agent) => (sessions[agent.id] ?? []).filter((session) => session.making === kind).map((session) => ({ agent, session })))
    .sort((a, b) => b.session.createdAt - a.session.createdAt)
    .map(({ agent, session }) => ({ agentId: agent.id, agentName: agent.name, sessionId: session.id, status: session.status }));
}
