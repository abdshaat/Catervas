/**
 * Acceptance checks and the handover of a board card (epic kcard_00f632befa, spec "Context center: each project's
 * context for Cato", sections "Acceptance checks" and "The handover between conversations").
 *
 * The card holds the short-term state of its work, so that the context files stay free of it. Its acceptance checks
 * say what must hold before the card is finished. Catervas keeps them: Cato reads them with read_acceptance_checks,
 * and only the person and Catervas's own steps (verify, the evaluator) add, change or mark one. Its handover is the
 * progress note that each conversation of the card writes at its end with write_card_handover: what is finished,
 * what is open and what failed. A new conversation of the card reads both first, so that it goes on from the first
 * open check instead of doing the work again.
 *
 * Both hosts keep them in the same tables (daemon context/schema.ts), by the card, so that they go with a card that
 * moves to another workspace. The handover here is not the hand-over note of an epic's task, which finish_task
 * writes once for the tasks that wait for it (kanban_card_handovers).
 */

import { cardBranch } from "./fixed-steps.js";

export const ACCEPTANCE_STATES = ["open", "passed", "failed"] as const;
export type AcceptanceState = (typeof ACCEPTANCE_STATES)[number];

/** A check's id: `chk_` and 8 hex characters. */
export const ACCEPTANCE_CHECK_ID = /^chk_[0-9a-f]{8}$/;

/** A commit as a check or handover names it: 7 to 40 hex characters. */
export const COMMIT_ID = /^[0-9a-f]{7,40}$/i;

/** Who marks a check besides a person: Catervas's own steps. */
export const ACCEPTANCE_SETTERS = { verify: "Catervas verify", evaluator: "Catervas evaluator" } as const;

/** The size limits, in characters. */
export const ACCEPTANCE_LIMITS = {
  /** The checks of one card. */
  checks: 20,
  requirement: 500,
  howToCheck: 500,
  evidence: 1000,
  /** The handover's note. It goes into each first message of the card's conversations. */
  handover: 4000,
  /** The evidence of one check as the first message shows it. */
  evidenceShown: 200,
};

/** One acceptance check of a card. */
export interface AcceptanceCheck {
  card: string;
  id: string;
  /** The place in the card's list, from 1. */
  position: number;
  /** What must hold, such as "A saved invoice shows its number". */
  requirement: string;
  /** How to check it, such as a test or a step in the running app. Empty when the requirement says it. */
  howToCheck: string;
  state: AcceptanceState;
  /** What showed the state: a test run, a pull request or a screenshot. Empty while the check is open. */
  evidence: string;
  /** Who marked it passed or failed: a person's name, or one of ACCEPTANCE_SETTERS. Null while it is open. */
  setBy: string | null;
  createdAt: number;
  createdBy: string;
  updatedAt: number;
}

/** The progress note of a card, which each new conversation of the card reads first. */
export interface Handover {
  card: string;
  note: string;
  /** The last commit of the card's work, when the conversation gave one. */
  lastCommit: string | null;
  updatedAt: number;
  /** The agent's or person's name. */
  updatedBy: string;
}

/** The label that marks a bug card on the board, in any case. The loop template "Fix the bugs" uses it too. */
export const BUG_LABEL = "bug";

/**
 * The first check of a bug card (spec "Context center", section "Acceptance checks": "For a bug, the first check is a
 * test that fails before the fix"). Cato names it with its evidence when it opens the pull request, as any other check.
 */
export const BUG_FIRST_CHECK = {
  requirement: "A test reproduces the bug and fails before the fix",
  howToCheck: "Write a test that shows the bug. Run it: it fails on the code before the fix and passes after the fix. Name both runs as the evidence.",
} as const;

/** Whether the card is a bug card: one of its labels is "Bug", in any case. Words in the title do not count. */
export function isBugCard(labels: readonly string[]): boolean {
  return labels.some((label) => label.trim().toLowerCase() === BUG_LABEL);
}

/**
 * The checks Catervas makes from a card when its work starts, with no model: each checklist line of the description
 * ("- [ ] …" or "- [x] …"), or else each sentence that starts with "Done when". A card labelled "Bug" gets
 * BUG_FIRST_CHECK first, also when its description names no check. Empty when the card has none of these, and then
 * only the person adds checks.
 */
export function checksFromCard(description: string, labels: readonly string[] = []): { requirement: string; howToCheck: string }[] {
  const clip = (text: string) => (text.length > ACCEPTANCE_LIMITS.requirement ? `${text.slice(0, ACCEPTANCE_LIMITS.requirement - 1)}…` : text);
  const listed = [...description.matchAll(/^\s*[-*]\s+\[[ xX]\]\s+(.+?)\s*$/gm)].map((match) => match[1]!).filter((text) => text !== "");
  const found = listed.length > 0 ? listed : [...description.matchAll(/(?:^|[.!?]\s+|\n)(Done when\b[^\n]*?[.!?])(?=\s|$)/g)].map((match) => match[1]!.trim());
  const first = isBugCard(labels) ? [{ ...BUG_FIRST_CHECK }] : [];
  return [...first, ...found.map((text) => ({ requirement: clip(text), howToCheck: "" }))].slice(0, ACCEPTANCE_LIMITS.checks);
}

const day = (at: number) => new Date(at).toISOString().slice(0, 10);
const cut = (text: string, limit: number) => (text.length > limit ? `${text.slice(0, limit - 1)}…` : text);

/** One check as a line the agent reads. */
export function checkLine(check: AcceptanceCheck): string {
  const how = check.howToCheck ? ` How to check: ${check.howToCheck}` : "";
  const evidence = check.evidence ? ` Evidence (${check.setBy ?? "?"}): ${cut(check.evidence, ACCEPTANCE_LIMITS.evidenceShown)}` : "";
  return `${check.position}. [${check.state}] ${check.requirement}${how}${evidence} (${check.id})`;
}

/**
 * What the first message of a card's new conversation says about the card's work: its handover and its acceptance
 * checks, with the first open or failed check named, and the rule to write the handover before the conversation ends.
 */
export function cardWorkNote(cardId: string, handover: Handover | null, checks: readonly AcceptanceCheck[]): string {
  const next = checks.find((check) => check.state !== "passed");
  const lines: string[] = [];
  if (handover || checks.length > 0) {
    lines.push(
      `The work on card ${cardId} so far, as Catervas keeps it. Read it before you start. Go on from the first check that is not passed, and do not repeat the work that the handover says is finished.`,
    );
  }
  if (handover) {
    lines.push(
      "",
      `The card's handover, written ${day(handover.updatedAt)} by ${handover.updatedBy}${handover.lastCommit ? `, at commit ${handover.lastCommit}` : ""}:`,
      cut(handover.note, ACCEPTANCE_LIMITS.handover),
    );
  }
  if (checks.length > 0) {
    lines.push(
      "",
      "The card's acceptance checks. You can read them again with read_acceptance_checks. Only the person and Catervas's checking steps mark a check passed or failed:",
      ...checks.map(checkLine),
    );
    lines.push(next ? `The next check to work on is ${next.position} (${next.id}).` : "Every check is passed.");
  }
  if (lines.length > 0) lines.push("");
  lines.push(
    `Before this conversation ends, write how the card's work stands with write_card_handover: what is finished, what is open and what failed, with the last commit. A later conversation of the card reads it first.`,
    "",
    `If the card needs code, do the work on the branch \`${cardBranch(cardId)}\`, in a worktree of your own, and open its pull request with open_pull_request: Catervas runs the repository's verify command first. If a conversation ends with commits on that branch and no pull request, Catervas opens one.`,
  );
  return lines.join("\n");
}
