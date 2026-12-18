/**
 * The fixed steps around Cato's work on a card (epic kcard_00f632befa, spec "Context center: each project's context
 * for Cato", section "Fixed steps around Cato's work"). Catervas runs them itself, so that Cato cannot skip them:
 *
 * 1. Verify: before a pull request, Catervas runs the repository's verify command in Cato's working copy. On a
 *    failure Cato gets only the failing lines, at most FIXED_STEP_LIMITS.failingLines characters.
 * 2. The finish refusal: Catervas refuses to move a card to the finished column while one of its acceptance checks
 *    is open or failed.
 * 3. The forgotten pull request: when a card's conversation ends with commits on the card's branch and no pull
 *    request, Catervas opens one and says so on the card.
 * 4. The repair limit: after REPAIR_LIMIT failed repairs of the same fault, Catervas stops the card's work and writes
 *    the cause on the card.
 *
 * Goose's Stop hook and a recipe's retry part both run in a session that Catervas opens over ACP (goose-acp 1.62.0,
 * tried on 15 December 2026). Catervas still runs the steps itself: the hook lives in Cato's own home folder, which
 * Cato can change, and a failed retry check puts the conversation back to its first message, so Cato loses its work.
 *
 * This file holds the parts with no input or output, the same on both hosts. daemon context/fixed-steps.ts runs them.
 */

import type { AcceptanceCheck } from "./acceptance.js";
import { projectSections } from "./context.js";

export const FIXED_STEP_LIMITS = {
  /** The failing lines of a verify run that Cato gets. */
  failingLines: 4000,
  /** The longest verify command Catervas runs. */
  command: 500,
  /** How long one verify run may take. */
  verifyMs: 20 * 60_000,
};

/**
 * Failed repairs of one fault before Catervas stops the card's work: the first failed verify is the fault, and each
 * failed verify after it is a failed repair. This is the limit of the MVP's software factory (core factory.ts).
 */
export const REPAIR_LIMIT = 3;

/** The branch of a card's code work, which Catervas names in the card's first message: `card/<card id>`. */
export function cardBranch(cardId: string): string {
  return `card/${cardId}`;
}

const FULL_NAME = /\b[\w.-]+\/[\w.-]+\b/;

/**
 * The verify command of one repository, as the project description gives it, or null when it gives none:
 *
 * - A line that says "verify" and holds a command in backticks, such as "Verify command: `pnpm test`".
 * - A line in a section whose heading says "verify", with a command in backticks.
 *
 * A line that names this repository (its full name or its short name) wins. Else a line that names no repository
 * serves every repository. A line that names another repository is not this one's.
 */
