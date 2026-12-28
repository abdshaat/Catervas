import { z } from "zod";
import {
  CardWake,
  EVERY_MINUTES,
  PullRequestCommentWake,
  exitsOf,
  STEP_NAMES,
  Workflow,
  WORKFLOW_LIMITS,
  type LinkExit,
  type StepKind,
  type WorkflowLink,
  type WorkflowStep,
} from "./workflow.js";

/**
 * A job described in words and lists: what an agent gives Catervas when the person asks it, in a chat, to set up a
 * job. Catervas turns it into a workflow, and turns a workflow back into this form so that an agent can read and
 * change it.
 */

/**
 * The place and size that every saved job and step has. Jobs were once drawn on a whiteboard. Nothing reads these
 * numbers any more, but an older Catervas, to which an update can go back, refuses a job without them.
 */
const NO_PLACE = { x: 0, y: 0, width: 200, height: 72 } as const;

const DAY_NAMES = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

/** A day of the week, as a number (0 is Sunday) or a name such as "monday" or "mon". */
const Day = z.union([
  z.number().int().min(0).max(6),
  z.string().transform((value, context) => {
    const word = value.trim().toLowerCase();
    const index = word.length >= 3 ? DAY_NAMES.findIndex((name) => name.startsWith(word)) : -1;
    if (index === -1) {
      context.addIssue({ code: "custom", message: `"${value}" is not a day of the week.` });
      return z.NEVER;
    }
    return index;
  }),
]);

/** The words that stand for several days at once. */
const DAY_GROUPS: Record<string, number[]> = {
  "every day": [0, 1, 2, 3, 4, 5, 6],
  daily: [0, 1, 2, 3, 4, 5, 6],
  weekdays: [1, 2, 3, 4, 5],
  weekends: [0, 6],
};

const JobKey = z.string().trim().min(1, "Every step needs a key.").max(40);

export const JobStepInput = z.object({
  key: JobKey,
  /** "health" (Check health) is made only by Catervas, from a maintenance policy; a job sent with one is refused. */
  kind: z.enum(["task", "check", "ask", "end", "note", "code", "health"]),
  title: z.string().max(200).optional(),
  /** What the agent is told or asked; for Run code, the code itself, which a shell runs in the project folder. */
  instructions: z.string().max(WORKFLOW_LIMITS.text).optional(),
  /** Only for Run code: the most minutes the code may run. */
  timeoutMinutes: z.number().int().min(1).max(240).optional(),
  allowChanges: z.boolean().optional(),
  next: JobKey.optional(),
  yes: JobKey.optional(),
  no: JobKey.optional(),
  approve: JobKey.optional(),
  reject: JobKey.optional(),
  changes: JobKey.optional(),
  /** The ways out whose arrows are Repeat arrows, such as ["no"]. */
  repeat: z.array(z.enum(["next", "yes", "no", "approve", "reject"])).optional(),
});
export type JobStepInput = z.infer<typeof JobStepInput>;

export const JobInput = z.object({
  name: z.string().trim().min(1, "Give the job a name.").max(WORKFLOW_LIMITS.name),
  /** When it wakes up: on these days at this time. Left out when it wakes each time a card lands in a column instead. */
  schedule: z.object({
    days: z.union([z.array(Day).max(7), z.string()]).transform((value, context) => {
      if (Array.isArray(value)) return [...new Set(value)].sort();
      const key = value.trim().toLowerCase();
      if (Object.hasOwn(DAY_GROUPS, key)) return [...DAY_GROUPS[key]!];
      const one = Day.safeParse(value);
      if (one.success) return [one.data as number];
      context.addIssue({ code: "custom", message: `"${value}" is not a day, "every day", "weekdays" or "weekends".` });
      return z.NEVER;
    }),
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "A time is written as hours and minutes on a 24-hour clock, such as 07:00.").optional(),
    /** Instead of a time: wake every this many minutes on those days. Only for a job made of Run code steps. */
    everyMinutes: z.number().int().min(EVERY_MINUTES.min).max(EVERY_MINUTES.max).optional(),
  }).refine((schedule) => schedule.time !== undefined || schedule.everyMinutes !== undefined, {
    message: 'Give the schedule a "time", such as 07:00, or "everyMinutes", such as 5.',
  }).optional(),
  /** Instead of a schedule: wake up each time a card lands in this column of the workspace's board. */
  card: CardWake.optional(),
  /** Instead of a schedule: wake up each time someone comments on a pull request of the workspace's repositories. */
  pullRequestComment: PullRequestCommentWake.optional(),
  steps: z.array(JobStepInput).min(1, "A job needs at least one step after it wakes up.").max(WORKFLOW_LIMITS.steps - 2),
});
export type JobInput = z.infer<typeof JobInput>;

