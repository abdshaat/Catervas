import { buildWorkflow, checkWorkflow, exitsOf, type JobStepInput, type LinkExit } from "@catervas/core";
import { ago, wakeWords } from "./overview";

/**
 * A job as the Jobs screen changes it: a numbered list of steps, read from top
 * to bottom, with what follows each answer written under its step. Nothing here
 * is saved until the person presses Save changes, so the screen keeps a draft
 * and turns it back into the form the daemon saves.
 *
 * Steps are shown by number but joined by their keys, so that moving a step
 * keeps every answer that pointed to it pointing to it. "The next step" is kept
 * as such, and follows the order: it is the step listed after, whichever that is.
 */

/** "health" (Check health) is made only by Catervas from a maintenance policy, so the editor shows it but never adds one. */
export type EditKind = "task" | "check" | "ask" | "note" | "code" | "health";
export type Exit = LinkExit;

/** Where an answer leads. */
export type Target =
  | { kind: "next" }
  | { kind: "end" }
  /** Another step. With repeat, it goes back to it and repeats, as the whiteboard's Repeat arrow does. */
  | { kind: "step"; key: string; repeat: boolean }
  /** Nothing chosen yet. */
  | { kind: "none" };

export interface DraftStep {
  key: string;
  kind: EditKind;
  title: string;
  instructions: string;
  /** For a question for the person: whether it can also be answered with Ask for changes. */
  allowChanges: boolean;
  /** For Run code: the most minutes the code may run, or left out for Catervas's usual limit. */
  timeoutMinutes?: number;
  exits: Partial<Record<Exit, Target>>;
}

/** How a job that wakes for each email is kept while it is changed: `address` null for the Outlook mailbox. */
export interface DraftEmail {
  address: string | null;
  folder: string;
  from: string[];
  subject: string[];
  perHour: number;
}

export interface Draft {
  name: string;
  days: number[];
  time: string;
  /** Instead of a time: wake every this many minutes on the days, for a job made only of Run code steps. Null for a time. */
  everyMinutes?: number | null;
  /**
   * For a job that wakes each time a card lands in a column instead of on a schedule (card kcard_716c18fa97), that
   * column's name; null for a job on a schedule.
   */
  cardColumn?: string | null;
  /** Its limit of runs in an hour, kept as the job had it. */
  cardPerHour?: number;
  /**
   * For a job that wakes each time someone comments on a pull request (card kcard_716c18fa97): the repository, or null
   * for every one connected to the workspace, and its limit of runs in an hour. Null or left out for other jobs.
   */
  pullRequestComment?: { repository: string | null; perHour: number } | null;
  /**
   * For a job that wakes for each email that arrives (card kcard_716c18fa97): an address of the workspace's own
   * domains, or none for a folder of the Outlook mailbox, the senders and words it is kept to, and its limit of runs in
   * an hour. Null or left out for other jobs.
   */
  email?: DraftEmail | null;
  /** The workspace's agent that runs it, or null for an agent's own job or when none is chosen. */
  runner: string | null;
  effort: string;
  /** The job's own model, or null for the agent's. */
  model: string | null;
  /** Connectors and skills from the shelf, by name, given to its runs alone. */
  connectors: string[];
  skills: string[];
  steps: DraftStep[];
}

/** What a job read from the daemon gives the draft. */
export interface DraftSource {
  name: string;
  schedule: { days: number[]; time: string; everyMinutes?: number } | null;
  /** For a job that wakes when a card lands in a column. Left out by a job read before jobs could. */
  card?: { column: string; perHour: number } | null;
  /** For a job that wakes when someone comments on a pull request. Left out by a job read before jobs could. */
  pullRequestComment?: { repository: string | null; perHour: number } | null;
  /** For a job that wakes for each email that arrives, without `address` for the Outlook mailbox. Left out by a job read before jobs could. */
  email?: (Omit<DraftEmail, "address"> & { address?: string | null }) | null;
  agent: { id: string } | null;
  effort: string;
  /** Left out by a job read before jobs had them. */
  model?: string | null;
  connectors?: string[];
  skills?: string[];
  steps: JobStepInput[];
}

