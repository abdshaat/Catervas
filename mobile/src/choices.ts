import * as SecureStore from "expo-secure-store";
import type { Choices, ChoiceStore } from "./phone";

/** What the person chose last on each computer, as ids only. An entry that cannot be read is as if nothing was chosen. */
const entry = (computer: string) => `catervas.choices.${computer}`;

export const choices: ChoiceStore = {
  read: async (computer) => readChoices(await SecureStore.getItemAsync(entry(computer))),
  write: (computer, chosen) => SecureStore.setItemAsync(entry(computer), JSON.stringify(chosen)),
};

function readChoices(text: string | null): Choices | null {
  const kept = JSON.parse(text ?? "null") as Partial<Choices> | null;
  return kept && typeof kept.agents === "object" && kept.agents !== null ? { space: typeof kept.space === "string" ? kept.space : null, agents: kept.agents } : null;
}