/** The ways a job can wake up, each named by its field: one of them, never two. */
export const WAKE_CHOICES = 'Give one of "schedule" (days and a time) or "pullRequestComment" (a pull request comment).';

/** When a job's words say it wakes up. */
export function wakeOf(
  input: JobInput,
): { schedule: { days: number[]; time: string; everyMinutes?: number } } | { card: CardWake } | { pullRequestComment: PullRequestCommentWake } {
  const given = [input.schedule, input.card, input.pullRequestComment].filter((each) => each !== undefined).length;
  if (given > 1) throw new Error(`A job wakes up in one way only. ${WAKE_CHOICES}`);
  // The board left Catervas with threads (19 December 2026), so no job wakes when a card lands in a column.
  if (input.card) throw new Error(`The board left Catervas, so a job cannot wake when a card lands in a column. ${WAKE_CHOICES}`);
  if (input.pullRequestComment) return { pullRequestComment: input.pullRequestComment };
  if (input.schedule) {
    const { days, time, everyMinutes } = input.schedule;
    return { schedule: { days: days as number[], time: time ?? "00:00", ...(everyMinutes !== undefined && { everyMinutes }) } };
  }
  throw new Error(`Say when the job wakes up. ${WAKE_CHOICES}`);
}

/** The key that stands for an End Catervas adds by itself, when no step has that key. */
export const END_KEY = "end";

/**
 * Turn a job described in words into a workflow. The Wake up step is added by
 * Catervas and leads to the first step listed. A Task with no "next" goes on to the
 * step listed after it, or to an End when it is the last. Pointing at "end",
 * when no step has that key, points at an End that Catervas adds. Throws an Error
 * with a sentence for the agent when the description makes no workflow at all;
 * whether the workflow is ready to run is for `checkWorkflow` to say.
 *
 * `newId` makes an id for each step and arrow; `own` is the job's own id and the agent that runs it.
 */
