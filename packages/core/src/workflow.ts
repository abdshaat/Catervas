import { z } from "zod";

/**
 * A workflow: a loop drawn on a whiteboard that wakes up on a schedule and
 * goes through its steps. This file holds what a workflow is made of and the
 * checks a drawing must pass before it can run. Both the daemon and the
 * dashboard use them, so they always agree. The daemon runs them: see its job-runs.ts.
 *
 */

export const WORKFLOW_LIMITS = { workflows: 50, steps: 100, links: 200, text: 10_000, name: 80 } as const;

const Id = z.string().min(1).max(64);
const Coordinate = z.number().finite().min(-1_000_000).max(1_000_000);
const Size = z.number().finite().min(8).max(8000);

/**
 * The kinds of step. "code" (Run code) is a piece of code that Catervas runs by itself in the agent's own
 * environment, with no conversation and no model, so that it runs even when the person has no model credit left.
 * "health" (Check health) is a health check of a maintained application, which Catervas also runs by itself with no
 * model. Only Catervas makes such a step, from a maintenance policy a person approved; its `instructions` hold the
 * application's id.
 */
export const StepKind = z.enum(["wake", "task", "check", "ask", "end", "note", "code", "health"]);
export type StepKind = z.infer<typeof StepKind>;

/** The ways out of a step. Which ones a step has depends on its kind. */
export const LinkExit = z.enum(["next", "yes", "no", "approve", "reject", "changes"]);
export type LinkExit = z.infer<typeof LinkExit>;

/** The fewest and most minutes between the wake-ups of a job that wakes every few minutes. */
export const EVERY_MINUTES = { min: 1, max: 720 } as const;

/**
 * When a workflow wakes up: on these days of the week (0 is Sunday), at this time on the clock. With
 * `everyMinutes`, it wakes every that many minutes on those days instead, counted from midnight, so that every 5
 * minutes wakes at 10:00, 10:05 and so on, and `time` is not used. Only a job made of Run code steps may wake every
 * few minutes (owner, 11 December 2026), because it calls no model.
 */
export const Schedule = z.object({
  days: z.array(z.number().int().min(0).max(6)).max(7).default([0, 1, 2, 3, 4, 5, 6]),
  time: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "A time is written as hours and minutes, such as 07:00.")
    .default("07:00"),
  everyMinutes: z.number().int().min(EVERY_MINUTES.min).max(EVERY_MINUTES.max).optional(),
});
export type Schedule = z.infer<typeof Schedule>;

/**
 * When a job wakes up each time a card lands in a column of its workspace's board, instead of on a schedule (card
 * kcard_716c18fa97): the column, by its name, such as "To do". A card lands there when someone makes it there or
 * moves it there. A job starts at most `perHour` runs in an hour.
 */
export const CardWake = z.object({
  column: z.string().trim().min(1).max(100),
  perHour: z.number().int().min(1).max(200).default(20),
});
export type CardWake = z.infer<typeof CardWake>;

/**
 * When a job wakes up each time someone comments on a pull request, instead of on a schedule (card kcard_716c18fa97):
 * the repository, as "owner/name", or none for every repository the person chose for the workspace. Only a comment
 * from the repository's owner, a member of its organisation or an invited person counts, and never one from the
 * workspace's own GitHub account. A job
 * starts at most `perHour` runs in an hour.
 */
export const PullRequestCommentWake = z.object({
  repository: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/, 'A repository is written as "owner/name", such as "acme/website".')
    .optional(),
  perHour: z.number().int().min(1).max(200).default(20),
});
export type PullRequestCommentWake = z.infer<typeof PullRequestCommentWake>;

/**
 * When a job wakes up for each email that arrives, instead of on a schedule (card kcard_716c18fa97). The mailbox is
 * one address of the workspace's own domains, such as "support@acme.com", given as `address`; or, without `address`,
 * the workspace's Outlook mailbox, in the folder `folder`. `from` keeps it to some senders: each is an address, such
 * as "ana@acme.com", or a whole company's domain, such as "acme.com". `subject` keeps it to emails whose subject holds
 * one of the words. An empty list keeps nothing out. A job starts at most `perHour` runs in an hour.
 */
