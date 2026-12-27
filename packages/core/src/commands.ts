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

/** Commands that only look at the agent's program or change how it runs. A skill, such as /code-review, asks for work. */
const UPKEEP = new Set(["clear", "compact", "config", "context", "cost", "effort", "fast", "help", "login", "logout", "mcp", "model", "status", "usage"]);

/** Whether a message is a command that asks the agent for no work, so that no request comes of it. */
export function isUpkeepCommand(text: string): boolean {
  const name = commandNameOf(text);
  return name !== null && UPKEEP.has(name);
}

/** Whether a message is a command to the agent's program. */
export function isCommandText(text: string): boolean {
  return COMMAND.test(text);
}
