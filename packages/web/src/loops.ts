import type { LoopRunView, LoopTemplateView, LoopView, SessionView } from "@catervas/daemon";

/**
 * The words and small sums of the Loops tab, kept apart from the screen so that the tests can cover them. A loop is
 * work an agent repeats round after round, until a yes-or-no question after a round is answered no.
 */

/** A loop being written or changed on the tab, as its fields hold it. */
export interface LoopDraft {
  name: string;
  work: string;
  goOn: string;
  /** Whether the loop has limits of its own, rather than those of Settings. */
  ownLimits: boolean;
  /** As typed, so that a half-typed number is kept while the person types. */
  rounds: string;
  hours: string;
  effort: string;
  /** "each": a new conversation for each round; "one": one conversation for all rounds. */
  conversations: "each" | "one";
}

/** A new loop with nothing written in it yet. */
export function emptyLoop(defaults: { rounds: number; minutes: number }): LoopDraft {
  return {
    name: "",
    work: "",
    goOn: "",
    ownLimits: false,
    rounds: String(defaults.rounds),
    hours: hoursText(defaults.minutes),
    effort: "agent",
    conversations: "each",
  };
}

export function draftOfLoop(loop: LoopView): LoopDraft {
  return {
    name: loop.name,
    work: loop.work,
    goOn: loop.goOn,
    ownLimits: loop.rounds !== null || loop.minutes !== null,
    rounds: String(loop.rounds ?? loop.limits.rounds),
    hours: hoursText(loop.minutes ?? loop.limits.minutes),
    effort: loop.effort,
    conversations: loop.conversations,
  };
}

/** Minutes as hours for a field, such as "2" or "1.5". */
export function hoursText(minutes: number): string {
  const hours = minutes / 60;
  return Number.isInteger(hours) ? String(hours) : String(Math.round(hours * 100) / 100);
}

/** A field of the loop's screen that a sentence about a mistake belongs to, so that the keyboard can go there. */
export type LoopField = "name" | "work" | "goOn" | "rounds" | "hours";

/** What a draft is saved as, or the sentence that says what to fix and in which field. */
export function loopToSave(
  draft: LoopDraft,
): { save: { name: string; work: string; goOn: string; rounds: number | null; minutes: number | null; effort: string; conversations: "each" | "one" } } | { problem: string; field: LoopField } {
  if (draft.name.trim() === "") return { problem: "Give the loop a name.", field: "name" };
  if (draft.work.trim() === "") return { problem: "Write what the agent does each round.", field: "work" };
  if (draft.goOn.trim() === "") return { problem: "Write the yes-or-no question the agent answers after each round.", field: "goOn" };
  let rounds: number | null = null;
  let minutes: number | null = null;
  if (draft.ownLimits) {
    const limits = limitsOf(draft.rounds, draft.hours);
    if ("problem" in limits) return limits;
    ({ rounds, minutes } = limits);
  }
  return { save: { name: draft.name.trim(), work: draft.work.trim(), goOn: draft.goOn.trim(), rounds, minutes, effort: draft.effort, conversations: draft.conversations } };
}

/** Rounds and hours as typed, as the numbers they are saved as, or the sentence that says what to fix. */
export function limitsOf(roundsText: string, hoursTyped: string): { rounds: number; minutes: number } | { problem: string; field: "rounds" | "hours" } {
  const rounds = Number(roundsText.trim());
  if (!Number.isInteger(rounds) || rounds < 1 || rounds > 500) return { problem: "Rounds must be a whole number from 1 to 500.", field: "rounds" };
  const hours = Number(hoursTyped.trim().replace(",", "."));
  const minutes = Math.round(hours * 60);
  if (!Number.isFinite(hours) || minutes < 1 || minutes > 24 * 60) return { problem: "Hours of work must be a number above 0 and at most 24, such as 2 or 1.5.", field: "hours" };
  return { rounds, minutes };
}

/** Whether two drafts are the same, so that Save is offered only when something changed. */
export function sameLoopDraft(a: LoopDraft, b: LoopDraft): boolean {
  return (Object.keys(a) as (keyof LoopDraft)[]).every((key) => a[key] === b[key]);
}

/** A length of work in words, such as "40 minutes" or "1 hour 20 minutes". */
export function workedWords(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "less than a minute";
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const parts = [hours > 0 ? (hours === 1 ? "1 hour" : `${hours} hours`) : "", rest > 0 ? (rest === 1 ? "1 minute" : `${rest} minutes`) : ""];
  return parts.filter(Boolean).join(" ");
}

/** How a loop stands, in a few words for its row, and the tone of its label. */
export function loopStateWords(loop: LoopView): { words: string; tone: "run" | "wait" | "idle" | "fail" | "done" } {
  if (loop.run?.asks) return { words: "Waiting for you", tone: "wait" };
  if (loop.state === "running") return { words: loop.run?.stopAfterRound ? "Stopping after this round" : "Running", tone: "run" };
  if (loop.state === "waiting") return { words: "Waiting for the agent", tone: "wait" };
  if (loop.state === "asking") return { words: "Waiting for you", tone: "wait" };
  if (loop.last?.state === "failed") return { words: "Failed", tone: "fail" };
  if (loop.last?.state === "done") return { words: "Finished", tone: "done" };
  return { words: "Stopped", tone: "idle" };
}