export const EmailWake = z.object({
  address: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'An address is written as "name@domain", such as "support@acme.com".')
    .optional(),
  folder: z.string().trim().min(1).max(200).default("inbox"),
  from: z.array(z.string().trim().min(1).max(200)).max(50).default([]),
  subject: z.array(z.string().trim().min(1).max(100)).max(20).default([]),
  perHour: z.number().int().min(1).max(200).default(20),
});
export type EmailWake = z.infer<typeof EmailWake>;

export const WorkflowStep = z.object({
  id: Id,
  kind: StepKind,
  /** The position inside the workflow's frame, from its top left corner. */
  x: Coordinate,
  y: Coordinate,
  width: Size,
  height: Size,
  /** A short name, shown in the box. */
  title: z.string().max(200).default(""),
  /** What the agent is told to do (a Task), asked (a Check) or what the person is asked (Ask a person). */
  instructions: z.string().max(WORKFLOW_LIMITS.text).default(""),
  /** Only for Ask a person: whether "Ask for changes" is one of its ways out. */
  allowChanges: z.boolean().default(false),
  /**
   * Only for Run code: how many minutes the code may run before Catervas stops it. Left out, CODE_LIMITS.minutes.
   * The code itself is the step's `instructions`, run by a shell in the agent's project folder.
   */
  timeoutMinutes: z.number().int().min(1).max(240).optional(),
  /** Only for Wake up: the days and time it wakes up on. */
  schedule: Schedule.optional(),
  /** Only for Wake up, instead of a schedule: it wakes up each time a card lands in a column of the board. */
  card: CardWake.optional(),
  /** Only for Wake up, instead of a schedule: it wakes up each time someone comments on a pull request. */
  pullRequestComment: PullRequestCommentWake.optional(),
  /** Only for Wake up, instead of a schedule: it wakes up for each email that arrives. */
  email: EmailWake.optional(),
  /**
   * Which agent does this step. Always null for now: one agent runs a whole
   * workflow. Kept so that saved workflows need no change when steps can be
   * given to different agents.
   */
  agentId: z.string().nullable().default(null),
});
export type WorkflowStep = z.infer<typeof WorkflowStep>;

export const WorkflowLink = z.object({
  id: Id,
  from: Id,
  to: Id,
  exit: LinkExit,
  /** A Repeat arrow: it ends this pass and starts the next one at the step it points to. */
  repeat: z.boolean().default(false),
  fromSide: z.enum(["top", "right", "bottom", "left"]).optional(),
  toSide: z.enum(["top", "right", "bottom", "left"]).optional(),
});
export type WorkflowLink = z.infer<typeof WorkflowLink>;

export const Workflow = z.object({
  id: Id,
  name: z.string().max(WORKFLOW_LIMITS.name).default(""),
  /** The frame on the board that holds the steps. */
  x: Coordinate,
  y: Coordinate,
  width: Size,
  height: Size,
  /** For a workspace's workflow: the agent of the workspace that runs it. An agent's own workflow is run by the agent. */
  runnerId: z.string().nullable().default(null),
  /**
   * Connectors the workflow needs, by name. Empty until templates fill it in;
   * see the spec, section 5.
   */
  needs: z.array(z.string().max(80)).max(50).default([]),
  steps: z.array(WorkflowStep).max(WORKFLOW_LIMITS.steps).default([]),
  links: z.array(WorkflowLink).max(WORKFLOW_LIMITS.links).default([]),
});
export type Workflow = z.infer<typeof Workflow>;

/** The ways out each kind of step has, in the order a new arrow takes them. */
export const STEP_EXITS: Record<StepKind, LinkExit[]> = {
  wake: ["next"],
  task: ["next"],
  check: ["yes", "no"],
  ask: ["approve", "reject", "changes"],
  end: [],
  note: [],
  code: ["next"],
  health: ["next"],
};

