/**
 * The second check around Cato's work on a card (epic kcard_00f632befa, card kcard_b19d73b397, spec "Context center:
 * each project's context for Cato", section "The second check"): the judge and the evaluator. Catervas runs both
 * itself, after verify, so that Cato cannot skip them.
 *
 * - The judge. After verify passes at a commit, and before the pull request, Catervas asks a separate conversation of
 *   the card's own agent to compare the change with the card, its acceptance checks and its scope. The judge answers
 *   once, with judge_change: accept or refuse, the reason, the checks the change shows it meets, and the checks that
 *   need a screen to test. A refusal counts as a failed repair (REPAIR_LIMIT). Verify marks passed only the checks that
 *   Cato named with its evidence and the judge found met; Cato's own word is not enough.
 * - The evaluator. When the judge names checks that need a screen, Catervas opens another separate conversation of
 *   the card's agent once the pull request is open. It makes its own worktree at the tested commit, starts the app,
 *   tries each such check in Chromium as a person does, saves a screenshot and marks the check with
 *   mark_acceptance_check. It does not change code.
 *
 * Both run as jobs that Catervas makes itself (context-judge and context-evaluator), as context-cleanup does: a job
 * already opens a conversation with a new context on both hosts, gives it the step, and keeps the run's conversation,
 * which is the proof that a judge_change or mark_acceptance_check call comes from that run. Catervas cannot call a model
 * itself for every way that a workspace connects Cato to a model (a Claude subscription token and a ChatGPT plan reach
 * a model only through the agent program), so the judge is one short conversation, not one bare model call.
 *
 * This file holds the parts with no input or output, the same on both hosts. daemon context/fixed-steps.ts runs them.
 */

import { checkLine, type AcceptanceCheck } from "./acceptance.js";
import { REPAIR_LIMIT } from "./fixed-steps.js";

/** The names of the jobs, as the Schedule tab shows them. */
export const JUDGE_JOB = "context-judge";
export const EVALUATOR_JOB = "context-evaluator";

export const SECOND_CHECK_LIMITS = {
  /** A job step holds at most 10,000 characters (WORKFLOW_LIMITS.text): the judge's step is cut to this. */
  step: 9_800,
  /** The judge's reason, and the evaluator's evidence for one check, as the tools take them. */
  reason: 1_000,
  /** The screenshots one mark_acceptance_check attaches to the card. */
  screenshots: 5,
  /** The list of changed files the judge reads. */
  files: 2_000,
};

/** Where the second check of one card stands, kept with the card's fixed steps (card_fixed_steps.second_check). */
export interface SecondCheck {
  judge?: JudgeState;
  evaluator?: EvaluatorState;
}

/** The pull request Cato asked for with open_pull_request, which Catervas opens once the judge accepts. */
export interface PullRequestAsk {
  title: string;
  body: string;
  checks: { check: string; evidence: string }[];
  /** The agent's name. */
  by: string;
}

export type JudgeVerdict = "accepted" | "refused";

/** The judge of one commit of the card's branch. */
export interface JudgeState {
  commit: string;
  /**
   * waiting: the run has not started, such as while another card's judge runs. running: its run is going. accepted and
   * refused: the judge answered. none: the run ended, or could not start, with no answer; the pull request then opens
   * with a line that says so, so that a judge that cannot run never holds the work back.
   */
  state: "waiting" | "running" | JudgeVerdict | "none";
  runId: string | null;
  /** The card's agent, which also runs the judge, and the card's conversation, where Cato hears the answer. */
  agentId: string;
  conversation: string | null;
  /** The step's text, made when verify passed, while the card's working copy was at hand. */
  step: string;
  reason: string;
  /** The checks the change shows it meets, and the checks that need a screen to test. */
  met: string[];
  screen: string[];
  /** What open_pull_request asked for, or null: the conversation forgot the pull request. */
  ask: PullRequestAsk | null;
  /** Whether Catervas told Cato the answer in the card's conversation. */
  told: boolean;
  at: number;
}

/** The evaluator of one commit, run once the pull request is open. */
export interface EvaluatorState {
  commit: string;
  state: "waiting" | "running" | "done" | "none";
  runId: string | null;
  agentId: string;
  conversation: string | null;
  step: string;
  /** The checks it tests, and those it marked. */
  checks: string[];
  marked: string[];
  pullRequest: string;
  /** Why the run gave no answer, when it gave none. */
  reason?: string;
  at: number;
}

/** The last line of Catervas's message about a refusal of the judge, by which the reply to it is known. */
export const JUDGE_REFUSED_END = "(Catervas's judge sent this message.)";
/** The first words of that message. */
export const JUDGE_REFUSED_MARK = "Catervas's judge refused the change";

const cut = (text: string, limit: number) => (text.length > limit ? `${text.slice(0, limit - 1)}…` : text);

/**
 * The judge's step: the card, its checks, the checks Cato named with its evidence, the changed files and as much of the
 * change as fits. At most SECOND_CHECK_LIMITS.step characters.
 */
