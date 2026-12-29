import { NEW_JOB_CLOSING, NEW_JOB_OPENING, type StoredEvent } from "@catervas/core";

export { readNewJobMessage } from "@catervas/core";
import type { SessionView } from "@catervas/daemon";
import { draftOf, stepsToSave, wakeToSave, type DraftSource } from "./jobEdit";

/**
 * New job as a chat (owner, 30 November 2026): on the Schedule page, New job opens a message box with the job's
 * settings beside it, instead of the step-by-step editor. The person says what the job should do; an agent of the
 * workspace writes the steps with create_job; the page then shows the finished job as steps. This file holds the
 * parts of that screen that are not drawing: who is written to, what is sent, which job the conversation made, and
 * what the person's settings still change once it is made.
 */

/** The settings the person chose beside the message box. */
export interface JobChatSettings {
  /** The workspace's agent that runs the job, whose program (harness) runs each step. */
  runner: string;
  /** The job's own model, or null for the agent's own. */
  model: string | null;
  effort: string;
  days: number[];
  time: string;
}

/** What Schedule and New job say while an agent writes a job, by how its conversation stands. The box for a loop has its own words (loops.ts). */
export function jobWritingWords(name: string, status: SessionView["status"]): { text: string; failed: boolean } {
  if (status === "waiting") return { text: `${name} waits for your answer before it makes the new job.`, failed: false };
  if (status === "done") return { text: `${name} finished, but made no job. Open the conversation, or describe the job again.`, failed: true };
  return { text: `${name} writes a new job now. It appears here, switched off, when it is made.`, failed: false };
}

/** Whether the person wrote again after the message of New job, so that the agent possibly follows newer words than the settings. */
export function wroteAgain(events: StoredEvent[], sessionId: string): boolean {
  return events.filter(({ event, sessionId: from }) => from === sessionId && event.type === "message.delta" && event.role === "user").length > 1;
}

/** Who runs a new job until the person chooses: the first agent whose program Catervas still runs, or else the first one. */
export function firstRunner<T extends { retired?: unknown }>(members: T[]): T | null {
  return members.find((agent) => agent.retired === undefined) ?? members[0] ?? null;
}

/**
 * The agent the message goes to: the runner itself where it can chat, or else the first agent of the workspace that
 * can. An agent that only runs jobs has no chat of its own, and one whose program left Catervas cannot answer. Null when no agent of the workspace can chat.
 */
export function writerFor<T extends { id: string; jobsOnly?: boolean; retired?: unknown }>(members: T[], runner: string | null): T | null {
  const chosen = members.find((agent) => agent.id === runner);
  const canChat = (agent: T) => !agent.jobsOnly && agent.retired === undefined;
  if (chosen && canChat(chosen)) return chosen;
  return members.find(canChat) ?? null;
}

/**
 * The message that asks the agent to write the job. It carries the person's settings exactly, so that the agent
 * does not ask about them, and asks for the job to be made switched off, so that it does not run before the person
 * has seen its steps. The person's own words come last, as they wrote them.
 */
export function newJobMessage(input: {
  description: string;
  settings: JobChatSettings;
  runnerName: string;
  /** The runner's program, such as "Claude Code". */
  program: string | null;
  /** Whether the runner's program offers effort levels; a program with none is not given one. */
  hasEffort: boolean;
}): string {
  const { settings } = input;
  const schedule = JSON.stringify({ days: settings.days, time: settings.time });
  const lines = [
    `${NEW_JOB_OPENING}, for what I describe below. I chose these settings on the Schedule page, so use them exactly and do not ask me about them:`,
    `- schedule: ${schedule}`,
    `- runner: "${input.runnerName}"${input.program ? ` (it runs on ${input.program})` : ""}`,
    ...(input.hasEffort ? [`- effort: "${settings.effort}"`] : []),
    settings.model === null ? "- model: leave it out, so the job uses the agent's own model" : `- model: "${settings.model}"`,
    "- on: false, so that it does not run before I have checked its steps",
    NEW_JOB_CLOSING,
    "",
    input.description.trim(),
  ];
  return lines.join("\n");
}


/**
 * The job this conversation made: the newest create_job call in it that went through and names one of the owner's
 * jobs in what it gave back. Null while there is none.
 */
export function jobMadeIn(events: StoredEvent[], sessionId: string, jobIds: string[]): string | null {
  const calls = new Map<string, string>();
  let made: string | null = null;
  for (const stored of events) {
    if (stored.sessionId !== sessionId) continue;
    const { event } = stored;
    if (event.type === "tool.call") calls.set(event.id, event.name);
    else if (event.type === "tool.update") {
      const name = event.name ?? calls.get(event.id);
      if (name !== undefined) calls.set(event.id, name);
      if (event.status !== "ok" || event.output === undefined || name === undefined || !isCreateJob(name)) continue;
      const said = typeof event.output === "string" ? event.output : JSON.stringify(event.output);
      const found = jobIds.find((id) => said.includes(id));
      if (found) made = found;
    }
  }
  return made;
}

/**
 * Whether a call is create_job, by the harness's name for it: "mcp__catervas-workspace__create_job" for Claude Code,
 * "catervas-workspace.create_job" or the tool's name alone for others.
 */
function isCreateJob(name: string): boolean {
  return /(?<![a-z])create_job(?![a-z_])/i.test(name.trim());
}

/** How many tool calls of the conversation have gone through: the job is read again each time this grows. */
export function finishedCalls(events: StoredEvent[], sessionId: string): number {
  let count = 0;
  for (const stored of events) if (stored.sessionId === sessionId && stored.event.type === "tool.update" && stored.event.status === "ok") count += 1;
  return count;
}

/**
 * What saving the person's settings onto the job the agent made would send, or null when the job already has them.
 * The agent is asked to use the settings, but it may not; the page then puts them right once, as soon as the job
 * appears, so that a later change asked for in the chat is not undone.
 */
export function settingsFix(
  job: DraftSource & { version: number; efforts: { value: string }[] | null },
  settings: JobChatSettings,
): (ReturnType<typeof wakeToSave> & { name: string; steps: ReturnType<typeof stepsToSave>; runner: string; effort: string; model: string | null; skills: string[]; version: number }) | null {
  const draft = draftOf(job);
  // A program without effort levels keeps what the job has; one without the chosen level gets it refused by the daemon.
  const effort = job.efforts && job.efforts.some((level) => level.value === settings.effort) ? settings.effort : draft.effort;
  const same =
    draft.runner === settings.runner &&
    draft.model === settings.model &&
    draft.effort === effort &&
    draft.time === settings.time &&
    [...draft.days].sort().join(",") === [...settings.days].sort().join(",");
  if (same) return null;
  return {
    name: draft.name.trim(),
    ...wakeToSave({ days: settings.days, time: settings.time }),
    steps: stepsToSave(draft),
    runner: settings.runner,
    effort,
    model: settings.model,
    skills: draft.skills,
    version: job.version,
  };
}
