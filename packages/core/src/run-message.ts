/*
 * What Catervas sends an agent in a run of a job, in a round of a loop, or to write a loop, read back for the person.
 * The words are written in the daemon (job-runs.ts and loop-book.ts), whose tests read real messages back with this.
 */

import { NEW_LOOP_OPENING } from "./thread-title.js";

/** A message of a run as the chat shows it: what it is, the step's own words, and what Catervas added for the agent. */
export interface RunMessage {
  label: string;
  body: string;
  note: string;
}

const STEP = /^(?:Step of the job "(.+?)"|Round (\d+) of the loop "(.+?)"): (.+)$/gm;
const REPORT = "\n\nWhen this step is finished, call the finish_step tool";
const FIRST_WORDS = /^(?:This conversation is (?:a run of the job|round \d+ of the loop|the loop) "|(?:Step of the job|Round \d+ of the loop) "|The person looked at the work and asked for changes|Your work on this step was cut short,|The usage limit that stopped this step has ended\.|The loop reached its limit of work while you were on this step,)/;
const LOOP_IN_WORDS = `${NEW_LOOP_OPENING}, which they described on your Loops tab in these words:\n\n`;

/** Why a step is sent again, from the paragraph before it. */
function whyAgain(before: string): string {
  const changes = /^The person looked at the work and asked for changes(?:: "([^]*)")?/.exec(before);
  if (changes) return changes[1] === undefined ? "You asked for changes." : `You asked for changes: “${changes[1]}”`;
  if (before.startsWith("Your work on this step was cut short,")) return "Catervas sent this step again after a restart.";
  if (before.startsWith("The usage limit that stopped")) return "Catervas sent this step again after the usage limit ended.";
  if (before.startsWith("The loop reached its limit")) return "Catervas sent this step again after you said to go on.";
  return "";
}

/** Read a message of a run back. Null for any other message. */
export function readRunMessage(text: string): RunMessage | null {
  if (text.startsWith(LOOP_IN_WORDS)) {
    const end = text.lastIndexOf("\n\nA loop is one piece of work that you repeat in rounds.");
    return end === -1 ? null : { label: "The loop you described", body: text.slice(LOOP_IN_WORDS.length, end).trim(), note: text.slice(end).trim() };
  }
  const reminder = /^You ended your reply without reporting the step "(.+?)"\. If it is finished, call the finish_step tool/.exec(text);
  if (reminder) return { label: "Reminder from Catervas", body: `The agent did not report the step “${reminder[1]}”, so Catervas asks for the report.`, note: text };
  if (!FIRST_WORDS.test(text)) return null;
  const end = text.lastIndexOf(REPORT);
  // The last such line is the step's own. An earlier one can be in a comment from GitHub that started the run.
  const step = [...text.slice(0, Math.max(end, 0)).matchAll(STEP)].at(-1);
  if (!step) return null;
  const [line, job, round, loop, label] = step;
  const before = text.slice(0, step.index).trim();
  const words = text.slice(step.index + line.length, end).trim();
  const title = label!.replace(/\. Answer this yes-or-no question\.$/, "");
  return {
    label: `${job !== undefined ? `Job “${job}”` : `Loop “${loop}”, round ${round}`}: ${title}`,
    body: [whyAgain(before), words].filter((each) => each !== "").join("\n\n"),
    note: [before, text.slice(end).trim()].filter((each) => each !== "").join("\n\n"),
  };
}
