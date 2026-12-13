import type { HarnessOption } from "@catervas/core";

/** Where the model provider lists the models a key can use, and the version of its interface that is asked. */
export const MODELS_LIST = "https://api.anthropic.com/v1/models?limit=1000";
export const PROVIDER_VERSION = "2023-06-01";

/** The families the provider names its models by. Claude Code offers some models by family alone, such as "opus". */
const FAMILIES = ["opus", "sonnet", "haiku", "fable"];

/** Whether a choice is the harness's model option. */
export function isModelOption(option: HarnessOption): boolean {
  return option.category === "model" || (option.category == null && option.id === "model");
}

/**
 * The harness's options with only the models the workspace's key can use, given the models the provider lists for
 * that key. A choice named by a model's id is kept when the provider lists that model, or a dated version of it.
 * A choice named by a family, such as "opus" or "sonnet[1m]", is kept when the provider lists a model of that
 * family. A choice that names no model, such as "default", and the choice in effect are always kept. With no list,
 * because there is no key or the provider could not be asked, nothing is taken away.
 */
export function onlyUsableModels(options: HarnessOption[], usable: string[] | null): HarnessOption[] {
  if (usable === null || usable.length === 0) return options;
  const ids = usable.map((id) => id.toLowerCase());
  const canUse = (value: string): boolean => {
    const plain = value.toLowerCase().replace(/\[[^\]]*\]$/, "");
    if (plain.startsWith("claude-")) return ids.some((id) => id === plain || new RegExp(`^${escaped(plain)}-\\d{8}$`).test(id));
    const named = FAMILIES.filter((family) => plain.includes(family));
    if (named.length === 0) return true;
    return named.some((family) => ids.some((id) => id.includes(family)));
  };
  return options.map((option) => {
    if (!isModelOption(option)) return option;
    const choices = option.choices.filter((choice) => choice.value === option.value || canUse(choice.value));
    return choices.length === option.choices.length ? option : { ...option, choices };
  });
}

function escaped(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The ids of the models in the provider's answer to `MODELS_LIST`, or null when it is not that answer. */
export function modelIdsFrom(body: unknown): string[] | null {
  const data = (body as { data?: unknown } | null)?.data;
  if (!Array.isArray(data)) return null;
  const ids = data.flatMap((each) => (typeof (each as { id?: unknown })?.id === "string" ? [(each as { id: string }).id] : []));
  return ids.length > 0 ? ids : null;
}

/**
 * The model a refusal of the provider says the key cannot use, or null when the refusal is about something else.
 * The provider answers "not found" with "model: <id>" for a model the key does not know, and "permission" for one
 * the key's organisation may not use.
 */
export function refusedModel(status: number, body: string, asked: string | null): string | null {
  if (status !== 404 && status !== 403) return null;
  let error: { type?: unknown; message?: unknown } | undefined;
  try {
    error = (JSON.parse(body) as { error?: { type?: unknown; message?: unknown } }).error;
  } catch {
    return null;
  }
  const message = typeof error?.message === "string" ? error.message : "";
  if (status === 404 && error?.type === "not_found_error" && /^model:/i.test(message)) return message.replace(/^model:\s*/i, "").trim() || asked;
  if (status === 403 && error?.type === "permission_error" && /\bmodel\b/i.test(message)) return asked;
  return null;
}

/** What the person reads when the provider refuses the model the agent is set to use. */
export function modelRefusedWords(model: string | null): string {
  const which = model ? `the model ${model}` : "the model this agent is set to use";
  return `This workspace's model key cannot use ${which}, so the agent could not answer. Choose another model under the message box, or ask an Owner of the workspace to add a key that can use it, in the Model center, in the workspace's Settings.`;
}
