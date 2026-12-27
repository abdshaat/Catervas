/* The message that New job on the Schedule page sends, read back into the person's words and the job's settings. */

export const NEW_JOB_OPENING = "Set up a new job in this workspace with create_job";
export const NEW_JOB_CLOSING =
  "Write the steps yourself and give the job a short name. If what a step should do is unclear, ask me first. When the job is made, tell me its name in one sentence.";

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
