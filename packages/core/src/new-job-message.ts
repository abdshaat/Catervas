/* The message that New job on the Schedule page sends, read back into the person's words and the job's settings. */

export const NEW_JOB_OPENING = "Set up a new job in this workspace with create_job";
export const NEW_JOB_CLOSING =
  "Write the steps yourself and give the job a short name. If what a step should do is unclear, ask me first. When the job is made, tell me its name in one sentence.";

/** The settings that the person chose on New job, as Catervas puts them on the job. */
export interface NewJobSettings {
  schedule: { days: number[]; time: string };
  /** The name of the agent that runs the job. */
  runner: string;
  /** Left out when the runner's program offers no effort levels. */
  effort?: string;
  /** The job's own model, or null for the agent's own. */
  model: string | null;
}

/** The settings in a message that New job sent. Null for any other message, and for one that was changed. */
export function newJobSettings(text: string): NewJobSettings | null {
  const lines = readNewJobMessage(text)?.settings.split("\n") ?? [];
  const line = (key: string) => lines.find((each) => each.startsWith(`${key}: `))?.slice(key.length + 2) ?? "";
  const quoted = (words: string) => /^"([^"]+)"$/.exec(words)?.[1];
  const runner = /^"(.+)"(?: \(it runs on .*\))?$/.exec(line("runner"))?.[1];
  const effort = quoted(line("effort"));
  if (runner === undefined) return null;
  try {
    const { days, time } = JSON.parse(line("schedule")) as { days?: unknown; time?: unknown };
    if (!Array.isArray(days) || typeof time !== "string") return null;
    return { schedule: { days, time }, runner, ...(effort !== undefined && { effort }), model: quoted(line("model")) ?? null };
  } catch {
    return null;
  }
}

/**
 * A message New job sent, read back for the chat: the person's own words, shown in their bubble, and the settings
 * Catervas wrote above them for the agent, shown folded under it. Null for any other message.
 */
export function readNewJobMessage(text: string): { words: string; settings: string } | null {
  if (!text.startsWith(NEW_JOB_OPENING)) return null;
  const end = text.indexOf(`${NEW_JOB_CLOSING}\n\n`);
  if (end === -1) return null;
  const settings = text
    .slice(0, end)
    .split("\n")
    .filter((line) => line.startsWith("- "))
    .map((line) => line.slice(2))
    .join("\n");
  return { words: text.slice(end + NEW_JOB_CLOSING.length + 2).trim(), settings };
}