/** What each kind of step is called on its card, said from the reader's side. */
export const KIND_WORDS: Record<EditKind, string> = {
  task: "The agent does",
  check: "The agent checks",
  ask: "It asks you",
  note: "Note",
  code: "Catervas runs code",
  health: "Catervas checks health",
};

/** What each answer is called under its step. */
export const EXIT_WORDS: Record<Exit, string> = {
  next: "Then",
  yes: "If yes",
  no: "If no",
  approve: "If you approve",
  reject: "If you reject",
  changes: "If you ask for changes",
};

export function exitsOfStep(step: Pick<DraftStep, "kind" | "allowChanges">): Exit[] {
  return step.kind === "note" ? [] : exitsOf({ kind: step.kind, allowChanges: step.allowChanges });
}

let counter = 0;
/** A key for a new step, unlike any the daemon gives. */
export function newKey(): string {
  counter += 1;
  return `n${Date.now().toString(36)}${counter.toString(36)}`;
}

/** The number each step that is not a note has on screen, counted from 1. */
export function numbers(draft: Pick<Draft, "steps">): Map<string, number> {
  const out = new Map<string, number>();
  for (const step of draft.steps) if (step.kind !== "note") out.set(step.key, out.size + 1);
  return out;
}

/** The step listed after this one that is not a note, or null when it is the last. */
function nextAfter(steps: DraftStep[], key: string): DraftStep | null {
  const index = steps.findIndex((step) => step.key === key);
  return steps.slice(index + 1).find((step) => step.kind !== "note") ?? null;
}

/** Turn a job read from the daemon into a draft. Ends are not listed: an answer that leads to one ends the run. */
export function draftOf(source: DraftSource): Draft {
  const ends = new Set(source.steps.filter((step) => step.kind === "end").map((step) => step.key));
  const listed = source.steps.filter((step) => step.kind !== "end");
  const steps: DraftStep[] = listed.map((step) => ({
    key: step.key,
    kind: step.kind as EditKind,
    title: step.title ?? "",
    instructions: step.instructions ?? "",
    allowChanges: step.kind === "ask" && step.allowChanges === true,
    ...(step.kind === "code" && step.timeoutMinutes !== undefined && { timeoutMinutes: step.timeoutMinutes }),
    exits: {},
  }));
  steps.forEach((step, index) => {
    const raw = listed[index]!;
    const repeat = new Set(raw.repeat ?? []);
    for (const exit of exitsOfStep(step)) {
      const to = raw[exit];
      let target: Target;
      if (to === undefined) {
        if (exit === "next") target = { kind: "next" };
        else if (exit === "reject") target = { kind: "end" };
        else target = { kind: "none" };
      } else if (ends.has(to) || to.toLowerCase() === "end") {
        target = { kind: "end" };
      } else if (exit !== "changes" && repeat.has(exit)) {
        target = { kind: "step", key: to, repeat: true };
      } else if (exit === "next" && nextAfter(steps, step.key)?.key === to) {
        target = { kind: "next" };
      } else {
        target = { kind: "step", key: to, repeat: false };
      }
      step.exits[exit] = target;
    }
  });
  return {
    name: source.name,
    days: source.schedule?.days ?? [1, 2, 3, 4, 5],
    time: source.schedule?.time ?? "09:00",
    everyMinutes: source.schedule?.everyMinutes ?? null,
    cardColumn: source.card?.column ?? null,
    cardPerHour: source.card?.perHour ?? 20,
    pullRequestComment: source.pullRequestComment ?? null,
    email: source.email ? { ...source.email, address: source.email.address ?? null } : null,
    runner: source.agent?.id ?? null,
    effort: source.effort,
    model: source.model ?? null,
    connectors: source.connectors ?? [],
    skills: source.skills ?? [],
    steps,
  };
}

