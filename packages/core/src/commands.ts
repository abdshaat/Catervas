/*
 * A command to the agent's program: a message that starts with "/" and a name, such as "/compact" or "/model opus".
 * The program reads the words after the name as its arguments, so Catervas adds nothing before or after one. A message
 * that starts with a path, such as "/home/notes.md is wrong", is not a command: Claude Code and Codex both hand it to
 * the model.
 */
const COMMAND = /^\s*\/([^\s/]+)(?=\s|$)/;

/** The name of the command a message starts with, in small letters, or null when it starts with none. */
export function commandNameOf(text: string): string | null {
  return COMMAND.exec(text)?.[1]?.toLowerCase() ?? null;
}

/** Whether a message is a command to the agent's program. */
export function isCommandText(text: string): boolean {
  return COMMAND.test(text);
}