/**
 * How a Run code step runs: for `minutes` at most unless the step says otherwise, and with the last `output`
 * characters of what it printed kept in the run's history.
 */
export const CODE_LIMITS = { minutes: 10, output: 4000 } as const;

/**
 * Whether a workflow is made only of steps that Catervas runs by itself (Run code and Check health), besides its Wake
 * up, Ends and notes. Such a job never opens a conversation: its runs need no model and do not wait for its agent to
 * be free.
 */
export function isCodeOnly(workflow: Pick<Workflow, "steps">): boolean {
  const flow = workflow.steps.filter((step) => step.kind !== "wake" && step.kind !== "end" && step.kind !== "note");
  return flow.length > 0 && flow.every((step) => step.kind === "code" || step.kind === "health");
}

/** The words an arrow carries for each way out. */
export const EXIT_LABELS: Record<LinkExit, string> = {
  next: "",
  yes: "yes",
  no: "no",
  approve: "Approve",
  reject: "Reject",
  changes: "Ask for changes",
};

export const STEP_NAMES: Record<StepKind, string> = {
  wake: "Wake up",
  task: "Task",
  check: "Check",
  ask: "Ask a person",
  end: "End",
  note: "Note",
  code: "Run code",
  health: "Check health",
};

/** The ways out a particular step has: an Ask a person has "Ask for changes" only when it is switched on. */
export function exitsOf(step: Pick<WorkflowStep, "kind" | "allowChanges">): LinkExit[] {
  const exits = STEP_EXITS[step.kind];
  return step.kind === "ask" && !step.allowChanges ? exits.filter((exit) => exit !== "changes") : exits;
}

/**
 * Whether an arrow may be drawn between two steps, and if not, why. These are
 * the rules the drawing itself keeps, whichever way the arrow is drawn.
 */
export function canLink(workflow: Workflow, fromId: string, toId: string): { ok: true; exit: LinkExit } | { ok: false; reason: string } {
  const from = workflow.steps.find((step) => step.id === fromId);
  const to = workflow.steps.find((step) => step.id === toId);
  if (!from || !to) return { ok: false, reason: "Arrows join steps of the same workflow." };
  if (from.id === to.id) return { ok: false, reason: "A step cannot point to itself." };
  if (from.kind === "note" || to.kind === "note") return { ok: false, reason: "A note is only a comment, so arrows cannot join it." };
  if (to.kind === "wake") return { ok: false, reason: "Nothing can point to Wake up: it is where every run starts." };
  if (from.kind === "end") return { ok: false, reason: "An End finishes the run, so nothing leaves it." };
  const used = new Set(workflow.links.filter((link) => link.from === from.id).map((link) => link.exit));
  const exit = exitsOf(from).find((each) => !used.has(each));
  if (!exit) return { ok: false, reason: `Every way out of "${stepLabel(from)}" already has an arrow.` };
  return { ok: true, exit };
}

/** How a step is named in a message: its own title, or the name of its kind. */
export function stepLabel(step: Pick<WorkflowStep, "kind" | "title">): string {
  return step.title.trim() || STEP_NAMES[step.kind];
}

/** Something that stops a workflow from being ready to run, and where it is. */
export interface WorkflowProblem {
  /** The step or arrow the problem is on, or null for the workflow as a whole. */
  at: string | null;
  message: string;
}

export interface CheckContext {
  /**
   * For a workspace's workflow, the agents in the workspace, by id. Null for
   * an agent's own workflow, which is always run by its agent.
   */
  members: string[] | null;
}

/**
 * The checks a drawing must pass before it can run, in plain words. An empty
 * list means the workflow is ready. The spec's section 2, "What makes a
 * drawing ready to run", lists the rules.
 */
