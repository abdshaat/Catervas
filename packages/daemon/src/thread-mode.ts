import type { HarnessAdapter } from "@catervas/adapters";
import type { HarnessOption } from "@catervas/core";

/**
 * The mode of a thread decides what its agent does without a question. Each thread has its own (owner, 29 December
 * 2026), and none may run in a freer one than the person chose for it. A mode that asks more is always taken.
 */

type AskMode = HarnessAdapter["askMode"];

/** Whether a harness option is the mode. */
export const isModeOption = (option: Pick<HarnessOption, "id" | "category">): boolean => option.category === "mode";

export const modeIn = (options: readonly HarnessOption[] | undefined): HarnessOption | undefined => options?.find(isModeOption);

/**
 * Whether a program in the mode `reported` lets the agent do no more by itself than the mode `wanted` allows. A mode
 * that the program's order does not name says nothing of itself, so only the very same one counts. When nobody knows
 * the wanted one, such as one that a newer version of the program no longer has, the mode that asks is safe.
 */
export function isNoFreer(askMode: AskMode, wanted: string, reported: string): boolean {
  if (wanted === reported) return true;
  const order = askMode?.order ?? [];
  const is = order.indexOf(reported);
  if (is === -1) return false;
  const most = order.indexOf(order.includes(wanted) ? wanted : askMode!.value);
  return is <= most;
}

export const modeName = (option: HarnessOption | undefined, value: string): string => option?.choices.find((choice) => choice.value === value)?.name ?? value;
