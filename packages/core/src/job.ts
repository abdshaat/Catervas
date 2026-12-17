import { z } from "zod";
import type { BoardDoc, BoardSide } from "./board.js";
import {
  CardWake,
  EmailWake,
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
 * A job described in words and lists rather than drawn: what an agent gives
 * Catervas when the person asks it, in a chat, to set up a job. Catervas turns it into a
 * workflow on a whiteboard, laying the steps out itself, and turns a workflow
 * back into this form so that an agent can read and change it.
 */

/** How big a new step of each kind is on the board. */
export const STEP_SIZE: Record<StepKind, { width: number; height: number }> = {
  wake: { width: 200, height: 52 },
  task: { width: 220, height: 72 },
  check: { width: 220, height: 96 },
  ask: { width: 220, height: 72 },
  end: { width: 160, height: 48 },
  note: { width: 200, height: 90 },
  code: { width: 220, height: 72 },
  health: { width: 220, height: 72 },
};

/** The space between a workflow's frame and its steps, and below its title bar. */
export const FRAME_PAD = { side: 40, top: 64, bottom: 40 } as const;

/** Anything with a place and a size on the board. */
export type Box = { x: number; y: number; width: number; height: number };

/**
 * The sides an arrow should leave from and arrive at, so that it takes the
 * short way between two things: side by side, it joins their facing sides;
 * one above the other, their top and bottom.
 */
export function facingSides(from: Box, to: Box): { fromSide: BoardSide; toSide: BoardSide } {
  const dx = to.x + to.width / 2 - (from.x + from.width / 2);
  const dy = to.y + to.height / 2 - (from.y + from.height / 2);
  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0 ? { fromSide: "right", toSide: "left" } : { fromSide: "left", toSide: "right" };
  }
  return dy >= 0 ? { fromSide: "bottom", toSide: "top" } : { fromSide: "top", toSide: "bottom" };
}

/**
 * The sides a workflow arrow joins. An arrow that points back up to a step
 * above it, as a Repeat or an Ask for changes arrow does, leaves and arrives on
 * the left, so that it goes round the column of steps instead of through it.
 */
export function linkSides(from: Box, to: Box): { fromSide: BoardSide; toSide: BoardSide } {
  if (to.y + to.height <= from.y) return { fromSide: "left", toSide: "left" };
  return facingSides(from, to);
}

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
      const group = DAY_GROUPS[value.trim().toLowerCase()];
      if (group) return group;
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
  /** Instead of a schedule: wake up for each email that arrives in the workspace's mailbox. */
  email: EmailWake.optional(),
  steps: z.array(JobStepInput).min(1, "A job needs at least one step after it wakes up.").max(WORKFLOW_LIMITS.steps - 2),
});
export type JobInput = z.infer<typeof JobInput>;

/** The ways a job can wake up, each named by its field: one of them, never two. */
export const WAKE_CHOICES = 'Give one of "schedule" (days and a time), "card" (the column a card lands in), "pullRequestComment" (a pull request comment) or "email" (an email that arrives).';