export function checkWorkflow(workflow: Workflow, context: CheckContext): WorkflowProblem[] {
  const problems: WorkflowProblem[] = [];
  const steps = workflow.steps.filter((step) => step.kind !== "note");
  const byId = new Map(steps.map((step) => [step.id, step]));
  const say = (at: string | null, message: string) => problems.push({ at, message });

  if (workflow.name.trim() === "") say(null, "Give the job a name.");
  if (context.members !== null) {
    if (workflow.runnerId === null) say(null, "Choose which agent of the workspace runs this job.");
    else if (!context.members.includes(workflow.runnerId)) {
      say(null, "The agent chosen to run this job is no longer in the workspace. Choose another.");
    }
  }

  // Rule 1: exactly one Wake up, with a schedule, or waking each time a card lands in a column.
  const wakes = steps.filter((step) => step.kind === "wake");
  if (wakes.length === 0) say(null, "Add a Wake up step: it is where every run starts.");
  for (const extra of wakes.slice(1)) say(extra.id, "A job has only one Wake up step. Delete this one.");
  for (const wake of wakes) {
    if (wake.card || wake.pullRequestComment || wake.email) continue;
    if (!wake.schedule) say(wake.id, "Choose when the job wakes up.");
    else if (wake.schedule.days.length === 0) say(wake.id, "Choose at least one day to wake up on.");
    else if (wake.schedule.everyMinutes !== undefined && !isCodeOnly(workflow)) {
      say(wake.id, "Only a job made of Run code steps can wake every few minutes. Choose a time of day instead.");
    }
  }

  // Rule 5: Tasks, Checks and Ask a person have words.
  for (const step of steps) {
    if (step.instructions.trim() !== "") continue;
    if (step.kind === "task") say(step.id, `Write what the agent should do in "${stepLabel(step)}".`);
    if (step.kind === "check") say(step.id, `Write the yes-or-no question for "${stepLabel(step)}".`);
    if (step.kind === "ask") say(step.id, `Write what the person is asked in "${stepLabel(step)}".`);
    if (step.kind === "code") say(step.id, `Write the code that "${stepLabel(step)}" runs.`);
    if (step.kind === "health") say(step.id, `"${stepLabel(step)}" names no application to check.`);
  }

  // Arrows the drawing should not hold. The canvas does not draw them, but a
  // board saved some other way could still contain them.
  const links = workflow.links.filter((link) => byId.has(link.from) && byId.has(link.to));
  for (const link of workflow.links) {
    if (!byId.has(link.from) || !byId.has(link.to)) say(link.id, "This arrow joins a note, or something outside the job.");
  }
  const seenExit = new Set<string>();
  for (const link of links) {
    const from = byId.get(link.from)!;
    if (!exitsOf(from).includes(link.exit)) {
      say(link.id, `"${stepLabel(from)}" has no way out called "${EXIT_LABELS[link.exit] || "next"}".`);
    }
    const key = `${link.from}/${link.exit}`;
    if (seenExit.has(key)) say(link.id, `"${stepLabel(from)}" has two arrows for the same way out. Delete one.`);
    seenExit.add(key);
    if (byId.get(link.to)!.kind === "wake") say(link.id, "Nothing can point to Wake up.");
    if (link.repeat && link.exit === "changes") say(link.id, "An Ask for changes arrow cannot also be a Repeat arrow.");
  }

  // Rule 3: every way out is joined. Reject may be left unjoined, and then it ends the run.
  for (const step of steps) {
    for (const exit of exitsOf(step)) {
      if (exit === "reject") continue;
      if (links.some((link) => link.from === step.id && link.exit === exit)) continue;
      const which = exit === "next" ? "its arrow to the next step" : `its "${EXIT_LABELS[exit]}" arrow`;
      say(step.id, `"${stepLabel(step)}" needs ${which}.`);
    }
  }

  // The forward drawing: every arrow except Ask for changes and Repeat. A pass
  // follows it from Wake up until it reaches an End, an unjoined Reject or a
  // Repeat arrow.
  const forward = links.filter((link) => !link.repeat && link.exit !== "changes");
  const next = (id: string) => forward.filter((link) => link.from === id).map((link) => link.to);
  const reachableFrom = (start: string, blocked: Set<string> = new Set()): Set<string> => {
    const seen = new Set<string>([start]);
    const queue = [start];
    while (queue.length > 0) {
      for (const to of next(queue.shift()!)) {
        if (seen.has(to) || blocked.has(to)) continue;
        seen.add(to);
        queue.push(to);
      }
    }
    return seen;
  };

  // Rule 4, first half: the forward drawing has no circle in it. A circle
  // with no person and no Check in it could repeat without end.
  const circled = findCircle(steps.map((step) => step.id), next);
  if (circled) {
    say(circled, `The arrows go round in a circle at "${stepLabel(byId.get(circled)!)}". Only a Repeat arrow or an Ask for changes arrow may point back.`);
  }

  // Rule 2: every step can be reached from Wake up, going forward or round a Repeat arrow.
  const wake = wakes[0];
  if (wake && !circled) {
    const reached = new Set<string>([wake.id]);
    const queue = [wake.id];
    while (queue.length > 0) {
      const id = queue.shift()!;
      for (const link of links) {
        if (link.from !== id || reached.has(link.to)) continue;
        reached.add(link.to);
        queue.push(link.to);
      }
    }
    for (const step of steps) {
      if (!reached.has(step.id)) say(step.id, `"${stepLabel(step)}" cannot be reached from Wake up.`);
    }
  }

  if (!circled) {
    // Rule 4: Ask for changes points back to an earlier step, and so does a Repeat arrow.
    for (const link of links) {
      const from = byId.get(link.from)!;
      if (link.exit === "changes" && !link.repeat && !reachableFrom(link.to).has(link.from)) {
        say(link.id, `"Ask for changes" must point back to a step that comes before "${stepLabel(from)}".`);
      }
      if (link.repeat && !reachableFrom(link.to).has(link.from)) {
        say(link.id, "A Repeat arrow must point back to a step that comes before it.");
      }
    }

    // Rule 4: every way round made with a Repeat arrow goes through a Check.
    // With the Checks taken away, a Repeat arrow that can still get back to
    // where it started would go round for ever with nothing to decide.
    const all = (id: string) => links.filter((link) => link.from === id).map((link) => link.to);
    const reach = (start: string, blocked: (id: string) => boolean): Set<string> => {
      const seen = new Set<string>([start]);
      const queue = [start];
      while (queue.length > 0) {
        for (const to of all(queue.shift()!)) {
          if (seen.has(to) || blocked(to)) continue;
          seen.add(to);
          queue.push(to);
        }
      }
      return seen;
    };
    const isCheck = (id: string) => byId.get(id)?.kind === "check";
    for (const link of links) {
      if (!link.repeat || isCheck(link.from) || isCheck(link.to)) continue;
      if (reach(link.to, isCheck).has(link.from)) {
        say(link.id, "This Repeat arrow could repeat for ever: there is no yes-or-no Check on the way round.");
      }
    }

    // Rule 2: the run can always finish. From every step there is some way,
    // following any arrows, to an End or to an Ask a person whose Reject is
    // left unjoined, which ends the run.
    const ends = steps.filter(
      (step) => step.kind === "end" || (step.kind === "ask" && !links.some((link) => link.from === step.id && link.exit === "reject")),
    );
    if (wake && ends.length === 0) {
      say(null, "Add an End: without one, the run can never finish.");
    } else if (wake) {
      const finishing = new Set(ends.map((step) => step.id));
      // Work backwards from the ends.
      let grew = true;
      while (grew) {
        grew = false;
        for (const link of links) {
          if (finishing.has(link.to) && !finishing.has(link.from)) {
            finishing.add(link.from);
            grew = true;
          }
        }
      }
      const reached = reach(wake.id, () => false);
      for (const step of steps) {
        if (!finishing.has(step.id) && reached.has(step.id)) {
          say(step.id, `From "${stepLabel(step)}" the run can never finish: no way leads on to an End.`);
        }
      }
    }
  }
  return problems;
}

