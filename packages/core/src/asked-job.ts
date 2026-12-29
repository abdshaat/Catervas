import { JobInput, type JobStepInput } from "./job.js";
import type { Schedule } from "./workflow.js";

/*
 * A job in the words of a person: when it wakes, and what its steps do.
 */

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** When a job wakes for cards, in words, as a schedule reads: "when a card lands in To do". */
export function cardWakeWords(card: { column: string }): string {
  return `when a card lands in ${card.column}`;
}

/** When a job wakes for pull request comments, in words: "when someone comments on a pull request in catervas/website". */
export function pullRequestCommentWords(wake: { repository?: string | null }): string {
  return `when someone comments on a pull request${wake.repository ? ` in ${wake.repository}` : ""}`;
}

/** A schedule in words, such as "on weekdays at 09:00". */
export function scheduleWords(schedule: (Pick<Schedule, "days" | "time"> & { everyMinutes?: number | undefined }) | undefined | null): string {
  if (!schedule) return "no schedule";
  const days = [...new Set(schedule.days)].sort();
  const which =
    days.length === 7
      ? "every day"
      : days.join() === "1,2,3,4,5"
        ? "on weekdays"
        : days.join() === "0,6"
          ? "at weekends"
          : days.length === 0
            ? "on no day"
            : `on ${days.map((day) => DAY_NAMES[day]).join(", ")}`;
  if (schedule.everyMinutes) {
    const every = schedule.everyMinutes === 1 ? "every minute" : `every ${schedule.everyMinutes} minutes`;
    return days.length === 7 ? every : `${every}, ${which}`;
  }
  return `${which} at ${schedule.time}`;
}

/* ---------- A job that an agent asks to make or change ---------- */

const text = (value: unknown): string => (typeof value === "string" ? value : JSON.stringify(value));
const title = (name: string): string => {
  const words = name.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};
const KINDS: Record<string, string> = { task: "Task", check: "Yes-or-no question", ask: "Asks you", end: "End", note: "Note", code: "Run code" };
const WAYS = { next: "then", yes: "yes", no: "no", approve: "if you approve", reject: "if you reject", changes: "if you ask for changes" } as const;
/** An End that Catervas added, or that says nothing. */
const bareEnd = (step: JobStepInput) => step.kind === "end" && !step.title && !step.instructions;

/** The steps of a job in a numbered list, or null when they do not have the form of steps. */
function stepsInWords(given: unknown): string | null {
  const read = JobInput.shape.steps.safeParse(given);
  if (!read.success) return null;
  const ends = new Set(["end", ...read.data.filter(bareEnd).map((step) => step.key)]);
  const listed = read.data.map((step, at) => ({ step, raw: (given as Record<string, unknown>[])[at]! })).filter(({ step }) => !bareEnd(step));
  const steps = listed.map(({ step }) => step);
  const place = (key: string) => {
    const at = steps.findIndex((step) => step.key === key);
    return at >= 0 ? `step ${at + 1}` : ends.has(key) ? "the end" : key;
  };
  return listed
    .map(({ step, raw }, at) => {
      const after = steps.slice(at + 1).find((each) => each.kind !== "note");
      const usual = after ? place(after.key) : "the end";
      const ways = (Object.keys(WAYS) as (keyof typeof WAYS)[]).flatMap((way) => {
        const to = step[way];
        if (to === undefined || (way === "next" && place(to) === usual)) return [];
        return [`${WAYS[way]}: ${place(to)}${way !== "changes" && step.repeat?.includes(way) ? " in a new pass" : ""}`];
      });
      const more = [
        ...ways,
        ...(step.allowChanges && step.changes === undefined ? ["you can ask for changes"] : []),
        ...(step.timeoutMinutes !== undefined ? [`${step.timeoutMinutes} ${step.timeoutMinutes === 1 ? "minute" : "minutes"} at most`] : []),
        // What Catervas does not know is told as the agent gave it.
        ...Object.entries(raw).flatMap(([name, value]) => (Object.hasOwn(JobInput.shape.steps.element.shape, name) ? [] : [`${name}: ${JSON.stringify(value)}`])),
      ];
      return `${at + 1}. ${KINDS[step.kind] ?? step.kind}${step.title ? ` "${step.title}"` : ""}${step.instructions ? `: ${step.instructions}` : ""}${more.length > 0 ? ` (${more.join(", ")})` : ""}`;
    })
    .join("\n");
}

