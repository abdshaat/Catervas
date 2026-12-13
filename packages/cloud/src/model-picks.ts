import { modelPickValue, readModelPick, type ModelPicks, type ModelSourceKind } from "@catervas/core";

/**
 * The models Cato in the cloud offers in the chat's model list, for each kind of the workspace's Model center (owner,
 * 13 December 2026: the model is chosen under the message box, from every key and plan of the Model center). The
 * first of each kind is the one Cato starts on. The names are Goose's own for each service, as on a person's own
 * computer (packages/adapters/src/builtin.ts); a Claude token runs through Claude Code, which takes its short names.
 */
export const CATO_MODEL_LISTS: Partial<Record<ModelSourceKind, { value: string; name: string }[]>> = {
  anthropic: [
    { value: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" },
    { value: "claude-opus-5-5", name: "Claude Opus 5.5" },
    { value: "claude-haiku-5-5", name: "Claude Haiku 5.5" },
  ],
  claude: [
    { value: "default", name: "Claude (its own choice)" },
    { value: "opus", name: "Claude Opus" },
    { value: "sonnet", name: "Claude Sonnet" },
    { value: "haiku", name: "Claude Haiku" },
  ],
  openrouter: [
    { value: "anthropic/claude-sonnet-5.5", name: "Claude Sonnet 5.5" },
    { value: "anthropic/claude-opus-5.5", name: "Claude Opus 5.5" },
    { value: "google/gemini-3.5-flash", name: "Gemini 3.5 Flash" },
  ],
  // OpenAI's GPT-6 models for a ChatGPT plan (CHATGPT_PLAN_ADDED_MODELS in packages/adapters/src/acp.ts), with the
  // everyday one first.
  chatgpt: [
    { value: "gpt-6.2-sol", name: "GPT-6.2 Sol" },
    { value: "gpt-6.3-astra", name: "GPT-6.3 Astra" },
    { value: "gpt-6.2-astra", name: "GPT-6.2 Astra" },
    { value: "gpt-6.1-terra", name: "GPT-6.1 Terra" },
    { value: "gpt-6.1-sol", name: "GPT-6.1 Sol" },
    { value: "gpt-6-astra", name: "GPT-6 Astra" },
    { value: "gpt-6-luna", name: "GPT-6 Luna" },
  ],
};

/** A source of the Model center that an agent can use, in the order of use, as the chat's list needs it. */
export interface PickSource {
  id: string;
  kind: ModelSourceKind;
  label: string;
  resting: boolean;
}

/**
 * The chat's model list: each model of each source, in the order of use, named with the source. The entry shown is
 * the one the person chose while it is in the list, or else the first model of the source the agent uses now.
 * Undefined when no source has a model to offer.
 */
export function cloudModelPicks(sources: PickSource[], picked: string | null, inUse: string | null): ModelPicks | undefined {
  const choices: ModelPicks["choices"] = [];
  for (const source of sources) {
    for (const model of CATO_MODEL_LISTS[source.kind] ?? []) {
      choices.push({ value: modelPickValue(source.id, model.value), name: model.name, description: source.resting ? `${source.label}, at its limit for now` : source.label });
    }
  }
  if (choices.length === 0) return undefined;
  const chosen = readModelPick(picked);
  let value = chosen && choices.some((each) => each.value === picked) && (inUse === null || chosen.sourceId === inUse) ? picked! : "";
  if (!value) {
    const source = sources.find((each) => each.id === inUse) ?? sources.find((each) => !each.resting) ?? sources[0];
    const first = source ? CATO_MODEL_LISTS[source.kind]?.[0] : undefined;
    value = source && first ? modelPickValue(source.id, first.value) : "";
  }
  return { value, choices };
}