/** A new job's draft: one empty task. */
export function emptyDraft(runner: string | null): Draft {
  return { name: "", days: [1, 2, 3, 4, 5], time: "09:00", runner, effort: "low", model: null, connectors: [], skills: [], steps: [newStep("task")] };
}

/** The steps of a draft in the form the daemon saves. */
export function stepsToSave(draft: Pick<Draft, "steps">): JobStepInput[] {
  return draft.steps.map((step) => {
    const out: JobStepInput = { key: step.key, kind: step.kind };
    if (step.title.trim()) out.title = step.title.trim();
    // Code keeps its own spacing: only the empty lines around it go.
    if (step.instructions.trim()) out.instructions = step.kind === "code" ? step.instructions.replace(/^\s*\n|\s+$/g, "") : step.instructions.trim();
    if (step.kind === "ask") out.allowChanges = step.allowChanges;
    if (step.kind === "code" && step.timeoutMinutes !== undefined) out.timeoutMinutes = step.timeoutMinutes;
    const repeat: NonNullable<JobStepInput["repeat"]> = [];
    for (const exit of exitsOfStep(step)) {
      const target = step.exits[exit] ?? { kind: "none" };
      if (target.kind === "none") continue;
      if (target.kind === "next") {
        // A task left alone goes on to the step after it; the others are said in full.
        if (exit === "next") continue;
        out[exit] = nextAfter(draft.steps, step.key)?.key ?? "end";
      } else if (target.kind === "end") {
        // A Reject that leads nowhere ends the run.
        if (exit !== "reject") out[exit] = "end";
      } else {
        out[exit] = target.key;
        if (target.repeat && exit !== "changes") repeat.push(exit);
      }
    }
    if (repeat.length > 0) out.repeat = repeat;
    return out;
  });
}

/** One choice of the drop-down under an answer. */
export interface Place {
  value: string;
  label: string;
  /** The repeat choices come after a line. */
  group: "forward" | "repeat";
}

export function valueOf(target: Target | undefined): string {
  if (!target || target.kind === "none") return "";
  if (target.kind === "step") return `${target.repeat ? "repeat" : "go"}:${target.key}`;
  return target.kind;
}

export function targetOf(value: string): Target {
  if (value === "next") return { kind: "next" };
  if (value === "end") return { kind: "end" };
  const [how, key] = [value.slice(0, value.indexOf(":")), value.slice(value.indexOf(":") + 1)];
  if ((how === "go" || how === "repeat") && key) return { kind: "step", key, repeat: how === "repeat" };
  return { kind: "none" };
}

const titleOf = (step: DraftStep) => step.title.trim() || KIND_WORDS[step.kind];

/**
 * The places an answer can lead to, in the order the drop-down offers them: the next step, every other step,
 * the end, and then, under a line, the steps it can go back to and repeat. Ask for changes only goes back.
 */
export function placesFor(draft: Pick<Draft, "steps">, key: string, exit: Exit): Place[] {
  const number = numbers(draft);
  const self = number.get(key) ?? 0;
  const flow = draft.steps.filter((step) => step.kind !== "note");
  if (exit === "changes") {
    return flow
      .filter((step) => (number.get(step.key) ?? 0) < self)
      .map((step) => ({ value: `go:${step.key}`, label: `Go back to step ${number.get(step.key)}: ${titleOf(step)}`, group: "forward" as const }));
  }
  const after = nextAfter(draft.steps, key);
  // A task's "next step" follows the order of the list. Any other answer is joined to the step itself, so that
  // moving steps never changes where it leads.
  const places: Place[] =
    exit === "next"
      ? [
          after
            ? { value: "next", label: `Go on to step ${number.get(after.key)} (the next step)`, group: "forward" }
            : { value: "next", label: "End the run (there is no next step)", group: "forward" },
        ]
      : after
        ? [{ value: `go:${after.key}`, label: `Go on to step ${number.get(after.key)} (the next step)`, group: "forward" }]
        : [];
  for (const step of flow) {
    if (step.key === key || step.key === after?.key) continue;
    places.push({ value: `go:${step.key}`, label: `Go to step ${number.get(step.key)}: ${titleOf(step)}`, group: "forward" });
  }
  if (after || exit !== "next") places.push({ value: "end", label: "End the run", group: "forward" });
  for (const step of flow) {
    if ((number.get(step.key) ?? 0) > self) continue;
    places.push({ value: `repeat:${step.key}`, label: `Go back to step ${number.get(step.key)} and repeat`, group: "repeat" });
  }
  return places;
}