/** The line under a loop's name: where its run is, or how its last one ended. */
export function loopRunLine(loop: LoopView): string {
  const run: LoopRunView | null = loop.run ?? loop.last;
  if (!run) return `Not run yet. It asks you whether to go on after ${loop.limits.words}.`;
  const rounds = run.round === 1 ? "1 round" : `${run.round} rounds`;
  if (loop.run) {
    if (loop.state === "waiting") return loop.run.reason ?? "Waiting for the agent to be free.";
    if (loop.state === "asking") {
      return loop.run.waitingFor === "failed"
        ? `Round ${run.round} could not be done.`
        : `It reached its limit after ${rounds}.`;
    }
    if (run.asks) return `Round ${run.round} waits for your answer to this step.`;
    return `Round ${run.round}, ${workedWords(run.workedMs)} of work so far. It asks you after round ${run.until.round} or ${workedWords(run.until.workMs)} of work.`;
  }
  const how = run.state === "done" ? "Finished" : run.state === "failed" ? "Failed" : "Stopped";
  return `${how} after ${rounds} and ${workedWords(run.workedMs)} of work${run.reason ? `. ${run.reason}` : "."}`;
}

/** The choices of how a loop's rounds use conversations. */
export const CONVERSATION_CHOICES = [
  { value: "each", label: "A new conversation for each round" },
  { value: "one", label: "One conversation for all rounds" },
] as const;

/** How many rounds a loop's list of rounds shows before "Show all". */
export const ROUNDS_SHOWN = 8;

/**
 * The rounds of a run with what the agent did in each, the newest first: at most `most`, and how many earlier rounds
 * are left out. Empty when every round went on in one conversation.
 */
export function roundLinks(run: LoopRunView | null, most = ROUNDS_SHOWN): { shown: LoopRunView["rounds"]; hidden: number } {
  const rounds = [...(run?.rounds ?? [])].reverse();
  return { shown: rounds.slice(0, most), hidden: Math.max(0, rounds.length - most) };
}

/**
 * How near a run is to where it stops and asks, from 0 to 1: by its finished rounds or by its work, whichever is
 * nearer. A loop has no known end, so this is never how much of the work is done.
 */
export function limitPart(run: LoopRunView): number {
  const rounds = run.until.round > 0 ? (run.round - 1) / run.until.round : 0;
  const work = run.until.workMs > 0 ? run.workedMs / run.until.workMs : 0;
  return Math.min(1, Math.max(0, rounds, work));
}

/**
 * The loops as the tab lists them: the one that goes or waits for the person apart, for the top of the tab, and the
 * others by when they last ran or changed, the newest first. Until 25 December 2026 they stood in the order they were
 * made, all under the box for a new loop, so a loop that ran could be below the edge of the screen.
 */
export function loopOrder(loops: readonly LoopView[]): { going: LoopView[]; others: LoopView[] } {
  const latest = (loop: LoopView) => Math.max(loop.last?.endedAt ?? 0, loop.updatedAt);
  return {
    going: loops.filter((loop) => loop.state !== "stopped"),
    others: loops.filter((loop) => loop.state === "stopped").sort((a, b) => latest(b) - latest(a)),
  };
}

/** A copy of a loop to change and save as a new one. */
export function copyOfLoop(loop: LoopView): LoopDraft {
  return { ...draftOfLoop(loop), name: `${loop.name.slice(0, 73)} (copy)` };
}

/** The effort choices of a loop: as the agent is set, then the levels its harness offers. */
export function effortChoices(loop: Pick<LoopView, "efforts"> | null): { value: string; label: string }[] {
  return [{ value: "agent", label: "As the agent is set" }, ...(loop?.efforts ?? [])];
}

/** A template's words with its setup questions answered: each answer replaces its {key}. An empty answer keeps the key, for the person to see. */
export function fillTemplate(text: string, answers: Record<string, string>): string {
  return text.replace(/\{(\w+)\}/g, (whole, key: string) => {
    const answer = answers[key]?.trim();
    return answer ? answer : whole;
  });
}

/** The answers a template starts with. */
export function templateAnswers(template: LoopTemplateView): Record<string, string> {
  return Object.fromEntries(template.questions.map((question) => [question.key, question.answer]));
}

/**
 * A new loop's draft from a template, as Linear makes a separate draft from a loop template that the person reviews
 * before creating the loop. Its own limits are kept only when the template has some.
 */
export function draftFromTemplate(template: LoopTemplateView, answers: Record<string, string>, defaults: { rounds: number; minutes: number }): LoopDraft {
  const own = template.rounds !== null || template.minutes !== null;
  return {
    name: template.name,
    work: fillTemplate(template.work, answers),
    goOn: fillTemplate(template.goOn, answers),
    ownLimits: own,
    rounds: String(template.rounds ?? defaults.rounds),
    hours: hoursText(template.minutes ?? defaults.minutes),
    effort: template.effort,
    conversations: "each",
  };
}

/** Whether every setup question has an answer. */
export function answered(template: LoopTemplateView, answers: Record<string, string>): boolean {
  return template.questions.every((question) => (answers[question.key] ?? "").trim() !== "");
}

/** What the box for a new loop says after the agent got the person's words, by how the agent's conversation stands. */
export function loopWritingWords(name: string, status: SessionView["status"], saved: boolean): { text: string; failed: boolean } {
  if (saved) return { text: "The loop is saved. It is in the list, stopped.", failed: false };
  if (status === "waiting") return { text: `${name} waits for your answer before it writes the loop.`, failed: false };
  if (status === "done") return { text: `${name} finished, but saved no loop. Open the conversation, or describe the loop again.`, failed: true };
  return { text: `${name} writes the loop now. It appears in the list, stopped, when it is saved.`, failed: false };
}