export function judgeStepText(args: {
  cardId: string;
  title: string;
  description: string;
  checks: readonly AcceptanceCheck[];
  named: readonly { check: string; evidence: string }[];
  repository: string;
  base: string;
  commit: string;
  files: string;
  diff: string;
}): string {
  const named = args.named.length > 0 ? args.named.map((each) => `- ${each.check}: ${cut(each.evidence.replace(/\s+/g, " "), 300)}`).join("\n") : "- (none)";
  const head = [
    `You are Catervas's judge for the card "${args.title}" (${args.cardId}). Verify passed at commit ${args.commit.slice(0, 12)} of ${args.repository}. Compare the change with the card, its acceptance checks and its scope. Do not change anything, do not run tools other than the two below, and do not read other files: everything you need is here.`,
    "",
    "Answer once with judge_change:",
    '- verdict "accept" when every part of the change serves the card. Refuse ("refuse") a change that goes beyond the card, such as work for another card, unasked features, rewrites of unrelated code, removed or weakened tests, or changed checks. Small changes that the work needs, such as a test or an import, are within the card.',
    "- reason: one or two sentences. For a refusal, name the part that goes beyond the card, so that the builder can take it out.",
    "- met: the ids of the checks this change shows it meets, from its code and tests. Name a check only when the change holds its evidence.",
    "- screen: the ids of the checks that a person must try on a screen, such as a page, a form or a button. Catervas's evaluator tests those in a browser.",
    "Then report the step with finish_step.",
    "",
    "The card:",
    cut(args.description.trim() || "(no description)", 1_500),
    "",
    "Its acceptance checks:",
    ...(args.checks.length > 0 ? args.checks.map(checkLine) : ["(none)"]),
    "",
    "The checks the builder says the change meets, with its evidence:",
    named,
    "",
    `The changed files, against ${args.base}:`,
    cut(args.files.trim() || "(none)", SECOND_CHECK_LIMITS.files),
    "",
    "The change:",
  ].join("\n");
  const room = SECOND_CHECK_LIMITS.step - head.length - 120;
  const diff = args.diff.length <= room ? args.diff : `${args.diff.slice(0, Math.max(0, room))}\n… (the rest of the change is cut: judge it from the list of files)`;
  return `${head}\n${diff}`.slice(0, SECOND_CHECK_LIMITS.step);
}

/** The evaluator's step: where the tested commit is, and the checks to try on a screen. */
export function evaluatorStepText(args: {
  cardId: string;
  title: string;
  repository: string;
  branch: string;
  commit: string;
  pullRequest: string;
  checks: readonly AcceptanceCheck[];
}): string {
  return [
    `You are Catervas's evaluator for the card "${args.title}" (${args.cardId}). Test the card's checks below on a screen, as a person does, and mark each one. You test only: never change, commit or push code, and never open a pull request.`,
    "",
    `1. In your project folder, make a new worktree of commit ${args.commit} of ${args.repository}, detached from any branch. If your folder has no copy of the repository, clone it first. The commit is on the branch ${args.branch} and in the pull request ${args.pullRequest}.`,
    "2. Install what the app needs and start it, as its README or the project description says.",
    "3. For each check, open the app in Chromium. Use Playwright's browser tools if you have them. Else run a Playwright script with Chromium from the shell, for example with `npx -y playwright@1.66.0`, and install Chromium with `npx -y playwright@1.66.0 install chromium` if it is missing.",
    "4. Try the check as a person does, and save a screenshot as a PNG file in your project folder.",
    '5. Mark the check with mark_acceptance_check: state "passed" or "failed", the evidence (what you did and what you saw), and the screenshot\'s path. Mark each check once.',
    "6. Stop the app, remove the worktree, and report the step with finish_step.",
    "",
    "The checks to test:",
    ...args.checks.map(checkLine),
  ].join("\n");
}

/** What Catervas tells Cato in the card's conversation after the judge refused a change. */
export function judgeRefusedWords(args: { commit: string; reason: string; repair: number }): string {
  return [
    `${JUDGE_REFUSED_MARK} at commit ${args.commit.slice(0, 12)}, because it goes beyond the card:`,
    args.reason,
    "",
    `Take out what goes beyond the card, commit, and open the pull request again with open_pull_request. This is repair ${args.repair} of ${REPAIR_LIMIT}. After ${REPAIR_LIMIT} failed repairs Catervas stops the card's work.`,
    "",
    JUDGE_REFUSED_END,
  ].join("\n");
}

/** The comment Catervas writes on the card when a refusal of the judge stops the card's work. */
export function judgeStoppedWords(args: { commit: string; reason: string }): string {
  return `Catervas stopped the work on this card: the judge refused the change after ${REPAIR_LIMIT} repairs, last at commit ${args.commit.slice(0, 12)}. Its reason: ${args.reason.slice(0, 300)}`.slice(0, 600);
}

/** The comment Catervas writes on the card when a check the evaluator tested failed and that stops the card's work. */
export function evaluatorStoppedWords(args: { commit: string; failed: readonly string[] }): string {
  return `Catervas stopped the work on this card: the evaluator found check ${args.failed.join(", ")} failed after ${REPAIR_LIMIT} repairs, last at commit ${args.commit.slice(0, 12)}.`.slice(0, 600);
}
