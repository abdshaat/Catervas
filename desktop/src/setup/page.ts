import type { Shown } from "./words.js";

/** The first page. It only draws what the app tells it, and tells the app which button was pressed. */
interface Bridge {
  onShow(listener: (shown: Shown) => void): void;
  press(button: string): void;
}
const bridge = (window as unknown as { catervas: Bridge }).catervas;
const element = (id: string) => document.getElementById(id)!;

bridge.onShow((shown) => {
  element("title").textContent = shown.title;
  element("text").textContent = shown.text;
  const bar = element("bar");
  bar.hidden = shown.bar === "none";
  bar.classList.toggle("open", shown.bar === null);
  if (typeof shown.bar === "number") {
    const percent = Math.round(shown.bar * 100);
    bar.setAttribute("aria-valuenow", String(percent));
    (bar.firstElementChild as HTMLElement).style.width = `${percent}%`;
  } else {
    bar.removeAttribute("aria-valuenow");
    (bar.firstElementChild as HTMLElement).style.removeProperty("width");
  }
  const buttons = shown.buttons.map((each) => {
    const button = document.createElement("button");
    button.textContent = each.label;
    button.className = each.main ? "main" : "";
    button.addEventListener("click", () => {
      for (const other of buttons) other.disabled = true;
      bridge.press(each.id);
    });
    return button;
  });
  element("buttons").replaceChildren(...buttons);
  buttons[0]?.focus();
});
