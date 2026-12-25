import type { HarnessOption } from "@catervas/core";

// One durable mark per thread. Older records mixed the menu's recommendation with an explicit choice.
export const MODEL_CHECK = "catervas.model-check";
export const READY = "ready";
export const UNKNOWN = "unconfirmed";

export function modelPause(choices: Record<string, string>, model: HarnessOption | undefined) {
  const state = choices[MODEL_CHECK];
  if (state === READY || (!model && !state && !choices.model)) return undefined;
  const option = model?.id ?? "model";
  const wanted = choices[option] ?? model?.value;
  return {
    option,
    ...(wanted && { wanted }),
    ...(state?.startsWith("reported:") && { reported: state.slice("reported:".length) }),
    legacy: !state,
  };
}

export function matchesReply(wanted: string, reported: string): boolean {
  if (wanted === "default" || wanted === reported) return true;
  // Claude Code also offers family aliases. An exact version never matches a different version.
  return ["opus", "haiku", "sonnet", "fable"].includes(wanted) && reported.startsWith(`claude-${wanted}-`);
}
