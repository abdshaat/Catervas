import { askedLine, unsaidOf } from "@catervas/core";
import type { PendingPermission } from "./manager-shared.js";

/** A question up to this length is one message, with its answers. */
const ONE_MESSAGE = 1200;
/** The most that is posted before a question. An agent hands over at most 4,000 characters of work. */
const MOST = 12_000;
const READ_IN_CATERVAS = "(This is only the start. Read the rest in Catervas before you answer.)";
const CHANGE_IN_CATERVAS = "(Catervas shows the lines that change.)";

const NAMES_FILES: ReadonlySet<string | undefined> = new Set(["read", "edit", "delete", "move", "search"]);

/**
 * The words of a step with each file of the project by its place in it. A file outside keeps its whole path, and so
 * does a path that goes up, so that the person sees where it leads. A command stays as it runs.
 */
export function placeInProject({ tool, toolKind }: { tool: string; toolKind?: string | undefined }, folders: readonly string[]): string {
  if (!NAMES_FILES.has(toolKind) || /(?:^|\/)\.\.(?:\/|$)/.test(tool)) return tool;
  return folders.reduce((words, folder) => {
    const own = folder.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return words.replace(new RegExp(`(?<![^\\s"'\`])${own}/(?=[^\\s"'\`])`, "g"), "").replace(new RegExp(`(?<![^\\s"'\`])${own}/?(?![^\\s"'\`])`, "g"), ".");
  }, tool);
}

export interface AskedText {
  /** All of the step, for messages of its own before the question. Null when the question itself says all of it. */
  before: string | null;
  /** The step as the message with the answers names it. */
  tool: string;
}

/**
 * A step as Discord and Slack ask about it. The person must be able to read all of what they allow in the place where
 * they answer, so a long step goes in messages before the one that holds the answers.
 */
export function askedText(asked: Pick<PendingPermission, "tool" | "input" | "inputCut" | "warnings"> & { toolKind?: PendingPermission["toolKind"] | undefined }): AskedText {
  const unsaid = unsaidOf(asked);
  const lines = unsaid.map(({ name, value }) => (name === "" ? value : `${name}: ${value}`));
  const cut = asked.inputCut === true && lines.length > 0;
  if (cut) lines.push(READ_IN_CATERVAS);
  if (asked.toolKind === "edit") lines.push(CHANGE_IN_CATERVAS);
  const said = askedLine(asked);
  const whole = [said, ...lines].join("\n");
  // In the message with the answers, so that the person reads them there.
  const warnings = (asked.warnings ?? []).map((words) => `\nWarning: ${words}`).join("");
  if (whole.length <= ONE_MESSAGE) return { before: null, tool: whole + warnings };
  const name = said.length <= 200 ? said : `${said.slice(0, 200).trimEnd()}…`;
  const long = whole.length > MOST;
  return {
    before: long ? `${whole.slice(0, MOST).trimEnd()}…\n${READ_IN_CATERVAS}` : whole,
    tool: `${name} (${long || cut ? "the start of it" : "all of it"} is in the messages above)${warnings}`,
  };
}
