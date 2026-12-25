/*
 * The note Catervas adds at the end of the first message of a conversation with an agent in a workspace: what is
 * going on in the workspace as the conversation opens, and the workspace's knowledge pages. It goes in the message
 * and not in the note written when the agent starts, because the board, the calendar and the pages change while an
 * agent runs, as the people of a workspace do (see peopleNote).
 *
 * It sits between two marks at the very end of the message, so that the chat can take it off before it shows what
 * the person wrote. Words inside it that come from people never hold the marks: titles are made one line with no
 * angle brackets first (workspace-context.ts in the daemon).
 */

import { isCommandText } from "./commands.js";

export const WORKSPACE_NOTE_START = "<catervas-workspace>";
export const WORKSPACE_NOTE_END = "</catervas-workspace>";

/**
 * Whether a first message may carry the note. A command to the agent's program, such as /compact or a skill, may not:
 * its words after the name are read as its arguments, so nothing is added to it.
 */
export function takesWorkspaceNote(text: string): boolean {
  return !isCommandText(text);
}

/** A message with the note at its end. An empty note leaves the message as it was. */
export function withWorkspaceNote(text: string, note: string): string {
  const body = note.trim();
  if (body === "") return text;
  return `${text.replace(/\s+$/, "")}${text.trim() === "" ? "" : "\n\n"}${WORKSPACE_NOTE_START}\n${body}\n${WORKSPACE_NOTE_END}`;
}

/** A message read back: what was written, and the note Catervas added at its end, or null when it has none. */
export function withoutWorkspaceNote(text: string): { body: string; note: string | null } {
  const trimmed = text.replace(/\s+$/, "");
  if (!trimmed.endsWith(WORKSPACE_NOTE_END)) return { body: text, note: null };
  const at = trimmed.lastIndexOf(WORKSPACE_NOTE_START);
  if (at === -1 || (at > 0 && !/\n\n$/.test(trimmed.slice(0, at)))) return { body: text, note: null };
  const note = trimmed.slice(at + WORKSPACE_NOTE_START.length, trimmed.length - WORKSPACE_NOTE_END.length).trim();
  return { body: trimmed.slice(0, at).replace(/\s+$/, ""), note };
}
