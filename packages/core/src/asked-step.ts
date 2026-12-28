import type { ToolKind } from "./events.js";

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

/** The kinds of steps whose question names all that counts: the file, the address or the words to look for. */
const SAYS_IT: ReadonlySet<ToolKind> = new Set<ToolKind>(["read", "edit", "delete", "move", "search", "fetch", "think", "switch_mode"]);
const flat = (text: string) => text.replace(/\s+/g, " ").trim();
const words = (name: string) => {
  const spaced = name.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").trim().toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
};

/**
 * What a step was given and its question does not say. A program names a command in its question, but of the tool of a
 * service only the name, such as "mail: send_email". The address and the text of that email are here.
 */
export function unsaidOf(asked: { tool: string; toolKind?: ToolKind | undefined; input?: string | undefined; inputCut?: boolean | undefined }): AskedField[] {
  const { tool, toolKind, input } = asked;
  if (input === undefined || input.trim() === "" || (toolKind !== undefined && SAYS_IT.has(toolKind))) return [];
  const title = flat(tool);
  const said = (value: string) => title.includes(flat(value));
  const whole = () => (said(input) ? [] : [{ name: "", value: input }]);
  if (asked.inputCut) return whole();
  let given: unknown;
  try {
    given = JSON.parse(input);
  } catch {
    return whole();
  }
  if (typeof given !== "object" || given === null || Array.isArray(given)) return whole();
  const { command, ...others } = given as Record<string, unknown>;
  if (typeof command === "string" || (Array.isArray(command) && command.every((each) => typeof each === "string"))) {
    // Codex gives a command as the words of a shell, with the command itself as the last one.
    const last = typeof command === "string" ? command : (command.at(-1) ?? "");
    const all = typeof command === "string" ? command : command.join(" ");
    return said(all) || (last !== "" && said(last) && /^\S*sh$/.test(command[0] ?? "")) ? [] : [{ name: "Command", value: all }];
  }
  return Object.entries(others)
    .filter(([, value]) => value !== undefined && value !== null && value !== "")
    .map(([name, value]) => ({ name: words(name), value: typeof value === "string" ? value : JSON.stringify(value, null, 2) }))
    .filter(({ value }) => !said(value));
}