/** Short names of each answer, for the one line a closed step shows. */
export const SHORT_EXIT_WORDS: Record<Exit, string> = {
  next: "Then",
  yes: "Yes",
  no: "No",
  approve: "Approved",
  reject: "Rejected",
  changes: "Changes asked",
};

/**
 * Where each answer of a step leads, in a few words, for the line a closed step card shows instead of its
 * drop-downs: "Step 2", "End", "Back to step 1", or "Not chosen" when nothing is chosen yet.
 */
export function routeSummary(draft: Pick<Draft, "steps">, key: string): { exit: Exit; label: string; where: string; missing: boolean }[] {
  const step = draft.steps.find((each) => each.key === key);
  if (!step) return [];
  const number = numbers(draft);
  return exitsOfStep(step).map((exit) => {
    const target = step.exits[exit];
    let where: string;
    if (!target || target.kind === "none") where = "Not chosen";
    else if (target.kind === "end") where = "End";
    else if (target.kind === "next") {
      const after = nextAfter(draft.steps, key);
      where = after ? `Step ${number.get(after.key)}` : "End";
    } else where = target.repeat ? `Back to step ${number.get(target.key) ?? "?"}` : `Step ${number.get(target.key) ?? "?"}`;
    return { exit, label: SHORT_EXIT_WORDS[exit], where, missing: !target || target.kind === "none" };
  });
}

/** The first line of a step's instructions, cut to a length a closed card can show. */
export function previewOf(text: string, most = 140): string {
  const line = text.split("\n").map((each) => each.trim()).find((each) => each !== "") ?? "";
  return line.length > most ? `${line.slice(0, most - 1).trimEnd()}…` : line;
}

/** What an answer leads to, in words, such as "Go to step 3: Fix it". */
export function placeWords(draft: Pick<Draft, "steps">, key: string, exit: Exit): string {
  const target = draft.steps.find((step) => step.key === key)?.exits[exit];
  if (!target || target.kind === "none") return "Choose where it goes";
  if (target.kind === "end") return "End the run";
  return placesFor(draft, key, exit).find((place) => place.value === valueOf(target))?.label ?? "Choose where it goes";
}

/** A new step. A check's yes and a question's approve lead to `after`, the step it is put above, or end the run. */
export function newStep(kind: EditKind, after: DraftStep | null = null): DraftStep {
  const step: DraftStep = { key: newKey(), kind, title: "", instructions: "", allowChanges: false, exits: {} };
  const onward: Target = after ? { kind: "step", key: after.key, repeat: false } : { kind: "end" };
  if (kind === "task" || kind === "code") step.exits.next = { kind: "next" };
  if (kind === "check") step.exits = { yes: onward, no: { kind: "end" } };
  if (kind === "ask") step.exits = { approve: onward, reject: { kind: "end" } };
  return step;
}

/** Add a step at a place in the list, counted from 0. */
export function addStep(draft: Draft, index: number, kind: EditKind): Draft {
  const steps = [...draft.steps];
  steps.splice(index, 0, newStep(kind, steps.slice(index).find((step) => step.kind !== "note") ?? null));
  return { ...draft, steps };
}

