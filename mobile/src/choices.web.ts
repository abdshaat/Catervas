import type { ChoiceStore, Choices } from "./phone";

/** For the test in a browser only. */
export const choices: ChoiceStore = {
  read: async (computer) => JSON.parse(sessionStorage.getItem(`catervas.choices.${computer}`) ?? "null") as Choices | null,
  write: async (computer, chosen) => sessionStorage.setItem(`catervas.choices.${computer}`, JSON.stringify(chosen)),
};