/** A step that is on a circle of the given arrows, or null when there is none. */
function findCircle(ids: string[], next: (id: string) => string[]): string | null {
  const state = new Map<string, "open" | "done">();
  const visit = (id: string): string | null => {
    state.set(id, "open");
    for (const to of next(id)) {
      const seen = state.get(to);
      if (seen === "open") return to;
      if (seen === undefined) {
        const found = visit(to);
        if (found) return found;
      }
    }
    state.set(id, "done");
    return null;
  };
  for (const id of ids) {
    if (state.has(id)) continue;
    const found = visit(id);
    if (found) return found;
  }
  return null;
}

/**
 * The moment a schedule wakes up on one calendar day, in the computer's own
 * time, whether or not that day is one of the schedule's days. On the day the
 * clocks go forward, a time that does not exist, such as 02:30, becomes the
 * first moment after the missing hour, 03:00. On the day they go back, a time
 * that comes twice is taken the first time it comes.
 */
export function wakeTimeOn(time: string, year: number, month: number, day: number): Date {
  const [hours, minutes] = time.split(":").map(Number) as [number, number];
  const at = new Date(year, month, day, hours, minutes, 0, 0);
  if (at.getHours() === hours && at.getMinutes() === minutes) return at;
  // The clock skipped this time. JavaScript moves it on by the length of the
  // gap; the start of the hour it landed in is where the gap ends.
  return new Date(at.getFullYear(), at.getMonth(), at.getDate(), at.getHours(), 0, 0, 0);
}