/** Delete a step. Answers that led to it lead to the step after it instead, or end the run. */
export function removeStep(draft: Draft, key: string): Draft {
  const after = nextAfter(draft.steps, key);
  const instead: Target = after ? { kind: "step", key: after.key, repeat: false } : { kind: "end" };
  const steps = draft.steps
    .filter((step) => step.key !== key)
    .map((step) => {
      const exits: DraftStep["exits"] = {};
      for (const [exit, target] of Object.entries(step.exits) as [Exit, Target][]) {
        const lost = target.kind === "step" && target.key === key;
        exits[exit] = !lost ? target : exit === "changes" ? { kind: "none" } : exit === "next" ? { kind: "next" } : instead;
      }
      return { ...step, exits };
    });
  return { ...draft, steps };
}

/** Move a step from one place in the list to another, both counted from 0. */
export function moveStep(draft: Draft, from: number, to: number): Draft {
  if (from === to || to < 0 || to >= draft.steps.length) return draft;
  const steps = [...draft.steps];
  const [moved] = steps.splice(from, 1);
  steps.splice(to, 0, moved!);
  return { ...draft, steps };
}

/** Put a copy of a step under it, with the same answers. */
export function duplicateStep(draft: Draft, key: string): Draft {
  const index = draft.steps.findIndex((step) => step.key === key);
  if (index === -1) return draft;
  const original = draft.steps[index]!;
  const copy: DraftStep = { ...original, key: newKey(), exits: { ...original.exits } };
  const steps = [...draft.steps];
  steps.splice(index + 1, 0, copy);
  return { ...draft, steps };
}

export function changeStep(draft: Draft, key: string, change: Partial<DraftStep>): Draft {
  return {
    ...draft,
    steps: draft.steps.map((step) => {
      if (step.key !== key) return step;
      const next = { ...step, ...change };
      // Ask for changes needs a place to go back to when it is turned on.
      if (next.kind === "ask" && next.allowChanges && !next.exits.changes) next.exits = { ...next.exits, changes: { kind: "none" } };
      return next;
    }),
  };
}

export function setExit(draft: Draft, key: string, exit: Exit, target: Target): Draft {
  return changeStep(draft, key, { exits: { ...draft.steps.find((step) => step.key === key)!.exits, [exit]: target } });
}

/** The problems that stop a draft from being saved: on the job as a whole, on Wakes up, and on each step. */
export interface DraftProblems {
  general: string[];
  wake: string[];
  steps: Map<string, string[]>;
  count: number;
}

const WAKE = "__wake__";

/**
 * The rules' sentences speak of the whiteboard's arrows. On the list they are said in the list's own words:
 * steps, answers, "Go back and repeat". A sentence with no list wording of its own is kept as the rules say it.
 */
const LIST_WORDS: [RegExp, string][] = [
  // Each sentence sits on its own step, so it needs no step's name; the whiteboard's names, such as "Check", mean nothing here.
  [/^Write what the agent should do in /, "Write what the agent should do."],
  [/^Write the yes-or-no question for /, "Write the yes-or-no question the agent answers."],
  [/^Write what the person is asked in /, "Write what you are asked."],
  [/^Write the code that /, "Write the code that Catervas runs."],
  [/cannot be reached from Wake up\.$/, "Nothing leads to this step, so it never runs. Point an answer above to it, or delete it."],
  [/^The arrows go round in a circle at /, 'The run goes round in a circle here. Only "Go back and repeat" or "ask for changes" may point back.'],
  [/^A Repeat arrow must point back/, '"Go back and repeat" must go back to this step or one above it.'],
  [/^"Ask for changes" must point back/, '"If you ask for changes" must go back to a step above this one.'],
  [/^This Repeat arrow could repeat for ever/, '"Go back and repeat" could repeat for ever here: there is no yes-or-no check on the way round. Add one, or choose another place.'],
  [/the run can never finish: no way leads on to an End\.$/, "From this step the run can never end: no answer leads on to the end of the run."],
  [/^Add an End: without one/, "The run can never end: no answer leads to the end of the run."],
];

export function listWords(message: string): string {
  return LIST_WORDS.find(([pattern]) => pattern.test(message))?.[1] ?? message;
}