export function buildWorkflow(
  input: JobInput,
  own: { id: string; runnerId: string | null },
  newId: (prefix: "s" | "l") => string,
): Workflow {
  const listed = input.steps;
  const seen = new Set<string>();
  for (const step of listed) {
    if (seen.has(step.key)) throw new Error(`Two steps have the key "${step.key}". Give each step a key of its own.`);
    seen.add(step.key);
  }
  const ids = new Map<string, string>();
  const steps: WorkflowStep[] = [];
  const make = (kind: StepKind, title: string, instructions = "", allowChanges = false, timeoutMinutes?: number): WorkflowStep => ({
    id: newId("s"),
    kind,
    ...NO_PLACE,
    title,
    instructions,
    allowChanges: kind === "ask" && allowChanges,
    ...(kind === "code" && timeoutMinutes !== undefined && { timeoutMinutes }),
    agentId: null,
  });

  const wake = { ...make("wake", ""), ...wakeOf(input) };
  steps.push(wake);
  for (const each of listed) {
    // Code keeps its own spacing: only the empty lines around it go.
    const words = each.kind === "code" ? (each.instructions ?? "").replace(/^\s*\n/, "").trimEnd() : (each.instructions?.trim() ?? "");
    const step = make(each.kind, each.title?.trim() ?? "", words, each.allowChanges ?? false, each.timeoutMinutes);
    ids.set(each.key, step.id);
    steps.push(step);
  }
  let addedEnd: WorkflowStep | null = null;
  const target = (key: string, from: string): string => {
    const id = ids.get(key);
    if (id) return id;
    if (key.toLowerCase() === END_KEY) {
      if (!addedEnd) {
        addedEnd = make("end", "");
        steps.push(addedEnd);
      }
      return addedEnd.id;
    }
    throw new Error(`"${from}" points to "${key}", but no step has that key.`);
  };

  const links: WorkflowLink[] = [];
  const link = (from: string, to: string, exit: LinkExit, repeat = false) =>
    links.push({ id: newId("l"), from, to, exit, repeat });
  const flow = listed.filter((step) => step.kind !== "note");
  if (flow.length === 0) throw new Error("A job needs at least one step that is not a note.");
  link(wake.id, ids.get(flow[0]!.key)!, "next");

  flow.forEach((each, index) => {
    const step = steps.find((one) => one.id === ids.get(each.key))!;
    const exits = exitsOf(step);
    const repeat = new Set(each.repeat ?? []);
    for (const exit of ["next", "yes", "no", "approve", "reject", "changes"] as const) {
      if (each[exit] !== undefined && !exits.includes(exit)) {
        const kind = STEP_NAMES[step.kind];
        const why =
          exit === "changes" && step.kind === "ask"
            ? `set "allowChanges" to true on "${each.key}" to give it a "changes" way out`
            : `a ${kind} step's ways out are ${exits.length === 0 ? "none: it finishes the run" : exits.map((one) => `"${one}"`).join(" and ")}`;
        throw new Error(`"${each.key}" has no way out called "${exit}": ${why}.`);
      }
    }
    for (const exit of exits) {
      let to = each[exit];
      if (to === undefined && exit === "next") {
        // A Task with nothing said goes on to the step listed after it, or ends.
        to = flow[index + 1]?.key ?? END_KEY;
      }
      if (to === undefined) continue;
      link(step.id, target(to, each.key), exit, exit !== "changes" && repeat.has(exit));
    }
  });

  return Workflow.parse({ id: own.id, name: input.name, ...NO_PLACE, runnerId: own.runnerId, steps, links });
}

/**
 * A workflow in the form an agent reads and writes: the same form
 * `buildWorkflow` takes, with each step's key being its id. The
 * first step listed is the one Wake up leads to, so that giving the result
 * back unchanged makes the same job.
 */
export function describeWorkflow(workflow: Workflow): JobInput {
  const wake = workflow.steps.find((step) => step.kind === "wake");
  const first = wake ? workflow.links.find((link) => link.from === wake.id && link.exit === "next")?.to : undefined;
  const others = workflow.steps.filter((step) => step.kind !== "wake");
  const ordered = [...others.filter((step) => step.id === first), ...others.filter((step) => step.id !== first)];
  return {
    name: workflow.name,
    ...(wake?.card
      ? { card: wake.card }
      : wake?.pullRequestComment
        ? { pullRequestComment: wake.pullRequestComment }
        : wake?.schedule?.everyMinutes
            ? { schedule: { days: wake.schedule.days, everyMinutes: wake.schedule.everyMinutes } }
            : { schedule: { days: wake?.schedule?.days ?? [], time: wake?.schedule?.time ?? "07:00" } }),
    steps: ordered.map((step) => {
      const out: JobStepInput = { key: step.id, kind: step.kind as JobStepInput["kind"] };
      if (step.title) out.title = step.title;
      if (step.instructions) out.instructions = step.instructions;
      if (step.kind === "ask") out.allowChanges = step.allowChanges;
      if (step.kind === "code" && step.timeoutMinutes !== undefined) out.timeoutMinutes = step.timeoutMinutes;
      const repeat: NonNullable<JobStepInput["repeat"]> = [];
      for (const link of workflow.links.filter((each) => each.from === step.id)) {
        out[link.exit] = link.to;
        if (link.repeat && link.exit !== "changes") repeat.push(link.exit);
      }
      if (repeat.length > 0) out.repeat = repeat;
      return out;
    }),
  };
}
