import type { HarnessOption } from "./agent.js";

/** Where a choice is changed: in one thread or for the whole agent, by the program's option id. */
export interface ChoiceRoute {
  kind: "thread" | "agent";
  option: string;
  /** Set for a choice that does not wait for the end of a reply: the mode, which can stop work that must not go on. */
  atOnce?: true;
}

export interface ThreadChoice {
  value: string;
  choices: { value: string; name: string; description?: string | null; neverAsks?: boolean; warning?: string }[];
  route: ChoiceRoute;
}

export interface ThreadChoices {
  mode: ThreadChoice | null;
  model: ThreadChoice | null;
  effort: ThreadChoice | null;
}

const find = (options: readonly HarnessOption[], category: string, id: string) =>
  options.find((option) => option.category === category) ?? options.find((option) => option.id === id);

/**
 * The mode, the model and the effort that hold in a thread, and where each is changed. All three are the thread's own
 * (owner, 19 and 29 December 2026). With no thread open they are what new threads open with. A model or an effort
 * chosen then is the agent's, for every new thread. A mode is only for the thread that opens next, so that a freer one
 * chosen for one piece of work does not stay behind.
 */
export function threadChoices(
  agent: { options: readonly HarnessOption[] },
  session: { choices?: Readonly<Record<string, string>> | undefined; options?: readonly HarnessOption[] | undefined } | null,
): ThreadChoices {
  const own = session?.choices ?? {};
  const ofThread = (category: string, id: string, atOnce = false): ThreadChoice | null => {
    const option = (session?.options && find(session.options, category, id)) || find(agent.options, category, id);
    if (!option) return null;
    const chosen = own[option.id];
    const value = chosen !== undefined && option.choices.some((choice) => choice.value === chosen) ? chosen : option.value;
    return { value, choices: option.choices, route: atOnce ? { kind: "thread", option: option.id, atOnce } : { kind: session ? "thread" : "agent", option: option.id } };
  };
  return {
    mode: ofThread("mode", "mode", true),
    model: ofThread("model", "model"),
    effort: ofThread("thought_level", "effort"),
  };
}
