/** A question of the app, in a small window of its own. The answer is the number of the button. */
export interface Question {
  title: string;
  text: string;
  /** Things to pick from, each a row that answers at once. They come before the buttons in the count. */
  choices?: { label: string; note?: string }[];
  /** A box to tick, such as one that deletes more. */
  tick?: string;
  buttons: { label: string; kind?: "main" | "danger" }[];
  /** The number that Escape and the end of the window answer. */
  cancel: number;
}

interface Bridge {
  onAsk(listener: (question: Question & { dark: boolean }) => void): void;
  answer(index: number, ticked: boolean): void;
  height(pixels: number): void;
}
const bridge = (window as unknown as { catervas: Bridge }).catervas;
const element = (id: string) => document.getElementById(id)!;

bridge.onAsk((question) => {
  document.documentElement.toggleAttribute("data-dark", question.dark);
  element("ask-title").textContent = question.title;
  element("ask-text").textContent = question.text;
  const tick = element("tick");
  const box = tick.querySelector("input")!;
  tick.hidden = question.tick === undefined;
  tick.querySelector("span")!.textContent = question.tick ?? "";
  const choices = question.choices ?? [];
  const answer = (index: number) => bridge.answer(index, box.checked);
  element("choices").replaceChildren(
    ...choices.map((choice, index) => {
      const row = document.createElement("button");
      row.append(choice.label);
      if (choice.note) row.append(Object.assign(document.createElement("small"), { textContent: choice.note }));
      row.addEventListener("click", () => answer(index));
      return row;
    }),
  );
  const buttons = question.buttons.map((each, index) => {
    const button = document.createElement("button");
    button.textContent = each.label;
    button.className = `button ${each.kind ?? ""}`;
    button.addEventListener("click", () => answer(choices.length + index));
    return button;
  });
  // The main button stands at the right, where the eye ends.
  element("answers").replaceChildren(...[...buttons].reverse());
  // Enter must not delete anything by accident, so a question that can has its way out in focus.
  (buttons.find((_button, index) => question.buttons[index]!.kind === "main") ?? buttons.at(-1))?.focus();
  document.addEventListener("keydown", (event) => event.key === "Escape" && answer(question.cancel));
  void document.fonts.ready.then(() => bridge.height(Math.ceil(element("question").getBoundingClientRect().height)));
});
