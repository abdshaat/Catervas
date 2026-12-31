import type { HarnessOption } from "@catervas/core";

// One durable mark per thread. A thread from before the mark gets it at its next message, with no question to the person.
export const MODEL_CHECK = "catervas.model-check";
export const READY = "ready";
export const UNKNOWN = "unconfirmed";

export function modelPause(choices: Record<string, string>, model: HarnessOption | undefined) {
  const state = choices[MODEL_CHECK];
  if (!state || state === READY) return undefined;
  const option = model?.id ?? "model";
  const wanted = choices[option] ?? model?.value;
  return {
    option,
    ...(wanted && { wanted }),
    ...(state.startsWith("reported:") && { reported: state.slice("reported:".length) }),
  };
}

export function matchesReply(wanted: string, reported: string): boolean {
  if (wanted === "default" || wanted === reported) return true;
  // Claude Code also offers family aliases. An exact version never matches a different version.
  return ["opus", "haiku", "sonnet", "fable"].includes(wanted) && reported.startsWith(`claude-${wanted}-`);
}

// Use the list from the new conversation. An older list can belong to another plan.
export function startingModel(program: string, choices: readonly { value: string; name: string }[], saved?: string, named?: string): string | undefined {
  // Even "default" is a deliberate choice. An unavailable choice must reach the model check.
  if (saved !== undefined) return saved;
  // A model that the agent's own settings name. One that is not in the list is left to the program, which can know it.
  if (named !== undefined) return choices.find(item => item.value === named)?.value;
  if (program === "codex") return choices.find(item => item.value === "gpt-6.3-astra")?.value;
  if (program !== "claude-code") return undefined;
  return choices.find(item => item.value === "claude-opus-5-6")?.value
    ?? choices.find(item => item.value === "opus" && /\bOpus 5\.6\b/i.test(item.name))?.value;
}

// The effort list can change when the program confirms the model.
export function startingEffort(
  program: string,
  model: string | undefined,
  levels: readonly { value: string }[],
  explicit?: string,
): string | undefined {
  const astra = program === "codex" && model?.endsWith("-astra");
  const wanted = explicit ?? (astra ? "persistent" : undefined);
  return levels.find(level => level.value === wanted)?.value;
}

/**
 * The settings that a new thread of Claude Code opens with. The model that the thread starts on is among them, so that
 * the program opens the conversation on it. Without it the conversation begins on the start model of the program and
 * gets this one with a command a moment later. A model that somebody chose is in the settings already. The list is
 * the one that the agent last showed: the program gets a model at the opening only when its present list has it too.
 * A thread that asks for a model of its own (`asked`) gets no start model: when the agent does not offer that model,
 * as for a job that came from another agent, the thread stays on the program's own model, as before.
 */
export function openingSettings(
  program: string,
  settings: Record<string, string>,
  listed: Pick<HarnessOption, "id" | "choices"> | undefined,
  named?: string,
  asked?: string,
): Record<string, string> {
  if (program !== "claude-code" || !listed || asked !== undefined || settings[listed.id] !== undefined) return settings;
  const start = startingModel(program, listed.choices, undefined, named);
  return start === undefined ? settings : { ...settings, [listed.id]: start };
}