/** When a job wakes, or null when it says that in no known way. */
function wakeInWords(fields: Record<string, unknown>): string | null {
  if (fields.schedule !== undefined) {
    const read = JobInput.shape.schedule.safeParse(fields.schedule);
    if (!read.success || !read.data) return JSON.stringify(fields.schedule);
    const { days, time, everyMinutes } = read.data;
    return scheduleWords({ days: days as number[], time: time ?? "00:00", everyMinutes });
  }
  if (fields.card !== undefined) {
    const read = JobInput.shape.card.safeParse(fields.card);
    return read.success && read.data ? cardWakeWords(read.data) : JSON.stringify(fields.card);
  }
  if (fields.pullRequestComment === undefined) return null;
  const read = JobInput.shape.pullRequestComment.safeParse(fields.pullRequestComment);
  if (!read.success || !read.data) return JSON.stringify(fields.pullRequestComment);
  return `${pullRequestCommentWords(read.data)}${read.data.perHour === undefined ? "" : `, at most ${read.data.perHour} times in an hour`}`;
}

const TOLD = new Set(["job", "name", "schedule", "card", "pullRequestComment", "steps", "runner", "on", "effort", "model", "skills"]);

/** Each setting of a job, by the name that a person reads. */
function settingsOf(fields: Record<string, unknown>): Map<string, string> {
  const settings = new Map<string, string>();
  const add = (name: string, field: string, words: (value: unknown) => string) => fields[field] !== undefined && settings.set(name, words(fields[field]));
  add("Name", "name", text);
  const wake = wakeInWords(fields);
  if (wake !== null) settings.set("When", wake);
  add("Agent", "runner", (value) => (value === null ? "none" : text(value)));
  add("Switched on", "on", (value) => (value === true ? "yes" : value === false ? "no" : text(value)));
  add("Effort", "effort", text);
  add("Model", "model", (value) => (value === null || value === "" ? "the agent's own" : text(value)));
  add("Skills", "skills", (value) => (Array.isArray(value) ? value.map(text).join(", ") || "none" : text(value)));
  return settings;
}

/**
 * What an agent asks to make or change in a job, in plain words, with what the job is now beside each thing that
 * changes. `now` is the job that exists, in the form that an agent reads, or null when there is none. Null when the
 * call has no fields to tell. Nothing that the agent gave is left out.
 */
export function jobInWords(given: unknown, now?: Record<string, unknown> | null): string | null {
  if (typeof given !== "object" || given === null || Array.isArray(given)) return null;
  const fields = given as Record<string, unknown>;
  const lines: string[] = [];
  if (fields.job !== undefined) lines.push(now ? `Job: ${text(now.name)}` : `Job: ${text(fields.job)}${now === null ? " (Catervas finds no job of this name)" : ""}`);
  const before = now ? settingsOf(now) : new Map<string, string>();
  for (const [name, value] of settingsOf(fields)) {
    const was = now ? (before.get(name) ?? "nothing") : undefined;
    // The first line names the job already.
    if (name === "Name" && was === value) continue;
    lines.push(`${name}: ${value}${was === undefined ? "" : was === value ? " (no change)" : ` (now: ${was})`}`);
  }
  if (fields.steps !== undefined) {
    const steps = stepsInWords(fields.steps);
    const was = now ? stepsInWords(now.steps) : null;
    if (steps === null) lines.push(`Steps: ${JSON.stringify(fields.steps)}`);
    else if (was === null) lines.push("Steps:", steps);
    else if (was === steps) lines.push("Steps: no change");
    else lines.push("Steps after the change:", steps, "Steps now:", was);
  }
  for (const [name, value] of Object.entries(fields)) if (!TOLD.has(name)) lines.push(`${title(name)}: ${JSON.stringify(value)}`);
  return lines.length === 0 ? null : lines.join("\n");
}
