import { NEW_JOB_OPENING, NEW_LOOP_OPENING } from "@catervas/core";

/*
 * What the chat says under a reply in which work did not happen. An agent can write "the job is saved" after the tool
 * that saves it failed, and the failed step is one closed line among many. Catervas knows how its own tools ended, so
 * it does not leave this to the agent (29 December 2026).
 */

/** What did not happen when a tool of Catervas failed. Two tools with the same words do the same work. */
const WORK: Record<string, string> = {
  create_job: "the job was not saved",
  update_job: "the job was not changed",
  delete_job: "the job was not deleted",
  save_loop: "the loop was not saved",
  add_knowledge: "the fact was not saved",
  propose_context_change: "the lesson was not saved",
  create_guide: "the guide was not made",
  create_artifact: "the artifact was not made",
  create_page: "the artifact was not made",
  edit_artifact: "the change to the artifact was not saved",
  rewrite_artifact: "the change to the artifact was not saved",
  edit_page: "the change to the artifact was not saved",
  write_page: "the change to the artifact was not saved",
  append_to_page: "the change to the artifact was not saved",
  write_design_system: "the change to the design system was not saved",
  delete_artifact: "the artifact was not deleted",
  delete_item: "the artifact was not deleted",
  give_file: "you did not get the file",
  export_page: "you did not get the file",
  ask_the_person: "a question did not reach you",
  ask_in_chat: "a question did not reach you",
  hand_to_agent: "the other agent did not get the work",
  add_skill: "the skill was not shared",
  report_goal: "the report on the goal was not saved",
};

/** A tool of Catervas by the name each program gives it: "catervas-workspace: x", "mcp__catervas-jobs__x", "catervas-workspace.x". */
const CATERVAS_TOOL = /^(?:mcp__)?catervas-(?:workspace|jobs)(?:__|: |[./])([a-z_]+)$/;
const toolOf = (name: string): string | null => CATERVAS_TOOL.exec(name.trim())?.[1] ?? null;

/** One finished step of a reply. */
export interface EndedStep {
  name: string;
  command: boolean;
  ok: boolean;
  /** The words that the tool answered with. */
  answer: string | null;
  /** The person did not allow it. */
  refused: boolean;
}

/**
 * A command as the chat names it: by the step's own name. Some programs name every command "Terminal" and give the
 * command only as its input, which a phone does not get. There the name says nothing, so it is left out.
 */
export function commandName(name: string, input: unknown): string {
  if (!/^(?:terminal|bash|shell)$/i.test(name.trim())) return name;
  const given = (input as { command?: unknown } | null | undefined)?.command;
  return typeof given === "string" ? given : "";
}

const cut = (text: string, most: number) => (text.length > most ? `${text.slice(0, most - 1).trimEnd()}…` : text);

/** The first sentence of a tool's answer, without the marks of a block of code around it. */
function firstSentence(answer: string | null): string {
  const line = (answer ?? "").replace(/^\s*```[^\n]*\n/, "").trimStart().split("\n")[0]!.replace(/```\s*$/, "").trim();
  return cut(/^.*?[.!?](?=\s|$)/.exec(line)?.[0] ?? line, 200);
}

/** The lines under a reply for what did not happen in it, from its steps in the order they ended. */
export function notDone(steps: readonly EndedStep[]): string[] {
  const failed = new Map<string, EndedStep>();
  let command: EndedStep | null = null;
  for (const step of steps) {
    if (step.command) {
      command = step;
      continue;
    }
    const work = WORK[toolOf(step.name) ?? ""];
    if (work === undefined) continue;
    // A later try that went through makes the earlier one good.
    if (step.ok) failed.delete(work);
    else failed.set(work, step);
  }
  const lines = [...failed].map(([work, step]) => {
    if (step.refused) return `Not done: ${work}, because the permission was refused.`;
    const why = firstSentence(step.answer);
    return `Not done: ${work}.${why && ` Catervas answered: “${why}”`}`;
  });
  if (command && !command.ok && !command.refused) {
    const name = cut(command.name.split("\n")[0]!.trim(), 120);
    lines.push(`The last command of this reply did not succeed${name ? `: ${name}` : "."}`);
  }
  return lines;
}

/** What a conversation that Catervas opened is for: its first words, the tool that saves the result, and what to say without it. */
const PURPOSES = [
  { opening: NEW_JOB_OPENING, tool: "create_job", words: "No job is saved from this conversation yet." },
  // The words of LoopBook.describe in the daemon.
  { opening: `${NEW_LOOP_OPENING}, which they described on your Loops tab`, tool: "save_loop", words: "No loop is saved from this conversation yet." },
];

/** What to say under the last reply of a conversation whose result is not there, or null when it is, or none is expected. */
export function resultMissing(firstMessage: string, saved: ReadonlySet<string>): string | null {
  const purpose = PURPOSES.find((each) => firstMessage.startsWith(each.opening));
  return purpose && !saved.has(purpose.tool) ? purpose.words : null;
}

/** The tool of Catervas behind a call that went through, for `resultMissing`. */
export const savedBy = toolOf;
