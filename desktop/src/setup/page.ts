import type { Shown } from "./words.js";

/** What the title bar shows over the dashboard. */
export interface Frame {
  /** The dashboard is under the title bar, and the first page is gone. */
  open: boolean;
  dark: boolean;
  back: boolean;
  forward: boolean;
}

/** The app's window: its title bar, and the first page. It only draws what the app tells it, and tells which button was pressed. */
interface Bridge {
  mac: boolean;
  onShow(listener: (shown: Shown) => void): void;
  onFrame(listener: (frame: Frame) => void): void;
  press(button: string): void;
}
const bridge = (window as unknown as { catervas: Bridge }).catervas;
const element = (id: string) => document.getElementById(id)!;
const body = document.body;
const bar = element("bar");
const line = bar.firstElementChild as HTMLElement;

let at = 0;
let to = 0;
let creeping: ReturnType<typeof setInterval> | undefined;
let quiet: ReturnType<typeof setTimeout> | undefined;

function draw(): void {
  const percent = Math.floor(at * 100);
  line.style.transform = `translateX(${at * 100 - 100}%)`;
  element("percent").textContent = `${percent}%`;
  bar.setAttribute("aria-valuenow", String(percent));
}

/** The bar goes on by itself towards the end of its part, ever slower, so that it neither stops nor lies. */
function creep(): void {
  at += (to - at) * 0.05;
  draw();
}

bridge.onShow((shown) => {
  element("title").textContent = shown.title;
  element("text").textContent = shown.text;
  body.classList.toggle("stopped", shown.bar === "none");
  body.classList.toggle("stuck", shown.stuck);
  clearTimeout(quiet);
  body.classList.toggle("quiet", shown.quiet);
  // A usual start that takes long says what it waits for.
  if (shown.quiet) quiet = setTimeout(() => body.classList.remove("quiet"), 1_500);
  const known = shown.bar !== null && shown.bar !== "none" ? shown.bar : null;
  bar.hidden = shown.bar === "none";
  bar.classList.toggle("endless", shown.bar === null);
  element("percent").hidden = known === null;
  clearInterval(creeping);
  if (known) {
    // It never goes back, except after something stood in the way.
    at = Math.max(at, known.at);
    to = Math.max(at, known.to);
    draw();
    creeping = setInterval(creep, 250);
  } else {
    at = 0;
    bar.removeAttribute("aria-valuenow");
    line.style.removeProperty("transform");
  }
  const buttons = shown.buttons.map((each) => {
    const button = document.createElement("button");
    button.textContent = each.label;
    button.className = each.main ? "button main" : "button";
    button.addEventListener("click", () => {
      for (const other of buttons) other.disabled = true;
      bridge.press(each.id);
    });
    return button;
  });
  element("buttons").replaceChildren(...buttons);
  buttons[0]?.focus();
});

bridge.onFrame((frame) => {
  document.documentElement.toggleAttribute("data-dark", frame.dark);
  if (frame.open) {
    clearInterval(creeping);
    clearTimeout(quiet);
  }
  body.classList.toggle("open", frame.open);
  (element("back") as HTMLButtonElement).disabled = !frame.back;
  (element("forward") as HTMLButtonElement).disabled = !frame.forward;
});

document.documentElement.toggleAttribute("data-mac", bridge.mac);
for (const each of ["menu", "back", "forward"]) element(each).addEventListener("click", () => bridge.press(each));