/** When a job's words say it wakes up. */
export function wakeOf(
  input: JobInput,
): { schedule: { days: number[]; time: string; everyMinutes?: number } } | { card: CardWake } | { pullRequestComment: PullRequestCommentWake } | { email: EmailWake } {
  const given = [input.schedule, input.card, input.pullRequestComment, input.email].filter((each) => each !== undefined).length;
  if (given > 1) throw new Error(`A job wakes up in one way only. ${WAKE_CHOICES}`);
  if (input.card) return { card: input.card };
  if (input.pullRequestComment) return { pullRequestComment: input.pullRequestComment };
  if (input.email) return { email: input.email };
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
 * with a sentence for the agent when the description cannot be drawn at all;
 * whether the drawing is ready to run is for `checkWorkflow` to say.
 *
 * `newId` makes an id for each step and arrow; the frame keeps `frame`'s id and place.
 */
export function buildWorkflow(
  input: JobInput,
  frame: { id: string; x: number; y: number; runnerId: string | null; needs?: string[] },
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
    x: 0,
    y: 0,
    ...STEP_SIZE[kind],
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
    const words = each.kind === "code" ? (each.instructions ?? "").replace(/^\s*\n|\s+$/g, "") : (each.instructions?.trim() ?? "");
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

  const laid = layout(steps, links);
  return Workflow.parse({
    id: frame.id,
    name: input.name,
    x: frame.x,
    y: frame.y,
    width: laid.width,
    height: laid.height,
    runnerId: frame.runnerId,
    needs: frame.needs ?? [],
    steps: laid.steps,
    links: laid.links,
  });
}

/**
 * Place the steps of a workflow in rows, top to bottom in the order a run
 * goes through them. Each step goes one row below the lowest step that leads
 * to it. A Check's or an Ask a person's second way out starts a column to the
 * right, so the two paths stand side by side, as they do when drawn by hand.
 * Notes go in a row of their own at the bottom.
 */
function layout(steps: WorkflowStep[], links: WorkflowLink[]): { steps: WorkflowStep[]; links: WorkflowLink[]; width: number; height: number } {
  const forward = links.filter((link) => !link.repeat && link.exit !== "changes");
  const byId = new Map(steps.map((step) => [step.id, step]));
  const row = new Map<string, number>();
  const column = new Map<string, number>();
  const wake = steps[0]!;
  row.set(wake.id, 0);
  column.set(wake.id, 0);
  // Push each step below everything that leads to it. A drawing with a circle
  // in it would push for ever, so stop after as many rounds as there are steps;
  // the check will then refuse the circle.
  for (let round = 0; round < steps.length; round++) {
    let moved = false;
    for (const link of forward) {
      const from = row.get(link.from);
      if (from === undefined) continue;
      if ((row.get(link.to) ?? -1) < from + 1) {
        row.set(link.to, from + 1);
        moved = true;
      }
    }
    if (!moved) break;
  }
  // Columns follow the order of the ways out, in the order the run reaches the steps.
  const queue = [wake.id];
  const visited = new Set(queue);
  while (queue.length > 0) {
    const id = queue.shift()!;
    const from = byId.get(id)!;
    const exits = exitsOf(from);
    for (const link of forward.filter((each) => each.from === id)) {
      if (!column.has(link.to)) column.set(link.to, column.get(id)! + Math.max(0, exits.indexOf(link.exit)));
      if (!visited.has(link.to)) {
        visited.add(link.to);
        queue.push(link.to);
      }
    }
  }
  const lastRow = Math.max(0, ...row.values());
  const notes = steps.filter((step) => step.kind === "note");
  let noteColumn = 0;
  for (const step of steps) {
    if (step.kind === "note") {
      row.set(step.id, lastRow + 1);
      column.set(step.id, noteColumn++);
    } else if (!row.has(step.id)) {
      // Not reached from Wake up: put it below the rest, where the check will point it out.
      row.set(step.id, lastRow + 1 + (notes.length > 0 ? 1 : 0));
      column.set(step.id, 0);
    }
  }
  // Two steps in the same row and column: move the later one right.
  const taken = new Set<string>();
  for (const step of steps) {
    let col = column.get(step.id) ?? 0;
    while (taken.has(`${row.get(step.id)}/${col}`)) col++;
    column.set(step.id, col);
    taken.add(`${row.get(step.id)}/${col}`);
  }

  const columnWidth = 220;
  const gap = 40;
  const rows = Math.max(...row.values()) + 1;
  const rowTop: number[] = [];
  let top = FRAME_PAD.top;
  for (let index = 0; index < rows; index++) {
    rowTop.push(top);
    const tallest = Math.max(0, ...steps.filter((step) => row.get(step.id) === index).map((step) => step.height));
    if (tallest > 0) top += tallest + gap;
  }
  const placed = steps.map((step) => ({
    ...step,
    x: FRAME_PAD.side + column.get(step.id)! * (columnWidth + gap) + (columnWidth - step.width) / 2,
    y: rowTop[row.get(step.id)!]!,
  }));
  const at = new Map(placed.map((step) => [step.id, step]));
  const sided = links.map((link) => {
    const from = at.get(link.from)!;
    const to = at.get(link.to)!;
    // An arrow to a step in a column further right and further down leaves
    // from the side, so it does not run down over the steps below its own.
    if (column.get(link.to)! > column.get(link.from)! && to.y > from.y + from.height) {
      return { ...link, fromSide: "right" as const, toSide: "top" as const };
    }
    return { ...link, ...linkSides(from, to) };
  });
  const width = Math.max(520, ...placed.map((step) => step.x + step.width + FRAME_PAD.side));
  const height = Math.max(380, ...placed.map((step) => step.y + step.height + FRAME_PAD.bottom));
  return { steps: placed, links: sided, width, height };
}

/**
 * Where a new workflow's frame goes on a board: to the right of everything
 * already drawn, at the height of the topmost thing, so it covers nothing.
 */
export function placeForNewWorkflow(doc: BoardDoc): { x: number; y: number } {
  const boxes: Box[] = [...doc.items, ...doc.workflows];
  if (boxes.length === 0) return { x: 0, y: 0 };
  const right = Math.max(...boxes.map((box) => box.x + box.width));
  const top = Math.min(...boxes.map((box) => box.y));
  return { x: Math.round(right + 80), y: Math.round(top) };
}

/**
 * A workflow in the form an agent reads and writes: the same form
 * `buildWorkflow` takes, with each step's key being its id on the board. The
 * first step listed is the one Wake up leads to, so that giving the result
 * back unchanged draws the same job.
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
        : wake?.email
          ? { email: wake.email }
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