/** What the wake-up helpers read of a schedule. */
export type WakeSchedule = Pick<Schedule, "days" | "time"> & { everyMinutes?: number | undefined };

/**
 * For a schedule that wakes every `every` minutes on some days: the next wake-up at or after `now` (`way` 1), or
 * the last at or before it (`way` -1), in the computer's own time. The wake-ups of a day are at midnight and every
 * `every` minutes after it, by the clock on the wall.
 */
function everyWake(every: number, days: Set<number>, now: Date, way: 1 | -1): Date | null {
  for (let shift = 0; shift <= 8; shift += 1) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + way * shift, 12);
    if (!days.has(day.getDay())) continue;
    const slot = (minutes: number) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, minutes, 0, 0);
    const last = Math.floor((24 * 60 - 1) / every) * every;
    if (shift > 0) return way === 1 ? slot(0) : slot(last);
    const minute = now.getHours() * 60 + now.getMinutes();
    if (way === -1) return slot(Math.floor(minute / every) * every);
    let next = Math.floor(minute / every) * every;
    if (slot(next).getTime() < now.getTime()) next += every;
    if (next <= last) return slot(next);
  }
  return null;
}

/**
 * The next moment a schedule wakes up, at or after `now`, in the computer's
 * own time. Null when no day is chosen.
 */
export function nextWake(schedule: WakeSchedule, now: Date): Date | null {
  const days = new Set(schedule.days);
  if (days.size === 0) return null;
  if (schedule.everyMinutes) return everyWake(schedule.everyMinutes, days, now, 1);
  for (let ahead = 0; ahead <= 8; ahead += 1) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + ahead, 12);
    if (!days.has(day.getDay())) continue;
    const candidate = wakeTimeOn(schedule.time, day.getFullYear(), day.getMonth(), day.getDate());
    if (candidate.getTime() >= now.getTime()) return candidate;
  }
  return null;
}

/**
 * The last moment a schedule woke up, at or before `now`. Null when no day is
 * chosen. This is what tells Catervas that a wake-up has come, or was missed
 * while the computer was off.
 */
export function previousWake(schedule: WakeSchedule, now: Date): Date | null {
  const days = new Set(schedule.days);
  if (days.size === 0) return null;
  if (schedule.everyMinutes) return everyWake(schedule.everyMinutes, days, now, -1);
  for (let back = 0; back <= 8; back += 1) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - back, 12);
    if (!days.has(day.getDay())) continue;
    const candidate = wakeTimeOn(schedule.time, day.getFullYear(), day.getMonth(), day.getDate());
    if (candidate.getTime() <= now.getTime()) return candidate;
  }
  return null;
}
