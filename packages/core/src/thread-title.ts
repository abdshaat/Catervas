/*
 * The name of a thread comes from the person's words. A program can name a conversation after its first message with
 * the text that Catervas adds to it, and every list then held "Catervas workspace context" several times (user test of
 * 28 December 2026). Nobody could tell those threads apart.
 */

import { NEW_JOB_OPENING, readNewJobMessage } from "./new-job-message.js";
import { titleWithoutNote, withoutWorkspaceNote } from "./workspace-note.js";

/** How the message starts that asks an agent for a loop which the person described in words. */
export const NEW_LOOP_OPENING = "The person wants a loop";

/** A name as the lists show it: one line, at most 80 characters. */
export function shortTitle(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > 80 ? `${line.slice(0, 79)}…` : line;
}

/** A kept name as every list shows it: without Catervas's own words, or null when nothing else was in it. */
export function shownTitle(title: string | null): string | null {
  const own = titleWithoutNote(title ?? "").trim();
  if (own.startsWith(NEW_JOB_OPENING)) return "New job";
  if (own.startsWith(NEW_LOOP_OPENING)) return "New loop";
  return own || null;
}

/** The words of a first message that name its thread until the program gives it a name. */
export function titleOfMessage(text: string): string {
  const { body } = withoutWorkspaceNote(text);
  const job = readNewJobMessage(body);
  return job ? `New job: ${job.words}` : body;
}

/**
 * Whether a name that a program made is about the person's words. One about Catervas itself is not, unless `words`, the
 * present name and the person's last message, speak of Catervas too.
 */
export function ownWordsTitle(title: string, words: readonly (string | null | undefined)[]): boolean {
  if (title.startsWith(NEW_JOB_OPENING) || title.startsWith(NEW_LOOP_OPENING)) return false;
  return !/catervas/i.test(title) || words.some((each) => /catervas/i.test(titleOfMessage(each ?? "")));
}