export function verifyCommandOf(project: string, repository: string): string | null {
  const full = repository.toLowerCase();
  const short = full.split("/").pop() ?? full;
  const candidates: { command: string; context: string }[] = [];
  for (const section of projectSections(project)) {
    const verifySection = /\bverif(y|ies|ication)\b/i.test(section.heading);
    let inCode = false;
    for (const line of section.text.split("\n").slice(section.heading === "" ? 0 : 1)) {
      if (/^\s*(```|~~~)/.test(line)) {
        inCode = !inCode;
        continue;
      }
      if (inCode) continue;
      if (!verifySection && !/\bverif(y|ies|ication)\b/i.test(line)) continue;
      // A repository's name in backticks is not its command, as in "- `acme/shop`. Verify command: `sh verify.sh`":
      // the first other span after the word "verify" is, else the first other span of the line.
      const spans = [...line.matchAll(/`([^`\n]+)`/g)].map((match) => ({ text: match[1]!.trim(), at: match.index ?? 0 }));
      const isName = (text: string) => /^[\w.-]+\/[\w.-]+$/.test(text) || text.toLowerCase() === short;
      const word = /\bverif(y|ies|ication)\b/i.exec(line)?.index;
      const command = (spans.find((span) => word !== undefined && span.at > word && !isName(span.text)) ?? spans.find((span) => !isName(span.text)))?.text;
      if (!command || command.length > FIXED_STEP_LIMITS.command) continue;
      // This repository's own name in backticks still names it; any other span says nothing about the repository.
      const said = line.replace(/`([^`\n]*)`/g, (_whole, text: string) => ([full, short].includes(text.trim().toLowerCase()) ? ` ${text} ` : " "));
      candidates.push({ command, context: `${verifySection ? section.heading : ""} ${said}`.toLowerCase() });
    }
  }
  const names = (context: string) => context.includes(full) || new RegExp(`(^|[^\\w.-])${short.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^\\w.-]|$)`).test(context);
  const own = candidates.find((each) => names(each.context));
  if (own) return own.command;
  return candidates.find((each) => !FULL_NAME.test(each.context))?.command ?? null;
}

// Terminal colour codes and other escape sequences, which tools print and Cato does not need.
const ESCAPES = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007]*\u0007/g;
const FAILING = /\b(fail(s|ed|ing|ure)?|error(s)?|err!|assert(ion)?|expected|panic(ked)?|traceback|exception|cannot|not found|exit code [1-9])\b|✗|×|✖/i;

/**
 * The lines of a failed verify run that Cato needs, at most `limit` characters: each line that names a failure with
 * the two lines after it, and the last three lines of the output, where test programs write their summary. With no
 * such line, the end of the output. The text is never longer than the limit.
 */
export function failingLines(output: string, limit = FIXED_STEP_LIMITS.failingLines): string {
  const lines = output.replace(ESCAPES, "").replace(/\r\n?/g, "\n").split("\n").map((line) => line.trimEnd());
  const keep = new Set<number>();
  lines.forEach((line, index) => {
    if (FAILING.test(line)) for (let next = index; next <= index + 2 && next < lines.length; next++) keep.add(next);
  });
  const filled = lines.map((line, index) => ({ line, index })).filter(({ line }) => line.trim() !== "");
  for (const { index } of filled.slice(-3)) keep.add(index);
  const picked = keep.size > 0 ? [...keep].sort((a, b) => a - b) : filled.map(({ index }) => index);
  let text = "";
  let previous = -1;
  for (const index of picked) {
    if (previous >= 0 && index > previous + 1) text += "…\n";
    text += `${lines[index]}\n`;
    previous = index;
  }
  text = text.trim();
  if (text.length <= limit) return text;
  // The summary at the end is kept whole when it fits, and the first failures fill the rest.
  const tail = filled.slice(-3).map(({ line }) => line).join("\n");
  const marker = (cut: number) => `\n… (${cut} more characters cut)\n`;
  const room = limit - tail.length - marker(text.length).length;
  if (room > 200) return `${text.slice(0, room)}${marker(text.length - room - tail.length)}${tail}`.slice(0, limit);
  return text.slice(0, limit);
}

/** The sentence with which Catervas refuses to finish a card whose checks are not all passed, or null when all are. */
export function finishRefusal(title: string, checks: readonly AcceptanceCheck[]): string | null {
  const notPassed = checks.filter((check) => check.state !== "passed");
  if (notPassed.length === 0) return null;
  const list = notPassed.map((check) => `${check.position}. [${check.state}] ${check.requirement} (${check.id})`).join("\n");
  return (
    `"${title}" cannot be finished yet: ${notPassed.length === 1 ? "one acceptance check is" : `${notPassed.length} acceptance checks are`} not passed. ` +
    `Only Catervas's checking steps and the person mark a check passed, each with its evidence. ` +
    `Open the pull request with open_pull_request and name the checks it covers, so that verify can mark them, or ask the person on the card.\n${list}`
  );
}

/**
 * The refusal to finish a card whose branch has commits that verify has not checked yet, or null when every check
 * passed. It names the commits first, because verify has not run on the card at all.
 */
export function unverifiedFinishRefusal(title: string, branch: string, ahead: number, checks: readonly AcceptanceCheck[]): string | null {
  const refusal = finishRefusal(title, checks);
  if (refusal === null) return null;
  return `The card's branch ${branch} has ${ahead === 1 ? "1 commit" : `${ahead} commits`} that verify has not checked yet. ${refusal}`;
}

/**
 * The last line of Catervas's message about a failed verify. Catervas knows the reply to that message by its first or its
 * last words, because a long message can be kept in several pieces.
 */
export const VERIFY_FAILED_END = "(Catervas's verify step sent this message.)";

/** What Catervas tells Cato in the card's conversation after a failed verify. */
export function verifyFailedWords(args: { command: string; commit: string; failing: string; repair: number }): string {
  return [
    `Catervas ran the verify command \`${args.command}\` at commit ${args.commit.slice(0, 12)} in your working copy, and it failed.`,
    `Fix the fault, commit, and open the pull request with open_pull_request. This is repair ${args.repair} of ${REPAIR_LIMIT}. After ${REPAIR_LIMIT} failed repairs Catervas stops the card's work.`,
    "",
    "The failing lines:",
    args.failing,
    "",
    VERIFY_FAILED_END,
  ].join("\n");
}

/** The comment Catervas writes on the card when it stops the card's work. */
export function stoppedWords(args: { command: string; commit: string; failing: string }): string {
  const first = args.failing.split("\n").find((line) => FAILING.test(line)) ?? args.failing.split("\n")[0] ?? "";
  return `Catervas stopped the work on this card: verify (\`${args.command}\`) failed after ${REPAIR_LIMIT} repairs, last at commit ${args.commit.slice(0, 12)}. The first failing line: ${first.slice(0, 200)}`.slice(0, 600);
}