/**
 * Check a draft with the same rules the whiteboard and the daemon use, and say each problem on the step it
 * concerns. `members` is the workspace's agents, or null for an agent's own job.
 */
export function problemsOf(draft: Draft, members: string[] | null): DraftProblems {
  const out: DraftProblems = { general: [], wake: [], steps: new Map(), count: 0 };
  const add = (at: string | null, message: string) => {
    out.count += 1;
    if (at === WAKE) out.wake.push(message);
    else if (at !== null && draft.steps.some((step) => step.key === at)) out.steps.set(at, [...(out.steps.get(at) ?? []), message]);
    else out.general.push(message);
  };
  for (const step of draft.steps) {
    for (const exit of exitsOfStep(step)) {
      if ((step.exits[exit] ?? { kind: "none" }).kind === "none") add(step.key, `Choose what happens "${EXIT_WORDS[exit].toLowerCase()}".`);
    }
  }
  if (draft.name.trim() === "") add(null, "Give the job a name.");
  if (draft.email) {
    const address = draft.email.address?.trim() ?? "";
    if (address !== "" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) add(WAKE, 'Write the address as "name@domain", such as "support@acme.com".');
  } else if (draft.pullRequestComment) {
    const repository = draft.pullRequestComment.repository;
    if (repository !== null && !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository.trim())) add(WAKE, 'Write the repository as "owner/name", such as "acme/website".');
  } else if (draft.cardColumn != null) {
    if (draft.cardColumn.trim() === "") add(WAKE, "Choose the column a card lands in.");
  } else if (draft.days.length === 0) add(WAKE, "Choose at least one day to wake up on.");
  if (out.count > 0 || draft.steps.every((step) => step.kind === "note")) {
    if (draft.steps.every((step) => step.kind === "note")) add(null, "A job needs at least one step that is not a note.");
    return out;
  }
  // The step ids are the keys, so that each problem the rules find can be put on its step.
  const order = [WAKE, ...draft.steps.map((step) => step.key), "__end__"];
  let made = 0;
  let links = 0;
  try {
    const workflow = buildWorkflow(
      { name: draft.name, ...wakeToSave(draft), steps: stepsToSave(draft) },
      { id: "draft", x: 0, y: 0, runnerId: draft.runner },
      (prefix) => (prefix === "s" ? (order[made++] ?? `__extra${made}`) : `__link${links++}`),
    );
    const fromOf = new Map(workflow.links.map((link) => [link.id, link.from]));
    for (const problem of checkWorkflow(workflow, { members })) {
      if (/^The arrows go round in a circle at /.test(problem.message)) {
        // Said on the step whose answer points back, because that is where it is put right.
        const back = pointsBack(draft);
        if (back) {
          add(back.from, `${EXIT_WORDS[back.exit]}, this goes back to step ${back.to}, so the run goes round in a circle. Choose "Go back to step ${back.to} and repeat", or another place.`);
          continue;
        }
      }
      add(problem.at === null ? null : (fromOf.get(problem.at) ?? problem.at), listWords(problem.message));
    }
  } catch (error) {
    add(null, error instanceof Error ? error.message : String(error));
  }
  return out;
}

/** The first answer that goes back up the list, to its own step or one above, without repeating; null when none does. */
function pointsBack(draft: Pick<Draft, "steps">): { from: string; exit: Exit; to: number } | null {
  const number = numbers(draft);
  for (const step of draft.steps) {
    const self = number.get(step.key);
    if (self === undefined) continue;
    for (const exit of exitsOfStep(step)) {
      const target = step.exits[exit];
      if (exit === "changes" || target?.kind !== "step" || target.repeat) continue;
      const to = number.get(target.key);
      if (to !== undefined && to <= self) return { from: step.key, exit, to };
    }
  }
  return null;
}

