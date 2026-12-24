import type { HarnessOption } from "./agent.js";
import { MODEL_PICK_SETTING, readModelPick, type ModelPicks } from "./model-center.js";

/** Where a choice is changed: in one thread, for the whole agent, or in the Model center's list of models. */
export type ChoiceRoute = { kind: "thread"; option: string } | { kind: "agent"; option: string } | { kind: "pick" };

export interface ThreadChoice {
  value: string;
  choices: { value: string; name: string; description?: string | null; neverAsks?: boolean }[];
  route: ChoiceRoute;
}

export interface ThreadChoices {
  mode: ThreadChoice | null;
  model: ThreadChoice | null;
  effort: ThreadChoice | null;
}

/** Whether two entries of the Model center's list are of the same key or subscription. */
export function sameSource(one: string, other: string): boolean {
  const first = readModelPick(one);
  return first !== null && first.sourceId === readModelPick(other)?.sourceId;
}

const find = (options: readonly HarnessOption[], category: string, id: string) =>
  options.find((option) => option.category === category) ?? options.find((option) => option.id === id);

/**
 * The mode, the model and the effort that hold in a thread, and where each is changed. The model and the effort are
 * the thread's own (owner, 19 December 2026); the mode is the whole agent's. With no thread open they are what new
 * threads open with.
 */
export function threadChoices(
  agent: { options: readonly HarnessOption[]; modelPicks?: ModelPicks | undefined },
  session: { choices?: Readonly<Record<string, string>> | undefined; options?: readonly HarnessOption[] | undefined } | null,
): ThreadChoices {
  const own = session?.choices ?? {};
  const ofThread = (category: string, id: string): ThreadChoice | null => {
    const option = (session?.options && find(session.options, category, id)) || find(agent.options, category, id);
    if (!option) return null;
    const chosen = own[option.id];
    const value = chosen !== undefined && option.choices.some((choice) => choice.value === chosen) ? chosen : option.value;
    return { value, choices: option.choices, route: { kind: session ? "thread" : "agent", option: option.id } };
  };
  const mode = find(agent.options, "mode", "mode");
  const picks = agent.modelPicks;
  const pick = own[MODEL_PICK_SETTING];
  return {
    mode: mode ? { value: mode.value, choices: mode.choices, route: { kind: "agent", option: mode.id } } : null,
    model: picks
      ? {
          value: pick && picks.choices.some((choice) => choice.value === pick) && sameSource(pick, picks.value) ? pick : picks.value,
          choices: picks.choices,
          route: { kind: "pick" },
        }
      : ofThread("model", "model"),
    effort: ofThread("thought_level", "effort"),
  };
}
