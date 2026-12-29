import type { ToolKind } from "./events.js";
import { onlyReads, ownTool } from "./step-words.js";

/*
 * What a person must see of a step before they allow it, wherever the question shows: the dashboard, Home, Waiting on
 * you, Discord and Slack.
 */

/** Marks that turn the direction of the text after them, so that a command reads as something else. */
const DIRECTION_MARKS = /[\u202A-\u202E\u2066-\u2069]/g;

/** The text with each mark of direction written out, such as "[U+202E]", so that it reads in the order in which it runs. */
export function withMarksShown(text: string): string {
  return text.replace(DIRECTION_MARKS, (mark) => `[U+${mark.charCodeAt(0).toString(16).toUpperCase()}]`);
}

/** One thing that a step was given. The name is empty where the input has no fields. */
export interface AskedField {
  name: string;
  value: string;
}

/** The kinds of steps whose question names all that counts: the file or the words to look for. A change of a file shows in its thread. */
const SAYS_IT: ReadonlySet<ToolKind> = new Set<ToolKind>(["read", "edit", "delete", "move", "search", "think", "switch_mode"]);
/** Claude Code's field for a command that runs outside its sandbox. */
export const OUTSIDE = "dangerouslyDisableSandbox";
const flat = (text: string) => text.replace(/\s+/g, " ").trim();
const words = (name: string) => {
  const spaced = name.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").trim().toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
};

/**
 * What the agent itself wrote about why it runs a command, or null when it wrote nothing. Claude Code and Codex give it
 * beside the command. It is a claim of the agent, so the question shows it as the agent's words, never as a fact.
 */
export function saidWhy(asked: { tool: string; toolKind?: ToolKind | undefined; input?: string | undefined }): string | null {
  if (asked.toolKind !== "execute" || asked.input === undefined) return null;
  let given: unknown;
  try {
    given = JSON.parse(asked.input);
  } catch {
    return null;
  }
  const { description, justification } = (given ?? {}) as Record<string, unknown>;
  const why = [description, justification].find((each) => typeof each === "string" && each.trim() !== "");
  if (typeof why !== "string") return null;
  const line = flat(withMarksShown(why));
  return flat(asked.tool).includes(line) ? null : line;
}

/**
 * What a step was given and its question does not say. A program names a command in its question, but of the tool of a
 * service only the name, such as "mail: send_email". The address and the text of that email are here.
 */
export function unsaidOf(asked: { tool: string; toolKind?: ToolKind | undefined; input?: string | undefined; inputCut?: boolean | undefined }): AskedField[] {
  const { tool, toolKind, input } = asked;
  if (input === undefined || input.trim() === "" || (toolKind !== undefined && SAYS_IT.has(toolKind))) return [];
  const title = flat(tool);
  // A line that the question lost can hide a second command, so a text of several lines has to be there as it is.
  const said = (value: string) => title.includes(flat(value)) && (!value.trim().includes("\n") || tool.includes(value.trim()));
  const whole = () => (said(input) ? [] : [{ name: "", value: input }]);
  // Only the start of the input is here. A long command that the question holds begins with what the input begins with.
  if (asked.inputCut) {
    const start = toolKind === "execute" ? /^\s*\{\s*"command":\s*("(?:[^"\\]|\\.)*)/.exec(input)?.[1] : undefined;
    try {
      if (start !== undefined && tool.trim().startsWith((JSON.parse(`${start}"`) as string).trim())) return [];
    } catch {
      // It was cut inside a sign, so what is here is shown.
    }
    return whole();
  }
  let given: unknown;
  try {
    given = JSON.parse(input);
  } catch {
    return whole();
  }
  if (typeof given !== "object" || given === null || Array.isArray(given)) return whole();
  const fields = given as Record<string, unknown>;
  // Claude Code names the address of a page in its question, and gives beside it what it wants to know of the page.
  if (toolKind === "fetch" && typeof fields.url === "string" && said(fields.url)) return [];
  const { command } = fields;
  // Only of a command: the tool of a service can have a field of this name, beside others that count as much.
  if (toolKind === "execute" && (typeof command === "string" || (Array.isArray(command) && command.every((each) => typeof each === "string")))) {
    // Codex gives a command as the words of a shell, with the command itself as the last one.
    const last = typeof command === "string" ? command : (command.at(-1) ?? "");
    const all = typeof command === "string" ? command : command.join(" ");
    const shown = said(all) || (last !== "" && said(last) && /^\S*sh$/.test(command[0] ?? ""));
    return [
      ...(shown ? [] : [{ name: "Command", value: all }]),
      // Claude Code asks in this field to run the command outside the limits that the person set for its commands.
      ...(fields[OUTSIDE] === true ? [{ name: words(OUTSIDE), value: "true" }] : []),
    ];
  }
  // A tool of Catervas that only reads does no more without its "false" than with it.
  const reads = onlyReads(ownTool(tool) ?? "");
  return Object.entries(fields)
    .filter(([, value]) => value !== undefined && value !== null && value !== "" && !(reads && value === false))
    .map(([name, value]) => ({ name: words(name), value: typeof value === "string" ? value : JSON.stringify(value, null, 2) }))
    // A short value can be in the question by chance.
    .filter(({ value }) => value.length < 8 || !said(value));
}