/** The days a job can wake up on, as the Wakes up drop-down offers them. */
export const DAY_CHOICES: { value: string; label: string; days: number[] }[] = [
  { value: "every", label: "Every day", days: [0, 1, 2, 3, 4, 5, 6] },
  { value: "weekdays", label: "Weekdays", days: [1, 2, 3, 4, 5] },
  { value: "weekends", label: "Weekends", days: [0, 6] },
  ...["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"].map((label, day) => ({
    value: `d${day}`,
    label,
    days: [day],
  })),
];

/** The drop-down's choice for a set of days, or "chosen" when it is a set of its own. */
export function dayChoice(days: number[]): string {
  const sorted = [...new Set(days)].sort().join(",");
  return DAY_CHOICES.find((choice) => choice.days.join(",") === sorted)?.value ?? "chosen";
}

export const SHORT_DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** Whether two drafts would save the same job. */
export function sameDraft(a: Draft, b: Draft): boolean {
  const pick = (draft: Draft) => ({
    name: draft.name.trim(),
    days: [...new Set(draft.days)].sort(),
    time: draft.time,
    // A change between a schedule, a column and pull request comments, or of the column or repository, is a change too.
    wake: wakeToSave(draft),
    runner: draft.runner,
    effort: draft.effort,
    model: draft.model,
    connectors: draft.connectors,
    skills: draft.skills,
    steps: stepsToSave(draft),
  });
  return JSON.stringify(pick(a)) === JSON.stringify(pick(b));
}

/**
 * What a job does in one line under its name: when it wakes up, who runs it, how its last run went and when it next
 * wakes up, such as "Weekdays at 08:30 · runs as Ada · last run Done, 2 min ago · next Tomorrow 08:30".
 */
export function jobLine(
  detail: {
    agent: { name: string } | null;
    lastRun: { words: string; at: number | null };
    nextWake: number | null;
    on: boolean;
  },
  schedule: string,
  now: Date = new Date(),
): string {
  const parts = [schedule];
  if (detail.agent) parts.push(`runs as ${detail.agent.name}`);
  if (detail.lastRun.at === null) parts.push("not run yet");
  else {
    const when = ago(detail.lastRun.at, now.getTime());
    parts.push(`last run ${detail.lastRun.words.toLowerCase()}, ${when.charAt(0).toLowerCase()}${when.slice(1)}`);
  }
  if (!detail.on) parts.push("switched off, so it does not wake up");
  else if (detail.nextWake !== null) parts.push(`next ${wakeWords(new Date(detail.nextWake), now)}`);
  return parts.join(" · ");
}

/**
 * When the draft wakes, in the form the daemon saves: its days and time, the column a card lands in, the pull request
 * comments or the emails that arrive (card kcard_716c18fa97).
 */
export function wakeToSave(
  draft: Pick<Draft, "days" | "time" | "everyMinutes" | "cardColumn" | "cardPerHour" | "pullRequestComment" | "email">,
):
  | { schedule: { days: number[]; time: string } | { days: number[]; everyMinutes: number } }
  | { card: { column: string; perHour: number } }
  | { pullRequestComment: { repository?: string; perHour: number } }
  | { email: { address?: string; folder: string; from: string[]; subject: string[]; perHour: number } } {
  if (draft.email) {
    const { address, folder, from, subject, perHour } = draft.email;
    const words = (list: string[]) => list.map((each) => each.trim()).filter((each) => each !== "");
    return {
      email: {
        ...(address && address.trim() !== "" && { address: address.trim().toLowerCase() }),
        folder: folder.trim() || "inbox",
        from: words(from),
        subject: words(subject),
        perHour,
      },
    };
  }
  if (draft.pullRequestComment) {
    const { repository, perHour } = draft.pullRequestComment;
    return { pullRequestComment: { ...(repository && repository.trim() !== "" && { repository: repository.trim() }), perHour } };
  }
  if (draft.cardColumn != null) return { card: { column: draft.cardColumn.trim(), perHour: draft.cardPerHour ?? 20 } };
  if (draft.everyMinutes) return { schedule: { days: draft.days, everyMinutes: draft.everyMinutes } };
  return { schedule: { days: draft.days, time: draft.time } };
}
